import * as repo from '../db/repo.js';

/**
 * Workflow validator for the transition to Done: blocks it while a material
 * change to the work item's pinned context is unresolved. Every wording
 * change is material; only formatting, case and punctuation never block. Items without a lock are not affected.
 */
export async function validateDone(args) {
  const issueKey = args?.issue?.key;
  if (!issueKey) return { result: true };
  try {
    const lock = await repo.getLock(issueKey);
    if (!lock) return { result: true };
    const { material } = await repo.countOpenDrift(issueKey);
    if (material === 0) return { result: true };
    const open = (await repo.getDrift(issueKey, 'open')).filter((d) => d.severity === 'material');
    const names = [...new Set(open.map((d) => `${d.source_title} › ${d.section_title}`))].slice(0, 3).join('; ');
    return {
      result: false,
      errorMessage: `ContextLock: ${material} change(s) to the context this work was built on are not resolved yet (${names}). Resolve them in the ContextLock panel on ${issueKey}, then move it to Done.`,
    };
  } catch (error) {
    // Never trap work behind an outage of the app itself.
    console.error(`ContextLock validator failed for ${issueKey}`, error.message);
    return { result: true };
  }
}
