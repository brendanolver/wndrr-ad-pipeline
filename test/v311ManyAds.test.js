// v3.1.1 (WNDRR, 29 Dec 2026: "would be good if i can upload footage and put the in for on for more than one video i need to make, press make ads
// and it makes all 10 ... then i can send my edits for all of them and press edit ads and it does them all"): several ads at once on the AI Ads
// Builder page, made with one press, and edited with one press.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const cu = require('../src/lib/clipUploads');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const route = read('src/routes/aiUploads.js');
const aiCloud = read('src/routes/aiCloud.js');
const page = read('public/clipAds.js');
const plain = (v) => JSON.parse(JSON.stringify(v)); // out of the page's own world, so the two compare

// ---------- The server ----------
test("what's typed for an ad is kept as it was, and nothing else is", () => {
  const song = { name: 'My tune.mp3', path: '/WNDRR/AI ADS BUILDER/3. MUSIC/My tune.mp3' };
  const typed = { name: 'Rodeo Cap ', kind: 'ugc', style: 'Rug Drop', hook: 'Summer\nsorted', notes: 'Start on the logo', song, count: 3 };
  assert.deepEqual(cu.cleanDetails({ ...typed, id: 9, used_at: 'now' }), typed, 'a space at the end stays while someone is still typing');
  const none = { name: '', kind: null, style: '', hook: '', notes: '', song: null, count: 1 };
  for (const bad of [null, undefined, 'x', 4, [], { name: {}, kind: 'nope', song: 'x' }, { song: { name: 'a' } }]) assert.deepEqual(cu.cleanDetails(bad), none);
  assert.equal(cu.cleanDetails({ notes: 'n'.repeat(9000) }).notes.length, 2000);
});

test('each ad is its own, only its owner can add to it or make it, and an old page is told to refresh', () => {
  const one = route.slice(route.indexOf('async function oneSet'), route.indexOf('async function oneClip'));
  assert.match(one, /WHERE id = \$1 AND created_by_user_id = \$2/);
  assert.match(one, /if \(!id\) throw fail\(400, 'This page has been updated\. Refresh it, then try again\.'\)/);
  for (const [call, takes] of [["put('/ads/:id'", 'req.params.id'], ["delete('/ads/:id'", 'req.params.id'], ["post('/videos'", 'req.body.set_id'], ["post('/make'", 'b.set_id']]) {
    const at = route.indexOf(`router.${call}`);
    assert.ok(at > 0 && route.slice(at, route.indexOf('\nrouter.', at + 5)).includes(`await oneSet(req, ${takes})`), call);
  }
  assert.equal(cu.MAX_ADS, 20);
  assert.match(route, /if \(open >= cu\.MAX_ADS\) throw fail\(400/);
});

test('a person can have several open ads, and the version before this one still starts up', () => {
  const schema = read('db/schema.sql');
  assert.match(schema, /ALTER TABLE ai_upload_sets ADD COLUMN IF NOT EXISTS details JSONB NOT NULL DEFAULT '\{\}'::jsonb;/);
  assert.match(schema, /relname = 'idx_ai_upload_sets_open' AND i\.indisunique\) THEN\s+DROP INDEX idx_ai_upload_sets_open;/);
  assert.doesNotMatch(schema, /CREATE UNIQUE INDEX[^;]*ai_upload_sets\(created_by_user_id\)/);
});

test('a note can go with a new hook line and song, and they win over what the ad had', () => {
  const redo = aiCloud.slice(aiCloud.indexOf("router.post('/redo'"), aiCloud.indexOf("router.post('/remake'"));
  assert.match(redo, /dbx\.isInside\(musicPath, cloud\.paths\([^\n]*\)\.music\)/, 'only a song from the songs folder');
  assert.match(redo, /if \(musicPath\) delete earlier\.song_source;/);
  assert.match(redo, /musicPath \? \{ music_paths: \[musicPath\] \}/);
  assert.match(redo, /cloud\.withHook\(team\[0\], newHook\)/);
  assert.match(redo, /new_hook: newHook[\s\S]*new_song: songFileName\(musicPath\)/);
});

test('ten notes at once are learnt from one after another, and one that goes wrong stops nothing', async () => {
  const src = aiCloud.slice(aiCloud.indexOf('let learning = Promise.resolve();'), aiCloud.indexOf('// ---------- v2.4.1: Make my ads'));
  const seen = [];
  let now = 0;
  let most = 0;
  const aiLessons = {
    learn: async (_pool, { jobId }) => {
      now += 1;
      most = Math.max(most, now);
      await new Promise((r) => { setTimeout(r, 2); });
      now -= 1;
      seen.push(jobId);
      if (jobId === 2) throw new Error('no answer');
      return { added: 1 };
    },
  };
  const box = vm.createContext({ aiLessons, pool: {}, require: () => ({ callModel() {} }), console: { log() {}, error() {} }, setTimeout, clearTimeout });
  vm.runInContext(src, box);
  for (const jobId of [1, 2, 3, 4]) box.learnFrom({ jobId });
  await vm.runInContext('learning', box);
  assert.deepEqual([seen, most], [[1, 2, 3, 4], 1]);
});

// ---------- The page ----------
// clipAds.js and aiBuilder.js as the browser runs them, with a stand-in page, server and toast.
function openPage({ answer = async () => ({}) } = {}) {
  const els = new Map();
  const el = (id) => {
    if (!els.has(id)) els.set(id, { id, hidden: false, disabled: false, innerHTML: '', textContent: '', value: '', addEventListener() {}, classList: { toggle() {}, add() {}, remove() {}, contains: () => false }, querySelectorAll: () => [], querySelector: () => null, contains: () => false });
    return els.get(id);
  };
  const kept = new Map();
  const sent = [];
  const said = [];
  const doc = { getElementById: (id) => el(id), addEventListener() {}, querySelectorAll: () => [], querySelector: () => null, activeElement: null, body: { classList: { contains: () => false } } };
  const box = vm.createContext({
    document: doc,
    addEventListener() {},
    localStorage: { getItem: (k) => (kept.has(k) ? kept.get(k) : null), setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) },
    api: async (url, o = {}) => { const body = o.body ? JSON.parse(o.body) : null; sent.push([url, body]); return answer(url, body); },
    toast: (text, bad = false) => said.push([text, Boolean(bad)]),
    escapeHtml: (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'),
    state: { restrictedModules: [] },
    DPV_CHEVRON: '',
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval() {},
    console,
  });
  box.window = box;
  vm.runInContext(read('public/aiBuilder.js'), box);
  vm.runInContext(read('public/uploads.js'), box); // v3.1.4
  vm.runInContext(page, box);
  vm.runInContext('loadAiBuilderPage = async () => {}; caCardsRender = () => {};', box);
  return { run: (code) => vm.runInContext(code, box), el, kept, sent, said };
}
const job = (id, set, name, more = {}) => ({
  id, status: 'done', folder_name: name, created_at: '2026-12-29T01:00:00Z', result: {},
  brief: { cloud: { upload_set: set, product_name: name, concept_name: 'AI Pick' } }, videos: [{ id: id * 10, video_number: 1, hook: `Hook ${id}`, song: 'Old song' }], ...more,
});
const JOBS = [
  job(6, 6, 'Nothing written'),
  job(5, 5, 'Being made', { status: 'working', videos: [] }), job(50, 5, 'Being made'),
  job(4, 4, 'Song only'), job(3, 3, 'Hook only'), job(2, 2, 'All three'), job(1, 1, 'Note only'),
];
const WRITTEN = `
  aibState.data = { jobs: ${JSON.stringify(JOBS)}, kinds: [] };
  aicFeedbackDrafts[1] = ' Quicker cuts ';
  aicFeedbackDrafts[2] = 'End on the back';
  aicSongHook[2] = { videoId: null, hook: 'New line', song: { name: 'b.mp3', path: '/m/b.mp3' } };
  aicSongHook[3] = { videoId: null, hook: 'Another line', song: null };
  aicSongHook[4] = { videoId: null, hook: null, song: { name: 'd.mp3', path: '/m/d.mp3' } };
  aicFeedbackDrafts[50] = 'Too late, it is being made again';`;

test('Edit ads sends everything written, each ad once, and only the ads with something written', async () => {
  const p = openPage();
  p.run(WRITTEN);
  p.run('caBarRender()');
  assert.match(p.el('ca-bar').innerHTML, />Edit 4 ads</);
  await Promise.all([p.run('caEditAll()'), p.run('caEditAll()')]); // pressed twice
  assert.deepEqual(p.sent.sort((a, b) => JSON.stringify(a) < JSON.stringify(b) ? -1 : 1), [
    ['/ai-cloud/redo', { job_id: 1, feedback: 'Quicker cuts', hook: '', music_path: null }],
    ['/ai-cloud/redo', { job_id: 2, feedback: 'End on the back', hook: 'New line', music_path: '/m/b.mp3' }],
    ['/ai-cloud/remake', { video_id: 30, hook: 'Another line', music_path: null }],
    ['/ai-cloud/remake', { video_id: 40, hook: 'Hook 4', music_path: '/m/d.mp3' }],
  ]);
  assert.deepEqual(p.said, [['4 ads are being made again with your changes, about 15 minutes.', false]]);
  assert.equal(p.run('caEdits().ready.length'), 0, 'nothing is left to send twice');
});

test("an ad that can't start keeps what was written on it, and the others still go", async () => {
  const p = openPage({ answer: async (_url, b) => { if (b.job_id === 2) throw new Error('Those clips are gone.'); return {}; } });
  p.run(WRITTEN);
  await p.run('caEditAll()');
  assert.equal(p.sent.length, 4);
  assert.deepEqual(plain(p.run('caEdits().ready.map((e) => [e.job.id, e.note])')), [[2, 'End on the back']]);
  assert.match(p.said[0][0], /^3 ads are being made again .*1 didn't start: All three: Those clips are gone\.$/);
  assert.equal(p.said[0][1], true);
  // and a refresh keeps it too
  const kept = JSON.parse(p.kept.get('wndrr-ca-edits'))[2];
  assert.deepEqual(kept, { note: 'End on the back', hook: 'New line', song: { name: 'b.mp3', path: '/m/b.mp3' } });
  const again = openPage();
  again.kept.set('wndrr-ca-edits', p.kept.get('wndrr-ca-edits'));
  again.run(`aibState.data = { jobs: ${JSON.stringify(JOBS)}, kinds: [] }; caEditsRestore(aibState.data.jobs);`);
  assert.deepEqual(plain(again.run('caEdits().ready.map((e) => [e.job.id, e.note, aicShChanges(e.job).hook, aicShChanges(e.job).song])')), [[2, 'End on the back', 'New line', '/m/b.mp3']]);
});

test('Edit ads waits for a song that is still uploading', async () => {
  const p = openPage();
  p.run(`${WRITTEN} aicSongHook[4].song = { name: 'd.mp3', uploading: true };`);
  p.run('caBarRender()');
  assert.match(p.el('ca-bar').innerHTML, /Uploading the song for Song only…/);
  assert.match(p.el('ca-bar').innerHTML, /id="ca-edit"[^>]*disabled/);
  await p.run('caEditAll()');
  assert.equal(p.sent.length, 0);
});

test('on this page the cards have no buttons of their own; everywhere else they do', () => {
  const p = openPage();
  p.run(WRITTEN);
  const html = (o) => p.run(`aicRunsHtml([aibState.data.jobs.find((j) => j.id === 1)], ${o})`);
  assert.doesNotMatch(html('{ together: true }'), /Make again with these changes|Make it with these/);
  assert.match(html('{ together: true }'), /It goes when you press Edit ads\./);
  assert.match(html('{}'), /Make again with these changes[\s\S]*Make it with these/);
  assert.doesNotMatch(html('{}'), /Edit ads|caNote/);
});

const AD = (n, more = '') => `caNewAd({ id: ${n}, name: 'Ad ${n}', kind: 'ugc', clips: [{ id: ${n}, upload_status: 'ready' }], ${more} })`;
test('Make ads makes every ad that is ready, says how many, and leaves the others with the reason', async () => {
  const p = openPage({ answer: async (_url, b) => { if (b.set_id === 2) throw Object.assign(new Error('Those clips are gone.'), { status: 400 }); return {}; } });
  p.run(`aibState.data = { jobs: [], kinds: [] }; caState.ads = [${AD(1)}, ${AD(2)}, ${AD(3)}, ${AD(4, 'kind: null')}]; caGoRender();`);
  assert.equal(p.el('ca-make').textContent, 'Make 3 ads');
  assert.equal(p.el('ca-why').textContent, 'Ad 4: Pick which folder it goes in.');
  p.run('caMakeAll(); caMakeAll();'); // pressed twice
  for (let i = 0; i < 50 && p.run('caState.making'); i += 1) await new Promise((r) => { setTimeout(r, 1); });
  assert.deepEqual(p.sent.filter(([u]) => u === '/ai-uploads/make').map(([, b]) => b.set_id), [1, 2, 3]);
  assert.deepEqual(plain(p.run('caState.ads.map((a) => [a.id, a.error || null])')), [[2, 'Those clips are gone.'], [4, null]]);
  assert.match(p.said[0][0], /^2 ads are being made\..*1 didn't start/);
});

test("the page's boxes don't share a name with another form's", () => {
  // v3.1.0's "What's in the clips?" box had the same id as the Customer Avatar form's name
  const html = read('public/index.html');
  const there = new Set([...html.matchAll(/\sid="([^"$]+)"/g)].map((m) => m[1]));
  const here = [...page.matchAll(/\sid="([^"$]+)"/g)].map((m) => m[1]);
  assert.deepEqual(here.filter((id) => there.has(id)), []);
  assert.match(page, /id="ca-name-\$\{/);
  assert.equal((html.match(/id="ca-name"/g) || []).length, 1);
});
