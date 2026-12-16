import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FAST_MS, idleChecksPerHour, nextPollDelay, SLOW_MS, WAITING_MS } from '../src/lib/poll.js';

const MIN = 60 * 1000;

test('the guide checks every 30 seconds right after activity, then backs off', () => {
  assert.equal(nextPollDelay(0), FAST_MS);
  assert.equal(nextPollDelay(2 * MIN - 1), FAST_MS);
  assert.equal(nextPollDelay(2 * MIN), SLOW_MS);
  assert.equal(nextPollDelay(15 * MIN - 1), SLOW_MS);
});

test('after 15 quiet minutes it stops checking', () => {
  assert.equal(nextPollDelay(15 * MIN), null);
  assert.equal(nextPollDelay(5 * 60 * MIN), null);
});

test('while the Steward works on a step, it checks quickly for ten minutes', () => {
  assert.equal(nextPollDelay(0, true), WAITING_MS);
  assert.equal(nextPollDelay(9 * MIN, true), WAITING_MS);
  assert.equal(nextPollDelay(10 * MIN, true), SLOW_MS);
});

test('an idle open tab makes at most a dozen checks, then none', () => {
  assert.ok(idleChecksPerHour() <= 12);
});
