/**
 * Finds the Confluence pages a Jira work item depends on: smart links and
 * plain links in the description, and "Linked Confluence pages" (remote links).
 */

const PAGE_PATH = /\/wiki\/spaces\/[^/?#]+\/pages\/(?:edit-v2\/)?(\d+)(?:\/[^?#\s]*)?(?:\?[^#\s]*)?(?:#([^\s"'<>)]*))?/i;
const PAGE_ID_PARAM = /[?&]pageId=(\d+)(?:[^#\s]*)?(?:#([^\s"'<>)]*))?/i;
const TINY_LINK = /\/wiki\/x\/([A-Za-z0-9_-]+)(?:#([^\s"'<>)]*))?/;
const URL_IN_TEXT = /https?:\/\/[^\s"'<>)\]]+/g;

/**
 * Confluence tiny links ("/wiki/x/AbCd") are the page id as little-endian
 * bytes in URL-safe base64, with trailing "A"s for zero bytes trimmed.
 */
export function decodeTinyLink(tiny) {
  try {
    let b64 = tiny.replace(/-/g, '/').replace(/_/g, '+');
    while (b64.length % 4) b64 += 'A';
    const bytes = Buffer.from(b64, 'base64');
    let id = 0n;
    for (let i = bytes.length - 1; i >= 0; i -= 1) id = (id << 8n) + BigInt(bytes[i]);
    return id > 0n ? id.toString() : null;
  } catch {
    return null;
  }
}

export function parseConfluenceUrl(url) {
  if (!url || typeof url !== 'string') return null;
  let match = url.match(PAGE_PATH);
  if (match) return { pageId: match[1], anchor: match[2] || '' };
  match = url.match(PAGE_ID_PARAM);
  if (match) return { pageId: match[1], anchor: match[2] || '' };
  match = url.match(TINY_LINK);
  if (match) {
    const pageId = decodeTinyLink(match[1]);
    return pageId ? { pageId, anchor: match[2] || '' } : null;
  }
  return null;
}

function collectUrlsFromAdf(node, urls) {
  if (!node) return;
  if (Array.isArray(node)) {
    node.forEach((child) => collectUrlsFromAdf(child, urls));
    return;
  }
  if (node.attrs?.url) urls.push(node.attrs.url);
  for (const mark of node.marks || []) {
    if (mark.type === 'link' && mark.attrs?.href) urls.push(mark.attrs.href);
  }
  if (node.type === 'text' && node.text) {
    for (const found of node.text.match(URL_IN_TEXT) || []) urls.push(found);
  }
  collectUrlsFromAdf(node.content, urls);
}

export function urlsFromAdf(doc) {
  const urls = [];
  collectUrlsFromAdf(doc, urls);
  return urls;
}

export function urlsFromRemoteLinks(remoteLinks) {
  const urls = [];
  for (const link of remoteLinks || []) {
    if (link?.object?.url) urls.push(link.object.url);
    const globalId = link?.globalId || '';
    const fromGlobal = globalId.match(/pageId=(\d+)/);
    if (fromGlobal) urls.push(`?pageId=${fromGlobal[1]}`);
  }
  return urls;
}

/**
 * Merges page references. A page linked without an anchor anywhere is
 * pinned whole; otherwise only the anchored sections are pinned.
 */
export function mergePageRefs(urls) {
  const pages = new Map();
  for (const url of urls) {
    const ref = parseConfluenceUrl(url);
    if (!ref) continue;
    const existing = pages.get(ref.pageId) || { pageId: ref.pageId, whole: false, anchors: new Set() };
    if (ref.anchor) existing.anchors.add(ref.anchor);
    else existing.whole = true;
    pages.set(ref.pageId, existing);
  }
  return [...pages.values()].map((page) => ({
    pageId: page.pageId,
    whole: page.whole || page.anchors.size === 0,
    anchors: page.whole ? [] : [...page.anchors],
  }));
}
