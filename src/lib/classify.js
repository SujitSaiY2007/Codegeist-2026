import { normalizeText } from './text.js';
import { wordDiff } from './diff.js';

/**
 * Decides whether a change to a pinned section is material (it can change
 * what should be built, so it gates Done) or minor (wording, punctuation,
 * typo fixes, so it is shown but never blocks anyone). Deterministic on
 * purpose: the gate must give the same answer every time.
 */

const MODALS = /\b(must|shall|should|may|might|can|cannot|can't|will|won't|never|always|not|no|only|required|optional|forbidden|allowed|unless|except)\b/i;
const NUMBERISH = /\d|%|€|\$|£/;
const UNITS = /\b(days?|hours?|minutes?|weeks?|months?|years?|ms|seconds?|users?|items?|percent|gb|mb|kb)\b/i;

function fold(text) {
  return normalizeText(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function editDistance(a, b, cap = 6) {
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  let prev = Array.from({ length: b.length + 1 }, (_v, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    let rowMin = current[0];
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(prev[j] + 1, current[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      rowMin = Math.min(rowMin, current[j]);
    }
    if (rowMin > cap) return cap + 1;
    prev = current;
  }
  return prev[b.length];
}

export function classifyChange(changeType, before, after) {
  if (changeType === 'REMOVED') return { severity: 'material', reason: 'Section removed' };
  if (changeType === 'ADDED') {
    const text = normalizeText(after);
    if (text.length < 12) return { severity: 'minor', reason: 'Short section added' };
    return { severity: 'material', reason: 'New section added' };
  }

  if (fold(before) === fold(after)) return { severity: 'minor', reason: 'Formatting or punctuation only' };

  const ops = wordDiff(before, after);
  const changed = ops.filter((entry) => entry.op !== 'eq').map((entry) => entry.text);
  const changedText = changed.join(' ');

  if (NUMBERISH.test(changedText)) return { severity: 'material', reason: 'A number or amount changed' };
  if (MODALS.test(changedText)) return { severity: 'material', reason: 'An obligation or negation changed' };
  if (UNITS.test(changedText)) return { severity: 'material', reason: 'A unit or quantity changed' };

  const removed = ops.filter((entry) => entry.op === 'del').map((entry) => entry.text).join('').trim();
  const added = ops.filter((entry) => entry.op === 'add').map((entry) => entry.text).join('').trim();
  const changedWords = (removed.match(/\S+/g) || []).length + (added.match(/\S+/g) || []).length;

  if (changedWords <= 4 && editDistance(fold(removed), fold(added)) <= 2) {
    return { severity: 'minor', reason: 'Typo or spelling fix' };
  }
  if (changedWords <= 2 && fold(removed).length + fold(added).length <= 12) {
    return { severity: 'minor', reason: 'Small wording change' };
  }
  return { severity: 'material', reason: 'Wording changed' };
}
