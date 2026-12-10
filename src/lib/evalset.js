import { storageToSections } from './sections.js';
import { computeDrift } from './drift.js';
import { classifyChange } from './classify.js';

/**
 * The evaluation set: one spec, ten work items that depend on different
 * sections of it, and twelve scripted edits with the outcome each must
 * produce. It runs as unit tests and as a scorecard on Ship check, so
 * anyone can see that ContextLock flags exactly the right work and never
 * lets a negation or a number pass as cosmetic.
 */

export const EVAL_SPEC = [
  '<p>Checkout rules for the web shop. Work items pin the sections they depend on.</p>',
  '<h2>REF-01 Refund window</h2><p>Customers can request a refund within 30 days of delivery.</p>',
  '<h2>REF-02 Digital goods</h2><p>Refunds are allowed for digital goods that were not downloaded.</p>',
  '<h2>REF-03 Refund method</h2><p>Refunds may be sent to store credit or the original payment method.</p>',
  '<h2>PAY-01 Payment methods</h2><table><tbody><tr><th>Method</th><th>Fee</th></tr><tr><td>Card</td><td>0%</td></tr><tr><td>PayPal</td><td>2%</td></tr></tbody></table>',
  '<h2>RCP-01 Receipts</h2><p>Send an email receipt within one minute of payment.</p>',
  '<h2>FRD-01 Fraud review</h2><p>Orders above 1,000 EUR are held for manual review.</p>',
  '<h2>SHP-01 Shipping</h2><p>Orders ship within 2 business days. Gift orders include the price on the packing slip.</p>',
  '<h2>Glossary</h2><p>SKU means stock keeping unit.</p>',
].join('\n');

export const EVAL_ITEMS = [
  { key: 'EVAL-1', summary: 'Refund request API', sections: ['id:ref-01', 'id:ref-02', 'id:ref-03'] },
  { key: 'EVAL-2', summary: 'Refund window on the order page', sections: ['id:ref-01'] },
  { key: 'EVAL-3', summary: 'Digital goods refund policy', sections: ['id:ref-02'] },
  { key: 'EVAL-4', summary: 'Store credit refunds', sections: ['id:ref-03'] },
  { key: 'EVAL-5', summary: 'Payment fees at checkout', sections: ['id:pay-01'] },
  { key: 'EVAL-6', summary: 'Email receipts', sections: ['id:rcp-01'] },
  { key: 'EVAL-7', summary: 'Fraud review queue', sections: ['id:frd-01'] },
  { key: 'EVAL-8', summary: 'Shipping estimate', sections: ['id:shp-01'] },
  { key: 'EVAL-9', summary: 'Order confirmation page', sections: ['id:rcp-01', 'id:shp-01'] },
  { key: 'EVAL-10', summary: 'Admin refund report', sections: ['id:ref-01', 'id:frd-01'] },
];

const replace = (from, to) => (spec) => {
  if (!spec.includes(from)) throw new Error(`Evaluation edit cannot find "${from}"`);
  return spec.replace(from, to);
};

/** expect maps each flagged work item to the severity it must get; unlisted items must not be flagged. */
export const EVAL_EDITS = [
  {
    id: 'E1',
    kind: 'number',
    description: 'Refund window 30 → 14 days',
    apply: replace('within 30 days', 'within 14 days'),
    expect: { 'EVAL-1': 'material', 'EVAL-2': 'material', 'EVAL-10': 'material' },
  },
  {
    id: 'E2',
    kind: 'number',
    description: 'Fraud threshold 1,000 → 500 EUR',
    apply: replace('above 1,000 EUR', 'above 500 EUR'),
    expect: { 'EVAL-7': 'material', 'EVAL-10': 'material' },
  },
  {
    id: 'E3',
    kind: 'negation',
    description: 'Digital goods: "are allowed" → "are not allowed"',
    apply: replace('Refunds are allowed', 'Refunds are not allowed'),
    expect: { 'EVAL-1': 'material', 'EVAL-3': 'material' },
  },
  {
    id: 'E4',
    kind: 'negation',
    description: 'Gift orders "include" → "do not include" the price',
    apply: replace('Gift orders include the price', 'Gift orders do not include the price'),
    expect: { 'EVAL-8': 'material', 'EVAL-9': 'material' },
  },
  {
    id: 'E5',
    kind: 'may-to-must',
    description: 'Refund method "may" → "must"',
    apply: replace('Refunds may be sent', 'Refunds must be sent'),
    expect: { 'EVAL-1': 'material', 'EVAL-4': 'material' },
  },
  {
    id: 'E6',
    kind: 'table row',
    description: 'New payment method row: Apple Pay, 0%',
    apply: replace('<tr><td>PayPal</td><td>2%</td></tr>', '<tr><td>PayPal</td><td>2%</td></tr><tr><td>Apple Pay</td><td>0%</td></tr>'),
    expect: { 'EVAL-5': 'material' },
  },
  {
    id: 'E7',
    kind: 'deletion',
    description: 'Fraud review section deleted',
    apply: replace('<h2>FRD-01 Fraud review</h2><p>Orders above 1,000 EUR are held for manual review.</p>', ''),
    expect: { 'EVAL-7': 'material', 'EVAL-10': 'material' },
  },
  {
    id: 'E8',
    kind: 'rename',
    description: 'Heading renamed "Receipts" → "Email receipts", text unchanged',
    apply: replace('RCP-01 Receipts', 'RCP-01 Email receipts'),
    expect: { 'EVAL-6': 'cosmetic', 'EVAL-9': 'cosmetic' },
  },
  {
    id: 'E9',
    kind: 'cosmetic: formatting',
    description: 'Bold added to "30 days"',
    apply: replace('within 30 days of delivery', 'within <strong>30 days</strong> of delivery'),
    expect: {},
  },
  {
    id: 'E10',
    kind: 'cosmetic: case',
    description: '"email receipt" → "Email Receipt"',
    apply: replace('Send an email receipt', 'Send an Email Receipt'),
    expect: { 'EVAL-6': 'cosmetic', 'EVAL-9': 'cosmetic' },
  },
  {
    id: 'E11',
    kind: 'cosmetic: punctuation',
    description: 'Comma added in the shipping rule',
    apply: replace('Orders ship within 2 business days.', 'Orders ship, within 2 business days.'),
    expect: { 'EVAL-8': 'cosmetic', 'EVAL-9': 'cosmetic' },
  },
  {
    id: 'E12',
    kind: 'unpinned',
    description: 'Glossary edited (no work depends on it)',
    apply: replace('SKU means stock keeping unit.', 'SKU means stock keeping unit, unique per variant.'),
    expect: {},
  },
];

function pinsFor(item, sections) {
  return item.sections.map((key) => {
    const section = sections.find((candidate) => candidate.key === key);
    if (!section) throw new Error(`Evaluation item ${item.key} pins missing section ${key}`);
    return { section_key: section.key, section_title: section.path, content_hash: section.hash, content_text: section.text };
  });
}

/** Severity each work item gets for one edit (the strongest across its sections). */
export function evaluateEdit(edit) {
  const base = storageToSections(EVAL_SPEC);
  const live = storageToSections(edit.apply(EVAL_SPEC));
  const actual = {};
  for (const item of EVAL_ITEMS) {
    const { changes } = computeDrift(pinsFor(item, base), live);
    for (const change of changes) {
      const before = change.pin ? change.pin.content_text : '';
      const after = change.section ? change.section.text : '';
      const { severity } = classifyChange(change.changeType, before, after);
      if (actual[item.key] !== 'material') actual[item.key] = severity;
    }
  }
  return actual;
}

export function runEvaluation() {
  const results = EVAL_EDITS.map((edit) => {
    const actual = evaluateEdit(edit);
    const keys = new Set([...Object.keys(edit.expect), ...Object.keys(actual)]);
    const mismatches = [...keys].filter((key) => edit.expect[key] !== actual[key]);
    return {
      id: edit.id,
      kind: edit.kind,
      description: edit.description,
      expected: edit.expect,
      actual,
      pass: mismatches.length === 0,
      mismatches,
    };
  });
  return {
    items: EVAL_ITEMS.length,
    edits: results.length,
    passed: results.filter((r) => r.pass).length,
    results,
  };
}
