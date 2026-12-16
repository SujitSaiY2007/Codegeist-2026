import * as repo from '../db/repo.js';
import { loadSource, sourceKey } from './sources.js';
import { computeDrift, WHOLE_KEY } from '../lib/drift.js';
import { classifyChange } from '../lib/classify.js';
import { recordEvents } from './ledger.js';
import { notifySpecChange } from './notify.js';

function groupBy(items, keyOf) {
  const groups = new Map();
  for (const item of items) {
    const key = keyOf(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return groups;
}

async function recordChange({ lock, change, source, changedBy, now, openDrift = null, events = null }) {
  const sectionKey = change.pin ? change.pin.section_key : change.section.key;
  const afterText = change.section ? change.section.text : '';
  const toHash = change.section ? change.section.hash : 'removed';
  const beforeText = change.pin ? change.pin.content_text || '' : '';
  const { severity, reason, markers } = classifyChange(change.changeType, beforeText, afterText);

  const drift = {
    issueKey: lock.issue_key,
    sourceType: source.sourceType,
    sourceId: source.sourceId,
    sourceTitle: source.title,
    sourceLink: source.link,
    relation: change.pin?.relation || 'spec',
    sectionKey,
    sectionTitle: change.section ? change.section.path || change.section.title : change.pin.section_title,
    changeType: change.changeType,
    severity,
    severityReason: reason,
    markers: markers.join(',') || null,
    fromVersion: change.pin?.version ?? null,
    fromLabel: change.pin?.version_label ?? null,
    toVersion: source.version,
    toLabel: source.versionLabel,
    toHash,
    beforeText,
    afterText,
    changedBy,
    afterDone: lock.state === 'closed',
    now,
  };

  const open = openDrift
    ? openDrift.get(`${lock.issue_key}#${sectionKey}`) || null
    : await repo.getOpenDriftForSection(lock.issue_key, source.sourceType, source.sourceId, sectionKey);
  let id;
  if (open) {
    if (open.to_hash === toHash) return null;
    await repo.supersedeDrift(open.id, drift);
    id = open.id;
  } else {
    id = await repo.insertDrift(drift);
  }
  if (openDrift) openDrift.set(`${lock.issue_key}#${sectionKey}`, { ...(open || {}), id, issue_key: lock.issue_key, section_key: sectionKey, to_hash: toHash });
  const event = {
    type: 'DRIFT_DETECTED',
    actorKind: 'system',
    accountId: changedBy,
    data: {
      changeId: String(id),
      source: `${source.sourceType}:${source.sourceId}`,
      section: sectionKey,
      changeType: change.changeType,
      severity,
      markers,
      from: drift.fromLabel,
      to: drift.toLabel,
      sha256: toHash,
      superseded: Boolean(open),
    },
  };
  // detectSource collects the events of one work item and writes them in one request.
  if (events) events.push(event);
  else await recordEvents(lock.issue_key, [event]);
  return { ...drift, id, superseded: Boolean(open) };
}

/**
 * Compares every pin on a source with the source as it is now. Idempotent:
 * it always reads the live source, so late, duplicated or out-of-order
 * events, the sweep and "Check now" all converge on the same result.
 */
export async function detectSource(sourceType, sourceId, { changedBy = null, userFallback = false, source = null } = {}) {
  const pins = await repo.getPinsForSource(sourceType, sourceId);
  if (!pins.length) return { sourceType, sourceId, checked: 0, changes: [], flaggedIssues: [], revertedIssues: [], emailed: [], emailRefused: [] };

  const live = source || (await loadSource(sourceType, sourceId, { userFallback }));
  if (live.title && pins.some((pin) => pin.source_title !== live.title)) {
    await repo.updateSourceTitle(sourceType, sourceId, live.title);
  }

  const byIssue = groupBy(pins, (pin) => pin.issue_key);
  const [lockRows, openRows] = await Promise.all([repo.getLocks([...byIssue.keys()]), repo.getOpenDriftForSource(sourceType, sourceId)]);
  const locks = new Map(lockRows.map((lock) => [lock.issue_key, lock]));
  // Open changes on this source, read once rather than once per section and work item.
  const openDrift = new Map(openRows.map((row) => [`${row.issue_key}#${row.section_key}`, row]));
  const now = Date.now();
  const recorded = [];
  const reverted = [];
  const emailed = [];
  const emailRefused = [];

  for (const [issueKey, issuePins] of byIssue) {
    const lock = locks.get(issueKey);
    if (!lock) continue;
    const { changes, unchanged } = computeDrift(issuePins, live.sections);
    const issueChanges = [];
    const events = [];
    for (const change of changes) {
      const result = await recordChange({ lock, change, source: live, changedBy: changedBy || live.changedBy, now, openDrift, events });
      if (result) {
        recorded.push(result);
        issueChanges.push(result);
      }
    }
    // A section edited back to its pinned text no longer needs a review.
    for (const { pin } of unchanged) {
      const open = openDrift.get(`${issueKey}#${pin.section_key}`);
      if (open) {
        reverted.push(issueKey);
        await repo.closeDrift(open.id, { status: 'reverted', accountId: null, note: 'Section returned to its pinned text', now });
        events.push({ type: 'DRIFT_RESOLVED', actorKind: 'system', at: now, data: { changeId: String(open.id), section: pin.section_key, outcome: 'reverted' } });
      }
    }
    await recordEvents(issueKey, events);
    if (issueChanges.length) {
      const email = await notifySpecChange(lock, issueChanges);
      if (email.sent) emailed.push(issueKey);
      else if (email.reason && email.reason !== 'disabled') emailRefused.push({ issueKey, reason: email.reason });
    }
  }

  return {
    sourceType,
    sourceId,
    checked: byIssue.size,
    changes: recorded,
    flaggedIssues: [...new Set(recorded.map((change) => change.issueKey))],
    revertedIssues: [...new Set(reverted)],
    emailed,
    emailRefused,
  };
}

/** Re-checks every source one work item depends on ("Check now"). */
export async function detectForIssue(issueKey, options = {}) {
  const pins = await repo.getPins(issueKey);
  const sources = [...new Map(pins.map((pin) => [sourceKey(pin.source_type, pin.source_id), pin])).values()];
  const results = [];
  for (const pin of sources) {
    try {
      results.push(await detectSource(pin.source_type, pin.source_id, options));
    } catch (error) {
      results.push({ sourceType: pin.source_type, sourceId: pin.source_id, error: error.message, status: error.status });
    }
  }
  return results;
}

export const RESOLUTIONS = {
  'code-updated': 'Code updated',
  'no-change-needed': 'No change needed',
  'not-relevant': 'Not relevant',
};

/**
 * Resolves changes. Resolution and rebase are separate facts: the resolution
 * records what was done about the work (code updated, no change needed, not
 * relevant), with a required note and an optional pull request or test
 * reference; the rebase moves the lock to the new version. Both are logged.
 */
export async function resolveDrift({ issueKey, driftIds = null, outcome, note, ref = null, accountId = null }) {
  if (!RESOLUTIONS[outcome]) throw new Error('Choose code updated, no change needed, or not relevant.');
  const cleanNote = String(note || '').trim();
  if (cleanNote.length < 3) throw new Error('Add a short note that says why.');
  const now = Date.now();
  const open = await repo.getDrift(issueKey, 'open');
  const wanted = driftIds && driftIds.length ? new Set(driftIds.map(String)) : null;
  const targets = open.filter((drift) => !wanted || wanted.has(String(drift.id)));
  if (!targets.length) return { resolved: 0 };

  const pins = await repo.getPins(issueKey);
  const findPin = (drift, key) =>
    pins.find((pin) => pin.source_type === drift.source_type && pin.source_id === drift.source_id && pin.section_key === key);
  const receipts = [];
  const events = [];

  for (const drift of targets) {
    const pin = findPin(drift, drift.section_key);
    if ((drift.change_type === 'MODIFIED' || drift.change_type === 'RENAMED') && pin) {
      await repo.movePin(pin.id, {
        version: drift.to_version,
        versionLabel: drift.to_label,
        hash: drift.to_hash,
        text: drift.after_text,
        title: drift.section_title,
        now,
      });
    } else if (drift.change_type === 'REMOVED' && pin) {
      await repo.deletePin(pin.id);
    } else if (drift.change_type === 'ADDED') {
      await repo.insertPin({
        issueKey,
        sourceType: drift.source_type,
        sourceId: drift.source_id,
        sourceTitle: drift.source_title,
        sourceLink: drift.source_link,
        relation: drift.relation || 'spec',
        sectionKey: drift.section_key,
        sectionTitle: drift.section_title,
        version: drift.to_version,
        versionLabel: drift.to_label,
        hash: drift.to_hash,
        text: drift.after_text,
        now,
      });
    }

    const whole = findPin(drift, WHOLE_KEY);
    if (whole && drift.to_version && Number(drift.to_version) > Number(whole.version || 0)) {
      await repo.movePin(whole.id, {
        version: drift.to_version,
        versionLabel: drift.to_label,
        hash: whole.content_hash,
        text: '',
        title: null,
        now,
      });
    }

    await repo.closeDrift(drift.id, { status: 'resolved', resolution: outcome, ref, accountId, note: cleanNote, now });
    const source = `${drift.source_type}:${drift.source_id}`;
    events.push(
      {
        type: 'DRIFT_RESOLVED',
        actorKind: 'human',
        accountId,
        at: now,
        data: { changeId: String(drift.id), source, section: drift.section_key, outcome, note: cleanNote.slice(0, 500), ref: ref || null },
      },
      {
        type: 'CONTEXT_REBASED',
        actorKind: 'human',
        accountId,
        at: now,
        data: { source, section: drift.section_key, from: drift.from_label, to: drift.to_label, sha256: drift.change_type === 'REMOVED' ? null : drift.to_hash },
      },
    );
    if (accountId && drift.change_type !== 'REMOVED') {
      receipts.push({
        issueKey,
        sourceType: drift.source_type,
        sourceId: drift.source_id,
        sectionKey: drift.section_key,
        version: drift.to_version,
        versionLabel: drift.to_label,
        hash: drift.to_hash,
        readerKind: 'human',
        readerName: 'Resolved change',
        accountId,
        now,
      });
    }
  }

  if (receipts.length) await repo.insertReceipts(receipts);
  await recordEvents(issueKey, events);
  return { resolved: targets.length, outcome };
}
