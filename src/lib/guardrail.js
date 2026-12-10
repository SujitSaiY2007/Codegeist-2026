/**
 * The agent guardrail: a plain rule to paste into CLAUDE.md, AGENTS.md or
 * .cursorrules, so a coding agent actually uses ContextLock. MCP is pull-
 * based, so the rule tells the agent when to pull.
 */
export const GUARDRAIL = [
  'When you work on a Jira work item, first call the ContextLock MCP tool get-context-pack with the work item key and your agent name, and build on the sections it returns.',
  'Treat sections marked changed-since-lock as the current requirement, not the text you may have read elsewhere.',
  'Before you commit or open a pull request, call get-context-delta with the same agent name.',
  'If it reports a material change, update the code to match or stop and tell the user. Never ignore it.',
].join('\n');
