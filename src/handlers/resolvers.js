import Resolver from '@forge/resolver';
import * as repo from '../db/repo.js';
import { captureLock } from '../services/lock.js';
import { detectForIssue, resolveDrift } from '../services/detect.js';
import { getEventLog, verifyLog } from '../services/ledger.js';
import { runEvaluation } from '../lib/evalset.js';
import { GUARDRAIL } from '../lib/guardrail.js';
import { findImpactedWork, getContextStatus, markRead } from '../services/receipts.js';
import { getShipCheck } from '../services/shipcheck.js';
import { createSample, SAMPLE_TITLE, simulateSpecChange } from '../services/sample.js';
import { issueAccess } from '../services/atlassian.js';

/**
 * Resolvers for the UI Kit surfaces. The work item, project and page always
 * come from the product context Forge supplies, never from the browser, so a
 * person can only act on what they are looking at.
 */

const resolver = new Resolver();

function issueKeyOf(req) {
  const key = req.context?.extension?.issue?.key;
  if (!key) throw new Error('Open ContextLock from a work item.');
  return key;
}

function projectKeyOf(req) {
  const key = req.context?.extension?.project?.key;
  if (!key) throw new Error('Open ContextLock from a project.');
  return key;
}

function pageIdOf(req) {
  const id = req.context?.extension?.content?.id;
  if (!id) throw new Error('Open ContextLock from a Confluence page.');
  return String(id);
}

async function panel(issueKey) {
  const status = await getContextStatus(issueKey);
  return { ...status, validatorBlocks: Boolean(status.counts?.material), guardrail: GUARDRAIL };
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

resolver.define('getEventLog', async (req) => {
  const issueKey = issueKeyOf(req);
  const [events, verification] = await Promise.all([getEventLog(issueKey, 40), verifyLog(issueKey)]);
  return { events, verification };
});

resolver.define('getGuardrail', async () => ({ text: GUARDRAIL }));

resolver.define('runEvaluation', async () => runEvaluation());

resolver.define('markRead', async (req) => {
  const issueKey = issueKeyOf(req);
  await markRead({ issueKey, accountId: req.context.accountId });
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
  return { ...impact, items: visible };
});

resolver.define('getShipCheck', async (req) => getShipCheck(projectKeyOf(req)));

resolver.define('createSample', async (req) => {
  const projectKey = projectKeyOf(req);
  return createSample({ projectKey, spaceKey: req.payload?.spaceKey || null, accountId: req.context.accountId });
});

resolver.define('simulateChange', async (req) => {
  const projectKey = projectKeyOf(req);
  const sample = await repo.findSamplePage(projectKey, SAMPLE_TITLE);
  if (!sample) throw new Error('Create the sample first.');
  return simulateSpecChange({ pageId: sample.source_id });
});

export const handler = resolver.getDefinitions();
