import * as repo from '../db/repo.js';
import { captureLock } from './lock.js';
import { loadSource, loadSources, sourceKey } from './sources.js';
import { issueAccess, pageAccess } from './atlassian.js';
import { WHOLE_KEY } from '../lib/drift.js';
import { compactDiff, describeDiff, wordDiff } from '../lib/diff.js';
import { truncate } from '../lib/text.js';
import { buildLockfile } from '../lib/lockfile.js';
import { recordEvents } from './ledger.js';
import { evaluateReceiptGate } from '../lib/receiptgate.js';
import { doneReadiness } from './gate.js';

/**
 * receipts: verified agent reads and explicit human acknowledgements.
 * An agent gets a receipt for every section Specmoor hands it (pack or
 * delta); a person gets one when they acknowledge or resolve. Specmoor
 * cannot see someone reading Confluence in another tab, so it never claims
 * to. MCP is pull-based: agents call get-context-delta (the guardrail tells
 * them when), nothing is pushed to them.
 */

const PACK_TEXT_BUDGET = 60000;

function uniqueSources(pins) {
  return [...new Map(pins.map((pin) => [sourceKey(pin.source_type, pin.source_id), pin])).values()].map((pin) => ({
    sourceType: pin.source_type,
    sourceId: pin.source_id,
  }));
}

/** Who may see what: never reveal a section from a page the caller cannot open. */
export async function accessFor(sources) {
  const entries = await Promise.all(
    sources.map(async ({ sourceType, sourceId }) => [
      sourceKey(sourceType, sourceId),
      sourceType === 'page' ? await pageAccess(sourceId) : await issueAccess(sourceId),
    ]),
  );
  return new Map(entries);
}

function readerLabel(readerName, readerKind) {
  const name = String(readerName || '').trim().slice(0, 100);
  if (name) return name;
  return readerKind === 'agent' ? 'Rovo agent' : 'Someone';
}

async function ensureLock(issueKey, accountId) {
  const lock = await repo.getLock(issueKey);
  if (lock) return lock;
  await captureLock(issueKey, { accountId, reason: 'agent' });
  return repo.getLock(issueKey);
}

/**
 * The context an agent should build on, as it is now, with a warning for
 * every section that changed since the work was locked. Writes a receipt
 * for every section it hands out.
 */
export async function getContextPack({ issueKey, readerName, readerKind = 'agent', accountId = null }) {
  const lock = await ensureLock(issueKey, accountId);
  if (!lock) throw new Error(`Could not lock the context of ${issueKey}.`);
  const pins = (await repo.getPins(issueKey)).filter((pin) => pin.section_key !== WHOLE_KEY);
  const open = await repo.getDrift(issueKey, 'open');
  const refs = uniqueSources(pins);
  const [live, access] = await Promise.all([loadSources(refs), accessFor(refs)]);
  const reader = readerLabel(readerName, readerKind);
  const now = Date.now();
  const receipts = [];
  let budget = PACK_TEXT_BUDGET;

  const sources = refs.map((ref) => {
    const key = sourceKey(ref.sourceType, ref.sourceId);
    const loaded = live.get(key);
    const sourcePins = pins.filter((pin) => sourceKey(pin.source_type, pin.source_id) === key);
    const first = sourcePins[0];
    if (access.get(key) === 'denied') {
      return { type: ref.sourceType, id: ref.sourceId, title: 'Restricted', restricted: true, sections: [] };
    }
    const sections = sourcePins.map((pin) => {
      const current = loaded?.source?.sections.find((section) => section.key === pin.section_key);
      const drift = open.find((d) => d.source_id === pin.source_id && d.source_type === pin.source_type && d.section_key === pin.section_key);
      const text = current ? current.text : pin.content_text || '';
      const served = budget > 0 ? truncate(text, Math.min(text.length + 1, budget)) : '[omitted: context budget reached]';
      budget -= served.length;
      receipts.push({
        issueKey,
        sourceType: pin.source_type,
        sourceId: pin.source_id,
        sectionKey: pin.section_key,
        version: current ? loaded.source.version : pin.version,
        versionLabel: current ? loaded.source.versionLabel : pin.version_label,
        hash: current ? current.hash : pin.content_hash,
        readerKind,
        readerName: reader,
        accountId,
        now,
      });
      return {
        section: pin.section_title,
        pinnedVersion: pin.version_label,
        currentVersion: current ? loaded.source.versionLabel : pin.version_label,
        status: !current ? 'removed-from-source' : drift ? `changed-since-lock (${drift.severity})` : 'as-locked',
        text: served,
      };
    });
    for (const drift of open.filter((d) => d.change_type === 'ADDED' && sourceKey(d.source_type, d.source_id) === key)) {
      sections.push({ section: drift.section_title, status: 'added-since-lock', currentVersion: drift.to_label, text: truncate(drift.after_text, 4000) });
    }
    return {
      type: ref.sourceType,
      id: ref.sourceId,
      title: loaded?.source?.title || first?.source_title,
      relation: first?.relation,
      link: first?.source_link,
      readError: loaded?.error || undefined,
      sections,
    };
  });

  await repo.insertReceipts(receipts);
  const { lockHash } = buildLockfile(lock, await repo.getPins(issueKey));
  await recordEvents(issueKey, [
    { type: 'CONTEXT_PACK_ISSUED', actorKind: readerKind, actorName: reader, accountId, at: now, data: { lockHash, sections: receipts.length, openChanges: open.length } },
    ...receipts.map((r) => ({
      type: 'CONTEXT_SECTION_RETRIEVED',
      actorKind: readerKind,
      actorName: reader,
      accountId,
      at: now,
      data: { source: `${r.sourceType}:${r.sourceId}`, section: r.sectionKey, version: r.versionLabel, sha256: r.hash },
    })),
  ]);

  return {
    issueKey,
    lockHash,
    summary: lock?.summary,
    lockedAt: lock ? new Date(Number(lock.locked_at)).toISOString() : null,
    reader,
    receiptsWritten: receipts.length,
    openChanges: open.length,
    guidance:
      open.length > 0
        ? `${open.length} section(s) changed after this work started. Build on the current text below, and call get-context-delta before you finish to catch later changes.`
        : 'Context is as locked. Call get-context-delta before you finish to catch later changes.',
    sources,
  };
}

/**
 * Only what changed since this reader's own last receipt, with a word diff
 * against the exact version they read. Writes fresh receipts for what it
 * returns, so calling it again returns only newer changes.
 */
export async function getContextDelta({ issueKey, readerName, readerKind = 'agent', accountId = null }) {
  const reader = readerLabel(readerName, readerKind);
  const lock = await repo.getLock(issueKey);
  if (!lock) return { issueKey, reader, status: 'not-locked', guidance: 'No context lock yet. Call get-context-pack first.' };

  const receipts = (await repo.getLatestReceipts(issueKey)).filter((receipt) => receipt.reader_name === reader);
  if (!receipts.length) {
    const pack = await getContextPack({ issueKey, readerName: reader, readerKind, accountId });
    return { issueKey, reader, status: 'first-read', guidance: 'No earlier receipt for this reader, so this is the full pack.', pack };
  }

  const pins = (await repo.getPins(issueKey)).filter((pin) => pin.section_key !== WHOLE_KEY);
  const refs = uniqueSources(pins);
  const [live, access] = await Promise.all([loadSources(refs), accessFor(refs)]);
  const historical = new Map();
  const now = Date.now();
  const changed = [];
  const fresh = [];

  async function textAtReceipt(receipt, pin) {
    if (receipt.content_hash === pin.content_hash) return pin.content_text || '';
    if (receipt.source_type !== 'page' || !receipt.version) return null;
    const cacheKey = `${receipt.source_id}@${receipt.version}`;
    if (!historical.has(cacheKey)) {
      historical.set(cacheKey, await loadSource('page', receipt.source_id, { version: receipt.version }).catch(() => null));
    }
    return historical.get(cacheKey)?.sections.find((section) => section.key === receipt.section_key)?.text ?? null;
  }

  for (const pin of pins) {
    const key = sourceKey(pin.source_type, pin.source_id);
    if (access.get(key) === 'denied') continue;
    const receipt = receipts.find(
      (r) => r.source_type === pin.source_type && r.source_id === pin.source_id && r.section_key === pin.section_key,
    );
    const loaded = live.get(key)?.source;
    const current = loaded?.sections.find((section) => section.key === pin.section_key);
    const currentHash = current ? current.hash : 'removed';
    if (receipt && receipt.content_hash === currentHash) continue;

    const before = receipt ? await textAtReceipt(receipt, pin) : null;
    const after = current ? current.text : '';
    const ops = before === null ? null : wordDiff(before, after);
    changed.push({
      source: loaded?.title || pin.source_title,
      section: pin.section_title,
      yourVersion: receipt ? receipt.version_label : 'never read',
      currentVersion: current ? loaded.versionLabel : 'removed',
      change: ops ? describeDiff(ops) : 'New to you',
      diff: ops ? compactDiff(ops) : undefined,
      currentText: truncate(after, 6000),
    });
    if (current) {
      fresh.push({
        issueKey,
        sourceType: pin.source_type,
        sourceId: pin.source_id,
        sectionKey: pin.section_key,
        version: loaded.version,
        versionLabel: loaded.versionLabel,
        hash: current.hash,
        readerKind,
        readerName: reader,
        accountId,
        now,
      });
    }
  }

  await repo.insertReceipts(fresh);
  await recordEvents(issueKey, [
    { type: 'CONTEXT_DELTA_ISSUED', actorKind: readerKind, actorName: reader, accountId, at: now, data: { changed: changed.length } },
    ...fresh.map((r) => ({
      type: 'CONTEXT_SECTION_RETRIEVED',
      actorKind: readerKind,
      actorName: reader,
      accountId,
      at: now,
      data: { source: `${r.sourceType}:${r.sourceId}`, section: r.sectionKey, version: r.versionLabel, sha256: r.hash },
    })),
  ]);
  const lastRead = Math.max(...receipts.map((r) => Number(r.read_at)));
  return {
    issueKey,
    reader,
    since: new Date(lastRead).toISOString(),
    status: changed.length ? 'caught-up' : 'fresh',
    receiptsUpdated: fresh.length,
    guidance: changed.length
      ? `${changed.length} section(s) changed since you last read them. This call recorded ${fresh.length} new receipt(s) at the current version, so your receipts now match what you were just given. Update any code or decisions that rely on the changed text, then call verify-lock with the same agent name.`
      : 'Nothing you read has changed since your last receipt.',
    changed,
  };
}

/** Blast radius: every work item built on a page, and who read which version. */
export async function findImpactedWork({ sourceType = 'page', sourceId }) {
  const items = await repo.getIssuesPinningSource(sourceType, String(sourceId));
  const live = await loadSource(sourceType, String(sourceId)).catch(() => null);
  return {
    source: live ? { title: live.title, version: live.versionLabel, link: live.link } : { id: sourceId },
    items: items.map((item) => ({
      issueKey: item.issue_key,
      summary: item.summary,
      state: item.state === 'closed' ? 'done' : 'in progress',
      pinnedVersion: item.pinned_version ? `v${item.pinned_version}` : null,
      sectionsPinned: Number(item.sections),
      openChanges: Number(item.open_drift),
    })),
  };
}

/** Everything the panel and the Rovo agent need about one work item. */
export async function getContextStatus(issueKey, { checkAccess = true, withText = true, withRows = false } = {}) {
  const lock = await repo.getLock(issueKey);
  if (!lock) return { issueKey, locked: false };
  const [pins, drift, receipts, attestation] = await Promise.all([
    repo.getPins(issueKey),
    repo.getDrift(issueKey),
    repo.getLatestReceipts(issueKey),
    repo.getLatestAttestation(issueKey),
  ]);
  const refs = uniqueSources(pins);
  const access = checkAccess ? await accessFor(refs) : new Map();
  const hidden = (type, id) => access.get(sourceKey(type, id)) === 'denied';

  const sources = refs.map((ref) => {
    const sourcePins = pins.filter((pin) => pin.source_type === ref.sourceType && pin.source_id === ref.sourceId);
    const whole = sourcePins.find((pin) => pin.section_key === WHOLE_KEY);
    const first = sourcePins[0];
    const restricted = hidden(ref.sourceType, ref.sourceId);
    return {
      type: ref.sourceType,
      id: ref.sourceId,
      title: restricted ? 'Cannot read (no access)' : first.source_title,
      link: restricted ? null : first.source_link,
      relation: first.relation,
      restricted,
      wholeSource: Boolean(whole),
      pinnedVersion: (whole || first).version_label,
      sections: sourcePins
        .filter((pin) => pin.section_key !== WHOLE_KEY)
        .map((pin) => ({
          key: pin.section_key,
          title: restricted ? 'Cannot read' : pin.section_title,
          version: pin.version_label,
          openDrift: drift.some(
            (d) => d.status === 'open' && d.source_id === pin.source_id && d.source_type === pin.source_type && d.section_key === pin.section_key,
          ),
          receipts: receipts
            .filter((r) => r.source_id === pin.source_id && r.source_type === pin.source_type && r.section_key === pin.section_key)
            .map((r) => ({
              reader: r.reader_name,
              kind: r.reader_kind,
              accountId: r.account_id,
              version: r.version_label,
              current: r.content_hash === pin.content_hash,
              at: Number(r.read_at),
            })),
        })),
    };
  });

  const changes = drift
    .filter((d) => !hidden(d.source_type, d.source_id))
    .map((d) => {
      const ops = withText && d.change_type === 'MODIFIED' ? wordDiff(d.before_text, d.after_text) : null;
      const readers = receipts.filter(
        (r) => r.source_id === d.source_id && r.source_type === d.source_type && r.section_key === d.section_key && r.content_hash !== d.to_hash,
      );
      return {
        id: String(d.id),
        status: d.status,
        changeType: d.change_type,
        severity: d.severity,
        severityReason: d.severity_reason,
        source: d.source_title,
        sourceLink: d.source_link,
        section: d.section_title,
        from: d.from_label,
        to: d.to_label,
        changedBy: d.changed_by,
        afterDone: Boolean(Number(d.after_done)),
        detectedAt: Number(d.detected_at),
        markers: d.change_markers ? String(d.change_markers).split(',') : [],
        resolution: d.resolution,
        resolutionRef: d.resolution_ref,
        reviewedBy: d.reviewed_by,
        reviewNote: d.review_note,
        reviewedAt: d.reviewed_at ? Number(d.reviewed_at) : null,
        summary: ops ? describeDiff(ops) : d.change_type === 'ADDED' ? 'New section added' : d.change_type === 'REMOVED' ? 'Section removed' : '',
        diff: ops ? compactDiff(ops) : null,
        addedText: d.change_type === 'ADDED' ? truncate(d.after_text, 600) : null,
        staleReaders: [...new Set(readers.map((r) => r.reader_name || r.account_id))].filter(Boolean),
      };
    });

  const openChanges = changes.filter((c) => c.status === 'open');
  const material = openChanges.filter((c) => c.severity === 'material').length;
  const { lockHash, lockfile } = buildLockfile(lock, pins);
  const receiptGate = evaluateReceiptGate({ pins, drift, receipts, lockHash, attestation });
  // The panel reuses these rows for the assumption check and the sample test instead of reading them again.
  // getDrift returns the newest 100, so with 100 or more the open ones are read again to be sure.
  const rows = withRows ? { pins, open: drift.length < 100 ? drift.filter((d) => d.status === 'open') : null } : undefined;
  return {
    issueKey,
    locked: true,
    rows,
    lockHash,
    lockfile,
    doneReadiness: doneReadiness(material, receiptGate),
    receiptGate,
    state: lock.state,
    lockedAt: Number(lock.locked_at),
    lockedBy: lock.locked_by,
    lockedReason: lock.locked_reason,
    sources,
    openChanges,
    history: changes.filter((c) => c.status !== 'open').slice(0, 20),
    counts: {
      sources: sources.length,
      sections: sources.reduce((n, s) => n + s.sections.length, 0),
      open: openChanges.length,
      material,
      agentReaders: new Set(receipts.filter((r) => r.reader_kind === 'agent').map((r) => r.reader_name)).size,
    },
  };
}

/** A person explicitly acknowledges the pinned context of a work item. */
export async function markRead({ issueKey, accountId }) {
  const pins = (await repo.getPins(issueKey)).filter((pin) => pin.section_key !== WHOLE_KEY);
  const now = Date.now();
  await repo.insertReceipts(
    pins.map((pin) => ({
      issueKey,
      sourceType: pin.source_type,
      sourceId: pin.source_id,
      sectionKey: pin.section_key,
      version: pin.version,
      versionLabel: pin.version_label,
      hash: pin.content_hash,
      readerKind: 'human',
      readerName: 'Acknowledged',
      accountId,
      now,
    })),
  );
  const lock = await repo.getLock(issueKey);
  const { lockHash } = buildLockfile(lock, await repo.getPins(issueKey));
  await recordEvents(issueKey, [
    { type: 'CONTEXT_ACKNOWLEDGED', actorKind: 'human', accountId, at: now, data: { lockHash, sections: pins.length } },
  ]);
  return { receipts: pins.length, lockHash };
}
