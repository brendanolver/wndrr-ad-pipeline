// v3.1.0 (WNDRR, 29 Dec 2026: "its for like random uploads, so lets have it so you just upload what you want rather than the dropbox making the
// folder and finding it"): the AI Ads Builder page. Drag clips in, say what they are, press Make ad.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const cu = require('../src/lib/clipUploads');
const mu = require('../src/lib/metaUpload');
const am = require('../src/lib/aiMeta');
const dbx = require('../src/lib/dropbox');
const { receivePiece } = require('../src/lib/pieceUpload');
const notify = require('../public/adsNotify');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const BASE = '/WNDRR';
const route = read('src/routes/aiUploads.js');
const page = read('public/clipAds.js');

// ---------- Which files ----------
test('clips are MP4, MOV or M4V; a photo is told apart in plain words', () => {
  for (const name of ['IMG_4021.mov', 'IMG_4021.MOV', 'a.mp4', 'a.m4v']) assert.equal(cu.clipProblem({ name, size: 1000 }), null, name);
  for (const name of ['a.jpg', 'a.HEIC', 'a.png']) assert.match(cu.clipProblem({ name, size: 1000 }), /photo/, name);
  for (const name of ['a.zip', 'mov', '.mov', '']) assert.ok(cu.clipProblem({ name, size: 1000 }), name);
  assert.match(cu.clipProblem({ name: 'a.mov', size: 0 }), /empty/);
  assert.match(cu.clipProblem({ name: 'a.mov', size: cu.MAX_CLIP_BYTES + 1 }), /4 GB/);
});

test('one ad takes what the video maker can take', () => {
  const clips = (n, size) => Array.from({ length: n }, () => ({ size: String(size) })); // Postgres gives a BIGINT as text
  assert.equal(cu.setProblem(clips(cu.MAX_CLIPS - 1, 1000), 1000), null);
  assert.match(cu.setProblem(clips(cu.MAX_CLIPS, 1000), 1000), /40 clips/);
  assert.match(cu.setProblem(clips(4, 4 * 1024 ** 3), 10), /15 GB/);
});

// ---------- Where they go ----------
const WAITING = cu.waitingFolder(BASE, '2026-12-29', 12);
test('clips wait in CORE & UGC/NOT USED, then go in the folder picked, under what they are called', () => {
  assert.equal(WAITING, '/WNDRR/AI ADS BUILDER/1. FOOTAGE IN/CORE & UGC/NOT USED/2026-12-29 upload 12');
  assert.equal(cu.homeFolder(BASE, cu.kindOf('ugc'), 'Rodeo Cap, black', WAITING), '/WNDRR/AI ADS BUILDER/1. FOOTAGE IN/CORE & UGC/UGC/RODEO CAP, BLACK/2026-12-29 upload 12');
  assert.equal(cu.outFolder(BASE, cu.kindOf('core'), 'Rodeo Cap', 'Rug Drop'), '/WNDRR/AI ADS BUILDER/2. ADS OUT/CORE & UGC/CORE PRODUCTS/RODEO CAP/RUG DROP');
  assert.deepEqual(cu.KINDS.map((k) => k.folder), ['CORE PRODUCTS', 'UGC', 'COLLABS', 'BRAND', 'OTHER']);
  assert.equal(cu.kindOf('nope'), null);
  assert.equal(cu.kindOf(undefined), null);
  const all = cu.standingFolders(BASE);
  assert.equal(new Set(all).size, 10, 'five folders on each side');
  assert.ok(all.includes('/WNDRR/AI ADS BUILDER/2. ADS OUT/CORE & UGC/BRAND'));
  // two people calling different clips the same thing still get a folder each
  const other = cu.waitingFolder(BASE, '2026-12-29', 13);
  assert.notEqual(cu.homeFolder(BASE, cu.kindOf('ugc'), 'Cap', WAITING), cu.homeFolder(BASE, cu.kindOf('ugc'), 'Cap', other));
});

test('a clip taken off leaves its ad\'s folder', () => {
  const folder = WAITING;
  const gone = cu.removedPath(BASE, { id: 7, file_name: 'IMG/40:21.mov' });
  assert.ok(dbx.isInside(gone, cu.root(BASE)) && !dbx.isInside(gone, folder), gone);
  assert.equal(gone.split('/').length, WAITING.split('/').length, 'a slash in the name makes no extra folder');
  assert.doesNotMatch(route, /client\.(delete|remove)|DELETE FROM/, 'nothing is deleted');
});

// ---------- What the video maker is told ----------
const briefOf = (more = {}) => cu.briefFor({
  base: BASE, footagePath: cu.homeFolder(BASE, cu.kindOf('ugc'), 'Rodeo Cap, black', WAITING), setId: 12, clipCount: 3, kind: cu.kindOf('ugc'), name: 'Rodeo Cap, black', style: '', hook: null,
  musicPaths: [], notes: '', training: { lessons: [] }, ...more,
});

test('with no style picked, the AI is told to look at the clips and choose', () => {
  const b = briefOf({ notes: 'Start on the front logo' });
  assert.equal(b.cloud.concept_name, cu.AI_PICK);
  assert.equal(b.cloud.format_hint, null);
  assert.equal(b.cloud.footage_path, '/WNDRR/AI ADS BUILDER/1. FOOTAGE IN/CORE & UGC/UGC/RODEO CAP, BLACK/2026-12-29 upload 12');
  assert.equal(b.cloud.output_root, '/WNDRR/AI ADS BUILDER/2. ADS OUT/CORE & UGC/UGC/RODEO CAP, BLACK/AI PICK');
  assert.equal(b.cloud.upload_kind, 'UGC');
  assert.deepEqual([b.cloud.upload_set, b.cloud.clip_count, b.cloud.videos], [12, 3, 1]);
  assert.equal(b.team_concepts.length, 1);
  assert.match(b.team_concepts[0].execution, /Look at what was filmed/);
  assert.equal(b.notes, 'Start on the front logo');
});

test('a picked style, hook and song are the ones used', () => {
  const song = '/WNDRR/AI ADS BUILDER/3. MUSIC/song.mp3';
  const b = briefOf({ style: 'Rug Drop', hook: 'Summer sorted', musicPaths: [song] });
  assert.equal(b.team_concepts[0].concept_name, 'Rug Drop');
  assert.equal(b.team_concepts[0].execution, null);
  assert.deepEqual(b.team_concepts[0].hooks, ['Summer sorted']);
  assert.deepEqual([b.cloud.hook, b.cloud.music_paths, b.cloud.format_hint], ['Summer sorted', [song], 'rug drop']);
  assert.match(b.cloud.output_root, /\/RUG DROP$/);
});

// ---------- Uploading in pieces ----------
// A stand-in database (one row) and Dropbox.
function standIn(size) {
  const row = { id: 1, size: String(size), upload_session: null, uploaded_bytes: 0, upload_status: 'uploading', file_path: null };
  const db = {
    query: async (sql, p) => {
      if (/^\s*SELECT uploaded_bytes/.test(sql)) return { rows: [row], rowCount: 1 };
      if (/uploaded_bytes = 0, upload_session = NULL/.test(sql)) { Object.assign(row, { uploaded_bytes: 0, upload_session: null }); return { rows: [], rowCount: 1 }; }
      if (Number(row.uploaded_bytes) !== p[1]) return { rows: [], rowCount: 0 };
      Object.assign(row, { uploaded_bytes: p[2] });
      if (/upload_status = 'ready'/.test(sql)) Object.assign(row, { upload_status: 'ready', upload_session: null, file_path: p[3] }); else row.upload_session = p[3];
      return { rows: [{ id: 1 }], rowCount: 1 };
    },
  };
  const got = [];
  const client = {
    uploadStart: async (d) => { got.push(d); return 's1'; },
    uploadAppend: async (_s, _o, d) => { got.push(d); },
    uploadFinish: async (_s, _o, target, d) => { got.push(d); return { path_display: target }; },
    upload: async (target, d) => { got.push(d); return { path_display: target }; },
  };
  const send = (offset, buffer, more = {}) => receivePiece({
    db, table: 'ai_upload_clips', row: { ...row }, offset, buffer, place: async () => ({ client, target: '/WNDRR/x/a.mov' }), ...more,
  });
  return { row, client, got, send };
}

test('a clip arrives whole in pieces, and carries on from where it stopped', async () => {
  const file = Buffer.alloc(mu.CHUNK_BYTES * 2 + 500, 7);
  const s = standIn(file.length);
  const piece = (o) => file.subarray(o, o + mu.CHUNK_BYTES);
  assert.deepEqual(await s.send(0, piece(0)), { status: 200, body: { uploaded_bytes: mu.CHUNK_BYTES, done: false } });
  const wrong = await s.send(0, piece(0)); // the same piece again: told where to carry on from, and nothing more is saved
  assert.deepEqual([wrong.status, wrong.body.uploaded_bytes, s.got.length], [409, mu.CHUNK_BYTES, 1]);
  await s.send(mu.CHUNK_BYTES, piece(mu.CHUNK_BYTES));
  const last = await s.send(mu.CHUNK_BYTES * 2, piece(mu.CHUNK_BYTES * 2));
  assert.deepEqual([last.status, last.body.done, s.row.upload_status, s.row.file_path], [200, true, 'ready', '/WNDRR/x/a.mov']);
  assert.ok(Buffer.concat(s.got).equals(file));
});

test('an upload Dropbox lost starts again; a refused first piece saves nothing', async () => {
  const size = mu.CHUNK_BYTES + 10;
  const s = standIn(size);
  await s.send(0, Buffer.alloc(mu.CHUNK_BYTES));
  s.client.uploadFinish = async () => { throw new dbx.DropboxError('gone', 409, 'lookup_failed/not_found/'); };
  const lost = await s.send(mu.CHUNK_BYTES, Buffer.alloc(10));
  assert.deepEqual([lost.status, lost.body.code, s.row.uploaded_bytes, s.row.upload_session], [409, 'restart', 0, null]);
  const t = standIn(10);
  await assert.rejects(t.send(0, Buffer.alloc(10), { check: async () => { throw new Error('not a picture'); } }), /not a picture/);
  assert.equal(t.got.length, 0);
  await assert.rejects(receivePiece({ table: 'users' }), /Unknown upload table/);
});

// ---------- The rules on the server ----------
test("nobody can touch someone else's clips, and two presses of Make ad make one ad", () => {
  const one = route.slice(route.indexOf('async function oneClip'), route.indexOf('async function styles'));
  assert.match(one, /s\.used_at IS NULL AND s\.created_by_user_id = \$2/);
  for (const call of ["put('/videos/:id/data'", "put('/videos/:id/thumb'", "get('/videos/:id/thumb'", "get('/videos/:id/play'", "delete('/videos/:id'"]) {
    const at = route.indexOf(`router.${call}`);
    assert.ok(at > 0 && route.slice(at, at + 260).includes('await oneClip(req)'), call);
  }
  const make = route.slice(route.indexOf("router.post('/make'"), route.indexOf("router.post('/retry'"));
  assert.match(make, /UPDATE ai_upload_sets SET used_at = now\(\) WHERE id = \$1 AND used_at IS NULL RETURNING id/);
  assert.ok(make.indexOf('BEGIN') < make.indexOf('used_at = now()') && make.indexOf('newJob(db') < make.indexOf('COMMIT'));
  // the clips move after the set is closed (the second press never moves them), and go back if there's no ad after all
  assert.ok(make.indexOf('used_at = now()') < make.indexOf('client.move(set.folder_path, home)'));
  assert.match(make, /ROLLBACK[\s\S]*if \(moved\) await client\.move\(home, set\.folder_path\)/);
  assert.match(make, /dbx\.isInside\(song, cloud\.paths\(base\)\.music\)/);
  assert.match(read('src/server.js'), /'\/api\/ai-uploads', requireAuth, requireModuleAccess\('ai-builder'\)/);
  assert.match(read('db/schema.sql'), /CREATE INDEX IF NOT EXISTS idx_ai_upload_sets_open ON ai_upload_sets\(created_by_user_id\) WHERE used_at IS NULL;/);
});

test('an ad goes to Meta Upload once, from where the video maker saved it', () => {
  const job = { runner: 'cloud', brief: briefOf() };
  assert.equal(am.videoDropboxPath(job, { file_path: 'Run 3 - 2026-12-29/v1.mp4' }, BASE), `${job.brief.cloud.output_root}/Run 3 - 2026-12-29/v1.mp4`);
  assert.equal(am.videoDropboxPath(job, { file_path: '../../other.mp4' }, BASE), null);
  const src = read('src/routes/metaUpload.js');
  const from = src.slice(src.indexOf("router.post('/from-ads'"), src.indexOf("router.put('/videos/:id/data'"));
  assert.match(from, /\? 'upload_set'/, "only ads from uploaded clips: a drop's ads are sent from the drop");
  assert.match(from, /ON CONFLICT \(ai_video_id\) WHERE ai_video_id IS NOT NULL AND hidden_at IS NULL DO NOTHING/);
  assert.doesNotMatch(from, /metaWrite|createAd|meta\./, 'nothing is sent to Meta by this: the check window still comes first');
});

// ---------- The page ----------
test('the page has no Mac or Dropbox-folder steps left', () => {
  const html = read('public/index.html');
  assert.match(html, /Upload your own clips and get ads\./);
  assert.ok(html.indexOf('<script src="clipAds.js"></script>') > html.indexOf('<script src="metaUpload.js"></script>'), 'it uses Meta Upload\'s sender');
  const words = page.replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(words, /\bMac\b|Make a folder|last seen/);
  assert.match(words, /Drag your clips or a whole folder here/);
});

test("the ad's ready message says what it is, and opens the page", () => {
  for (const p of ['/ai-uploads/make', '/ai-uploads/retry']) assert.ok(notify.STARTS.test(p), p);
  assert.ok(!notify.STARTS.test('/ai-uploads/videos'), 'uploading a clip makes no ad');
  const one = notify.messageOf([{ id: 1, status: 'done', videos: 1, concept_name: 'AI Pick', product_name: 'Rodeo Cap', upload_set: '12' }]);
  assert.deepEqual([one.title, one.body, one.link], ['Your ad is ready', 'Ad for Rodeo Cap · 1 ad', '#ai-builder']);
  const drop = notify.messageOf([{ id: 2, status: 'done', videos: 1, concept_name: 'Rug Drop', product_name: 'Tee', drop_id: 4, product_code: 'T1' }]);
  assert.equal(drop.link, '#drops/4/product/T1', 'the others open where they did');
});
