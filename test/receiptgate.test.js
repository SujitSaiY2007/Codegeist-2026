import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateReceiptGate, findStaleAgentWork } from '../src/lib/receiptgate.js';
import { RECEIPT_SCENARIOS, evaluateReverseLookup, evaluateScenario, runReceiptEvaluation, Sim } from '../src/lib/receipteval.js';
import { EVAL_EDITS } from '../src/lib/evalset.js';

for (const scenario of RECEIPT_SCENARIOS) {
  test(`${scenario.id} ${scenario.kind}: ${scenario.description}`, () => {
    const actual = evaluateScenario(scenario);
    assert.equal(actual.done, scenario.expect.done, actual.reason);
    assert.equal(actual.gate, scenario.expect.gate, actual.reason);
    assert.deepEqual(actual.stale, [...scenario.expect.stale].sort());
  });
}

for (const edit of EVAL_EDITS) {
  test(`reverse lookup ${edit.id} ${edit.kind}: lists exactly the agent work the edit made stale`, () => {
    const { expected, actual } = evaluateReverseLookup(edit);
    assert.deepEqual(actual, expected);
  });
}

test('receipt scorecard is all green', () => {
  const result = runReceiptEvaluation();
  assert.equal(result.scenariosPassed, result.scenarios);
  assert.equal(result.reversePassed, result.reverseEdits);
  assert.equal(result.scenarios, 14);
});

test('nothing pinned means nothing to match', () => {
  const gate = evaluateReceiptGate({ pins: [], receipts: [] });
  assert.equal(gate.ready, true);
  assert.equal(gate.status, 'no-context');
});

test('an attestation for another lock hash does not count', () => {
  const sim = new Sim().lock('EVAL-2');
  const gate = evaluateReceiptGate({
    pins: sim.pins,
    receipts: [],
    lockHash: sim.lockHash('EVAL-2'),
    attestation: { lockHash: 'f'.repeat(64) },
  });
  assert.equal(gate.status, 'no-receipt');
  assert.equal(gate.attestationOutdated, true);
});

test('an attestation never overrides an agent that has receipts', () => {
  const sim = new Sim().lock('EVAL-2').read('EVAL-2', 'Claude Code').edit('E1').resolve('EVAL-2', 'code-updated').attest('EVAL-2');
  assert.equal(sim.gate('EVAL-2').status, 'stale');
});

test('verify-lock checks the named agent, not the latest one', () => {
  const sim = new Sim().lock('EVAL-2').read('EVAL-2', 'Cursor').edit('E1').resolve('EVAL-2', 'code-updated').read('EVAL-2', 'Claude Code');
  assert.equal(sim.gate('EVAL-2', 'Claude Code').status, 'current');
  assert.equal(sim.gate('EVAL-2', 'Cursor').status, 'stale');
  assert.equal(sim.gate('EVAL-2', 'Devin').status, 'no-receipt');
});

test('stale reason names the section and both versions', () => {
  const sim = new Sim().lock('EVAL-2').read('EVAL-2', 'Claude Code').edit('E1').resolve('EVAL-2', 'code-updated');
  const gate = sim.gate('EVAL-2');
  assert.match(gate.reason, /REF-01 Refund window \(read v1, now v2\)/);
  assert.equal(gate.sections[0].state, 'stale');
});

test('a waiver only covers the version it was given for', () => {
  const sim = new Sim().lock('EVAL-2').read('EVAL-2', 'Claude Code').edit('E1').resolve('EVAL-2', 'no-change-needed');
  assert.equal(sim.gate('EVAL-2').status, 'current');
  // The same section changes again and this time the code had to change.
  sim.edit((spec) => spec.replace('within 14 days', 'within 10 days')).resolve('EVAL-2', 'code-updated');
  const gate = sim.gate('EVAL-2');
  assert.equal(gate.status, 'stale');
  assert.match(gate.reason, /read v1, now v3/);
});

test('Built on an old spec puts done work first', () => {
  const sim = new Sim().lock('EVAL-2').lock('EVAL-10');
  sim.read('EVAL-2', 'Claude Code').read('EVAL-10', 'Cursor');
  sim.locks.find((l) => l.issue_key === 'EVAL-10').state = 'closed';
  sim.edit('E1');
  const rows = sim.staleWork();
  assert.deepEqual(rows.map((r) => r.issueKey), ['EVAL-10', 'EVAL-2']);
  assert.equal(rows[0].done, true);
  assert.equal(rows[0].readVersion, 'v1');
  assert.equal(rows[0].currentVersion, 'v2');
});

test('Built on an old spec leaves out work a person waived after the read', () => {
  const sim = new Sim().lock('EVAL-2').read('EVAL-2', 'Claude Code').edit('E1').resolve('EVAL-2', 'not-relevant');
  assert.deepEqual(findStaleAgentWork({ locks: sim.locks, pins: sim.pins, drift: sim.drift, receipts: sim.latestReceipts('EVAL-2') }), []);
});

test('a cosmetic edit after a waived change does not put the agent work on the old-spec list', () => {
  const key = 'PAY-1';
  const pin = { issue_key: key, source_type: 'page', source_id: '1', section_key: 'ref', source_title: 'Spec', section_title: 'Refund', content_hash: 'h2', version_label: 'v2' };
  const resolved = { id: 1, issue_key: key, source_type: 'page', source_id: '1', section_key: 'ref', status: 'resolved', severity: 'material', resolution: 'no-change-needed', to_hash: 'h2', reviewed_at: 200 };
  const cosmetic = { id: 2, issue_key: key, source_type: 'page', source_id: '1', section_key: 'ref', status: 'open', severity: 'minor', from_hash: 'h2', to_hash: 'h3', to_label: 'v3' };
  const receipt = { id: 1, issue_key: key, source_type: 'page', source_id: '1', section_key: 'ref', reader_kind: 'agent', reader_name: 'Sample agent', content_hash: 'h1', version_label: 'v1', read_at: 100 };
  const rows = findStaleAgentWork({ locks: [{ issue_key: key, state: 'closed' }], pins: [pin], drift: [resolved, cosmetic], receipts: [receipt] });
  assert.deepEqual(rows, []);
  const material = { ...cosmetic, severity: 'material' };
  assert.equal(findStaleAgentWork({ locks: [{ issue_key: key, state: 'closed' }], pins: [pin], drift: [resolved, material], receipts: [receipt] }).length, 1);
});

test('agent behind a rebased lock is reported against the lock, not the later cosmetic edit', () => {
  const cosmetic = (s) => s.replace('Refund window', 'refund window');
  const sim = new Sim().lock('EVAL-2').read('EVAL-2', 'Sample agent').edit('E1').resolve('EVAL-2', 'code-updated').edit(cosmetic);
  const rows = sim.staleWork();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].currentVersion, 'v2');
  assert.equal(rows[0].severity, 'material');
  const waived = new Sim().lock('EVAL-2').read('EVAL-2', 'Sample agent').edit('E1').resolve('EVAL-2', 'no-change-needed').edit(cosmetic);
  assert.deepEqual(waived.staleWork(), []);
});
