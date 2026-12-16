// v2.8.9 (WNDRR, 16 Dec 2026, "can we have this as a percent of complete?" about Editing… / Queued in the Edits column): a set being made
// shows Editing 45%, worked out from the step the video maker is on; Queued stays Queued.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

// The page's table code with the elements it fills
const els = {};
const el = (id) => (els[id] = els[id] || { id, innerHTML: '', value: '', disabled: false, checked: false, hidden: false, textContent: '', title: '' });
const ctx = vm.createContext({
  document: { addEventListener() {}, getElementById: (id) => el(id), querySelector: () => null, querySelectorAll: () => [], activeElement: null },
  console,
});
vm.runInContext(`
const STATUSES = ['not_started', 'awaiting_proven_concept', 'awaiting_concept_development', 'concept_script', 'filming', 'editing', 'qc', 'uploaded_live'];
const AIB_PLUS_SVG = '<plus>';
const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const aibpState = { key: '1|W27TE002', dropId: 1, product: { product_code: 'W27TE002' }, data: null, open: new Set(), folders: {} };
const state = { currentDropId: 1, currentProduct: { product_code: 'W27TE002' } };
const aicBusy = (job) => job && (job.status === 'queued' || job.status === 'working');
const aibAgo = () => 'just now';
let JOBS = {};
function aicJobsFor(id) { return JOBS[id] || []; }
${read('public', 'production.js')}
this.ui = { prodEditPercent, prodRow, prodMetaHtml, prodAdsHtml, prodMatches, prodRenderBar, prodRenderCards, prodRenderSync, prodState, PROD_FILTERS, cpdCardFigures,
  set: (jobs, footage) => { JOBS = jobs; aibpState.data = { footage: { concepts: footage }, me: { assignee: 'Mark' } }; } };
`, ctx);
const ui = ctx.ui;
const slot = (id, over = {}) => ({ id: 100 + id, asset_id: id, concept_name: `Concept ${id}`, asset_status: 'editing', asset_format: 'video', asset_concept_assignee: 'Mark', ...over });
const found = { status: 'found', videos: 4, path: '/x', label: 'x' };
const working = (progress, over = {}) => ({ id: 9, status: 'working', progress, videos: [], brief: { cloud: { videos: 1 } }, ...over });

// Every step the cloud video maker sends (worker scripts/worker.mjs progress(...)), in the order a job goes through them
const FIRST_TIME = [
  'Starting',
  'Getting the footage from Dropbox',
  'Getting the footage from Dropbox (1 of 4)',
  'Getting the footage from Dropbox (4 of 4)',
  'Making edit-friendly clips from 4 videos',
  'Claude is looking at the clips',
  'Turning clips the right way up (1 of 2)',
  'Turning clips the right way up (2 of 2)',
  'Looking at example ads',
  'Claude is planning the edit (with 16 example ads)',
  'Choosing the songs',
  'Making video 1 of 3',
  'Making video 2 of 3',
  'Making video 3 of 3',
  'Saving the 3 videos to Dropbox',
  'Saving the 3 videos to Dropbox (1 saved)',
  'Saving the 3 videos to Dropbox (2 saved)',
];
const TEMPLATE = [
  'Starting',
  'Getting the footage from Dropbox',
  'Same footage as last time, so the clips are ready already',
  'Claude is looking at the clips again (for the parts worth using)',
  'Checking the footage was filmed like the edit template',
  "Getting the edit template's reference ad",
  'Claude is matching the footage to the edit template',
  'Choosing the songs',
  'Making the video',
  'Saving the video to Dropbox',
];

test('percent from the video maker\'s step: always a number, only ever goes up, under 100 until it\'s done', () => {
  for (const steps of [FIRST_TIME, TEMPLATE]) {
    const pcts = steps.map((m) => ui.prodEditPercent(working(m)));
    pcts.forEach((p, i) => assert.ok(Number.isInteger(p) && p > 0 && p < 100, `${steps[i]} → ${p}`));
    for (let i = 1; i < pcts.length; i += 1) assert.ok(pcts[i] >= pcts[i - 1], `${steps[i - 1]} (${pcts[i - 1]}%) then ${steps[i]} (${pcts[i]}%)`);
  }
  assert.deepEqual(FIRST_TIME.map((m) => ui.prodEditPercent(working(m))), [2, 5, 5, 13, 20, 30, 32, 35, 45, 50, 60, 65, 73, 82, 92, 94, 97]);
  assert.equal(ui.prodEditPercent(working("Studying the reference ad (once, for the edit template)")), 42);
  assert.equal(ui.prodEditPercent(working('Getting the song')), 60);
  assert.equal(ui.prodEditPercent(working(null)), 2, 'just started, no step yet');
  assert.equal(ui.prodEditPercent(working('Something new the video maker says')), null, 'a step it doesn\'t know: no made-up number');
  assert.equal(ui.prodEditPercent({ status: 'queued', progress: null }), null, 'queued: not started');
  assert.equal(ui.prodEditPercent({ status: 'done', progress: null }), null);
  assert.equal(ui.prodEditPercent(null), null);
});

test('Edits column: Editing 45% while a set is made (first set and new versions); Queued stays Queued; the step in the tip', () => {
  ui.set({ 5: [working('Making video 2 of 3', { brief: { cloud: { videos: 3 } } })] }, { 5: found });
  const first = ui.prodAdsHtml(ui.prodRow(slot(5)));
  assert.match(first, /<button type="button" class="cpd-ads-btn editing" onclick="aicOpen\(5\)" title="Making video 2 of 3 · 73% done"><span class="aibp-spin" aria-hidden="true"><\/span>Editing <span class="cpd-pct">73%<\/span><\/button>/);
  assert.match(first, /3 edits in progress/);

  ui.set({ 5: [working('Claude is planning the edit (with 16 example ads)'), { id: 4, status: 'done', videos: [{ id: 1, reviewed: true }] }] }, { 5: found });
  const more = ui.prodAdsHtml(ui.prodRow(slot(5)));
  assert.match(more, /<span class="cpd-busy-chip editing" title="New versions being made: Claude is planning the edit \(with 16 example ads\) · 50% done\. The 1 edit made already stay\."><span class="aibp-spin" aria-hidden="true"><\/span>Editing <span class="cpd-pct">50%<\/span><\/span>/);

  ui.set({ 5: [{ id: 9, status: 'queued', progress: null, videos: [], brief: { cloud: { videos: 1 } } }, { id: 4, status: 'done', videos: [{ id: 1, reviewed: true }] }] }, { 5: found });
  const queued = ui.prodAdsHtml(ui.prodRow(slot(5)));
  assert.match(queued, /<span class="cpd-busy-chip queued"[^>]*>Queued<\/span>/);
  assert.doesNotMatch(queued, /%/);

  ui.set({ 5: [working('Something new the video maker says')] }, { 5: found });
  assert.match(ui.prodAdsHtml(ui.prodRow(slot(5))), /<\/span>Editing…<\/button>/, 'a step it doesn\'t know: Editing… as before');
});

test('the number keeps its width as it changes', () => {
  assert.match(read('public', 'production.css'), /\.cpd-pct\{font-variant-numeric:tabular-nums;\}/);
});

test('version 2.8.9 is in the history', () => {
  const entry = JSON.parse(read('version-history.json')).entries.find((e) => e.version === '2.8.9');
  assert.ok(entry && /percent/i.test(entry.title));
});
