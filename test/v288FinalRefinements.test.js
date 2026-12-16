// v2.8.8 (WNDRR, 16 Dec 2026, "final refinements before going live"): the Edits column says "N total edits" under Review Edits (N) too;
// the Meta column drops "Pick in View Edits" and shows a green Uploaded (X) under Upload to Meta when some ads are in Meta already; the five
// cards share one number style and height; the filter lists All Concepts, Awaiting Footage, Ready to Edit, Queued / Editing, Ready to
// Review, Ready to Upload, Uploaded to Meta with counts; one colour system (green done, amber review, purple action, red missing/failed,
// grey inactive).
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
this.ui = { prodRow, prodMetaHtml, prodAdsHtml, prodMatches, prodRenderBar, prodRenderCards, prodRenderSync, prodState, PROD_FILTERS, cpdCardFigures,
  set: (jobs, footage) => { JOBS = jobs; aibpState.data = { footage: { concepts: footage }, me: { assignee: 'Mark' } }; } };
`, ctx);
const ui = ctx.ui;
const slot = (id, over = {}) => ({ id: 100 + id, asset_id: id, concept_name: `Concept ${id}`, asset_status: 'editing', asset_format: 'video', asset_concept_assignee: 'Mark', ...over });
const found = { status: 'found', videos: 4, path: '/x', label: 'x' };
const job = (id, videos, status = 'done') => ({ id, status, videos });

test('Edits column: Review Edits (N) has the count; under it only "N total edits"', () => {
  ui.set({ 1: [job(1, [{ id: 1, reviewed: false }, ...Array.from({ length: 49 }, (_, i) => ({ id: i + 2, reviewed: true }))])] }, { 1: found });
  const html = ui.prodAdsHtml(ui.prodRow(slot(1)));
  assert.match(html, />Review Edits \(1\)<\/button><button type="button" class="cpd-more-btn"/);
  assert.match(html, />50 total edits<\/small>$/);
  assert.doesNotMatch(html, /unreviewed ·|1 unreviewed/);
});

test('Meta column: the six states; no "Pick in View Edits"; Uploaded (X) counts only ads in Meta', () => {
  const meta = (videos) => { ui.set({ 1: videos ? [job(1, videos)] : [] }, { 1: found }); return ui.prodMetaHtml(ui.prodRow(slot(1))); };
  assert.match(meta(null), /No edits yet<\/span>$/);
  assert.match(meta([{ id: 1 }]), /No ads picked<\/span>$/);
  assert.match(meta([{ id: 1, picked: true }, { id: 2, picked: true }]), /Upload to Meta \(2\)<\/button>/);
  assert.match(meta([{ id: 1, picked: true, meta_status: 'working' }]), /Uploading…/);
  assert.match(meta([{ id: 1, picked: true, meta_status: 'done', meta_ad_id: '1' }, { id: 2, picked: true, meta_status: 'done', meta_ad_id: '2' }]), /Uploaded \(2\)<\/a>$/);
  assert.match(meta([{ id: 1, picked: true, meta_status: 'failed', meta_error: 'Token expired' }]), /Upload failed – Retry<\/button>/);
  assert.doesNotMatch(read('public', 'production.js').replace(/^\s*\/\/.*$/gm, ''), /Pick in View Edits|Partially uploaded/);
});

test('Meta column: ads in Meta and more picked: Upload to Meta counts only the new ones, with a green Uploaded (X) under it', () => {
  ui.set({ 1: [job(1, [
    { id: 1, picked: true, meta_status: 'done', meta_ad_id: '1' }, { id: 2, picked: true, meta_status: 'done', meta_ad_id: '2' },
    { id: 3, picked: true }, { id: 4 }, { id: 5, picked: true, hidden_at: 'x' },
  ])] }, { 1: found });
  const r = ui.prodRow(slot(1));
  const html = ui.prodMetaHtml(r);
  assert.match(html, /onclick="prodUpload\(\[1\]\)"[^>]*>[\s\S]*Upload to Meta \(1\)<\/button><small class="cpd-sub cpd-up"[^>]*>Uploaded \(2\)<\/small>$/, 'never the ones in Meta again, nor a hidden one');
  assert.ok(r.readyUpload && r.uploaded && !r.fullyUploaded, 'Ready to Upload and Uploaded to Meta both, and not the green row yet');
  assert.equal(r.picked.length, 1);
  // all of them in: the green row
  ui.set({ 1: [job(1, [{ id: 1, picked: true, meta_status: 'done' }, { id: 4 }])] }, { 1: found });
  const done = ui.prodRow(slot(1));
  assert.ok(done.fullyUploaded && !done.readyUpload);
  assert.match(read('public', 'production.js'), /row\.classList\.toggle\('dpv-row-complete', r\.fullyUploaded\)/, 'the green row stays');
});

test('cards: five, one number style ("7 concepts" like "5 / 6"), the same height; Uploaded to Meta green; each one filters and pressed again resets', () => {
  ui.set({}, { 1: found, 2: found });
  const rows = [ui.prodRow(slot(1)), ui.prodRow(slot(2)), ui.prodRow(slot(3, { asset_format: 'static' }))];
  const cards = JSON.parse(JSON.stringify(ui.cpdCardFigures(rows, true)));
  assert.deepEqual(cards.map((c) => c.key), ['all', 'footage_ready', 'edited', 'review', 'uploaded']);
  assert.equal(cards[0].n, '3 <span class="cpd-card-of">concepts</span>');
  assert.equal(cards[3].n, '0 <span class="cpd-card-of">concepts</span>');
  assert.deepEqual(cards.map((c) => c.tone || ''), ['', 'green', 'purple', 'amber', 'green']);
  ui.prodRenderCards(rows);
  const html = els['cpd-cards'].innerHTML;
  assert.equal((html.match(/onclick="prodSetFilter\('(\w+)', true\)"/g) || []).length, 5, 'every card filters');
  assert.equal((html.match(/class="cpd-card-bar"/g) || []).length, 3, 'the bars stay where they were');
  ui.prodState.filter = 'review';
  ui.prodRenderCards(rows);
  assert.match(els['cpd-cards'].innerHTML, /class="cpd-card on amber"[^>]*aria-pressed="true" title="Show every concept again"/);
  ui.prodState.filter = 'all';
  const css = read('public', 'production.css');
  assert.match(css, /\.cpd-cards\{display:grid;grid-template-columns:repeat\(5,minmax\(0,1fr\)\);grid-auto-rows:1fr;/);
  assert.doesNotMatch(css, /\.cpd-card\.blue/);
});

test('filter: the seven in order with live counts, then Assigned to Me; a card\'s own filter only while that card is on', () => {
  ui.set({
    1: [],
    2: [job(2, [], 'queued')],
    3: [job(3, [{ id: 31, reviewed: false }])],
    4: [job(4, [{ id: 41, picked: true }])],
    5: [job(5, [{ id: 51, picked: true, meta_status: 'done' }])],
  }, { 1: found, 2: found, 3: found, 4: found, 5: found, 6: { status: 'missing', videos: 0, path: '/m', label: 'm' } });
  const rows = [1, 2, 3, 4, 5, 6].map((i) => ui.prodRow(slot(i)));
  ui.prodState.filter = 'all';
  ui.prodRenderBar(rows);
  const opts = [...els['cpd-filter'].innerHTML.matchAll(/<option value="(\w+)"[^>]*>([^<]+)<\/option>/g)].map((m) => `${m[1]}=${m[2]}`);
  assert.deepEqual(opts, ['all=All Concepts (6)', 'footage_missing=Awaiting Footage (1)', 'ready_edit=Ready to Edit (1)', 'editing=Queued / Editing (1)',
    'review=Ready to Review (1)', 'ready_upload=Ready to Upload (1)', 'uploaded=Uploaded to Meta (1)', 'mine=Assigned to Me (6)']);
  ui.prodState.filter = 'footage_ready';
  els['cpd-filter']._prodHtml = '';
  ui.prodRenderBar(rows);
  assert.match(els['cpd-filter'].innerHTML, /<option value="footage_ready" selected>Footage Ready \(5\)<\/option>/, 'the Footage Ready card on: it shows');
  assert.doesNotMatch(els['cpd-filter'].innerHTML, /value="edited"/);
  ui.prodState.filter = 'all';
});

test('colours: amber only for review in Creative Production; Upload to Meta and Uploading… purple; red for incomplete, failed and Dropbox not reached; grey for offline', () => {
  const css = read('public', 'production.css');
  const amberLines = css.split('\n').filter((l) => /#f59e0b|#b45309|#a15c07|#9a5b00|#874d00|#fff7e6|#fdeccb|#f5cf8a|#f5d48f|#e9a23b|#fffbf0|#fff6e0|#fdefd0|var\(--amber/.test(l));
  assert.ok(amberLines.length > 0);
  for (const l of amberLines) assert.match(l, /review|amber\.due|amber\.on|amber\.due/, `amber outside review: ${l.slice(0, 80)}`);
  assert.match(css, /\.cpd-meta-btn\{[^}]*border:1px solid var\(--accent-border\);[^}]*color:var\(--accent-text\);/);
  assert.match(css, /\.cpd-meta-state\.sending\{color:var\(--accent-text\);\}/);
  assert.match(css, /\.cpd-meta-state\.done\{color:#15803d;\}/);
  assert.match(css, /\.cpd-sub\.cpd-up\{color:#15803d;/);
  assert.match(css, /\.cpd-sync-state\.fail\{color:#b4232a;\}/);
  const page = read('public', 'production.js');
  assert.match(page, /case 'incomplete': return cell\('red', 'Incomplete',/);
  assert.match(page, /incomplete: \['red', 'Incomplete'\]/);
  const ab = read('public', 'aiBuilder.css');
  assert.match(ab, /\.aib-mac\.off::before\{background:#c5c9d6;\}/);
  assert.match(read('public', 'aiBuilder.js'), /<div class="aib-banner quiet">The cloud video maker is offline right now\. Edits you asked for/);
  assert.match(read('public', 'styles.css'), /\.dpv-needed-mark\{[^}]*background:var\(--surface2\);color:var\(--text-secondary\);/);
});

test('one concept\'s Make Edits, + and ⋯ Make new edits open the full Make Edits window for just that concept', () => {
  const src = read('public', 'production.js');
  ui.set({ 5: [] }, { 5: found });
  const fresh = ui.prodAdsHtml(ui.prodRow(slot(5)));
  assert.match(fresh, /class="cpd-ads-btn make" onclick="prodMakeOne\(5\)"[^>]*><plus>Make Edits<\/button>/);
  assert.doesNotMatch(fresh, /aicOpen\(5\)/, 'not the old v2.0.7 window');
  assert.match(src, /function prodMakeOne\(assetId\) \{ return prodMakeEdits\(\[assetId\]\); \}/);
  assert.match(src, /async function prodMakeEdits\(only\) \{\n  const wanted = Array\.isArray\(only\) \? \(r\) => only\.includes\(r\.id\) : \(r\) => prodState\.selected\.has\(r\.id\);/);
  assert.match(src, /class="cpd-more-btn" onclick="prodMakeOne\(\$\{r\.id\}\)"/, '+ for more variations');
  assert.match(src, /onclick="prodMakeOne\(\$\{r\.id\}\)" title="A new set of edits from the footage\. The edits made already stay\.">Make new edits</, '⋯ menu');
  assert.match(src, /bulk\.hidden = !ready \|\| go\.length < 2;/, 'Bulk settings only with two or more concepts');
  assert.match(src, /onclick="aicOpen\(\$\{r\.id\}\)"/, 'Queued / Editing still opens the progress of that set');
});

test('version 2.8.8 is in the history', () => {
  const h = JSON.parse(read('version-history.json'));
  const entry = h.entries.find((v) => v.version === '2.8.8');
  assert.ok(entry && /Creative Production/i.test(entry.title));
});
