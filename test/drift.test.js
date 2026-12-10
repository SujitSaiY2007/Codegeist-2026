import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeDrift, freshness, WHOLE_KEY } from '../src/lib/drift.js';
import { storageToSections } from '../src/lib/sections.js';
import { classifyChange } from '../src/lib/classify.js';
import { compactDiff, describeDiff, wordDiff } from '../src/lib/diff.js';

const v1 = storageToSections('<h2>Refunds</h2><p>Refund within 30 days of delivery.</p><h2>Receipts</h2><p>Email within one minute.</p>');
const pinsFor = (sections, whole) => [
  ...sections.map((s) => ({ section_key: s.key, section_title: s.path, content_hash: s.hash, content_text: s.text })),
  ...(whole ? [{ section_key: WHOLE_KEY, section_title: 'Whole', content_hash: 'x' }] : []),
];

test('detects a modified section and leaves others alone', () => {
  const v2 = storageToSections('<h2>Refunds</h2><p>Refund within 14 days of delivery.</p><h2>Receipts</h2><p>Email within one minute.</p>');
  const { changes, unchanged } = computeDrift(pinsFor(v1, true), v2);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].changeType, 'MODIFIED');
  assert.equal(changes[0].pin.section_key, 'refunds');
  assert.equal(unchanged.length, 1);
});

test('an anchored pin ignores changes elsewhere on the page', () => {
  const receiptsOnly = pinsFor(v1.filter((s) => s.key === 'receipts'), false);
  const v2 = storageToSections('<h2>Refunds</h2><p>Refund within 14 days.</p><h2>Receipts</h2><p>Email within one minute.</p><h2>New</h2><p>Brand new rules here.</p>');
  assert.equal(computeDrift(receiptsOnly, v2).changes.length, 0);
});

test('detects removed and added sections for whole-page pins', () => {
  const v2 = storageToSections('<h2>Refunds</h2><p>Refund within 30 days of delivery.</p><h2>Fraud</h2><p>Hold orders above 1,000 EUR.</p>');
  const { changes } = computeDrift(pinsFor(v1, true), v2);
  assert.deepEqual(changes.map((c) => c.changeType).sort(), ['ADDED', 'REMOVED']);
});

test('a heading moved under a new parent still matches by title', () => {
  const v2 = storageToSections('<h1>Policies</h1><h2>Refunds</h2><p>Refund within 30 days of delivery.</p><h2>Receipts</h2><p>Email within one minute.</p>');
  const { changes } = computeDrift(pinsFor(v1, false), v2);
  assert.equal(changes.length, 0);
});

test('word diff and description', () => {
  const ops = wordDiff('Refund within 30 days of delivery.', 'Refund within 14 days of delivery.');
  assert.deepEqual(ops.filter((o) => o.op !== 'eq'), [
    { op: 'del', text: '30' },
    { op: 'add', text: '14' },
  ]);
  assert.equal(describeDiff(ops), '"30" → "14"');
  assert.ok(compactDiff(ops).length >= 3);
});

test('every wording change is material; only formatting, case and punctuation are cosmetic', () => {
  const c = (a, b) => classifyChange('MODIFIED', a, b);
  assert.equal(c('Refund within 30 days.', 'Refund within 14 days.').severity, 'material');
  assert.equal(c('Refunds are allowed for digital goods', 'Refunds are not allowed for digital goods').severity, 'material');
  assert.deepEqual(c('Refunds are allowed', 'Refunds are not allowed').markers, ['negation']);
  assert.equal(c('Customers may cancel.', 'Customers must cancel.').severity, 'material');
  assert.equal(c('Send the reciept by email.', 'Send the receipt by email.').severity, 'material');
  assert.equal(c('Send the receipt by email', 'send the receipt by email.').severity, 'cosmetic');
  assert.equal(c('Fee is 2%', 'Fee is 2').severity, 'material');
  assert.equal(c('Pay $30', 'Pay €30').severity, 'material');
  assert.equal(c('Hold 1,000 EUR', 'Hold 1000 EUR').severity, 'material');
  assert.equal(classifyChange('REMOVED', 'x', '').severity, 'material');
  assert.equal(classifyChange('ADDED', '', 'x').severity, 'material');
});

test('explicit section ids survive renames and moves', () => {
  const v1 = storageToSections('<h2>REF-01 Refund window</h2><p>Within 30 days.</p>');
  assert.equal(v1[0].key, 'id:ref-01');
  const pins = pinsFor(v1, false);
  const renamed = storageToSections('<h1>Policies</h1><h2>REF-01 Refund period</h2><p>Within 30 days.</p>');
  const { changes } = computeDrift(pins, renamed);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].changeType, 'RENAMED');
});

test('a renamed heading without an id is matched by its unchanged text', () => {
  const pins = pinsFor(v1, false);
  const renamed = storageToSections('<h2>Refund policy</h2><p>Refund within 30 days of delivery.</p><h2>Receipts</h2><p>Email within one minute.</p>');
  const { changes } = computeDrift(pins, renamed);
  assert.deepEqual(changes.map((c) => c.changeType), ['RENAMED']);
});

test('freshness', () => {
  assert.equal(freshness({ hasLock: false }), 'unlocked');
  assert.equal(freshness({ hasLock: true, openDrift: 0, openAfterDone: 0 }), 'fresh');
  assert.equal(freshness({ hasLock: true, openDrift: 2, openAfterDone: 0 }), 'drifted');
  assert.equal(freshness({ hasLock: true, openDrift: 2, openAfterDone: 1 }), 'shipped-stale');
});
