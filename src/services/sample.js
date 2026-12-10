import api, { route } from '@forge/api';
import { captureLock } from './lock.js';
import { detectSource } from './detect.js';
import { getSiteBaseUrl } from './atlassian.js';

/**
 * One-click sample: a checkout spec page and three work items that depend on
 * different parts of it, so anyone can see ContextLock work on an empty site
 * in two minutes. Everything is created as the person who clicks, so it
 * respects their permissions and shows their name in the history.
 */

export const SAMPLE_TITLE = 'Checkout spec (ContextLock sample)';

const SPEC = `
<p>This page is the source of truth for checkout. Work items link to it, and ContextLock pins the exact version of each section they were built on.</p>
<h2>Payment methods</h2>
<p>Customers can pay by card, PayPal or bank transfer. Cards are charged when the order is confirmed.</p>
<h2>Refunds</h2>
<p>Customers can request a refund within 30 days of delivery. Refunds go back to the original payment method within 5 business days.</p>
<ul><li>Opened or used items can be refunded at 80% of the price.</li><li>Shipping costs are not refunded.</li></ul>
<h2>Receipts</h2>
<p>Send an email receipt within one minute of payment, with the order number, items, taxes and total.</p>
<h2>Fraud checks</h2>
<p>Orders above 1,000 EUR are held for a manual review before they are charged.</p>
`;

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
  const response = spaceKey
    ? await api.asUser().requestConfluence(route`/wiki/api/v2/spaces?keys=${spaceKey}&limit=1`)
    : await api.asUser().requestConfluence(route`/wiki/api/v2/spaces?type=global&status=current&limit=25`);
  const data = await json(response, 'Finding a Confluence space');
  const space = (data?.results || [])[0];
  if (!space) throw new Error('No Confluence space found. Create a space first, then try again.');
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
      body: { representation: 'storage', value: SPEC.trim() },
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
      links: [`${pageUrl}#Refunds`],
      criteria: ['The order page shows the days left in the refund window'],
      start: true,
    },
    {
      summary: 'Email a receipt after payment',
      intro: 'Send the receipt described in the spec.',
      links: [`${pageUrl}#Receipts`],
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
  const after = before.includes('within 30 days of delivery')
    ? before.replace('within 30 days of delivery', 'within 14 days of delivery')
    : before.replace('within 14 days of delivery', 'within 30 days of delivery');
  const update = await api.asUser().requestConfluence(route`/wiki/api/v2/pages/${pageId}`, {
    method: 'PUT',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: String(pageId),
      status: 'current',
      title: page.title,
      body: { representation: 'storage', value: after },
      version: { number: page.version.number + 1, message: 'Refund window changed (ContextLock sample)' },
    }),
  });
  await json(update, 'Updating the sample spec');
  const result = await detectSource('page', String(pageId), { userFallback: true });
  return { pageId: String(pageId), changes: result.changes.length };
}
