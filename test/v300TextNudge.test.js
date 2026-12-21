'use strict';
// v3.0.0 (WNDRR, 18 Dec 2026). Sheridan on where the hook text goes: "I would move it up a little higher/lower depending on the print, but I
// wouldn't move it all the way to the top or bottom". The edit window has Auto, Higher, Middle, Lower: Higher and Lower move the text a
// little (0.03 of the screen, about one line) from where it is, kept between 32% and 62% down the screen, with a dashed line on the preview.
// Each ad keeps where its text was drawn (text_y), so the first nudge starts from there, and a Redo can say how far down it sits.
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
const RECIPE = { shots: [3, 1, 7], song: { library: 12 }, text_style: 'bold', pace: 'normal', text_until: null, text_size: null, lengths: [1.2, 1.4, 2] };
const ENGINE = { settings: 'format: concrete drop\nhook clips: 3', footage_key: 'abcdef0123456789' };
const prevJob = (cloudExtra = {}) => ({
  id: 5,
  brief: { cloud: { product_name: 'Ambassador Panel Heavy Weight Tee', concept_name: 'Rug Drop', footage_path: '/WNDRR/AI ADS BUILDER/1. FOOTAGE IN/Tee/Rug Drop', ...cloudExtra } },
  result: { engine: ENGINE, why: 'Cut to the beat' },
  videos: [],
});
const ad = (extra = {}) => ({ id: 77, hook: 'Old hook', song: 'Song 12', video_number: 1, seconds: 14, file_path: '/x.mp4', recipe: RECIPE, ...extra });
const choice = (extra = {}) => ({ hook: 'Old hook', variations: 1, font: null, musicPaths: [], songSource: null, song: 'example', ...extra });

test('a spot is a height between 32% and 62% down the screen (0.5 is Middle); outside that it is brought back in', () => {
  assert.deepStrictEqual(cloud.TEXT_BAND, { top: 0.32, bottom: 0.62 });
  assert.strictEqual(cloud.textPositionOf(0.44), 0.44);
  assert.strictEqual(cloud.textPositionOf('0.44'), 0.44);
  assert.strictEqual(cloud.textPositionOf(0.4444), 0.444);
  assert.strictEqual(cloud.textPositionOf(0.502), 'middle');
  assert.strictEqual(cloud.textPositionOf(0.1), 0.32, 'never all the way to the top');
  assert.strictEqual(cloud.textPositionOf(0.9), 0.62, 'or the bottom');
  for (const junk of [0, 1, -0.3, 1.5, NaN, '1.5', 'abc', {}]) assert.strictEqual(cloud.textPositionOf(junk), null, String(junk));
});

test('the recipe keeps a height and where the text was drawn (text_y); a Redo gets both', () => {
  const r = cloud.cleanRecipe({ ...RECIPE, text_position: 0.44, text_y: 0.4412 });
  assert.strictEqual(r.text_position, 0.44);
  assert.strictEqual(r.text_y, 0.441);
  const auto = cloud.cleanRecipe({ ...RECIPE, text_y: 0.563 });
  assert.ok(!('text_position' in auto));
  assert.strictEqual(auto.text_y, 0.563, 'an Auto ad keeps where the video maker put its text');
  for (const junk of [null, 0.01, 0.99, 'x', NaN]) assert.ok(!('text_y' in cloud.cleanRecipe({ ...RECIPE, text_y: junk })), String(junk));
  assert.ok(!('text_y' in cloud.cleanRecipe(RECIPE)), 'an ad without one keeps its shape');
  const before = cloud.beforeFor(prevJob(), [ad({ recipe: { ...RECIPE, text_y: 0.563 } })]);
  assert.strictEqual(before.videos[0].text_y, 0.563, 'so "move the text up a little" starts from where it was');
});

test('the window sends a height; it is checked, and Top and Bottom are refused', () => {
  assert.strictEqual(editChoices.readChoice({ position: 0.44 }).position, 0.44);
  assert.strictEqual(editChoices.readChoice({ position: 0.5 }).position, 'middle');
  assert.strictEqual(editChoices.readChoice({ position: 0.05 }).position, 0.32);
  for (const no of ['top', 'bottom', 'up', 2]) assert.throws(() => editChoices.readChoice({ position: no }), (e) => e.status === 400, String(no));
});

test('moving the text up a little: the same clips with the text at that height; the same height again is no change', () => {
  const p = regenerate.planFor({ prev: prevJob(), video: ad(), choice: choice({ position: 0.47 }), keepSong: true });
  assert.strictEqual(p.mode, 'same_clips');
  assert.deepStrictEqual(p.changes, ['position']);
  assert.strictEqual(p.brief.cloud.text_position, 0.47);
  assert.strictEqual(p.brief.cloud.remake.new_position, 0.47);
  const moved = ad({ recipe: { ...RECIPE, text_position: 0.47 } });
  assert.throws(() => regenerate.planFor({ prev: prevJob(), video: moved, choice: choice({ position: 0.47 }), keepSong: true }), (e) => e.status === 400);
  const again = regenerate.planFor({ prev: prevJob(), video: moved, choice: choice({ position: 0.44 }), keepSong: true });
  assert.strictEqual(again.brief.cloud.text_position, 0.44);
  const kept = regenerate.planFor({ prev: prevJob(), video: moved, choice: choice({ hook: 'New hook' }), keepSong: true });
  assert.strictEqual(kept.brief.cloud.keep.text_position, 0.47, 'another change keeps the height');
});

// ---------- the edit window (public/adsWorkspace.js, run as the page runs it) ----------
function workspace(videos) {
  const jobs = [{ id: 3, status: 'done', brief: { cloud: {} }, result: {}, videos }];
  const ctx = {
    document: { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } },
    aibpState: { dropId: 1, product: { product_code: 'W27AA001' }, data: { concepts: [{ id: 9, concept_name: 'Rug Drop' }], jobs } },
    aicJobsFor: () => jobs,
    aicBusy: () => false,
    console,
  };
  vm.createContext(ctx);
  vm.runInContext(`${ws}\nthis.t = { awChanges, awFormFor, awSelected, awEditHtml, awDetailsHtml, awHow, awNudge, awPosition, awWs, awGuide };`, ctx);
  const t = ctx.t;
  const a = t.awSelected(9);
  t.awWs(9).form = t.awFormFor(a);
  const f = () => t.awWs(9).form;
  return { ctx, t, a, f, press: (dir) => { t.awNudge(9, dir); return f().position; } };
}
const vid = (extra = {}) => ({ id: 31, version: 2, hook: 'not your average graphic tee', has_thumb: true, has_preview: true, has_recipe: true, picked: false, meta_status: null, hidden_at: null, seconds: 13, ...extra });

test('Higher and Lower move it a little from where the ad has its text, one step a press', () => {
  const { press, t, a, f } = workspace([vid({ text_y: 0.56 })]);
  assert.strictEqual(f().position, 'auto');
  assert.strictEqual(press(-1), 0.53, 'from 56% down, where the video maker drew it');
  assert.strictEqual(press(-1), 'middle');
  assert.strictEqual(press(-1), 0.47);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(t.awChanges(a, f()))), ['position']);
  assert.match(t.awEditHtml(9, a), /1 step above the middle · the dashed line on the preview shows where it goes/);
  assert.match(t.awEditHtml(9, a), /This ad: Auto/);
  assert.match(t.awHow(9, a, f(), ['position']), /with the text 1 step above the middle/);
  press(1); press(1);
  assert.strictEqual(press(1), 'auto', 'back where the ad already has it: no change');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(t.awChanges(a, f()))), []);
});

test('an ad with no record of its text starts from the middle; it stops a little short of the top and bottom', () => {
  const { press, t, a } = workspace([vid()]);
  assert.strictEqual(press(1), 0.53);
  const up = workspace([vid()]);
  const seen = [];
  for (let i = 0; i < 12; i += 1) seen.push(up.press(-1));
  assert.strictEqual(seen[seen.length - 1], 0.32, 'never higher than 32% down');
  assert.match(up.t.awEditHtml(9, up.a), /onclick="awNudge\(9, -1\)" disabled/, 'Higher is greyed out at the edge');
  const down = workspace([vid()]);
  for (let i = 0; i < 12; i += 1) down.press(1);
  assert.strictEqual(down.f().position, 0.62, 'never lower than 62% down');
  assert.match(down.t.awEditHtml(9, down.a), /onclick="awNudge\(9, 1\)" disabled/);
  assert.match(t.awEditHtml(9, a), /onclick="awNudge\(9, -1\)" title/, 'both work in between');
});

test('Middle and Auto; an ad made at a height starts there and its details say how far down', () => {
  const { t, a, f } = workspace([vid({ text_position: 0.44, text_y: 0.44 })]);
  assert.strictEqual(f().position, 0.44);
  assert.match(t.awDetailsHtml(9, a), /Text position<\/div><div class="aw-dd">2 steps above the middle \(44% down the screen\)</);
  t.awPosition(9, 'middle');
  assert.strictEqual(f().position, 'middle');
  t.awPosition(9, 'top');
  assert.strictEqual(f().position, 'middle', 'Top is not a choice any more');
  const plain = workspace([vid({ text_y: 0.563 })]);
  assert.match(plain.t.awDetailsHtml(9, plain.a), /Auto \(the video maker&#39;s spot, off the clothes\), 56% down the screen/);
});

test('the dashed line on the preview sits where the text will go, and goes when Auto is picked', () => {
  const { ctx, t, a, press } = workspace([vid({ text_y: 0.56 })]);
  const frame = { child: null, querySelector: () => frame.child, appendChild: (el) => { frame.child = el; } };
  const root = { querySelector: (sel) => (sel === '[data-part="player"] .aw-frame' ? frame : null) };
  ctx.document.createElement = () => ({ style: {}, setAttribute() {}, remove() { frame.child = null; } });
  const run = () => t.awGuide(root, 9, a);
  run();
  assert.strictEqual(frame.child, null, 'Auto: no line');
  press(-1);
  run();
  assert.strictEqual(frame.child && frame.child.style.top, '53%');
  t.awPosition(9, 'auto');
  run();
  assert.strictEqual(frame.child, null);
  assert.match(read('public', 'adsWorkspace.css'), /\.aw-guide\{position:absolute;[^}]*transform:translateY\(-50%\);[^}]*pointer-events:none;/);
  assert.match(ws, /set\('bar', awBarHtml\(assetId\)\);\n  awGuide\(root, assetId, a\);/);
});

// v3.0.8 (Sheridan, 21 Dec 2026): ads since v3.0.2 are made in the middle, so the line showed over every new ad, on top of its own text
test('an ad made in the middle (or at a height) has no dashed line until its text is moved', () => {
  for (const spot of ['middle', 0.44]) {
    const { ctx, t, a, press } = workspace([vid({ text_position: spot, text_y: spot === 'middle' ? 0.5 : spot })]);
    const frame = { child: null, querySelector: () => frame.child, appendChild: (el) => { frame.child = el; } };
    const root = { querySelector: (sel) => (sel === '[data-part="player"] .aw-frame' ? frame : null) };
    ctx.document.createElement = () => ({ style: {}, setAttribute() {}, remove() { frame.child = null; } });
    const run = () => t.awGuide(root, 9, a);
    run();
    assert.strictEqual(frame.child, null, `opening a ${spot} ad: no line over its own text`);
    press(1);
    run();
    assert.ok(frame.child, 'moved: the line shows where the text will go');
    press(-1);
    run();
    assert.strictEqual(frame.child, null, 'back where it was: no line');
  }
});

test('the video maker gets the height, and Claude can be asked to move it a little (the worker repo does the rest)', () => {
  assert.match(read('src', 'lib', 'editChoices.js'), /Top and bottom can't be picked any more/);
  assert.match(ws, /const AW_BAND = \{ top: 0\.32, bottom: 0\.62 \};\nconst AW_NUDGE = 0\.03;/, 'the same band and step as the video maker');
});
