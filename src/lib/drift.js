import { adfToSections } from './sections.js';
import { hashText, normalizeText, slugify } from './text.js';

/** Marker pin that says "this whole source is pinned", so new sections count as drift. */
export const WHOLE_KEY = '__whole__';

/** Sections of a Jira work item: its summary plus its description split at headings. */
export function issueSections(issue) {
  const summary = normalizeText(issue?.fields?.summary || '');
  const sections = [
    { key: 'summary', title: 'Summary', path: 'Summary', level: 0, anchor: 'summary', text: summary, hash: hashText(`Summary\n${summary}`), bodyHash: hashText(summary) },
  ];
  return sections.concat(adfToSections(issue?.fields?.description));
}

export function wholeHash(sections) {
  return hashText(sections.map((section) => `${section.key}:${section.hash}`).join('\n'));
}

/**
 * Compares the pins one work item holds on one source with the source's live
 * sections. Pure, so the same logic runs in triggers, "Check now" and tests.
 *
 * Returns { changes, unchanged } where each change is
 * { changeType: 'MODIFIED' | 'REMOVED' | 'ADDED', pin, section }.
 */
export function computeDrift(pins, liveSections) {
  const sectionPins = pins.filter((pin) => pin.section_key !== WHOLE_KEY);
  const pinnedWhole = pins.some((pin) => pin.section_key === WHOLE_KEY);
  const byKey = new Map(liveSections.map((section) => [section.key, section]));
  const matched = new Set();
  const changes = [];
  const unchanged = [];

  // Pass 1: the same key (explicit id or heading path).
  const pending = [];
  for (const pin of sectionPins) {
    const section = byKey.get(pin.section_key);
    if (section && !matched.has(section.key)) {
      matched.add(section.key);
      pending.push({ pin, section });
    } else {
      pending.push({ pin, section: null });
    }
  }

  // Pass 2: a heading that moved under another parent keeps its title.
  // Pass 3: a renamed heading keeps its text, so match on the unchanged body.
  for (const entry of pending) {
    if (entry.section) continue;
    const titleSlug = slugify(String(entry.pin.section_title || '').split(' › ').pop());
    let section = liveSections.find((candidate) => !matched.has(candidate.key) && candidate.anchor === titleSlug);
    if (!section && entry.pin.content_text) {
      const body = hashText(entry.pin.content_text);
      section = liveSections.find((candidate) => !matched.has(candidate.key) && candidate.bodyHash === body);
    }
    if (section) {
      matched.add(section.key);
      entry.section = section;
    }
  }

  for (const { pin, section } of pending) {
    if (!section) {
      changes.push({ changeType: 'REMOVED', pin, section: null });
    } else if (section.hash === pin.content_hash) {
      unchanged.push({ pin, section });
    } else if (pin.content_text !== undefined && hashText(pin.content_text) === section.bodyHash) {
      changes.push({ changeType: 'RENAMED', pin, section });
    } else {
      changes.push({ changeType: 'MODIFIED', pin, section });
    }
  }

  if (pinnedWhole) {
    for (const section of liveSections) {
      if (!matched.has(section.key)) changes.push({ changeType: 'ADDED', pin: null, section });
    }
  }

  return { changes, unchanged };
}

/** Freshness of one work item, from its open drift. */
export function freshness({ hasLock, openDrift, openAfterDone }) {
  if (!hasLock) return 'unlocked';
  if (openAfterDone > 0) return 'shipped-stale';
  if (openDrift > 0) return 'drifted';
  return 'fresh';
}
