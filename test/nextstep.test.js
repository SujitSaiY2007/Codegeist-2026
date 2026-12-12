import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextStepFor } from '../src/lib/nextstep.js';

const base = (receiptGate, reason = 'receipt', extra = {}) => ({ issueKey: 'PAY-2', receiptGate, doneReadiness: { reason }, ...extra });

test('no receipt: the Steward reads the pack as agent Rovo, the sample agent can stand in', () => {
  const step = nextStepFor(base({ status: 'no-receipt' }));
  assert.equal(step.id, 'read');
  assert.equal(step.steward[0].prompt, 'Get the context pack for PAY-2 as agent Rovo');
  assert.deepEqual(step.sample.map((s) => s.step), ['pack']);
});

test('open material change: ask the Steward to explain first', () => {
  const step = nextStepFor(base({ status: 'stale', agent: 'Rovo' }, 'drift'));
  assert.equal(step.id, 'explain');
  assert.match(step.steward[0].prompt, /What changed in the context of PAY-2/);
});

test('Rovo on an old version: delta, then verify-lock', () => {
  const step = nextStepFor(base({ status: 'stale', agent: 'Rovo' }));
  assert.equal(step.id, 'catch-up');
  assert.deepEqual(step.steward.map((s) => s.prompt), ['Get the context delta for PAY-2 as agent Rovo', 'Verify the lock for PAY-2 as agent Rovo']);
  assert.deepEqual(step.sample, []);
});

test('the sample agent on an old version gets its own buttons', () => {
  const step = nextStepFor(base({ status: 'stale', agent: 'Sample agent' }));
  assert.deepEqual(step.sample.map((s) => s.step), ['delta', 'verify']);
});

test('the Steward never plays an external agent such as Claude Code', () => {
  const step = nextStepFor(base({ status: 'stale', agent: 'Claude Code' }));
  assert.equal(step.id, 'catch-up-external');
  assert.ok(step.steward.every((s) => !/as agent/.test(s.prompt)));
  assert.match(step.text, /get-context-delta and then verify-lock over MCP/);
});

test('ready: verify the log', () => {
  const step = nextStepFor(base({ status: 'current', agent: 'Rovo' }, 'receipt', { state: 'active' }));
  assert.equal(step.id, 'ready');
  assert.match(step.steward[0].prompt, /Verify the Specmoor event log for PAY-2/);
  assert.equal(nextStepFor(base({ status: 'attested' }, 'attested', { state: 'closed' })).title, 'Done, and the record holds');
});

test('nothing pinned: no next step card', () => {
  assert.equal(nextStepFor(base({ status: 'no-context' })), null);
});
