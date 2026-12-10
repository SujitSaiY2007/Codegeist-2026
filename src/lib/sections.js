import { decodeEntities, hashText, normalizeText, slugify } from './text.js';

export const INTRO_KEY = 'intro';
export const MAX_SECTION_TEXT = 20000;

const HEADING_SPLIT_LEVEL = 3;

/**
 * Turns a list of { level, title, text } chunks into keyed sections.
 * The key is the slug of the heading path ("refunds/refund-window"), so a
 * section keeps its identity when other sections are added or moved.
 */
/**
 * An explicit section id in a heading, such as "REF-AC-01 Refund window" or
 * "Refund window [REF-AC-01]". Teams that number requirements get section
 * identities that survive renames and moves.
 */
const EXPLICIT_ID = /\b([A-Z]{2,8}(?:-[A-Z0-9]{1,8})*-\d{1,5}[A-Z]?)\b/;

export function explicitSectionId(title) {
  const match = String(title || '').match(EXPLICIT_ID);
  return match ? match[1] : null;
}

function buildSections(chunks) {
  const stack = [];
  const seen = new Map();
  const sections = [];
  for (const chunk of chunks) {
    let path;
    if (chunk.level === 0) {
      path = [];
    } else {
      while (stack.length && stack[stack.length - 1].level >= chunk.level) stack.pop();
      stack.push({ level: chunk.level, title: chunk.title });
      path = stack.map((entry) => entry.title);
    }
    const explicitId = chunk.level === 0 ? null : explicitSectionId(chunk.title);
    const baseKey = chunk.level === 0 ? INTRO_KEY : explicitId ? `id:${explicitId.toLowerCase()}` : path.map(slugify).join('/');
    const count = seen.get(baseKey) || 0;
    seen.set(baseKey, count + 1);
    const key = count === 0 ? baseKey : `${baseKey}~${count + 1}`;
    const text = normalizeText(chunk.text).slice(0, MAX_SECTION_TEXT);
    if (chunk.level === 0 && !text) continue;
    sections.push({
      key,
      explicitId,
      title: chunk.level === 0 ? 'Introduction' : chunk.title,
      path: chunk.level === 0 ? 'Introduction' : path.join(' › '),
      level: chunk.level,
      anchor: chunk.level === 0 ? '' : slugify(chunk.title),
      text,
      hash: hashText(`${chunk.title || ''}\n${text}`),
      bodyHash: hashText(text),
    });
  }
  return sections;
}

/** Converts a fragment of Confluence storage format (XHTML) to plain text. */
export function storageToText(fragment) {
  let html = String(fragment || '');
  html = html.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_m, inner) => inner.replace(/</g, '&lt;').replace(/>/g, '&gt;'));
  html = html.replace(/<ac:parameter\b[^>]*>[\s\S]*?<\/ac:parameter>/gi, '');
  html = html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
  html = html.replace(/<br\s*\/?>/gi, '\n');
  html = html.replace(/<li\b[^>]*>/gi, '\n- ');
  html = html.replace(/<\/(td|th)>/gi, ' | ');
  html = html.replace(/<\/(p|div|li|tr|h[1-6]|blockquote|pre|table|ul|ol|ac:task)>/gi, '\n');
  html = html.replace(/<[^>]+>/g, '');
  return normalizeText(decodeEntities(html).replace(/ \| \n/g, '\n'));
}

/** Splits a Confluence page (storage format) into sections at h1 to h3. */
export function storageToSections(storage) {
  const html = String(storage || '');
  const headingPattern = new RegExp(`<h([1-${HEADING_SPLIT_LEVEL}])\\b[^>]*>([\\s\\S]*?)<\\/h\\1>`, 'gi');
  const chunks = [];
  let cursor = 0;
  let current = { level: 0, title: '', start: 0 };
  let match;
  while ((match = headingPattern.exec(html)) !== null) {
    chunks.push({ ...current, text: storageToText(html.slice(cursor, match.index)) });
    current = { level: Number(match[1]), title: storageToText(match[2]) || 'Untitled section' };
    cursor = match.index + match[0].length;
  }
  chunks.push({ ...current, text: storageToText(html.slice(cursor)) });
  return buildSections(chunks);
}

/** Plain text of an Atlassian Document Format node. */
export function adfToText(node) {
  if (!node) return '';
  if (Array.isArray(node)) return node.map(adfToText).join('');
  switch (node.type) {
    case 'text':
      return node.text || '';
    case 'hardBreak':
      return '\n';
    case 'mention':
      return node.attrs?.text || '@someone';
    case 'emoji':
      return node.attrs?.text || node.attrs?.shortName || '';
    case 'inlineCard':
    case 'blockCard':
    case 'embedCard':
      return node.attrs?.url ? ` ${node.attrs.url} ` : '';
    case 'status':
      return node.attrs?.text ? `[${node.attrs.text}]` : '';
    case 'date':
      return node.attrs?.timestamp ? new Date(Number(node.attrs.timestamp)).toISOString().slice(0, 10) : '';
    case 'listItem':
      return `- ${adfToText(node.content)}\n`;
    case 'tableCell':
    case 'tableHeader':
      return `${adfToText(node.content).trim()} | `;
    case 'paragraph':
    case 'heading':
    case 'tableRow':
    case 'codeBlock':
    case 'blockquote':
    case 'panel':
    case 'taskItem':
    case 'decisionItem':
      return `${adfToText(node.content)}\n`;
    default:
      return adfToText(node.content);
  }
}

/** Splits an ADF document (a Jira description) into sections at headings 1 to 3. */
export function adfToSections(doc) {
  const chunks = [];
  let current = { level: 0, title: '', parts: [] };
  for (const node of doc?.content || []) {
    if (node.type === 'heading' && (node.attrs?.level || 1) <= HEADING_SPLIT_LEVEL) {
      chunks.push({ level: current.level, title: current.title, text: current.parts.join('') });
      current = { level: node.attrs?.level || 1, title: normalizeText(adfToText(node.content)) || 'Untitled section', parts: [] };
    } else {
      current.parts.push(adfToText(node));
    }
  }
  chunks.push({ level: current.level, title: current.title, text: current.parts.join('') });
  return buildSections(chunks);
}

/**
 * Picks the sections that a link anchor points at. Confluence heading anchors
 * look like "#Refund-window" (or "#PageTitle-Refundwindow" in older links), so
 * matching is done on the slug with and without separators.
 */
export function sectionsForAnchor(sections, anchor) {
  if (!anchor) return sections;
  const wanted = slugify(decodeURIComponent(anchor));
  const squash = (value) => value.replace(/-/g, '');
  const exact = sections.filter((section) => section.anchor === wanted);
  if (exact.length) return exact;
  const loose = sections.filter((section) => section.anchor && squash(wanted).endsWith(squash(section.anchor)));
  return loose.length ? loose : sections;
}

const CRITERIA_PATTERN = /(acceptance criteria|definition of done|requirements?)$/i;

/** The acceptance-criteria part of a Jira description, if it has a heading for it. */
export function criteriaSections(sections) {
  return sections.filter((section) => CRITERIA_PATTERN.test(section.title));
}
