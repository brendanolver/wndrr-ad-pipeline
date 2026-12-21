// v2.6.8 (WNDRR, 15 Dec 2026: "Upcoming Drops – Product-Level Creative Production Improvements"). A product's Creative Production table
// as a production dashboard: footage found in each concept's Dropbox folder (kept per drop, not searched each time), summary cards and
// filters, tick boxes with Make Edits and Upload to Meta, one Ads column and one Meta column, a queue with Retry and no duplicate sets, and
// Filmed / Edited / Uploaded to Meta moved on from what really happened.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const footageIndex = require('../src/lib/footageIndex');
const productionStatus = require('../src/lib/productionStatus');

const ROOT = '/WNDRR/AI ADS BUILDER/1. FOOTAGE IN/JANUARY DROP 1';
const FOLDER = `${ROOT}/MEMBERS BOX FIT TEE/POV IPHONE`;
const file = (name, size = 5e6, folder = FOLDER) => ({ path: `${folder}/${name}`, size, modified: '2026-12-14T01:00:00Z' });

// ---------- Footage, from the drop's kept listing ----------
test('a concept\'s footage: found, incomplete (still uploading or a format the video maker can\'t read), missing; only its own folder', () => {
  const { conceptFootage } = footageIndex;
  const found = conceptFootage([file('A.MOV'), file('b.mp4'), file('song.mp3'), file('other.mov', 5e6, `${ROOT}/MEMBERS BOX FIT TEE/STYLING`)], FOLDER);
  assert.equal(found.status, 'found');
  assert.equal(found.videos, 2, 'the Styling clip is another concept\'s');
  assert.deepEqual(found.songs, [`${FOLDER}/song.mp3`]);
  const part = conceptFootage([file('A.MOV'), file('IMG_9001.MOV', 4096), file('CLIP0001.MTS')], FOLDER.toLowerCase());
  assert.equal(part.status, 'incomplete', 'a tiny video is still uploading; an .MTS needs converting');
  assert.equal(part.videos, 1);
  assert.equal(part.unusable, 2);
  assert.deepEqual(part.unusable_names, ['IMG_9001.MOV', 'CLIP0001.MTS']);
  assert.equal(conceptFootage([file('IMG_9001.MOV', 4096)], FOLDER).status, 'missing', 'nothing usable yet');
  assert.equal(conceptFootage([], FOLDER).status, 'missing');
  assert.equal(conceptFootage([file('A.MOV', 5e6, `${FOLDER} 2`)], FOLDER).status, 'missing', 'a folder that only starts with the same name');
});

test('the kept listing: files only (no folders or hidden files), with size and date; fresh for five minutes', () => {
  const kept = footageIndex.keepFiles([
    { '.tag': 'folder', name: 'POV IPHONE', path_display: FOLDER },
    { '.tag': 'file', name: '.DS_Store', path_display: `${FOLDER}/.DS_Store`, size: 10 },
    { '.tag': 'file', name: 'A.MOV', path_display: `${FOLDER}/A.MOV`, size: 123, server_modified: '2026-12-14T01:00:00Z' },
  ]);
  assert.deepEqual(kept, [{ path: `${FOLDER}/A.MOV`, size: 123, modified: '2026-12-14T01:00:00Z' }]);
  const now = Date.parse('2026-12-15T00:10:00Z');
  assert.ok(footageIndex.isFresh({ checked_at: '2026-12-15T00:06:00Z' }, now));
  assert.ok(!footageIndex.isFresh({ checked_at: '2026-12-15T00:04:00Z' }, now));
  assert.ok(!footageIndex.isFresh({ checked_at: null }, now) && !footageIndex.isFresh(null, now));
});

function fakeDb() {
  const calls = [];
  return {
    calls,
    query: async (sql, params) => {
      calls.push({ sql, params });
      if (/^SELECT/.test(sql)) return { rows: [{ drop_id: params[0], files: [], checked_at: new Date().toISOString(), error: null }] };
      return { rows: [] };
    },
  };
}

test('looking in Dropbox: a drop with no folder yet has no footage; a Dropbox problem is kept with the last good listing and passed on', async () => {
  const db = fakeDb();
  await footageIndex.sync(db, 1, { root: ROOT, client: { listFolder: async () => { throw Object.assign(new Error('not found'), { status: 409 }); } } });
  const saved = db.calls.find((c) => /INSERT INTO drop_footage_index/.test(c.sql));
  assert.deepEqual(saved.params, [1, ROOT, '[]', 0]);
  const db2 = fakeDb();
  await assert.rejects(footageIndex.sync(db2, 1, { root: ROOT, client: { listFolder: async () => { throw Object.assign(new Error('Dropbox is down'), { status: 500 }); } } }), /Dropbox is down/);
  const kept = db2.calls.find((c) => /INSERT INTO drop_footage_index/.test(c.sql));
  assert.match(kept.sql, /ON CONFLICT \(drop_id\) DO UPDATE SET error = EXCLUDED\.error$/, 'only the error changes: what was found before stays');
  assert.equal(kept.params[2], 'Dropbox is down');
});

test('one look per drop at a time: a second ask waits for the first', async () => {
  let lists = 0;
  let finish;
  const client = { listFolder: () => { lists += 1; return new Promise((r) => { finish = () => r([]); }); } };
  const db = fakeDb();
  const a = footageIndex.syncOnce(db, 7, { client, root: ROOT });
  const b = footageIndex.syncOnce(db, 7, { client, root: ROOT });
  assert.equal(a, b);
  assert.ok(footageIndex.isSyncing(7));
  finish();
  await a;
  assert.equal(lists, 1);
  assert.ok(!footageIndex.isSyncing(7));
});

// ---------- Filmed, Edited and Uploaded to Meta, from what happened ----------
test('statuses only move forward, to the furthest milestone reached; still images are left to their manual tick', () => {
  const { nextStatus, targets, FILMED, EDITED, UPLOADED } = productionStatus;
  assert.deepEqual([FILMED, EDITED, UPLOADED], ['filming', 'qc', 'uploaded_live'], 'the same statuses the product page\'s boxes set');
  assert.equal(nextStatus('not_started', FILMED), FILMED);
  assert.equal(nextStatus('editing', FILMED), null, 'never moved back');
  assert.equal(nextStatus('qc', EDITED), null);
  const concepts = [
    { id: 1, status: 'not_started', format: 'video' },
    { id: 2, status: 'not_started', format: 'static' },
    { id: 3, status: 'filming', format: 'video' },
    { id: 4, status: 'qc', format: 'video' },
    { id: 5, status: 'uploaded_live', format: 'video' },
    { id: 6, status: 'not_started', format: 'video' },
  ];
  const got = targets({ concepts, footage: new Map([[1, 3], [2, 4], [6, 0]]), madeIds: new Set([3]), uploadedIds: new Set([4, 5]) });
  assert.deepEqual(got, [{ asset_id: 1, atLeast: FILMED }, { asset_id: 3, atLeast: EDITED }, { asset_id: 4, atLeast: UPLOADED }]);
});

function fakePool(asset) {
  const calls = [];
  const client = {
    query: async (sql, params) => {
      calls.push(sql.trim().split(/\s+/)[0] + (params ? ` ${JSON.stringify(params)}` : ''));
      return /^\s*SELECT ca\.id/.test(sql) ? { rows: asset ? [asset] : [] } : { rows: [] };
    },
    release() {},
  };
  return { calls, connect: async () => client };
}

test('moving a concept on: one locked change with a status history line saying why; archived, killed, still and New Drop untested concepts stay', async () => {
  const { advance, WHY } = productionStatus;
  const base = { id: 9, status: 'not_started', format: 'video', archived_at: null, concept_dev_status: 'approved', concept_classification: 'tested_proven', is_deliberate_trial: false, style_tier: 'new_drop' };
  const p = fakePool(base);
  assert.equal(await advance(p, 9, 'filming'), 'filming');
  assert.deepEqual(p.calls.map((c) => c.split(' ')[0]), ['BEGIN', 'SELECT', 'UPDATE', 'INSERT', 'COMMIT']);
  assert.ok(p.calls[3].includes(JSON.stringify(WHY.filming)), 'the history says it was automatic, and why');
  for (const stays of [{ format: 'static' }, { archived_at: '2026-12-01' }, { concept_dev_status: 'killed' }, { status: 'editing' }, { concept_classification: 'untested' }]) {
    const q = fakePool({ ...base, ...stays });
    assert.equal(await advance(q, 9, 'filming'), null, JSON.stringify(stays));
    assert.ok(!q.calls.some((c) => c.startsWith('UPDATE')), JSON.stringify(stays));
  }
  assert.equal(await advance(fakePool({ ...base, concept_classification: 'untested', is_deliberate_trial: true }), 9, 'filming'), 'filming', 'a deliberate trial may');
});

test('wiring: a finished set → Edited, an ad in Meta → Uploaded to Meta, footage looked at → Filmed; never in the way of what called it', () => {
  const builder = read('src', 'routes', 'aiBuilder.js');
  assert.match(builder, /if \(status === 'done' && job\.runner === 'cloud'\) require\('\.\.\/lib\/productionStatus'\)\.jobDoneLater\(pool, job\.id\);/);
  const meta = read('src', 'routes', 'aiMeta.js');
  assert.match(meta, /if \(table === 'ai_builder_videos'\) require\('\.\.\/lib\/productionStatus'\)\.metaDoneLater\(pool, v\.id\);/);
  const lib = read('src', 'lib', 'productionStatus.js');
  assert.match(lib, /const quietly = \(what, fn\) => fn\(\)\.catch\(/);
  assert.match(lib, /if \(!r \|\| r\.drop_creative_id \|\|/, 'whole-drop ads have no product concept to move');
  assert.match(lib, /v\.meta_status = 'done'/, 'Uploaded to Meta is an ad Meta made; Live on Meta still comes from Meta\'s numbers');
  const routes = read('src', 'routes', 'aiCloud.js');
  assert.match(routes, /productionStatus\.reconcileDrop\(pool, dropId/);
});

// ---------- Routes ----------
test('footage is kept per drop: the product page reads it, Sync now and a 10-minute check refresh it', () => {
  const routes = read('src', 'routes', 'aiCloud.js');
  assert.match(routes, /router\.post\('\/footage-sync'/);
  assert.match(routes, /const FOOTAGE_EVERY_MS = 10 \* 60 \* 1000;/);
  assert.match(routes, /if \(process\.env\.FOOTAGE_SYNC === 'off'\) return;/);
  assert.match(routes, /if \(dropFootage\.isFresh\(await dropFootage\.load\(pool, dropId\)\)\) continue;/, 'only drops whose listing is old');
  assert.match(read('src', 'server.js'), /require\('\.\/routes\/aiCloud'\)\.startFootageScheduler\(\);/);
  assert.match(routes, /quick: true/, 'Make ads opens on the concept\'s own folder straight away when it has footage');
});

test('no duplicate sets: a concept\'s set is checked and added under one lock; Make edits skips one with no footage or being made; Retry only a failed one', () => {
  const routes = read('src', 'routes', 'aiCloud.js');
  const lock = routes.slice(routes.indexOf('async function insertUnlessBusy('), routes.indexOf('async function insertUnlessBusy(') + 1200);
  assert.match(lock, /SELECT pg_advisory_xact_lock\(\$1, \$2\)', \[JOB_LOCK, Number\(assetId\)\]/);
  assert.ok(lock.indexOf('pg_advisory_xact_lock') < lock.indexOf("status IN ('queued', 'working')") && lock.indexOf("status IN ('queued', 'working')") < lock.indexOf('await insert(client)'));
  assert.equal((routes.match(/(return|await) insertUnlessBusy\(\{ dropId/g) || []).length, 3, 'Make ads / Make edits / Make my ads, Retry, and (v2.8.1) Generate New Version');
  const make = routes.slice(routes.indexOf("router.post('/product-make'"), routes.indexOf("router.post('/retry'"));
  assert.match(make, /if \(status === 'busy' \|\| !it\.footage_videos\) \{ skipped\.push/, 'being made or no footage: skipped and says why');
  assert.match(make, /if \(status === 'has_ads'\) row\.more = true;/, 'v2.7.2: a concept with ads already gets new versions beside them');
  assert.match(make, /if \(ids\.size > 50\)/);
  assert.match(make, /createProductJob\(\{/, 'the same set Make my ads queues');
  const retry = routes.slice(routes.indexOf("router.post('/retry'"), routes.indexOf('// ---------- Connecting Dropbox'));
  assert.match(retry, /if \(prev\.status !== 'failed'\)/);
  assert.match(retry, /retry_of: prev\.id/);
  assert.ok(!/DELETE|UPDATE ai_builder_videos|hidden_at/.test(make + retry), 'ads already made are never removed or replaced');
});

test('schema: one additive table for the kept listings', () => {
  const schema = read('db', 'schema.sql');
  const block = schema.slice(schema.indexOf('-- v2.6.8 (WNDRR, 15 Dec 2026'));
  assert.ok(block.length > 100);
  assert.match(block, /CREATE TABLE IF NOT EXISTS drop_footage_index \(\s*drop_id INTEGER PRIMARY KEY REFERENCES drops\(id\) ON DELETE CASCADE,/);
  assert.doesNotMatch(block, /DELETE FROM|DROP (TABLE|COLUMN)|TRUNCATE|UPDATE creative_assets/);
});

// ---------- The table ----------
const ctx = vm.createContext({ document: { addEventListener() {}, getElementById: () => null, querySelectorAll: () => [] }, console });
vm.runInContext(`
const STATUSES = ['not_started', 'awaiting_proven_concept', 'awaiting_concept_development', 'concept_script', 'filming', 'editing', 'qc', 'uploaded_live'];
const AIB_PLUS_SVG = '<plus>';
const AIB_CHECK_SVG = '<check>';
const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const aibAgo = () => '2 min ago';
const aibpState = { key: '1|W27TE002', data: null, open: new Set() };
const state = { currentDropId: 1, currentProduct: { product_code: 'W27TE002' } };
let JOBS = {};
function aicJobsFor(id) { return JOBS[id] || []; }
${read('public', 'production.js')}
this.api = { prodRow, prodMatches, prodFootageHtml, prodAdsHtml, prodMetaHtml, prodMenuHtml, cpdBusyText, PROD_FILTERS, cpdCardFigures, prodFootagePopHtml, prodDropboxUrl,
  setData: (d) => { aibpState.data = d; }, setJobs: (j) => { JOBS = j; } };
`, ctx);
const ui = ctx.api;
const slot = (over = {}) => ({ asset_id: 5, concept_name: 'POV iPhone', asset_status: 'filming', asset_format: 'video', asset_concept_assignee: 'Mark', ...over });
const footage = (f) => ({ footage: { concepts: { 5: { label: 'x', path: FOLDER, ...f } } }, me: { assignee: 'mark' } });
const row = (jobs = [], f = { status: 'found', videos: 6 }, s = {}) => { ui.setData(footage(f)); ui.setJobs({ 5: jobs }); return ui.prodRow(slot(s)); };

test('Footage column: green found with clips, red incomplete (v2.8.8, was amber), red missing, grey not required for a still, checking while it looks', () => {
  assert.match(ui.prodFootageHtml(row()), /cpd-foot cpd-foot-btn green" onclick="prodFootagePop\(5, this\)"[\s\S]*Footage found[\s\S]*6 clips/);
  assert.match(ui.prodFootageHtml(row([], { status: 'incomplete', videos: 2, unusable: 2, unusable_names: ['IMG_9001.MOV'] })), /cpd-foot cpd-foot-btn red[\s\S]*Incomplete[\s\S]*2 clips · 2 not ready/);
  assert.match(ui.prodFootageHtml(row([], { status: 'missing', videos: 0 })), /cpd-foot cpd-foot-btn red[\s\S]*Footage missing[\s\S]*0 clips/);
  assert.match(ui.prodFootageHtml(row([], {}, { asset_format: 'static' })), /cpd-foot grey[\s\S]*Not required[\s\S]*Static/);
  ui.setData({ footage: { concepts: {} } });
  assert.match(ui.prodFootageHtml(ui.prodRow(slot())), /Checking…/);
});

test('Edits column (v2.8.4, was Ads): + Make Edits (off without footage), Queued, Editing with how many, View Edits with +, Retry; Not applicable for a still', () => {
  assert.match(ui.prodAdsHtml(row()), /onclick="prodMakeOne\(5\)"[^>]*><plus>Make Edits<\/button><small class="cpd-sub">Ready to edit<\/small>$/);
  assert.match(ui.prodAdsHtml(row([], { status: 'missing', videos: 0 })), /disabled title="Add footage to the concept's Dropbox folder first">Make Edits<\/button><small class="cpd-sub">Awaiting footage<\/small>$/);
  assert.match(ui.prodAdsHtml(row([{ id: 1, status: 'queued', videos: [] }])), />Queued<\/button><small class="cpd-sub">Awaiting video maker<\/small>$/);
  assert.match(ui.prodAdsHtml(row([{ id: 1, status: 'working', progress: 'Cutting the clips (2 of 4)', videos: [] }])), /Editing…<\/button><small class="cpd-sub" title="Cutting the clips \(2 of 4\)">1 edit in progress<\/small>$/);
  assert.match(ui.prodAdsHtml(row([{ id: 1, status: 'working', brief: { cloud: { videos: 3 } }, videos: [] }])), />3 edits in progress</, 'the Variations asked for');
  const made = ui.prodAdsHtml(row([{ id: 2, status: 'done', videos: [{ id: 11 }, { id: 12 }, { id: 13, hidden_at: 'x' }] }]));
  assert.match(made, />View Edits<\/button>/, 'no count on the button');
  assert.match(made, />2 total edits</, 'hidden edits aren\'t counted (v2.8.6 words)');
  assert.match(made, /class="cpd-more-btn" onclick="prodMakeOne\(5\)"/, '+ for more variations');
  assert.match(ui.prodAdsHtml(row([{ id: 3, status: 'failed', error: 'No usable clips', videos: [] }])), /onclick="prodRetry\(3, this\)"[^>]*>Retry<\/button><small class="cpd-sub fail" title="Didn't work: No usable clips">Edit failed<\/small>$/);
  assert.match(ui.prodAdsHtml(row([{ id: 4, status: 'failed', videos: [] }, { id: 2, status: 'done', videos: [{ id: 11 }] }])), /View Edits<\/button>[\s\S]*1 total edit<[\s\S]*Edit failed · Retry/, 'a failed newer set doesn\'t hide the edits made before');
  assert.match(ui.prodAdsHtml(row([], {}, { asset_format: 'static' })), /Not applicable<\/span><small class="cpd-sub">&mdash;<\/small>$/);
  assert.doesNotMatch(read('public', 'production.js').replace(/^\s*\/\/.*$/gm, ''), /View Ads|Make Ads|Pick in View Ads/, 'only the notes still say it');
});

test('Meta column (v2.7.3, v2.8.8 words): No edits yet, No ads picked, Upload to Meta (X) Ready to upload, Uploading…, Uploaded (X) under them when some are in Meta, Uploaded (X), Upload failed – Retry; a still keeps its tick', () => {
  assert.match(ui.prodMetaHtml(row()), /cpd-meta-none[^>]*>[\s\S]*No edits yet</);
  assert.match(ui.prodMetaHtml(row([{ id: 2, status: 'done', videos: [{ id: 11 }] }])), /cpd-meta-none" title="Open View Edits and pick the edits to use as ads">[\s\S]*No ads picked<\/span>$/, 'an edit isn\'t an ad for Meta until it\'s picked');
  const up = ui.prodMetaHtml(row([{ id: 2, status: 'done', videos: [{ id: 11, picked: true }, { id: 12 }] }]));
  assert.match(up, /onclick="prodUpload\(\[5\]\)"[^>]*><svg class="cpd-meta-ic"[\s\S]*Upload to Meta \(1\)<\/button><small class="cpd-sub">Ready to upload<\/small>$/, 'the Meta logo, and Ready to upload when none are in Meta');
  assert.match(ui.prodMetaHtml(row([{ id: 2, status: 'done', videos: [{ id: 11, picked: true, meta_status: 'working' }] }])), /Uploading…/);
  assert.match(ui.prodMetaHtml(row([{ id: 2, status: 'done', videos: [{ id: 11, picked: true, meta_status: 'done', meta_ad_id: '777' }] }])), /cpd-meta-state done" href="https:\/\/adsmanager\.facebook\.com\/[^"]*777"[\s\S]*Uploaded \(1\)/);
  assert.match(ui.prodMetaHtml(row([{ id: 2, status: 'done', videos: [{ id: 11, picked: true, meta_status: 'failed', meta_error: 'Token' }] }])), /cpd-meta-btn retry[\s\S]*Upload failed – Retry/);
  // picked after the first upload: only the new ones count, the ones in Meta are never sent again
  const more = row([{ id: 2, status: 'done', videos: [{ id: 11, picked: true, meta_status: 'done', meta_ad_id: '7' }, { id: 12, picked: true }, { id: 13, picked: true }, { id: 14 }] }]);
  assert.match(ui.prodMetaHtml(more), /Upload to Meta \(2\)<\/button><small class="cpd-sub cpd-up" title="1 ad of this concept in Meta already\. They're never sent again\.">Uploaded \(1\)<\/small>$/);
  assert.ok(!more.fullyUploaded && more.uploaded, 'not green until every picked ad is in Meta');
  assert.ok(row([{ id: 2, status: 'done', videos: [{ id: 11, picked: true, meta_status: 'done' }, { id: 12 }] }]).fullyUploaded, 'unpicked ads don\'t stop it being done');
  assert.match(ui.prodMetaHtml(row([{ id: 2, status: 'done', videos: [{ id: 11, picked: true, meta_status: 'done' }, { id: 12, picked: true, meta_status: 'queued' }] }])), /Uploading…<\/span><small class="cpd-sub cpd-up"[^>]*>Uploaded \(1\)<\/small>$/);
  assert.match(ui.prodMetaHtml(row([], {}, { asset_format: 'static', asset_status: 'uploaded_live' })), / checked onchange="(toggleDropMilestone|prodStaticUploaded)\(this\)"[\s\S]*>Uploaded</); // v3.0.5: asks before unticking
});

test('filters and Select All Ready: never a concept with ads already or one being made; Make Edits can make new versions (v2.7.2)', () => {
  const ready = row();
  assert.ok(ready.readyToEdit && ready.canMake && ui.prodMatches(ready, 'ready_edit') && ui.prodMatches(ready, 'footage_ready') && ui.prodMatches(ready, 'mine'));
  const busy = row([{ id: 1, status: 'queued', videos: [] }]);
  assert.ok(!busy.readyToEdit && !busy.canMake, 'being made');
  const made = row([{ id: 2, status: 'done', videos: [{ id: 11, reviewed: false }] }]);
  assert.ok(!made.readyToEdit && made.review && made.edited && ui.prodMatches(made, 'review'), 'v2.8.6: Ready to Review = an edit nobody has reviewed');
  assert.ok(made.canMake, 'ticked, a concept with ads already gets new versions');
  assert.ok(!row([{ id: 2, status: 'done', videos: [{ id: 11 }] }], { status: 'missing', videos: 0 }).canMake, 'no footage: nothing to make');
  assert.ok(!row([], {}, { asset_format: 'static' }).canMake, 'a still image');
  const page = read('public', 'production.js');
  assert.match(page, /const toMake = selected\.filter\(\(r\) => r\.canMake\)/);
  assert.match(page, /const wanted = Array\.isArray\(only\) \? \(r\) => only\.includes\(r\.id\) : \(r\) => prodState\.selected\.has\(r\.id\);\n  const rows = prodRows\(\)\.filter\(\(r\) => r\.id && wanted\(r\) && r\.canMake\);/);
  assert.match(page, /\$\{c\.ads \? prodPlural\(c\.ads, 'existing edit'\) : 'No edits yet'\}/, 'v2.7.5: the Make Edits window shows the edits made already');
  assert.match(page, /Existing edits will be kept\. New edits run in the background and you can leave this page\./, 'v2.7.5: and says they stay');
  const more = row([{ id: 7, status: 'queued', videos: [] }, { id: 2, status: 'done', videos: [{ id: 11 }, { id: 12 }] }]);
  assert.match(ui.prodAdsHtml(more), /View Edits<\/button><span class="cpd-busy-chip queued" title="New versions queued[^"]*">Queued<\/span><\/span><small class="cpd-sub cpd-counts"[^>]*>2 total edits<\/small>/, 'the edits made stay in view while new versions are made');
  const making = row([{ id: 7, status: 'working', progress: 'Cutting video 1 of 3', videos: [] }, { id: 2, status: 'done', videos: [{ id: 11 }] }]);
  assert.match(ui.prodAdsHtml(making), /View Edits<\/button><span class="cpd-busy-chip editing" title="New versions being made: Cutting video 1 of 3\.[^"]*">[\s\S]*Editing…/);
  assert.doesNotMatch(ui.prodAdsHtml(making), /cpd-more-btn/, 'no + while a set is being made (it would be refused)');
  const picked = row([{ id: 2, status: 'done', videos: [{ id: 11, picked: true }] }]);
  assert.ok(picked.readyUpload && !picked.review);
  assert.ok(row([{ id: 2, status: 'done', videos: [{ id: 11, picked: true, meta_status: 'done' }] }]).uploaded);
  assert.ok(ui.prodMatches(row([], { status: 'missing', videos: 0 }), 'footage_missing'));
  assert.ok(!ui.prodMatches(row([], {}, { asset_concept_assignee: 'Shez' }), 'mine'));
  assert.deepEqual(JSON.parse(JSON.stringify(ui.PROD_FILTERS.slice(0, 8).map((f) => f[1]))), ['All Concepts', 'Awaiting Footage', 'Ready to Edit', 'Queued / Editing', 'Ready to Review', 'Ready to Upload', 'Uploaded to Meta', 'Assigned to Me']);
  assert.equal(ui.cpdBusyText([{ busy: { status: 'working' } }, { busy: { status: 'queued' } }, { busy: { status: 'queued' } }, { busy: null }]), '1 editing · 2 queued');
});

test('⋯ menu: Make new edits beside the edits made (nothing is ever deleted or replaced)', () => {
  const menu = ui.prodMenuHtml(row([{ id: 2, status: 'done', videos: [{ id: 11 }] }]));
  assert.match(menu, /onclick="prodMakeOne\(5\)" title="A new set of edits from the footage\. The edits made already stay\.">Make new edits</);
  assert.match(menu, /Copy footage folder path/);
  assert.doesNotMatch(menu + read('public', 'production.js'), /aibHide|\/hide|method: 'DELETE'/);
});

test('page: four cards and the bulk bar above the table; columns Select | Concept | Example | Footage | Ads | Meta | Assigned To | ⋯', () => {
  const html = read('public', 'index.html');
  assert.ok(html.indexOf('id="cpd-cards"') < html.indexOf('id="aibp-section"') && html.indexOf('id="aibp-section"') < html.indexOf('id="product-plan-table"'));
  for (const id of ['cpd-filter', 'cpd-select-ready', 'cpd-select-upload', 'cpd-make', 'cpd-upload', 'cpd-sync']) assert.ok(html.includes(`id="${id}"`), id);
  assert.match(html, />Select Ready to Edit<\/button>/);
  assert.match(html, /onclick="prodSelectUpload\(\)" disabled>Select Ready to Upload<\/button>/);
  assert.ok(html.indexOf('<script src="aiBuilder.js"></script>') < html.indexOf('<script src="production.js"></script>'));
  assert.ok(html.includes('id="product-view-plan-btn"') && html.includes('id="product-plan-add-new-btn"'), 'Plan Creative and Add New Concept stay');
  const css = read('public', 'production.css');
  assert.match(css, /#product-plan-table \.dpv-row\{grid-template-columns:30px minmax\(240px,1fr\) 56px minmax\(140px,\.75fr\) minmax\(200px,1\.2fr\) minmax\(170px,1fr\) /, 'v2.7.3: a narrower Concept, more for Ads and Meta');
  assert.ok(!/\.prod-/.test(css), 'its own cpd- names, clear of the old progress bar\'s .prod-bar');
});

// ---------- v2.7.3 refinements ----------
test('Edits column (v2.8.6, was "N latest · N total · N picked" in v2.8.4): N total edits under View Edits; hidden edits not counted; the + stays', () => {
  const none = ui.prodAdsHtml(row([{ id: 2, status: 'done', videos: [{ id: 11 }, { id: 12 }, { id: 13, hidden_at: 'x', picked: true }] }]));
  assert.match(none, /View Edits<\/button><button type="button" class="cpd-more-btn"[\s\S]*<small class="cpd-sub cpd-counts"[^>]*>2 total edits<\/small>$/);
  const some = ui.prodAdsHtml(row([{ id: 2, status: 'done', videos: [{ id: 11, picked: true }, { id: 12, picked: true, meta_status: 'done' }, { id: 13 }] }]));
  assert.match(some, / title="3 edits in all, every one reviewed\. 2 edits picked as ads \(hidden ones not counted\)">3 total edits<\/small>/, 'the picked ones are in the tip; the Meta column counts them');
  assert.doesNotMatch(some, /aibp-n-picked/, 'the count moved under the button');
  const css = read('public', 'production.css');
  assert.match(css, /\.cpd-counts b\.yes\{color:#15803d;\}/);
  assert.match(css, /\.cpd-counts b\.none\{color:var\(--text-muted\)/);
});

test('cards: X / Y of the video concepts (Footage Ready, Edited) and of every concept (Uploaded to Meta), with the outstanding count', () => {
  ui.setData({ footage: { concepts: { 1: { status: 'found', videos: 3, path: '/a' }, 2: { status: 'missing', videos: 0, path: '/b' } } } });
  ui.setJobs({ 1: [{ id: 9, status: 'done', videos: [{ id: 1, picked: true, meta_status: 'done' }] }], 2: [{ id: 8, status: 'queued', videos: [] }] });
  const rows = [
    ui.prodRow(slot({ asset_id: 1 })),
    ui.prodRow(slot({ asset_id: 2 })),
    ui.prodRow(slot({ asset_id: 3, asset_format: 'static', asset_status: 'uploaded_live' })),
    ui.prodRow(slot({ asset_id: null })),
  ];
  const cards = JSON.parse(JSON.stringify(ui.cpdCardFigures(rows, true)));
  assert.deepEqual(cards.map((c) => c.label), ['Concepts Planned', 'Footage Ready', 'Edited', 'Ready to Review', 'Uploaded to Meta'], 'v2.8.6: Ready to Review fourth');
  assert.equal(cards[0].n, '3 <span class="cpd-card-of">concepts</span>', 'v2.8.8: the number big, the word small, like / 2');
  assert.equal(cards[0].sub, '2 video · 1 static');
  assert.deepEqual([cards[1].done, cards[1].of, cards[1].left], [1, 2, 1]);
  assert.deepEqual([cards[2].done, cards[2].of, cards[2].left, cards[2].busy], [1, 2, 1, '1 queued']);
  assert.deepEqual([cards[4].done, cards[4].of, cards[4].left], [2, 3, 1], 'a still ticked by hand counts as uploaded');
  const page = read('public', 'production.js');
  assert.match(page, /c\.of && !c\.left \? 'All done' : `\$\{c\.left\} outstanding`/);
  assert.match(page, /<span class="cpd-card-bar" role="progressbar"/);
  assert.match(page, /prodSetFilter\('\$\{c\.key\}', true\)/, 'a card filters the table; pressed again shows everything');
});

test('bulk: Select Ready to Edit (footage, no edits) and Select Ready to Upload (picked, not in Meta); Upload to Meta counts only the ticked concepts', () => {
  const page = read('public', 'production.js');
  assert.match(page, /function prodSelectUpload\(\) \{\n  prodState\.selected = new Set\(prodRows\(\)\.filter\(\(r\) => r\.id && r\.readyUpload\)/);
  assert.match(page, /const toUpload = selected\.reduce\(\(n, r\) => n \+ r\.picked\.length \+ r\.metaFailed\.length, 0\);/);
  assert.match(page, /function prodUploadSelected\(\) \{\n  if \(prodState\.selected\.size\) prodUpload\(\[\.\.\.prodState\.selected\]\);/);
  assert.match(page, /`Select Ready to Edit\$\{/);
  assert.match(page, /`Select Ready to Upload\$\{/);
  const sent = row([{ id: 2, status: 'done', videos: [{ id: 11, picked: true, meta_status: 'done' }] }]);
  assert.ok(!sent.readyUpload, 'nothing left to upload');
  const failed = row([{ id: 2, status: 'done', videos: [{ id: 11, picked: true, meta_status: 'failed' }] }]);
  assert.ok(failed.readyUpload, 'a failed upload can be tried again');
  // Meta itself refuses an ad that's in Meta or on its way (src/routes/aiMeta.js)
  assert.match(read('src', 'routes', 'aiMeta.js'), /WHERE id = \$1 AND \(meta_status IS NULL OR meta_status = 'failed'\)/);
});

test('green row: only a concept with every picked ad in Meta (or a still ticked)', () => {
  const page = read('public', 'production.js');
  assert.match(page, /if \(r\.id\) row\.classList\.toggle\('dpv-row-complete', r\.fullyUploaded\);/);
  assert.ok(row([], {}, { asset_format: 'static', asset_status: 'uploaded_live' }).fullyUploaded);
  assert.ok(!row([], {}, { asset_format: 'static' }).fullyUploaded);
});

test('footage panel: folder, clips with sizes, what can\'t be used and why, songs, Open in Dropbox and Refresh Footage', () => {
  const f = { status: 'incomplete', videos: 2, unusable: 1, label: 'JANUARY DROP 1 › TEE › RUG DROP', path: '/Team/WNDRR/AI ADS BUILDER/1. FOOTAGE IN/JANUARY DROP 1/TEE/RUG DROP',
    clip_list: [{ name: 'IMG_1.MOV', size: 52e6 }, { name: 'sub/IMG_2.mp4', size: 900e3 }], unusable_list: [{ name: 'A.MTS', size: 9e6, why: "A format the video maker can't read (save it as MP4 or MOV)" }], song_names: ['beat.mp3'] };
  ui.setData({ footage: { checked_at: '2026-12-15T00:00:00Z', concepts: { 5: f } } });
  ui.setJobs({});
  const html = ui.prodFootagePopHtml(ui.prodRow(slot()));
  assert.match(html, /AI ADS BUILDER › JANUARY DROP 1 › TEE › RUG DROP/);
  assert.match(html, /2 clips detected[\s\S]*IMG_1\.MOV[\s\S]*52 MB[\s\S]*sub\/IMG_2\.mp4[\s\S]*900 KB/);
  assert.match(html, /Not used \(1\)[\s\S]*A\.MTS[\s\S]*save it as MP4 or MOV/);
  assert.match(html, /1 song for the edits[\s\S]*beat\.mp3/);
  assert.match(html, /onclick="prodFootageRefresh\(\)"[^>]*>[\s\S]*Refresh Footage/);
  assert.match(html, /href="https:\/\/www\.dropbox\.com\/home\/Team\/WNDRR\/AI%20ADS%20BUILDER\/1\.%20FOOTAGE%20IN\/JANUARY%20DROP%201\/TEE\/RUG%20DROP" target="_blank" rel="noopener">Open in Dropbox/);
  assert.match(html, /Checked 2 min ago/);
  ui.setData({ footage: { concepts: { 5: { status: 'missing', videos: 0, path: '/x', label: 'x', clip_list: [] } } } });
  assert.match(ui.prodFootagePopHtml(ui.prodRow(slot())), /No usable videos in this folder yet[\s\S]*0 clips detected[\s\S]*None/);
});

test('footage listing: file names inside the concept folder and why a file can\'t be used', () => {
  const fi = require('../src/lib/footageIndex');
  const out = fi.conceptFootage([
    { path: '/W/A/Clip 1.MOV', size: 5e6 }, { path: '/W/A/sub/c2.mp4', size: 3e6 }, { path: '/W/A/up.mov', size: 100 },
    { path: '/W/A/x.MTS', size: 9e6 }, { path: '/W/A/song.mp3', size: 4e6 }, { path: '/W/B/z.mov', size: 5e6 },
  ], '/w/a');
  assert.deepEqual(out.clip_list.map((c) => c.name), ['Clip 1.MOV', 'sub/c2.mp4']);
  assert.deepEqual(out.unusable_list.map((c) => [c.name, c.why]), [['up.mov', 'Still uploading, or too small to be a clip'], ['x.MTS', "A format the video maker can't read (save it as MP4 or MOV)"]]);
  assert.deepEqual(out.song_names, ['song.mp3']);
  assert.equal(out.videos, 2, 'counts unchanged');
});
