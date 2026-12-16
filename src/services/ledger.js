import * as repo from '../db/repo.js';
import { chainRecords, verifyChain } from '../lib/ledger.js';

/**
 * Appends events to a work item's hash-chained log in one SQL request (a
 * context pack writes one event per section, so this used to be one request
 * per event). seq is unique per work item: if another writer got there first
 * the multi-row insert fails as a whole, and we chain onto the new head and
 * try again instead of forking the log.
 */
export async function appendEvents(issueKey, events) {
  if (!events.length) return;
  let last = await repo.getLastEvent(issueKey);
  for (let start = 0; start < events.length; start += 50) {
    const batch = events.slice(start, start + 50);
    for (let attempt = 0; ; attempt += 1) {
      const records = chainRecords(issueKey, batch, last);
      try {
        await repo.insertEvents(records);
        last = records[records.length - 1];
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
    console.error(`Specmoor: could not append ${events.length} event(s) for ${issueKey}`, error.message);
  }
}

export async function verifyLog(issueKey) {
  const rows = await repo.getEvents(issueKey);
  return { issueKey, ...verifyChain(rows) };
}

export async function getEventLog(issueKey, limit = 50) {
  return eventLogFrom(await repo.getEvents(issueKey), limit);
}

/** The newest events first, from rows already read. */
export function eventLogFrom(rows, limit = 50) {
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
