import { getContextDelta, getContextPack, getContextStatus, findImpactedWork } from '../services/receipts.js';
import { resolveDrift } from '../services/detect.js';
import { verifyLog } from '../services/ledger.js';
import { verifyLock } from '../services/gate.js';
import { checkAssumptions, recordAssumptions, visibleTo } from '../services/assumptions.js';
import { addComment, getSiteBaseUrl, issueAccess } from '../services/atlassian.js';
import { recordEvents } from '../services/ledger.js';
import * as repo from '../db/repo.js';

/**
 * Rovo actions. The same actions are the tools of the Specmoor MCP server,
 * so the Specmoor Steward agent in Rovo and coding agents such as Claude Code
 * or Cursor work from one implementation. Inputs come from a language model,
 * so every work item key is checked against the caller's own access, and the
 * caller's identity always comes from the Forge context, never from inputs.
 */

const ISSUE_KEY = /^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/;

function accountIdOf(context) {
  return context?.principal?.accountId || context?.accountId || null;
}

function issueKeyFrom(payload) {
  const raw = String(payload?.issueKey || payload?.context?.jira?.issueKey || '').trim().toUpperCase();
  return ISSUE_KEY.test(raw) ? raw : null;
}

async function withIssue(payload, run, name = 'action') {
  const issueKey = issueKeyFrom(payload);
  console.log(`specmoor ${name}: issue=${issueKey || 'none'} agent=${String(payload?.agentName || '').slice(0, 40) || 'none'}`);
  if (!issueKey) return { error: 'Give a Jira work item key such as PAY-142, or open a work item first.' };
  if ((await issueAccess(issueKey)) === 'denied') return { error: `You do not have access to ${issueKey}.` };
  try {
    return await run(issueKey);
  } catch (error) {
    return { error: `Specmoor could not finish this for ${issueKey}: ${error.message}` };
  }
}

export async function getContextPackAction(payload, context) {
  return withIssue(payload, (issueKey) =>
    getContextPack({ issueKey, readerName: payload?.agentName, readerKind: 'agent', accountId: accountIdOf(context) }),
  'get-context-pack');
}

export async function getContextDeltaAction(payload, context) {
  return withIssue(payload, (issueKey) =>
    getContextDelta({ issueKey, readerName: payload?.agentName, readerKind: 'agent', accountId: accountIdOf(context) }),
  'get-context-delta');
}

export async function verifyLockAction(payload, context) {
  return withIssue(payload, (issueKey) =>
    verifyLock({ issueKey, agentName: payload?.agentName, lockHash: payload?.lockHash || null, accountId: accountIdOf(context) }),
  'verify-lock');
}

export async function recordAssumptionsAction(payload, context) {
  return withIssue(payload, (issueKey) =>
    recordAssumptions({ issueKey, readerName: payload?.agentName, text: payload?.assumptions, accountId: accountIdOf(context) }),
  'record-assumptions');
}

/**
 * Logs that someone asked the Steward (or an MCP client) to explain the open
 * changes: one CHANGE_EXPLAINED event per distinct set of open changes, so
 * repeated questions do not flood the log.
 */
async function noteExplained(issueKey, openChanges, accountId) {
  const ids = openChanges.map((c) => String(c.id)).sort();
  if (!ids.length) return;
  const earlier = await repo.getEventsForIssues([issueKey], ['CHANGE_EXPLAINED']);
  const key = ids.join(',');
  const seen = earlier.some((row) => {
    try {
      return (JSON.parse(row.data || '{}').changes || []).join(',') === key;
    } catch {
      return false;
    }
  });
  if (seen) return;
  await recordEvents(issueKey, [
    { type: 'CHANGE_EXPLAINED', actorKind: 'human', actorName: 'Asked through get-context-status', accountId, at: Date.now(), data: { changes: ids } },
  ]);
}

export async function getContextStatusAction(payload, context) {
  return withIssue(payload, async (issueKey) => {
    const status = await getContextStatus(issueKey, { checkAccess: true, withText: true });
    if (status.locked) await noteExplained(issueKey, status.openChanges || [], accountIdOf(context)).catch(() => null);
    const assumptions = status.locked ? visibleTo(await checkAssumptions(issueKey).catch(() => ({ items: [] })), status.sources) : { items: [] };
    if (!status.locked) return { issueKey, locked: false, guidance: 'This work item has no context lock yet. It is created when the item moves to In Progress, or from the Specmoor panel.' };
    return {
      issueKey,
      state: status.state === 'closed' ? 'done' : 'in progress',
      lockedAt: new Date(status.lockedAt).toISOString(),
      counts: status.counts,
      lockHash: status.lockHash,
      doneReadiness: status.doneReadiness.label,
      receiptCheck: {
        status: status.receiptGate.status,
        agent: status.receiptGate.agent,
        reason: status.receiptGate.reason,
        staleSections: status.receiptGate.sections
          .filter((s) => s.state === 'stale' || s.state === 'missing')
          .map((s) => ({ section: s.label, state: s.state, agentRead: s.readVersion || 'never read', current: s.currentVersion })),
      },
      assumptions: assumptions.items.map((a) => ({ agent: a.agent, section: a.section, reliedOn: a.quote, state: a.state, specNowSays: a.now || undefined })),
      sources: status.sources.map((s) => ({ title: s.title, relation: s.relation, pinnedVersion: s.pinnedVersion, sections: s.sections.length })),
      openChanges: status.openChanges.map((c) => ({
        id: c.id,
        source: c.source,
        section: c.section,
        changeType: c.changeType,
        severity: c.severity,
        why: c.severityReason,
        from: c.from,
        to: c.to,
        change: c.summary,
        markers: c.markers,
        addedText: c.addedText || undefined,
        readersWhoSawOldVersion: c.staleReaders,
        afterDone: c.afterDone,
      })),
    };
  });
}

export async function findImpactedWorkAction(payload) {
  const pageId = String(payload?.pageId || payload?.context?.confluence?.contentId || '').trim();
  if (!/^\d{1,20}$/.test(pageId)) return { error: 'Give a Confluence page id, or ask from the page itself.' };
  try {
    const impact = await findImpactedWork({ sourceType: 'page', sourceId: pageId });
    const visible = [];
    for (const item of impact.items) {
      if ((await issueAccess(item.issueKey)) !== 'denied') visible.push(item);
    }
    return { ...impact, items: visible };
  } catch (error) {
    return { error: `Specmoor could not read impact for page ${pageId}: ${error.message}` };
  }
}

export async function resolveChangeAction(payload, context) {
  return withIssue(payload, async (issueKey) => {
    const outcome = String(payload?.outcome || '').toLowerCase().trim();
    const ids = String(payload?.changeIds || '')
      .split(/[\s,]+/)
      .filter((id) => /^\d+$/.test(id));
    try {
      const result = await resolveDrift({ issueKey, driftIds: ids, outcome, note: payload?.note, ref: payload?.ref || null, accountId: accountIdOf(context) });
      return { issueKey, ...result };
    } catch (error) {
      return { error: error.message };
    }
  });
}

export async function verifyLogAction(payload) {
  return withIssue(payload, (issueKey) => verifyLog(issueKey));
}

export async function postContextCommentAction(payload) {
  return withIssue(payload, async (issueKey) => {
    const message = String(payload?.message || '').trim().slice(0, 4000);
    if (!message) return { error: 'Give the text of the comment.' };
    const status = await getContextStatus(issueKey, { checkAccess: true, withText: false });
    const base = (await getSiteBaseUrl()).replace(/\/$/, '');
    const changes = (status.openChanges || []).slice(0, 8);
    const body = {
      type: 'doc',
      version: 1,
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Specmoor: the context this work was built on changed', marks: [{ type: 'strong' }] }] },
        { type: 'paragraph', content: [{ type: 'text', text: message }] },
        ...(changes.length
          ? [
              {
                type: 'bulletList',
                content: changes.map((c) => ({
                  type: 'listItem',
                  content: [
                    {
                      type: 'paragraph',
                      content: [
                        c.sourceLink && base
                          ? { type: 'text', text: `${c.source} › ${c.section}`, marks: [{ type: 'link', attrs: { href: `${base}${c.sourceLink}` } }] }
                          : { type: 'text', text: `${c.source} › ${c.section}` },
                        { type: 'text', text: ` (${c.from || '?'} → ${c.to || '?'}, ${c.severity})` },
                      ],
                    },
                  ],
                })),
              },
            ]
          : []),
      ],
    };
    const comment = await addComment(issueKey, body, { asUser: true });
    return { issueKey, commentId: comment?.id, posted: true };
  });
}
