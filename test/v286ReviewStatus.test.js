// v2.8.6 (WNDRR, 16 Dec 2026: "Creative Production – Introduce Review Status"): every edit starts unreviewed (shared by the team, saved on
// the server) until someone marks it reviewed, picks it or hides it. The Edits column says what to do next (amber Review Edits (N) with
// "N unreviewed · N total", then View Edits with "N total edits"); a fifth card, Ready to Review; View Edits gets Needs Review, an amber dot,
// Mark as Reviewed beside Pick This Ad, and goes on to the next edit to review. Old edits: only each concept's newest unpicked set.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const { latestToUnreview, LOCK_KEY } = require('../src/lib/editReview');

// ---------- The server ----------
test('schema: edits there before count as reviewed, every edit after starts unreviewed; who and when; no UPDATE in the schema', () => {
  const schema = read('db', 'schema.sql');
  const add = schema.indexOf('ADD COLUMN IF NOT EXISTS reviewed BOOLEAN NOT NULL DEFAULT true;');
  const def = schema.indexOf('ALTER COLUMN reviewed SET DEFAULT false;');
  assert.ok(add > 0 && def > add, 'the column comes in as true for the edits there, then defaults to false');
  assert.match(schema, /ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;/);
  assert.match(schema, /ADD COLUMN IF NOT EXISTS reviewed_by_user_id INTEGER REFERENCES users\(id\) ON DELETE SET NULL;/);
  assert.ok(add < schema.indexOf('-- Approved Ad Matching concepts'), 'with the other ai_builder_videos columns');
});

test('a finished edit is saved unreviewed; the same file sent again keeps its status', () => {
  const r = read('src', 'routes', 'aiBuilder.js');
  assert.match(r, /preview, thumb, recipe, reviewed\)\s*VALUES \(\$1,\$2,\$3,\$4,\$5,\$6,\$7,\$8,\$9,\$10,\$11,\$12,\$13,\$14,false\)/);
  const conflict = r.slice(r.indexOf('ON CONFLICT (job_id, file_path) DO UPDATE'), r.indexOf('RETURNING id`,', r.indexOf('ON CONFLICT (job_id, file_path) DO UPDATE')));
  assert.doesNotMatch(conflict, /reviewed/);
  assert.match(r, /v\.reviewed, v\.reviewed_at, \(SELECT name FROM users ru WHERE ru\.id = v\.reviewed_by_user_id\) AS reviewed_by`;/, 'the page gets the status and who');
  const cols = r.slice(r.indexOf('const VIDEO_META_COLUMNS = `'), r.indexOf('`;', r.indexOf('const VIDEO_META_COLUMNS = `')));
  assert.doesNotMatch(cols, /\/\//, 'no notes inside the SQL (a // there broke the product page\'s query)');
});

test('PATCH: { reviewed } marks it reviewed or unreviewed again; a pick or a hide reviews it; unpick and bring back keep it', () => {
  const r = read('src', 'routes', 'aiBuilder.js');
  assert.match(r, /if \(req\.body && 'reviewed' in req\.body\) \{/);
  assert.match(r, /SET reviewed = \$2, reviewed_at = CASE WHEN \$2 THEN now\(\) ELSE NULL END,\s*reviewed_by_user_id = CASE WHEN \$2 THEN \$3::int ELSE NULL END/);
  assert.match(r, /const REVIEW_ON = \(on\) => `reviewed = reviewed OR \$\{on\},/, 'only ever turns it on');
  assert.equal((r.match(/\$\{REVIEW_ON\('\$2'\)\}/g) || []).length, 2, 'the pick and the hide');
  assert.ok(r.indexOf("'reviewed' in req.body") < r.indexOf("'hidden' in req.body"), 'its own request, before hide and pick');
});

const e = (id, job, over = {}) => ({ id, job_id: job, job_status: 'done', job_created_at: `2026-12-${String(job).padStart(2, '0')}T00:00:00Z`, drop_id: 1, product_code: 'W27', asset_id: 5, hidden: false, picked: false, meta_status: null, ...over });
test('old edits: each concept\'s newest finished set is unreviewed unless one of it was picked or sent; older sets stay reviewed', () => {
  assert.deepEqual(latestToUnreview([e(1, 1), e(2, 2), e(3, 3), e(4, 3)]).sort(), [3, 4], 'the newest set, both its edits');
  assert.deepEqual(latestToUnreview([e(1, 1), e(2, 2), e(3, 3, { picked: true }), e(4, 3)]), [], 'a pick in it: the team has seen it');
  assert.deepEqual(latestToUnreview([e(1, 1), e(3, 3, { meta_status: 'done' })]), [], 'sent to Meta');
  assert.deepEqual(latestToUnreview([e(1, 1), e(2, 2, { job_status: 'failed' })]), [2], 'a finished set (even one that failed part way) with an edit in it is the newest finished set');
  assert.deepEqual(latestToUnreview([e(1, 1), e(2, 2, { hidden: true })]), [1], 'a set whose edits are all hidden isn\'t the latest');
  assert.deepEqual(latestToUnreview([e(1, 1), e(2, 2), e(3, 2, { hidden: true })]), [2], 'hidden edits stay as they are');
  assert.deepEqual(latestToUnreview([e(1, 1), e(2, 2, { job_status: 'working' })]).sort(), [1, 2], 'a set being made is new, and the one before is the latest finished');
  assert.deepEqual(latestToUnreview([e(1, 1), e(2, 2, { asset_id: 6 }), e(3, 3, { product_code: 'W28' })]).sort(), [1, 2, 3], 'each concept of each product');
  assert.deepEqual(latestToUnreview([e(1, 1, { asset_id: null }), e(2, 2, { product_code: null })]), [], 'not a product concept');
});

test('the one-time change: runs once at start-up with its own lock, and only touches edits nobody reviewed or picked', () => {
  const lib = read('src', 'lib', 'editReview.js');
  assert.match(lib, /UPDATE ai_builder_videos SET reviewed = false WHERE id = ANY\(\$1::int\[\]\) AND reviewed_at IS NULL AND NOT picked/);
  assert.match(read('src', 'server.js'), /require\('\.\/lib\/editReview'\)\.unreviewLatestOnce\(pool\)/);
  const others = fs.readdirSync(path.join(__dirname, '..', 'src', 'lib')).filter((f) => f !== 'editReview.js' && f.endsWith('.js'))
    .filter((f) => read('src', 'lib', f).includes(String(LOCK_KEY)));
  assert.deepEqual(others, [], `lock ${LOCK_KEY} is this change's alone`);
});

// ---------- The table and View Edits, together, as on the page ----------
const calls = [];
const ctx = vm.createContext({ document: { addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], activeElement: null }, console });
vm.runInContext(`
const STATUSES = ['not_started', 'awaiting_proven_concept', 'awaiting_concept_development', 'concept_script', 'filming', 'editing', 'qc', 'uploaded_live'];
const AIB_PLUS_SVG = '<plus>';
const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const aibpState = { key: '1|W27TE002', dropId: 1, product: { product_code: 'W27TE002' }, data: null, open: new Set() };
const state = { currentDropId: 1, currentProduct: { product_code: 'W27TE002' }, currentUser: { name: 'Lucy' } };
const aicBusy = (job) => job && (job.status === 'queued' || job.status === 'working');
let JOBS = {};
let CALLS = [];
let TOASTS = [];
let FAIL = false;
function aicJobsFor(id) { return JOBS[id] || []; }
function aicToggleAds(id) { CALLS.push('toggle ' + id); if (aibpState.open.has(id)) aibpState.open.delete(id); else aibpState.open.add(id); }
function aibpFillChips() { CALLS.push('fill'); }
function aibAllVideos() { return Object.values(JOBS).flat().flatMap((j) => j.videos); }
function aibRedraw() { CALLS.push('redraw'); }
async function aibPick(id, picked) { aibAllVideos().forEach((v) => { if (v.id === id) { v.picked = picked; if (picked) v.reviewed = true; } }); }
async function api(url, opts) { CALLS.push(url + ' ' + opts.body); if (FAIL) throw new Error('No connection'); return { reviewed_at: '2026-12-16T03:00:00Z' }; }
function toast(t) { TOASTS.push(t); }
${read('public', 'production.js')}
${read('public', 'adsWorkspace.js')}
this.ui = { prodRow, prodAdsHtml, prodMetaHtml, prodMatches, cpdCardFigures, PROD_FILTERS, awFiltered, awLibHtml, awSelected, awPvActsHtml, awPvHeadHtml,
  awHeadHtml, awDetailsHtml, awReviewOpen, awReview, awPick, awWs, awState, aibpState, awSelect, awStep, awFilter, awOpened, awToReview,
  calls: () => CALLS, toasts: () => TOASTS, clear: () => { CALLS = []; TOASTS = []; }, fail: (b) => { FAIL = b; },
  set: (jobs) => { JOBS = { 5: jobs }; aibpState.data = { concepts: [{ id: 5, concept_name: 'Rug Drop', proven: true }], footage: { concepts: { 5: { status: 'found', videos: 4, path: '/x', label: 'x' } } } }; awState.ws.clear(); aibpState.open.clear(); } };
`, ctx);
const ui = ctx.ui;
const slot = { asset_id: 5, concept_name: 'Rug Drop', asset_status: 'editing', asset_format: 'video' };
const vid = (id, extra = {}) => ({ id, version: id, hook: `Hook ${id}`, picked: false, meta_status: null, hidden_at: null, reviewed: true, ...extra });
// 49 reviewed edits made one at a time, then a newest one nobody has looked at (50 in all)
const history = (newest = {}) => {
  const jobs = [{ id: 50, status: 'done', videos: [vid(50, { reviewed: false, ...newest })] }];
  for (let k = 49; k >= 1; k--) jobs.push({ id: k, status: 'done', videos: [vid(k, k === 30 ? { picked: true, meta_status: 'done' } : {})] });
  return jobs;
};
const cell = (jobs) => { ui.set(jobs); return ui.prodAdsHtml(ui.prodRow(slot)); };

test('Edits column: amber Review Edits (1) with "50 total edits" (v2.8.8: the count is on the button only) and the + beside it; View Edits with "50 total edits" once reviewed', () => {
  const due = cell(history());
  assert.match(due, /<button type="button" class="cpd-ads-btn review" onclick="prodReview\(5\)" aria-expanded="false" title="1 new edit nobody has reviewed yet\. Opens View Edits on the newest one\.">Review Edits \(1\)<\/button><button type="button" class="cpd-more-btn" onclick="prodMakeOne\(5\)"/);
  assert.match(due, /<small class="cpd-sub cpd-counts" title="50 edits in all, 1 not reviewed yet\. 1 edit picked as an ad \(hidden ones not counted\)">50 total edits<\/small>$/);
  assert.doesNotMatch(due, /unreviewed/, 'v2.8.8: not said twice');
  const done = cell(history({ reviewed: true }));
  assert.match(done, />View Edits<\/button><button type="button" class="cpd-more-btn"/);
  assert.match(done, />50 total edits<\/small>$/);
  assert.doesNotMatch(done, /Review Edits/);
  assert.match(cell([{ id: 1, status: 'done', videos: [vid(1)] }]), />1 total edit<\/small>$/);
});

test('the count is of unreviewed edits, not every edit; a hidden one isn\'t counted; a still image has none', () => {
  const jobs = history();
  jobs[1].videos[0].reviewed = false;
  jobs[2].videos[0].reviewed = false;
  jobs[2].videos[0].hidden_at = '2026-12-15T00:00:00Z';
  const html = cell(jobs);
  assert.match(html, />Review Edits \(2\)</);
  assert.match(html, />49 total edits</);
  ui.set(history());
  assert.equal(ui.prodRow({ ...slot, asset_format: 'static' }).unreviewed.length, 0);
});

test('every other state is as before: Make Edits, Queued, Editing…, Retry, Awaiting footage, Not applicable', () => {
  assert.match(cell([]), /<plus>Make Edits<\/button><small class="cpd-sub">Ready to edit<\/small>$/);
  assert.match(cell([{ id: 1, status: 'queued', videos: [] }]), />Queued<\/button><small class="cpd-sub">Awaiting video maker<\/small>$/);
  assert.match(cell([{ id: 1, status: 'working', videos: [] }]), /Editing <span class="cpd-pct">2%<\/span><\/button><small class="cpd-sub">1 edit in progress<\/small>$/);
  assert.match(cell([{ id: 1, status: 'failed', error: 'x', videos: [] }]), />Retry<\/button><small class="cpd-sub fail"[^>]*>Edit failed<\/small>$/);
  ui.set([]);
  aibpState().data.footage.concepts[5] = { status: 'missing', videos: 0, path: '/x', label: 'x' };
  assert.match(ui.prodAdsHtml(ui.prodRow(slot)), /disabled title="Add footage[^"]*">Make Edits<\/button><small class="cpd-sub">Awaiting footage<\/small>$/);
  assert.match(ui.prodAdsHtml(ui.prodRow({ ...slot, asset_format: 'static' })), /Not applicable<\/span><small class="cpd-sub">&mdash;<\/small>$/);
});
function aibpState() { return ui.aibpState; }

test('a new version of a concept in Meta: Review Edits again, and the Meta column stays Uploaded (review and Meta are separate)', () => {
  const jobs = [{ id: 51, status: 'done', videos: [vid(51, { reviewed: false })] }, { id: 50, status: 'done', videos: [vid(50, { picked: true, meta_status: 'done', meta_ad_id: '9' })] }];
  ui.set(jobs);
  const r = ui.prodRow(slot);
  assert.match(ui.prodAdsHtml(r), />Review Edits \(1\)</);
  assert.match(ui.prodMetaHtml(r), /Uploaded \(1\)/);
  assert.ok(r.review && r.uploaded && ui.prodMatches(r, 'review') && ui.prodMatches(r, 'uploaded'));
});

test('while new versions are made, an unreviewed edit already in shows Review Edits beside the Editing… chip', () => {
  const html = cell([{ id: 60, status: 'working', progress: 'Rendering', brief: { cloud: { videos: 2 } }, videos: [vid(61, { reviewed: false })] }, ...history({ reviewed: true })]);
  assert.match(html, />Review Edits \(1\)<\/button><span class="cpd-busy-chip editing"/);
});

test('cards: Ready to Review fourth, concepts with an unreviewed edit and how many edits; it and the filter show only those', () => {
  ui.set(history());
  const rows = [ui.prodRow(slot), ui.prodRow({ ...slot, asset_id: 6 }), ui.prodRow({ ...slot, asset_id: 7, asset_format: 'static' })];
  const cards = JSON.parse(JSON.stringify(ui.cpdCardFigures(rows, true)));
  assert.deepEqual(cards.map((c) => c.label), ['Concepts Planned', 'Footage Ready', 'Edited', 'Ready to Review', 'Uploaded to Meta']);
  assert.deepEqual([cards[3].key, cards[3].tone, cards[3].n, cards[3].sub], ['review', 'amber due', '1 <span class="cpd-card-of">concept</span>', '1 edit awaiting review']);
  const jobs = history();
  jobs[1].videos[0].reviewed = false;
  ui.set(jobs);
  const two = JSON.parse(JSON.stringify(ui.cpdCardFigures([ui.prodRow(slot)], true)))[3];
  assert.deepEqual([two.n, two.sub], ['1 <span class="cpd-card-of">concept</span>', '2 edits awaiting review']);
  ui.set(history({ reviewed: true }));
  const none = JSON.parse(JSON.stringify(ui.cpdCardFigures([ui.prodRow(slot)], true)))[3];
  assert.deepEqual([none.tone, none.n, none.sub], ['amber', '0 <span class="cpd-card-of">concepts</span>', 'Nothing to review'], 'amber only while there are some');
  assert.ok(ui.PROD_FILTERS.some((f) => f[0] === 'review' && f[1] === 'Ready to Review'), 'Ready to Review in the All Concepts dropdown');
});

test('View Edits: Needs Review first (amber while there are some), the unreviewed edits only, newest first, with an amber dot', () => {
  const jobs = history();
  jobs[3].videos[0].reviewed = false; // version 47
  ui.set(jobs);
  const lib = ui.awLibHtml(5, ui.awSelected(5));
  assert.deepEqual([...lib.matchAll(/awFilter\(5, '(\w+)'\)/g)].map((m) => m[1]), ['review', 'latest', 'all', 'picked', 'uploaded']);
  assert.match(lib, /class="aw-filter due" onclick="awFilter\(5, 'review'\)"[^>]*>Needs Review \(2\)<\/button>/);
  assert.deepEqual(JSON.parse(JSON.stringify(ui.awFiltered(5, 'review').map((a) => a.v.id))), [50, 47]);
  ui.awWs(5).filter = 'all';
  const all = ui.awLibHtml(5, ui.awSelected(5));
  assert.equal((all.match(/class="aw-unrev"/g) || []).length, 2, 'a dot on each unreviewed edit, none on the rest');
  assert.match(all, /<span class="aw-unrev" role="img" aria-label="Not reviewed yet" title="Not reviewed yet"><\/span><b>Version 50<\/b>/);
  ui.awWs(5).filter = 'review';
  ui.set(history({ reviewed: true }));
  ui.awWs(5).filter = 'review';
  assert.match(ui.awLibHtml(5, ui.awSelected(5)), /All caught up\. Every edit of this concept has been reviewed\./);
});

test('under the preview: Mark as Reviewed and Pick This Ad, Download stays; Mark as Unreviewed (grey) and Picked once done', () => {
  ui.set(history());
  const a = ui.awSelected(5);
  const acts = ui.awPvActsHtml(5, a);
  assert.match(acts, /class="aw-btn aw-review" aria-pressed="false" onclick="awReview\(5, 50, true\)"[^>]*>[\s\S]*Mark as Reviewed<\/button>/);
  assert.match(acts, /onclick="awPick\(5, 50, true\)" title="Marks it reviewed and picks it to upload to Meta">[\s\S]*Pick This Ad<\/button>/);
  assert.match(acts, /onclick="awDownload\(50, this\)"[^>]*>[\s\S]*Download<\/button>$/);
  assert.match(ui.awPvHeadHtml(5, a), /Version 50<span class="aw-chip review"[^>]*>Needs review<\/span>/);
  a.v.reviewed = true; a.v.reviewed_by = 'Mark'; a.v.reviewed_at = '2026-12-16T03:00:00Z';
  const done = ui.awPvActsHtml(5, a);
  assert.match(done, /class="aw-btn aw-review done" aria-pressed="true" onclick="awReview\(5, 50, false\)" title="Reviewed by Mark, [^"]*\. Puts it back as needing review, for the whole team">[\s\S]*Mark as Unreviewed<\/button>/);
  assert.doesNotMatch(ui.awPvHeadHtml(5, a), /Needs review/);
  assert.match(ui.awDetailsHtml(5, a), /<div class="aw-dt">Review<\/div><div class="aw-dd">Reviewed by Mark, /);
  a.v.picked = true;
  assert.match(ui.awPvActsHtml(5, a), /onclick="awPick\(5, 50, false\)" title="Picked for Meta\. Click to unpick \(it stays reviewed\)\.">[\s\S]*Picked<\/button>/);
});

test('Review Edits opens View Edits on Needs Review with the newest unreviewed edit; pressed again there, it closes', () => {
  const jobs = history();
  jobs[3].videos[0].reviewed = false;
  ui.set(jobs);
  ui.clear();
  ui.awReviewOpen(5);
  assert.ok(ui.aibpState.open.has(5));
  assert.equal(ui.awWs(5).filter, 'review');
  assert.equal(ui.awSelected(5).v.id, 50);
  assert.ok(ui.calls().includes('fill'));
  assert.ok(ui.calls().includes('/ai-builder/videos/50 {"reviewed":true}'), 'v2.8.7: on screen, so opened, so reviewed');
  ui.awWs(5).filter = 'latest';
  ui.awWs(5).selected = 12;
  ui.awReviewOpen(5);
  assert.deepEqual([ui.awWs(5).filter, ui.awWs(5).selected], ['review', 47], 'open on another list: it goes to Needs Review, on the newest one still to review');
  ui.awReviewOpen(5);
  assert.ok(!ui.aibpState.open.has(5), 'open on Needs Review: closes');
});

const tick = () => new Promise((r) => setImmediate(r));

test('v2.8.7: opening an edit reviews it, like opening an email; it stays in Needs Review (no dot) until you leave it', async () => {
  const jobs = history();
  jobs[3].videos[0].reviewed = false; // 47
  jobs[5].videos[0].reviewed = false; // 45
  ui.set(jobs);
  ui.clear();
  ui.awReviewOpen(5);
  await tick();
  assert.equal(jobs[0].videos[0].reviewed, true, 'Review Edits put 50 on screen: reviewed');
  assert.equal(jobs[0].videos[0].reviewed_by, 'Lucy', 'who, for the tip');
  assert.ok(ui.calls().includes('/ai-builder/videos/50 {"reviewed":true}'), 'saved, for the whole team');
  assert.ok(ui.calls().includes('redraw'), 'the Edits column, the cards and the counts follow at once');
  let lib = ui.awLibHtml(5, ui.awSelected(5));
  assert.deepEqual(JSON.parse(JSON.stringify(ui.awFiltered(5, 'review').map((a) => a.v.id))), [50, 47, 45], '50 stays in the list');
  assert.match(lib, />Needs Review \(2\)<\/button>/, 'the count is of the ones still to review');
  assert.equal((lib.match(/class="aw-unrev"/g) || []).length, 2, 'no dot on 50 now');
  assert.match(ui.awHeadHtml(5), /2 to review/);
  ui.clear();
  ui.awSelect(5, 45); // clicked in the list
  await tick();
  assert.equal(jobs[5].videos[0].reviewed, true);
  assert.ok(ui.calls().includes('/ai-builder/videos/45 {"reviewed":true}'));
  assert.deepEqual(JSON.parse(JSON.stringify(ui.awFiltered(5, 'review').map((a) => a.v.id))), [50, 47, 45]);
  ui.clear();
  ui.awStep(5, -1); // the arrows: 47
  await tick();
  assert.equal(ui.awSelected(5).v.id, 47);
  assert.equal(jobs[3].videos[0].reviewed, true);
  assert.equal(ui.awToReview(5).length, 0);
  ui.clear();
  ui.awSelect(5, 50); // already reviewed: nothing to save
  await tick();
  assert.ok(!ui.calls().some((c) => c.startsWith('/ai-builder/videos/')));
  ui.awFilter(5, 'all');
  ui.awFilter(5, 'review');
  assert.match(ui.awLibHtml(5, ui.awSelected(5)), /All caught up\. Every edit of this concept has been reviewed\./, 'left Needs Review: the opened ones go');
});

test('v2.8.7: Mark as Unreviewed puts it back (dot, Review Edits) and it stays on screen; Mark as Reviewed then goes on to the next', async () => {
  const jobs = history();
  jobs[3].videos[0].reviewed = false; // 47
  ui.set(jobs);
  ui.awReviewOpen(5); // 50, now reviewed
  await tick();
  ui.clear();
  await ui.awReview(5, 50, false);
  assert.ok(ui.calls().includes('/ai-builder/videos/50 {"reviewed":false}'));
  assert.equal(jobs[0].videos[0].reviewed, false);
  assert.equal(ui.awSelected(5).v.id, 50, 'stays on screen');
  assert.match(ui.awLibHtml(5, ui.awSelected(5)), /<span class="aw-unrev"[^>]*><\/span><b>Version 50<\/b>/, 'its dot is back');
  assert.match(ui.prodAdsHtml(ui.prodRow(slot)), /Review Edits \(2\)/);
  assert.equal(ui.toasts().length, 0);
  await ui.awReview(5, 50, true);
  assert.equal(ui.awSelected(5).v.id, 47, 'the next one still to review');
  assert.match(ui.toasts().join(' '), /Reviewed\. Next to review: Version 47 \(1 left\)\./);
  await tick();
  assert.equal(jobs[3].videos[0].reviewed, true, 'and it is opened, so reviewed');
});

test('v2.8.7: Pick This Ad in Needs Review goes on to the next one still to review, then says they\'re all done', async () => {
  const jobs = history();
  jobs[3].videos[0].reviewed = false; // 47
  jobs[5].videos[0].reviewed = false; // 45
  ui.set(jobs);
  ui.awReviewOpen(5); // 50
  await tick();
  ui.clear();
  await ui.awPick(5, 50, true);
  assert.equal(ui.awSelected(5).v.id, 47, 'not 50 again, the next one down still to review');
  assert.match(ui.toasts().join(' '), /Picked\. Next to review: Version 47 \(2 left\)\./);
  await tick();
  await ui.awPick(5, 47, true);
  assert.equal(ui.awSelected(5).v.id, 45);
  await tick();
  ui.clear();
  await ui.awPick(5, 45, true);
  assert.match(ui.toasts().join(' '), /Picked\. That's every edit of this concept reviewed\./);
});

test('v2.8.7: if saving fails, it goes back to unreviewed and says so', async () => {
  ui.set(history());
  ui.awWs(5).filter = 'all';
  ui.awWs(5).selected = 49;
  ui.fail(true);
  ui.clear();
  ui.awSelect(5, 50);
  await tick();
  ui.fail(false);
  assert.equal(ui.awSelected(5).v.reviewed, false);
  assert.match(ui.toasts().join(' '), /Couldn't mark it reviewed: No connection/);
});

test('v2.8.7: a new set coming in on its own isn\'t opened; nor is an edit on screen when View Edits opens', () => {
  const aw = read('public', 'adsWorkspace.js');
  const follow = aw.slice(aw.indexOf('function awFollowLatest'), aw.indexOf('// Redraws the parts'));
  assert.doesNotMatch(follow, /awOpened/);
  const calls = aw.match(/awOpened\(/g) || [];
  assert.equal(calls.length, 4, 'awSelect, awFilter, awReviewOpen and the function itself');
});

test('outside Needs Review, reviewing stays on the same edit', async () => {
  ui.set(history());
  ui.awWs(5).filter = 'latest';
  ui.clear();
  await ui.awReview(5, 50, true);
  assert.equal(ui.awSelected(5).v.id, 50);
  assert.equal(ui.toasts().length, 0);
});

test('the browser: a pick and a hide review it there too; amber for review, Editing… purple', () => {
  assert.match(read('public', 'aiBuilder.js'), /if \(v\.id === id\) \{ v\.picked = picked; if \(picked\) v\.reviewed = true; \}/);
  assert.match(read('public', 'adsWorkspace.js'), /v\.hidden_at = new Date\(\)\.toISOString\(\); v\.picked = false; v\.reviewed = true;/);
  const css = read('public', 'production.css');
  assert.match(css, /\.cpd-cards\{display:grid;grid-template-columns:repeat\(5,minmax\(0,1fr\)\);/);
  assert.match(css, /\.cpd-ads-btn\.review\{background:#fff7e6;border-color:#f5cf8a;color:#9a5b00;\}/);
  assert.match(css, /\.cpd-card\.amber\.due\{/);
  assert.match(css, /\.cpd-ads-btn\.editing\{background:var\(--accent-softer\)/);
  const aw = read('public', 'adsWorkspace.css');
  assert.match(aw, /\.aw-unrev\{[^}]*background:#f59e0b;/);
  assert.match(aw, /\.aw-review\.done\{background:var\(--surface2/);
});

test('version 2.8.6 is in the history', () => {
  const h = JSON.parse(read('version-history.json'));
  const entry = h.entries.find((v) => v.version === '2.8.6');
  assert.ok(entry && /review/i.test(entry.title));
});

test('version 2.8.7 is in the history', () => {
  const h = JSON.parse(read('version-history.json'));
  const entry = h.entries.find((v) => v.version === '2.8.7');
  assert.ok(entry && /open/i.test(entry.title));
});
