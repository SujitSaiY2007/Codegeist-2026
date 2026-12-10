import { getIssue, getPage, issueLink, pageLink } from './atlassian.js';
import { storageToSections } from '../lib/sections.js';
import { issueSections } from '../lib/drift.js';

/**
 * A "source" is anything a work item can pin: a Confluence page or a Jira
 * work item (the parent epic, a linked item, or the item's own acceptance
 * criteria). Both load into the same shape so the rest of the app never
 * needs to know which product the context lives in.
 */

export function formatTimestamp(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value).slice(0, 16);
  return date.toISOString().slice(0, 16).replace('T', ' ');
}

export function pageToSource(page) {
  return {
    sourceType: 'page',
    sourceId: String(page.id),
    title: page.title,
    link: pageLink(page),
    version: page.version?.number ?? null,
    versionLabel: page.version?.number ? `v${page.version.number}` : null,
    changedBy: page.version?.authorId || null,
    sections: storageToSections(page.body?.storage?.value || ''),
  };
}

export function issueToSource(issue) {
  return {
    sourceType: 'issue',
    sourceId: issue.key,
    title: `${issue.key} ${issue.fields?.summary || ''}`.trim(),
    link: issueLink(issue.key),
    version: null,
    versionLabel: formatTimestamp(issue.fields?.updated),
    changedBy: null,
    sections: issueSections(issue),
  };
}

export async function loadSource(sourceType, sourceId, { version, userFallback = false } = {}) {
  if (sourceType === 'page') {
    return pageToSource(await getPage(sourceId, { version, userFallback }));
  }
  return issueToSource(await getIssue(sourceId));
}

/** Loads many sources at once; a failure is reported, never thrown. */
export async function loadSources(refs, options = {}) {
  const results = await Promise.all(
    refs.map(async ({ sourceType, sourceId }) => {
      try {
        return { sourceType, sourceId, source: await loadSource(sourceType, sourceId, options) };
      } catch (error) {
        return { sourceType, sourceId, error: error.message, status: error.status };
      }
    }),
  );
  return new Map(results.map((result) => [`${result.sourceType}:${result.sourceId}`, result]));
}

export function sourceKey(sourceType, sourceId) {
  return `${sourceType}:${sourceId}`;
}
