import * as repo from '../db/repo.js';
import { gateForIssue } from '../services/gate.js';

/**
 * Workflow validator for the transition to Done. It blocks while either
 *  1. a material change to the work item's pinned context is unresolved
 *     (every wording change is material; formatting, case and punctuation
 *     never block), or
 *  2. the coding agent's latest Context Receipts do not match the current
 *     lock: no receipt, a section read at an old version, or a section never
 *     read. A person can resolve a difference as needing no code change, or
 *     record that no coding agent worked on the item.
 * Items without a lock are not affected.
 */
export async function validateDone(args) {
  const issueKey = args?.issue?.key;
  if (!issueKey) return { result: true };
  try {
    const loaded = await gateForIssue(issueKey);
    if (!loaded) return { result: true };
    if (loaded.material > 0) {
      const open = (await repo.getDrift(issueKey, 'open')).filter((d) => d.severity === 'material');
      const names = [...new Set(open.map((d) => `${d.source_title} › ${d.section_title}`))].slice(0, 3).join('; ');
      return {
        result: false,
        errorMessage: `Specmoor: ${loaded.material} change(s) to the context this work was built on are not resolved yet (${names}). Resolve them in the Specmoor panel on ${issueKey}, then move it to Done.`,
      };
    }
    if (!loaded.gate.ready) {
      return { result: false, errorMessage: `Specmoor: receipt does not match the lock. ${loaded.gate.reason}`.slice(0, 1000) };
    }
    return { result: true };
  } catch (error) {
    // Never trap work behind an outage of the app itself.
    console.error(`Specmoor validator failed for ${issueKey}`, error.message);
    return { result: true };
  }
}
