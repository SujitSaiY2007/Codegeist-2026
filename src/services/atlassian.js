import api, { route } from '@forge/api';

/**
 * Thin wrappers over the Jira and Confluence REST APIs. Triggers run as the
 * app; anything that shows content to a person checks that person's own
 * access first (see canUserViewPage), so Specmoor never reveals a page
 * section to someone who cannot open the page.
 */

const ISSUE_FIELDS = 'summary,description,status,parent,issuelinks,fixVersions,project,assignee,issuetype,updated';

function actor(asUser) {
  return asUser ? api.asUser() : api.asApp();
}

async function json(response, what) {
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    const error = new Error(`${what} failed with HTTP ${response.status}: ${body.slice(0, 300)}`);
    error.status = response.status;
    throw error;
  }
  if (response.status === 204) return null;
  return response.json();
}

export async function getIssue(issueKey, { asUser = false } = {}) {
  const response = await actor(asUser).requestJira(route`/rest/api/3/issue/${issueKey}?fields=${ISSUE_FIELDS}`);
  return json(response, `Reading ${issueKey}`);
}

export async function getRemoteLinks(issueKey) {
  const response = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/remotelink`);
  if (response.status === 404) return [];
  return json(response, `Reading links of ${issueKey}`);
}

export async function searchIssues(jql, fields, maxResults = 100) {
  const response = await api.asApp().requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ jql, fields, maxResults }),
  });
  const data = await json(response, 'Searching issues');
  return data?.issues || [];
}

export async function getProjectVersions(projectKey) {
  const response = await api.asApp().requestJira(route`/rest/api/3/project/${projectKey}/versions`);
  return json(response, `Reading versions of ${projectKey}`);
}

export async function addComment(issueKey, adfBody, { asUser = true } = {}) {
  const response = await actor(asUser).requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ body: adfBody }),
  });
  return json(response, `Commenting on ${issueKey}`);
}

async function fetchPage(pageId, version, asUser) {
  const request =
    version === undefined || version === null
      ? route`/wiki/api/v2/pages/${pageId}?body-format=storage`
      : route`/wiki/api/v2/pages/${pageId}?body-format=storage&version=${version}`;
  const response = await actor(asUser).requestConfluence(request);
  return json(response, `Reading page ${pageId}${version ? ` v${version}` : ''}`);
}

/**
 * Reads a page as the app, and falls back to the signed-in person when the
 * app call is refused. Cross-product calls from a Jira module to Confluence
 * have been reported to return 401 for some apps, so the fallback keeps the
 * issue panel working while that is resolved.
 */
export async function getPage(pageId, { version, userFallback = false } = {}) {
  try {
    return await fetchPage(pageId, version, false);
  } catch (error) {
    if (userFallback && (error.status === 401 || error.status === 403)) return fetchPage(pageId, version, true);
    throw error;
  }
}

/** 'allowed', 'denied', or 'unknown' when the person's access cannot be checked here. */
async function viewerAccess(request) {
  try {
    const response = await request();
    if (response.ok) return 'allowed';
    if (response.status === 403 || response.status === 404) return 'denied';
    return 'unknown';
  } catch {
    return 'unknown';
  }
}

export function pageAccess(pageId) {
  return viewerAccess(() => api.asUser().requestConfluence(route`/wiki/api/v2/pages/${pageId}`));
}

export function issueAccess(issueKey) {
  return viewerAccess(() => api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary`));
}

/**
 * True when the signed-in person may edit the work item. Resolving a change,
 * recording "no coding agent" and resetting a lock change the Done gate and
 * the audit record, so viewing the item is not enough for them.
 */
export async function canEditIssue(issueKey) {
  try {
    const response = await api
      .asUser()
      .requestJira(route`/rest/api/3/mypermissions?issueKey=${issueKey}&permissions=EDIT_ISSUES`);
    if (!response.ok) return false;
    const body = await response.json();
    return Boolean(body?.permissions?.EDIT_ISSUES?.havePermission);
  } catch {
    return false;
  }
}

let cachedBaseUrl = null;
export async function getSiteBaseUrl() {
  if (cachedBaseUrl) return cachedBaseUrl;
  try {
    const response = await api.asApp().requestJira(route`/rest/api/3/serverInfo`);
    const info = await json(response, 'Reading site info');
    cachedBaseUrl = info?.baseUrl || '';
  } catch {
    cachedBaseUrl = '';
  }
  return cachedBaseUrl;
}

export function pageLink(page) {
  const webui = page?._links?.webui;
  return webui ? `/wiki${webui}` : `/wiki/pages/viewpage.action?pageId=${page?.id}`;
}

export function issueLink(issueKey) {
  return `/browse/${issueKey}`;
}
