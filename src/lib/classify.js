import { normalizeText } from './text.js';
import { wordDiff } from './diff.js';

/**
 * Every wording change is material by default. A change is cosmetic only
 * when the folded text is identical: whitespace, letter case, formatting,
 * macro attributes and punctuation outside numbers. A keyword heuristic can
 * miss "allowed" -> "not allowed", so it is never used to pass a change; the
 * markers below only explain why a material change matters.
 */

const NEGATION = /\b(not|no|never|none|cannot|can't|won't|don't|doesn't|isn't|aren't|without|except|unless)\b/i;
const MODAL = /\b(must|shall|should|may|might|can|will|required|optional|forbidden|allowed|only|always)\b/i;
const NUMBER = /\d/;
const DATE = /\b(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}(\/\d{2,4})?|jan(uary)?|feb(ruary)?|march|apr(il)?|june?|july?|aug(ust)?|sep(tember)?|oct(ober)?|nov(ember)?|dec(ember)?|monday|tuesday|wednesday|thursday|friday|q[1-4])\b/i;

/**
 * Lower case, no formatting, and no punctuation except inside numbers (1,000 and 2.5 keep
 * theirs). Symbols such as currency signs and percent signs always count.
 */
export function foldCosmetic(text) {
  return normalizeText(text)
    .toLowerCase()
    .replace(/(?<!\d)(?![%‰])\p{P}|(?![%‰])\p{P}(?!\d)/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Why a change matters: the markers found in the changed words. */
export function diffMarkers(before, after) {
  const ops = wordDiff(before, after);
  const changed = ops
    .filter((entry) => entry.op !== 'eq')
    .map((entry) => entry.text)
    .join(' ');
  const markers = [];
  if (NEGATION.test(changed)) markers.push('negation');
  if (NUMBER.test(changed)) markers.push('number');
  if (DATE.test(changed)) markers.push('date');
  if (MODAL.test(changed)) markers.push('obligation');
  return markers;
}

const MARKER_TEXT = {
  negation: 'a negation changed',
  number: 'a number changed',
  date: 'a date changed',
  obligation: 'an obligation changed',
};

export function classifyChange(changeType, before, after) {
  if (changeType === 'REMOVED') return { severity: 'material', reason: 'Section removed', markers: [] };
  if (changeType === 'ADDED') return { severity: 'material', reason: 'Section added', markers: [] };
  if (changeType === 'RENAMED') return { severity: 'cosmetic', reason: 'Heading renamed, text unchanged', markers: [] };
  if (foldCosmetic(before) === foldCosmetic(after)) {
    return { severity: 'cosmetic', reason: 'Formatting, case or punctuation only', markers: [] };
  }
  const markers = diffMarkers(before, after);
  const reason = markers.length
    ? `Wording changed: ${markers.map((m) => MARKER_TEXT[m]).join(', ')}`
    : 'Wording changed';
  return { severity: 'material', reason, markers };
}
