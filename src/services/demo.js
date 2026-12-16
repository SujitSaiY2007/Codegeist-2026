import * as repo from '../db/repo.js';
import { createSample, moveToDone, SAMPLE_TITLE, simulateCosmeticChange, simulateSpecChange } from './sample.js';
import { getContextDelta, getContextPack, getContextStatus } from './receipts.js';
import { resolveDrift } from './detect.js';
import { verifyLock } from './gate.js';
import { verifyLog } from './ledger.js';
import { checkAssumptions, firstSentences, recordAssumptions } from './assumptions.js';
import { noteExplained } from './explained.js';
import { emailEnabled } from '../lib/notify.js';
import { SAMPLE_AGENT } from '../lib/nextstep.js';
import { DEMO_STEPS, narrate } from '../lib/demo.js';
import { closeLock } from '../handlers/events.js';
import { runEvaluation } from '../lib/evalset.js';
import { runReceiptEvaluation } from '../lib/receipteval.js';
import { runAssumptionEvaluation } from '../lib/assumptions.js';

/**
 * Runs one step of the one-click demo. Every step finds the newest sample in
 * this project itself (never from the browser), works only on the sample's
 * own work items, and runs the same code as the panel, the Rovo actions and
 * the MCP tools. The narration is built from what each step returned.
 */

async function sampleItems(projectKey) {
  const sample = await repo.findSamplePage(projectKey, SAMPLE_TITLE);
  if (!sample) throw new Error('Start the demo from the first step.');
  const pinned = await repo.getIssuesPinningSource('page', sample.source_id);
  const focus = pinned.find((row) => /refund window/i.test(row.summary || '')) || pinned[0];
  if (!focus) throw new Error('The sample has no locked work items. Run the demo again.');
  const others = pinned.filter((row) => row.issue_key !== focus.issue_key);
  return { pageId: String(sample.source_id), focus: focus.issue_key, others: others.map((row) => row.issue_key) };
}

async function readiness(issueKey) {
  return (await getContextStatus(issueKey, { checkAccess: false })).doneReadiness;
}

export async function runDemoStep({ projectKey, step, accountId = null }) {
  const meta = DEMO_STEPS.find((s) => s.id === step);
  if (!meta) throw new Error('Unknown demo step.');
  const done = (body, focus) => ({ step, ...body, focus: focus || null });

  if (step === 'create') {
    const created = await createSample({ projectKey, accountId });
    const issues = [];
    for (const key of created.issues) {
      const status = await getContextStatus(key, { checkAccess: false });
      const lock = status.locked ? await repo.getLock(key) : null;
      issues.push({
        key,
        summary: lock?.summary || '',
        locked: Boolean(status.locked),
        scope: status.locked ? `${status.counts.sections} section${status.counts.sections === 1 ? '' : 's'}` : '',
      });
    }
    // The summary of an unlocked item is not stored, so fall back to the sample's own titles.
    const titles = ['Build the refund request API', 'Show the refund window on the order page', 'Email a receipt after payment'];
    issues.forEach((issue, index) => {
      if (!issue.summary) issue.summary = titles[index] || '';
    });
    return done(narrate.create({ pageTitle: created.pageTitle, issues }), created.issues[1]);
  }

  const { pageId, focus, others } = await sampleItems(projectKey);

  if (step === 'agent') {
    const pack = await getContextPack({ issueKey: focus, readerName: SAMPLE_AGENT, readerKind: 'agent', accountId });
    const recorded = await recordAssumptions({ issueKey: focus, readerName: SAMPLE_AGENT, text: await firstSentences(focus), accountId });
    return done(narrate.agent({ key: focus, sections: pack.receiptsWritten || 0, quotes: recorded.recorded.map((r) => r.quote), readiness: await readiness(focus) }), focus);
  }

  if (step === 'change') {
    const result = await simulateSpecChange({ pageId });
    const [status, assumptions] = await Promise.all([getContextStatus(focus, { withText: true }), checkAssumptions(focus)]);
    const change = status.openChanges.find((c) => c.severity === 'material') || status.openChanges[0];
    return done(
      narrate.change({
        key: focus,
        from: result.from,
        to: result.to,
        flagged: result.flaggedIssues,
        emailed: result.emailed,
        emailRefused: result.emailRefused,
        emailOn: emailEnabled(process.env.SPECMOOR_EMAIL),
        broke: assumptions.items.filter((a) => a.state === 'broke').map((a) => ({ quote: a.quote, now: a.now })),
        readiness: status.doneReadiness,
        diff: change?.diff || null,
      }),
      focus,
    );
  }

  if (step === 'explain') {
    const status = await getContextStatus(focus, { withText: true });
    await noteExplained(focus, status.openChanges, { accountId, actorName: 'One-click demo' });
    const change = status.openChanges.find((c) => c.severity === 'material') || status.openChanges[0];
    return done(narrate.explain({ key: focus, change }), focus);
  }

  if (step === 'resolve') {
    const result = await resolveDrift({ issueKey: focus, outcome: 'code-updated', note: 'Demo: refund rule, validation and tests changed to the new window.', accountId });
    return done(narrate.resolve({ key: focus, resolved: result.resolved || 0, readiness: await readiness(focus), others }), focus);
  }

  if (step === 'catchup') {
    const delta = await getContextDelta({ issueKey: focus, readerName: SAMPLE_AGENT, readerKind: 'agent', accountId });
    await recordAssumptions({ issueKey: focus, readerName: SAMPLE_AGENT, text: await firstSentences(focus), accountId });
    const verified = await verifyLock({ issueKey: focus, agentName: SAMPLE_AGENT, accountId });
    const assumptions = await checkAssumptions(focus);
    const diff = (delta.changed || []).map((c) => c.diff).find(Boolean) || null;
    return done(
      narrate.catchup({
        key: focus,
        changed: delta.changed?.length || 0,
        verdict: verified.verdict,
        assumptions: assumptions.items.filter((a) => a.agent === SAMPLE_AGENT).map((a) => ({ quote: a.quote, state: a.state })),
        readiness: await readiness(focus),
        diff: Array.isArray(diff) ? diff : null,
      }),
      focus,
    );
  }

  if (step === 'cosmetic') {
    await simulateCosmeticChange({ pageId });
    const status = await getContextStatus(focus);
    return done(narrate.cosmetic({ key: focus, severities: status.openChanges.map((c) => c.severity), readiness: status.doneReadiness }), focus);
  }

  if (step === 'done') {
    const blockedKey = others.find(Boolean) || null;
    let blocked = null;
    if (blockedKey && !(await readiness(blockedKey)).ready) blocked = { key: blockedKey, ...(await moveToDone(blockedKey)) };
    if (blocked?.moved) await closeLock(blockedKey, accountId);
    const ready = (await readiness(focus)).ready ? { key: focus, ...(await moveToDone(focus)) } : { key: focus, moved: false, message: 'Not moved: Done readiness is not Ready.' };
    if (ready.moved) await closeLock(focus, accountId);
    return done(narrate.done({ blocked, ready }), focus);
  }

  if (step === 'proof') {
    const chain = await verifyLog(focus);
    const edits = runEvaluation();
    const receipts = runReceiptEvaluation();
    const assumptions = runAssumptionEvaluation();
    return done(
      narrate.proof({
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
      }),
      focus,
    );
  }

  throw new Error('Unknown demo step.');
}
