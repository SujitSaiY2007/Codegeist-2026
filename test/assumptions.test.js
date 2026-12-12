import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkAssumption, findSection, parseAssumptions, runAssumptionEvaluation, stillSays, MAX_ASSUMPTIONS } from '../src/lib/assumptions.js';

test('evaluation: 8 of 8 assumption cases as expected', () => {
  const result = runAssumptionEvaluation();
  for (const r of result.results) assert.ok(r.pass, `${r.id}: expected ${r.expected}, got ${r.actual}`);
  assert.equal(result.passed, 8);
});

test('parse: one per line, bullets and quotes stripped, duplicates and short lines dropped, capped', () => {
  assert.deepEqual(parseAssumptions('- "Refunds within 30 days."\n* refunds within 30 days\n\nok\n2) Orders ship within 2 days'), ['Refunds within 30 days.', 'Orders ship within 2 days']);
  const many = Array.from({ length: 15 }, (_, i) => `Assumption number ${i} holds`).join('\n');
  assert.equal(parseAssumptions(many).length, MAX_ASSUMPTIONS);
});

test('case, punctuation and formatting never break an assumption; numbers do', () => {
  assert.ok(stillSays('Customers can request a Refund, within 30 days of delivery!', 'customers can request a refund within 30 days of delivery.'));
  assert.ok(!stillSays('Customers can request a refund within 14 days of delivery.', 'within 30 days'));
  assert.ok(!stillSays('Orders above 1,000 EUR', '1.000 EUR'));
});

test('a quote only matches whole words', () => {
  assert.ok(!stillSays('within 300 days', 'within 30 days'));
});

test('quotes not in any section are not matched', () => {
  const sections = [{ id: 'a', text: 'Refunds within 30 days.' }, { id: 'b', text: null }];
  assert.equal(findSection('Refunds within 30 days', sections).id, 'a');
  assert.equal(findSection('Refunds are instant', sections), null);
});

test('a broken assumption names the sentence that replaced it, with a diff', () => {
  const r = checkAssumption('Customers can request a refund within 30 days of delivery.', 'Customers can request a refund within 14 days of delivery. Digital goods differ.');
  assert.equal(r.state, 'broke');
  assert.equal(r.now, 'Customers can request a refund within 14 days of delivery.');
  assert.ok(r.diff.some((op) => op.op === 'del' && op.text.includes('30')));
  assert.equal(checkAssumption('x y z w', null).state, 'broke');
  assert.equal(checkAssumption('Refunds within 30 days', 'Shipping is free.').now, null);
});

test('backticks and code fences from a language model are stripped', () => {
  assert.deepEqual(parseAssumptions('`Customers can request a refund within 30 days of delivery.\n- The order page shows the days left in the refund window`'), [
    'Customers can request a refund within 30 days of delivery.',
    'The order page shows the days left in the refund window',
  ]);
  assert.deepEqual(parseAssumptions('```\n- "Orders ship within 2 business days."\n```'), ['Orders ship within 2 business days.']);
});
