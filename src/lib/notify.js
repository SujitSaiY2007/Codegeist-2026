/**
 * Spec change emails. Pure, so the anti-spam and privacy rules are unit-tested.
 *
 * Jira sends the email itself (POST /rest/api/3/issue/{key}/notify), so it
 * goes out from the site's own Jira address, follows each person's Jira
 * email settings, and nothing leaves Atlassian.
 *
 * Rules:
 * - One email per work item per detection run, and only for changes that
 *   are newly opened. Further edits to a change that is already open do not
 *   email again: the item already shows it as needing review.
 * - Recipients are the assignee and the watchers, the people Jira already
 *   tells about the work item.
 * - The email never quotes the spec. Watchers may not be able to open the
 *   Confluence page, so it gives counts and a link to the work item, where
 *   Specmoor checks each person's own access before showing a section.
 */

export const MAX_SUBJECT = 255;

/** Picks the changes that should trigger an email for one work item. */
export function changesToNotify(changes) {
  return (changes || []).filter((change) => change && !change.superseded);
}

/** Reads the SPECMOOR_EMAIL environment variable; anything but off/false/0/no means on. */
export function emailEnabled(value) {
  if (value === undefined || value === null || value === '') return true;
  return !['off', 'false', '0', 'no', 'none'].includes(String(value).trim().toLowerCase());
}

function plural(count, word) {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

/** Builds the /notify request body for one work item. */
export function buildNotification({ issueKey, summary = '', changes, afterDone = false, baseUrl = '' }) {
  const fresh = changesToNotify(changes);
  if (!fresh.length) return null;

  const material = fresh.filter((change) => change.severity !== 'minor').length;
  const minor = fresh.length - material;
  const removed = fresh.filter((change) => change.changeType === 'REMOVED').length;
  const sources = new Set(fresh.map((change) => `${change.sourceType}:${change.sourceId}`)).size;
  const link = `${String(baseUrl || '').replace(/\/$/, '')}/browse/${issueKey}`;

  const subjectCore = afterDone
    ? `${issueKey} shipped on a spec that has since changed`
    : `The spec behind ${issueKey} changed`;
  const subject = `[Specmoor] ${subjectCore}: ${plural(fresh.length, 'section')} to review`.slice(0, MAX_SUBJECT);

  const counts = [
    material ? `${plural(material, 'material change')}` : null,
    minor ? `${plural(minor, 'minor change')}` : null,
    removed ? `${removed} removed` : null,
  ]
    .filter(Boolean)
    .join(', ');

  const lines = [
    `${plural(fresh.length, 'section')} of ${sources === 1 ? 'a spec' : `${sources} specs`} that ${issueKey}${summary ? ` (${summary})` : ''} was built on changed after the work was locked: ${counts}.`,
    afterDone
      ? 'The work item is already done, so check whether the shipped work still matches.'
      : 'Done stays blocked until someone reviews each change, and the latest coding agent reads the new version or a person records why no change is needed.',
    `Open ${issueKey} and use the Specmoor panel to see what changed and resolve it: ${link}`,
    'You get this because you are the assignee or a watcher of this work item.',
  ];

  const escape = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const htmlBody = [
    `<p>${escape(lines[0])}</p>`,
    `<p>${escape(lines[1])}</p>`,
    `<p><a href="${escape(link)}">Open ${escape(issueKey)} in Jira</a> and use the Specmoor panel to see what changed and resolve it.</p>`,
    `<p><small>${escape(lines[3])}</small></p>`,
  ].join('');

  return {
    subject,
    textBody: lines.join('\n\n'),
    htmlBody,
    to: { assignee: true, watchers: true, reporter: false, voters: false },
  };
}
