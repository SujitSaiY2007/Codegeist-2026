import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextStep, tourState } from '../src/lib/tour.js';

const ev = (event_type, created_at, data = {}) => ({ issue_key: 'PAY-2', event_type, created_at, data: JSON.stringify(data) });

test('no sample yet: the first step is Create sample', () => {
  const state = tourState({ hasSample: false });
  assert.equal(state.sample, false);
  assert.equal(nextStep(state), 'sample');
});

test('sample created, no agent yet', () => {
  assert.equal(nextStep(tourState({ hasSample: true, events: [ev('CONTEXT_LOCKED', 1)] })), 'agentRead');
});

test('a cosmetic change is not the spec change', () => {
  const state = tourState({ hasSample: true, events: [ev('CONTEXT_PACK_ISSUED', 2), ev('DRIFT_DETECTED', 3, { severity: 'cosmetic' })] });
  assert.equal(state.specChanged, false);
  assert.equal(state.cosmetic, true);
  assert.equal(nextStep(state), 'specChanged');
});

test('verify-lock before the spec change does not count as catching up', () => {
  const events = [
    ev('CONTEXT_PACK_ISSUED', 2),
    ev('LOCK_VERIFIED', 3, { verdict: 'current' }),
    ev('DRIFT_DETECTED', 4, { severity: 'material' }),
    ev('LOCK_VERIFIED', 5, { verdict: 'stale' }),
  ];
  const state = tourState({ hasSample: true, events });
  assert.equal(state.caughtUp, false);
  assert.equal(nextStep(state), 'resolved');
});

test('a reverted change is not a resolution', () => {
  const state = tourState({ hasSample: true, events: [ev('DRIFT_DETECTED', 4, { severity: 'material' }), ev('DRIFT_RESOLVED', 5, { outcome: 'reverted' })] });
  assert.equal(state.resolved, false);
});

test('the full loop ticks every tracked step', () => {
  const events = [
    ev('CONTEXT_PACK_ISSUED', 2),
    ev('DRIFT_DETECTED', 4, { severity: 'material' }),
    ev('DRIFT_RESOLVED', 5, { outcome: 'code-updated' }),
    ev('LOCK_VERIFIED', 6, { verdict: 'current' }),
    ev('DRIFT_DETECTED', 7, { severity: 'cosmetic' }),
  ];
  const state = tourState({ hasSample: true, events, lockStates: ['active', 'closed'] });
  assert.deepEqual(
    { ...state, attested: undefined },
    { sample: true, agentRead: true, specChanged: true, caughtUp: true, resolved: true, cosmetic: true, done: true, attested: undefined },
  );
  assert.equal(nextStep(state), null);
});
