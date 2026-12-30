// v3.3.0 (WNDRR, 30 Dec 2026: "ADS BUILDER NEEDS WORK, I FOUND IT WAS JUST EASIER TO DO IT IN THIS CHAT ... LOOK THROUGH THE SESSIONS AND TRY MAKE THE
// IMPROVEMENTS ON THE AI ADS BUILDER SECTION"): clips of different kinds cut together the way the ads made by hand were, several different videos from
// one set of clips, and never the same song or words twice.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const cu = require('../src/lib/clipUploads');
const cloud = require('../src/lib/aiCloud');
const ut = require('../src/lib/uploadTraining');
const fresh = require('../src/lib/freshAd');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const BASE = '/WNDRR';
const core = cu.KINDS[0];

// ---------- What the video maker is told ----------
const brief = (more = {}) => cu.briefFor({ base: BASE, footagePath: `${BASE}/f`, setId: 12, clipCount: 9, kind: core, name: 'Reaper Carpenter Short', style: cu.MIXED, hook: '', musicPaths: [], notes: '', training: {}, ...more });
test('a mixed edit is asked for as one, and only the later videos carry a number', () => {
  const b = brief();
  assert.equal(b.cloud.mixed, true);
  assert.equal(b.cloud.concept_name, 'Mixed Edit');
  assert.equal('take' in b.cloud, false);
  assert.equal(brief({ take: 3 }).cloud.take, 3);
  assert.equal('mixed' in brief({ style: 'Rug Drop' }).cloud, false);
  assert.equal('mixed' in brief({ style: '' }).cloud, false, 'left to the AI: the video maker decides once it has seen the clips');
});

test('how many videos: 1 to 5, and anything else is 1', () => {
  assert.deepEqual([1, 3, 5, 9, 0, -2, '4', null, 'x', undefined].map(cu.takesOf), [1, 3, 5, 5, 1, 1, 4, 1, 1, 1]);
});

test('a mixed edit has no edit template to look up, just the lessons and the kind of product', async () => {
  const db = { query: async () => ({ rows: [{ lesson: 'No text at the end', concept_name: null }], rowCount: 1 }) };
  const t = await ut.trainingFor(db, { style: cu.MIXED, productName: 'Reaper Carpenter Short', stock: { configured: () => false }, templateFor: () => { throw new Error('not for a mix'); } });
  assert.equal(t.product_type, 'SHORTS');
  assert.equal(t.lessons.length, 1);
});

// ---------- How a mixed edit was made is kept with it ----------
const frame = { zoom: 1.5, x: 0.52, y: 0.4, push: 1.05, flip: true };
const recipe = {
  footage_key: 'k', settings: 'format: 9:16', shots: [1, 2, 3], shot_seconds: [0.9, 1.1, 1.3], hook_shots: 2, song: { library: 7, start: 12.345 },
  framing: [frame, null, { zoom: 9, x: 0, y: 0, push: 1 }], ending: { kind: 'logo', seconds: 1.75 }, cuts: 'exact', mixed: true,
};
test('the framing, ending, cuts and place in the song are kept, and a broken frame is as filmed', () => {
  const r = cloud.cleanRecipe(recipe);
  assert.ok(r, 'the recipe is kept');
  assert.deepEqual(r.framing, [frame, null, null]);
  assert.deepEqual(r.ending, { kind: 'logo', seconds: 1.75 });
  assert.equal(r.cuts, 'exact');
  assert.equal(r.mixed, true);
  assert.equal(r.song.start, 12.35);
  assert.deepEqual(cloud.cleanRecipe(r), r, 'the same after a second time through');
});
test("other ads' recipes stay as they were", () => {
  const { framing: _f, ending: _e, cuts: _c, mixed: _m, ...plain } = recipe;
  const r = cloud.cleanRecipe({ ...plain, song: { library: 7 } });
  for (const k of ['framing', 'ending', 'cuts', 'mixed']) assert.equal(k in r, false, k);
  assert.deepEqual(r.song, { library: 7 });
  const odd = cloud.cleanRecipe({ ...recipe, framing: [frame], ending: { kind: 'logo', seconds: 60 }, cuts: 'loose', mixed: 'yes' });
  for (const k of ['framing', 'ending', 'cuts', 'mixed']) assert.equal(k in odd, false, k);
});

// ---------- Different from the ads before it ----------
const answers = (sets) => ({ query: async (sql) => {
  if (/meta_creative_hooks/.test(sql)) return { rows: sets.lines || [] };
  if (/'upload_set' = \$1/.test(sql)) return { rows: sets.others || [] };
  if (/AS song/.test(sql)) return { rows: sets.songs || [] };
  throw new Error(`unexpected: ${sql.slice(0, 60)}`);
} });
const job = (more = {}) => ({ id: 5, brief: { cloud: { upload_set: 12, product_name: 'Reaper Carpenter Short', product_type: 'SHORTS', ...more } } });
const lines = [
  { hook: 'POV: Under $35 for these shorts??', names: 'X_SHORTS_Y', sales: 500 },
  { hook: 'LOVE THE JORT FIT\nBUT HATE WEARING DENIM?', names: '#306_HALO TRACKSHORT_SHORTS_FIT_VIDEO', sales: 400 },
  { hook: 'clean hoodies only', names: '#331_PATRON HOOD_SWEATS_CLEAN', sales: 300 },
  { hook: 'NOT YOUR AVERAGE GRAPHIC TEE', names: '#321_DOOMSDAY_BOX FIT TEES_X', sales: 20 },
];

test('the latest songs, the other videos from the same clips and the best words for that product are handed over, never kept', async () => {
  const given = job({ take: 2 });
  const before = JSON.stringify(given);
  const out = await fresh.handOver(answers({
    lines,
    songs: [{ song: { library: 7, start: 4 } }, { song: { library: 7 } }, { song: { dropbox: '/WNDRR/A.mp3', name: 'A' } }, { song: { nonsense: 1 } }],
    others: [{ take: null, hook: 'Newest one', recipe }, { take: '1', hook: 'Older one', recipe }, { take: '2', hook: 'Its own', recipe }, { take: '3', hook: 'Third', recipe: null }],
  }), given);
  const c = out.brief.cloud;
  assert.deepEqual(c.songs_recent, [{ library: 7 }, { dropbox: '/WNDRR/A.mp3', name: 'A' }]);
  assert.deepEqual(c.other_ads.map((o) => o.hook), ['Newest one', 'Third'], 'the newest of each other video, never its own');
  assert.deepEqual(c.other_ads[0].shots, [1, 2, 3]);
  assert.equal(c.proven_hooks.label, 'SHORTS');
  assert.deepEqual(c.proven_hooks.hooks, [{ hook: 'LOVE THE JORT FIT BUT HATE WEARING DENIM?', sales: 400 }], 'no prices, no other kind of product');
  assert.equal(JSON.stringify(given), before);
});

test('a tee gets the lines off every kind of tee, and with no kind of product known, the best of all', async () => {
  const of = async (type) => (await fresh.bestLines(answers({ lines }), type)).map((l) => l.hook);
  assert.deepEqual(await of('HEAVY WEIGHT TEES'), ['NOT YOUR AVERAGE GRAPHIC TEE']);
  assert.equal((await of(null)).length, 3);
});

test('a hook given, or a style with its own best sellers, is left alone; other ads pass through; a database hiccup costs nothing', async () => {
  assert.equal('proven_hooks' in (await fresh.handOver(answers({ lines }), job({ hook: 'Mine' }))).brief.cloud, false);
  assert.deepEqual((await fresh.handOver(answers({ lines }), job({ proven_hooks: { label: 'RUG DROP', hooks: [] } }))).brief.cloud.proven_hooks, { label: 'RUG DROP', hooks: [] });
  const drop = { id: 1, brief: { cloud: { product_name: 'X' } } };
  assert.equal(await fresh.handOver({ query: () => { throw new Error('not asked'); } }, drop), drop);
  const quiet = console.error;
  console.error = () => {};
  try {
    const out = await fresh.handOver({ query: async () => { throw new Error('down'); } }, job());
    assert.deepEqual(out.brief.cloud, job().brief.cloud);
  } finally { console.error = quiet; }
});

// ---------- The page ----------
const page = read('public', 'clipAds.js');
const route = read('src', 'routes', 'aiUploads.js');
test('several videos are a job each, made in order, and what was given goes on the first', () => {
  const make = route.slice(route.indexOf("router.post('/make'"), route.indexOf("router.post('/another'"));
  assert.match(make, /for \(let take = 1; take <= takes; take \+= 1\)/);
  assert.match(make, /hook: '', musicPaths: \[\]/);
  const machine = read('src', 'routes', 'aiBuilder.js');
  assert.match(machine, /ORDER BY created_at ASC, id ASC LIMIT 1/);
  assert.match(machine, /handOver\(pool, next\)/);
});
test('the ads are listed video by video, and each keeps its own versions', () => {
  const fns = page.slice(page.indexOf('const caSetOf'), page.indexOf('const caPicked'));
  const { caSets, caNameOf } = vm.runInNewContext(`${fns}; ({ caSets, caNameOf })`);
  const j = (id, set, take) => ({ id, folder_name: 'F', brief: { cloud: { upload_set: set, product_name: 'Short', ...(take ? { take } : {}) } } });
  const sets = caSets([j(9, 2, 2), j(8, 2), j(7, 2, 3), j(6, 2, 2), j(5, 1)]);
  assert.deepEqual(JSON.parse(JSON.stringify(sets.map((s) => [s.set, s.take, s.takes, s.jobs.map((x) => x.id)]))), [[2, 1, 3, [8]], [2, 2, 3, [9, 6]], [2, 3, 3, [7]], [1, 1, 1, [5]]]);
  assert.equal(new Set(sets.map((s) => s.id)).size, 4);
  assert.equal(caNameOf(j(9, 2, 2), 3), 'Short · Video 2');
  assert.equal(caNameOf(j(5, 1), 1), 'Short');
});

test("an ad still goes to the video maker when nothing about the earlier ads can be read", async () => {
  const { handOver } = require('../src/lib/freshAd');
  const job = { id: 5, brief: { cloud: { upload_set: 12, product_name: 'Reaper Carpenter Short' } } };
  const silent = console.error; console.error = () => {};
  try { assert.deepEqual((await handOver({ query: async () => { throw new Error('no database'); } }, job)).brief.cloud.upload_set, 12); } finally { console.error = silent; }
  assert.match(require('fs').readFileSync(require('path').join(__dirname, '../src/routes/aiBuilder.js'), 'utf8'), /handOver\(pool, next\)\.catch\(\(\) => next\)/);
});
