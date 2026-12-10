import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeTinyLink, mergePageRefs, parseConfluenceUrl, urlsFromAdf, urlsFromRemoteLinks } from '../src/lib/links.js';

test('parses Confluence page URLs', () => {
  assert.deepEqual(parseConfluenceUrl('https://acme.atlassian.net/wiki/spaces/ENG/pages/123456/Checkout+spec#Refunds'), { pageId: '123456', anchor: 'Refunds' });
  assert.deepEqual(parseConfluenceUrl('https://acme.atlassian.net/wiki/pages/viewpage.action?pageId=987'), { pageId: '987', anchor: '' });
  assert.deepEqual(parseConfluenceUrl('https://acme.atlassian.net/wiki/spaces/ENG/pages/edit-v2/555'), { pageId: '555', anchor: '' });
  assert.equal(parseConfluenceUrl('https://example.com/x'), null);
});

test('decodes tiny links', () => {
  // 98309 = 0x018005 -> little-endian bytes 05 80 01 00 -> base64 "BYABAA==" -> trimmed "BYAB"
  assert.equal(decodeTinyLink('BYAB'), '98309');
});

test('collects URLs from ADF and remote links', () => {
  const doc = {
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'inlineCard', attrs: { url: 'https://a.atlassian.net/wiki/spaces/X/pages/1/T' } }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'see', marks: [{ type: 'link', attrs: { href: 'https://a.atlassian.net/wiki/spaces/X/pages/2#Refunds' } }] }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'plain https://a.atlassian.net/wiki/spaces/X/pages/3 here' }] },
    ],
  };
  const urls = [...urlsFromAdf(doc), ...urlsFromRemoteLinks([{ globalId: 'appId=abc&pageId=4', object: { url: 'https://a.atlassian.net/wiki/x/BYAB' } }])];
  const refs = mergePageRefs(urls);
  assert.deepEqual(refs.map((r) => r.pageId).sort(), ['1', '2', '3', '4', '98309']);
  assert.deepEqual(refs.find((r) => r.pageId === '2'), { pageId: '2', whole: false, anchors: ['Refunds'] });
});

test('a whole-page link wins over an anchored one', () => {
  const refs = mergePageRefs(['https://a/wiki/spaces/X/pages/9#A', 'https://a/wiki/spaces/X/pages/9']);
  assert.deepEqual(refs, [{ pageId: '9', whole: true, anchors: [] }]);
});
