// v3.3.2 (WNDRR, 30 Dec 2026: "would be good if you can just upload a folder and then it knows to make what ever video types are in the folder with the
// footage"): one ad for each video type of each product, from the folder names.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { cfTypeOf, cfNice, cfPlan } = require('../public/clipFolders');

const styles = ['Concrete Flat-Lay Drop', 'Concrete Zoom', 'Faceless Try On', 'In the Wild', 'In the Wild x Flatlay', 'POV iPhone', 'Rug Drop', 'Styling']; // the ones on, live
const mixed = 'Mixed Edit';
const clips = (dir, n) => Array.from({ length: n }, (_, i) => ({ path: `${dir}/Video 17-12-2026, ${i + 1}.mov` }));
const plan = (items, more = {}) => cfPlan(items, { styles, mixed, ...more });
const short = (p) => p.map((g) => [g.name, g.label, g.style, g.items.length]);

test("the team's own folders: one ad for each video type", () => {
  const c = 'COLLECTIVE TECH TRACKSHORT';
  const want = [['Collective Tech Trackshort', 'Concrete Flat-Lay Drop', 'Concrete Flat-Lay Drop', 8], ['Collective Tech Trackshort', 'Styling', 'Styling', 3]];
  assert.deepEqual(short(plan([...clips(`${c}/${c}/CONCRETE DROP`, 8), ...clips(`${c}/${c}/STYLING`, 3)])), want, 'the outer folder');
  assert.deepEqual(short(plan([...clips(`${c}/CONCRETE DROP`, 8), ...clips(`${c}/STYLING`, 3)])), want, 'the one inside it');
});

test('a shoot or colour inside a video type stays with it, and a type with no style of its own is left to the AI', () => {
  const r = 'REAPER CARPENTER SHORT';
  const p = plan([...clips(`${r}/IN THE WILD/CARPENTER SHORT`, 4), ...clips(`${r}/IN THE WILD/WORN WITH HOCKEY JERSEY`, 6), ...clips(`${r}/ECOM BTS`, 4)]);
  assert.deepEqual(short(p), [['Reaper Carpenter Short', 'Ecom BTS', '', 4], ['Reaper Carpenter Short', 'In the Wild', 'In the Wild', 10]]);
  assert.equal(p[0].note, 'These clips are from our Ecom BTS folder.');
  assert.equal(p[1].note, '');
});

test('a bundle: each product and type is its own ad, and WHOLE DROP takes the name above it', () => {
  const b = 'GRAPHIC TEE BUNDLE';
  const p = plan([...clips(`${b}/CURSE BOX FIT TEE/RUG DROP`, 6), ...clips(`${b}/CURSE BOX FIT TEE/STYLING`, 1), ...clips(`${b}/WHOLE DROP/CONCRETE DROP/INSTITUTE + SK8`, 6), ...clips(`${b}/SK8 BOX FIT TEE/IN THE WILD`, 2)]);
  assert.deepEqual(short(p).map((x) => x.slice(0, 2)), [['Curse Box Fit Tee', 'Rug Drop'], ['Curse Box Fit Tee', 'Styling'], ['Graphic Tee Bundle', 'Concrete Flat-Lay Drop'], ['SK8 Box Fit Tee', 'In the Wild']]);
});

test('no video types inside: one ad named after the folder, and the AI picks the style', () => {
  assert.deepEqual(short(plan([...clips('RODEO CAP/BLACK', 2), ...clips('RODEO CAP/WHITE', 3)])), [['Rodeo Cap', '', '', 5]]);
  assert.deepEqual(short(plan(clips('UGC/Rodeo Cap', 2))), [['Rodeo Cap', '', '', 2]]);
  assert.equal(plan(clips('UGC/Rodeo Cap', 2))[0].kind, 'ugc');
  assert.deepEqual(short(plan([{ path: 'one.mov' }])), [['', '', '', 1]]);
});

test('only a video type folder: the type is known and the name is asked for', () => {
  assert.deepEqual(short(plan(clips('STYLING', 3))), [['', 'Styling', 'Styling', 3]]);
});

test('loose clips and a folder nobody has named before, beside the types', () => {
  const p = plan([...clips('HALO TRACKSHORT/STYLING', 3), ...clips('HALO TRACKSHORT/SKATE PARK', 2), ...clips('HALO TRACKSHORT', 1)]);
  assert.deepEqual(short(p), [['Halo Trackshort', 'Skate Park', '', 2], ['Halo Trackshort', 'Styling', 'Styling', 3], ['Halo Trackshort', '', '', 1]]);
});

test('names on folders, however they are written', () => {
  const of = (x) => (cfTypeOf(x, styles, mixed) || { style: null }).style;
  assert.deepEqual(['ITW', '1. In The Wild', 'itw x flatlay', 'IN THE WILD × FLATLAY', 'Flat lay', 'rug drop', 'POV IPHONE', 'Faceless', 'MIXED', 'UGC CREATOR', 'WHOLE DROP', 'BLACK', ''].map(of),
    ['In the Wild', 'In the Wild', 'In the Wild x Flatlay', 'In the Wild x Flatlay', 'Concrete Flat-Lay Drop', 'Rug Drop', 'POV iPhone', 'Faceless Try On', mixed, '', null, null, null]);
  assert.equal(cfTypeOf('RUG DROP', [], mixed).style, '', 'a style that is switched off is left to the AI, and still its own ad');
  assert.deepEqual(['COLLECTIVE TECH TRACKSHORT', 'Rodeo cap, black', '2. SK8  BOX FIT TEE'].map(cfNice), ['Collective Tech Trackshort', 'Rodeo cap, black', 'SK8 Box Fit Tee']);
});

test('more clips than one ad takes: the first ones, in order, and it says how many were left out', () => {
  const [g] = plan(clips('HALO/STYLING', 45));
  assert.equal(g.items.length, 40);
  assert.equal(g.over, 5);
  assert.match(g.items[1].path, /, 2\.mov$/);
});

// ---------- On the page ----------
const page = fs.readFileSync(path.join(__dirname, '..', 'public', 'clipAds.js'), 'utf8');
test('the page has a folder button, opens dropped folders, and loads the folder rules first', () => {
  assert.match(page, /id="ca-folder" webkitdirectory/);
  assert.match(page, /webkitGetAsEntry/);
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.ok(html.indexOf('clipFolders.js') > 0 && html.indexOf('clipFolders.js') < html.indexOf('clipAds.js'));
});

test('a dropped folder is read all the way down, a hundred at a time', async () => {
  const start = page.indexOf('async function caReadEntries');
  const ctx = {};
  vm.runInNewContext(`${page.slice(start, page.indexOf('function caAddFolder'))}; this.read = caReadEntries;`, ctx);
  const file = (p) => ({ isFile: true, name: p.split('/').pop(), fullPath: p, file: (ok) => ok({ name: p.split('/').pop() }) });
  const dir = (p, kids) => ({ isFile: false, isDirectory: true, fullPath: p, createReader: () => { let at = 0; return { readEntries: (ok) => { ok(kids.slice(at, at + 100)); at += 100; } }; } });
  const many = Array.from({ length: 130 }, (_, i) => file(`/HALO/STYLING/${i}.mov`));
  const out = await ctx.read([dir('/HALO', [dir('/HALO/STYLING', many), file('/HALO/.DS_Store')]), file('/x.mov')]);
  assert.equal(out.length, 132);
  assert.equal(out[0].path, 'HALO/STYLING/0.mov');
});
