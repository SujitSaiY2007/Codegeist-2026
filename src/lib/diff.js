/**
 * Word-level diff (longest common subsequence) for showing what changed in a
 * pinned section. Inputs are capped so a huge section cannot blow the
 * function's time or memory budget; beyond the cap, the remainder is shown as
 * one removed and one added chunk.
 */

const MAX_TOKENS = 1200;

function tokenize(text) {
  return String(text || '').match(/\s+|[^\s]+/g) || [];
}

function pushOp(ops, op, text) {
  if (!text) return;
  const last = ops[ops.length - 1];
  if (last && last.op === op) last.text += text;
  else ops.push({ op, text });
}

export function wordDiff(before, after) {
  const a = tokenize(before);
  const b = tokenize(after);

  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix += 1;
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const ops = [];
  pushOp(ops, 'eq', a.slice(0, prefix).join(''));

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);

  if (midA.length > MAX_TOKENS || midB.length > MAX_TOKENS) {
    pushOp(ops, 'del', midA.join(''));
    pushOp(ops, 'add', midB.join(''));
  } else {
    const n = midA.length;
    const m = midB.length;
    const table = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i -= 1) {
      for (let j = m - 1; j >= 0; j -= 1) {
        table[i][j] = midA[i] === midB[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (midA[i] === midB[j]) {
        pushOp(ops, 'eq', midA[i]);
        i += 1;
        j += 1;
      } else if (table[i + 1][j] >= table[i][j + 1]) {
        pushOp(ops, 'del', midA[i]);
        i += 1;
      } else {
        pushOp(ops, 'add', midB[j]);
        j += 1;
      }
    }
    while (i < n) pushOp(ops, 'del', midA[i++]);
    while (j < m) pushOp(ops, 'add', midB[j++]);
  }

  pushOp(ops, 'eq', a.slice(a.length - suffix).join(''));
  return ops;
}

/**
 * Keeps changed chunks plus a little context around them, so a panel shows
 * "...within 30 → 14 days of delivery..." instead of the whole section.
 */
export function compactDiff(ops, context = 60) {
  return ops.map((entry, index) => {
    if (entry.op !== 'eq') return entry;
    const isFirst = index === 0;
    const isLast = index === ops.length - 1;
    const text = entry.text;
    if (text.length <= context * 2 + 5) return entry;
    if (isFirst) return { op: 'eq', text: `…${text.slice(-context)}` };
    if (isLast) return { op: 'eq', text: `${text.slice(0, context)}…` };
    return { op: 'eq', text: `${text.slice(0, context)} … ${text.slice(-context)}` };
  });
}

/** One-line human summary of a diff, used in Rovo answers and comments. */
export function describeDiff(ops, max = 280) {
  const parts = [];
  for (let index = 0; index < ops.length; index += 1) {
    const entry = ops[index];
    if (entry.op === 'del') {
      const next = ops[index + 1];
      if (next && next.op === 'add') {
        parts.push(`"${entry.text.trim()}" → "${next.text.trim()}"`);
        index += 1;
      } else {
        parts.push(`removed "${entry.text.trim()}"`);
      }
    } else if (entry.op === 'add') {
      parts.push(`added "${entry.text.trim()}"`);
    }
  }
  const summary = parts.join('; ');
  return summary.length > max ? `${summary.slice(0, max - 1)}…` : summary;
}
