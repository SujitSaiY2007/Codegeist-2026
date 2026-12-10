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

test('classifies material and minor changes', () => {
  assert.equal(classifyChange('MODIFIED', 'Refund within 30 days.', 'Refund within 14 days.').severity, 'material');
  assert.equal(classifyChange('MODIFIED', 'Customers may cancel.', 'Customers must not cancel.').severity, 'material');
  assert.equal(classifyChange('MODIFIED', 'Send the reciept by email.', 'Send the receipt by email.').severity, 'minor');
  assert.equal(classifyChange('MODIFIED', 'Send the receipt by email', 'Send the receipt by email.').severity, 'minor');
  assert.equal(classifyChange('MODIFIED', 'Ship with a courier.', 'Ship with the national postal service and track every parcel.').severity, 'material');
  assert.equal(classifyChange('REMOVED', 'x', '').severity, 'material');
});

test('freshness', () => {
  assert.equal(freshness({ hasLock: false }), 'unlocked');
  assert.equal(freshness({ hasLock: true, openDrift: 0, openAfterDone: 0 }), 'fresh');
  assert.equal(freshness({ hasLock: true, openDrift: 2, openAfterDone: 0 }), 'drifted');
  assert.equal(freshness({ hasLock: true, openDrift: 2, openAfterDone: 1 }), 'shipped-stale');
});
