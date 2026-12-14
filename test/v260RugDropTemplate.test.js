// v2.6.0 (WNDRR, 14 Dec 2026): "can we work on the rug drop and getting that right?" Rug Drop gets an edit template like POV iPhone and
// Concrete Drop, and the template keeps which shots are drops (the video maker cuts them just after the product lands).
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const { cleanTemplate } = require('../src/lib/conceptTemplates');

const shot = (seconds, extra = {}) => ({ start: 0, seconds, shows: 'x', footage: 'y', ...extra });
const tpl = (shots) => ({ version: 1, key: 'meta:120254048908760754', name: '#321 DOOMSDAY', summary: '', text: { words: 'NOT YOUR AVERAGE GRAPHIC TEE', style: 'bold', size: 'large', until_shot: 2 }, shots });

test('the template keeps its drop shots; older templates have none', () => {
  const t = cleanTemplate(tpl([shot(2.07, { text: true, drop: true }), shot(1.03, { text: true, drop: true, same_take: false }), shot(0.67), shot(0.9, { same_take: true })]));
  assert.deepEqual(t.shots.map((s) => Boolean(s.drop)), [true, true, false, false]);
  assert.deepEqual(t.shots.map((s) => s.same_take), [false, false, false, true]);
  assert.equal(t.text.size, 'large');
  const old = cleanTemplate(tpl([shot(1.33, { text: true }), shot(1.3, { same_take: true })]));
  assert.ok(old.shots.every((s) => !('drop' in s)), 'an older template comes out the same');
});

test('Rug Drop is switched on once, from its Playbook name; turned off stays off', () => {
  const schema = read('db', 'schema.sql');
  const start = schema.indexOf('-- v2.6.0 (WNDRR, 14 Dec 2026: "can we work on the rug drop');
  // up to the next release's block (v2.6.2 added In the Wild after it)
  const next = schema.indexOf('\n-- v2.6.', start + 10);
  const block = schema.slice(start, next > 0 ? next : undefined);
  assert.ok(start > 0 && block.length > 100 && block.length < 1200, 'the block is there, on its own');
  assert.match(block, /INSERT INTO concept_templates \(concept_key, concept_name, is_on\)/);
  assert.match(block, /WHERE lower\(btrim\(name\)\) = 'rug drop'/);
  assert.match(block, /ON CONFLICT \(concept_key\) DO NOTHING;/);
  assert.doesNotMatch(block, /\bUPDATE\b|DELETE FROM|DROP (TABLE|COLUMN)|TRUNCATE/);
});

test('Settings shows which shots are drops', () => {
  assert.match(read('public', 'app.js'), /x\.drop \? 'drop, cut as it lands' : ''/);
});

test('version 2.6.0 and its docs', () => {
  assert.ok(require('../package.json').version >= '2.6.0');
  const entry = require('../version-history.json').entries.find((e) => e.version === '2.6.0');
  assert.ok(entry && /Rug Drop/.test(entry.title));
  assert.match(read('docs', 'ai-ads-builder.md'), /## Rug Drop edit template \(v2\.6\.0, worker cb6b97c\)/);
});
