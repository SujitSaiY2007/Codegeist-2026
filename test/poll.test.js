import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FAST_MS, IDLE_MS, nextPollDelay, SLOW_MS } from '../src/lib/poll.js';

const MIN = 60 * 1000;

test('the guide checks quickly right after activity, then backs off', () => {
  assert.equal(nextPollDelay(0), FAST_MS);
  assert.equal(nextPollDelay(2 * MIN - 1), FAST_MS);
  assert.equal(nextPollDelay(2 * MIN), SLOW_MS);
  assert.equal(nextPollDelay(15 * MIN), IDLE_MS);
});

test('while the Steward works on a step, it stays quick for ten minutes', () => {
  assert.equal(nextPollDelay(9 * MIN, true), FAST_MS);
  assert.equal(nextPollDelay(10 * MIN, true), SLOW_MS);
});

test('an idle open tab costs at most one check a minute', () => {
  assert.ok(IDLE_MS >= 60 * 1000);
});
