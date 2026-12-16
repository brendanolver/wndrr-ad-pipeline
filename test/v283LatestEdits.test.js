// v2.8.3 (WNDRR, 16 Dec 2026: "make the latest generated ads the primary focus of the review process, while still providing easy access to
// all historical versions whenever required"): View Ads opens on Latest Edits (the newest finished set), with View Previous Edits under it
// (collapsed, newest first, 10 at a time). All Edits / Picked / Uploaded stay. A set that finishes while it's open becomes Latest Edits and
// its newest ad is shown, unless another ad is being looked at or changed. Nothing is deleted, and picks and uploads don't depend on the list.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const ws = read('public', 'adsWorkspace.js');
const css = read('public', 'adsWorkspace.css');

// The workspace's own code, run as the page runs it (no page: redraws do nothing)
function workspace(jobs) {
  const ctx = {
    document: { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; }, activeElement: null },
    aibpState: { dropId: 1, product: { product_code: 'W27AA001' }, data: { concepts: [{ id: 9, concept_name: 'Rug Drop', proven: true }], jobs } },
    aicJobsFor: () => jobs,
    aicBusy: (j) => j && (j.status === 'queued' || j.status === 'working'),
    console,
  };
  vm.createContext(ctx);
  vm.runInContext(`${ws}\nthis.t = { awAds, awFiltered, awPrevious, awNavList, awLibHtml, awPvHeadHtml, awBarHtml, awHeadHtml, awSelected, awSelect, awFilter, awPrevToggle, awPrevMore, awStep, awFollowLatest, awFormFor, awState };`, ctx);
  return ctx.t;
}
const ids = (list) => JSON.parse(JSON.stringify(list.map((x) => x.v.id)));
const vid = (id, version, extra = {}) => ({ id, version, hook: `Hook ${id}`, has_thumb: true, has_preview: true, picked: false, meta_status: null, hidden_at: null, seconds: 17, ...extra });
const items = (html) => (html.match(/class="aw-item( on)?"/g) || []).length;
const state = (t) => t.awState.ws.get(9);

// 49 ads: 48 made one at a time over the weeks, and the newest set (job 49) made 1
const history = () => {
  const jobs = [];
  for (let k = 49; k >= 1; k--) jobs.push({ id: k, status: 'done', created_at: '2026-12-10T03:00:00Z', brief: { cloud: {} }, result: {}, videos: [vid(1000 + k, k, k === 30 ? { picked: true, meta_status: 'done' } : k === 12 ? { picked: true } : {})] });
  return jobs;
};

test('it opens on Latest Edits: the newest set only, with View Previous Edits (the rest) collapsed under it', () => {
  const t = workspace(history());
  assert.strictEqual(t.awSelected(9).v.id, 1049, 'the newest finished ad is on screen and in the edit panel');
  assert.strictEqual(state(t).filter, 'latest');
  const lib = t.awLibHtml(9, t.awSelected(9));
  assert.strictEqual(items(lib), 1, 'only the latest set is listed');
  assert.match(lib, /Latest Edit \(1\)<\/button>/, 'the mockup: "Latest Edit (1)"');
  assert.match(lib, /All Edits \(49\)/);
  assert.match(lib, /Picked \(2\)/);
  assert.match(lib, /Uploaded \(1\)/);
  assert.match(lib, /<h4>Latest Edit<\/h4>/);
  assert.match(lib, /View Previous Edits \(48\)/, 'the 49 less the one in Latest Edits');
  assert.match(lib, /aria-expanded="false"/, 'collapsed when it opens');
  assert.doesNotMatch(lib, /aw-prevlist/);
  assert.match(lib, /Version 49<\/b><span class="aw-chip latest">Latest<\/span>/);
  assert.doesNotMatch(lib, /Generated Ads<\/h3>/, 'the mockup has no heading over the filters');
  // filter buttons in the mockup's order
  const order = [...lib.matchAll(/awFilter\(9, '(\w+)'\)/g)].map((m) => m[1]);
  assert.deepStrictEqual(order, ['review', 'latest', 'all', 'picked', 'uploaded'], 'v2.8.6: Needs Review first');
});

test('a set of 3 variations made together shows all 3; Latest Edits (3)', () => {
  const jobs = [
    { id: 8, status: 'done', brief: { cloud: { videos: 3 } }, result: {}, videos: [vid(81, 5), vid(82, 6), vid(83, 7)] },
    { id: 7, status: 'done', brief: { cloud: {} }, result: {}, videos: [vid(71, 3), vid(72, 4)] },
    { id: 6, status: 'done', brief: { cloud: {} }, result: {}, videos: [vid(61, 1), vid(62, 2)] },
  ];
  const t = workspace(jobs);
  assert.deepStrictEqual(ids(t.awFiltered(9, 'latest')), [83, 82, 81]);
  assert.deepStrictEqual(ids(t.awPrevious(9)), [72, 71, 62, 61], 'newest to oldest');
  const lib = t.awLibHtml(9, t.awSelected(9));
  assert.strictEqual(items(lib), 3);
  assert.match(lib, /Latest Edits \(3\)<\/button>/);
  assert.match(lib, /<h4>Latest Edits<\/h4>/);
  assert.match(lib, /View Previous Edits \(4\)/);
});

test('View Previous Edits opens in the same column, newest first, 10 at a time, and closes again', () => {
  const t = workspace(history());
  t.awPrevToggle(9);
  let lib = t.awLibHtml(9, t.awSelected(9));
  assert.match(lib, /aria-expanded="true"/);
  assert.match(lib, /class="aw-prev open"/);
  assert.strictEqual(items(lib), 1 + 10, 'the latest, then 10 previous (lazy)');
  const versions = [...lib.matchAll(/Version (\d+)<\/b>/g)].map((m) => Number(m[1]));
  assert.deepStrictEqual(versions, [49, 48, 47, 46, 45, 44, 43, 42, 41, 40, 39]);
  assert.match(lib, /awPrevMore\(9\)">Load more \(38\)/);
  t.awPrevMore(9);
  assert.strictEqual(items(t.awLibHtml(9, t.awSelected(9))), 21);
  t.awPrevToggle(9);
  lib = t.awLibHtml(9, t.awSelected(9));
  assert.strictEqual(items(lib), 1, 'collapsed again');
  assert.match(lib, /View Previous Edits \(48\)/);
});

test('a previous edit works like the latest: it goes on screen and in the edit panel, the arrows step through the list shown', () => {
  const t = workspace(history());
  t.awPrevToggle(9);
  t.awSelect(9, 1030);
  const a = t.awSelected(9);
  assert.strictEqual(a.v.id, 1030);
  assert.strictEqual(state(t).form.videoId, 1030, 'the edit panel has that ad\'s own settings');
  assert.strictEqual(state(t).form.hook, 'Hook 1030');
  assert.match(t.awPvHeadHtml(9, a), /Preview – Version 30/);
  assert.match(t.awLibHtml(9, a), /class="aw-item on"[^>]*onclick="awSelect\(9, 1030\)"/);
  // its tick (pick / unpick) is there, locked while it's in Meta
  assert.match(t.awLibHtml(9, a), /aria-label="Pick version 30" onchange="awPick\(9, 1030, this\.checked\)"/);
  // an older ad on screen is always in the list (version 30 is the 19th previous edit: 20 are shown)
  assert.strictEqual(state(t).prevLimit, 20);
  // < > go through Latest Edits then Previous Edits; past the 10 shown, more are shown
  const st = workspace(history());
  st.awPrevToggle(9);
  st.awSelect(9, 1039); // the 10th previous edit, the last one shown
  assert.strictEqual(state(st).prevLimit, 10);
  st.awStep(9, 1);
  assert.strictEqual(st.awSelected(9).v.id, 1038);
  assert.strictEqual(state(st).prevLimit, 11, 'the one stepped to is shown');
  st.awStep(9, -1);
  st.awStep(9, -1);
  assert.strictEqual(st.awSelected(9).v.id, 1040);
  // closed: the arrows stay in Latest Edits
  const u = workspace(history());
  assert.deepStrictEqual(ids(u.awNavList(9)), [1049]);
  assert.match(u.awPvHeadHtml(9, u.awSelected(9)), /aria-label="Older ad" title="Older ad" disabled|onclick="awStep\(9, 1\)" disabled/);
});

test('picks don\'t depend on the list: the bar counts picked ads in Previous Edits, and Upload to Meta takes them', () => {
  const t = workspace(history());
  const bar = t.awBarHtml(9);
  assert.match(bar, /2 ads picked/);
  assert.match(bar, /Upload to Meta \(1\)/, 'version 12 (picked, not in Meta) can go, though it isn\'t in Latest Edits');
  assert.match(t.awHeadHtml(9), /49 edits<span class="aw-dot" aria-hidden="true">·<\/span>2 picked/);
});

test('while a set is being made, the last finished set stays in Latest Edits; one that failed shows with Retry', () => {
  const jobs = history();
  jobs.unshift({ id: 50, status: 'working', progress: 'Cutting to the beat', brief: { cloud: { videos: 2 } }, result: null, videos: [] });
  const t = workspace(jobs);
  const lib = t.awLibHtml(9, t.awSelected(9));
  assert.match(lib, /Versions 50–51/);
  assert.match(lib, /Editing…/);
  assert.match(lib, /Version 49<\/b><span class="aw-chip latest">/);
  assert.match(lib, /View Previous Edits \(48\)/);
  jobs[0] = { id: 50, status: 'failed', error: 'No footage', brief: { cloud: {} }, result: null, videos: [] };
  const f = workspace(jobs);
  assert.match(f.awLibHtml(9, f.awSelected(9)), /awRetry\(50, this\)/);
  assert.match(f.awLibHtml(9, f.awSelected(9)), /Version 49<\/b>/);
});

test('a set that finishes becomes Latest Edits and its newest ad goes on screen; the one before goes to Previous Edits', () => {
  const jobs = history();
  const t = workspace(jobs);
  t.awSelected(9);
  jobs.unshift({ id: 50, status: 'done', brief: { cloud: { videos: 2 } }, result: {}, videos: [vid(1050, 50), vid(1051, 51)] });
  assert.strictEqual(t.awFollowLatest(9, null), true);
  assert.strictEqual(t.awSelected(9).v.id, 1051, 'the newest');
  const lib = t.awLibHtml(9, t.awSelected(9));
  assert.match(lib, /Latest Edits \(2\)/);
  assert.match(lib, /All Edits \(51\)/);
  assert.match(lib, /View Previous Edits \(49\)/, 'version 49 moved there');
  assert.match(lib, /Picked \(2\)/, 'picks kept');
  assert.match(lib, /Uploaded \(1\)/);
  assert.strictEqual(t.awFollowLatest(9, null), false, 'only once');
});

test('…but not while someone is looking at or changing another ad', () => {
  const finish = (jobs) => jobs.unshift({ id: 50, status: 'done', brief: { cloud: {} }, result: {}, videos: [vid(1050, 50)] });
  // an older ad they clicked
  let jobs = history();
  let t = workspace(jobs);
  t.awPrevToggle(9);
  t.awSelect(9, 1030);
  finish(jobs);
  assert.strictEqual(t.awFollowLatest(9, null), false);
  assert.strictEqual(t.awSelected(9).v.id, 1030);
  assert.match(t.awLibHtml(9, t.awSelected(9)), /Latest Edit \(1\)/, 'the list still moves on');
  assert.match(t.awLibHtml(9, t.awSelected(9)), /Version 50<\/b><span class="aw-chip latest">/);
  // a change in the edit panel
  jobs = history();
  t = workspace(jobs);
  t.awSelected(9);
  state(t).form.hook = 'Something new';
  finish(jobs);
  assert.strictEqual(t.awFollowLatest(9, null), false);
  assert.strictEqual(t.awSelected(9).v.id, 1049);
  assert.strictEqual(state(t).form.hook, 'Something new', 'what they typed stays');
  // the Picked list
  jobs = history();
  t = workspace(jobs);
  t.awFilter(9, 'picked');
  finish(jobs);
  assert.strictEqual(t.awFollowLatest(9, null), false);
  // the video playing
  jobs = history();
  t = workspace(jobs);
  t.awSelected(9);
  finish(jobs);
  const root = { querySelector: (q) => (q.includes('video') ? { paused: false, ended: false } : null), contains: () => false };
  assert.strictEqual(t.awFollowLatest(9, root), false);
  // after Generate new version from an older ad, the new set is shown when it's done (awGo sets auto)
  assert.match(ws, /ws\.auto = true; \/\/ the new set is shown when it's done/);
  assert.match(ws, /ws\.filter = ws\.filter === 'uploaded' \|\| ws\.filter === 'picked' \? 'latest' : ws\.filter;/);
});

test('nothing is deleted or archived, the column scrolls on its own, and the Previous Edits look', () => {
  assert.doesNotMatch(ws, /method: 'DELETE'/);
  assert.match(css, /\.aw-list\{[^}]*overflow-y:auto/);
  assert.match(css, /\.aw-prev\{[^}]*color:var\(--accent-text\)/);
  assert.match(css, /\.aw-prev\.open svg\{transform:rotate\(180deg\);\}/);
  assert.match(ws, /loading="lazy"/);
  assert.match(ws, /if \(awFollowLatest\(assetId, root\)\) body = true;/, 'every refresh checks for a new set');
});

test('closing View Ads and opening it again starts on Latest Edits (the newest ad, Previous Edits collapsed)', () => {
  const aib = read('public', 'aiBuilder.js');
  assert.match(aib, /if \(!open\) \{\n[^]*?if \(typeof awState !== 'undefined'\) awState\.ws\.delete\(id\);\n      panel\.hidden = true; panel\.innerHTML = ''; return;/);
});

test('version 2.8.3', () => {
  assert.ok(require('../package.json').version >= '2.8.3');
  const entry = require('../version-history.json').entries.find((e) => e.version === '2.8.3');
  assert.ok(entry && /Latest Edits/.test(entry.title));
});
