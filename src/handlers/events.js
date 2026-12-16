import * as repo from '../db/repo.js';
import { applyMigrations } from '../db/schema.js';
import { getIssue } from '../services/atlassian.js';
import { captureLock } from '../services/lock.js';
import { detectSource } from '../services/detect.js';
import { loadSource } from '../services/sources.js';
import { gateForIssue } from '../services/gate.js';
import { recordEvents } from '../services/ledger.js';

const WATCHED_FIELDS = new Set(['description', 'summary', 'Link', 'IssueParentAssociation', 'Parent', 'parent']);

/**
 * Jira: a work item moving to In Progress locks its context; moving to Done
 * closes the lock (it keeps watching, so Ship check can show context that
 * changed after shipping); edits to a pinned item's text are drift for every
 * work item that depends on it.
 */
export async function onIssueUpdated(event) {
  const issueKey = event?.issue?.key;
  if (!issueKey) return;
  const items = event?.changelog?.items || [];
  const statusChanged = items.some((item) => item.field === 'status');
  const textChanged = items.some((item) => WATCHED_FIELDS.has(item.field) || item.fieldId === 'description');
  const actor = event?.atlassianId || null;

  try {
    if (statusChanged) {
      const issue = await getIssue(issueKey);
      const category = issue.fields?.status?.statusCategory?.key;
      const lock = await repo.getLock(issueKey);
      if (category === 'indeterminate') {
        await captureLock(issueKey, { accountId: actor, reason: lock ? 'resumed' : 'started' });
        if (lock?.state === 'closed') await repo.setLockState(issueKey, 'active', Date.now());
      } else if (category === 'done' && lock) {
        await closeLock(issueKey, actor);
      }
    }

    if (textChanged) {
      const lock = await repo.getLock(issueKey);
      // New links in an active item's description are pinned straight away.
      if (lock?.state === 'active') await captureLock(issueKey, { accountId: null, reason: 'relinked' });
      // detectSource reads the item from Jira only when some lock pins it, so edits to
      // unrelated work items cost one SQL request and no REST call.
      await detectSource('issue', issueKey, { changedBy: actor });
    }
  } catch (error) {
    console.error(`Specmoor: issue event for ${issueKey} failed`, error.message);
  }
}

/**
 * Marks a lock closed when its work item reaches Done, once: the event
 * trigger and Specmoor's own Move to Done both call it, so the guide does not
 * wait for a lagging event and DONE_WHILE_BLOCKED is never recorded twice.
 */
export async function closeLock(issueKey, actor) {
  const lock = await repo.getLock(issueKey);
  if (!lock || lock.state === 'closed') return;
  await recordDoneWhileBlocked(issueKey, actor);
  await repo.setLockState(issueKey, 'closed', Date.now());
}

/**
 * Jira does not let apps attach a workflow validator themselves (ECO-911), so
 * on a workflow without the Specmoor validator a work item can still reach
 * Done while the gate says Blocked. When that happens it is recorded in the
 * hash-chained log, and the panel, the sidebar and Ship check show it, so no
 * item closes past the gate without a trace.
 */
async function recordDoneWhileBlocked(issueKey, actor) {
  try {
    const loaded = await gateForIssue(issueKey);
    if (!loaded || loaded.readiness.ready) return;
    await recordEvents(issueKey, [
      {
        type: 'DONE_WHILE_BLOCKED',
        actorKind: 'human',
        accountId: actor,
        data: { lockHash: loaded.lockHash, readiness: loaded.readiness.label, material: loaded.material, gate: loaded.gate.status },
      },
    ]);
  } catch (error) {
    console.warn(`Specmoor: could not check Done readiness for ${issueKey}: ${error.message}`);
  }
}

/** Confluence: a page (or live doc session) changed, so check every pin on it. */
export async function onPageUpdated(event) {
  const pageId = event?.content?.id;
  if (!pageId) return;
  try {
    const result = await detectSource('page', String(pageId), { changedBy: event?.atlassianId || null });
    if (result.changes.length) {
      console.log(`Specmoor: page ${pageId} changed ${result.changes.length} pinned section(s)`);
    }
  } catch (error) {
    console.error(`Specmoor: page event for ${pageId} failed`, error.message);
  }
}

/**
 * Every hour: product events can arrive late or not at all, so the sweep
 * compares each in-flight source's current version with its pins and
 * re-checks only the ones that moved. Hourly, not every five minutes: each
 * run costs Forge SQL requests on every installation, while the Jira and
 * Confluence triggers already catch edits as they happen and Check now
 * re-reads on demand.
 */
export async function onSweep() {
  const sources = await repo.getActiveSources(40);
  let checked = 0;
  for (const row of sources) {
    try {
      const live = await loadSource(row.source_type, row.source_id);
      const moved =
        row.source_type === 'page'
          ? Number(live.version || 0) > Number(row.version || 0)
          : (live.versionLabel || '') > (row.version_label || '');
      if (moved) {
        await detectSource(row.source_type, row.source_id, { source: live });
        checked += 1;
      }
    } catch (error) {
      console.warn(`Specmoor sweep: ${row.source_type} ${row.source_id}: ${error.message}`);
    }
  }
  return { sources: sources.length, checked };
}

export async function onInstalled() {
  await applyMigrations();
}

export async function runMigrations() {
  await applyMigrations();
}
