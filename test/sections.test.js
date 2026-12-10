import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adfToSections, criteriaSections, sectionsForAnchor, storageToSections, storageToText } from '../src/lib/sections.js';
import { hashText } from '../src/lib/text.js';

const SPEC = `<p>Intro text.</p>
<h2>Payment methods</h2><p>Card, PayPal.</p>
<h2>Refunds</h2><p>Refund within <strong>30 days</strong> of delivery.</p><ul><li>Shipping not refunded.</li></ul>
<h3>Partial refunds</h3><p>80% for opened items.</p>
<h2>Refunds</h2><p>Duplicate heading.</p>`;

test('splits storage format at h1 to h3 with stable keys', () => {
  const sections = storageToSections(SPEC);
  assert.deepEqual(
    sections.map((s) => s.key),
    ['intro', 'payment-methods', 'refunds', 'refunds/partial-refunds', 'refunds~2'],
  );
  assert.equal(sections[2].text, 'Refund within 30 days of delivery.\n- Shipping not refunded.');
  assert.equal(sections[3].path, 'Refunds › Partial refunds');
});

test('formatting-only edits keep the same hash', () => {
  const a = storageToSections('<h2>Refunds</h2><p>Refund within 30 days.</p>');
  const b = storageToSections('<h2>Refunds</h2><p>Refund   within <em>30</em>&nbsp;days.</p>');
  assert.equal(a[0].hash, b[0].hash);
  const c = storageToSections('<h2>Refunds</h2><p>Refund within 14 days.</p>');
  assert.notEqual(a[0].hash, c[0].hash);
});

test('macro parameters and CDATA are handled', () => {
  const text = storageToText('<ac:structured-macro ac:name="code"><ac:parameter ac:name="language">js</ac:parameter><ac:plain-text-body><![CDATA[if (a < b) run();]]></ac:plain-text-body></ac:structured-macro>');
  assert.equal(text, 'if (a < b) run();');
});

test('anchors select sections', () => {
  const sections = storageToSections(SPEC);
  assert.deepEqual(sectionsForAnchor(sections, 'Refunds').map((s) => s.key), ['refunds', 'refunds~2']);
  assert.deepEqual(sectionsForAnchor(sections, 'Partial-refunds').map((s) => s.key), ['refunds/partial-refunds']);
  assert.equal(sectionsForAnchor(sections, '').length, sections.length);
});

test('ADF descriptions split at headings and find acceptance criteria', () => {
  const doc = {
    type: 'doc',
    version: 1,
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Build the API.' }] },
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Acceptance criteria' }] },
      { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Rejects late refunds' }] }] }] },
    ],
  };
  const sections = adfToSections(doc);
  assert.deepEqual(sections.map((s) => s.key), ['intro', 'acceptance-criteria']);
  assert.equal(criteriaSections(sections).length, 1);
  assert.equal(sections[1].text, '- Rejects late refunds');
});

test('hash is stable', () => {
  assert.equal(hashText('a  b'), hashText('a b'));
});
