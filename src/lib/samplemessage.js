/** The Ship check notice after "Change the sample spec". Pure, so it is unit-tested. */
export function describeSpecChange({ from, to, flaggedIssues = [], revertedIssues = [], emailed = [], emailRefused = [], emailOn = true }) {
  const list = (keys) => keys.join(', ');
  const parts = [`Refund window changed from ${from} to ${to} days.`];
  if (flaggedIssues.length) {
    parts.push(`Flagged ${list(flaggedIssues)}.`);
    if (emailed.length) parts.push(`Jira is emailing the assignee and watchers of ${list(emailed)}.`);
    else if (emailRefused.some((r) => r.reason === 'outgoing-mail-off')) parts.push('No email went out: outgoing email is turned off on this site.');
    else if (emailOn) parts.push('No email went out: Jira refused it or nobody is assigned or watching (see the app logs).');
    else parts.push('Email is turned off (SPECMOOR_EMAIL).');
  } else if (revertedIssues.length) {
    parts.push(`That is the text ${list(revertedIssues)} ${revertedIssues.length === 1 ? 'was' : 'were'} built on, so ${revertedIssues.length === 1 ? 'its change closed' : 'their changes closed'} with nothing to review and no email.`);
  } else {
    parts.push('Nothing new to flag: the affected items already show this change as open.');
  }
  parts.push(`Click again to change it to ${from} days.`);
  return parts.join(' ');
}
