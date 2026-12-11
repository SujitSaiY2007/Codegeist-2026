import api, { route } from '@forge/api';
import { buildNotification, changesToNotify, emailEnabled, refusalReason } from '../lib/notify.js';
import { getSiteBaseUrl } from './atlassian.js';
import { recordEvents } from './ledger.js';

/**
 * Asks Jira to email the assignee and watchers when a spec a work item was
 * built on changes. Jira sends the email, so no email service, no egress,
 * and Runs on Atlassian eligibility is kept. Best effort: a refused or
 * failed email never stops detection. Turn it off for an environment with
 *   forge variables set SPECMOOR_EMAIL off
 */
export async function notifySpecChange(lock, changes) {
  if (!emailEnabled(process.env.SPECMOOR_EMAIL)) return { sent: false, reason: 'disabled' };
  const fresh = changesToNotify(changes);
  if (!fresh.length) return { sent: false, reason: 'nothing new' };

  try {
    const body = buildNotification({
      issueKey: lock.issue_key,
      summary: lock.summary || '',
      changes: fresh,
      afterDone: lock.state === 'closed',
      baseUrl: await getSiteBaseUrl(),
    });
    const response = await api.asApp().requestJira(route`/rest/api/3/issue/${lock.issue_key}/notify`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      const reason = refusalReason(response.status, text);
      console.warn(`Specmoor: Jira refused the email for ${lock.issue_key} (HTTP ${response.status}): ${text.slice(0, 200)}`);
      await recordEvents(lock.issue_key, [
        {
          type: 'CHANGE_NOTIFY_REFUSED',
          actorKind: 'system',
          data: { channel: 'jira-email', reason, status: response.status, changeIds: fresh.map((change) => String(change.id)) },
        },
      ]);
      return { sent: false, reason };
    }
    await recordEvents(lock.issue_key, [
      {
        type: 'CHANGE_NOTIFIED',
        actorKind: 'system',
        data: { channel: 'jira-email', to: ['assignee', 'watchers'], changeIds: fresh.map((change) => String(change.id)) },
      },
    ]);
    return { sent: true };
  } catch (error) {
    console.warn(`Specmoor: could not email about ${lock.issue_key}`, error.message);
    return { sent: false, reason: error.message };
  }
}
