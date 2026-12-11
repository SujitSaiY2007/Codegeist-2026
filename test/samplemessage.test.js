import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeSpecChange } from '../src/lib/samplemessage.js';

test('flagged and emailed', () => {
  const m = describeSpecChange({ from: 30, to: 14, flaggedIssues: ['PAY-4', 'PAY-5'], emailed: ['PAY-4', 'PAY-5'] });
  assert.match(m, /from 30 to 14 days\. Flagged PAY-4, PAY-5\. Jira is emailing the assignee and watchers of PAY-4, PAY-5\. Click again to change it to 30 days\./);
});

test('changing back to the pinned text closes the change, no email', () => {
  const m = describeSpecChange({ from: 14, to: 30, revertedIssues: ['PAY-4', 'PAY-5'] });
  assert.match(m, /That is the text PAY-4, PAY-5 were built on, so their changes closed with nothing to review and no email\./);
  assert.match(m, /change it to 14 days/);
});

test('flagged but not emailed says why', () => {
  assert.match(describeSpecChange({ from: 30, to: 14, flaggedIssues: ['PAY-4'] }), /No email went out/);
  assert.match(describeSpecChange({ from: 30, to: 14, flaggedIssues: ['PAY-4'], emailOn: false }), /Email is turned off/);
});

test('outgoing mail off is named in the notice', () => {
  const m = describeSpecChange({ from: 30, to: 14, flaggedIssues: ['PAY-4'], emailRefused: [{ issueKey: 'PAY-4', reason: 'outgoing-mail-off' }] });
  assert.match(m, /outgoing email is turned off on this site/);
});
