// v2.8.5 (WNDRR, 16 Dec 2026: the hook text "needs to be more like the reference video in terms of size and placement. This would probably
// apply for all the concepts"): the video maker's new text sizes (bold 0.048, classic 0.05, measured on the example ads), which the Make
// Edits window's preview uses too. Classic at M stays 24px in the preview; bold is now nearly as big (was 20px).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const hf = require('../src/lib/hookFonts');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('the styles are the video maker\'s new sizes, in the app and in the window\'s own copy', () => {
  assert.deepEqual(hf.STYLES, { classic: { size: 0.05, outline: 0.07 }, bold: { size: 0.048, outline: 0.14 }, tall: { size: 0.062, outline: 0.09 } });
  const prod = read('public/production.js');
  assert.match(prod, /styles: \{ classic: \{ size: 0\.05, outline: 0\.07 \}, bold: \{ size: 0\.048, outline: 0\.14 \}, tall: \{ size: 0\.062, outline: 0\.09 \} \}/);
  assert.match(prod, /const px = Math\.round\(24 \* \(st\.size \/ 0\.05\) \* z\.scale\);/);
});

test('the preview: classic at M is 24px, bold at M 23px, bold at L 30px', () => {
  const src = read('public/production.js');
  const fn = src.slice(src.indexOf('function prodMkPreviewStyle'), src.indexOf('// The video maker\'s rule (src/Variation.tsx isDarkText)'));
  const ctx = { prodMkLooks: () => ({ sizes: hf.SIZES, styles: hf.STYLES }), prodMkHex: (v) => v || '#FFFFFF', prodMkDark: () => false, prodMkFontStyle: () => 'font-family:x' };
  vm.createContext(ctx);
  vm.runInContext(`${fn}; this.f = prodMkPreviewStyle;`, ctx);
  const px = (style, size) => ctx.f({ look: { style } }, { size }).px;
  assert.equal(px('classic', 'normal'), 24);
  assert.equal(px('bold', 'normal'), 23);
  assert.equal(px('bold', 'large'), 30);
});

test('version 2.8.5 is in the history', () => {
  const h = JSON.parse(read('version-history.json'));
  const entry = h.entries.find((v) => v.version === '2.8.5');
  assert.ok(entry && /middle of the video/.test(entry.title));
});
