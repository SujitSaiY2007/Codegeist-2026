/**
 * The "Next step" card in the issue panel: what to ask the Specmoor Steward
 * in Rovo, and what the built-in sample agent can do, for each state of the
 * Done gate. Pure, so it is unit-tested.
 *
 * The Steward only plays a coding agent under the name Rovo. When the agent
 * on record is another one (Claude Code, Cursor), the Steward explains what
 * that agent must do instead of acting as it.
 */

export const SAMPLE_AGENT = 'Sample agent';

const rovoPlays = (agent) => !agent || agent === 'Rovo' || agent === SAMPLE_AGENT;

export function nextStepFor(data) {
  const key = data.issueKey;
  const gate = data.receiptGate || {};
  const readiness = data.doneReadiness || {};
  if (gate.status === 'no-context') return null;

  if (readiness.reason === 'drift') {
    return {
      id: 'explain',
      title: 'Next: find out what changed, then resolve it',
      text: 'Ask the Steward to explain the change and what to redo, then select Resolve on the change below.',
      steward: [{ label: 'Ask the Steward what changed', prompt: `What changed in the context of ${key}, who built on the old version, and what should we redo?`, primary: true }],
      sample: gate.status === 'stale' && gate.agent === SAMPLE_AGENT ? [{ label: 'Sample agent: get the delta', step: 'delta' }] : [],
    };
  }

  if (gate.status === 'no-receipt') {
    return {
      id: 'read',
      title: 'Next: a coding agent reads this context',
      text: 'Done waits until the coding agent that builds this has a receipt for every pinned section. The Steward can play that agent in Rovo.',
      steward: [{ label: 'Ask the Steward to read it as the coding agent', prompt: `Get the context pack for ${key} as agent Rovo`, primary: true }],
      sample: [{ label: 'Run the sample agent', step: 'pack' }],
    };
  }

  if (gate.status === 'stale') {
    const agent = gate.agent || 'The agent';
    if (!rovoPlays(gate.agent)) {
      return {
        id: 'catch-up-external',
        title: `Next: ${agent} catches up`,
        text: `${agent} must call get-context-delta and then verify-lock over MCP before it says the work is done. The agent guardrail below tells it to.`,
        steward: [{ label: `Ask the Steward what ${agent} must redo`, prompt: `Which sections of ${key} did ${agent} build on an old version of, and what must it redo?`, primary: true }],
        sample: [],
      };
    }
    return {
      id: 'catch-up',
      title: `Next: ${agent} catches up`,
      text: 'The agent pulls only what changed since its own last read, then checks its receipts against the lock before it says it is done.',
      steward: [
        { label: 'Ask the Steward for the delta', prompt: `Get the context delta for ${key} as agent Rovo`, primary: true },
        { label: 'Then verify the lock', prompt: `Verify the lock for ${key} as agent Rovo` },
      ],
      sample:
        gate.agent === SAMPLE_AGENT
          ? [
              { label: 'Sample agent: get the delta', step: 'delta' },
              { label: 'Sample agent: verify-lock', step: 'verify' },
            ]
          : [],
    };
  }

  return {
    id: 'ready',
    title: data.state === 'closed' ? 'Done, and the record holds' : 'Ready for Done',
    text: 'Ask the Steward whether the record can be trusted: it recomputes the hash chain of this work item’s event log.',
    steward: [
      { label: 'Ask the Steward to verify the log', prompt: `Verify the Specmoor event log for ${key}. Can the record be trusted?`, primary: true },
      ...(rovoPlays(gate.agent) && gate.status === 'current' ? [{ label: 'Verify the lock as agent Rovo', prompt: `Verify the lock for ${key} as agent Rovo` }] : []),
    ],
    sample: gate.agent === SAMPLE_AGENT ? [{ label: 'Sample agent: verify-lock', step: 'verify' }] : [],
  };
}
