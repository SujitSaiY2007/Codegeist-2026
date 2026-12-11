import { storageToSections } from './sections.js';
import { computeDrift } from './drift.js';
import { classifyChange } from './classify.js';
import { buildLockfile } from './lockfile.js';
import { evaluateReceiptGate, findStaleAgentWork } from './receiptgate.js';
import { EVAL_EDITS, EVAL_ITEMS, EVAL_SPEC } from './evalset.js';

/**
 * The receipt-matches-lock evaluation set. Each scenario plays a short story
 * on the evaluation spec (lock, agent reads, spec edits, resolutions) through
 * the same pure rules the validator, the verify-lock tool and the "Built on
 * an old spec" view use, and states the Done verdict it must reach. A second
 * set replays all twelve spec edits with an agent on every work item and
 * checks that the reverse lookup lists exactly the agent work the edit made
 * stale.
 */

const PAGE = '9001';
const EDITS = Object.fromEntries(EVAL_EDITS.map((edit) => [edit.id, edit]));

/** A tiny in-memory Specmoor: same row shapes as sm_pin, sm_drift and sm_receipt. */
export class Sim {
  constructor() {
    this.spec = EVAL_SPEC;
    this.version = 1;
    this.clock = 1000;
    this.locks = [];
    this.pins = [];
    this.drift = [];
    this.receipts = [];
    this.attestations = new Map();
    this.nextId = 1;
  }

  tick() {
    this.clock += 1000;
    return this.clock;
  }

  live() {
    return storageToSections(this.spec);
  }

  item(key) {
    const item = EVAL_ITEMS.find((candidate) => candidate.key === key);
    if (!item) throw new Error(`Unknown evaluation item ${key}`);
    return item;
  }

  lock(key) {
    const item = this.item(key);
    const live = this.live();
    const now = this.tick();
    this.locks.push({ issue_key: key, summary: item.summary, state: 'active', locked_at: now });
    for (const sectionKey of item.sections) {
      const section = live.find((candidate) => candidate.key === sectionKey);
      this.pins.push({
        id: this.nextId++,
        issue_key: key,
        source_type: 'page',
        source_id: PAGE,
        source_title: 'Checkout rules',
        section_key: section.key,
        section_title: section.path,
        version: this.version,
        version_label: `v${this.version}`,
        content_hash: section.hash,
        content_text: section.text,
      });
    }
    return this;
  }

  /** An agent pulls context (get-context-pack or get-context-delta): a receipt per section, at the live version. */
  read(key, agent, only = null) {
    const live = this.live();
    const now = this.tick();
    for (const pin of this.pins.filter((p) => p.issue_key === key)) {
      if (only && !only.includes(pin.section_key)) continue;
      const section = live.find((candidate) => candidate.key === pin.section_key);
      if (!section) continue;
      this.receipts.push({
        id: this.nextId++,
        issue_key: key,
        source_type: 'page',
        source_id: PAGE,
        section_key: pin.section_key,
        version_label: `v${this.version}`,
        content_hash: section.hash,
        reader_kind: 'agent',
        reader_name: agent,
        read_at: now,
      });
    }
    return this;
  }

  /** Edits the spec (an evaluation edit id or a function) and runs detection for every locked item, like the page trigger. */
  edit(id) {
    this.spec = (typeof id === 'function' ? id : EDITS[id].apply)(this.spec);
    this.version += 1;
    const live = this.live();
    const now = this.tick();
    for (const lock of this.locks) {
      const pins = this.pins.filter((p) => p.issue_key === lock.issue_key);
      const { changes, unchanged } = computeDrift(pins, live);
      for (const change of changes) {
        const sectionKey = change.pin ? change.pin.section_key : change.section.key;
        const { severity, reason } = classifyChange(change.changeType, change.pin ? change.pin.content_text : '', change.section ? change.section.text : '');
        const row = {
          issue_key: lock.issue_key,
          source_type: 'page',
          source_id: PAGE,
          source_title: 'Checkout rules',
          section_key: sectionKey,
          section_title: change.section ? change.section.path : change.pin.section_title,
          change_type: change.changeType,
          severity,
          severity_reason: reason,
          to_version: this.version,
          to_label: `v${this.version}`,
          to_hash: change.section ? change.section.hash : null,
          after_text: change.section ? change.section.text : '',
          detected_at: now,
          status: 'open',
        };
        const open = this.drift.find((d) => d.status === 'open' && d.issue_key === lock.issue_key && d.section_key === sectionKey);
        if (open) Object.assign(open, row);
        else this.drift.push({ id: this.nextId++, ...row });
      }
      for (const { pin } of unchanged) {
        const open = this.drift.find((d) => d.status === 'open' && d.issue_key === lock.issue_key && d.section_key === pin.section_key);
        if (open) open.status = 'reverted';
      }
    }
    return this;
  }

  /** A person resolves every open change on an item and the lock rebases, like resolveDrift. */
  resolve(key, outcome) {
    const now = this.tick();
    for (const d of this.drift.filter((row) => row.issue_key === key && row.status === 'open')) {
      const pin = this.pins.find((p) => p.issue_key === key && p.section_key === d.section_key);
      if ((d.change_type === 'MODIFIED' || d.change_type === 'RENAMED') && pin) {
        Object.assign(pin, { version: d.to_version, version_label: d.to_label, content_hash: d.to_hash, content_text: d.after_text });
      } else if (d.change_type === 'REMOVED' && pin) {
        this.pins = this.pins.filter((p) => p !== pin);
      }
      Object.assign(d, { status: 'resolved', resolution: outcome, reviewed_by: 'person', reviewed_at: now });
    }
    return this;
  }

  lockHash(key) {
    const lock = this.locks.find((l) => l.issue_key === key);
    return buildLockfile(lock, this.pins.filter((p) => p.issue_key === key)).lockHash;
  }

  /** A person records "no coding agent worked on this" for the current lock. */
  attest(key) {
    this.attestations.set(key, { lockHash: this.lockHash(key) });
    return this;
  }

  /** Latest receipt per section per agent, like getLatestAgentReceiptsForIssues. */
  latestReceipts(key) {
    const latest = new Map();
    for (const r of this.receipts.filter((row) => row.issue_key === key)) latest.set(`${r.section_key}|${r.reader_name}`, r);
    return [...latest.values()];
  }

  gate(key, agentName = null) {
    const material = this.drift.filter((d) => d.issue_key === key && d.status === 'open' && d.severity === 'material').length;
    const gate = evaluateReceiptGate({
      pins: this.pins.filter((p) => p.issue_key === key),
      drift: this.drift.filter((d) => d.issue_key === key),
      receipts: this.latestReceipts(key),
      lockHash: this.lockHash(key),
      attestation: this.attestations.get(key) || null,
      agentName,
    });
    return { ...gate, material, doneAllowed: material === 0 && gate.ready };
  }

  staleWork() {
    const keys = this.locks.map((l) => l.issue_key);
    return findStaleAgentWork({
      locks: this.locks,
      pins: this.pins,
      drift: this.drift,
      receipts: keys.flatMap((key) => this.latestReceipts(key)),
    });
  }
}

/**
 * expect.done: whether the validator lets the item move to Done.
 * expect.gate: the receipt check status (current, stale, no-receipt, attested, no-context).
 * expect.stale: "agent:item" pairs the Built on an old spec view must list, in any order.
 */
export const RECEIPT_SCENARIOS = [
  {
    id: 'R1',
    kind: 'match',
    description: 'Agent read the lock, nothing changed',
    run: () => new Sim().lock('EVAL-2').read('EVAL-2', 'Claude Code'),
    item: 'EVAL-2',
    expect: { done: true, gate: 'current', stale: [] },
  },
  {
    id: 'R2',
    kind: 'no receipt',
    description: 'No agent ever pulled the context',
    run: () => new Sim().lock('EVAL-2'),
    item: 'EVAL-2',
    expect: { done: false, gate: 'no-receipt', stale: [] },
  },
  {
    id: 'R3',
    kind: 'no agent, attested',
    description: 'A person records that no coding agent worked on it',
    run: () => new Sim().lock('EVAL-2').attest('EVAL-2'),
    item: 'EVAL-2',
    expect: { done: true, gate: 'attested', stale: [] },
  },
  {
    id: 'R4',
    kind: 'attestation outdated',
    description: 'Attested, then refund window 30 → 14 days resolved: the lock moved',
    run: () => new Sim().lock('EVAL-2').attest('EVAL-2').edit('E1').resolve('EVAL-2', 'code-updated'),
    item: 'EVAL-2',
    expect: { done: false, gate: 'no-receipt', stale: [] },
  },
  {
    id: 'R5',
    kind: 'stale, change open',
    description: 'Agent read v1, refund window changed, nobody resolved it yet',
    run: () => new Sim().lock('EVAL-2').read('EVAL-2', 'Claude Code').edit('E1'),
    item: 'EVAL-2',
    expect: { done: false, gate: 'stale', stale: ['Claude Code:EVAL-2'] },
  },
  {
    id: 'R6',
    kind: 'stale after rebase',
    description: 'Person resolved "code updated" but the agent never read the new version',
    run: () => new Sim().lock('EVAL-2').read('EVAL-2', 'Claude Code').edit('E1').resolve('EVAL-2', 'code-updated'),
    item: 'EVAL-2',
    expect: { done: false, gate: 'stale', stale: ['Claude Code:EVAL-2'] },
  },
  {
    id: 'R7',
    kind: 'agent caught up',
    description: 'Same as R6, then the agent calls get-context-delta',
    run: () => new Sim().lock('EVAL-2').read('EVAL-2', 'Claude Code').edit('E1').resolve('EVAL-2', 'code-updated').read('EVAL-2', 'Claude Code'),
    item: 'EVAL-2',
    expect: { done: true, gate: 'current', stale: [] },
  },
  {
    id: 'R8',
    kind: 'waived by a person',
    description: 'Agent read v1, person resolved the change as "no change needed"',
    run: () => new Sim().lock('EVAL-2').read('EVAL-2', 'Claude Code').edit('E1').resolve('EVAL-2', 'no-change-needed'),
    item: 'EVAL-2',
    expect: { done: true, gate: 'current', stale: [] },
  },
  {
    id: 'R9',
    kind: 'cosmetic',
    description: 'Agent read v1, then "email receipt" → "Email Receipt" (case only)',
    run: () => new Sim().lock('EVAL-6').read('EVAL-6', 'Claude Code').edit('E10'),
    item: 'EVAL-6',
    expect: { done: true, gate: 'current', stale: [] },
  },
  {
    id: 'R10',
    kind: 'read the new version',
    description: 'Agent read the new text while the change was open, then a person resolved it',
    run: () => new Sim().lock('EVAL-2').edit('E1').read('EVAL-2', 'Claude Code').resolve('EVAL-2', 'code-updated'),
    item: 'EVAL-2',
    expect: { done: true, gate: 'current', stale: [] },
  },
  {
    id: 'R11',
    kind: 'two agents',
    description: 'Cursor built on v1; Claude Code read v2 after the rebase and is the latest',
    run: () =>
      new Sim().lock('EVAL-2').read('EVAL-2', 'Cursor').edit('E1').resolve('EVAL-2', 'code-updated').read('EVAL-2', 'Claude Code'),
    item: 'EVAL-2',
    expect: { done: true, gate: 'current', stale: ['Cursor:EVAL-2'] },
  },
  {
    id: 'R12',
    kind: 'partial read',
    description: 'Agent read only the refund window of a three-section item',
    run: () => new Sim().lock('EVAL-1').read('EVAL-1', 'Claude Code', ['id:ref-01']),
    item: 'EVAL-1',
    expect: { done: false, gate: 'stale', stale: [] },
  },
  {
    id: 'R13',
    kind: 'section deleted',
    description: 'Fraud review deleted and resolved; the agent read the rest',
    run: () => new Sim().lock('EVAL-10').read('EVAL-10', 'Claude Code').edit('E7').resolve('EVAL-10', 'code-updated'),
    item: 'EVAL-10',
    expect: { done: true, gate: 'current', stale: [] },
  },
  {
    id: 'R14',
    kind: 'unpinned edit',
    description: 'Glossary edited after the agent read',
    run: () => new Sim().lock('EVAL-2').read('EVAL-2', 'Claude Code').edit('E12'),
    item: 'EVAL-2',
    expect: { done: true, gate: 'current', stale: [] },
  },
];

export function evaluateScenario(scenario) {
  const sim = scenario.run();
  const gate = sim.gate(scenario.item);
  const stale = [...new Set(sim.staleWork().map((row) => `${row.agent}:${row.issueKey}`))].sort();
  return { done: gate.doneAllowed, gate: gate.status, stale, reason: gate.reason };
}

/** Reverse lookup: with an agent on all ten items, each edit must list exactly the items it changed materially. */
export function evaluateReverseLookup(edit) {
  const sim = new Sim();
  for (const item of EVAL_ITEMS) sim.lock(item.key).read(item.key, 'Claude Code');
  sim.edit(edit.id);
  const actual = [...new Set(sim.staleWork().map((row) => row.issueKey))].sort();
  const expected = Object.entries(edit.expect)
    .filter(([, severity]) => severity === 'material')
    .map(([key]) => key)
    .sort();
  return { expected, actual };
}

export function runReceiptEvaluation() {
  const scenarios = RECEIPT_SCENARIOS.map((scenario) => {
    const actual = evaluateScenario(scenario);
    const expected = { ...scenario.expect, stale: [...scenario.expect.stale].sort() };
    const mismatches = ['done', 'gate', 'stale'].filter((field) => JSON.stringify(expected[field]) !== JSON.stringify(actual[field]));
    return { id: scenario.id, kind: scenario.kind, description: scenario.description, expected, actual, pass: mismatches.length === 0, mismatches };
  });
  const reverse = EVAL_EDITS.map((edit) => {
    const { expected, actual } = evaluateReverseLookup(edit);
    return { id: edit.id, kind: edit.kind, description: edit.description, expected, actual, pass: JSON.stringify(expected) === JSON.stringify(actual) };
  });
  return {
    scenarios: scenarios.length,
    scenariosPassed: scenarios.filter((s) => s.pass).length,
    reverseEdits: reverse.length,
    reversePassed: reverse.filter((r) => r.pass).length,
    results: scenarios,
    reverse,
  };
}
