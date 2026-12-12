import { foldCosmetic } from './classify.js';
import { wordDiff } from './diff.js';
import { storageToSections } from './sections.js';
import { EVAL_EDITS, EVAL_SPEC } from './evalset.js';

/**
 * Assumption check. A coding agent records the sentences of the spec its
 * work relies on, copied from the context pack. When the spec changes,
 * Specmoor checks each one against the section's current text: it holds
 * while the sentence is still there (case, formatting and punctuation never
 * matter), and it broke when the words changed or the section went. So the
 * panel and the Steward can say "the code relied on 30 days, the spec now
 * says 14" instead of only "this section changed".
 *
 * It is plain text matching: no model, nothing leaves Atlassian. It explains
 * a change; it never passes one. The Done gate is unchanged.
 */

export const MAX_ASSUMPTIONS = 10;
export const MAX_QUOTE = 300;
const MIN_QUOTE = 8;

/** One assumption per line (bullets and wrapping quotes are stripped), unique, capped. */
export function parseAssumptions(input) {
  // Language models often wrap the list in backticks or a code fence.
  const raw = Array.isArray(input) ? input : String(input || '').replace(/```[a-z]*/gi, '\n').split(/\r?\n|\s\|\s/);
  const lines = raw
    .map((line) =>
      String(line)
        .trim()
        .replace(/^[`"“'‘]+|[`"”'’]+$/g, '')
        .trim()
        .replace(/^([-*•]|\d+[.)])\s+/, '')
        .replace(/^[`"“'‘]+|[`"”'’]+$/g, '')
        .trim(),
    )
    .filter((line) => line.length >= MIN_QUOTE);
  const seen = new Set();
  const out = [];
  for (const line of lines) {
    const key = foldCosmetic(line);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(line.slice(0, MAX_QUOTE));
    if (out.length >= MAX_ASSUMPTIONS) break;
  }
  return out;
}

/** True when the text still says the quote, ignoring case, formatting and punctuation outside numbers. */
export function stillSays(text, quote) {
  const folded = foldCosmetic(quote);
  return Boolean(folded) && ` ${foldCosmetic(text)} `.includes(` ${folded} `);
}

/** The first section whose text contains the quote. sections: [{ id, text, ... }]. */
export function findSection(quote, sections) {
  return sections.find((section) => section.text !== null && stillSays(section.text, quote)) || null;
}

export function sentences(text) {
  return String(text || '')
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function words(text) {
  return new Set(foldCosmetic(text).split(' ').filter(Boolean));
}

/** The sentence of the new text that most likely replaced the quote, or null if none is close. */
export function closestSentence(quote, text) {
  const target = words(quote);
  let best = null;
  let bestScore = 0;
  for (const sentence of sentences(text)) {
    const candidate = words(sentence);
    let shared = 0;
    for (const word of candidate) if (target.has(word)) shared += 1;
    const score = shared / Math.max(target.size, candidate.size, 1);
    if (score > bestScore) {
      best = sentence;
      bestScore = score;
    }
  }
  return bestScore >= 0.4 ? best : null;
}

/**
 * Checks one assumption against the current text of its section (null when
 * the section was removed). Returns holds or broke, and for a broken one
 * the sentence that replaced it with a word diff.
 */
export function checkAssumption(quote, currentText) {
  if (currentText === null || currentText === undefined) {
    return { state: 'broke', why: 'The section was removed from the spec.', now: null, diff: null };
  }
  if (stillSays(currentText, quote)) return { state: 'holds', why: 'The spec still says this.', now: null, diff: null };
  const now = closestSentence(quote, currentText);
  if (!now) return { state: 'broke', why: 'This sentence is no longer in the section.', now: null, diff: null };
  return { state: 'broke', why: 'The spec now says something different.', now, diff: wordDiff(quote, now) };
}

/* ------------------------------------------------------------ evaluation */

/**
 * Eight scripted cases on the evaluation spec and edits. The key one is A3:
 * the section changed (a material change that still blocks Done), but the
 * sentence the code relied on did not, so the assumption holds.
 */
export const ASSUMPTION_CASES = [
  { id: 'A1', edit: 'E1', section: 'id:ref-01', quote: 'Customers can request a refund within 30 days of delivery.', expect: 'broke', description: 'Relied on 30 days; the window became 14 days' },
  { id: 'A2', edit: 'E9', section: 'id:ref-01', quote: 'Customers can request a refund within 30 days of delivery.', expect: 'holds', description: 'Same sentence, only bold added' },
  { id: 'A3', edit: 'E4', section: 'id:shp-01', quote: 'Orders ship within 2 business days.', expect: 'holds', description: 'Section changed elsewhere (gift orders); the relied-on sentence did not' },
  { id: 'A4', edit: 'E4', section: 'id:shp-01', quote: 'Gift orders include the price on the packing slip.', expect: 'broke', description: 'Relied on "include"; it became "do not include"' },
  { id: 'A5', edit: 'E7', section: 'id:frd-01', quote: 'Orders above 1,000 EUR are held for manual review.', expect: 'broke', description: 'Section deleted' },
  { id: 'A6', edit: 'E10', section: 'id:rcp-01', quote: 'Send an email receipt within one minute of payment.', expect: 'holds', description: 'Case change only' },
  { id: 'A7', edit: 'E11', section: 'id:shp-01', quote: 'Orders ship within 2 business days.', expect: 'holds', description: 'Comma added only' },
  { id: 'A8', edit: 'E2', section: 'id:frd-01', quote: 'Orders above 1,000 EUR are held for manual review.', expect: 'broke', description: 'Threshold 1,000 became 500 EUR' },
];

export function runAssumptionEvaluation() {
  const base = storageToSections(EVAL_SPEC);
  const results = ASSUMPTION_CASES.map((c) => {
    const edit = EVAL_EDITS.find((e) => e.id === c.edit);
    const before = base.find((s) => s.key === c.section);
    const found = findSection(c.quote, base.map((s) => ({ id: s.key, text: s.text })));
    const after = storageToSections(edit.apply(EVAL_SPEC)).find((s) => s.key === c.section);
    const check = checkAssumption(c.quote, after ? after.text : null);
    const pass = Boolean(before) && found?.id === c.section && check.state === c.expect;
    return { id: c.id, edit: c.edit, description: c.description, quote: c.quote, expected: c.expect, actual: check.state, now: check.now, pass };
  });
  return { cases: results.length, passed: results.filter((r) => r.pass).length, results };
}
