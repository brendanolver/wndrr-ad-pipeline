// v3.0.3 (WNDRR, 21 Dec 2026: "maybe when you make the concrete drop ad (click Make edits) you have to choose between the 2 versions? Like
// it's a button"): the Make Edits window's Auto · Drop · Zoom buttons on a Concrete Drop card. Auto (to start with) sends both formats and
// the video maker follows the one the footage was filmed in (v3.0.2); Drop or Zoom sends only that one, so it's followed without checking.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const templates = require('../src/lib/conceptTemplates');
const editChoices = require('../src/lib/editChoices');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

const HAVOK = { meta_ad_id: '120251219747040754', meta_creative_id: 'c-havok', link: null, ad_name: '#298 HAVOK RUGBY SWEATS' };
const STXLLER = { meta_ad_id: '120244314325610754', meta_creative_id: '962223963215629', link: null, ad_name: '#270 STXLLER HOODED WORK JACKET' };
const DROP_ROW = { id: 4, concept_name: 'Concrete Flat-Lay Drop', is_on: true, template: null, team_notes: '' };
const ZOOM_ROW = { id: 200, concept_name: 'Concrete Zoom', is_on: true, template: null, team_notes: 'Format 2: no drop.', backup_video: '/x/stxller_jacket_fl.mov', backup_for: 'meta:120244314325610754' };
const meta = async (p) => {
  const m = /^\/(c|v)-(\w+)$/.exec(p);
  if (!m) return { status: 404, data: {} };
  return m[1] === 'c' ? { status: 200, data: { video_id: `v-${m[2]}` } } : { status: 200, data: { source: `https://video.fbcdn.net/${m[2]}.mp4`, format: [{ width: 360, height: 640 }] } };
};
const fakeDb = ({ zoom = ZOOM_ROW, drop = DROP_ROW, metaAsked = [] } = {}) => ({
  query: async (sql, params = []) => {
    if (/FROM concept_templates WHERE concept_key = ANY/.test(sql)) return { rows: drop && drop.is_on ? [{ concept_name: drop.concept_name }] : [] };
    if (/FROM concept_templates WHERE concept_key = \$1/.test(sql)) {
      if (params[0] === 'concrete zoom') return { rows: zoom ? [zoom] : [] };
      if (params[0] === 'concrete flat-lay drop') return { rows: drop ? [drop] : [] };
      return { rows: [] };
    }
    if (/FROM concept_template_examples WHERE concept_template_id = \$1/.test(sql)) return { rows: [] };
    if (/FROM proven_winners pw JOIN reference_library/.test(sql)) { metaAsked.push(params[0]); return { rows: [params[0] === 'concrete zoom' ? STXLLER : HAVOK] }; }
    throw new Error(`unexpected query: ${sql.slice(0, 80)}`);
  },
});
const job = (extra, db = fakeDb()) => templates.forConcept(db, { conceptName: 'Concrete Drop', playbookName: 'Concrete Flat-Lay Drop', ...extra }, { get: meta });

test('Zoom picked: only Concrete Zoom is sent (no other format), even for a tee; Drop picked: only Concrete Drop, even for a jacket', async () => {
  const asked = [];
  const zoomTee = await job({ productType: 'BOX FIT TEES', pickedFormat: 'zoom' }, fakeDb({ metaAsked: asked }));
  assert.equal(zoomTee.template_format, 'Concrete Zoom');
  assert.equal(zoomTee.template_concept, 'Concrete Zoom');
  assert.equal(zoomTee.reference.key, 'meta:120244314325610754');
  assert.match(zoomTee.template_filmed, /no drop/);
  assert.equal(zoomTee.template_other, undefined, 'no other format, so the video maker follows it without checking the footage');
  assert.deepEqual(asked, ['concrete zoom'], "only the picked format's example is looked up");

  const dropJacket = await job({ productType: 'OUTERWEAR', pickedFormat: 'drop' });
  assert.equal(dropJacket.template_format, 'Concrete Drop');
  assert.equal(dropJacket.template_concept, 'Concrete Flat-Lay Drop');
  assert.equal(dropJacket.reference.key, 'meta:120251219747040754');
  assert.equal(dropJacket.template_other, undefined);

  // the format's own name works too; a picked format wins over the one an earlier ad was made as
  assert.equal((await job({ productType: 'OUTERWEAR', pickedFormat: 'Concrete Drop', usedFormat: 'Concrete Zoom' })).template_format, 'Concrete Drop');
});

test('Auto (nothing picked) is v3.0.2: both formats, the usual one first', async () => {
  const jacket = await job({ productType: 'OUTERWEAR' });
  assert.equal(jacket.template_format, 'Concrete Zoom');
  assert.equal(jacket.template_other.format, 'Concrete Drop');
  const auto = await job({ productType: 'OUTERWEAR', pickedFormat: 'auto' });
  assert.equal(auto.template_other.format, 'Concrete Drop', "'auto' isn't a pick");
});

test('a pick on a concept without both formats changes nothing (Zoom off, or not a Concrete concept)', async () => {
  const off = await job({ productType: 'OUTERWEAR', pickedFormat: 'zoom' }, fakeDb({ zoom: { ...ZOOM_ROW, is_on: false } }));
  assert.equal(off.template_format, undefined);
  assert.equal(off.reference.key, 'meta:120251219747040754', 'the Concrete Drop template, as before Concrete Zoom');
  const rug = await templates.forConcept(fakeDb(), { conceptName: 'Rug Drop', pickedFormat: 'zoom' }, { get: meta });
  assert.equal(rug.template_format, undefined);
});

test('formatChoice: which cards get the buttons, and the usual version for Auto', async () => {
  const choice = (extra, db = fakeDb()) => templates.formatChoice(db, { conceptName: 'Concrete Drop', playbookName: 'Concrete Flat-Lay Drop', ...extra });
  assert.deepEqual(await choice({ productType: 'OUTERWEAR' }), { usual: 'Concrete Zoom' });
  assert.deepEqual(await choice({ productType: 'SHORTS' }), { usual: 'Concrete Zoom' });
  assert.deepEqual(await choice({ productType: 'HEAVY WEIGHT TEES' }), { usual: 'Concrete Drop' });
  assert.deepEqual(await choice({ productName: 'FORGE HOODED WORK JACKET' }), { usual: 'Concrete Zoom' }, 'no type: the name');
  assert.deepEqual(await templates.formatChoice(fakeDb(), { conceptName: 'Concrete Zoom' }), { usual: 'Concrete Zoom' }, 'a slot swapped to Concrete Zoom');
  assert.equal(await choice({ productType: 'OUTERWEAR' }, fakeDb({ zoom: null })), null, 'no Concrete Zoom template');
  assert.equal(await choice({ productType: 'OUTERWEAR' }, fakeDb({ zoom: { ...ZOOM_ROW, is_on: false } })), null, 'Concrete Zoom off');
  assert.equal(await choice({ productType: 'OUTERWEAR' }, fakeDb({ drop: { ...DROP_ROW, is_on: false } })), null, 'Concrete Drop off');
  assert.equal(await templates.formatChoice(fakeDb(), { conceptName: 'POV iPhone' }), null);
});

test('the window\'s choice: drop or zoom kept, auto or none left out, anything else refused', () => {
  const pick = (format) => editChoices.readChoice({ hook: 'hi', song: { kind: 'example' }, ...(format === undefined ? {} : { format }) });
  assert.equal(pick('zoom').format, 'zoom');
  assert.equal(pick('DROP').format, 'drop');
  assert.equal(pick('auto').format, undefined);
  assert.equal(pick('').format, undefined);
  assert.equal(pick(undefined).format, undefined);
  assert.throws(() => pick('rug'), (e) => e.status === 400 && /Auto, Drop/.test(e.message));
});

test('Make Edits: make-plan says which cards get the buttons; product-make sends the pick to the job; the page sends it only when picked', () => {
  const route = read('src', 'routes', 'aiCloud.js');
  assert.match(route, /const formats = await conceptTemplates\.formatChoice\(pool, \{ conceptName: it\.concept_name, playbookName: names\.playbookName, productType: typeOf, productName: it\.product_name \}\)/);
  assert.match(route, /look,\n\s+formats,\n\s+\}\);/);
  assert.match(route, /format: choice\.format \|\| null, \/\/ v3\.0\.3/);
  assert.match(route, /templateFor\(\{ concept_name: concept\.concept_name, playbook_concept: playbookConcept, product_name: productName \}, null, typeOf, null, format\)/);
  assert.match(route, /forConcept\(pool, \{[^}]*usedFormat, pickedFormat: picked \}\)/);
  // the job keeps the pick, so its Redo, Song & hook and Try again stay that version (templateFor reads the earlier job's format_picked)
  assert.match(route, /const picked = conceptTemplates\.pickedFormatOf\(pickedFormat \|\| c\.format_picked\);/);
  assert.match(route, /format_picked: picked === conceptTemplates\.ZOOM_NAME \? 'zoom' : 'drop'/);
  assert.match(route, /template_filmed: undefined, format_picked: undefined \}/, 'cleared when nothing is picked');
  assert.match(route, /format_picked: _fp, \.\.\.asked \}/);
  assert.equal((route.match(/templateFor\(prev\.brief\.cloud, assetOf\(prev\), typeOfJob\(prev\), formatOfJob\(prev\)\)/g) || []).length, 4, 'all four follow-ups pass the earlier brief.cloud');

  const page = read('public', 'production.js');
  assert.match(page, /size: look\.size \|\| 'normal', format: 'auto' \}\);/, 'every card starts on Auto');
  assert.match(page, /\$\{prodMakeFormatHtml\(c, line\)\}/);
  assert.match(page, /if \(!c\.formats\) return '';/, 'only on a concept with both versions');
  assert.match(page, /\['auto', 'Auto'/);
  assert.match(page, /\['drop', 'Concrete Drop'/); // v3.0.4: full names on the tiles
  assert.match(page, /\['zoom', 'Concrete Zoom'/);
  assert.match(page, /if \(line\.format === 'drop' \|\| line\.format === 'zoom'\) out\[id\]\.format = line\.format;/);
  assert.match(read('public', 'production.css'), /\.cpd-mk-vopt\.on\{/);
});

// v3.0.4 (WNDRR, 21 Dec 2026: "Can we make the version option a bit clearer and noticeable?"): three tiles across the top of the card
test('the version tiles sit at the top of the card, with full names, what each looks like, and the picked one marked', () => {
  const page = read('public', 'production.js');
  // out of the left column, first in the middle one (above the hook)
  assert.match(page, /<div class="cpd-mk-mid">\n\s+\$\{prodMakeFormatHtml\(c, line\)\}\n\s+<div class="cpd-mk-lab cpd-mk-wide"><label for="cpd-mk-hook-/);
  assert.doesNotMatch(page, /Footage ready<\/span>\n\s+\$\{prodMakeFormatHtml/);
  const css = read('public', 'production.css');
  assert.match(css, /\.cpd-mk-vopts\{display:grid;grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  assert.match(css, /@media \(max-width:900px\)\{\n\s+\.cpd-mk-vopts\{grid-template-columns:1fr;\}/, 'stacked on a narrow window');

  // run the real card code
  const vm = require('node:vm');
  const ctx = vm.createContext({ document: { addEventListener() {}, getElementById: () => null, querySelectorAll: () => [] }, console });
  vm.runInContext(`const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');\n${page}\nthis.prodMakeFormatHtml = prodMakeFormatHtml;`, ctx);
  const html = (format, usual = 'Concrete Zoom') => ctx.prodMakeFormatHtml({ asset_id: 7, formats: { usual } }, { format });
  assert.equal(ctx.prodMakeFormatHtml({ asset_id: 7, formats: null }, { format: 'auto' }), '', 'none on other concepts');
  const auto = html('auto');
  assert.match(auto, /How was it filmed\? Auto usually picks Concrete Zoom for this product\./);
  assert.match(auto, /role="radiogroup" aria-label="Concrete Drop version"/);
  assert.equal((auto.match(/class="cpd-mk-vopt on"/g) || []).length, 1);
  assert.match(auto, /aria-checked="true" class="cpd-mk-vopt on"[^>]*onclick="prodMakeFormat\(7, 'auto'\)"><span class="cpd-mk-vopt-ic">[^]*?<b>Auto<\/b><small>Picks from the footage<\/small>/);
  assert.match(auto, /<b>Concrete Drop<\/b><small>Each colour dropped onto the concrete<\/small>/);
  assert.match(auto, /<b>Concrete Zoom<\/b><small>Laid flat, the camera zooms in<\/small>/);
  const zoom = html('zoom', 'Concrete Drop');
  assert.match(zoom, /aria-checked="true" class="cpd-mk-vopt on"[^>]*onclick="prodMakeFormat\(7, 'zoom'\)"/);
  assert.match(zoom, /aria-checked="false" class="cpd-mk-vopt"[^>]*onclick="prodMakeFormat\(7, 'auto'\)"/);
  assert.match(zoom, /Auto usually picks Concrete Drop/);
  assert.match(html('nonsense'), /aria-checked="true" class="cpd-mk-vopt on"[^>]*onclick="prodMakeFormat\(7, 'auto'\)"/, 'anything else shows Auto');
});
