// v3.0.2 (WNDRR, 21 Dec 2026, Sheridan): Concrete Drop has two formats. Format 1, Concrete Drop (each colour dropped onto the concrete: tees
// and most hoodies); Format 2, Concrete Zoom (no drop, laid flat, the camera pushes in: jackets/outerwear and shorts/bottoms, now and again
// tops). A Concrete Drop job carries both, the usual one for the product first; the video maker follows the one the footage was filmed for.
// And the hook text sits in the middle of the video.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const templates = require('../src/lib/conceptTemplates');
const cloud = require('../src/lib/aiCloud');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

const HAVOK = { meta_ad_id: '120251219747040754', meta_creative_id: 'c-havok', link: null, ad_name: '#298 HAVOK RUGBY SWEATS' };
const STXLLER = { meta_ad_id: '120244314325610754', meta_creative_id: '962223963215629', link: null, ad_name: '#270 STXLLER HOODED WORK JACKET' };
const NIMBUS = { id: 1, concept_template_id: 4, meta_ad_id: '120254650790920754', meta_creative_id: 'c-nimbus', ad_name: '#344 NIMBUS', product_types: ['BOX FIT TEES'], template: null, source_key: null };
const FIVE = { id: 2, concept_template_id: 200, meta_ad_id: '120252158438670754', meta_creative_id: 'c-five', ad_name: '#317 FIVE POINT 1/4 ZIP', product_types: ['SWEATS'], template: null, source_key: null };
const DROP_ROW = { id: 4, concept_name: 'Concrete Flat-Lay Drop', is_on: true, template: null, team_notes: '' };
const ZOOM_ROW = {
  id: 200, concept_name: 'Concrete Zoom', is_on: true, template: null, team_notes: 'Format 2: no drop.',
  backup_video: '/Brendan Olver/KOH Industries/WNDRR/META ADS/2026/3. MARCH/DEL. 2/VIDEO/stxller_jacket_fl.mov', backup_for: 'meta:120244314325610754',
};
const meta = async (p) => {
  const m = /^\/(c|v)-(\w+)$/.exec(p);
  if (!m) return { status: 404, data: {} };
  return m[1] === 'c' ? { status: 200, data: { video_id: `v-${m[2]}` } } : { status: 200, data: { source: `https://video.fbcdn.net/${m[2]}.mp4`, format: [{ width: 360, height: 640 }] } };
};
const fakeDb = ({ zoom = ZOOM_ROW, drop = DROP_ROW } = {}) => ({
  query: async (sql, params = []) => {
    if (/FROM concept_templates WHERE concept_key = ANY/.test(sql)) return { rows: drop && drop.is_on ? [{ concept_name: drop.concept_name }] : [] };
    if (/FROM concept_templates WHERE concept_key = \$1/.test(sql)) {
      if (params[0] === 'concrete zoom') return { rows: zoom ? [zoom] : [] };
      if (params[0] === 'concrete flat-lay drop') return { rows: drop ? [drop] : [] };
      return { rows: [] };
    }
    if (/FROM concept_template_examples WHERE concept_template_id = \$1/.test(sql)) return { rows: [NIMBUS, FIVE].filter((e) => e.concept_template_id === params[0]) };
    if (/FROM proven_winners pw JOIN reference_library/.test(sql)) return { rows: [params[0] === 'concrete zoom' ? STXLLER : HAVOK] };
    throw new Error(`unexpected query: ${sql.slice(0, 80)}`);
  },
});
const job = (extra) => templates.forConcept(fakeDb(), { conceptName: 'Concrete Drop', playbookName: 'Concrete Flat-Lay Drop', ...extra }, { get: meta });

test('a jacket or bottoms is a Concrete Zoom first; a tee a Concrete Drop; each carries the other format', async () => {
  const jacket = await job({ productType: 'OUTERWEAR', productName: 'STXLLER HOODED WORK JACKET' });
  assert.equal(jacket.template_format, 'Concrete Zoom');
  assert.equal(jacket.template_concept, 'Concrete Zoom', 'its study is saved under Concrete Zoom');
  assert.deepEqual(jacket.reference, { key: 'meta:120244314325610754', name: '#270 STXLLER HOODED WORK JACKET', dropbox: ZOOM_ROW.backup_video }, "the team's full-size copy");
  assert.equal(jacket.template_notes, 'Format 2: no drop.');
  assert.match(jacket.template_filmed, /no drop/);
  assert.equal(jacket.template_other.format, 'Concrete Drop');
  assert.equal(jacket.template_other.template_concept, 'Concrete Flat-Lay Drop');
  assert.equal(jacket.template_other.reference.key, 'meta:120251219747040754');
  assert.match(jacket.template_other.template_filmed, /dropped/);
  for (const type of ['SHORTS', 'PANTS', 'TRACKPANTS']) assert.equal((await job({ productType: type })).template_format, 'Concrete Zoom', type);

  const tee = await job({ productType: 'BOX FIT TEES' });
  assert.equal(tee.template_format, 'Concrete Drop');
  assert.equal(tee.reference.key, 'meta:120254650790920754', 'the tee example still');
  assert.equal(tee.template_other.format, 'Concrete Zoom');
  assert.equal(tee.template_other.reference.key, 'meta:120244314325610754');
});

test('a sweat is a Concrete Drop first, with the Five Point zip as its zoom version', async () => {
  const sweat = await job({ productType: 'SWEATS' });
  assert.equal(sweat.template_format, 'Concrete Drop');
  assert.equal(sweat.reference.key, 'meta:120251219747040754');
  assert.equal(sweat.template_other.reference.key, 'meta:120252158438670754');
});

test('no product type: the name decides (a jacket, shorts), and the stock system is asked once', async () => {
  assert.equal((await job({ productName: 'REAPER PANEL TRACKSHORT' })).template_format, 'Concrete Zoom');
  assert.equal((await job({ productName: 'FORGE HOODED WORK JACKET' })).template_format, 'Concrete Zoom');
  assert.equal((await job({ productName: 'HAZE HOOD SWEAT' })).template_format, 'Concrete Drop');
  assert.equal((await job({ productType: 'OTHER', productName: 'GLOBE FLEECE JACKET' })).template_format, 'Concrete Zoom');
  let asked = 0;
  const later = async () => { asked += 1; return 'OUTERWEAR'; };
  assert.equal((await job({ productType: later })).template_format, 'Concrete Zoom');
  assert.ok(asked >= 1);
});

test('a Redo or Song & hook stays the format its ad was made as; a product swapped to Concrete Zoom is a Zoom first', async () => {
  assert.equal((await job({ productType: 'BOX FIT TEES', usedFormat: 'Concrete Zoom' })).template_format, 'Concrete Zoom');
  assert.equal((await job({ productType: 'OUTERWEAR', usedFormat: 'Concrete Drop' })).template_format, 'Concrete Drop');
  const swapped = await templates.forConcept(fakeDb(), { conceptName: 'Concrete Zoom', playbookName: 'Concrete Zoom', productType: 'BOX FIT TEES' }, { get: meta });
  assert.equal(swapped.template_format, 'Concrete Zoom');
  assert.equal(swapped.template_other.format, 'Concrete Drop');
});

test('Concrete Zoom off (or missing): a Concrete Drop is just its own template, as before; other concepts are never touched', async () => {
  const off = await templates.forConcept(fakeDb({ zoom: { ...ZOOM_ROW, is_on: false } }), { conceptName: 'Concrete Drop', playbookName: 'Concrete Flat-Lay Drop', productType: 'OUTERWEAR' }, { get: meta });
  assert.equal(off.template_format, undefined);
  assert.equal(off.template_other, undefined);
  assert.equal(off.reference.key, 'meta:120251219747040754');
  const none = await templates.forConcept(fakeDb({ zoom: null }), { conceptName: 'Concrete Drop', playbookName: 'Concrete Flat-Lay Drop', productType: 'OUTERWEAR' }, { get: meta });
  assert.equal(none.template_other, undefined);
  const seen = [];
  const db = { query: async (sql) => { seen.push(sql); return { rows: [] }; } };
  await templates.forConcept(db, { conceptName: 'Rug Drop', playbookName: 'Rug Drop', productType: 'OUTERWEAR' }, { get: meta });
  assert.ok(!seen.some((q) => /concrete/i.test(q) || /ANY\(\$1\)/.test(q)), 'Rug Drop never looks at the Concrete formats');
});

test('one format that can\'t be used (its video fails): the other is sent alone', async () => {
  const broken = async (p) => (p === '/962223963215629' ? { status: 500, data: {} } : meta(p));
  const db = fakeDb({ zoom: { ...ZOOM_ROW, backup_video: null } });
  const jacket = await templates.forConcept(db, { conceptName: 'Concrete Drop', playbookName: 'Concrete Flat-Lay Drop', productType: 'OUTERWEAR' }, { get: broken });
  assert.equal(jacket.template_format, 'Concrete Drop');
  assert.equal(jacket.template_other, undefined);
});

test('the seed: Concrete Zoom added once, swap-only, its template on with the Dropbox copy, the Five Point zip for sweats, and the text lesson', () => {
  const schema = read('db', 'schema.sql');
  const from = schema.indexOf('-- v3.0.2 (WNDRR, 21 Dec 2026');
  const block = schema.slice(from, schema.indexOf('END $$;', from)); // its own block: later releases add theirs after it
  assert.match(block, /change_key = 'v302-concrete-zoom'/);
  assert.match(block, /INSERT INTO app_one_time_changes \(change_key\) VALUES \('v302-concrete-zoom'\)/);
  assert.match(block, /VALUES \('Concrete Zoom',[\s\S]+?, false, 'video', 'tested_proven', ref_id, 'Shez'\)/, 'Inactive: only ever a swap');
  assert.match(block, /'120244314325610754', '962223963215629'/);
  assert.match(block, /VALUES \('concrete zoom', 'Concrete Zoom', true,/);
  assert.match(block, /stxller_jacket_fl\.mov'/);
  assert.match(block, /'meta:120244314325610754'/);
  assert.match(block, /'120252158438670754', '1832965681014736'[\s\S]+?ARRAY\['SWEATS'\]/);
  assert.match(block, /The hook text sits in the middle of the video/);
  assert.match(block, /ON CONFLICT \(concept_key\) DO NOTHING/);
  assert.doesNotMatch(block, /DELETE FROM|DROP (TABLE|COLUMN)|TRUNCATE|UPDATE /);
});

test('hook text: an ad made with Auto keeps it on its recipe; the edit window says new ads sit in the middle', () => {
  assert.equal(cloud.cleanRecipe({ shots: [3, 1, 7], song: { library: 12 }, text_position: 'auto' }).text_position, 'auto');
  assert.equal(cloud.cleanRecipe({ shots: [3, 1, 7], song: { library: 12 }, text_position: 'middle' }).text_position, 'middle');
  assert.match(read('public', 'adsWorkspace.js'), /new ads sit in the middle/);
});

test('Concrete Zoom is Shez\'s, like Concrete Drop', () => {
  const { autoAssignee } = require('../src/lib/dropAssign');
  assert.equal(autoAssignee({ concept_name: 'Concrete Zoom', format: 'video' }), 'Shez');
});
