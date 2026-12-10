import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EVAL_EDITS, EVAL_ITEMS, evaluateEdit, runEvaluation } from '../src/lib/evalset.js';

test('evaluation set has 10 items and 12 edits', () => {
  assert.equal(EVAL_ITEMS.length, 10);
  assert.equal(EVAL_EDITS.length, 12);
});

for (const edit of EVAL_EDITS) {
  test(`${edit.id} ${edit.kind}: ${edit.description}`, () => {
    assert.deepEqual(evaluateEdit(edit), edit.expect);
  });
}

test('scorecard is 12 of 12', () => {
  const result = runEvaluation();
  assert.equal(result.passed, result.edits);
});
