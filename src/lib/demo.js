/**
 * The one-click demo on Ship check: the whole Specmoor story played on a
 * fresh sample, one server step at a time, with every line built from what
 * the step really returned. Pure narration, so it is unit-tested; the
 * service in services/demo.js does the work.
 *
 * A line is { text, badge?, tone? } where tone is good, bad, warn or info.
 */

export const DEMO_STEPS = [
  { id: 'create', who: 'Setup', title: 'A spec and the work built on it', now: 'Creating a checkout spec page in Confluence and three Jira work items that depend on different parts of it.' },
  { id: 'agent', who: 'Coding agent', title: 'Reads the spec before writing code', now: 'A coding agent pulls the spec through Specmoor. Each section it reads gets a receipt, and it notes the sentences its code relies on.' },
  { id: 'change', who: 'Product manager', title: 'Changes the spec: refund window 30 to 14 days', now: 'The product manager edits the spec. Watch Specmoor flag only the work built on that section and block Done.' },
  { id: 'explain', who: 'Specmoor', title: 'Explains what changed and what to redo', now: 'Specmoor explains the change: the exact words, who built on the old version, and what to redo.' },
  { id: 'resolve', who: 'Developer', title: 'Resolves the change', now: 'A developer resolves it as Code updated. Done stays blocked until the agent itself reads the new version.' },
  { id: 'catchup', who: 'Coding agent', title: 'Catches up on only what changed', now: 'The agent pulls only what changed, then verify-lock checks its receipts against the current lock.' },
  { id: 'cosmetic', who: 'Product manager', title: 'Makes a cosmetic edit, for contrast', now: 'A capital letter changes. Cosmetic edits never block and never email.' },
  { id: 'done', who: 'Developer', title: 'Moves the work to Done', now: 'Moving both items to Done: the blocked one is refused or flagged, the ready one goes through.' },
  { id: 'proof', who: 'Specmoor', title: 'Shows the proof', now: 'Verifying the hash-chained event log and running the published evaluation set.' },
];

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const list = (keys) => (keys.length ? keys.join(', ') : 'none');
const readinessLine = (readiness) => ({
  badge: readiness?.ready ? 'Ready' : 'Blocked',
  tone: readiness?.ready ? 'good' : 'bad',
  text: `Done readiness: ${readiness?.label || 'unknown'}`,
});

export const narrate = {
  create({ pageTitle, issues }) {
    return {
      lines: [
        { text: `Created the Confluence page "${pageTitle}" with sections for checkout, refunds and receipts.` },
        ...issues.map((i) => ({
          badge: i.locked ? 'Locked' : 'Not started',
          tone: i.locked ? 'info' : undefined,
          text: `${i.key} ${i.summary}${i.locked ? `: started, so Specmoor locked the ${i.scope} it is built on (spec and acceptance criteria)` : ': not started yet, so nothing is locked'}`,
        })),
      ],
    };
  },

  agent({ key, sections, quotes, readiness }) {
    return {
      lines: [
        { badge: 'Receipt', tone: 'info', text: `The agent pulled the context pack for ${key}: ${plural(sections, 'section')}, each with a receipt of the version it read.` },
        ...quotes.map((q) => ({ badge: 'Relies on', text: `“${q}”` })),
        readinessLine(readiness),
      ],
      note: 'Here the built-in sample agent plays the coding agent. Claude Code or Cursor do the same over MCP, and the Specmoor Steward does it in Rovo.',
    };
  },

  change({ key, from, to, flagged, emailed, emailRefused, emailOn, broke, readiness, diff }) {
    const lines = [
      { badge: 'Material', tone: 'warn', text: `Flagged ${list(flagged)}: a number changed (${from} to ${to} days). Work built on other sections was not touched.` },
      { badge: 'Stale', tone: 'bad', text: `The agent's receipt for ${key} is now on an old version of the spec.` },
      ...broke.map((b) => ({ badge: 'Broke', tone: 'bad', text: `What the code relies on: “${b.quote}”${b.now ? ` The spec now says: “${b.now}”` : ''}` })),
      readinessLine(readiness),
    ];
    if (emailed.length) lines.push({ badge: 'Email', tone: 'good', text: `Jira emailed the assignee and watchers of ${list(emailed)}.` });
    else if (emailRefused.length) lines.push({ badge: 'Email', text: 'Jira did not send the alert: outgoing email is off on this site. The change is still flagged everywhere else.' });
    else if (!emailOn) lines.push({ badge: 'Email', text: 'Email alerts are turned off for this environment.' });
    else lines.push({ badge: 'Email', text: 'No email: these sample items have no assignee or watchers yet.' });
    return { lines, diff };
  },

  explain({ key, change }) {
    if (!change) return { lines: [{ text: `${key} has no open change to explain.` }] };
    const readers = change.staleReaders || [];
    return {
      lines: [
        { badge: change.section || 'Section', tone: 'info', text: `${change.source || 'The spec'}, version ${change.from} to ${change.to}: ${change.summary || 'the wording changed'}` },
        { badge: 'Built on old', tone: readers.length ? 'bad' : undefined, text: readers.length ? `Worked from the old version: ${readers.join(', ')}.` : 'Nobody had read the old version yet.' },
        { badge: 'To redo', text: 'Update the refund rule, its validation and its tests to the new window, then have the agent read the new version.' },
      ],
      diff: change.diff || null,
      note: 'In Rovo, the Specmoor Steward gives this answer when you ask "What changed and what should we redo?"',
    };
  },

  resolve({ key, resolved, readiness, others }) {
    return {
      lines: [
        { badge: 'Code updated', tone: 'good', text: `Resolved ${plural(resolved, 'change')} on ${key} with a note. The lock moved to the new version.` },
        readinessLine(readiness),
        ...(readiness?.ready
          ? []
          : [{ text: 'Done stays blocked on purpose: a person saying "code updated" never stands in for the agent reading the new version.' }]),
        ...others.map((o) => ({ badge: 'Waiting', tone: 'warn', text: `${o} still has its own change to review.` })),
      ],
    };
  },

  catchup({ key, changed, verdict, assumptions, readiness, diff }) {
    return {
      lines: [
        { badge: 'Delta', tone: 'info', text: `The agent pulled only what changed since its last read: ${plural(changed, 'section')}, with a word diff.` },
        { badge: verdict === 'current' ? 'Current' : verdict, tone: verdict === 'current' ? 'good' : 'bad', text: `verify-lock for ${key}: the agent's receipts ${verdict === 'current' ? 'match' : 'do not match'} the current lock.` },
        ...assumptions.map((a) => ({ badge: a.state === 'holds' ? 'Holds' : 'Broke', tone: a.state === 'holds' ? 'good' : 'bad', text: `“${a.quote}”` })),
        readinessLine(readiness),
      ],
      diff,
    };
  },

  cosmetic({ key, severities, readiness }) {
    const cosmetic = severities.filter((s) => s !== 'material').length;
    return {
      lines: [
        { badge: 'Cosmetic', text: `"refund" became "Refund". ${cosmetic ? `${key} shows it as cosmetic` : `${key} shows no new material change`}: case, formatting and punctuation never block.` },
        readinessLine(readiness),
        { badge: 'Email', text: 'No email for cosmetic edits.' },
      ],
    };
  },

  done({ blocked, ready }) {
    const lines = [];
    if (blocked) {
      if (blocked.refused) lines.push({ badge: 'Refused', tone: 'good', text: `${blocked.key} (still blocked): Jira refused the move to Done. ${blocked.message}` });
      else if (blocked.moved) lines.push({ badge: 'Flagged', tone: 'bad', text: `${blocked.key} (still blocked) moved to Done because no Done validator is attached here. Specmoor recorded it and flags it red in Ship check and the sidebar.` });
      else lines.push({ text: `${blocked.key}: ${blocked.message}` });
    }
    if (ready) {
      if (ready.moved) lines.push({ badge: 'Done', tone: 'good', text: `${ready.key} (Ready) moved to ${ready.status}: the agent's receipts match the lock.` });
      else lines.push({ badge: 'Not moved', tone: 'warn', text: `${ready.key}: ${ready.message}` });
    }
    return { lines, note: 'To make Jira refuse a blocked move on your site, add the Specmoor validator to the Done transition (steps at the bottom of this page).' };
  },

  proof({ key, chain, evaluation }) {
    return {
      lines: [
        { badge: chain.valid ? 'Verified' : 'Broken', tone: chain.valid ? 'good' : 'bad', text: `${key}'s event log: ${plural(chain.events, 'event')} in a hash chain${chain.valid ? ', every link checks out' : `, broken at event ${chain.brokenAt}`}.` },
        { badge: `${evaluation.passed}/${evaluation.edits}`, tone: evaluation.passed === evaluation.edits ? 'good' : 'bad', text: 'Scripted spec edits flag exactly the right work with the right severity.' },
        { badge: `${evaluation.scenariosPassed}/${evaluation.scenarios}`, tone: evaluation.scenariosPassed === evaluation.scenarios ? 'good' : 'bad', text: 'Receipt-matches-lock stories reach the right Done verdict.' },
        { badge: `${evaluation.reversePassed}/${evaluation.reverseEdits}`, tone: evaluation.reversePassed === evaluation.reverseEdits ? 'good' : 'bad', text: 'Each edit lists exactly the agent work it made stale.' },
        { badge: `${evaluation.assumptionsPassed}/${evaluation.assumptionCases}`, tone: evaluation.assumptionsPassed === evaluation.assumptionCases ? 'good' : 'bad', text: 'Assumption checks say whether the sentence the code relied on still holds.' },
      ],
      note: `Open ${key} to see the panel, its event log and specmoor.lock.json.`,
    };
  },
};
