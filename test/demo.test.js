import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_STEPS, narrate } from '../src/lib/demo.js';

const ready = { ready: true, label: "Ready (Sample agent's receipts match the lock)" };
const blocked = { ready: false, label: 'Blocked (1 unresolved material change)' };

test('every demo step has a narration', () => {
  for (const step of DEMO_STEPS) assert.equal(typeof narrate[step.id], 'function', step.id);
  assert.equal(new Set(DEMO_STEPS.map((s) => s.id)).size, DEMO_STEPS.length);
});

test('the spec change names the flagged work, the broken sentence and the blocked gate', () => {
  const out = narrate.change({ key: 'PAY-11', from: 30, to: 14, flagged: ['PAY-10', 'PAY-11'], emailed: [], emailRefused: [], emailOn: true, broke: [{ quote: 'Customers can request a refund within 30 days of delivery.', now: 'Customers can request a refund within 14 days of delivery.' }], readiness: blocked, diff: [{ op: 'del', text: '30' }] });
  const text = out.lines.map((l) => l.text).join(' ');
  assert.match(text, /Flagged PAY-10, PAY-11/);
  assert.match(text, /30 to 14 days/);
  assert.match(text, /The spec now says: “Customers can request a refund within 14 days/);
  assert.ok(out.lines.some((l) => l.badge === 'Blocked' && l.tone === 'bad'));
  assert.deepEqual(out.diff, [{ op: 'del', text: '30' }]);
});

test('email lines report what really happened', () => {
  const base = { key: 'K-1', from: 30, to: 14, flagged: ['K-1'], broke: [], readiness: blocked };
  const sent = narrate.change({ ...base, emailed: ['K-1'], emailRefused: [], emailOn: true });
  const refused = narrate.change({ ...base, emailed: [], emailRefused: [{ issueKey: 'K-1', reason: 'mail-off' }], emailOn: true });
  const off = narrate.change({ ...base, emailed: [], emailRefused: [], emailOn: false });
  assert.match(sent.lines.at(-1).text, /emailed the assignee/);
  assert.match(refused.lines.at(-1).text, /did not send/);
  assert.match(off.lines.at(-1).text, /turned off/);
});

test('resolving keeps Done blocked until the agent reads, and says why', () => {
  const out = narrate.resolve({ key: 'PAY-11', resolved: 1, readiness: { ready: false, label: 'Blocked (Sample agent built on an old version)' }, others: ['PAY-10'] });
  assert.ok(out.lines.some((l) => /never stands in for the agent/.test(l.text)));
  assert.ok(out.lines.some((l) => l.text.startsWith('PAY-10')));
  const after = narrate.resolve({ key: 'PAY-11', resolved: 1, readiness: ready, others: [] });
  assert.ok(!after.lines.some((l) => /never stands in/.test(l.text)));
});

test('the Done step shows a refusal as a pass and a bypass as a flag', () => {
  const refused = narrate.done({ blocked: { key: 'PAY-10', refused: true, moved: false, message: 'Specmoor: 1 unresolved change.' }, ready: { key: 'PAY-11', moved: true, status: 'Done' } });
  assert.equal(refused.lines[0].badge, 'Refused');
  assert.equal(refused.lines[1].badge, 'Done');
  const bypass = narrate.done({ blocked: { key: 'PAY-10', refused: false, moved: true }, ready: { key: 'PAY-11', moved: false, message: 'Not moved.' } });
  assert.equal(bypass.lines[0].badge, 'Flagged');
  assert.equal(bypass.lines[1].badge, 'Not moved');
});

test('proof turns red when anything fails', () => {
  const evaluation = { passed: 12, edits: 12, scenariosPassed: 13, scenarios: 14, reversePassed: 12, reverseEdits: 12, assumptionsPassed: 8, assumptionCases: 8 };
  const out = narrate.proof({ key: 'PAY-11', chain: { valid: true, events: 9 }, evaluation });
  assert.equal(out.lines[0].tone, 'good');
  assert.equal(out.lines[2].badge, '13/14');
  assert.equal(out.lines[2].tone, 'bad');
});
