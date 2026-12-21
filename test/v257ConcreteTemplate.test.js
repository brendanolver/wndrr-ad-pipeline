// v2.5.7 (WNDRR, 11 Dec 2026): "Can we fix up the Concrete flatlay drop video like we did with the POV iPhone?" Concrete Drop gets an edit
// template too. The Creative Playbook calls it "Concrete Flat-Lay Drop" and the drops call it "Concrete Drop", so a drop concept's template
// is found under the Playbook concept its plan slot came from (lib/conceptTemplates.js forConcept), then under its own name.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const templates = require('../src/lib/conceptTemplates');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

const EXAMPLE = { meta_ad_id: '120251219747040754', meta_creative_id: '998642876054126', link: null, ad_name: '#028 HAVOK RUGBY' };
const meta = async (p) => {
  if (p === '/998642876054126') return { status: 200, data: { object_story_spec: { video_data: { video_id: '42' } } } };
  if (p === '/42') return { status: 200, data: { source: 'https://video.fbcdn.net/concrete.mp4', length: 7.9, format: [{ width: 1080, height: 1920 }] } };
  return { status: 404, data: {} };
};
// a stand-in database: template rows by concept key, Playbook examples by name, and drop concept -> its Playbook concept
const fakeDb = ({ rows = {}, examples = {}, slots = {} }, seen = []) => ({
  query: async (sql, params = []) => {
    seen.push(params[0]);
    if (/FROM concept_templates WHERE concept_key/.test(sql)) return { rows: rows[params[0]] ? [rows[params[0]]] : [] };
    if (/FROM proven_winners pw JOIN reference_library/.test(sql)) return { rows: examples[params[0]] ? [examples[params[0]]] : [] };
    if (/FROM drop_product_plan_slots s JOIN proven_winners pw/.test(sql)) return { rows: slots[params[0]] ? [{ name: slots[params[0]] }] : [] };
    throw new Error(`unexpected query: ${sql.slice(0, 60)}`);
  },
});
const CONCRETE = { concept_name: 'Concrete Flat-Lay Drop', is_on: true, template: null, team_notes: '' };

test('a "Concrete Drop" ad gets the template turned on for the Playbook\'s "Concrete Flat-Lay Drop"', async () => {
  const db = fakeDb({ rows: { 'concrete flat-lay drop': CONCRETE }, examples: { 'concrete flat-lay drop': EXAMPLE } });
  const out = await templates.forConcept(db, { conceptName: 'Concrete Drop', playbookName: 'Concrete Flat-Lay Drop' }, { get: meta });
  assert.deepEqual(out.reference, { key: 'meta:120251219747040754', name: '#028 HAVOK RUGBY', url: 'https://video.fbcdn.net/concrete.mp4' });
  // by its own name it has nothing (what happened before v2.5.7)
  assert.deepEqual(await templates.forJob(db, 'Concrete Drop', { get: meta }), {});
});

test('a job made before v2.5.7 finds its Playbook concept from the drop concept', async () => {
  const seen = [];
  const db = fakeDb({ rows: { 'concrete flat-lay drop': CONCRETE }, examples: { 'concrete flat-lay drop': EXAMPLE }, slots: { 77: 'Concrete  Flat-Lay Drop ' } }, seen);
  const out = await templates.forConcept(db, { conceptName: 'Concrete Drop', assetId: 77 }, { get: meta });
  assert.equal(out.reference.key, 'meta:120251219747040754');
  assert.equal(seen[0], 77, 'looked up from the drop concept');
});

test('the concept\'s own name still works, and off stays off', async () => {
  const pov = { concept_name: 'POV iPhone', is_on: true, template: null, team_notes: '' };
  const db = fakeDb({ rows: { 'pov iphone': pov }, examples: { 'pov iphone': EXAMPLE } });
  assert.ok((await templates.forConcept(db, { conceptName: 'POV iPhone', playbookName: 'POV iPhone' }, { get: meta })).reference, 'same name: one lookup');
  assert.ok((await templates.forConcept(db, { conceptName: 'POV iPhone', playbookName: 'Something Else' }, { get: meta })).reference, 'no template under the Playbook name: its own');
  const off = fakeDb({ rows: { 'concrete flat-lay drop': { ...CONCRETE, is_on: false } }, examples: { 'concrete flat-lay drop': EXAMPLE } });
  assert.deepEqual(await templates.forConcept(off, { conceptName: 'Concrete Drop', playbookName: 'Concrete Flat-Lay Drop' }, { get: meta }), {});
  assert.deepEqual(await templates.forConcept(fakeDb({}), { conceptName: 'Rug Drop', assetId: 'x' }), {}, 'no template, no concept id: nothing');
});

test('jobs carry their Playbook concept; Redo and Song & hook look it up', () => {
  const routes = read('src', 'routes', 'aiCloud.js');
  assert.match(routes, /LEFT JOIN proven_winners pw ON pw\.id = s\.proven_winner_id/);
  assert.match(routes, /\.\.\.\(playbookConcept \? \{ playbook_concept: playbookConcept \} : \{\}\)/);
  assert.equal((routes.match(/templateFor\(prev\.brief\.cloud, assetOf\(prev\)(, typeOfJob\(prev\))?(, formatOfJob\(prev\))?\)/g) || []).length, 4); // v2.5.9: + its product type; v2.6.8: + Retry; v2.8.1: + Generate New Version
});

test('Concrete Drop\'s template is on from this release (under its Playbook name; off stays off)', () => {
  const schema = read('db', 'schema.sql');
  const seed = schema.slice(schema.indexOf('-- v2.5.7 (WNDRR, 11 Dec 2026'), schema.indexOf('-- Approved Ad Matching concepts'));
  assert.match(seed, /INSERT INTO concept_templates \(concept_key, concept_name, is_on\)\nSELECT DISTINCT ON \(lower\(btrim\(name\)\)\) lower\(btrim\(name\)\), btrim\(name\), true FROM proven_winners/);
  assert.match(seed, /'concrete drop', 'concrete flat-lay drop'/);
  assert.match(seed, /ON CONFLICT \(concept_key\) DO NOTHING;/);
  assert.doesNotMatch(seed, /\bUPDATE\b|DELETE FROM|DROP (TABLE|COLUMN)|TRUNCATE/);
  assert.ok(schema.indexOf('-- v2.5.7 (WNDRR') < schema.indexOf('-- Approved Ad Matching concepts'));
});

test('version 2.5.7 and its docs', () => {
  assert.ok(require('../package.json').version >= '2.5.7');
  const entry = require('../version-history.json').entries.find((e) => e.version === '2.5.7');
  assert.ok(entry && entry.changes.length >= 3);
  assert.match(read('docs', 'ai-ads-builder.md'), /## Concrete Drop edit template \(v2\.5\.7\)/);
});
