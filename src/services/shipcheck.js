import * as repo from '../db/repo.js';
import { getProjectVersions, searchIssues } from './atlassian.js';
import { freshness } from '../lib/drift.js';
import { emailAlertStatus, emailEnabled } from '../lib/notify.js';

/**
 * Ship check: for each release (fix version) of a project, which work items
 * were built on context that is still current, which have unreviewed changes,
 * and which shipped on context that changed afterwards.
 */
export async function getShipCheck(projectKey) {
  const versions = (await getProjectVersions(projectKey)) || [];
  const relevant = [
    ...versions.filter((v) => !v.released && !v.archived),
    ...versions.filter((v) => v.released && !v.archived).slice(-3).reverse(),
  ].slice(0, 8);

  const issues = await searchIssues(
    relevant.length
      ? `project = "${projectKey}" AND fixVersion in (${relevant.map((v) => v.id).join(',')}) ORDER BY key`
      : `project = "${projectKey}" AND statusCategory != Done ORDER BY updated DESC`,
    ['summary', 'status', 'assignee', 'fixVersions'],
    200,
  );

  const keys = issues.map((issue) => issue.key);
  const [locks, drift, receipts, bypassed] = await Promise.all([
    repo.getLocks(keys),
    repo.getDriftSummaryForIssues(keys),
    repo.countReceiptsForIssues(keys),
    repo.getEventsForIssues(keys, ['DONE_WHILE_BLOCKED']),
  ]);
  const doneWhileBlocked = new Set(bypassed.map((e) => e.issue_key));
  const lockBy = new Map(locks.map((l) => [l.issue_key, l]));
  const driftBy = new Map(drift.map((d) => [d.issue_key, d]));
  const receiptsBy = new Map(receipts.map((r) => [r.issue_key, r]));

  const rows = issues.map((issue) => {
    const d = driftBy.get(issue.key) || {};
    const state = freshness({
      hasLock: lockBy.has(issue.key),
      openDrift: Number(d.open_material || 0),
      openAfterDone: Number(d.open_after_done || 0),
    });
    return {
      key: issue.key,
      summary: issue.fields?.summary,
      status: issue.fields?.status?.name,
      statusCategory: issue.fields?.status?.statusCategory?.key,
      assignee: issue.fields?.assignee?.accountId || null,
      versions: (issue.fields?.fixVersions || []).map((v) => String(v.id)),
      freshness: state,
      openChanges: Number(d.open_drift || 0),
      materialChanges: Number(d.open_material || 0),
      resolved: Number(d.resolved || 0),
      readers: Number(receiptsBy.get(issue.key)?.readers || 0),
      doneWhileBlocked: doneWhileBlocked.has(issue.key) && issue.fields?.status?.statusCategory?.key === 'done',
    };
  });

  const summarise = (items) => ({
    total: items.length,
    fresh: items.filter((i) => i.freshness === 'fresh').length,
    drifted: items.filter((i) => i.freshness === 'drifted').length,
    shippedStale: items.filter((i) => i.freshness === 'shipped-stale').length,
    unlocked: items.filter((i) => i.freshness === 'unlocked').length,
    doneWhileBlocked: items.filter((i) => i.doneWhileBlocked).length,
  });

  const releases = relevant.length
    ? relevant.map((version) => {
        const items = rows.filter((row) => row.versions.includes(String(version.id)));
        const counts = summarise(items);
        const locked = counts.total - counts.unlocked;
        return {
          id: String(version.id),
          name: version.name,
          released: Boolean(version.released),
          releaseDate: version.releaseDate || null,
          counts,
          confidence: locked ? Math.round((counts.fresh / locked) * 100) : null,
          items,
        };
      })
    : [{ id: 'in-flight', name: 'In-flight work (no releases yet)', released: false, counts: summarise(rows), confidence: null, items: rows }];

  const lastEmail = await repo.getLatestEmailEvent().catch(() => null);
  const emailAlerts = emailAlertStatus({ enabled: emailEnabled(process.env.SPECMOOR_EMAIL), last: lastEmail });
  return { projectKey, releases, emailAlerts };
}
