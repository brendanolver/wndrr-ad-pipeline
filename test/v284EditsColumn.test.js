// v2.8.4 (WNDRR, 16 Dec 2026: "View Ads (49) can be misleading because this represents the total number of historical generated versions
// rather than the number of ads ready to use"): on a product's Creative Production table the Ads column is Edits. View Edits has no count
// on it; under it "N latest · N total" (· N picked in green once one is picked). Latest is the newest finished set, the same one View Edits
// opens on. Each state says underneath what's happening. Meta says "Pick in View Edits". An edit isn't an ad until it's picked.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

// The table and View Edits run together, as on the page, on the same sets
const ctx = vm.createContext({ document: { addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], activeElement: null }, console });
vm.runInContext(`
const STATUSES = ['not_started', 'awaiting_proven_concept', 'awaiting_concept_development', 'concept_script', 'filming', 'editing', 'qc', 'uploaded_live'];
const AIB_PLUS_SVG = '<plus>';
const AIB_CHECK_SVG = '<check>';
const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const aibAgo = () => '2 min ago';
const aibpState = { key: '1|W27TE002', dropId: 1, product: { product_code: 'W27TE002' }, data: null, open: new Set() };
const state = { currentDropId: 1, currentProduct: { product_code: 'W27TE002' } };
const aicBusy = (job) => job && (job.status === 'queued' || job.status === 'working');
let JOBS = {};
function aicJobsFor(id) { return JOBS[id] || []; }
${read('public', 'production.js')}
${read('public', 'adsWorkspace.js')}
this.api = { prodRow, prodAdsHtml, prodMetaHtml, prodMenuHtml, awFiltered, awPrevious, awHeadHtml, awLibHtml, awSelected,
  set: (jobs) => { JOBS = { 5: jobs }; aibpState.data = { concepts: [{ id: 5, concept_name: 'Rug Drop', proven: true }], footage: { concepts: { 5: { status: 'found', videos: 4, path: '/x', label: 'x' } } } }; awState.ws.clear(); },
  foot: (f) => { aibpState.data.footage.concepts[5] = f; } };
`, ctx);
const ui = ctx.api;
const slot = { asset_id: 5, concept_name: 'Rug Drop', asset_status: 'editing', asset_format: 'video' };
const vid = (id, extra = {}) => ({ id, version: id, hook: `Hook ${id}`, picked: false, meta_status: null, hidden_at: null, ...extra });
// 48 made one at a time, then a set of 3 variations made together (51 in all)
const history = () => {
  const jobs = [{ id: 49, status: 'done', brief: { cloud: { videos: 3 } }, videos: [vid(51), vid(50, { picked: true }), vid(49)] }];
  for (let k = 48; k >= 1; k--) jobs.push({ id: k, status: 'done', brief: { cloud: {} }, videos: [vid(k, k === 30 ? { picked: true, meta_status: 'done' } : {})] });
  return jobs;
};
const cell = (jobs) => { ui.set(jobs); return ui.prodAdsHtml(ui.prodRow(slot)); };

test('View Edits (no count on it) with the + beside it, and "3 latest · 51 total · 2 picked" under it, picked in green', () => {
  const html = cell(history());
  assert.match(html, /aria-expanded="false" title="Watch and pick the edits, and upload the picked ads to Meta">View Edits<\/button><button type="button" class="cpd-more-btn" onclick="aicOpen\(5\)"/);
  assert.doesNotMatch(html, /View Edits \(|View Ads/);
  assert.match(html, /<small class="cpd-sub cpd-counts" title="3 edits in the latest set, 51 edits in all\. 2 edits picked as ads \(hidden ones not counted\)">3 latest · 51 total · <b class="yes">2 picked<\/b><\/small>$/);
  assert.match(read('public', 'production.css'), /\.cpd-counts b\.yes\{color:#15803d;\}/, 'green, as before');
});

test('one edit in the newest set: "1 latest · 49 total", and no picked part until one is picked', () => {
  const jobs = [{ id: 50, status: 'done', videos: [vid(52)] }, ...history().map((j) => ({ ...j, videos: j.videos.map((v) => ({ ...v, picked: false, meta_status: null })) }))];
  jobs.splice(1, 1, { id: 49, status: 'done', videos: [vid(51)] }); // 1 + 1 + 48 = 50 edits, of which 1 hidden below
  jobs[2].videos[0].hidden_at = '2026-12-12T00:00:00Z';
  assert.match(cell(jobs), />1 latest · 49 total<\/small>$/, 'hidden edits are never counted');
});

test('latest is the newest FINISHED set: while new versions are made the last finished set stays latest, in the table and in View Edits', () => {
  const jobs = [{ id: 60, status: 'working', progress: 'Saving the 2 videos to Dropbox', brief: { cloud: { videos: 2 } }, videos: [vid(61)] }, ...history()];
  const html = cell(jobs);
  assert.match(html, /View Edits<\/button><span class="cpd-busy-chip editing"/, 'View Edits stays, with the set being made beside it');
  assert.match(html, />3 latest · 52 total · <b class="yes">2 picked<\/b>/);
  assert.equal(ui.awFiltered(5, 'latest').length, 3, 'View Edits\' Latest Edits is the same 3');
  ui.set([{ id: 60, status: 'done', videos: [vid(62), vid(61)] }, ...history()]);
  assert.match(ui.prodAdsHtml(ui.prodRow(slot)), />2 latest · 53 total · /, 'once it\'s finished it is the latest');
  assert.equal(ui.awFiltered(5, 'latest').length, 2);
  assert.equal(ui.awPrevious(5).length, 51, 'and the set before moves into Previous Edits');
});

test('a failed newest set doesn\'t count as latest; the set before it stays, with Edit failed · Retry', () => {
  const html = cell([{ id: 70, status: 'failed', error: 'No usable clips', videos: [] }, ...history()]);
  assert.match(html, />3 latest · 51 total · <b class="yes">2 picked<\/b><\/small><button type="button" class="cpd-link-btn fail" onclick="prodRetry\(70, this\)"[^>]*>Edit failed · Retry<\/button>$/);
});

test('each state says what\'s happening underneath', () => {
  const states = [
    [[], 'found', /<plus>Make Edits<\/button><small class="cpd-sub">Ready to edit<\/small>$/],
    [[{ id: 1, status: 'queued', videos: [] }], 'found', />Queued<\/button><small class="cpd-sub">Awaiting video maker<\/small>$/],
    [[{ id: 1, status: 'working', brief: { cloud: { videos: 1 } }, videos: [] }], 'found', /Editing…<\/button><small class="cpd-sub">1 edit in progress<\/small>$/],
    [[{ id: 1, status: 'failed', error: 'x', videos: [] }], 'found', />Retry<\/button><small class="cpd-sub fail"[^>]*>Edit failed<\/small>$/],
    [[], 'missing', /disabled title="Add footage[^"]*">Make Edits<\/button><small class="cpd-sub">Awaiting footage<\/small>$/],
  ];
  for (const [jobs, status, want] of states) {
    ui.set(jobs);
    ui.foot({ status, videos: status === 'found' ? 4 : 0, path: '/x', label: 'x' });
    assert.match(ui.prodAdsHtml(ui.prodRow(slot)), want);
  }
  assert.match(ui.prodAdsHtml(ui.prodRow({ ...slot, asset_format: 'static' })), /Not applicable<\/span><small class="cpd-sub">&mdash;<\/small>$/);
});

test('Meta: Pick in View Edits; an edit is only an ad for Meta once it\'s picked', () => {
  ui.set([{ id: 1, status: 'done', videos: [vid(1), vid(2)] }]);
  const none = ui.prodMetaHtml(ui.prodRow(slot));
  assert.match(none, /No ads picked<\/span><small class="cpd-sub">Pick in View Edits<\/small>$/);
  assert.doesNotMatch(none, /Upload to Meta/, 'made edits aren\'t ready for Meta');
  ui.set([{ id: 1, status: 'done', videos: [vid(1, { picked: true }), vid(2)] }]);
  assert.match(ui.prodMetaHtml(ui.prodRow(slot)), /Upload to Meta \(1\)<\/button><small class="cpd-sub">Ready to upload<\/small>$/);
  ui.set([]);
  assert.match(ui.prodMetaHtml(ui.prodRow(slot)), /No edits yet<\/span>$/);
});

test('the words: Edits heading, Make Edits / View Edits, the Make edits panel, and View Edits counts edits', () => {
  const html = read('public', 'index.html');
  assert.match(html, /<span class="dpv-c-foot">Footage <small>\(Dropbox\)<\/small><\/span>\s*<span class="dpv-c-ads">Edits<\/span>\s*<span class="dpv-c-meta">Meta<\/span>/);
  assert.match(html, /<h3 id="aic-modal-title">Make edits<\/h3>/);
  const aib = read('public', 'aiBuilder.js');
  assert.match(aib, /textContent = `Make edits · \$\{concept\.concept_name\}`/);
  assert.match(aib, /return 'Generate edit';/);
  ui.set(history());
  assert.match(ui.awHeadHtml(5), /51 edits<span class="aw-dot" aria-hidden="true">·<\/span>2 picked/);
  assert.match(ui.prodMenuHtml(ui.prodRow(slot)), />Make new edits</);
});

test('version 2.8.4', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.version, '2.8.4');
  const h = JSON.parse(read('version-history.json'));
  const entry = h.entries.find((v) => v.version === '2.8.4');
  assert.ok(entry && /Edits/.test(entry.title));
});
