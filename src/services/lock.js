import * as repo from '../db/repo.js';
import { getIssue, getRemoteLinks } from './atlassian.js';
import { loadSource, sourceKey } from './sources.js';
import { mergePageRefs, urlsFromAdf, urlsFromRemoteLinks } from '../lib/links.js';
import { criteriaSections, sectionsForAnchor } from '../lib/sections.js';
import { WHOLE_KEY, wholeHash } from '../lib/drift.js';
import { buildLockfile } from '../lib/lockfile.js';
import { recordEvents } from './ledger.js';

const MAX_PAGES = 10;
const MAX_LINKED = 8;

/**
 * Works out what a work item depends on:
 *  - Confluence pages linked from its description or "Linked pages" (spec),
 *    and pages linked from its parent;
 *  - its parent (epic);
 *  - work items it is linked to;
 *  - its own acceptance criteria, if the description has such a heading.
 * A page link with a heading anchor pins only that section.
 */
export async function resolveDependencies(issue) {
  const urls = [...urlsFromAdf(issue.fields?.description)];
  const remote = await getRemoteLinks(issue.key).catch(() => []);
  urls.push(...urlsFromRemoteLinks(remote));

  let parent = null;
  if (issue.fields?.parent?.key) {
    parent = await getIssue(issue.fields.parent.key).catch(() => null);
    if (parent) {
      urls.push(...urlsFromAdf(parent.fields?.description));
      const parentRemote = await getRemoteLinks(parent.key).catch(() => []);
      urls.push(...urlsFromRemoteLinks(parentRemote));
    }
  }

  const linked = [];
  for (const link of issue.fields?.issuelinks || []) {
    const other = link.outwardIssue || link.inwardIssue;
    if (!other?.key) continue;
    const label = link.outwardIssue ? link.type?.outward : link.type?.inward;
    linked.push({ key: other.key, label: label || 'relates to' });
  }

  return {
    pages: mergePageRefs(urls).slice(0, MAX_PAGES),
    parent,
    linked: linked.slice(0, MAX_LINKED),
  };
}

function pinRows(issueKey, source, sections, relation, now, { whole }) {
  const rows = sections.map((section) => ({
    issueKey,
    sourceType: source.sourceType,
    sourceId: source.sourceId,
    sourceTitle: source.title,
    sourceLink: source.link,
    relation,
    sectionKey: section.key,
    sectionTitle: section.path || section.title,
    version: source.version,
    versionLabel: source.versionLabel,
    hash: section.hash,
    text: section.text,
    now,
  }));
  if (whole) {
    rows.push({
      issueKey,
      sourceType: source.sourceType,
      sourceId: source.sourceId,
      sourceTitle: source.title,
      sourceLink: source.link,
      relation,
      sectionKey: WHOLE_KEY,
      sectionTitle: 'Whole source',
      version: source.version,
      versionLabel: source.versionLabel,
      hash: wholeHash(source.sections),
      text: '',
      now,
    });
  }
  return rows;
}

/**
 * Locks a work item's context: pins the current version and content hash of
 * every section it depends on. Existing pins never move here (that is what
 * reviewing a change is for), so locking again only adds new dependencies.
 */
export async function captureLock(issueKey, { accountId = null, reason = 'manual', userFallback = false } = {}) {
  const now = Date.now();
  const issue = await getIssue(issueKey);
  const deps = await resolveDependencies(issue);
  const warnings = [];
  const pins = [];

  await repo.upsertLock({
    issueKey: issue.key,
    issueId: issue.id,
    projectKey: issue.fields?.project?.key,
    summary: (issue.fields?.summary || '').slice(0, 500),
    accountId,
    reason,
    now,
  });

  for (const ref of deps.pages) {
    try {
      const source = await loadSource('page', ref.pageId, { userFallback });
      const chosen = ref.whole
        ? source.sections
        : [...new Map(ref.anchors.flatMap((anchor) => sectionsForAnchor(source.sections, anchor)).map((s) => [s.key, s])).values()];
      pins.push(...pinRows(issue.key, source, chosen, 'spec', now, { whole: ref.whole }));
    } catch (error) {
      warnings.push({ sourceType: 'page', sourceId: ref.pageId, message: error.message, status: error.status });
    }
  }

  if (deps.parent) {
    const source = await loadSource('issue', deps.parent.key).catch(() => null);
    if (source) pins.push(...pinRows(issue.key, source, source.sections, 'parent', now, { whole: true }));
  }

  for (const link of deps.linked) {
    try {
      const source = await loadSource('issue', link.key);
      pins.push(...pinRows(issue.key, source, source.sections, `linked: ${link.label}`.slice(0, 32), now, { whole: true }));
    } catch (error) {
      warnings.push({ sourceType: 'issue', sourceId: link.key, message: error.message, status: error.status });
    }
  }

  const own = await loadSource('issue', issue.key).catch(() => null);
  if (own) {
    const criteria = criteriaSections(own.sections);
    if (criteria.length) pins.push(...pinRows(issue.key, own, criteria, 'criteria', now, { whole: false }));
  }

  const pinId = (type, id, key) => `${type}:${id}:${key}`;
  const existing = await repo.getPins(issue.key);
  const before = new Set(existing.map((p) => pinId(p.source_type, p.source_id, p.section_key)));
  // Re-locking only ever adds pins: skip the insert and the re-read when nothing is new (most re-locks).
  const fresh = pins.filter((p) => !before.has(pinId(p.sourceType, p.sourceId, p.sectionKey)));
  if (fresh.length) await repo.insertPins(fresh);

  const stored = fresh.length ? await repo.getPins(issue.key) : existing;
  const { lockHash } = buildLockfile(await repo.getLock(issue.key), stored);
  const added = stored.filter((p) => p.section_key !== WHOLE_KEY && !before.has(pinId(p.source_type, p.source_id, p.section_key))).length;
  if (added || !before.size) {
    await recordEvents(issue.key, [
      {
        type: 'CONTEXT_LOCKED',
        actorKind: accountId ? 'human' : 'system',
        accountId,
        data: { reason, lockHash, sectionsPinned: added, warnings: warnings.length },
      },
    ]);
  }

  const sources = new Set(pins.map((pin) => sourceKey(pin.sourceType, pin.sourceId)));
  return { issueKey: issue.key, sources: sources.size, sections: added, lockHash, warnings };
}
