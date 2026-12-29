// v3.1.1 (WNDRR, 29 Dec 2026: "all the training we did in the upcoming drops, needs to be the same as the AI ads builder ... i dont think it has has it?
// i keep asking it to change the song and it wont"): ads from uploaded clips get everything the team has taught the AI, and a note asking for
// another song is told every song the ad has had.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ut = require('../src/lib/uploadTraining');
const cu = require('../src/lib/clipUploads');
const { songsHad } = require('../src/lib/songsHad');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const BASE = '/WNDRR/AI ADS BUILDER';
const noStock = { configured: () => false };

// ---------- What kind of product it is ----------
test('the product type comes from the name typed', () => {
  const types = {
    'Collective Trackshort': 'SHORTS', 'Nimbus Heavy Weight Tee': 'HEAVY WEIGHT TEES', 'channel panel box fit tee': 'BOX FIT TEES', 'Some T-Shirt': 'REGULAR FIT TEES',
    'Short sleeve tee': 'REGULAR FIT TEES', 'Hooded work jacket': 'OUTERWEAR', 'Five Point 1/4 Zip': 'SWEATS', 'Stream hoodie': 'SWEATS', 'Havok trackpants': 'TRACKPANTS',
    'Bronco jeans': 'PANTS', 'Rodeo Cap, black': 'ACCESSORIES', 'Vintage tee': 'VINTAGE FIT TEES', 'Work shirt': 'SHIRTS',
  };
  for (const [name, type] of Object.entries(types)) assert.equal(ut.typeFromWords(name), type, name);
  for (const name of ['Channel Panel', '', null, undefined, 'random']) assert.equal(ut.typeFromWords(name), null);
});

test("the stock system's own type wins, and a slow or broken stock system only costs that", async () => {
  const catalogue = new Map([
    ['A', { productName: 'CHANNEL PANEL BOX FIT TEE', category: 'BOX FIT TEES' }], ['B', { productName: 'CHANNEL PANEL BOX FIT TEE', category: 'BOX FIT TEES' }],
    ['C', { productName: 'FLOW TEE', category: 'CUSTOM FIT TEES' }], ['D', { productName: 'FLOW SHORT', category: 'SHORTS' }], ['E', { productName: null, category: 'SHORTS' }],
  ]);
  assert.equal(ut.typeFromStock('Channel Panel', catalogue), 'BOX FIT TEES');
  assert.equal(ut.typeFromStock('Flow Tees', catalogue), 'CUSTOM FIT TEES');
  assert.equal(ut.typeFromStock('Flow', catalogue), null, 'two kinds of product have that name');
  assert.equal(ut.typeFromStock('', catalogue), null);
  assert.equal(await ut.typeOf('Flow tee', { stock: { configured: () => true, getStyleCatalogue: async () => catalogue } }), 'CUSTOM FIT TEES');
  assert.equal(await ut.typeOf('Flow tee', { stock: { configured: () => true, getStyleCatalogue: async () => { throw new Error('down'); } } }), 'REGULAR FIT TEES');
  assert.equal(await ut.typeOf('Flow tee', { stock: { configured: () => true, getStyleCatalogue: () => new Promise(() => {}) }, waitMs: 5 }), 'REGULAR FIT TEES');
});

// ---------- What an ad gets ----------
// a stand-in database: nothing kept but the edit styles that are on
const db = (names = [], templates = {}) => ({
  query: async (sql) => {
    if (/SELECT concept_name FROM concept_templates WHERE is_on/.test(sql)) return { rows: names.map((concept_name) => ({ concept_name })), rowCount: names.length };
    return { rows: templates.rows || [], rowCount: 0 };
  },
});
const seen = [];
const templateFor = async (c, assetId, productType) => { seen.push({ c, assetId, productType }); return { template: { name: `${c.concept_name} example` }, template_notes: 'Hold the drop' }; };

test('an ad with a style gets its template for that product type, the lessons, the font and the zoom rule', async () => {
  seen.length = 0;
  const t = await ut.trainingFor(db(), { style: 'Concrete Flat-Lay Drop', productName: 'Collective Trackshort', templateFor, stock: noStock });
  assert.deepEqual(seen, [{ c: { concept_name: 'Concrete Flat-Lay Drop', playbook_concept: 'Concrete Flat-Lay Drop', product_name: 'Collective Trackshort' }, assetId: null, productType: 'SHORTS' }]);
  assert.equal(t.product_type, 'SHORTS');
  assert.equal(t.playbook_concept, 'Concrete Flat-Lay Drop');
  assert.equal(t.template_notes, 'Hold the drop');
  assert.ok(Array.isArray(t.lessons) && t.text_font && t.text_weight);
  assert.equal(t.zoom.zoomed, 1, 'bottoms are always the zoomed-in version');
});

test('everything createProductJob gives a product ad, an uploaded one gets too', () => {
  const src = read('src/routes/aiCloud.js');
  const job = src.slice(src.indexOf('async function createProductJob'), src.indexOf("INSERT INTO ai_builder_jobs", src.indexOf('async function createProductJob')));
  for (const key of ['lessons', 'playbook_concept', 'product_type', 'text_font', 'text_weight', 'zoom']) assert.ok(job.includes(key), `${key} is still what a product ad gets`);
  const lib = read('src/lib/uploadTraining.js');
  for (const key of ['lessons', 'playbook_concept', 'product_type', 'text_font', 'text_weight', 'zoom', 'proven_hooks', '...template']) assert.ok(lib.includes(key), key);
});

// ---------- Let the AI pick ----------
test('the styles to pick from are the ones switched on, each with how it goes; Concrete Drop and Zoom are one', async () => {
  const c = await ut.styleChoices(db(['Concrete Flat-Lay Drop', 'Concrete Zoom', 'In the Wild', 'Rug Drop']), 'Nimbus tee');
  assert.deepEqual(c.map((x) => x.name), ['Concrete Flat-Lay Drop', 'In the Wild', 'Rug Drop']);
  assert.match(c[0].filmed, /Either each colour is dropped[\s\S]*Or no drop/);
  const only = await ut.styleChoices(db(['Concrete Zoom']), 'x');
  assert.match(only[0].filmed, /^no drop/);
  assert.deepEqual(await ut.styleChoices(db([]), 'x'), []);
});

const jobOf = (cloudMore = {}) => ({
  id: 9,
  brief: cu.briefFor({
    base: BASE, footagePath: `${BASE}/1. FOOTAGE IN/x`, setId: 12, clipCount: 3, kind: cu.kindOf('ugc'), name: 'Nimbus tee', style: '', hook: 'Summer sorted', musicPaths: ['/m.mp3'],
    notes: 'Start on the logo', training: { lessons: ['general'], style_choices: [{ name: 'Rug Drop' }, { name: 'In the Wild' }], ...cloudMore },
  }),
});

test('once a style is picked from the clips, the ad is the same as if it had been picked on the page', async () => {
  const picked = await ut.pickedFor(db(), jobOf(), { style: 'Rug Drop', why: ' dropped  on a rug ', base: BASE, templateFor, stock: noStock });
  const c = picked.cloud;
  assert.equal(c.concept_name, 'Rug Drop');
  assert.equal(c.format_hint, 'rug drop');
  assert.match(c.output_root, /\/NIMBUS TEE\/RUG DROP$/);
  assert.deepEqual(c.ai_picked, { style: 'Rug Drop', why: 'dropped on a rug' });
  assert.equal(c.style_choices, undefined);
  assert.equal(c.template.name, 'Rug Drop example');
  assert.deepEqual([c.hook, c.music_paths, c.upload_set, c.clip_count, picked.notes], ['Summer sorted', ['/m.mp3'], 12, 3, 'Start on the logo'], 'what the person asked for stays');
  assert.deepEqual([picked.team_concepts[0].concept_name, picked.team_concepts[0].execution, picked.team_concepts[0].hooks], ['Rug Drop', null, ['Summer sorted']]);
  // against one made with the style picked on the page
  const page = cu.briefFor({
    base: BASE, footagePath: `${BASE}/1. FOOTAGE IN/x`, setId: 12, clipCount: 3, kind: cu.kindOf('ugc'), name: 'Nimbus tee', style: 'Rug Drop', hook: 'Summer sorted', musicPaths: ['/m.mp3'],
    notes: 'Start on the logo', training: await ut.trainingFor(db(), { style: 'Rug Drop', productName: 'Nimbus tee', hook: 'Summer sorted', templateFor, stock: noStock }),
  });
  const { ai_picked: _a, ...same } = c;
  assert.deepEqual(same, page.cloud);
  assert.deepEqual(picked.team_concepts, page.team_concepts);
});

test('none fits, a lost answer, and a style that was never offered', async () => {
  const args = { base: BASE, templateFor, stock: noStock };
  const none = await ut.pickedFor(db(), jobOf(), { ...args, style: null, why: 'all studio shots' });
  assert.equal(none.cloud.concept_name, cu.AI_PICK);
  assert.deepEqual([none.cloud.ai_picked, none.cloud.style_choices], [{ style: null, why: 'all studio shots' }, undefined]);
  const once = await ut.pickedFor(db(), jobOf(), { ...args, style: 'Rug Drop' });
  assert.equal(await ut.pickedFor(db(), { id: 9, brief: once }, { ...args, style: 'Rug Drop' }), once, 'asked again: the same brief');
  assert.equal(await ut.pickedFor(db(), { id: 9, brief: once }, { ...args, style: 'In the Wild' }), null);
  assert.equal(await ut.pickedFor(db(), jobOf(), { ...args, style: 'Styling' }), null);
  assert.equal(await ut.pickedFor(db(), { id: 1, brief: { cloud: { concept_name: 'Rug Drop' } } }, { ...args, style: 'Rug Drop' }), null, "a drop's own ad is never changed");
});

test('only the video maker making the ad can set its style, and the page never sees the working parts', () => {
  const at = read('src/routes/aiBuilder.js');
  const route = at.slice(at.indexOf("machineRouter.post('/jobs/:id/style'"), at.indexOf("machineRouter.post('/jobs/:id/finish'"));
  assert.match(route, /const job = await machineJob\(req, res\);\s+if \(!job\) return;/);
  const ai = read('src/routes/aiCloud.js');
  for (const k of ['songs_had', 'style_choices', 'proven_hooks']) assert.match(ai.match(/BRIEF_FOR_VIDEO_MAKER = \[[^\]]*\]/)[0], new RegExp(`'${k}'`));
  assert.match(ai, /upload_set \? \(\) => uploadTraining\.typeOf\(/, 'an older upload made again gets its product type too');
});

// ---------- Change the song ----------
test('a note is told every song the ad has had, once each', async () => {
  const rows = [{ song: { reference: 'meta:1202443' } }, { song: { library: 7 } }, { song: { reference: 'meta:1202443' } }, { song: { dropbox: '/a.mp3', name: 'A' } }, { song: { library: 'x' } }, { song: null }];
  let asked;
  const had = await songsHad({ query: async (sql, p) => { asked = { sql, p }; return { rows }; } }, 109);
  assert.deepEqual(had, [{ reference: 'meta:1202443' }, { library: 7 }, { dropbox: '/a.mp3', name: 'A' }]);
  assert.deepEqual(asked.p, [109]);
  for (const from of ['feedback', 'regen_of', 'remake']) assert.match(asked.sql, new RegExp(`'${from}'->>'from_job_id'`));
  const ai = read('src/routes/aiCloud.js');
  assert.match(ai.slice(ai.indexOf("router.post('/redo'"), ai.indexOf("router.post('/remake'")), /songs_had: await songsHad\(pool, prev\.id\)/);
  assert.match(ai.slice(ai.indexOf("router.post('/regenerate'")), /if \(instructions\) plan\.brief\.cloud\.songs_had = await songsHad\(pool, prev\.id\)/);
});
