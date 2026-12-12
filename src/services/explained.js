import * as repo from '../db/repo.js';
import { recordEvents } from './ledger.js';

/**
 * Logs that someone asked for the open changes of a work item to be
 * explained (the Specmoor Steward, an MCP client or the one-click demo):
 * one CHANGE_EXPLAINED event per distinct set of open changes, so repeated
 * questions do not flood the log.
 */
export async function noteExplained(issueKey, openChanges, { accountId = null, actorName = 'Asked through get-context-status' } = {}) {
  const ids = (openChanges || []).map((c) => String(c.id)).sort();
  if (!ids.length) return false;
  const earlier = await repo.getEventsForIssues([issueKey], ['CHANGE_EXPLAINED']);
  const key = ids.join(',');
  const seen = earlier.some((row) => {
    try {
      return (JSON.parse(row.data || '{}').changes || []).join(',') === key;
    } catch {
      return false;
    }
  });
  if (seen) return false;
  await recordEvents(issueKey, [{ type: 'CHANGE_EXPLAINED', actorKind: 'human', actorName, accountId, at: Date.now(), data: { changes: ids } }]);
  return true;
}
