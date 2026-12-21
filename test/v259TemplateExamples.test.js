// v2.5.9 (WNDRR, 14 Dec 2026): "depending on the product type (t-shirt, sweat etc.) the flatlay drop videos are slightly off. The havok
// rugby sweat is different which is why I had to show a t-shirt one to compare it". An edit template can have a different example per
// product type (concept_template_examples): a product of that type copies that ad; every other type copies the Playbook example.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const templates = require('../src/lib/conceptTemplates');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

const HAVOK = { meta_ad_id: '120251219747040754', meta_creative_id: 'c-havok', link: null, ad_name: '#298 HAVOK RUGBY SWEATS' };
const NIMBUS = { id: 9, concept_template_id: 4, meta_ad_id: '120254650790920754', meta_creative_id: 'c-nimbus', ad_name: '#344 NIMBUS HEAVY WEIGHT TEES', product_types: ['BOX FIT TEES', 'HEAVY WEIGHT TEES'], template: null, source_key: null };
const meta = async (p) => {
  if (p === '/c-havok') return { status: 200, data: { video_id: 'v-havok' } };
  if (p === '/c-nimbus') return { status: 200, data: { video_id: 'v-nimbus' } };
  if (p === '/v-havok') return { status: 200, data: { source: 'https://video.fbcdn.net/havok.mp4', format: [{ width: 1080, height: 1920 }] } };
  if (p === '/v-nimbus') return { status: 200, data: { source: 'https://video.fbcdn.net/nimbus.mp4', format: [{ width: 720, height: 1280 }] } };
  return { status: 404, data: {} };
};
const CONCRETE = { id: 4, concept_name: 'Concrete Flat-Lay Drop', is_on: true, template: null, team_notes: '' };
const fakeDb = ({ row = CONCRETE, examples = [NIMBUS] } = {}, seen = []) => ({
  query: async (sql, params = []) => {
    seen.push(sql.replace(/\s+/g, ' ').trim().slice(0, 60));
    if (/FROM concept_templates WHERE concept_key/.test(sql)) return { rows: row ? [row] : [] };
    if (/FROM concept_template_examples WHERE concept_template_id = \$1 ORDER BY id/.test(sql)) return { rows: examples.filter((e) => e.concept_template_id === params[0]) };
    if (/FROM proven_winners pw JOIN reference_library/.test(sql)) return { rows: [HAVOK] };
    throw new Error(`unexpected query: ${sql.slice(0, 60)}`);
  },
});

test('a tee copies the tee example; a sweat, or a product with no type, copies the Playbook example', async () => {
  const tee = await templates.forJob(fakeDb(), 'Concrete Flat-Lay Drop', { get: meta }, 'Box Fit Tees');
  assert.deepEqual(tee.reference, { key: 'meta:120254650790920754', name: '#344 NIMBUS HEAVY WEIGHT TEES', url: 'https://video.fbcdn.net/nimbus.mp4' });
  assert.equal(tee.template, undefined, 'not studied yet: the video maker studies it');
  const sweat = await templates.forJob(fakeDb(), 'Concrete Flat-Lay Drop', { get: meta }, 'SWEATS');
  assert.equal(sweat.reference.key, 'meta:120251219747040754');
  const seen = [];
  const none = await templates.forJob(fakeDb({}, seen), 'Concrete Flat-Lay Drop', { get: meta });
  assert.equal(none.reference.key, 'meta:120251219747040754');
  assert.ok(!seen.some((q) => /concept_template_examples/.test(q)), 'no product type: the examples are not looked at');
});

test('the tee example\'s own template is used once it\'s studied from that ad', async () => {
  const studied = { ...NIMBUS, template: { version: 1, key: 'meta:120254650790920754', shots: [] }, source_key: 'meta:120254650790920754' };
  const out = await templates.forJob(fakeDb({ examples: [studied] }), 'Concrete Flat-Lay Drop', { get: meta }, 'HEAVY WEIGHT TEES');
  assert.equal(out.template.key, 'meta:120254650790920754');
  const old = await templates.forJob(fakeDb({ examples: [{ ...studied, source_key: 'meta:1' }] }), 'Concrete Flat-Lay Drop', { get: meta }, 'HEAVY WEIGHT TEES');
  assert.equal(old.template, undefined, 'studied from another ad: studied again');
});

test('the product type is only found when the template has examples, and a failing tee video falls back to the Playbook example', async () => {
  let asked = 0;
  const find = async () => { asked++; return 'BOX FIT TEES'; };
  await templates.forJob(fakeDb({ examples: [] }), 'Concrete Flat-Lay Drop', { get: meta }, find);
  assert.equal(asked, 0, 'no examples: the stock system is not asked');
  assert.equal((await templates.forJob(fakeDb(), 'Concrete Flat-Lay Drop', { get: meta }, find)).reference.key, 'meta:120254650790920754');
  assert.equal(asked, 1);
  const broken = await templates.forJob(fakeDb({ examples: [{ ...NIMBUS, meta_creative_id: 'c-gone' }] }), 'Concrete Flat-Lay Drop', { get: meta }, 'BOX FIT TEES');
  assert.equal(broken.reference.key, 'meta:120251219747040754');
  const failing = await templates.forJob(fakeDb(), 'Concrete Flat-Lay Drop', { get: meta }, async () => { throw new Error('stock down'); });
  assert.equal(failing.reference.key, 'meta:120251219747040754', 'type unknown: the Playbook example');
});

test('a "Concrete Drop" job passes its product type through to the Playbook concept\'s template', async () => {
  const db = fakeDb();
  const out = await templates.forConcept(db, { conceptName: 'Concrete Drop', playbookName: 'Concrete Flat-Lay Drop', productType: 'BOX FIT TEES' }, { get: meta });
  assert.equal(out.reference.key, 'meta:120254650790920754');
});

test('an ad id from what was pasted', () => {
  assert.equal(templates.adIdFrom('120254650790920754'), '120254650790920754');
  assert.equal(templates.adIdFrom(' https://adsmanager.facebook.com/adsmanager/manage/ads?act=2336887073101033&selected_ad_ids=120254650790920754&nav=x '), '120254650790920754');
  assert.equal(templates.adIdFrom('https://adsmanager.facebook.com/adsmanager/manage/ads?act=2336887073101033'), '', 'the ad account is not an ad');
  assert.equal(templates.adIdFrom('the nimbus one'), '');
});

test('saving: a study of a product type example is kept with that example', async () => {
  const calls = [];
  const db = { query: async (sql, params) => { calls.push(sql.replace(/\s+/g, ' ')); if (/SELECT id FROM concept_templates/.test(sql)) return { rows: [{ id: 4 }] }; if (/UPDATE concept_template_examples/.test(sql)) return { rows: params[2] === 'meta:120254650790920754' ? [{ id: 9 }] : [] }; if (/FROM proven_winners pw JOIN reference_library/.test(sql)) return { rows: [HAVOK] }; return { rows: [] }; } };
  const t = { version: 1, key: 'meta:120254650790920754', name: 'n', shots: [{ seconds: 1.5 }, { seconds: 3.4 }] };
  assert.ok(await templates.saveBuilt(db, 'Concrete Flat-Lay Drop', t));
  assert.ok(!calls.some((q) => /UPDATE concept_templates SET template/.test(q)), 'the Playbook template is left alone');
  calls.length = 0;
  assert.ok(await templates.saveBuilt(db, 'Concrete Flat-Lay Drop', { ...t, key: 'meta:120251219747040754' }));
  assert.ok(calls.some((q) => /UPDATE concept_templates SET template/.test(q)), 'the Playbook example\'s study goes on the template');
  // v3.0.2: a study of some other ad (Concrete Zoom's, sent under Concrete Drop by an older video maker) never replaces the template
  calls.length = 0;
  assert.equal(await templates.saveBuilt(db, 'Concrete Flat-Lay Drop', { ...t, key: 'meta:120244314325610754' }), null);
  assert.ok(!calls.some((q) => /UPDATE concept_templates SET template/.test(q)), 'another ad\'s study is not kept');
  const off = { query: async () => ({ rows: [] }) };
  assert.equal(await templates.saveBuilt(off, 'Concrete Flat-Lay Drop', t), null, 'off or missing: not saved');
});

test('Settings: a bad product type or ad is refused before anything changes', async () => {
  const db = { query: async () => { throw new Error('nothing should be written'); } };
  await assert.rejects(templates.addTypeExample(db, 4, { product_type: 'SOCKS', meta_ad: '120254650790920754' }), /product type from the list/);
  await assert.rejects(templates.addTypeExample(db, 4, { product_type: 'BOX FIT TEES', meta_ad: 'nimbus' }), /Meta ad's ID/);
});

test('the table, and Concrete Drop\'s tees seeded once with the Nimbus ad', () => {
  const schema = read('db', 'schema.sql');
  const at = schema.indexOf('-- v2.5.9: an edit template\'s examples per product type');
  const block = schema.slice(at, schema.indexOf('-- v2.6.0 (WNDRR', at)); // v3.0.2 seeds Concrete Zoom's own examples further down
  assert.match(block, /CREATE TABLE IF NOT EXISTS concept_template_examples \(/);
  assert.match(block, /concept_template_id INTEGER NOT NULL REFERENCES concept_templates\(id\) ON DELETE CASCADE/);
  assert.match(block, /UNIQUE \(concept_template_id, meta_ad_id\)/);
  assert.match(block, /'120254650790920754'/);
  for (const t of ['BOX FIT TEES', 'HEAVY WEIGHT TEES', 'BASE FIT TEES', 'REGULAR FIT TEES', 'CUSTOM FIT TEES', 'VINTAGE FIT TEES', 'CLUB TEES']) assert.ok(block.includes(`'${t}'`), t);
  assert.ok(!/'SWEATS'/.test(block), 'sweats keep the Playbook example');
  assert.match(block, /AND NOT t\.type_examples_seeded/);
  assert.match(block, /UPDATE concept_templates SET type_examples_seeded = true/);
  assert.doesNotMatch(block, /DELETE FROM|DROP (TABLE|COLUMN)|TRUNCATE/);
});

test('jobs carry their product type; Redo and Song & hook copy the same example', () => {
  const routes = read('src', 'routes', 'aiCloud.js');
  assert.match(routes, /templateFor\(\{ concept_name: concept\.concept_name, playbook_concept: playbookConcept, product_name: productName \}, null, typeOf(, null, format)?\)/);
  assert.match(routes, /if \(typeOf\.found\) brief\.cloud\.product_type = typeOf\.found;/);
  assert.equal((routes.match(/templateFor\(prev\.brief\.cloud, assetOf\(prev\), typeOfJob\(prev\), formatOfJob\(prev\)\)/g) || []).length, 4); // v2.6.8: + Retry; v2.8.1: + Generate New Version
  const api = read('src', 'routes', 'conceptTemplates.js');
  assert.match(api, /router\.post\('\/:id\(\\\\d\+\)\/examples'/);
  assert.match(api, /router\.delete\('\/:id\(\\\\d\+\)\/examples\/:exampleId\(\\\\d\+\)'/);
  const ui = read('public', 'app.js');
  for (const fn of ['ctpTypeExamples', 'ctpAddType', 'ctpRemoveType', 'ctpRestudyType']) assert.match(ui, new RegExp(`function ${fn}\\(`));
});

test('version 2.5.9 and its docs', () => {
  assert.ok(require('../package.json').version >= '2.5.9');
  const entry = require('../version-history.json').entries.find((e) => e.version === '2.5.9');
  assert.ok(entry && entry.changes.length >= 2);
  assert.match(read('docs', 'ai-ads-builder.md'), /## A different example per product type \(v2\.5\.9\)/);
});
