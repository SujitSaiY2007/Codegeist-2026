/**
 * The agent guardrail: a plain rule to paste into CLAUDE.md, AGENTS.md or
 * .cursorrules, so a coding agent actually uses Specmoor. MCP is pull-
 * based, so the rule tells the agent when to pull.
 */
export const GUARDRAIL = [
  'When you work on a Jira work item, first call the Specmoor MCP tool get-context-pack with the work item key and your agent name, and build on the sections it returns.',
  'Treat sections marked changed-since-lock as the current requirement, not the text you may have read elsewhere.',
  'Then call record-assumptions with the one to three sentences from the pack that your work relies on most, copied exactly, one per line.',
  'Before you commit or open a pull request, call get-context-delta with the same agent name.',
  'If it reports a material change, update the code to match or stop and tell the user. Never ignore it.',
  'Before you say the work is done, call verify-lock with the same agent name. Only say it is done when the verdict is current; otherwise follow its guidance and call it again.',
].join('\n');
