import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildNotification, changesToNotify, emailEnabled } from '../src/lib/notify.js';

const SECRET = 'Refunds above 500 EUR need two approvers';
const change = (over = {}) => ({
  id: 1,
  sourceType: 'confluence',
  sourceId: '42',
  sourceTitle: 'Payments spec (confidential)',
  sectionTitle: 'Refund limits',
  changeType: 'MODIFIED',
  severity: 'material',
  afterText: SECRET,
  beforeText: 'Refunds above 300 EUR need two approvers',
  superseded: false,
  ...over,
});

test('no email when every change was already open', () => {
  assert.equal(buildNotification({ issueKey: 'PAY-1', changes: [change({ superseded: true })] }), null);
  assert.equal(buildNotification({ issueKey: 'PAY-1', changes: [] }), null);
  assert.deepEqual(changesToNotify([change(), change({ id: 2, superseded: true })]).map((c) => c.id), [1]);
});

test('one email per work item, sent to assignee and watchers only', () => {
  const body = buildNotification({ issueKey: 'PAY-1', summary: 'Refund flow', changes: [change(), change({ id: 2 })], baseUrl: 'https://x.atlassian.net/' });
  assert.deepEqual(body.to, { assignee: true, watchers: true, reporter: false, voters: false });
  assert.match(body.subject, /^\[Specmoor\] The spec behind PAY-1 changed: 2 sections to review$/);
  assert.match(body.textBody, /2 material changes/);
  assert.match(body.textBody, /https:\/\/x\.atlassian\.net\/browse\/PAY-1/);
  assert.match(body.textBody, /Done stays blocked/);
});

test('cosmetic changes never email', () => {
  assert.equal(buildNotification({ issueKey: 'PAY-1', changes: [change({ severity: 'cosmetic' })] }), null);
  const body = buildNotification({ issueKey: 'PAY-1', changes: [change(), change({ id: 2, severity: 'cosmetic' })] });
  assert.match(body.subject, /1 section to review$/);
});

test('email never quotes the spec, its title or section names', () => {
  const body = buildNotification({ issueKey: 'PAY-1', changes: [change()] });
  const all = `${body.subject}\n${body.textBody}\n${body.htmlBody}`;
  for (const leak of [SECRET, '300 EUR', 'Payments spec', 'Refund limits']) assert.ok(!all.includes(leak), leak);
});

test('done work gets a shipped-on-old-spec subject', () => {
  const body = buildNotification({ issueKey: 'PAY-2', changes: [change({ changeType: 'REMOVED' })], afterDone: true });
  assert.match(body.subject, /PAY-2 shipped on a spec that has since changed: 1 section to review/);
  assert.match(body.textBody, /1 removed/);
});

test('summary is escaped in HTML', () => {
  const body = buildNotification({ issueKey: 'PAY-3', summary: '<script>x</script>', changes: [change()] });
  assert.ok(!body.htmlBody.includes('<script>'));
});

test('SPECMOOR_EMAIL switch', () => {
  assert.equal(emailEnabled(undefined), true);
  assert.equal(emailEnabled('on'), true);
  for (const off of ['off', 'OFF', 'false', '0', 'no']) assert.equal(emailEnabled(off), false);
});

import { emailAlertStatus, refusalReason } from '../src/lib/notify.js';

test('outgoing mail off is recognised from the Jira 403', () => {
  assert.equal(refusalReason(403, '{"errorMessages":["Outgoing emails disabled."],"errors":{}}'), 'outgoing-mail-off');
  assert.equal(refusalReason(403, '{"errorMessages":["Nope"]}'), 'forbidden');
  assert.equal(refusalReason(500, ''), 'http-500');
});

test('Email alerts line on Ship check', () => {
  assert.equal(emailAlertStatus({ enabled: false }).label, 'Off');
  assert.equal(emailAlertStatus({}).state, 'on');
  assert.equal(emailAlertStatus({ last: { type: 'CHANGE_NOTIFIED' } }).state, 'on');
  const off = emailAlertStatus({ last: { type: 'CHANGE_NOTIFY_REFUSED', reason: 'outgoing-mail-off' } });
  assert.equal(off.label, 'Off on this site');
  assert.match(off.text, /Outgoing mail/);
});
