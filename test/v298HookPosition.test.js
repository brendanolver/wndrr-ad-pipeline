// v2.9.8 (WNDRR, 18 Dec 2026, Rug Drop / Ambassador Panel Heavy Weight Tee: "move the hook text to the centre", which came back as "The
// engine can't change where the hook text sits on screen"): the View Ads edit window picks where the hook text sits (Auto, Top, Middle,
// Bottom), the ad keeps its spot on its recipe, and the video maker is told it (brief.cloud.text_position).
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const regenerate = require('../src/lib/regenerate');
const cloud = require('../src/lib/aiCloud');
const editChoices = require('../src/lib/editChoices');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const ws = read('public', 'adsWorkspace.js');

const ENGINE = { settings: 'format: rug drop\nsizes: 9x16\nhook clips: 1, 2', footage_key: 'a'.repeat(32) };
const RECIPE = { shots: [3, 1, 7], song: { library: 12 }, text_style: 'bold', pace: 'fast', text_until: 'first shot', lengths: [1, 2, 3] };
const prevJob = (cloudExtra = {}) => ({
  id: 40,
  brief: {
    team_concepts: [{ concept_name: 'Rug Drop', hooks: ['Old hook'] }],
    notes: 'Make it punchy',
    cloud: { concept_name: 'Rug Drop', product_name: 'Stripe Tee', footage_path: '/WNDRR/AI ADS BUILDER/1. FOOTAGE IN/Stripe/Rug Drop', videos: 1, hook: 'Old hook', music_paths: [], ...cloudExtra },
  },
  result: { engine: ENGINE, why: 'Cut to the beat' },
  videos: [],
});
const ad = (extra = {}) => ({ id: 77, hook: 'Old hook', song: 'Song 12', video_number: 1, seconds: 14, file_path: '/x.mp4', recipe: RECIPE, ...extra });
const choice = (extra = {}) => ({ hook: 'Old hook', variations: 1, font: null, position: null, musicPaths: [], songSource: null, song: 'example', ...extra });

test('the recipe keeps the spot asked for (centre is the middle), and drops anything else', () => {
  assert.strictEqual(cloud.cleanRecipe({ ...RECIPE, text_position: 'middle' }).text_position, 'middle');
  assert.strictEqual(cloud.cleanRecipe({ ...RECIPE, text_position: 'Centre' }).text_position, 'middle');
  assert.strictEqual(cloud.cleanRecipe({ ...RECIPE, text_position: 'top' }).text_position, 'top');
  // v3.0.2: the middle is the usual now, so an ad made with Auto (off the clothes) keeps that on its recipe
  assert.strictEqual(cloud.cleanRecipe({ ...RECIPE, text_position: 'auto' }).text_position, 'auto');
  for (const junk of ['left', '', null, 5, { a: 1 }]) assert.ok(!('text_position' in cloud.cleanRecipe({ ...RECIPE, text_position: junk })), String(junk));
  assert.ok(!('text_position' in cloud.cleanRecipe(RECIPE)), 'an ad without one keeps its shape');
  // a Redo shows the video maker where the ad's text was
  const before = cloud.beforeFor(prevJob(), [ad({ recipe: { ...RECIPE, text_position: 'bottom' } })]);
  assert.strictEqual(before.videos[0].text_position, 'bottom');
  assert.ok(!('text_position' in cloud.beforeFor(prevJob(), [ad()]).videos[0]));
});

test('the window\'s choice: Auto, Middle or a height (v3.0.0: no longer Top or Bottom); anything else is refused; not sent is left out', () => {
  assert.strictEqual(editChoices.readChoice({ position: 'middle' }).position, 'middle');
  assert.strictEqual(editChoices.readChoice({ position: 'centre' }).position, 'middle');
  assert.strictEqual(editChoices.readChoice({ position: 'auto' }).position, 'auto');
  assert.ok(!('position' in editChoices.readChoice({})), 'not sent: left out, so nothing else changes');
  assert.ok(!('position' in editChoices.readChoice({ position: '' })));
  for (const no of ['left', 'top', 'bottom']) assert.throws(() => editChoices.readChoice({ position: no }), (e) => e.status === 400 && /Auto, Middle, or move it a little higher or lower/.test(e.message), no);
});

test('moving the text only: the same clips, song and hook, with the text in the middle', () => {
  const p = regenerate.planFor({ prev: prevJob(), video: ad(), choice: choice({ position: 'middle' }), keepSong: true });
  assert.strictEqual(p.mode, 'same_clips');
  assert.deepStrictEqual(p.changes, ['position']);
  assert.strictEqual(p.learn, false);
  const c = p.brief.cloud;
  assert.strictEqual(c.text_position, 'middle');
  assert.strictEqual(c.hook, 'Old hook');
  assert.deepStrictEqual(c.keep.shots, [3, 1, 7]);
  assert.strictEqual(c.remake.new_position, 'middle');
  assert.deepStrictEqual(c.regen_of.changes, ['position'], 'so the video maker knows it was picked this time');
});

test('the spot the ad already has is no change; moving it back to Auto is', () => {
  assert.throws(() => regenerate.planFor({ prev: prevJob(), video: ad(), choice: choice({ position: 'auto' }), keepSong: true }), (e) => e.status === 400);
  const centred = ad({ recipe: { ...RECIPE, text_position: 'middle' } });
  assert.throws(() => regenerate.planFor({ prev: prevJob(), video: centred, choice: choice({ position: 'middle' }), keepSong: true }), (e) => e.status === 400);
  const back = regenerate.planFor({ prev: prevJob({ text_position: 'middle' }), video: centred, choice: choice({ position: 'auto' }), keepSong: true });
  assert.deepStrictEqual(back.changes, ['position']);
  assert.strictEqual(back.brief.cloud.text_position, 'auto', 'sent, so it wins over the set\'s and the recipe\'s');
  // the set's own spot counts when the ad's recipe has none (made before the video maker kept it)
  assert.throws(() => regenerate.planFor({ prev: prevJob({ text_position: 'top' }), video: ad(), choice: choice({ position: 'top' }), keepSong: true }), (e) => e.status === 400);
  assert.strictEqual(regenerate.adPosition(RECIPE, {}), 'auto');
});

test('another change keeps the ad\'s spot; instructions plan it again with the spot picked', () => {
  const kept = regenerate.planFor({ prev: prevJob({ text_position: 'middle' }), video: ad({ recipe: { ...RECIPE, text_position: 'middle' } }), choice: choice({ hook: 'New hook' }), keepSong: true });
  assert.deepStrictEqual(kept.changes, ['hook']);
  assert.strictEqual(kept.brief.cloud.text_position, 'middle', 'the set\'s spot carries on');
  assert.strictEqual(kept.brief.cloud.keep.text_position, 'middle', 'and the ad\'s, for the same clips');
  const planned = regenerate.planFor({ prev: prevJob(), video: ad(), choice: choice({ position: 0.44 }), keepSong: true, instructions: 'Quicker cuts' });
  assert.strictEqual(planned.mode, 'planned');
  assert.deepStrictEqual(planned.changes, ['position', 'instructions']);
  assert.strictEqual(planned.brief.cloud.text_position, 0.44);
  assert.strictEqual(planned.brief.cloud.feedback.text, 'Quicker cuts');
});

test('the route reads the position; the ad list sends each ad\'s spot', () => {
  assert.match(read('src', 'routes', 'aiCloud.js'), /editChoices\.readChoice\(\s*\{ hook: b\.hook, font: b\.font, weight: b\.weight, position: b\.position,/);
  assert.match(read('src', 'routes', 'aiBuilder.js'), /v\.recipe->'text_position' AS text_position, v\.recipe->'text_y' AS text_y,/, 'as JSON, so a height comes back a number');
});

// ---------- the edit window (public/adsWorkspace.js, run as the page runs it) ----------
function workspace(jobs) {
  const ctx = {
    document: { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } },
    aibpState: { dropId: 1, product: { product_code: 'W27AA001' }, data: { concepts: [{ id: 9, concept_name: 'Rug Drop' }], jobs } },
    aicJobsFor: () => jobs,
    aicBusy: (j) => j && (j.status === 'queued' || j.status === 'working'),
    console,
  };
  vm.createContext(ctx);
  vm.runInContext(`${ws}\nthis.t = { awChanges, awFormFor, awSelected, awEditHtml, awDetailsHtml, awKind, awHow };`, ctx);
  const plain = (x) => (x && typeof x === 'object' ? JSON.parse(JSON.stringify(x)) : x);
  return Object.fromEntries(Object.entries(ctx.t).map(([k, fn]) => [k, (...args) => plain(fn(...args))]));
}
const vid = (id, version, extra = {}) => ({ id, version, hook: `Hook ${id}`, has_thumb: true, has_preview: true, has_recipe: true, picked: false, meta_status: null, hidden_at: null, seconds: 14, ...extra });

test('the window starts on the ad\'s spot (Auto for most), and picking another is a change', () => {
  const t = workspace([{ id: 3, status: 'done', brief: { cloud: {} }, result: {}, videos: [vid(31, 4)] }]);
  const a = t.awSelected(9);
  const f = t.awFormFor(a);
  assert.strictEqual(f.position, 'auto');
  const html = t.awEditHtml(9, a);
  assert.match(html, />Text position</);
  for (const label of ['Auto', 'Middle']) assert.match(html, new RegExp(`onclick="awPosition\\(9, '${label.toLowerCase()}'\\)"[^>]*>${label}</button>`));
  assert.match(html, /onclick="awNudge\(9, -1\)"[^>]*>↑ Higher<\/button>/);
  assert.match(html, /onclick="awNudge\(9, 1\)"[^>]*>↓ Lower<\/button>/);
  assert.doesNotMatch(html, />Top<|>Bottom</, 'v3.0.0: never all the way to the top or bottom');
  assert.match(html, /class="on" aria-pressed="true" onclick="awPosition\(9, 'auto'\)"/);
  assert.doesNotMatch(html, /This ad: /, 'nothing to say until another is picked');
  assert.deepStrictEqual(t.awChanges(a, { ...f, position: 'middle' }), ['position']);
  assert.match(t.awHow(9, a, { ...f, position: 'middle' }, ['position']), /Same clips as version 4, with the text in the middle\./);
  assert.match(t.awHow(9, a, { ...f, position: 0.44 }, ['position']), /with the text 2 steps above the middle/);
});

test('an ad made with its text in the middle starts there; Edit Details and the list say so', () => {
  const jobs = [{ id: 3, status: 'done', brief: { cloud: { regen_of: { changes: ['position'] } } }, result: {}, videos: [vid(31, 4, { text_position: 'middle' })] }];
  const t = workspace(jobs);
  const a = t.awSelected(9);
  const f = t.awFormFor(a);
  assert.strictEqual(f.position, 'middle');
  assert.deepStrictEqual(t.awChanges(a, f), []);
  assert.deepStrictEqual(t.awChanges(a, { ...f, position: 'auto' }), ['position']);
  assert.match(t.awDetailsHtml(9, a), /Text position<\/div><div class="aw-dd">Middle</);
  assert.strictEqual(t.awKind(jobs[0]), 'Text moved');
  const plainAd = workspace([{ id: 4, status: 'done', brief: { cloud: {} }, result: {}, videos: [vid(41, 1)] }]);
  assert.match(plainAd.awDetailsHtml(9, plainAd.awSelected(9)), /Auto \(the video maker&#39;s spot, off the clothes\)/);
});

test('Generate sends the position only when it changed', () => {
  assert.match(ws, /\.\.\.\(!awSamePos\(f\.position, awPosOf\(a\.v\)\) \? \{ position: f\.position \} : \{\}\)/);
});
