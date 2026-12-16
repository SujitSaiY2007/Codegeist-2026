import Resolver from '@forge/resolver';
import * as repo from '../db/repo.js';
import { captureLock } from '../services/lock.js';
import { detectForIssue, resolveDrift } from '../services/detect.js';
import { eventLogFrom, verifyLog } from '../services/ledger.js';
import { verifyChain } from '../lib/ledger.js';
import { runEvaluation } from '../lib/evalset.js';
import { runReceiptEvaluation } from '../lib/receipteval.js';
import { GUARDRAIL } from '../lib/guardrail.js';
import { findImpactedWork, getContextDelta, getContextPack, getContextStatus, markRead } from '../services/receipts.js';
import { getShipCheck } from '../services/shipcheck.js';
import { createSample, SAMPLE_TITLE, simulateCosmeticChange, simulateSpecChange } from '../services/sample.js';
import { canEditIssue, getSiteBaseUrl, issueAccess } from '../services/atlassian.js';
import { attestNoAgent, staleAgentWorkForPage, staleAgentWorkForProject, verifyLock } from '../services/gate.js';
import { SAMPLE_AGENT } from '../lib/nextstep.js';
import { checkAssumptions, firstSentences, recordAssumptions, visibleTo } from '../services/assumptions.js';
import { runAssumptionEvaluation } from '../lib/assumptions.js';
import { runDemoStep } from '../services/demo.js';
import { guideData, guideEnabled, sampleProjectForPage } from '../services/guide.js';
import { moveToDone } from '../services/sample.js';
import { noteExplained } from '../services/explained.js';
import { narrate } from '../lib/demo.js';
import { recordEvents } from '../services/ledger.js';
import { closeLock } from './events.js';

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
  // On a work item, the project is the key's prefix when Jira does not send it.
  const key = req.context?.extension?.project?.key || String(req.context?.extension?.issue?.key || '').split('-')[0];
  if (!key) throw new Error('Open Specmoor from a project.');
  return key;
}

/** Changes to the gate and the audit record need permission to edit the work item, not just to view it. */
async function editableIssueOf(req) {
  const issueKey = issueKeyOf(req);
  if (!(await canEditIssue(issueKey))) throw new Error(`You need permission to edit ${issueKey} to do this.`);
  return issueKey;
}

/** Sample-only actions refuse real work items. */
async function sampleIssueOf(req) {
  const issueKey = issueKeyOf(req);
  if (!(await repo.pinsPageTitled(issueKey, SAMPLE_TITLE))) throw new Error('This only works on the sample work items.');
  return issueKey;
}

function assertGuide() {
  if (!guideEnabled()) throw new Error('The guide and demo are turned off for this environment (SPECMOOR_GUIDE).');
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
  const { rows, ...status } = await getContextStatus(issueKey, { withRows: true });
  if (!status.locked) return { ...status, issueKey, guardrail: GUARDRAIL };
  // The sample test and the assumption check reuse the pins and open changes already read.
  const isSample = rows.pins.some((pin) => pin.source_type === 'page' && String(pin.source_title || '').startsWith(SAMPLE_TITLE));
  const [bypassed, assumptions] = await Promise.all([
    // Shown only while the item is in Done, so only read then; the event itself stays in the log either way.
    status.state === 'closed' ? repo.getEventsForIssues([issueKey], ['DONE_WHILE_BLOCKED']) : [],
    checkAssumptions(issueKey, rows.open ? rows : null).catch(() => ({ items: [] })),
  ]);
  const last = bypassed[bypassed.length - 1] || null;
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
  const issueKey = await editableIssueOf(req);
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
  if (step === 'catchup') {
    const d = await getContextDelta({ issueKey, readerName: SAMPLE_AGENT, readerKind: 'agent', accountId });
    if (d.changed?.length) await recordAssumptions({ issueKey, readerName: SAMPLE_AGENT, text: await firstSentences(issueKey), accountId });
    const v = await verifyLock({ issueKey, agentName: SAMPLE_AGENT, accountId });
    message = `Sample agent pulled the delta (${d.changed?.length || 0} changed section(s)), then verify-lock said ${v.verdict}.`;
    return { message, panel: await panel(issueKey) };
  }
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
  // One read of the log serves both the list and the chain check.
  const rows = await repo.getEvents(issueKey);
  return { events: eventLogFrom(rows, 40), verification: { issueKey, ...verifyChain(rows) } };
});

resolver.define('getGuardrail', async () => ({ text: GUARDRAIL }));

resolver.define('runEvaluation', async () => ({ ...runEvaluation(), receipts: runReceiptEvaluation(), assumptions: runAssumptionEvaluation() }));

resolver.define('markRead', async (req) => {
  const issueKey = issueKeyOf(req);
  await markRead({ issueKey, accountId: req.context.accountId });
  return { panel: await panel(issueKey) };
});

resolver.define('attestNoAgent', async (req) => {
  const issueKey = await editableIssueOf(req);
  await attestNoAgent({ issueKey, accountId: req.context.accountId });
  return { panel: await panel(issueKey) };
});

resolver.define('resetLock', async (req) => {
  const issueKey = await editableIssueOf(req);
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

/**
 * The judge guide for whatever surface asks: Ship check, a sample work item
 * or the sample spec page. Real work items and pages get { enabled: false }.
 */
resolver.define('getGuide', async (req) => {
  if (!guideEnabled()) return { enabled: false, reason: 'off' };
  const ext = req.context?.extension || {};
  const since = req.payload?.since ? String(req.payload.since) : null;
  // Cheap repeat check: one SQL request, and no data, while nothing in the sample's project changed.
  // On a page the project comes from the earlier answer; a wrong one only ever means a full reload.
  const hinted = String(req.payload?.projectKey || '');
  const stampProject = ext.content?.id ? (/^[A-Z][A-Z0-9_]{0,19}$/.test(hinted) ? hinted : null) : projectKeyOf(req);
  let stamp = since && stampProject ? await repo.guideStamp(stampProject) : null;
  if (since && stamp && since === stamp) return { unchanged: true };
  if (ext.issue?.key) {
    if (!(await repo.pinsPageTitled(ext.issue.key, SAMPLE_TITLE))) return { enabled: false };
    stamp = stamp || (await repo.guideStamp(projectKeyOf(req)));
    return { enabled: true, stamp, place: { kind: 'issue', issueKey: ext.issue.key }, projectKey: projectKeyOf(req), ...(await guideData(projectKeyOf(req))) };
  }
  if (ext.content?.id) {
    const projectKey = await sampleProjectForPage(ext.content.id);
    if (!projectKey) return { enabled: false };
    const siteUrl = (await getSiteBaseUrl().catch(() => '')).replace(/\/$/, '');
    const pageStamp = projectKey === stampProject && stamp ? stamp : await repo.guideStamp(projectKey);
    return { enabled: true, stamp: pageStamp, place: { kind: 'page', pageId: String(ext.content.id) }, projectKey, siteUrl, ...(await guideData(projectKey)) };
  }
  stamp = stamp || (await repo.guideStamp(projectKeyOf(req)));
  return { enabled: true, stamp, place: { kind: 'project' }, projectKey: projectKeyOf(req), ...(await guideData(projectKeyOf(req))) };
});

/** Guide step 4 without Rovo: the same explanation the Steward gives, logged as CHANGE_EXPLAINED. */
resolver.define('explainChange', async (req) => {
  assertGuide();
  const issueKey = await sampleIssueOf(req);
  const status = await getContextStatus(issueKey, { withText: true });
  await noteExplained(issueKey, status.openChanges, { accountId: req.context.accountId, actorName: 'Specmoor guide' });
  const change = status.openChanges.find((c) => c.severity === 'material') || status.openChanges[0];
  return narrate.explain({ key: issueKey, change });
});

/** Guide step 8: moves the sample item to Done as the person who clicked. */
resolver.define('moveToDone', async (req) => {
  assertGuide();
  const issueKey = await sampleIssueOf(req);
  const result = await moveToDone(issueKey);
  // Jira's issue event can lag; close the lock now so the guide moves on at once.
  if (result.moved) await closeLock(issueKey, req.context.accountId);
  return {
    ...result,
    message: result.moved ? `${issueKey} moved to ${result.status}.` : result.refused ? `Jira refused the move: ${result.message}` : result.message,
  };
});

/** Guide step 9: verifies the focus item's hash chain and runs the evaluation set. */
resolver.define('checkProof', async (req) => {
  assertGuide();
  const ext = req.context?.extension || {};
  const focus = ext.issue?.key ? await sampleIssueOf(req) : (await guideData(projectKeyOf(req))).focus;
  if (!focus) throw new Error('Create the sample first.');
  const chain = await verifyLog(focus);
  const edits = runEvaluation();
  const receipts = runReceiptEvaluation();
  const assumptions = runAssumptionEvaluation();
  await recordEvents(focus, [{ type: 'PROOF_CHECKED', actorKind: 'human', accountId: req.context.accountId, at: Date.now(), data: { valid: chain.valid, events: chain.events } }]);
  return narrate.proof({
    key: focus,
    chain,
    evaluation: {
      passed: edits.passed,
      edits: edits.edits,
      scenariosPassed: receipts.scenariosPassed,
      scenarios: receipts.scenarios,
      reversePassed: receipts.reversePassed,
      reverseEdits: receipts.reverseEdits,
      assumptionsPassed: assumptions.passed,
      assumptionCases: assumptions.cases,
    },
  });
});

/** One step of the one-click demo; the steps run in order from Ship check. */
resolver.define('demoStep', async (req) => assertGuide() || runDemoStep({ projectKey: projectKeyOf(req), step: String(req.payload?.step || ''), accountId: req.context.accountId }));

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
