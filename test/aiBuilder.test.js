// v2.0.4: AI Ads Builder. Helpers (token, matching, brief, range, folder status) and the page / server wiring.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const ab = require('../src/lib/aiBuilder');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('tokens: random, and only a SHA-256 is compared or stored', () => {
  const a = ab.newToken();
  const b = ab.newToken();
  assert.notEqual(a, b);
  assert.ok(a.length >= 30);
  assert.match(ab.hashToken(a), /^[0-9a-f]{64}$/);
  assert.equal(ab.hashToken(a), ab.hashToken(a));
  assert.notEqual(ab.hashToken(a), ab.hashToken(b));
  assert.equal(ab.connectionCode('https://app.example.com/', 'tok'), 'https://app.example.com#tok');
});

test('a Mac is online only if it checked in within two minutes', () => {
  const now = Date.parse('2026-12-02T10:00:00Z');
  assert.equal(ab.isOnline(null, now), false);
  assert.equal(ab.isOnline('2026-12-02T09:59:00Z', now), true);
  assert.equal(ab.isOnline('2026-12-02T09:57:30Z', now), false);
});

test('folder names: one plain folder, never a path', () => {
  assert.equal(ab.validFolderName('RACING CLUB BOX FIT TEES'), true);
  ['', '  ', '../etc', 'a/b', 'a\\b', '.hidden', null, 'x'.repeat(201)].forEach((bad) => assert.equal(ab.validFolderName(bad), false, String(bad)));
});

test('matching a footage folder to a concept product ignores filler words and case', () => {
  assert.equal(ab.matchScore('RACING CLUB BOX FIT TEES', 'Racing Club Box Fit Tee - Black'), 1);
  assert.equal(ab.matchScore('CHOP CHOP TEE', 'Chop Chop Muscle Tee'), 1);
  assert.equal(ab.matchScore('CHOP CHOP TEE', 'Raider Heavy Weight Tee'), 0);
  assert.ok(ab.matchScore('RACING CLUB BOX FIT TEES', 'Box Fit Tee Midnight') > 0);
  assert.ok(ab.matchScore('RACING CLUB BOX FIT TEES', 'Box Fit Tee Midnight') < 1);
  assert.equal(ab.matchScore('', 'anything'), 0);
});

test('the brief keeps the team hooks in order, drops blanks, caps concepts and notes', () => {
  const concept = (id) => ({ id, concept_name: `C${id}`, product_name: 'P', angle: 'a', execution: null, hook_variations: [{ text: ' first ' }, { text: '' }, { text: 'second' }] });
  const brief = ab.buildBrief({ concepts: [1, 2, 3, 4, 5, 6, 7, 8].map(concept), allowNewIdeas: false, notes: 'x'.repeat(5000) });
  assert.equal(brief.team_concepts.length, ab.MAX_TEAM_CONCEPTS);
  assert.deepEqual(brief.team_concepts[0].hooks, ['first', 'second']);
  assert.equal(brief.team_concepts[0].creative_asset_id, 1);
  assert.equal(brief.allow_new_ideas, false);
  assert.equal(brief.notes.length, 2000);
  assert.equal(ab.buildBrief({}).allow_new_ideas, true, 'new ideas are on unless switched off');
});

test('video previews answer Range requests (Safari needs them)', () => {
  assert.equal(ab.parseRange(undefined, 100), null);
  assert.deepEqual(ab.parseRange('bytes=0-1', 100), { start: 0, end: 1 });
  assert.deepEqual(ab.parseRange('bytes=10-', 100), { start: 10, end: 99 });
  assert.deepEqual(ab.parseRange('bytes=-20', 100), { start: 80, end: 99 });
  assert.deepEqual(ab.parseRange('bytes=90-500', 100), { start: 90, end: 99 });
  assert.equal(ab.parseRange('bytes=100-', 100), 'unsatisfiable');
  assert.equal(ab.parseRange('bytes=5-2', 100), 'unsatisfiable');
  assert.equal(ab.parseRange('bytes=0-1,5-6', 100), null, 'multiple ranges fall back to the whole file');
});

test('each footage folder gets one plain status from its latest job', () => {
  const folders = [{ name: 'A', videos: 8 }, { name: 'B', videos: 3, made: true }, { name: 'C', videos: 1 }, { name: '../x', videos: 1 }];
  const jobs = [
    { id: 1, folder_name: 'A', status: 'failed', created_at: '2026-12-01T00:00:00Z' },
    { id: 2, folder_name: 'A', status: 'done', created_at: '2026-12-02T00:00:00Z' },
    { id: 3, folder_name: 'C', status: 'cancelled', created_at: '2026-12-02T00:00:00Z' },
  ];
  const out = ab.folderStatuses(folders, jobs);
  assert.deepEqual(out.map((f) => [f.name, f.status, f.job_id]), [['A', 'done', 2], ['B', 'made_outside_app', null], ['C', 'new', 3]]);
});

test('media from the Mac is size-checked before it is stored', () => {
  const small = Buffer.from('hello').toString('base64');
  assert.equal(ab.decodeMedia(small, 100).toString(), 'hello');
  assert.equal(ab.decodeMedia(Buffer.alloc(200).toString('base64'), 100), null);
  assert.equal(ab.decodeMedia('', 100), null);
  assert.equal(ab.decodeMedia(null, 100), null);
});

test('a failing route answers 500 instead of crashing the app, and odd ids match nothing', async () => {
  const res = { headersSent: false, code: 0, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  const quiet = console.error;
  console.error = () => {};
  try {
    await ab.catchErrors(async () => { throw new Error('db down'); })({ method: 'POST', url: '/x' }, res, () => {});
  } finally {
    console.error = quiet;
  }
  assert.equal(res.code, 500);
  assert.match(res.body.error, /went wrong/);
  ['abc', '-1', '0', '1.5', '', '99999999999'].forEach((bad) => assert.equal(ab.positiveId(bad), 0, bad));
  assert.equal(ab.positiveId('42'), 42);
  // every async route in the file is wrapped
  read('src/routes/aiBuilder.js').split('\n')
    .filter((line) => /^(userRouter|machineRouter)\.\w+\(/.test(line) && /async \(req/.test(line))
    .forEach((line) => assert.match(line, /safe\(async \(req/, line));
  assert.doesNotMatch(read('src/routes/aiBuilder.js'), /Number\(req\.params\.id\)/);
});

test('wiring: Production menu entry, page, script after app.js, styles, Editing gate, Mac routes before the default JSON parser', () => {
  const html = read('public/index.html');
  assert.match(html, /data-tab="ai-builder"[^>]*>.*AI Ads Builder<\/button>/);
  assert.match(html, /<section id="tab-ai-builder" class="tab-panel">/);
  assert.ok(html.indexOf('<script src="aiBuilder.js"></script>') > html.indexOf('<script src="app.js"></script>'));
  assert.match(html, /<link rel="stylesheet" href="aiBuilder.css">/);
  const app = read('public/app.js');
  assert.match(app, /production: \['shooting', 'editing', 'ai-builder', 'meta-upload', 'final-approval'\]/);
  assert.match(app, /if \(name === 'ai-builder' && typeof loadAiBuilderPage === 'function'\) loadAiBuilderPage\(\);/);
  const server = read('src/server.js');
  assert.match(server, /app\.use\('\/api\/ai-builder', requireAuth, requireAnyModuleAccess\(\.\.\.AI_ADS_MODULES\), aiBuilderRoutes\.userRouter\);/); // v2.3.9: AI page or Upcoming Drops
  const machineAt = server.indexOf("app.use('/api/ai-builder/machine'");
  assert.ok(machineAt > 0 && machineAt < server.indexOf('app.use(express.json());'), 'Mac routes get their own larger JSON limit');
  const schema = read('db/schema.sql');
  ['ai_builder_machines', 'ai_builder_jobs', 'ai_builder_videos'].forEach((t) => assert.match(schema, new RegExp(`CREATE TABLE IF NOT EXISTS ${t} \\(`)));
  assert.doesNotMatch(read('src/routes/aiBuilder.js'), /graph\.facebook\.com|metaAds|META_ACCESS_TOKEN/, 'nothing here talks to Meta');
});

// v2.0.5: the AI Ads section on Upcoming Drops product pages.
test('a drop product finds its own footage folder, not a generic one', () => {
  const folders = [{ name: 'BOX FIT TEE', videos: 3 }, { name: 'STREAM PANEL TEE', videos: 9 }, { name: 'CHOP CHOP TEE', videos: 7 }, { name: '../x', videos: 1 }];
  const ranked = ab.foldersForProduct(folders, 'STREAM PANEL BOX FIT TEE');
  assert.deepEqual(ranked.map((f) => [f.name, f.match]), [['STREAM PANEL TEE', true], ['BOX FIT TEE', true], ['CHOP CHOP TEE', false]]);
  assert.equal(ab.suggestedFolder(ranked, []), 'STREAM PANEL TEE');
  assert.equal(ab.foldersForProduct([{ name: 'STREAM PANEL BOX FIT TEE' }, { name: 'STREAM PANEL TEE' }], 'Stream Panel Box Fit Tee')[0].name, 'STREAM PANEL BOX FIT TEE', 'the exact name wins');
  // once a job used a folder, the product keeps it (while the Mac still sees it)
  assert.equal(ab.suggestedFolder(ranked, [{ folder_name: 'CHOP CHOP TEE' }]), 'CHOP CHOP TEE');
  assert.equal(ab.suggestedFolder(ranked, [{ folder_name: 'GONE' }]), 'STREAM PANEL TEE');
  assert.equal(ab.suggestedFolder(ab.foldersForProduct(folders, 'RAIDER HEAVYWEIGHT TEE'), []), null, 'no match, no guess');
});

test('wiring: AI ads in the Creative Production card (v2.1.9: its top strip), player at page level, jobs remember the drop product', () => {
  const html = read('public/index.html');
  const product = html.indexOf('id="planning-product-view"');
  const section = html.indexOf('id="aibp-section"');
  // v2.1.9: the strip at the top of the Creative Production card, above the column names; no AI Ads section under the table
  // v2.2.0: the toolbar is a card of its own, between the notices and the table
  assert.ok(product > 0 && section > html.indexOf('id="aibp-root"') && section < html.indexOf('id="product-plan-table"'));
  assert.ok(html.indexOf('id="aibp-root"') < html.indexOf('id="product-plan-table"'), 'notices (connect Dropbox, video maker offline) above the table');
  // the player sits outside every tab panel, so it opens on Upcoming Drops too
  const player = html.indexOf('id="aib-player"');
  assert.ok(player > html.lastIndexOf('</section>') && player < html.indexOf('<script src="aiBuilder.js"></script>'));
  const app = read('public/app.js');
  assert.match(app, /if \(typeof loadProductAiAds === 'function'\) loadProductAiAds\(dropId, group\);/);
  // v2.6.8: Footage, Ads, Meta and ⋯ on each product row, filled by production.js (prodFillRows, from aibpFillChips)
  for (const col of ['foot', 'ads', 'meta', 'more']) assert.match(app, new RegExp(`<span class="dpv-c-${col}"></span>`));
  assert.match(app, /if \(typeof aibpFillChips === 'function'\) aibpFillChips\(\);/);
  const schema = read('db/schema.sql');
  assert.match(schema, /ALTER TABLE ai_builder_jobs ADD COLUMN IF NOT EXISTS drop_id INTEGER REFERENCES drops\(id\) ON DELETE SET NULL;/);
  assert.match(schema, /ALTER TABLE ai_builder_jobs ADD COLUMN IF NOT EXISTS product_code VARCHAR\(64\);/);
  const routes = read('src/routes/aiBuilder.js');
  assert.match(routes, /userRouter\.get\('\/product', safe\(async/);
  // the page's own refresh never wipes a form someone is typing in (v3.1.0: the page is clipAds.js; its form is drawn once, then left alone)
  assert.match(read('public/clipAds.js'), /if \(!document\.getElementById\('ca-form'\)\)/);
});
