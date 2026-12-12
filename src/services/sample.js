import api, { route } from '@forge/api';
import { captureLock } from './lock.js';
import { detectSource } from './detect.js';
import { getSiteBaseUrl } from './atlassian.js';
import { describeSpecChange } from '../lib/samplemessage.js';
import { emailEnabled } from '../lib/notify.js';
import { EVAL_SPEC } from '../lib/evalset.js';

/**
 * One-click sample: the evaluation-set checkout spec as a real page, and three
 * work items that depend on different parts of it, so anyone can see Specmoor work on an empty site
 * in two minutes. Everything is created as the person who clicks, so it
 * respects their permissions and shows their name in the history.
 */

export const SAMPLE_TITLE = 'Checkout spec (Specmoor sample)';


async function json(response, what) {
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    const error = new Error(`${what} failed with HTTP ${response.status}: ${body.slice(0, 300)}`);
    error.status = response.status;
    throw error;
  }
  return response.status === 204 ? null : response.json();
}

function adfDescription(intro, links, criteria) {
  return {
    type: 'doc',
    version: 1,
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: intro }] },
      ...links.map((url) => ({ type: 'paragraph', content: [{ type: 'text', text: 'Spec: ' }, { type: 'inlineCard', attrs: { url } }] })),
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Acceptance criteria' }] },
      {
        type: 'bulletList',
        content: criteria.map((line) => ({ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: line }] }] })),
      },
    ],
  };
}

async function pickSpace(spaceKey) {
  if (spaceKey) {
    const data = await json(await api.asUser().requestConfluence(route`/wiki/api/v2/spaces?keys=${spaceKey}&limit=1`), 'Finding a Confluence space');
    const space = (data?.results || [])[0];
    if (!space) throw new Error(`No Confluence space with key ${spaceKey} that you can see.`);
    return space;
  }
  // Prefer a team (global) space; fresh sites may only have the user's personal space.
  const global = await json(await api.asUser().requestConfluence(route`/wiki/api/v2/spaces?type=global&status=current&limit=25`), 'Finding a Confluence space');
  let space = (global?.results || [])[0];
  if (!space) {
    const any = await json(await api.asUser().requestConfluence(route`/wiki/api/v2/spaces?status=current&limit=25`), 'Finding a Confluence space');
    space = (any?.results || [])[0];
  }
  if (!space) throw new Error('No Confluence space found. In Confluence, select Spaces > Create space (any name), then select Create sample again.');
  return space;
}

async function pickIssueType(projectKey) {
  const response = await api.asUser().requestJira(route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes`);
  const data = await json(response, `Reading work types of ${projectKey}`);
  const types = (data?.issueTypes || data?.values || []).filter((t) => !t.subtask);
  return types.find((t) => /^(story|task)$/i.test(t.name)) || types[0];
}

async function firstOpenVersion(projectKey) {
  const response = await api.asUser().requestJira(route`/rest/api/3/project/${projectKey}/versions`);
  if (!response.ok) return null;
  const versions = await response.json();
  return (versions || []).find((v) => !v.released && !v.archived) || null;
}

async function startIssue(issueKey) {
  const response = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}/transitions`);
  const data = await json(response, `Reading transitions of ${issueKey}`);
  const toProgress = (data?.transitions || []).find((t) => t.to?.statusCategory?.key === 'indeterminate');
  if (!toProgress) return false;
  const moved = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}/transitions`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ transition: { id: toProgress.id } }),
  });
  return moved.ok;
}

export async function createSample({ projectKey, spaceKey = null, accountId = null }) {
  const space = await pickSpace(spaceKey);
  const pageResponse = await api.asUser().requestConfluence(route`/wiki/api/v2/pages`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      spaceId: space.id,
      status: 'current',
      title: `${SAMPLE_TITLE} ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`,
      body: { representation: 'storage', value: EVAL_SPEC },
    }),
  });
  const page = await json(pageResponse, 'Creating the sample spec page');
  const base = (await getSiteBaseUrl()).replace(/\/$/, '');
  const pageUrl = `${base}/wiki${page._links?.webui || `/spaces/${space.key}/pages/${page.id}`}`;

  const issueType = await pickIssueType(projectKey);
  const version = await firstOpenVersion(projectKey);
  const items = [
    {
      summary: 'Build the refund request API',
      intro: 'Customers request refunds from their order history. Follows the checkout spec.',
      links: [pageUrl],
      criteria: ['Refund requests outside the refund window are rejected', 'Refunds go back to the original payment method'],
      start: true,
    },
    {
      summary: 'Show the refund window on the order page',
      intro: 'Show how many days are left to request a refund.',
      links: [`${pageUrl}#REF-01-Refund-window`],
      criteria: ['The order page shows the days left in the refund window'],
      start: true,
    },
    {
      summary: 'Email a receipt after payment',
      intro: 'Send the receipt described in the spec.',
      links: [`${pageUrl}#RCP-01-Receipts`],
      criteria: ['Receipt arrives within one minute of payment'],
      start: false,
    },
  ];

  const created = [];
  for (const item of items) {
    const fields = {
      project: { key: projectKey },
      issuetype: { id: issueType.id },
      summary: item.summary,
      description: adfDescription(item.intro, item.links, item.criteria),
    };
    if (version) fields.fixVersions = [{ id: version.id }];
    const response = await api.asUser().requestJira(route`/rest/api/3/issue`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields }),
    });
    const issue = await json(response, `Creating "${item.summary}"`);
    if (item.start) {
      await startIssue(issue.key).catch(() => false);
      // Lock now rather than wait for the event, so the panel is ready at once.
      await captureLock(issue.key, { accountId, reason: 'started', userFallback: true });
    }
    created.push(issue.key);
  }

  return { pageId: String(page.id), pageTitle: page.title, pageUrl, issues: created, release: version?.name || null };
}

/** Edits the sample spec the way a product manager would: the refund window shrinks. */
export async function simulateSpecChange({ pageId }) {
  const response = await api.asUser().requestConfluence(route`/wiki/api/v2/pages/${pageId}?body-format=storage`);
  const page = await json(response, 'Reading the sample spec');
  const before = page.body?.storage?.value || '';
  // Toggles 30 <-> 14 days, so the demo can be repeated. Going back to the
  // pinned text closes the open change instead of flagging a new one.
  const shrink = before.includes('within 30 days');
  const after = shrink ? before.replace('within 30 days', 'within 14 days') : before.replace('within 14 days', 'within 30 days');
  const update = await api.asUser().requestConfluence(route`/wiki/api/v2/pages/${pageId}`, {
    method: 'PUT',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: String(pageId),
      status: 'current',
      title: page.title,
      body: { representation: 'storage', value: after },
      version: { number: page.version.number + 1, message: 'Refund window changed (Specmoor sample)' },
    }),
  });
  await json(update, 'Updating the sample spec');
  const result = await detectSource('page', String(pageId), { userFallback: true });
  return {
    pageId: String(pageId),
    pageTitle: page.title,
    from: shrink ? 30 : 14,
    to: shrink ? 14 : 30,
    changes: result.changes.length,
    flaggedIssues: result.flaggedIssues || [],
    revertedIssues: result.revertedIssues || [],
    emailed: result.emailed || [],
    message: describeSpecChange({
      from: shrink ? 30 : 14,
      to: shrink ? 14 : 30,
      flaggedIssues: result.flaggedIssues || [],
      revertedIssues: result.revertedIssues || [],
      emailed: result.emailed || [],
      emailRefused: result.emailRefused || [],
      emailOn: emailEnabled(process.env.SPECMOOR_EMAIL),
    }),
  };
}
