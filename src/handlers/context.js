import { gateForIssue } from '../services/gate.js';
import * as repo from '../db/repo.js';

const lozenge = (label, type) => ({ status: { type: 'lozenge', value: { label, type } } });

/**
 * Dynamic properties for the Specmoor issue context panel: puts the Done
 * readiness verdict next to the "Specmoor" label in the work item sidebar,
 * so it shows on every work item without opening anything.
 */
export async function contextStatus(payload) {
  const issueKey = payload?.extension?.issue?.key;
  if (!issueKey) return {};
  try {
    const loaded = await gateForIssue(issueKey);
    if (!loaded) return lozenge('Not locked', 'default');
    if (loaded.readiness.ready) return lozenge(loaded.lock.state === 'closed' ? 'Done, context current' : 'Ready for Done', 'success');
    if (loaded.lock.state === 'closed') {
      const bypassed = await repo.getEventsForIssues([issueKey], ['DONE_WHILE_BLOCKED']);
      return lozenge(bypassed.length ? 'Done while blocked' : 'Spec changed after Done', 'removed');
    }
    if (loaded.material) return lozenge('Spec changed', 'removed');
    return lozenge(loaded.gate.status === 'no-receipt' ? 'No agent receipt' : 'Agent on old spec', 'moved');
  } catch (error) {
    console.error(`Specmoor context status failed for ${issueKey}`, error.message);
    return {};
  }
}
