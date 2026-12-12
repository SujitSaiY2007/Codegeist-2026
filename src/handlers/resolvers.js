import Resolver from '@forge/resolver';
import * as repo from '../db/repo.js';
import { captureLock } from '../services/lock.js';
import { detectForIssue, resolveDrift } from '../services/detect.js';
import { getEventLog, verifyLog } from '../services/ledger.js';
import { runEvaluation } from '../lib/evalset.js';
import { runReceiptEvaluation } from '../lib/receipteval.js';
import { GUARDRAIL } from '../lib/guardrail.js';
import { findImpactedWork, getContextDelta, getContextPack, getContextStatus, markRead } from '../services/receipts.js';
import { getShipCheck } from '../services/shipcheck.js';
import { createSample, SAMPLE_TITLE, simulateCosmeticChange, simulateSpecChange } from '../services/sample.js';
import { issueAccess } from '../services/atlassian.js';
import { attestNoAgent, staleAgentWorkForPage, staleAgentWorkForProject, verifyLock } from '../services/gate.js';
import { nextStep, tourState } from '../lib/tour.js';
import { SAMPLE_AGENT } from '../lib/nextstep.js';
import { checkAssumptions, firstSentences, recordAssumptions, visibleTo } from '../services/assumptions.js';
import { runAssumptionEvaluation } from '../lib/assumptions.js';
import { runDemoStep } from '../services/demo.js';

/**
 * Resolvers for the UI Kit surfaces. The work item, project and page always
 * come from the product context Forge supplies, never from the browser, so a
 * person can only act on what they are looking at.
 */

const resolver = new Resolver();

function issueKeyOf(req) {
  const key = req.context?.extension?.issue?.key;
  if (!key) throw new Error('Open Specmoor from a work item.');
  return key;
}

function projectKeyOf(req) {
  const key = req.context?.extension?.project?.key;
  if (!key) throw new Error('Open Specmoor from a project.');
  return key;
}

function pageIdOf(req) {
  const id = req.context?.extension?.content?.id;
  if (!id) throw new Error('Open Specmoor from a Confluence page.');
  return String(id);
}

function parseData(data) {
  try {
    return JSON.parse(data || '{}');
  } catch {
    return {};
  }
}

async function panel(issueKey) {
  const status = await getContextStatus(issueKey);
  if (!status.locked) return { ...status, issueKey, guardrail: GUARDRAIL };
  const [isSample, bypassed, assumptions] = await Promise.all([
    repo.pinsPageTitled(issueKey, SAMPLE_TITLE),
    repo.getEventsForIssues([issueKey], ['DONE_WHILE_BLOCKED']),
    checkAssumptions(issueKey).catch(() => ({ items: [] })),
  ]);
  // Shown while the item is still in Done; the event itself stays in the log either way.
  const last = status.state === 'closed' ? bypassed[bypassed.length - 1] : null;
  return {
    ...status,
    issueKey,
    isSample,
    assumptions: visibleTo(assumptions, status.sources),
    doneWhileBlocked: last ? { at: Number(last.created_at), accountId: last.account_id, readiness: parseData(last.data).readiness || null } : null,
    validatorBlocks: !status.doneReadiness.ready,
    guardrail: GUARDRAIL,
  };
}

resolver.define('getPanel', async (req) => panel(issueKeyOf(req)));

resolver.define('lockNow', async (req) => {
  const issueKey = issueKeyOf(req);
  const result = await captureLock(issueKey, { accountId: req.context.accountId, reason: 'manual', userFallback: true });
  return { result, panel: await panel(issueKey) };
});

resolver.define('checkNow', async (req) => {
  const issueKey = issueKeyOf(req);
  const lock = await repo.getLock(issueKey);
  const captured = lock?.state === 'active' ? await captureLock(issueKey, { reason: 'relinked', userFallback: true }) : null;
  const results = await detectForIssue(issueKey, { userFallback: true });
  const warnings = [...(captured?.warnings || []), ...results.filter((r) => r.error)];
  return { warnings, panel: await panel(issueKey) };
});

resolver.define('resolve', async (req) => {
  const issueKey = issueKeyOf(req);
  const { ids, outcome, note, ref } = req.payload || {};
  const result = await resolveDrift({ issueKey, driftIds: ids, outcome, note, ref, accountId: req.context.accountId });
  return { result, panel: await panel(issueKey) };
});

/**
 * The built-in sample agent, for sites without Rovo and without an MCP
 * client. It only works on the one-click sample's work items, writes its
 * receipts under the name "Sample agent", and runs the same code as the
 * get-context-pack, get-context-delta and verify-lock MCP tools.
 */
resolver.define('sampleAgent', async (req) => {
  const issueKey = issueKeyOf(req);
  if (!(await repo.pinsPageTitled(issueKey, SAMPLE_TITLE))) {
    throw new Error('The sample agent only works on the sample work items. Use a real coding agent over MCP, or the Specmoor Steward in Rovo.');
  }
  const accountId = req.context.accountId;
  const step = req.payload?.step;
  let message;
  if (step === 'pack') {
    const r = await getContextPack({ issueKey, readerName: SAMPLE_AGENT, readerKind: 'agent', accountId });
    const a = await recordAssumptions({ issueKey, readerName: SAMPLE_AGENT, text: await firstSentences(issueKey), accountId });
    message = `Sample agent pulled the context pack: ${r.receiptsWritten} section receipt(s) at the current version, and recorded ${a.recorded.length} sentence(s) its work relies on.`;
  } else if (step === 'delta') {
    const r = await getContextDelta({ issueKey, readerName: SAMPLE_AGENT, readerKind: 'agent', accountId });
    const changed = r.changed?.length || 0;
    if (r.status === 'first-read') message = 'Sample agent had no earlier receipt, so it pulled the full context pack.';
    else if (changed) {
      await recordAssumptions({ issueKey, readerName: SAMPLE_AGENT, text: await firstSentences(issueKey), accountId });
      message = `Sample agent pulled the delta: ${changed} changed section(s), each with a word diff against the version it read. Its receipts now match the lock, and it recorded what its updated work relies on.`;
    }
    else message = 'Sample agent pulled the delta: nothing changed since its last read.';
  } else if (step === 'verify') {
    const r = await verifyLock({ issueKey, agentName: SAMPLE_AGENT, accountId });
    message = `verify-lock: ${r.verdict}. ${r.guidance}`;
  } else {
    throw new Error('Unknown step.');
  }
  return { message, panel: await panel(issueKey) };
});

resolver.define('getEventLog', async (req) => {
  const issueKey = issueKeyOf(req);
  const [events, verification] = await Promise.all([getEventLog(issueKey, 40), verifyLog(issueKey)]);
  return { events, verification };
});

resolver.define('getGuardrail', async () => ({ text: GUARDRAIL }));

resolver.define('runEvaluation', async () => ({ ...runEvaluation(), receipts: runReceiptEvaluation(), assumptions: runAssumptionEvaluation() }));

resolver.define('markRead', async (req) => {
  const issueKey = issueKeyOf(req);
  await markRead({ issueKey, accountId: req.context.accountId });
  return { panel: await panel(issueKey) };
});

resolver.define('attestNoAgent', async (req) => {
  const issueKey = issueKeyOf(req);
  await attestNoAgent({ issueKey, accountId: req.context.accountId });
  return { panel: await panel(issueKey) };
});

resolver.define('resetLock', async (req) => {
  const issueKey = issueKeyOf(req);
  await repo.deleteLock(issueKey);
  return { panel: await panel(issueKey) };
});

resolver.define('getByline', async (req) => {
  const impact = await findImpactedWork({ sourceType: 'page', sourceId: pageIdOf(req) });
  // Only list work items the viewer can open.
  const visible = [];
  for (const item of impact.items) {
    if ((await issueAccess(item.issueKey)) !== 'denied') visible.push(item);
  }
  // Agent work built on an older version of this page, on items the viewer can open.
  const allowed = new Set(visible.map((item) => item.issueKey));
  const stale = await staleAgentWorkForPage(pageIdOf(req));
  const rows = stale.rows.filter((row) => allowed.has(row.issueKey));
  return { ...impact, items: visible, staleAgentWork: rows };
});

resolver.define('getStaleAgentWork', async (req) => {
  const result = await staleAgentWorkForProject(projectKeyOf(req));
  const visible = [];
  const access = new Map();
  for (const row of result.rows) {
    if (!access.has(row.issueKey)) access.set(row.issueKey, (await issueAccess(row.issueKey)) !== 'denied');
    if (access.get(row.issueKey)) visible.push(row);
  }
  return { ...result, rows: visible };
});

resolver.define('getShipCheck', async (req) => getShipCheck(projectKeyOf(req)));

resolver.define('createSample', async (req) => {
  const projectKey = projectKeyOf(req);
  return createSample({ projectKey, spaceKey: req.payload?.spaceKey || null, accountId: req.context.accountId });
});

resolver.define('getTour', async (req) => {
  const projectKey = projectKeyOf(req);
  const sample = await repo.findSamplePage(projectKey, SAMPLE_TITLE);
  if (!sample) {
    const state = tourState({ hasSample: false });
    return { state, next: nextStep(state), items: [] };
  }
  const pinned = await repo.getIssuesPinningSource('page', sample.source_id);
  const keys = pinned.map((row) => row.issue_key);
  const events = await repo.getEventsForIssues(keys, ['CONTEXT_PACK_ISSUED', 'DRIFT_DETECTED', 'DRIFT_RESOLVED', 'LOCK_VERIFIED', 'NO_AGENT_ATTESTED', 'CHANGE_EXPLAINED']);
  const state = tourState({ hasSample: true, events, lockStates: pinned.map((row) => row.state) });
  // The item built only on the Refunds section is the one the testing steps follow.
  const byFewest = [...pinned].sort((a, b) => Number(a.sections) - Number(b.sections));
  const refund = pinned.find((row) => /refund window/i.test(row.summary || '')) || byFewest[0] || null;
  return {
    state,
    next: nextStep(state),
    pageId: String(sample.source_id),
    pageTitle: sample.source_title,
    focus: refund ? refund.issue_key : null,
    items: pinned.map((row) => ({ key: row.issue_key, summary: row.summary, state: row.state, openChanges: Number(row.open_drift || 0) })),
  };
});

/** One step of the one-click demo; the steps run in order from Ship check. */
resolver.define('demoStep', async (req) => runDemoStep({ projectKey: projectKeyOf(req), step: String(req.payload?.step || ''), accountId: req.context.accountId }));

resolver.define('simulateCosmetic', async (req) => {
  const projectKey = projectKeyOf(req);
  const sample = await repo.findSamplePage(projectKey, SAMPLE_TITLE);
  if (!sample) throw new Error('Create the sample first.');
  return simulateCosmeticChange({ pageId: sample.source_id });
});

resolver.define('simulateChange', async (req) => {
  const projectKey = projectKeyOf(req);
  const sample = await repo.findSamplePage(projectKey, SAMPLE_TITLE);
  if (!sample) throw new Error('Create the sample first.');
  return simulateSpecChange({ pageId: sample.source_id });
});

export const handler = resolver.getDefinitions();
