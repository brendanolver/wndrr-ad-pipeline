// v3.1.2 (WNDRR, 29 Dec 2026, of the style list on AI Ads Builder: "why isnt faceless try on here?"): Faceless Try On has an example ad and an edit
// template, so it can be picked, and Let the AI pick knows how it's filmed.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const templates = require('../src/lib/conceptTemplates');
const ut = require('../src/lib/uploadTraining');

const schema = fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8');
const block = schema.slice(schema.indexOf('-- v3.1.2 (WNDRR, 29 Dec 2026'));
const seeded = JSON.parse(block.match(/\$tpl\$([\s\S]+?)\$tpl\$/)[1]);

test('the seed: once, never over what the team has set, and planning is left as it was', () => {
  assert.match(block, /IF EXISTS \(SELECT 1 FROM app_one_time_changes WHERE change_key = 'v312-faceless-try-on'\) THEN\s+RETURN/);
  assert.match(block, /INSERT INTO app_one_time_changes \(change_key\) VALUES \('v312-faceless-try-on'\)/);
  assert.match(block, /IF pw\.reference_id IS NULL THEN/);
  assert.match(block, /COALESCE\(btrim\(description\), ''\) = ''/);
  assert.match(block, /ON CONFLICT \(concept_key\) DO NOTHING/);
  assert.match(block, /t\.template IS NULL/);
  assert.doesNotMatch(block, /SET active|DELETE FROM|DROP (TABLE|COLUMN)|TRUNCATE/);
});

test('the recipe is one the app and the video maker accept, ends before the black screen and shows no face', () => {
  const t = templates.cleanTemplate(seeded);
  assert.ok(t);
  assert.equal(t.key, 'meta:120254874337080754');
  assert.equal(t.shots.length, 19);
  assert.equal(t.text.until_shot, 4);
  t.shots.forEach((s, i) => { if (i) assert.ok(Math.abs(s.start - (t.shots[i - 1].start + t.shots[i - 1].seconds)) < 0.011, `shot ${i + 1} follows on`); });
  assert.ok(!t.shots.some((s) => /black (screen|end|frame)/i.test(`${s.shows} ${s.footage}`)));
  assert.ok(!t.shots.some((s) => /looks? (down|at)/i.test(s.shows)));
});

test('Let the AI pick is told how a Faceless Try On goes', async () => {
  const db = { query: async (sql) => {
    if (/SELECT concept_name FROM concept_templates WHERE is_on/.test(sql)) return { rows: [{ concept_name: 'Faceless Try On' }] };
    if (/FROM concept_templates WHERE concept_key/.test(sql)) return { rows: [{ id: 1, concept_name: 'Faceless Try On', is_on: true, template: seeded }] };
    return { rows: [] };
  } };
  const [c] = await ut.styleChoices(db, 'Halo Trackshort');
  assert.equal(c.name, 'Faceless Try On');
  assert.match(c.summary, /faceless try-on takes against a plain wall/);
  assert.ok(c.shots.length >= 10);
});
