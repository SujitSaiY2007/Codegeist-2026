import * as repo from '../db/repo.js';
import { WHOLE_KEY } from '../lib/drift.js';
import { checkAssumption, findSection, parseAssumptions, sentences } from '../lib/assumptions.js';
import { recordEvents } from './ledger.js';

/**
 * Assumption check (see lib/assumptions.js): which spec sentences an agent's
 * work relies on, and whether each still holds. It explains changes and
 * never passes one: the Done gate does not read it.
 */

const idOf = (row) => `${row.source_type}:${row.source_id}#${row.section_key}`;

/** Every pinned section of a work item with its current text: the open change's text if there is one, else the lock's. */
async function currentSections(issueKey, preloaded = null) {
  const [pins, open] = preloaded ? [preloaded.pins, preloaded.open] : await Promise.all([repo.getPins(issueKey), repo.getDrift(issueKey, 'open')]);
  const openBy = new Map(open.map((d) => [idOf(d), d]));
  return pins
    .filter((pin) => pin.section_key !== WHOLE_KEY)
    .map((pin) => {
      const change = openBy.get(idOf(pin));
      return {
        id: idOf(pin),
        sourceType: pin.source_type,
        sourceId: pin.source_id,
        sectionKey: pin.section_key,
        title: pin.section_title,
        source: pin.source_title,
        text: change ? (change.change_type === 'REMOVED' ? null : change.after_text || '') : pin.content_text || '',
        version: change ? change.to_label : pin.version_label,
      };
    });
}

/**
 * An agent records the sentences its work relies on. Each must be copied
 * from the context it was given; anything else is returned as not found.
 * The latest list from an agent replaces its earlier one for the sections it covers.
 */
export async function recordAssumptions({ issueKey, readerName, text, accountId = null }) {
  const reader = String(readerName || '').trim().slice(0, 100) || 'Rovo agent';
  const lock = await repo.getLock(issueKey);
  if (!lock) return { issueKey, agent: reader, recorded: [], rejected: [], guidance: 'This work item has no context lock yet. Call get-context-pack first.' };
  const quotes = parseAssumptions(text);
  if (!quotes.length) {
    return { issueKey, agent: reader, recorded: [], rejected: [], guidance: 'Give one sentence per line, copied exactly from the context pack, that your work relies on.' };
  }
  const sections = await currentSections(issueKey);
  const now = Date.now();
  const recorded = [];
  const rejected = [];
  for (const quote of quotes) {
    const section = findSection(quote, sections);
    if (!section) rejected.push(quote);
    else {
      recorded.push({
        sourceType: section.sourceType,
        sourceId: section.sourceId,
        sectionKey: section.sectionKey,
        sectionTitle: section.title,
        quote,
        readVersion: section.version,
        accountId,
        now,
      });
    }
  }
  if (recorded.length) {
    await repo.replaceAssumptions(issueKey, reader, recorded);
    await recordEvents(issueKey, [
      {
        type: 'ASSUMPTIONS_RECORDED',
        actorKind: 'agent',
        actorName: reader,
        accountId,
        at: now,
        data: { count: recorded.length, notFound: rejected.length, sections: [...new Set(recorded.map((r) => `${r.sourceType}:${r.sourceId}#${r.sectionKey}`))] },
      },
    ]);
  }
  return {
    issueKey,
    agent: reader,
    recorded: recorded.map((r) => ({ section: r.sectionTitle, version: r.readVersion, quote: r.quote })),
    notFound: rejected,
    guidance: rejected.length
      ? `${rejected.length} sentence(s) are not in the context of this work item, so they were not recorded. Copy them exactly from get-context-pack.`
      : `Recorded ${recorded.length} assumption(s). If the spec changes, Specmoor will say which of them broke.`,
  };
}

/** Drops assumptions from sources the viewer cannot open, given getContextStatus sources (restricted flag). */
export function visibleTo(assumptions, sources) {
  const hidden = new Set((sources || []).filter((s) => s.restricted).map((s) => `${s.type}:${s.id}`));
  const items = assumptions.items.filter((a) => !hidden.has(`${a.sourceType}:${a.sourceId}`));
  const broke = items.filter((i) => i.state === 'broke').length;
  return { total: items.length, holds: items.length - broke, broke, items };
}

/**
 * Each recorded assumption of a work item, checked against the current text
 * of its section. preloaded ({ pins, open }) reuses rows the caller already
 * read, so the panel does not read them twice.
 */
export async function checkAssumptions(issueKey, preloaded = null) {
  const rows = await repo.getAssumptions(issueKey);
  if (!rows.length) return { total: 0, holds: 0, broke: 0, items: [] };
  const sections = new Map((await currentSections(issueKey, preloaded)).map((s) => [s.id, s]));
  const items = rows.map((row) => {
    const section = sections.get(idOf(row));
    const check = checkAssumption(row.quote, section ? section.text : null);
    return {
      id: String(row.id),
      agent: row.reader_name,
      sourceType: row.source_type,
      sourceId: row.source_id,
      source: section?.source || null,
      section: row.section_title,
      quote: row.quote,
      readVersion: row.read_version,
      currentVersion: section?.version || null,
      ...check,
    };
  });
  const broke = items.filter((i) => i.state === 'broke').length;
  return { total: items.length, holds: items.length - broke, broke, items };
}

/**
 * For the built-in sample agent only: what a coding agent would typically
 * rely on, the first sentence of each section it was given (up to max).
 */
export async function firstSentences(issueKey, max = 3) {
  const out = [];
  for (const section of await currentSections(issueKey)) {
    const first = sentences(section.text || '').find((s) => s.length >= 12);
    if (first) out.push(first);
    if (out.length >= max) break;
  }
  return out.join('\n');
}
