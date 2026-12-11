import { canonicalJson, sha256 } from './ledger.js';
import { WHOLE_KEY } from './drift.js';

/**
 * specmoor.lock.json: the deterministic lockfile of one work item, like
 * package-lock.json for knowledge. Same pins, same bytes, same hash.
 */
export function buildLockfile(lock, pins) {
  const sources = new Map();
  for (const pin of pins) {
    const key = `${pin.source_type}:${pin.source_id}`;
    if (!sources.has(key)) {
      sources.set(key, {
        type: pin.source_type === 'page' ? 'confluence-page' : 'jira-work-item',
        id: pin.source_id,
        title: pin.source_title,
        relation: pin.relation,
        wholeSource: false,
        sections: [],
      });
    }
    const source = sources.get(key);
    if (pin.section_key === WHOLE_KEY) {
      source.wholeSource = true;
      continue;
    }
    source.sections.push({
      id: pin.section_key,
      title: pin.section_title,
      version: pin.version_label,
      sha256: pin.content_hash,
    });
  }
  const ordered = [...sources.values()]
    .sort((a, b) => `${a.type}:${a.id}`.localeCompare(`${b.type}:${b.id}`))
    .map((source) => ({ ...source, sections: source.sections.sort((a, b) => a.id.localeCompare(b.id)) }));
  const body = {
    lockfileVersion: 1,
    workItem: lock.issue_key,
    lockedAt: new Date(Number(lock.locked_at)).toISOString(),
    sources: ordered,
  };
  // The hash covers what the work depends on, not when it was locked.
  const lockHash = sha256(canonicalJson({ workItem: body.workItem, sources: body.sources }));
  return { lockHash, lockfile: { ...body, lockHash } };
}
