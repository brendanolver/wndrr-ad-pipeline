// v2.8.1 (WNDRR, 15 Dec 2026: "Creative Production – Ad Review & Editing Workspace"): View Ads is one workspace (library, preview,
// Edit & Regenerate / Edit Details, Upload to Meta). Generate New Version starts from the selected ad and keeps what wasn't changed.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const regenerate = require('../src/lib/regenerate');
const { LocalDropbox } = require('../src/lib/dropbox');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const route = read('src', 'routes', 'aiCloud.js');
const machine = read('src', 'routes', 'aiBuilder.js');
const aib = read('public', 'aiBuilder.js');
const ws = read('public', 'adsWorkspace.js');
const css = read('public', 'adsWorkspace.css');
const html = read('public', 'index.html');

const ENGINE = { settings: 'format: rug drop\nsizes: 9x16\nhook clips: 1, 2', footage_key: 'a'.repeat(32) };
const RECIPE = { shots: [3, 1, 7], song: { library: 12 }, text_style: 'bold', pace: 'fast', text_until: 'first shot' };
const prevJob = (cloudExtra = {}) => ({
  id: 40,
  brief: {
    team_concepts: [{ concept_name: 'Rug Drop', hooks: ['Old hook'] }],
    notes: 'Make it punchy',
    cloud: {
      concept_name: 'Rug Drop', product_name: 'Stripe Tee', footage_path: '/WNDRR/AI ADS BUILDER/1. FOOTAGE IN/Stripe/Rug Drop',
      videos: 2, hook: 'Old hook', music_paths: ['/WNDRR/AI ADS BUILDER/1. FOOTAGE IN/Stripe/Rug Drop/old.mp3'],
      feedback: { text: 'an older note' }, before: { videos: [] }, remake: { from_job_id: 1 }, history: ['first note'], template: { id: 3 },
      ...cloudExtra,
    },
  },
  result: { engine: ENGINE, why: 'Cut to the beat' },
  videos: [],
});
const ad = (extra = {}) => ({ id: 77, hook: 'Old hook', song: 'Song 12', video_number: 2, seconds: 14, file_path: '/x.mp4', recipe: RECIPE, ...extra });
const choice = (extra = {}) => ({ hook: 'Old hook', variations: 1, font: null, musicPaths: [], songSource: null, song: 'example', ...extra });

test('a new hook only: the same clips, the same song and text look, nothing planned again', () => {
  const p = regenerate.planFor({ prev: prevJob(), video: ad(), choice: choice({ hook: 'New hook' }), keepSong: true });
  assert.strictEqual(p.mode, 'same_clips');
  assert.deepStrictEqual(p.changes, ['hook']);
  assert.strictEqual(p.learn, false);
  const c = p.brief.cloud;
  assert.strictEqual(c.videos, 1);
  assert.strictEqual(c.hook, 'New hook');
  assert.deepStrictEqual(c.keep.shots, [3, 1, 7], 'its clips, in its order');
  assert.deepStrictEqual(c.keep.song, { library: 12 }, 'its own song');
  assert.deepStrictEqual(c.song_source, { library: 12 });
  assert.deepStrictEqual(c.music_paths, []);
  assert.strictEqual(c.remake.new_hook, 'New hook');
  assert.strictEqual(c.remake.new_song, null);
  assert.strictEqual(c.remake.same_clips, true);
  assert.deepStrictEqual(c.regen_of, { from_job_id: 40, from_video_id: 77, video_number: 2, changes: ['hook'], versions: 1 });
  // what belonged to how the earlier set was made isn't carried over
  for (const k of ['feedback', 'before', 'history', 'template']) assert.strictEqual(c[k], undefined, k);
  assert.strictEqual(p.brief.team_concepts[0].hooks[0], 'New hook');
});

test('nothing changed and one version: nothing to make', () => {
  assert.throws(() => regenerate.planFor({ prev: prevJob(), video: ad(), choice: choice(), keepSong: true }), (e) => e.status === 400 && /Change the hook, font, text position or song/.test(e.message)); // v2.9.8: text position
  // the same hook typed differently is the same hook
  assert.throws(() => regenerate.planFor({ prev: prevJob(), video: ad(), choice: choice({ hook: '  old HOOK ' }), keepSong: true }), (e) => e.status === 400);
  // the font it was made in is not a change
  const inModern = ad({ recipe: { ...RECIPE, text_font: 'modern', text_weight: 'bold' } });
  assert.throws(() => regenerate.planFor({ prev: prevJob(), video: inModern, choice: choice({ font: { id: 'modern', weight: 'bold' } }), keepSong: true }), (e) => e.status === 400);
});

test('a new font only: the same hook, clips and song, in that font', () => {
  const p = regenerate.planFor({ prev: prevJob(), video: ad(), choice: choice({ font: { id: 'anton', weight: 'regular' } }), keepSong: true });
  assert.strictEqual(p.mode, 'same_clips');
  assert.deepStrictEqual(p.changes, ['font']);
  assert.strictEqual(p.brief.cloud.text_font, 'anton');
  assert.strictEqual(p.brief.cloud.text_weight, 'regular');
  assert.strictEqual(p.brief.cloud.hook, 'Old hook');
  assert.strictEqual(p.brief.cloud.remake.new_font, 'anton');
  assert.strictEqual(p.brief.cloud.remake.new_hook, null);
});

test('a new song: the same clips, re-timed to it', () => {
  const lib = regenerate.planFor({ prev: prevJob(), video: ad(), choice: choice({ song: 'library', songSource: { library: 5 } }), keepSong: false, songName: 'Song 5' });
  assert.strictEqual(lib.mode, 'same_clips');
  assert.deepStrictEqual(lib.changes, ['song']);
  assert.deepStrictEqual(lib.brief.cloud.keep.song, { library: 5 });
  assert.deepStrictEqual(lib.brief.cloud.song_source, { library: 5 });
  assert.strictEqual(lib.brief.cloud.remake.new_song, 'Song 5');
  const own = regenerate.planFor({ prev: prevJob(), video: ad(), choice: choice({ song: 'upload', musicPaths: ['/WNDRR/AI ADS BUILDER/3. MUSIC/mine.mp3'] }), keepSong: false, songName: 'mine.mp3' });
  assert.deepStrictEqual(own.brief.cloud.music_paths, ['/WNDRR/AI ADS BUILDER/3. MUSIC/mine.mp3']);
  assert.strictEqual(own.brief.cloud.remake.new_song, 'mine.mp3'); // the video maker uses the uploaded song first (the ad's own is only the fallback)
  // the example ad's song: the video maker finds it (its template's, else an example's, else a proven one)
  const ex = regenerate.planFor({ prev: prevJob(), video: ad(), choice: choice({ song: 'example' }), keepSong: false });
  assert.strictEqual(ex.mode, 'same_clips');
  assert.strictEqual(ex.brief.cloud.keep.song, null);
  assert.strictEqual(ex.brief.cloud.song_source, undefined);
  assert.strictEqual(ex.brief.cloud.remake.example_song, true);
  assert.deepStrictEqual(ex.brief.cloud.music_paths, []);
});

test('several changes in one go, and more versions with their own hooks', () => {
  const p = regenerate.planFor({
    prev: prevJob(), video: ad(), keepSong: false, songName: 'Song 5',
    choice: choice({ hook: 'New hook', font: { id: 'anton', weight: 'bold' }, song: 'library', songSource: { library: 5 }, variations: 3 }),
    conceptHooks: ['Old hook', 'Used one', 'Fresh one', 'Fresh two', 'Fresh three'], usedHooks: ['Used one'],
  });
  assert.strictEqual(p.mode, 'same_clips');
  assert.deepStrictEqual(p.changes, ['hook', 'font', 'song']);
  assert.strictEqual(p.brief.cloud.videos, 3);
  assert.deepStrictEqual(p.brief.cloud.remake.hooks, ['New hook', 'Old hook', 'Fresh one'], 'the box first, then Concept Dev hooks not on an ad yet');
  assert.deepStrictEqual(p.hooks, p.brief.cloud.remake.hooks);
  assert.deepStrictEqual(regenerate.versionHooks('A', 3, ['A', 'B', 'b ', 'C'], []), ['A', 'B', 'C'], 'no hook twice');
  assert.deepStrictEqual(regenerate.versionHooks('A', 1, ['B']), ['A']);
});

test('more versions than hooks, editing instructions, or an older ad: planned again, starting from this ad', () => {
  const short = regenerate.planFor({ prev: prevJob(), video: ad(), choice: choice({ variations: 4 }), keepSong: true, conceptHooks: ['B'] });
  assert.strictEqual(short.mode, 'planned');
  assert.strictEqual(short.brief.cloud.videos, 4);
  assert.strictEqual(short.brief.cloud.feedback, undefined, 'no editing instructions, so no note to learn from');
  assert.strictEqual(short.learn, false);
  assert.match(short.brief.notes, /Make 4 versions of this ad, each with its own hook/);
  assert.deepStrictEqual(short.brief.cloud.song_source, { library: 12 }, 'its own song');
  assert.deepStrictEqual(short.brief.cloud.music_paths, []);
  assert.ok(short.brief.cloud.before, 'the video maker is shown this ad');

  const note = 'Make the cuts quicker and highlight the back print';
  const p = regenerate.planFor({ prev: prevJob(), video: ad(), choice: choice({ hook: 'New hook' }), keepSong: true, instructions: note });
  assert.strictEqual(p.mode, 'planned');
  assert.deepStrictEqual(p.changes, ['hook', 'instructions']);
  assert.strictEqual(p.learn, true);
  assert.deepStrictEqual(p.brief.cloud.feedback, { text: note, from_job_id: 40, from_video_id: 77 });
  assert.match(p.brief.notes, /Make the cuts quicker/);
  assert.strictEqual(p.brief.cloud.hook, 'New hook');
  assert.deepStrictEqual(p.brief.cloud.history, ['first note', 'an older note']);
  assert.strictEqual(p.brief.cloud.keep, undefined);
  assert.strictEqual(p.brief.cloud.remake, undefined);

  // an ad made before recipes were kept: its set's own songs
  const old = regenerate.planFor({ prev: prevJob(), video: ad({ recipe: null }), choice: choice({ hook: 'New hook' }), keepSong: true });
  assert.strictEqual(old.mode, 'planned');
  assert.deepStrictEqual(old.brief.cloud.music_paths, ['/WNDRR/AI ADS BUILDER/1. FOOTAGE IN/Stripe/Rug Drop/old.mp3']);
  // the example song when planned again: not "the same song as before"
  const ex = regenerate.planFor({ prev: prevJob(), video: ad(), choice: choice({ song: 'example' }), keepSong: false, instructions: 'Closer shots' });
  assert.ok(ex.brief.cloud.before.videos.every((v) => v.song == null));
});

test('POST /regenerate checks the ad, the song and the footage, and queues one set per concept under the lock', () => {
  const at = route.indexOf("router.post('/regenerate'");
  assert.ok(at > 0);
  const body = route.slice(at, route.indexOf("router.get('/videos/:id/download'"));
  assert.match(body, /drop_creative_id \|\| !prev\.drop_id/, 'product concepts only');
  assert.match(body, /dbx\.isInside\(m\.path, footagePath\) && cloud\.SONG_FILE\.test\(m\.path\)/, 'a folder song must be in its own footage folder');
  assert.match(body, /editChoices\.readChoice\(/);
  assert.match(body, /makeAgainProblem\(prev\)/);
  assert.match(body, /insertUnlessBusy\(/);
  assert.match(body, /regenerate\.planFor\(/);
  assert.match(body, /if \(plan\.learn\) learnFrom\(/);
  assert.doesNotMatch(body, /UPDATE ai_builder_videos|DELETE FROM/, 'the ad itself is never changed or removed');
});

test('Download gives the full-size ad from Dropbox, after checking it is there', async () => {
  const at = route.indexOf("router.get('/videos/:id/download'");
  const body = route.slice(at, route.indexOf('function learnFrom'));
  // v3.1.0: the saved path is relative to the job's output folder; read as a full path before, so every download was refused
  assert.match(body, /videoDropboxPath\(v, v, base\)/);
  assert.match(body, /!filePath \|\| !dbx\.isInside\(filePath, base\)/);
  assert.match(body, /req\.query\.check/);
  assert.match(body, /Content-Disposition', `attachment;/);
  assert.match(body, /await pipeline\(file\.stream, res\)/);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-'));
  fs.mkdirSync(path.join(root, 'WNDRR'), { recursive: true });
  fs.writeFileSync(path.join(root, 'WNDRR', 'ad.mp4'), Buffer.alloc(1234, 1));
  const box = new LocalDropbox(root);
  const file = await box.openDownload('/WNDRR/ad.mp4');
  assert.strictEqual(file.size, 1234);
  let n = 0;
  for await (const chunk of file.stream) n += chunk.length;
  assert.strictEqual(n, 1234);
  await assert.rejects(() => box.openDownload('/WNDRR/missing.mp4'));
  fs.rmSync(root, { recursive: true, force: true });
});

test('the page gets each ad\'s version, date, font and song, and up to 100 sets without the heavy parts', () => {
  assert.match(machine, /v\.created_at,\s+v\.recipe->>'text_font' AS text_font, v\.recipe->>'text_weight' AS text_weight, v\.recipe->'song' AS song_source/);
  assert.match(route, /jobsWithVideos\([^)]*100\)\)\.map\(forBrowser\)/);
  assert.match(route, /await withVersions\(dropId, productCode, jobs\)/);
  assert.match(route, /row_number\(\) OVER/);
});

test('View Ads under a product concept is the workspace; the drop page keeps its own view', () => {
  assert.match(html, /<link rel="stylesheet" href="adsWorkspace\.css">/);
  assert.ok(html.indexOf('src="production.js"') < html.indexOf('src="adsWorkspace.js"'), 'after production.js, whose helpers it uses');
  assert.match(aib, /if \(typeof awFill === 'function'\) \{ panel\.hidden = false; awFill\(panel, id\); return; \}/);
  assert.match(aib, /if \(typeof awReset === 'function'\) awReset\(\);/);
  // the three columns and the bar
  for (const part of ['data-part="lib"', 'data-part="player"', 'data-part="body"', 'data-part="bar"']) assert.ok(ws.includes(part), part);
  assert.match(css, /\.aw-cols\{display:grid;grid-template-columns:minmax\(300px,1\.1fr\) minmax\(280px,\.9fr\) minmax\(360px,1\.28fr\);/);
  assert.match(css, /\.aw-frame\{[^}]*aspect-ratio:9\/16/);
  assert.match(css, /\.aw-frame video,\.aw-frame img\{[^}]*object-fit:contain/, 'never cropped or stretched');
  // only the selected ad's video is loaded; the list has thumbnails
  assert.strictEqual((ws.match(/\/preview"/g) || []).length, 1);
  assert.match(ws, /loading="lazy"/);
  // Upload to Meta: the existing window, with this concept's picked ads not in Meta yet
  assert.match(ws, /function awUploadMeta\(assetId\) \{\n  const ids = awAds\(assetId\)\.filter\(\(x\) => awEligible\(x\.v\)\)/);
  assert.match(ws, /const awEligible = \(v\) => v\.picked && !v\.hidden_at && \(!v\.meta_status \|\| v\.meta_status === 'failed'\);/);
});

// The workspace's own logic, run as the page runs it
function workspace(jobs) {
  const ctx = {
    document: { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } },
    aibpState: { dropId: 1, product: { product_code: 'W27AA001' }, data: { concepts: [{ id: 9, concept_name: 'Rug Drop' }], jobs } },
    aicJobsFor: () => jobs,
    aicBusy: (j) => j && (j.status === 'queued' || j.status === 'working'),
    console,
  };
  vm.createContext(ctx);
  vm.runInContext(`${ws}\nthis.t = { awAds, awFiltered, awChanges, awFormFor, awLatestJob, awBarHtml, awLibHtml, awSelected, awWs, awKind, awEditHtml, awDetailsHtml, awFilter };`, ctx);
  // arrays and objects made in the page's context, compared by their contents
  const plain = (x) => (x && typeof x === 'object' ? JSON.parse(JSON.stringify(x)) : x);
  return Object.fromEntries(Object.entries(ctx.t).map(([k, fn]) => [k, (...args) => { const out = fn(...args); return Array.isArray(out) && out.some((o) => o && o.v) ? out : plain(out); }]));
}
const ids = (list) => JSON.parse(JSON.stringify(list.map((x) => x.v.id)));
const vid = (id, version, extra = {}) => ({ id, version, hook: `Hook ${id}`, has_thumb: true, has_preview: true, has_recipe: true, picked: false, meta_status: null, hidden_at: null, seconds: 14, ...extra });

test('the library: newest first, the filters and their counts, the latest batch', () => {
  const jobs = [
    { id: 3, status: 'done', brief: { cloud: { regen_of: { changes: ['hook', 'song'] } } }, result: {}, videos: [vid(31, 4), vid(32, 5, { picked: true })] },
    { id: 2, status: 'done', brief: { cloud: {} }, result: {}, videos: [vid(21, 2, { picked: true, meta_status: 'done' }), vid(22, 3, { hidden_at: '2026-12-01' })] },
    { id: 1, status: 'done', brief: { cloud: {} }, result: {}, videos: [vid(11, 1, { picked: true, meta_status: 'failed' })] },
  ];
  const t = workspace(jobs);
  assert.deepStrictEqual(ids(t.awAds(9)), [32, 31, 22, 21, 11], 'by version, newest first');
  assert.deepStrictEqual(ids(t.awFiltered(9, 'all')), [32, 31, 21, 11], 'hidden ads left out');
  assert.deepStrictEqual(ids(t.awFiltered(9, 'latest')), [32, 31]);
  assert.deepStrictEqual(ids(t.awFiltered(9, 'picked')), [32, 21, 11]);
  assert.deepStrictEqual(ids(t.awFiltered(9, 'uploaded')), [21]);
  assert.strictEqual(t.awSelected(9).v.id, 32, 'the newest is shown first');
  assert.strictEqual(t.awKind(jobs[0]), 'New hook + New song');
  t.awFilter(9, 'all'); // v2.8.3: it opens on Latest Edits; the hidden ads' Bring back is at the end of All Edits
  const lib = t.awLibHtml(9, t.awSelected(9));
  assert.match(lib, /All Edits \(4\)/);
  assert.match(lib, /Latest Edits \(2\)/);
  assert.match(lib, /Picked \(3\)/);
  assert.match(lib, /Uploaded \(1\)/);
  assert.match(lib, /1 hidden edit · Bring back/);
  // the bar: picked, and only those not in Meta can be uploaded (the failed one again)
  const bar = t.awBarHtml(9);
  assert.match(bar, /3 ads picked/);
  assert.match(bar, /Upload to Meta \(2\)/);
  assert.match(bar, /1 already in Meta/);
});

test('Load more, what is being made, and a set that failed', () => {
  const many = Array.from({ length: 14 }, (_, i) => vid(100 + i, i + 1));
  const jobs = [
    { id: 5, status: 'working', progress: 'Cutting to the beat', brief: { cloud: { videos: 2 } }, result: null, videos: [] },
    { id: 4, status: 'done', brief: { cloud: {} }, result: {}, videos: many },
  ];
  const t = workspace(jobs);
  const lib = t.awLibHtml(9, t.awSelected(9));
  assert.strictEqual((lib.match(/class="aw-item( on)?"/g) || []).length, 10, '10 at a time');
  assert.match(lib, /Load more \(4\)/);
  assert.match(lib, /Versions 15–16/);
  assert.match(lib, /Editing…/);
  assert.match(lib, /Cutting to the beat/);
  assert.match(t.awEditHtml(9, t.awSelected(9)), /being made\. You can make another once it&#39;s done/);
  const failed = workspace([{ id: 6, status: 'failed', error: 'No footage', brief: { cloud: {} }, result: null, videos: [] }, jobs[1]]);
  assert.match(failed.awLibHtml(9, failed.awSelected(9)), /awRetry\(6, this\)/);
});

test('the edit panel starts on the ad\'s own settings, and only changes count', () => {
  const jobs = [{ id: 3, status: 'done', brief: { cloud: {} }, result: {}, videos: [vid(31, 4, { hook: 'Same hook', text_font: 'anton', text_weight: 'regular' })] }];
  const t = workspace(jobs);
  const a = t.awSelected(9);
  const f = t.awFormFor(a);
  assert.deepStrictEqual([f.hook, f.font, f.weight, f.variations, f.music.kind, f.instructions], ['Same hook', 'anton', 'regular', 1, 'keep', '']);
  assert.deepStrictEqual(t.awChanges(a, f), []);
  assert.match(t.awEditHtml(9, a), /Change the hook, font, text position or song, add instructions, or make more than one version\./); // v2.9.8: text position
  assert.match(t.awEditHtml(9, a), /id="aw-go-9"[^>]* disabled/);
  assert.deepStrictEqual(t.awChanges(a, { ...f, hook: ' same HOOK ' }), [], 'the same words');
  assert.deepStrictEqual(t.awChanges(a, { ...f, hook: 'New', music: { kind: 'example' }, instructions: 'Quicker' }), ['hook', 'song', 'instructions']);
  assert.deepStrictEqual(t.awChanges(a, { ...f, font: 'modern', fontPicked: true }), ['font']);
  assert.match(t.awEditHtml(9, a), /maxlength="300"/);
  assert.match(t.awEditHtml(9, a), /Make the cuts quicker, highlight the back print, add a closer shot\.\.\./);
  assert.match(t.awEditHtml(9, a), /0 \/ 300/);
});

test('Edit Details: what the app knows about the ad', () => {
  const jobs = [{
    id: 3, status: 'done', requested_by: 'Mark', created_at: '2026-12-14T03:00:00Z',
    brief: { cloud: { footage_path: '/WNDRR/AI ADS BUILDER/1. FOOTAGE IN/Stripe/Rug Drop', history: ['Closer shots'], feedback: { text: 'Quicker cuts' } } },
    result: { ai_cost_usd: 0.42, why: 'Cut on every beat', output_folder: '/WNDRR/AI ADS BUILDER/2. ADS OUT/Stripe', not_done_items: [{ asked: 'Slow motion', limitation: 'The clips are too short' }] },
    videos: [vid(31, 4, { song: 'Night Drive', created_at: '2026-12-14T03:10:00Z' }), vid(32, 5)],
  }];
  const t = workspace(jobs);
  const d = t.awDetailsHtml(9, t.awAds(9).find((x) => x.v.id === 31));
  for (const want of ['Version 4', 'Mark', '0:14', 'US$0.42 (for the set of 2 ads)', 'Night Drive', 'Stripe › Rug Drop', 'Cut on every beat', 'Closer shots', 'Quicker cuts', 'Slow motion: The clips are too short', 'Open in Dropbox']) {
    assert.ok(d.includes(want), want);
  }
});
