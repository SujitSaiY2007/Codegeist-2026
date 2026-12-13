/**
 * The Specmoor guide: one step at a time, on whichever Specmoor surface the
 * judge is looking at (Ship check, the work item panel or sidebar, the
 * Confluence byline). Each step says what to do and where; when the judge is
 * somewhere else, the action becomes "Go to ...". Pure, so it is unit-tested.
 *
 * Progress comes from the sample's own event log (lib/tour.js), so a step
 * done anywhere, including in Rovo or over MCP, moves the guide on.
 */

import { nextStep, TOUR_ORDER } from './tour.js';

export const GUIDE_STEPS = [
  { key: 'sample', title: 'Create the sample', where: 'project' },
  { key: 'agentRead', title: 'A coding agent reads the spec', where: 'focus' },
  { key: 'specChanged', title: 'The spec changes', where: 'jira' },
  { key: 'explained', title: 'See what changed and what to redo', where: 'focus' },
  { key: 'resolved', title: 'Resolve the change', where: 'focus' },
  { key: 'caughtUp', title: 'The agent catches up', where: 'focus' },
  { key: 'cosmetic', title: 'Contrast: a cosmetic edit', where: 'jira' },
  { key: 'done', title: 'Move the work to Done', where: 'focus' },
  { key: 'proof', title: 'Check the proof', where: 'focus' },
];

/**
 * place: { kind: 'project' } | { kind: 'issue', issueKey } | { kind: 'page', pageId }
 * data:  { state, focus, focusSummary, pageId, pageUrl } from the guide resolver
 * rovoOn: true, false or null (unknown)
 */
export function guideFor({ place, data, rovoOn }) {
  const state = data?.state || {};
  const key = nextStep(state);
  const doneCount = TOUR_ORDER.filter((k) => state[k]).length;
  const total = GUIDE_STEPS.length;
  if (!key) return { complete: true, index: total, total, doneCount, steps: list(state, null) };

  const index = GUIDE_STEPS.findIndex((s) => s.key === key);
  const step = GUIDE_STEPS[index];
  const focus = data?.focus || null;
  const onFocus = place.kind === 'issue' && place.issueKey === focus;
  const inJira = place.kind === 'project' || place.kind === 'issue';
  const here = step.where === 'project' ? place.kind === 'project' : step.where === 'jira' ? inJira : onFocus;
  const rovo = rovoOn !== false;

  const goFocus = { kind: 'go', to: { issueKey: focus }, label: `Go to ${focus}`, primary: true };
  const goProject = { kind: 'go', to: { shipCheck: true }, label: 'Go to Ship check', primary: true };
  const whereLabel = step.where === 'project' ? 'Ship check' : step.where === 'jira' ? 'Ship check or the work item' : focus ? `Work item ${focus}` : 'The work item';

  const out = { complete: false, key, index: index + 1, total, doneCount, title: step.title, whereLabel, here, steps: list(state, key) };

  if (!here) {
    out.text = step.where === 'project' ? 'This step is on Ship check, the Specmoor page of the Jira project.' : `This step is on ${focus || 'the Refunds work item'}.`;
    // From Confluence every step is reached through the work item, which carries the guide too.
    out.actions = [step.where === 'project' && place.kind !== 'page' ? goProject : goFocus];
    if (step.key === 'specChanged' && place.kind === 'page') {
      out.text = 'Edit this page yourself: in the refund window rule, change 30 days to 14 days and publish. Specmoor flags the work built on it within seconds. Or let the work item make the edit for you.';
    }
    return out;
  }

  switch (key) {
    case 'sample':
      out.text = 'Specmoor creates a checkout spec page in Confluence and three work items that depend on different sections of it. Two start at once, so their context is locked.';
      out.actions = [{ kind: 'invoke', name: 'createSample', label: 'Create sample', primary: true }];
      break;
    case 'agentRead':
      out.text = rovo
        ? 'Ask the Specmoor Steward in Rovo to read the spec as the coding agent. It pulls the context pack, gets a receipt per section and records the sentences the code relies on.'
        : 'Rovo is not on this site, so the built-in sample agent plays the coding agent. It runs the same code as the get-context-pack MCP tool.';
      out.actions = rovo
        ? [
            { kind: 'steward', prompt: `Get the context pack for ${focus} as agent Rovo`, label: 'Ask the Steward to read it', primary: true },
            { kind: 'invoke', name: 'sampleAgent', payload: { step: 'pack' }, label: 'Use the sample agent' },
          ]
        : [{ kind: 'invoke', name: 'sampleAgent', payload: { step: 'pack' }, label: 'Run the sample agent', primary: true }];
      break;
    case 'specChanged':
      out.text = 'A product manager shortens the refund window from 30 to 14 days. Specmoor flags only the work built on that section, marks the agent receipt stale and emails the assignee and watchers.';
      out.actions = [{ kind: 'invoke', name: 'simulateChange', label: 'Change the spec', primary: true }];
      break;
    case 'explained':
      out.text = 'Specmoor names the section, both versions, the exact words that changed, who built on the old version and what to redo.';
      out.actions = [
        { kind: 'invoke', name: 'explainChange', label: 'Show what changed', primary: !rovo },
        ...(rovo ? [{ kind: 'steward', prompt: `What changed in the context of ${focus}, who built on the old version, and what should we redo?`, label: 'Ask the Steward', primary: true }] : []),
      ];
      break;
    case 'resolved':
      out.text = 'In the Specmoor panel, select Resolve under the change, choose Code updated and add a note. The lock moves to the new version, but Done stays blocked until the agent reads it.';
      out.actions = place.kind === 'issue' ? [] : [goFocus];
      break;
    case 'caughtUp':
      out.text = rovo
        ? 'Ask the Steward for the delta (only what changed, with a word diff), then to verify the lock. When verify-lock says current, Done readiness turns Ready.'
        : 'The sample agent pulls only what changed, then verifies the lock. When verify-lock says current, Done readiness turns Ready.';
      out.actions = rovo
        ? [
            { kind: 'steward', prompt: `Get the context delta for ${focus} as agent Rovo, then verify the lock for ${focus} as agent Rovo`, label: 'Ask the Steward to catch up', primary: true },
            { kind: 'invoke', name: 'sampleAgent', payload: { step: 'catchup' }, label: 'Use the sample agent' },
          ]
        : [{ kind: 'invoke', name: 'sampleAgent', payload: { step: 'catchup' }, label: 'Run the sample agent', primary: true }];
      break;
    case 'cosmetic':
      out.text = 'For contrast, change "refund" to "Refund". Specmoor shows it as cosmetic, Done readiness does not move and no email goes out.';
      out.actions = [{ kind: 'invoke', name: 'simulateCosmetic', label: 'Make a cosmetic edit', primary: true }];
      break;
    case 'done':
      out.text = 'Done readiness is Ready, so the move to Done goes through, including past the optional Specmoor validator.';
      out.actions = [{ kind: 'invoke', name: 'moveToDone', label: `Move ${focus} to Done`, primary: true }];
      break;
    case 'proof':
      out.text = 'Specmoor verifies the hash chain of this work item’s event log and runs the published evaluation set.';
      out.actions = [{ kind: 'invoke', name: 'checkProof', label: 'Check the proof', primary: true }];
      break;
    default:
      out.text = '';
      out.actions = [];
  }
  return out;
}

function list(state, current) {
  return GUIDE_STEPS.map((s, i) => ({ key: s.key, index: i + 1, title: s.title, done: Boolean(state[s.key]), current: s.key === current }));
}
