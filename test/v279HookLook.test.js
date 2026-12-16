// v2.7.9 (WNDRR, 15 Dec 2026: "can add an option for colour and font size?"): a colour (swatches, or any colour) and a size (S / M / L /
// XL) for each concept's hook in the Make Edits window, and in Bulk settings. Each starts on its edit template's (the example ad's text, read
// from its product type's own example when it has one; "example ad's" when the video maker hasn't studied it yet), else White at M. Only a
// colour or size picked goes in the job's brief (text_color, text_size), winning over the template's; an untouched concept is made as before.
// The video maker draws them (very dark text gets a white outline). Sizes are the video maker's, plus a new Small.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const hf = require('../src/lib/hookFonts');
const ec = require('../src/lib/editChoices');
const cloud = require('../src/lib/aiCloud');
const { isInside } = require('../src/lib/dropbox');

const checks = { folderSongs: [], musicRoot: '/WNDRR/AI ADS BUILDER/3. MUSIC', isInside };

test('the sizes and colours: S / M / L / XL (the video maker\'s sizes and a new Small); White first', () => {
  assert.deepEqual(hf.SIZES.map((z) => `${z.label}=${z.id}x${z.scale}`), ['S=smallx0.8', 'M=normalx1', 'L=largex1.3', 'XL=xlx1.6']);
  assert.deepEqual(hf.COLOURS.map((c) => c.name), ['White', 'Black', 'Yellow', 'Orange', 'Red', 'Pink']);
  assert.deepEqual(hf.STYLES.bold, { size: 0.048, outline: 0.14 }, 'the video maker\'s (src/Variation.tsx)');
  assert.deepEqual(hf.readLook('#ff8a1e', 'XL'), { color: '#FF8A1E', size: 'xl' });
  assert.deepEqual(hf.readLook(undefined, ''), { color: null, size: null }, 'not sent: as before');
  assert.throws(() => hf.readLook('orange', 'normal'), (e) => e.status === 400 && /Pick a colour/.test(e.message));
  assert.throws(() => hf.readLook('#FFFFFF', 'huge'), (e) => e.status === 400 && /S, M, L or XL/.test(e.message));
  assert.deepEqual(hf.lookFor(null), { color: '#FFFFFF', size: 'normal', style: 'classic' });
  assert.deepEqual(hf.lookFor({ studied: true, style: 'bold', size: 'large', color: '#ff8a1e' }, true), { color: '#FF8A1E', size: 'large', style: 'bold' }, 'its template\'s');
  assert.deepEqual(hf.lookFor({ studied: true, style: 'bold', size: 'normal', color: null }, true), { color: '#FFFFFF', size: 'normal', style: 'bold' }, 'studied before colours were read: white');
  assert.deepEqual(hf.lookFor({ ad_name: 'x', style: null }, true), { color: null, size: 'normal', style: 'classic' }, 'not studied yet (In the Wild x Flatlay): the example ad\'s own colour');
});

test('a choice\'s colour and size go in the brief; a made ad keeps them (Small too) so Song & hook does', () => {
  const c = ec.readChoice({ song: { kind: 'example' }, font: 'modern', color: '#ffd60a', size: 'xl' }, checks);
  assert.deepEqual(c.look, { color: '#FFD60A', size: 'xl' });
  assert.throws(() => ec.readChoice({ song: { kind: 'example' }, size: 'medium' }, checks), (e) => e.status === 400);
  const routes = read('src', 'routes', 'aiCloud.js');
  assert.match(routes, /\.\.\.\(look && look\.color \? \{ text_color: look\.color \} : \{\}\),/);
  assert.match(routes, /\.\.\.\(look && look\.size \? \{ text_size: look\.size \} : \{\}\),/);
  assert.match(routes, /font: choice\.font, look: choice\.look,/);
  assert.match(routes, /const look = hookFonts\.lookFor\(template \? example : null, Boolean\(template\)\);/, 'its template\'s look only when the template is on');
  assert.match(routes, /looks: hookFonts\.looksForWindow\(\),/);
  assert.equal(cloud.cleanRecipe({ shots: [1, 2], text_size: 'small' }).text_size, 'small');
  assert.equal(cloud.cleanRecipe({ shots: [1, 2], text_color: '#ffd60a' }).text_color, '#FFD60A');
  const tpl = read('src', 'lib', 'conceptTemplates.js');
  assert.match(tpl, /const own = row \? await typeExampleOf\(db, row\.id, productType\) : null;/, 'a product type\'s own example (In the Wild x Flatlay\'s orange)');
  assert.match(tpl, /size: \['normal', 'large', 'xl'\]\.includes\(t\.text\.size\) \? t\.text\.size : null/);
});

// ---------- The window ----------
const ctx = vm.createContext({ document: { addEventListener() {}, getElementById: () => null, querySelectorAll: () => [] }, console });
vm.runInContext(`
const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const aibpState = { key: '1|W27TE002', data: null, open: new Set() };
const state = {};
let toasts = [];
function toast(m, bad) { toasts.push([m, Boolean(bad)]); }
function aicJobsFor() { return []; }
function dropReferenceHtml(s) { return '<example>'; }
${read('public', 'production.js')}
this.api = { prodMake, prodMakeCardHtml, prodMakeBulkHtml, prodMakeChoices, prodMakeApplyAll, prodMakeColour, prodMakeSize, prodMkPreviewStyle, prodMkDark };
`, ctx);
const ui = ctx.api;
const concept = (over = {}) => ({
  asset_id: 5, concept_name: 'Rug Drop', status: 'ready', clips: 10, row_clips: 9, ads: 2, hooks: [], used_hooks: [], folder_songs: [], template: { name: 'Rug Drop' },
  format: 'rug drop', format_label: 'Rug Drop', songs: [], slot: {}, font: { id: 'modern', weight: 'bold' }, look: { color: '#FFFFFF', size: 'normal', style: 'bold' }, ...over,
});
const line = (over = {}) => ({ hook: 'DID WE COOK? 🫣', from: 'typed', song: { kind: 'example' }, variations: 1, writing: false, font: 'modern', weight: 'bold', color: '#FFFFFF', size: 'normal', ...over });
const open = (concepts) => Object.assign(ui.prodMake, {
  open: true, plan: { concepts, fonts: hf.forWindow(), looks: hf.looksForWindow(), max_variations: 5 }, lines: new Map(concepts.map((c) => [c.asset_id, line()])),
  fontMenu: null, menu: null, bulkFont: { font: 'modern', weight: 'bold', color: '#FFFFFF', size: 'normal' }, bulk: { kind: 'example' },
});

test('a card: Colour (swatches and any colour) and Size (S M L XL) under Font and Weight; the preview in that colour and size', () => {
  open([concept()]);
  const h = ui.prodMakeCardHtml(concept(), line({ color: '#FFD60A', size: 'large' }));
  assert.ok(h.indexOf('aria-label="Weight"') < h.indexOf('Colour</span>') && h.indexOf('Colour</span>') < h.indexOf('>Music</label>'));
  assert.match(h, /<div class="cpd-mk-swatches" role="radiogroup" aria-label="Text colour">/);
  assert.match(h, /aria-checked="true" class="cpd-mk-swatch on" style="--sw:#FFD60A" title="Yellow"/);
  assert.match(h, /<label class="cpd-mk-swatch cpd-mk-swatch-pick" title="Any colour"><input type="color" value="#ffd60a" aria-label="Any colour" oninput="prodMakeColour\(5, this\.value, true\)" onchange="prodMakeColour\(5, this\.value\)"><\/label>/);
  assert.match(h, /<div class="cpd-mk-seg cpd-mk-size" role="group" aria-label="Text size"><button type="button" class="" aria-pressed="false" title="Small" onclick="prodMakeSize\(5, 'small'\)">S<\/button><button type="button" class="" aria-pressed="false" title="Medium" onclick="prodMakeSize\(5, 'normal'\)">M<\/button><button type="button" class="on" aria-pressed="true" title="Large" onclick="prodMakeSize\(5, 'large'\)">L<\/button><button type="button" class="" aria-pressed="false" title="Extra large" onclick="prodMakeSize\(5, 'xl'\)">XL<\/button><\/div>/);
  assert.match(h, /id="cpd-mk-pv-5" data-size="30" style="[^"]*;color:#FFD60A;-webkit-text-stroke:0\.14em rgba\(0,0,0,\.9\)"/, 'Rug Drop\'s bold text style, L: 24 x 0.048/0.05 x 1.3 (v2.8.5)');
  const custom = ui.prodMakeCardHtml(concept(), line({ color: '#123456' }));
  assert.match(custom, /class="cpd-mk-swatch cpd-mk-swatch-pick on" style="--sw:#123456" title="Your colour: #123456"/);
  assert.match(custom, /-webkit-text-stroke:0\.14em rgba\(255,255,255,\.9\)/, 'very dark text: a white outline, as on the video');
  assert.equal(ui.prodMkDark('#000000'), true);
  assert.equal(ui.prodMkDark('#FF3B30'), false, 'red keeps the black outline');
  assert.equal(ui.prodMkDark('#FF8A1E'), false, 'and orange');
  const small = ui.prodMkPreviewStyle(concept({ look: { style: 'classic' } }), line({ size: 'small' }));
  const xl = ui.prodMkPreviewStyle(concept({ look: { style: 'classic' } }), line({ size: 'xl' }));
  assert.ok(small.px < 24 && xl.px > 36, 'S smaller and XL bigger, as on the video');
});

test('picking: a swatch, any colour, a size; Bulk settings has Size and Colour too, and Apply to all sets them', () => {
  open([concept(), concept({ asset_id: 6 })]);
  ui.prodMakeColour(5, '#ff3b30');
  ui.prodMakeSize(5, 'xl');
  assert.deepEqual([ui.prodMake.lines.get(5).color, ui.prodMake.lines.get(5).size], ['#FF3B30', 'xl']);
  ui.prodMakeColour(5, 'red');
  ui.prodMakeSize(5, 'huge');
  assert.deepEqual([ui.prodMake.lines.get(5).color, ui.prodMake.lines.get(5).size], ['#FF3B30', 'xl'], 'nothing else');
  const b = ui.prodMakeBulkHtml();
  const at = (s) => b.indexOf(s);
  assert.ok(at('>Font</label>') < at('>Weight</span>') && at('>Weight</span>') < at('>Size</span>') && at('>Size</span>') < at('>Colour</span>')
    && at('>Colour</span>') < at('>Music</label>') && at('>Music</label>') < at('Apply to all</button>'), 'Font, Weight, Size, Colour, then Music');
  assert.match(b, /onclick="prodMakeSize\(0, 'large'\)"/);
  assert.match(b, /onclick="prodMakeColour\(0, '#000000'\)"/);
  ui.prodMakeColour(0, '#000000');
  ui.prodMakeSize(0, 'small');
  ui.prodMakeApplyAll();
  assert.deepEqual([...ui.prodMake.lines.values()].map((l) => `${l.color} ${l.size}`), ['#000000 small', '#000000 small']);
  ui.prodMakeSize(6, 'large');
  const sent = JSON.parse(JSON.stringify(ui.prodMakeChoices()));
  assert.deepEqual([sent[5].color, sent[5].size, sent[6].size], ['#000000', 'small', 'large'], 'each can still be changed');
  open([concept(), concept({ asset_id: 6 })]);
  ui.prodMakeSize(6, 'xl');
  const only = JSON.parse(JSON.stringify(ui.prodMakeChoices()));
  assert.deepEqual([only[5].color, only[5].size, only[6].color, only[6].size], [undefined, undefined, undefined, 'xl'], 'only what was picked: an untouched concept is made as before (its template\'s orange, the plan\'s size)');
  ui.prodMakeColour(5, '#FFFFFF');
  assert.equal(JSON.parse(JSON.stringify(ui.prodMakeChoices()))[5].color, '#FFFFFF', 'White picked is sent (over a template\'s orange)');
  const unknown = ui.prodMakeCardHtml(concept({ look: { color: null, size: 'normal', style: 'classic' } }), line({ color: null }));
  assert.match(unknown, />Colour <span class="cpd-mk-from">· example ad's<\/span><\/span>/, 'not studied yet: the example ad\'s colour, none ticked');
  assert.doesNotMatch(unknown, /class="cpd-mk-swatch on"/);
  const js = read('public', 'production.js');
  const opening = js.slice(js.indexOf('async function prodMakeEdits()'), js.indexOf('function prodMakeClose()'));
  assert.match(opening, /color: look\.color === undefined \? '#FFFFFF' : look\.color, size: look\.size \|\| 'normal'/, 'its template\'s look, else White, M');
  const css = read('public', 'production.css');
  assert.match(css, /\.cpd-mk-bulk-grid\{[^}]*grid-template-columns:160px 140px 150px minmax\(0,1fr\);/);
  assert.match(css, /\.cpd-mk-swatch\{[^}]*background:var\(--sw\);/);
});
