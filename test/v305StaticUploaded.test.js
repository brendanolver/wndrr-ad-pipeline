// v3.0.5 (WNDRR, 21 Dec 2026, on the Creative Production Meta column: "why do they look different? (Uploaded)"): a still image ticked as
// uploaded shows the same green "✓ Uploaded" as a video concept (no number: the app never sends a still image). Clicking it still
// unticks it, after asking; an unticked still image keeps its tick box.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

function load({ confirmAnswer = true } = {}) {
  const calls = [];
  const asked = [];
  const ctx = vm.createContext({ document: { addEventListener() {}, getElementById: () => null, querySelectorAll: () => [] }, console });
  vm.runInContext(`const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const aibpState = { key: '1|TEE', data: { jobs: [] } };
const state = { currentDropId: 1, currentProduct: { product_code: 'TEE' } };
${read('public', 'production.js')}
this.api = { prodMetaHtml, prodStaticUploaded, setRows: (rows) => { prodRows = () => rows; } };`, ctx);
  ctx.toggleDropMilestone = (input) => calls.push({ id: input.dataset.assetId, checked: input.checked });
  ctx.confirm = (m) => { asked.push(m); return confirmAnswer; };
  return { ...ctx.api, calls, asked };
}

const still = (done) => ({ id: 4, isStatic: true, s: { asset_id: 4, concept_name: 'Concrete Flatlay' }, uploadedByHand: done });

test('a ticked still image shows the same green ✓ Uploaded as a video concept', () => {
  const ui = load();
  const html = ui.prodMetaHtml(still(true));
  assert.match(html, /^<label class="dpv-ms cpd-static-ms cpd-static-up done cpd-meta-state"[^>]*><input type="checkbox" data-asset-id="4" data-ms="uploaded"[^>]* checked onchange="prodStaticUploaded\(this\)"><span class="cpd-tick">[^]*<\/span>Uploaded<\/label>$/);
  assert.doesNotMatch(html, /dpv-ms-box|cpd-sub/, 'no tick box and no line under it');
  // the label a video concept marked as uploaded shows
  const video = ui.prodMetaHtml({ id: 3, s: { asset_id: 3, concept_name: 'Concrete Drop' }, inMeta: [], picked: [], metaFailed: [], sending: [], metaTotal: 0, uploadedByHand: true, ads: 0 });
  assert.match(video, /<span class="cpd-tick">[^]*<\/span>Uploaded<\/span>$/);
  const css = read('public', 'production.css');
  assert.match(css, /\.cpd-meta-state\.done\{color:#15803d;\}/);
  assert.match(css, /\.cpd-static-up\{cursor:pointer;\}/);
});

test('an unticked still image keeps its tick box', () => {
  const html = load().prodMetaHtml(still(false));
  assert.match(html, /^<label class="dpv-ms cpd-static-ms"[^>]*><input type="checkbox" data-asset-id="4"[^>]*onchange="prodStaticUploaded\(this\)"><span class="dpv-ms-box">[^]*<\/label><small class="cpd-sub">Tick when uploaded<\/small>$/);
  assert.doesNotMatch(html, / checked/);
});

test('unticking asks first; ticking saves straight away', () => {
  const box = (checked) => ({ checked, dataset: { assetId: '4' } });
  const no = load({ confirmAnswer: false });
  no.setRows([still(true)]);
  const b = box(false);
  no.prodStaticUploaded(b);
  assert.deepEqual(no.asked, ['Untick Uploaded to Meta for "Concrete Flatlay"?']);
  assert.equal(b.checked, true, 'stays ticked');
  assert.equal(no.calls.length, 0, 'nothing saved');

  const yes = load({ confirmAnswer: true });
  yes.setRows([still(true)]);
  yes.prodStaticUploaded(box(false));
  assert.deepEqual(yes.calls, [{ id: '4', checked: false }]);

  const tick = load({ confirmAnswer: false });
  tick.setRows([still(false)]);
  tick.prodStaticUploaded(box(true));
  assert.equal(tick.asked.length, 0);
  assert.deepEqual(tick.calls, [{ id: '4', checked: true }]);
});
