import * as repo from '../db/repo.js';
import { SAMPLE_TITLE } from './sample.js';
import { tourState } from '../lib/tour.js';

/**
 * Data behind the judge guide and the one-click demo. Both exist only for
 * the sample: real work items and pages never show them, and
 * `forge variables set SPECMOOR_GUIDE off` hides them everywhere.
 */

export function guideEnabled(value = process.env.SPECMOOR_GUIDE) {
  return String(value || 'on').trim().toLowerCase() !== 'off';
}

const TOUR_EVENTS = ['CONTEXT_PACK_ISSUED', 'DRIFT_DETECTED', 'DRIFT_RESOLVED', 'LOCK_VERIFIED', 'NO_AGENT_ATTESTED', 'CHANGE_EXPLAINED', 'PROOF_CHECKED'];

/** The newest sample in a project, its focus work item and the tour state from its event log. */
export async function guideData(projectKey) {
  const sample = await repo.findSamplePage(projectKey, SAMPLE_TITLE);
  if (!sample) return { state: tourState({ hasSample: false }), focus: null, items: [] };
  const pinned = await repo.getIssuesPinningSource('page', sample.source_id);
  const keys = pinned.map((row) => row.issue_key);
  const events = await repo.getEventsForIssues(keys, TOUR_EVENTS);
  const state = tourState({ hasSample: true, events, lockStates: pinned.map((row) => row.state) });
  // The item built only on the Refunds section is the one every step follows.
  const byFewest = [...pinned].sort((a, b) => Number(a.sections) - Number(b.sections));
  const focus = pinned.find((row) => /refund window/i.test(row.summary || '')) || byFewest[0] || null;
  return {
    state,
    pageId: String(sample.source_id),
    pageTitle: sample.source_title,
    pageUrl: sample.source_link || null,
    focus: focus ? focus.issue_key : null,
    focusSummary: focus ? focus.summary : null,
    others: pinned.filter((row) => row !== focus).map((row) => row.issue_key),
    items: pinned.map((row) => ({ key: row.issue_key, summary: row.summary, state: row.state, openChanges: Number(row.open_drift || 0) })),
  };
}

/** The project of a sample page, or null when the page is not a Specmoor sample. */
export async function sampleProjectForPage(pageId) {
  const pinned = await repo.getIssuesPinningSource('page', String(pageId));
  if (!pinned.length) return null;
  const lock = await repo.getLock(pinned[0].issue_key);
  const isSample = await repo.pinsPageTitled(pinned[0].issue_key, SAMPLE_TITLE);
  return isSample && lock ? lock.project_key : null;
}
