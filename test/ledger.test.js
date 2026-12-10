import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canonicalJson, eventHash, GENESIS, verifyChain } from '../src/lib/ledger.js';
import { buildLockfile } from '../src/lib/lockfile.js';

function chain(events) {
  const rows = [];
  let prev = GENESIS;
  events.forEach((event, index) => {
    const record = { issueKey: 'PAY-1', seq: index + 1, actorKind: 'agent', actorName: 'Claude Code', accountId: null, at: 1000 + index, ...event, data: canonicalJson(event.data) };
    const hash = eventHash(prev, record);
    rows.push({ issue_key: 'PAY-1', seq: record.seq, event_type: record.type, actor_kind: record.actorKind, actor_name: record.actorName, account_id: null, data: record.data, created_at: record.at, prev_hash: prev, hash });
    prev = hash;
  });
  return rows;
}

test('canonical JSON sorts keys', () => {
  assert.equal(canonicalJson({ b: 1, a: [2, { d: 3, c: 4 }] }), '{"a":[2,{"c":4,"d":3}],"b":1}');
});

test('an intact chain verifies, an edited or missing event does not', () => {
  const rows = chain([
    { type: 'CONTEXT_PACK_ISSUED', data: { sections: 2 } },
    { type: 'CONTEXT_SECTION_RETRIEVED', data: { section: 'id:ref-01', version: 'v3' } },
    { type: 'DRIFT_DETECTED', data: { section: 'id:ref-01', to: 'v5' } },
  ]);
  assert.equal(verifyChain(rows).valid, true);

  const edited = rows.map((r) => ({ ...r }));
  edited[1].data = canonicalJson({ section: 'id:ref-01', version: 'v5' });
  assert.deepEqual(verifyChain(edited), { valid: false, events: 3, brokenAt: 2, reason: 'Event content was changed' });

  const missing = [rows[0], rows[2]];
  assert.equal(verifyChain(missing).brokenAt, 3);
});

test('lockfile hash is deterministic and ignores pin order', () => {
  const lock = { issue_key: 'PAY-1', locked_at: 0 };
  const pins = [
    { source_type: 'page', source_id: '7', source_title: 'Spec', relation: 'spec', section_key: 'id:ref-01', section_title: 'REF-01', version_label: 'v3', content_hash: 'a' },
    { source_type: 'page', source_id: '7', source_title: 'Spec', relation: 'spec', section_key: 'id:rcp-01', section_title: 'RCP-01', version_label: 'v3', content_hash: 'b' },
  ];
  const one = buildLockfile(lock, pins);
  const two = buildLockfile(lock, [...pins].reverse());
  assert.equal(one.lockHash, two.lockHash);
  assert.equal(one.lockfile.sources[0].sections[0].id, 'id:rcp-01');
  const moved = buildLockfile(lock, [{ ...pins[0], content_hash: 'z' }, pins[1]]);
  assert.notEqual(moved.lockHash, one.lockHash);
});
