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
  assert.equal(nextStep(state), 'explained');
});

test('a reverted change is not a resolution', () => {
  const state = tourState({ hasSample: true, events: [ev('DRIFT_DETECTED', 4, { severity: 'material' }), ev('DRIFT_RESOLVED', 5, { outcome: 'reverted' })] });
  assert.equal(state.resolved, false);
});

test('the full loop ticks every tracked step', () => {
  const events = [
    ev('CONTEXT_PACK_ISSUED', 2),
    ev('DRIFT_DETECTED', 4, { severity: 'material' }),
    ev('CHANGE_EXPLAINED', 4, { changes: ['1'] }),
    ev('DRIFT_RESOLVED', 5, { outcome: 'code-updated' }),
    ev('LOCK_VERIFIED', 6, { verdict: 'current' }),
    ev('DRIFT_DETECTED', 7, { severity: 'cosmetic' }),
    ev('PROOF_CHECKED', 8, { valid: true }),
  ];
  const state = tourState({ hasSample: true, events, lockStates: ['active', 'closed'] });
  assert.deepEqual(
    { ...state, attested: undefined },
    { sample: true, agentRead: true, specChanged: true, explained: true, caughtUp: true, resolved: true, cosmetic: true, done: true, proof: true, attested: undefined },
  );
  assert.equal(nextStep(state), null);
});

test('asking the Steward what changed ticks the explain step', () => {
  const state = tourState({ hasSample: true, events: [ev('CONTEXT_PACK_ISSUED', 2), ev('DRIFT_DETECTED', 4, { severity: 'material' }), ev('CHANGE_EXPLAINED', 5, { changes: ['1'] })] });
  assert.equal(state.explained, true);
  assert.equal(nextStep(state), 'resolved');
});

test('an explanation before the spec change does not count', () => {
  const state = tourState({ hasSample: true, events: [ev('CHANGE_EXPLAINED', 3, { changes: ['9'] }), ev('DRIFT_DETECTED', 4, { severity: 'material' })] });
  assert.equal(state.explained, false);
});

test('once the change is resolved, an unasked explain step no longer holds the tour', () => {
  const events = [ev('CONTEXT_PACK_ISSUED', 2), ev('DRIFT_DETECTED', 4, { severity: 'material' }), ev('DRIFT_RESOLVED', 5, { outcome: 'code-updated' })];
  const state = tourState({ hasSample: true, events });
  assert.equal(state.explained, false);
  assert.equal(nextStep(state), 'caughtUp');
});
