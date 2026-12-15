// v2.7.8 (WNDRR, 15 Dec 2026, from their mockup): a font and weight for each concept's hook in the Make Edits window, with a live preview,
// and Font / Weight in Bulk settings. "Mark uses Anton or Modern usually bolded by default and Shez uses Helvetica normally." The fonts
// are the video maker's own files (the same list and files as wndrr-video-worker), so the preview is the video's text. Modern is CapCut's
// Modern (Poppins); Helvetica is its free twin TeX Gyre Heros until licensed files are added. The font goes in the job's brief
// (text_font, text_weight) and the video maker draws the hook in it. A hook typed over two lines stays on two lines.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const hf = require('../src/lib/hookFonts');
const ec = require('../src/lib/editChoices');
const { isInside } = require('../src/lib/dropbox');

const FOLDER = '/WNDRR/AI ADS BUILDER/1. FOOTAGE IN/JANUARY DROP 1/MEMBERS BOX FIT TEE/POV IPHONE';
const checks = { folderSongs: [], musicRoot: '/WNDRR/AI ADS BUILDER/3. MUSIC', isInside };

// ---------- The fonts ----------
test('the fonts: Modern, Anton and Helvetica first, then the others; every file is there, with its licence', () => {
  assert.deepEqual(hf.FONTS.filter((f) => f.group === 'preferred').map((f) => f.name), ['Modern', 'Anton', 'Helvetica']);
  assert.deepEqual(hf.FONTS.filter((f) => f.group === 'additional').map((f) => f.id), ['montserrat', 'bebas-neue', 'oswald', 'archivo-black', 'inter', 'nunito-sans', 'roboto-condensed']);
  for (const f of hf.FONTS) {
    assert.ok(f.regular || f.bold, f.id);
    for (const w of ['regular', 'bold']) {
      if (!f[w]) continue;
      const file = path.join(__dirname, '..', 'public', 'fonts', 'hook', f[w].file);
      assert.ok(fs.existsSync(file) && fs.statSync(file).size > 5000, `${f.id} ${w}: ${f[w].file}`);
    }
  }
  assert.match(hf.fontById('modern').bold.file, /^poppins-800/, 'CapCut\'s Modern is Poppins');
  assert.match(hf.fontById('helvetica').regular.file, /^texgyreheros-regular/, 'Helvetica\'s free twin');
  assert.match(read('public', 'fonts', 'hook', 'LICENSES.txt'), /SIL Open Font License[\s\S]*GUST Font License/);
});

test('weights: bold where the font has it; a font with one weight uses it; Anton\'s bold is thickened, as CapCut\'s Bold is', () => {
  const win = Object.fromEntries(hf.forWindow().map((f) => [f.id, f]));
  assert.deepEqual(win.modern.css, { bold: 800, regular: 600 });
  assert.deepEqual(win.anton.css, { bold: 700, regular: 400 }, 'one file, made bold by the browser (in the preview and in the video maker\'s Chrome)');
  assert.deepEqual(win.anton.faces, [{ file: 'anton-400.woff2', weight: 400 }], 'the file once');
  assert.deepEqual(win['bebas-neue'].weights, ['regular']);
  assert.deepEqual(win['archivo-black'].weights, ['bold']);
  assert.equal(hf.readFont('', 'bold'), null, 'none sent: the video maker\'s own look, as before');
  assert.equal(hf.readFont(null), null);
  assert.deepEqual(hf.readFont('Anton', 'regular'), { id: 'anton', weight: 'regular' });
  assert.deepEqual(hf.readFont('modern'), { id: 'modern', weight: 'bold' }, 'bold to start');
  assert.deepEqual(hf.readFont('bebas-neue', 'bold'), { id: 'bebas-neue', weight: 'regular' });
  assert.deepEqual(hf.readFont('archivo-black', 'regular'), { id: 'archivo-black', weight: 'bold' });
  assert.throws(() => hf.readFont('comic-sans', 'bold'), (e) => e.status === 400 && /isn't one the video maker has/.test(e.message));
});

test('the font a concept starts on: Shez\'s example ads Helvetica, tall text Anton, else Modern; always bold', () => {
  assert.equal(hf.editorOf('#337_26-WK44_30-10_SALE_GIFTING_Video_Single_SHEZ_GREEN SCREEN_Home Page – Copy'), 'SHEZ');
  assert.equal(hf.editorOf('#321_26-WK40_28-09_DOOMSDAY_BOX FIT TEES_GRAPHIC TEE_Video_Single_MARK_RUG DROP_Product - Copy'), 'MARK');
  assert.equal(hf.editorOf('#298_x_Video_Single_*_CONCRETE FLAT LAY_Product'), null);
  assert.equal(hf.editorOf('MARKET TEE_Video'), null, 'the whole part only');
  assert.deepEqual(hf.defaultFor({ ad_name: '#337_x_Video_Single_SHEZ_GREEN SCREEN', style: 'bold' }), { id: 'helvetica', weight: 'bold', why: 'Helvetica, as Shez edited the example ad' });
  assert.equal(hf.defaultFor({ ad_name: '#321_x_Video_Single_MARK_RUG DROP', style: 'tall' }).id, 'anton');
  assert.equal(hf.defaultFor({ ad_name: '#321_x_Video_Single_MARK_RUG DROP', style: 'bold' }).id, 'modern');
  assert.deepEqual(hf.defaultFor(null), { id: 'modern', weight: 'bold', why: 'Modern, the team\'s usual font' });
  const tpl = read('src', 'lib', 'conceptTemplates.js');
  assert.match(tpl, /async function exampleTextOf\(db, \{ conceptName, playbookName = null, productType = null \}\)/, 'the study\'s ad and text look (v2.7.9: its product type\'s own example first), else the Playbook example\'s ad name');
});

// ---------- What the window sends ----------
test('a choice: the font and weight, checked; a hook\'s line breaks kept (up to 3 lines)', () => {
  const c = ec.readChoice({ hook: 'DID WE COOK  \n  with this one? 🫣\n\n', song: { kind: 'example' }, font: 'anton', weight: 'bold' }, checks);
  assert.equal(c.hook, 'DID WE COOK\nwith this one? 🫣');
  assert.deepEqual(c.font, { id: 'anton', weight: 'bold' });
  assert.equal(ec.readChoice({ hook: 'a\nb\nc\nd', song: { kind: 'example' } }, checks).hook, 'a\nb\nc');
  assert.equal(ec.readChoice({ song: { kind: 'example' } }, checks).font, null);
  assert.throws(() => ec.readChoice({ song: { kind: 'example' }, font: 'papyrus' }, checks), (e) => e.status === 400);
  const routes = read('src', 'routes', 'aiCloud.js');
  assert.match(routes, /\.\.\.\(font \? \{ text_font: font\.id, text_weight: font\.weight \} : \{\}\)/, 'in the brief for the video maker');
  assert.match(routes, /videos, usedHooks: fromWindow \? used\.get\(String\(it\.concept\.id\)\)\.hooks : null, font: choice\.font,/);
  assert.match(routes, /const example = await conceptTemplates\.exampleTextOf\(pool, \{ \.\.\.names, productType: typeOf \}\)\.catch\(\(\) => null\);\n {4}const font = hookFonts\.defaultFor\(example\);/);
  assert.match(routes, /res\.json\(\{ concepts, fonts: hookFonts\.forWindow\(\),/);
  const cloud = require('../src/lib/aiCloud');
  const recipe = { shots: [1, 2], text_style: 'bold', text_font: 'anton', text_weight: 'regular' };
  assert.deepEqual([cloud.cleanRecipe(recipe).text_font, cloud.cleanRecipe(recipe).text_weight], ['anton', 'regular'], 'an ad keeps its font, so Song & hook does too');
  assert.equal(cloud.cleanRecipe({ ...recipe, text_font: 'bebas-neue', text_weight: 'bold' }).text_weight, 'regular');
  assert.ok(!('text_font' in cloud.cleanRecipe({ shots: [1] })), 'no font: the recipe as before');
  assert.ok(!('text_font' in cloud.cleanRecipe({ ...recipe, text_font: 'papyrus' })));
  const am = require('../src/lib/aiMeta');
  const one = am.aiAdName({ date: '2026-12-15', productName: 'Members Box Fit Tee', productCategory: 'Tees', productType: 'Tee', hook: 'DID WE COOK WITH THIS ONE?', conceptName: 'Rug Drop', creator: 'AI' });
  const two = am.aiAdName({ date: '2026-12-15', productName: 'Members Box Fit Tee', productCategory: 'Tees', productType: 'Tee', hook: 'DID WE COOK\nWITH THIS ONE?', conceptName: 'Rug Drop', creator: 'AI' });
  assert.equal(two, one, 'the ad\'s name is the same either way');
  assert.equal(am.hookLine('DID WE COOK\nWITH THIS ONE?'), 'DID WE COOK WITH THIS ONE?', 'the ad text\'s first line is one line');
});

// ---------- The window ----------
const ctx = vm.createContext({ document: { addEventListener() {}, getElementById: () => null, querySelectorAll: () => [] }, console });
vm.runInContext(`
const STATUSES = [];
const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const aibAgo = () => '2 min ago';
const aibpState = { key: '1|W27TE002', data: null, open: new Set() };
const state = { currentDropId: 1, currentProduct: { product_code: 'W27TE002' } };
let toasts = [];
function toast(m, bad) { toasts.push([m, Boolean(bad)]); }
function aicJobsFor() { return []; }
function dropReferenceHtml(s) { return '<example ' + s.reference_link + '>'; }
${read('public', 'production.js')}
this.api = { prodMake, prodMakeCardHtml, prodMakeBulkHtml, prodMakeChoices, prodMakeApplyAll, prodMakeFont, prodMakeWeight, prodMakeHookShown, prodMakeHookFlags, toasts: () => toasts };
`, ctx);
const ui = ctx.api;
const FONTS = hf.forWindow();
const concept = (over = {}) => ({
  asset_id: 5, concept_name: 'Rug Drop', status: 'ready', clips: 10, row_clips: 9, ads: 2, hooks: [], used_hooks: [], suggested_hook: '', folder_songs: [],
  template: null, format: 'rug drop', format_label: 'Rug Drop', songs: [], slot: { source: 'proven', reference_link: 'https://example.com/ad' },
  font: { id: 'helvetica', weight: 'bold', why: 'Helvetica, as Shez edited the example ad' }, ...over,
});
const line = (over = {}) => ({ hook: 'DID WE COOK\nWITH THIS ONE? 🫣', from: 'typed', song: { kind: 'example' }, variations: 1, writing: false, font: 'anton', weight: 'bold', ...over });
const open = (concepts) => Object.assign(ui.prodMake, { open: true, plan: { concepts, fonts: FONTS, max_variations: 5 }, lines: new Map(concepts.map((c) => [c.asset_id, line()])), fontMenu: null, menu: null, bulkFont: { font: 'modern', weight: 'bold' }, bulk: { kind: 'upload' } });

test('a card: example ad | hook, Generate, Font, Regular/Bold, Music, ▶, Variations | the preview in the font picked', () => {
  open([concept()]);
  const h = ui.prodMakeCardHtml(concept(), line());
  assert.ok(h.indexOf('class="cpd-mk-left"') < h.indexOf('class="cpd-mk-mid"') && h.indexOf('class="cpd-mk-mid"') < h.indexOf('class="cpd-mk-pv"'), 'three columns');
  assert.match(h, /<textarea id="cpd-mk-hook-5" rows="2" maxlength="150"[^>]*>DID WE COOK\nWITH THIS ONE\? 🫣<\/textarea>/, 'Return makes a new line');
  assert.match(h, /<label for="cpd-mk-font-5" title="Starts on Helvetica, as Shez edited the example ad">Font<\/label>/);
  assert.match(h, /id="cpd-mk-font-5"[^>]*><span style="font-family:&quot;Hook anton&quot;, sans-serif;font-weight:700">Anton<\/span>/, 'the name in its own typeface');
  assert.match(h, /<div class="cpd-mk-seg" role="group" aria-label="Weight"><button type="button" class="" aria-pressed="false" onclick="prodMakeWeight\(5, 'regular'\)">Regular<\/button><button type="button" class="on" aria-pressed="true" onclick="prodMakeWeight\(5, 'bold'\)">Bold<\/button><\/div>/);
  assert.match(h, /<div class="cpd-mk-pv-text" id="cpd-mk-pv-5" data-size="\d+" style="font-family:&quot;Hook anton&quot;, sans-serif;font-weight:700;[^"]*">DID WE COOK\nWITH THIS ONE\? 🫣<\/div>/, 'its capitals and line break');
  assert.match(h, /<select id="cpd-mk-var-5" class="cpd-mk-var"/);
  assert.match(h, /cpd-mk-play/);
  const blank = ui.prodMakeCardHtml(concept(), line({ hook: '' }));
  assert.match(blank, /<div class="cpd-mk-pv-text empty" id="cpd-mk-pv-5"[^>]*>Your hook shows here<\/div>/);
  const bebas = ui.prodMakeCardHtml(concept(), line({ font: 'bebas-neue', weight: 'regular' }));
  assert.match(bebas, /onclick="prodMakeWeight\(5, 'bold'\)" disabled title="Bebas Neue only comes in Regular">Bold<\/button>/);
  assert.equal(ui.prodMakeHookShown('  a  \n\n b \nc\nd'), 'a\nb\nc');
  assert.match(ui.prodMakeHookFlags(concept(), line({ hook: 'a\nb\nc\nd' })), /3 lines max/);
});

test('the font list: Preferred Fonts, then Additional Fonts, each in its own typeface; picking keeps Bold where the font has it', () => {
  open([concept()]);
  ui.prodMake.fontMenu = 5;
  const h = ui.prodMakeCardHtml(concept(), ui.prodMake.lines.get(5));
  ui.prodMake.fontMenu = null;
  assert.match(h, /<div class="cpd-mk-menu cpd-mk-fontmenu" role="listbox" aria-label="Fonts"><div class="cpd-mk-menu-head">Preferred Fonts<\/div>/);
  assert.ok(h.indexOf('>Helvetica<') < h.indexOf('Additional Fonts') && h.indexOf('Additional Fonts') < h.indexOf('>Montserrat<'));
  assert.match(h, /onclick="prodMakeFont\(5, 'modern'\)"><span style="font-family:&quot;Hook modern&quot;, sans-serif;font-weight:800">Modern<\/span><\/button>/);
  assert.match(h, /aria-selected="true" class="cpd-mk-menu-item cpd-mk-font-item on" onclick="prodMakeFont\(5, 'anton'\)">/);
  ui.prodMakeFont(5, 'archivo-black');
  assert.deepEqual([ui.prodMake.lines.get(5).font, ui.prodMake.lines.get(5).weight], ['archivo-black', 'bold']);
  ui.prodMakeFont(5, 'bebas-neue');
  assert.equal(ui.prodMake.lines.get(5).weight, 'regular', 'the one weight it has');
  ui.prodMakeWeight(5, 'bold');
  assert.equal(ui.prodMake.lines.get(5).weight, 'regular', 'no Bold to pick');
  ui.prodMakeFont(5, 'modern');
  assert.equal(ui.prodMake.lines.get(5).weight, 'regular', 'what was showing stays');
  ui.prodMakeWeight(5, 'bold');
  assert.equal(ui.prodMake.lines.get(5).weight, 'bold');
});

test('Bulk settings: Font, Weight, Music, Apply to all, Generate all hooks; Apply to all sets every concept\'s font (each can change after)', () => {
  open([concept(), concept({ asset_id: 6, concept_name: 'Concrete Drop' })]);
  const b = ui.prodMakeBulkHtml();
  const at = (s) => b.indexOf(s);
  assert.ok(at('<label for="cpd-mk-font-0">Font</label>') > 0);
  assert.ok(at('<label for="cpd-mk-font-0">Font</label>') < at('aria-label="Weight"') && at('aria-label="Weight"') < at('<label for="cpd-mk-bulk-song">Music</label>')
    && at('<label for="cpd-mk-bulk-song">Music</label>') < at('Apply to all</button>') && at('Apply to all</button>') < at('Generate all hooks'), 'in the mockup\'s order');
  ui.prodMakeFont(0, 'helvetica');
  ui.prodMakeWeight(0, 'regular');
  ui.prodMakeApplyAll();
  assert.deepEqual([...ui.prodMake.lines.values()].map((l) => `${l.font} ${l.weight} ${l.song.kind}`), ['helvetica regular example', 'helvetica regular example'], 'no song file yet: each keeps its music');
  assert.deepEqual(JSON.parse(JSON.stringify(ui.toasts().pop())), ['Text look applied to all. Choose a song file to apply the music too.', false]);
  ui.prodMake.bulk = { kind: 'example' };
  ui.prodMake.lines.get(5).song = { kind: 'library', id: 3 };
  ui.prodMakeApplyAll();
  assert.equal(ui.prodMake.lines.get(5).song.kind, 'example', 'Use example ad song: each concept its own');
  ui.prodMakeFont(6, 'modern');
  const sent = ui.prodMakeChoices();
  assert.deepEqual(JSON.parse(JSON.stringify(sent[5])), { hook: 'DID WE COOK\nWITH THIS ONE? 🫣', song: { kind: 'example' }, variations: 1, font: 'helvetica', weight: 'regular', color: '#FFFFFF', size: 'normal' }); // v2.7.9: Apply to all picks them
  assert.equal(sent[6].font, 'modern');
  assert.equal(sent[6].weight, 'regular', 'Modern has Regular, so it stays');
  const js = read('public', 'production.js');
  const opening = js.slice(js.indexOf('async function prodMakeEdits()'), js.indexOf('function prodMakeClose()'));
  assert.match(opening, /prodMakeLoadFonts\(plan\.fonts \|\| \[\]\);/);
  assert.match(opening, /const font = c\.font \|\| \{ id: 'modern', weight: 'bold' \};/, 'its example ad\'s font, else Modern, bold');
  assert.match(opening, /variations: 1, writing: false, font: font\.id, weight: font\.weight/);
  assert.match(opening, /bulkFont: \{ font: 'modern', weight: 'bold', color: '#FFFFFF', size: 'normal' \}/);
  assert.match(js, /new FontFace\(`Hook \$\{f\.id\}`, `url\(\/fonts\/hook\/\$\{encodeURIComponent\(face\.file\)\}\)`/, 'the video maker\'s own files');
  const css = read('public', 'production.css');
  assert.match(css, /\.cpd-mk-card\{display:grid;grid-template-columns:minmax\(260px,300px\) minmax\(0,1fr\) 210px;/);
  assert.match(css, /\.cpd-mk-pv-box\{[^}]*background:#efeff1;/, 'light grey');
  assert.match(css, /\.cpd-mk-pv-text\{[^}]*color:#111;[^}]*white-space:pre-line;/, 'black, line breaks kept');
});
