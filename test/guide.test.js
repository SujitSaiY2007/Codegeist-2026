import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GUIDE_STEPS, guideFor } from '../src/lib/guide.js';
import { TOUR_ORDER } from '../src/lib/tour.js';

const upTo = (key) => {
  const state = {};
  for (const k of TOUR_ORDER) {
    if (k === key) break;
    state[k] = true;
  }
  return state;
};
const data = (key) => ({ state: upTo(key), focus: 'PAY-14', pageId: '99' });

test('the guide has one step per tracked tour step, in the same order', () => {
  assert.deepEqual(GUIDE_STEPS.map((s) => s.key), TOUR_ORDER);
});

test('step 1 on Ship check offers Create sample; elsewhere it points to Ship check', () => {
  const here = guideFor({ place: { kind: 'project' }, data: { state: {} }, rovoOn: true });
  assert.equal(here.index, 1);
  assert.equal(here.here, true);
  assert.equal(here.actions[0].name, 'createSample');
  const away = guideFor({ place: { kind: 'issue', issueKey: 'PAY-13' }, data: { state: {} }, rovoOn: true });
  assert.equal(away.actions[0].kind, 'go');
  assert.equal(away.actions[0].to.shipCheck, true);
});

test('a focus step on another page becomes Go to the focus item', () => {
  const g = guideFor({ place: { kind: 'project' }, data: data('agentRead'), rovoOn: true });
  assert.equal(g.here, false);
  assert.deepEqual(g.actions, [{ kind: 'go', to: { issueKey: 'PAY-14' }, label: 'Go to PAY-14', primary: true }]);
});

test('with Rovo the agent step opens the Steward; without Rovo it runs the sample agent', () => {
  const place = { kind: 'issue', issueKey: 'PAY-14' };
  const rovo = guideFor({ place, data: data('agentRead'), rovoOn: true });
  assert.equal(rovo.actions[0].kind, 'steward');
  assert.match(rovo.actions[0].prompt, /context pack for PAY-14 as agent Rovo/);
  const free = guideFor({ place, data: data('agentRead'), rovoOn: false });
  assert.deepEqual(free.actions.map((a) => a.name), ['sampleAgent']);
});

test('the spec change can be made from Ship check or the work item, and from Confluence by hand', () => {
  for (const place of [{ kind: 'project' }, { kind: 'issue', issueKey: 'PAY-13' }]) {
    assert.equal(guideFor({ place, data: data('specChanged'), rovoOn: false }).actions[0].name, 'simulateChange');
  }
  const page = guideFor({ place: { kind: 'page', pageId: '99' }, data: data('specChanged'), rovoOn: false });
  assert.match(page.text, /change 30 days to 14 days/);
  assert.equal(page.actions[0].to.issueKey, 'PAY-14');
});

test('explain works without Rovo; resolve points at the panel form', () => {
  const place = { kind: 'issue', issueKey: 'PAY-14' };
  assert.equal(guideFor({ place, data: data('explained'), rovoOn: false }).actions[0].name, 'explainChange');
  const resolve = guideFor({ place, data: data('resolved'), rovoOn: true });
  assert.deepEqual(resolve.actions, []);
  assert.match(resolve.text, /select Resolve/);
});

test('once every step is done the guide is complete', () => {
  const state = Object.fromEntries(TOUR_ORDER.map((k) => [k, true]));
  const g = guideFor({ place: { kind: 'project' }, data: { state, focus: 'PAY-14' }, rovoOn: true });
  assert.equal(g.complete, true);
  assert.equal(g.doneCount, GUIDE_STEPS.length);
});
