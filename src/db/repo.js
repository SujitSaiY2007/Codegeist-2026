import { sql } from '@forge/sql';
import { ensureSchema, schemaChecked } from './schema.js';

function run(statement, params) {
  const prepared = sql.prepare(statement);
  return params.length ? prepared.bindParams(...params).execute() : prepared.execute();
}

/** A duplicate key is an expected outcome (the event log relies on it), never a missing table. */
function isDuplicateKey(error) {
  return /duplicate entry|\b1062\b/i.test(`${error?.message || ''} ${JSON.stringify(error?.context || {})}`);
}

/**
 * Every Forge SQL request counts against the app's monthly allowance, so the
 * schema is not checked before every query (that cost two requests on each
 * cold start). Migrations run on install, upgrade and a daily trigger; if a
 * query still fails because a table or column is missing, this container
 * applies the pending migrations once and retries the query.
 */
async function query(statement, ...params) {
  let result;
  try {
    result = await run(statement, params);
  } catch (error) {
    if (schemaChecked() || isDuplicateKey(error)) throw error;
    await ensureSchema();
    result = await run(statement, params);
  }
  return result.rows;
}

/** Splits rows into multi-row INSERT batches so a large pack stays well inside the request size limit. */
function chunks(rows, size = 25) {
  const out = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

function placeholders(values) {
  return values.map(() => '?').join(', ');
}

/* ----------------------------------------------------------------- locks */

export async function getLock(issueKey) {
  const rows = await query('SELECT * FROM sm_lock WHERE issue_key = ?', issueKey);
  return rows[0] || null;
}

export async function getLocks(issueKeys) {
  if (!issueKeys.length) return [];
  return query(`SELECT * FROM sm_lock WHERE issue_key IN (${placeholders(issueKeys)})`, ...issueKeys);
}

export async function upsertLock({ issueKey, issueId, projectKey, summary, accountId, reason, now }) {
  await query(
    `INSERT INTO sm_lock (issue_key, issue_id, project_key, summary, state, locked_at, locked_by, locked_reason, updated_at)
     VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE issue_id = VALUES(issue_id), project_key = VALUES(project_key),
       summary = VALUES(summary), updated_at = VALUES(updated_at)`,
    issueKey,
    issueId,
    projectKey,
    summary,
    now,
    accountId || null,
    reason,
    now,
  );
}

export async function setLockState(issueKey, state, now) {
  await query(
    'UPDATE sm_lock SET state = ?, closed_at = ?, updated_at = ? WHERE issue_key = ?',
    state,
    state === 'closed' ? now : null,
    now,
    issueKey,
  );
}

export async function deleteLock(issueKey) {
  await query('DELETE FROM sm_assumption WHERE issue_key = ?', issueKey);
  await query('DELETE FROM sm_receipt WHERE issue_key = ?', issueKey);
  await query('DELETE FROM sm_event WHERE issue_key = ?', issueKey);
  await query('DELETE FROM sm_drift WHERE issue_key = ?', issueKey);
  await query('DELETE FROM sm_pin WHERE issue_key = ?', issueKey);
  await query('DELETE FROM sm_lock WHERE issue_key = ?', issueKey);
}

/* ------------------------------------------------------------------ pins */

export async function getPins(issueKey) {
  return query('SELECT * FROM sm_pin WHERE issue_key = ? ORDER BY source_type, source_id, id', issueKey);
}

export async function getPinsForSource(sourceType, sourceId) {
  return query('SELECT * FROM sm_pin WHERE source_type = ? AND source_id = ? ORDER BY issue_key, id', sourceType, sourceId);
}

const pinValues = (pin) => [
  pin.issueKey,
  pin.sourceType,
  pin.sourceId,
  pin.sourceTitle,
  pin.sourceLink,
  pin.relation,
  pin.sectionKey,
  pin.sectionTitle,
  pin.version ?? null,
  pin.versionLabel ?? null,
  pin.hash,
  pin.text,
  pin.now,
];

const PIN_COLUMNS = `(issue_key, source_type, source_id, source_title, source_link, relation,
       section_key, section_title, version, version_label, content_hash, content_text, pinned_at)`;

/** Inserts a pin unless one exists: re-locking never silently moves a pin. */
export async function insertPin(pin) {
  await insertPins([pin]);
}

/** Inserts many pins in one request per batch, skipping any that already exist. */
export async function insertPins(pins) {
  for (const batch of chunks(pins)) {
    await query(
      `INSERT IGNORE INTO sm_pin ${PIN_COLUMNS} VALUES ${batch.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ')}`,
      ...batch.flatMap(pinValues),
    );
  }
}

export async function movePin(pinId, { version, versionLabel, hash, text, title, now }) {
  await query(
    `UPDATE sm_pin SET version = ?, version_label = ?, content_hash = ?, content_text = ?,
       section_title = COALESCE(?, section_title), pinned_at = ? WHERE id = ?`,
    version ?? null,
    versionLabel ?? null,
    hash,
    text,
    title ?? null,
    now,
    pinId,
  );
}

export async function updateSourceTitle(sourceType, sourceId, title) {
  await query('UPDATE sm_pin SET source_title = ? WHERE source_type = ? AND source_id = ?', title, sourceType, sourceId);
}

export async function deletePin(pinId) {
  await query('DELETE FROM sm_pin WHERE id = ?', pinId);
}

/** Pins per Confluence page, for the byline. */
export async function getIssuesPinningSource(sourceType, sourceId) {
  return query(
    `SELECT p.issue_key, l.summary, l.state, MIN(p.version) AS pinned_version, COUNT(*) AS sections,
       (SELECT COUNT(*) FROM sm_drift d WHERE d.issue_key = p.issue_key AND d.source_type = p.source_type
          AND d.source_id = p.source_id AND d.status = 'open') AS open_drift
     FROM sm_pin p JOIN sm_lock l ON l.issue_key = p.issue_key
     WHERE p.source_type = ? AND p.source_id = ? AND p.section_key <> '__whole__'
     GROUP BY p.issue_key, l.summary, l.state
     ORDER BY l.state, p.issue_key`,
    sourceType,
    sourceId,
  );
}

/* ----------------------------------------------------------------- drift */

export async function getDrift(issueKey, status) {
  if (status) {
    return query('SELECT * FROM sm_drift WHERE issue_key = ? AND status = ? ORDER BY detected_at DESC', issueKey, status);
  }
  return query('SELECT * FROM sm_drift WHERE issue_key = ? ORDER BY detected_at DESC LIMIT 100', issueKey);
}

export async function getDriftById(id) {
  const rows = await query('SELECT * FROM sm_drift WHERE id = ?', id);
  return rows[0] || null;
}

export async function countOpenDrift(issueKey) {
  const rows = await query(
    `SELECT COUNT(*) AS n, SUM(CASE WHEN severity = 'material' THEN 1 ELSE 0 END) AS material
     FROM sm_drift WHERE issue_key = ? AND status = 'open'`,
    issueKey,
  );
  return { open: Number(rows[0]?.n || 0), material: Number(rows[0]?.material || 0) };
}

export async function getOpenDriftForSection(issueKey, sourceType, sourceId, sectionKey) {
  const rows = await query(
    "SELECT * FROM sm_drift WHERE issue_key = ? AND source_type = ? AND source_id = ? AND section_key = ? AND status = 'open'",
    issueKey,
    sourceType,
    sourceId,
    sectionKey,
  );
  return rows[0] || null;
}

/** Every open change on one source, so detection reads them once instead of once per section. */
export async function getOpenDriftForSource(sourceType, sourceId) {
  return query("SELECT * FROM sm_drift WHERE source_type = ? AND source_id = ? AND status = 'open'", sourceType, sourceId);
}

export async function insertDrift(drift) {
  const rows = await query(
    `INSERT INTO sm_drift (issue_key, source_type, source_id, source_title, source_link, relation, section_key,
       section_title, change_type, severity, severity_reason, change_markers, from_version, to_version, from_label, to_label, to_hash,
       before_text, after_text, changed_by, after_done, detected_at, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open')`,
    drift.issueKey,
    drift.sourceType,
    drift.sourceId,
    drift.sourceTitle,
    drift.sourceLink,
    drift.relation,
    drift.sectionKey,
    drift.sectionTitle,
    drift.changeType,
    drift.severity,
    drift.severityReason ?? null,
    drift.markers ?? null,
    drift.fromVersion ?? null,
    drift.toVersion ?? null,
    drift.fromLabel ?? null,
    drift.toLabel ?? null,
    drift.toHash ?? null,
    drift.beforeText ?? null,
    drift.afterText ?? null,
    drift.changedBy ?? null,
    drift.afterDone ? 1 : 0,
    drift.now,
  );
  return rows?.insertId;
}

/** A newer change to a section that already has open drift supersedes it. */
export async function supersedeDrift(id, drift) {
  await query(
    `UPDATE sm_drift SET change_type = ?, severity = ?, severity_reason = ?, change_markers = ?, to_version = ?, to_label = ?, to_hash = ?, after_text = ?,
       changed_by = ?, after_done = ?, detected_at = ?, section_title = COALESCE(?, section_title) WHERE id = ?`,
    drift.changeType,
    drift.severity,
    drift.severityReason ?? null,
    drift.markers ?? null,
    drift.toVersion ?? null,
    drift.toLabel ?? null,
    drift.toHash ?? null,
    drift.afterText ?? null,
    drift.changedBy ?? null,
    drift.afterDone ? 1 : 0,
    drift.now,
    drift.sectionTitle ?? null,
    id,
  );
}

export async function closeDrift(id, { status, resolution = null, ref = null, accountId, note, now }) {
  await query(
    `UPDATE sm_drift SET status = ?, resolution = ?, resolution_ref = ?, reviewed_by = ?, review_note = ?, reviewed_at = ?
     WHERE id = ? AND status = 'open'`,
    status,
    resolution,
    ref ? String(ref).slice(0, 500) : null,
    accountId || null,
    note ? String(note).slice(0, 1000) : null,
    now,
    id,
  );
}

export async function getDriftSummaryForIssues(issueKeys) {
  if (!issueKeys.length) return [];
  return query(
    `SELECT issue_key,
       SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS open_drift,
       SUM(CASE WHEN status = 'open' AND severity = 'material' THEN 1 ELSE 0 END) AS open_material,
       SUM(CASE WHEN status = 'open' AND severity = 'material' AND after_done = 1 THEN 1 ELSE 0 END) AS open_after_done,
       SUM(CASE WHEN status = 'resolved' THEN 1 ELSE 0 END) AS resolved
     FROM sm_drift WHERE issue_key IN (${placeholders(issueKeys)}) GROUP BY issue_key`,
    ...issueKeys,
  );
}

/* -------------------------------------------------------------- receipts */

/** One request per batch of receipts instead of one per section. */
export async function insertReceipts(receipts) {
  for (const batch of chunks(receipts, 50)) {
    await query(
      `INSERT INTO sm_receipt (issue_key, source_type, source_id, section_key, version, version_label, content_hash,
         reader_kind, reader_name, account_id, read_at)
       VALUES ${batch.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ')}`,
      ...batch.flatMap((read) => [
        read.issueKey,
        read.sourceType,
        read.sourceId,
        read.sectionKey,
        read.version ?? null,
        read.versionLabel ?? null,
        read.hash ?? null,
        read.readerKind,
        read.readerName ?? null,
        read.accountId ?? null,
        read.now,
      ]),
    );
  }
}

/** Latest receipt of every section by every reader (agents by name, people by account). */
export async function getLatestReceipts(issueKey) {
  return query(
    `SELECT r.* FROM sm_receipt r
     JOIN (SELECT MAX(id) AS max_id FROM sm_receipt WHERE issue_key = ?
           GROUP BY source_type, source_id, section_key, reader_kind,
             CASE WHEN reader_kind = 'agent' THEN reader_name ELSE account_id END) latest
       ON latest.max_id = r.id
     ORDER BY r.read_at DESC`,
    issueKey,
  );
}

export async function countReceiptsForIssues(issueKeys) {
  if (!issueKeys.length) return [];
  return query(
    `SELECT issue_key, COUNT(DISTINCT reader_name) AS readers, MAX(read_at) AS last_read
     FROM sm_receipt WHERE issue_key IN (${placeholders(issueKeys)}) GROUP BY issue_key`,
    ...issueKeys,
  );
}

/** Every source pinned by a lock that is still in flight, with its newest pinned version. */
export async function getActiveSources(limit = 50) {
  return query(
    `SELECT p.source_type, p.source_id, MAX(p.version) AS version, MAX(p.version_label) AS version_label
     FROM sm_pin p JOIN sm_lock l ON l.issue_key = p.issue_key
     WHERE l.state = 'active'
     GROUP BY p.source_type, p.source_id
     ORDER BY MAX(l.updated_at) DESC
     LIMIT ${Number(limit) | 0}`,
  );
}

export async function getLocksForProject(projectKey) {
  return query('SELECT * FROM sm_lock WHERE project_key = ? ORDER BY updated_at DESC LIMIT 200', projectKey);
}

/** The newest sample spec page that work in this project depends on. */
export async function findSamplePage(projectKey, titlePrefix) {
  const rows = await query(
    `SELECT p.source_id, p.source_title, p.source_link FROM sm_pin p JOIN sm_lock l ON l.issue_key = p.issue_key
     WHERE l.project_key = ? AND p.source_type = 'page' AND p.source_title LIKE ?
     ORDER BY p.pinned_at DESC LIMIT 1`,
    projectKey,
    `${titlePrefix}%`,
  );
  return rows[0] || null;
}

/* ---------------------------------------------------------------- events */

export async function getLastEvent(issueKey) {
  const rows = await query('SELECT seq, hash FROM sm_event WHERE issue_key = ? ORDER BY seq DESC LIMIT 1', issueKey);
  return rows[0] || null;
}

/** Up to 50 events of one work item in one request, in seq order; a duplicate seq fails them all. */
export async function insertEvents(batch) {
  await query(
    `INSERT INTO sm_event (issue_key, seq, event_type, actor_kind, actor_name, account_id, data, created_at, prev_hash, hash)
     VALUES ${batch.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ')}`,
    ...batch.flatMap((event) => [
      event.issueKey,
      event.seq,
      event.type,
      event.actorKind,
      event.actorName ?? null,
      event.accountId ?? null,
      event.data,
      event.at,
      event.prevHash,
      event.hash,
    ]),
  );
}

export async function insertEvent(event) {
  await insertEvents([event]);
}

export async function getEvents(issueKey, limit = 2000) {
  return query(`SELECT * FROM sm_event WHERE issue_key = ? ORDER BY seq ASC LIMIT ${Number(limit) | 0}`, issueKey);
}

/** The latest email attempt on this site, for the Email alerts line on Ship check. */
export async function getLatestEmailEvent() {
  const rows = await query(
    "SELECT event_type, data FROM sm_event WHERE event_type IN ('CHANGE_NOTIFIED', 'CHANGE_NOTIFY_REFUSED') ORDER BY created_at DESC LIMIT 1",
  );
  if (!rows[0]) return null;
  let data = {};
  try {
    data = JSON.parse(rows[0].data || '{}');
  } catch {
    data = {};
  }
  return { type: rows[0].event_type, reason: data.reason || null };
}

/* ------------------------------------------------- receipt-matches-lock */

/** The latest "no coding agent worked on this" record, with the lock hash it was given for. */
export async function getLatestAttestation(issueKey) {
  const rows = await query(
    "SELECT data, account_id, created_at FROM sm_event WHERE issue_key = ? AND event_type = 'NO_AGENT_ATTESTED' ORDER BY seq DESC LIMIT 1",
    issueKey,
  );
  if (!rows[0]) return null;
  try {
    const data = JSON.parse(rows[0].data || '{}');
    return { lockHash: data.lockHash || null, accountId: rows[0].account_id, at: Number(rows[0].created_at) };
  } catch {
    return null;
  }
}

export async function getPinsForIssues(issueKeys) {
  if (!issueKeys.length) return [];
  return query(`SELECT * FROM sm_pin WHERE issue_key IN (${placeholders(issueKeys)}) ORDER BY issue_key, source_type, source_id, id`, ...issueKeys);
}

/** Open and resolved changes (without the before and after text) for many work items. */
export async function getDriftForIssues(issueKeys) {
  if (!issueKeys.length) return [];
  return query(
    `SELECT id, issue_key, source_type, source_id, source_title, section_key, section_title, change_type, severity,
       severity_reason, from_label, to_label, to_hash, changed_by, status, resolution, reviewed_by, reviewed_at, detected_at
     FROM sm_drift WHERE issue_key IN (${placeholders(issueKeys)}) AND status IN ('open', 'resolved')`,
    ...issueKeys,
  );
}

/** Latest receipt of every section by every agent, for many work items. */
export async function getLatestAgentReceiptsForIssues(issueKeys) {
  if (!issueKeys.length) return [];
  return query(
    `SELECT r.* FROM sm_receipt r
     JOIN (SELECT MAX(id) AS max_id FROM sm_receipt
           WHERE issue_key IN (${placeholders(issueKeys)}) AND reader_kind = 'agent'
           GROUP BY issue_key, source_type, source_id, section_key, reader_name) latest
       ON latest.max_id = r.id`,
    ...issueKeys,
  );
}

/* ------------------------------------------------------------ judge tour */

/** Events of the given types for many work items, oldest first. */
export async function getEventsForIssues(issueKeys, types) {
  if (!issueKeys.length || !types.length) return [];
  return query(
    `SELECT issue_key, event_type, actor_name, account_id, data, created_at FROM sm_event
     WHERE issue_key IN (${placeholders(issueKeys)}) AND event_type IN (${placeholders(types)})
     ORDER BY created_at ASC LIMIT 2000`,
    ...issueKeys,
    ...types,
  );
}

/**
 * A stamp that changes whenever anything the judge guide shows can change in
 * a project: a new event (every pack, change, resolution and verify writes
 * one), a lock created, closed, reopened or reset. One request, so a guide
 * that finds nothing new costs one SQL request instead of four to six.
 */
export async function guideStamp(projectKey) {
  const rows = await query(
    `SELECT (SELECT COALESCE(MAX(e.id), 0) FROM sm_event e JOIN sm_lock l ON l.issue_key = e.issue_key WHERE l.project_key = ?) AS ev,
       COUNT(*) AS locks, COALESCE(MAX(updated_at), 0) AS updated
     FROM sm_lock WHERE project_key = ?`,
    projectKey,
    projectKey,
  );
  const row = rows[0] || {};
  return `${row.ev || 0}.${row.locks || 0}.${row.updated || 0}`;
}

/** True when this work item's lock pins a page whose title starts with the prefix (the one-click sample). */
export async function pinsPageTitled(issueKey, titlePrefix) {
  const rows = await query(
    "SELECT 1 AS hit FROM sm_pin WHERE issue_key = ? AND source_type = 'page' AND source_title LIKE ? LIMIT 1",
    issueKey,
    `${titlePrefix}%`,
  );
  return rows.length > 0;
}

/* ----------------------------------------------------------- assumptions */

/**
 * Replaces one reader's assumptions in the sections this list covers. An agent
 * that re-reads only the changed section (after a delta) keeps what it relies
 * on elsewhere.
 */
export async function replaceAssumptions(issueKey, readerName, rows) {
  const sections = [...new Map(rows.map((r) => [`${r.sourceType}:${r.sourceId}#${r.sectionKey}`, r])).values()];
  if (sections.length) {
    await query(
      `DELETE FROM sm_assumption WHERE issue_key = ? AND reader_name = ?
         AND (${sections.map(() => '(source_type = ? AND source_id = ? AND section_key = ?)').join(' OR ')})`,
      issueKey,
      readerName,
      ...sections.flatMap((s) => [s.sourceType, s.sourceId, s.sectionKey]),
    );
  }
  for (const batch of chunks(rows, 50)) {
    await query(
      `INSERT INTO sm_assumption (issue_key, reader_name, source_type, source_id, section_key, section_title, quote, read_version, account_id, created_at)
       VALUES ${batch.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ')}`,
      ...batch.flatMap((row) => [
        issueKey,
        readerName,
        row.sourceType,
        row.sourceId,
        row.sectionKey,
        row.sectionTitle ?? null,
        row.quote,
        row.readVersion ?? null,
        row.accountId ?? null,
        row.now,
      ]),
    );
  }
}

export async function getAssumptions(issueKey) {
  return query('SELECT * FROM sm_assumption WHERE issue_key = ? ORDER BY reader_name, id LIMIT 100', issueKey);
}
