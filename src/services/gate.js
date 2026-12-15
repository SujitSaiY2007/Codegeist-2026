import * as repo from '../db/repo.js';
import { buildLockfile } from '../lib/lockfile.js';
import { evaluateReceiptGate, findStaleAgentWork } from '../lib/receiptgate.js';
import { recordEvents } from './ledger.js';
import { checkAssumptions } from './assumptions.js';

/**
 * Receipt matches lock: the Done gate, the verify-lock MCP tool, the
 * "no coding agent worked on this" record and the "Built on an old spec"
 * reverse lookup. The rules live in lib/receiptgate.js.
 */

/** Done readiness from both checks: unresolved material changes first, then the agent's receipts. */
export function doneReadiness(material, gate) {
  if (material) {
    return { ready: false, reason: 'drift', label: `Blocked (${material} unresolved material change${material > 1 ? 's' : ''})` };
  }
  if (!gate.ready) {
    const label = gate.status === 'no-receipt' ? 'Blocked (no agent receipt)' : `Blocked (${gate.agent} built on an old version)`;
    return { ready: false, reason: 'receipt', label, detail: gate.reason };
  }
  if (gate.status === 'attested') return { ready: true, reason: 'attested', label: 'Ready (no coding agent)', detail: gate.reason };
  return { ready: true, reason: 'receipt', label: gate.agent ? `Ready (${gate.agent}'s receipts match the lock)` : 'Ready', detail: gate.reason };
}

/** Loads one work item and evaluates the gate. Returns null when the item has no lock. */
export async function gateForIssue(issueKey, { agentName = null } = {}) {
  const lock = await repo.getLock(issueKey);
  if (!lock) return null;
  const [pins, drift, receipts, attestation] = await Promise.all([
    repo.getPins(issueKey),
    repo.getDriftForIssues([issueKey]),
    repo.getLatestAgentReceiptsForIssues([issueKey]),
    repo.getLatestAttestation(issueKey),
  ]);
  const { lockHash } = buildLockfile(lock, pins);
  const gate = evaluateReceiptGate({ pins, drift, receipts, lockHash, attestation, agentName });
  // Counted from the rows already loaded: one SQL request fewer on every sidebar, gate and verify-lock call.
  const material = drift.filter((d) => d.status === 'open' && d.severity === 'material').length;
  return { lock, lockHash, gate, material, readiness: doneReadiness(material, gate) };
}

/**
 * verify-lock: an agent checks that the context it built on is still the
 * context of record before it says it is done. Read-only: it never writes a
 * receipt, so calling it cannot make stale work pass. It is logged.
 */
export async function verifyLock({ issueKey, agentName, lockHash: claimed = null, accountId = null }) {
  const reader = String(agentName || '').trim().slice(0, 100) || 'Rovo agent';
  const loaded = await gateForIssue(issueKey, { agentName: reader });
  if (!loaded) {
    return { issueKey, agent: reader, verdict: 'not-locked', doneReady: false, guidance: 'This work item has no context lock yet. Call get-context-pack first.' };
  }
  const { gate, lockHash, readiness, material } = loaded;
  const verdict = gate.status === 'current' ? 'current' : gate.status === 'no-receipt' ? 'no-receipt' : 'stale';
  const claimedMatches = claimed ? String(claimed).trim().toLowerCase() === lockHash : undefined;
  const stale = gate.sections.filter((s) => s.state === 'stale' || s.state === 'missing');

  let guidance;
  if (verdict === 'no-receipt') guidance = 'You have no receipt for this work. Call get-context-pack with the same agent name, build on what it returns, then call verify-lock again.';
  else if (verdict === 'stale') guidance = `Your context is out of date for ${stale.length} section(s). Call get-context-delta with the same agent name, update your work to match, then call verify-lock again. Do not say the work is done yet.`;
  else if (material) guidance = `Your receipts match, but ${material} material change(s) still need a person to resolve them in the Specmoor panel before Done. Tell the user.`;
  else guidance = 'Your receipts match the lock. You can say the work is done.';
  if (claimedMatches === false) guidance += ' The lock hash you hold is not the current one, so the lock moved since you read it.';
  const assumptions = await checkAssumptions(issueKey).catch(() => ({ items: [] }));
  const mine = assumptions.items.filter((a) => a.agent === reader);
  const broke = mine.filter((a) => a.state === 'broke');
  if (broke.length) guidance += ` ${broke.length} of the ${mine.length} sentence(s) you said your work relies on no longer hold: change the code that depends on them, then call record-assumptions again with what it relies on now.`;

  await recordEvents(issueKey, [
    {
      type: 'LOCK_VERIFIED',
      actorKind: 'agent',
      actorName: reader,
      accountId,
      data: { lockHash, verdict, stale: stale.length, doneReady: readiness.ready, claimedLockHash: claimed ? String(claimed).slice(0, 64) : null },
    },
  ]);

  return {
    issueKey,
    agent: reader,
    verdict,
    lockHash,
    lockHashMatches: claimedMatches,
    doneReady: readiness.ready,
    doneReadiness: readiness.label,
    guidance,
    sections: stale.map((s) => ({
      section: s.label,
      state: s.state,
      yourVersion: s.readVersion || 'never read',
      currentVersion: s.currentVersion,
    })),
    assumptions: mine.map((a) => ({ section: a.section, reliedOn: a.quote, state: a.state, specNowSays: a.now || undefined, why: a.why })),
  };
}

/**
 * A person records that no coding agent worked on this item. It only
 * counts for the lock hash it is given for: any later change to the lock
 * needs a new record.
 */
export async function attestNoAgent({ issueKey, accountId }) {
  const loaded = await gateForIssue(issueKey);
  if (!loaded) throw new Error('Lock the context first.');
  if (loaded.gate.status !== 'no-receipt' && loaded.gate.status !== 'attested') {
    throw new Error('A coding agent already has receipts for this work, so its receipts must match the lock.');
  }
  await recordEvents(issueKey, [{ type: 'NO_AGENT_ATTESTED', actorKind: 'human', accountId, data: { lockHash: loaded.lockHash } }]);
  return { lockHash: loaded.lockHash };
}

async function staleFor(issueKeys) {
  if (!issueKeys.length) return [];
  const [locks, pins, drift, receipts] = await Promise.all([
    repo.getLocks(issueKeys),
    repo.getPinsForIssues(issueKeys),
    repo.getDriftForIssues(issueKeys),
    repo.getLatestAgentReceiptsForIssues(issueKeys),
  ]);
  return findStaleAgentWork({ locks, pins, drift, receipts });
}

function summarise(rows) {
  const items = new Set(rows.map((r) => r.issueKey));
  const agents = new Set(rows.map((r) => r.agent));
  return {
    rows: rows.length,
    workItems: items.size,
    agents: agents.size,
    shipped: new Set(rows.filter((r) => r.done).map((r) => r.issueKey)).size,
  };
}

/** "Built on an old spec" for a project. */
export async function staleAgentWorkForProject(projectKey) {
  const locks = await repo.getLocksForProject(projectKey);
  const rows = await staleFor(locks.map((l) => l.issue_key));
  return { projectKey, counts: summarise(rows), rows: rows.slice(0, 100) };
}

/** "Built on an old spec" for one Confluence page: the reverse lookup from a spec edit to agent work. */
export async function staleAgentWorkForPage(pageId) {
  const pins = await repo.getPinsForSource('page', String(pageId));
  const keys = [...new Set(pins.map((p) => p.issue_key))];
  const rows = (await staleFor(keys)).filter((r) => r.sourceType === 'page' && r.sourceId === String(pageId));
  return { pageId: String(pageId), counts: summarise(rows), rows: rows.slice(0, 100) };
}
