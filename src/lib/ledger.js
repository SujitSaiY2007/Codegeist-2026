import { createHash } from 'node:crypto';

/**
 * Hash chain for the Specmoor event log. Pure, so the chain rules are
 * unit-tested and the same code computes and verifies. This is tamper
 * evidence, not a signature: it shows that recorded events were not edited,
 * reordered or removed after the fact.
 */

export const GENESIS = '0'.repeat(64);

export const EVENT_TYPES = [
  'CONTEXT_LOCKED',
  'CONTEXT_PACK_ISSUED',
  'CONTEXT_DELTA_ISSUED',
  'CONTEXT_SECTION_RETRIEVED',
  'CONTEXT_ACKNOWLEDGED',
  'DRIFT_DETECTED',
  'DRIFT_RESOLVED',
  'CONTEXT_REBASED',
  'LOCK_VERIFIED',
  'NO_AGENT_ATTESTED',
  'CHANGE_NOTIFIED',
  'CHANGE_NOTIFY_REFUSED',
];

/** JSON with sorted keys, so the same event always hashes the same way. */
export function canonicalJson(value) {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object') {
    return `{${Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

export function sha256(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export function eventHash(prevHash, event) {
  return sha256(
    `${prevHash}\n${canonicalJson({
      issueKey: event.issueKey,
      seq: event.seq,
      type: event.type,
      actorKind: event.actorKind,
      actorName: event.actorName ?? null,
      accountId: event.accountId ?? null,
      data: event.data,
      at: event.at,
    })}`,
  );
}

/** Checks a work item's events (rows from sm_event, ordered by seq). */
export function verifyChain(rows) {
  let prev = GENESIS;
  let expectedSeq = 1;
  for (const row of rows) {
    const seq = Number(row.seq);
    if (seq !== expectedSeq) return { valid: false, events: rows.length, brokenAt: seq, reason: `Event ${expectedSeq} is missing` };
    if (row.prev_hash !== prev) return { valid: false, events: rows.length, brokenAt: seq, reason: 'Previous-hash link does not match' };
    const recomputed = eventHash(prev, {
      issueKey: row.issue_key,
      seq,
      type: row.event_type,
      actorKind: row.actor_kind,
      actorName: row.actor_name,
      accountId: row.account_id,
      data: row.data,
      at: Number(row.created_at),
    });
    if (recomputed !== row.hash) return { valid: false, events: rows.length, brokenAt: seq, reason: 'Event content was changed' };
    prev = row.hash;
    expectedSeq += 1;
  }
  return { valid: true, events: rows.length, head: prev };
}

/**
 * Builds the rows for events appended after `last` ({ seq, hash } of the
 * current head, or null): each links to the one before, so a batch can be
 * written in one request and still verifies like events written one by one.
 */
export function chainRecords(issueKey, events, last) {
  const records = [];
  let head = last;
  for (const event of events) {
    const seq = head ? Number(head.seq) + 1 : 1;
    const prevHash = head ? head.hash : GENESIS;
    const record = {
      issueKey,
      seq,
      type: event.type,
      actorKind: event.actorKind,
      actorName: event.actorName ? String(event.actorName).slice(0, 120) : null,
      accountId: event.accountId || null,
      data: canonicalJson(event.data || {}),
      at: event.at || Date.now(),
      prevHash,
    };
    record.hash = eventHash(prevHash, record);
    records.push(record);
    head = { seq, hash: record.hash };
  }
  return records;
}
