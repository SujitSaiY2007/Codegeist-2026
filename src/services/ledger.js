import * as repo from '../db/repo.js';
import { canonicalJson, eventHash, GENESIS, verifyChain } from '../lib/ledger.js';

/**
 * Appends events to a work item's hash-chained log. seq is unique per work
 * item, so if another writer got there first the insert fails and we chain
 * onto the new head instead of forking the log.
 */
export async function appendEvents(issueKey, events) {
  let last = await repo.getLastEvent(issueKey);
  for (const event of events) {
    for (let attempt = 0; ; attempt += 1) {
      const seq = last ? Number(last.seq) + 1 : 1;
      const prevHash = last ? last.hash : GENESIS;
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
      try {
        await repo.insertEvent(record);
        last = { seq, hash: record.hash };
        break;
      } catch (error) {
        if (attempt >= 3) throw error;
        last = await repo.getLastEvent(issueKey);
      }
    }
  }
}

/** Best effort: the log must never stop the work it records. */
export async function recordEvents(issueKey, events) {
  try {
    await appendEvents(issueKey, events);
  } catch (error) {
    console.error(`ContextLock: could not append ${events.length} event(s) for ${issueKey}`, error.message);
  }
}

export async function verifyLog(issueKey) {
  const rows = await repo.getEvents(issueKey);
  return { issueKey, ...verifyChain(rows) };
}

export async function getEventLog(issueKey, limit = 50) {
  const rows = await repo.getEvents(issueKey);
  return rows
    .slice(-limit)
    .reverse()
    .map((row) => ({
      seq: Number(row.seq),
      type: row.event_type,
      actorKind: row.actor_kind,
      actorName: row.actor_name,
      accountId: row.account_id,
      at: Number(row.created_at),
      data: JSON.parse(row.data || '{}'),
      hash: row.hash,
    }));
}
