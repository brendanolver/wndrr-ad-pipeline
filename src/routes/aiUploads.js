// AI Ads Builder page (v3.1.0): /api/ai-uploads. Upload your own clips, get an ad.
// (WNDRR, 29 Dec 2026: "this doesnt really work, because its for like random uploads, so lets have it so you just upload what you want
// rather than the dropbox making the folder and finding it")
//   GET    /                    the page: the clips on it now, the ads made from uploaded clips, the edit styles to pick from
//   POST   /videos              starts a clip (name, size); PUT /videos/:id/data?offset=N sends it in 8 MB pieces to Dropbox, the same way as
//                               Meta Upload (public/metaUpload.js muSendFile); PUT /videos/:id/thumb is a still the browser takes
//   GET    /videos/:id/thumb, /videos/:id/play
//   DELETE /videos/:id          takes a clip off (its file moves out of the ad's folder; nothing is deleted)
//   POST   /make                makes 1 ad from the clips on the page, with the cloud video maker (the one Upcoming Drops uses)
//   POST   /retry               an ad that didn't get made, asked for again as it was
// Each person has one open set of clips: the ones on their page. Make ad closes it, so the page is ready for the next lot, and moves the clips
// from CORE & UGC/NOT USED to the folder picked (Core products, UGC, Collabs, Brand, Other), under what they're called (lib/clipUploads.js).
// Make again with changes and Song & hook are the same as everywhere else (/api/ai-cloud/redo, /remake). Sending to Meta goes through Meta
// Upload (POST /api/meta-upload/from-ads), where what the ad is for gets picked.
const express = require('express');
const { pool } = require('../db');
const ab = require('../lib/aiBuilder');
const am = require('../lib/aiMeta');
const cloud = require('../lib/aiCloud');
const cu = require('../lib/clipUploads');
const mu = require('../lib/metaUpload');
const dbx = require('../lib/dropbox');
const store = require('../lib/dropboxStore');
const aiLessons = require('../lib/aiLessons');
const { receivePiece } = require('../lib/pieceUpload');
const { jobsWithVideos } = require('./aiBuilder');
const { route, workerSummary, forBrowser, makeAgainProblem, templateFor } = require('./aiCloud');

const router = express.Router();
const fail = (status, message) => Object.assign(new Error(message), { status });
const MAX_JOBS = 100;
const GONE = "That clip isn't there any more. Refresh the page.";

const CLIP_COLUMNS = 'c.id, c.set_id, c.file_name, c.size, c.upload_status, c.uploaded_bytes, c.seconds, (c.thumb IS NOT NULL) AS has_thumb';
const publicClip = (c) => ({ ...c, size: Number(c.size), uploaded_bytes: Number(c.uploaded_bytes), seconds: c.seconds == null ? null : Number(c.seconds) });

// The clips on this person's page, in the order they were added.
async function openClips(userId, db = pool) {
  return (await db.query(
    `SELECT ${CLIP_COLUMNS} FROM ai_upload_clips c JOIN ai_upload_sets s ON s.id = c.set_id
      WHERE s.created_by_user_id = $1 AND s.used_at IS NULL AND c.hidden_at IS NULL ORDER BY c.id`, [userId]
  )).rows;
}

// This person's open set, started when there isn't one (one each: idx_ai_upload_sets_open).
async function openSet(userId) {
  await pool.query('INSERT INTO ai_upload_sets (created_by_user_id) VALUES ($1) ON CONFLICT (created_by_user_id) WHERE used_at IS NULL DO NOTHING', [userId]);
  return (await pool.query('SELECT id, folder_path FROM ai_upload_sets WHERE created_by_user_id = $1 AND used_at IS NULL', [userId])).rows[0];
}

// One clip on this person's page (nobody can add to, look in or change someone else's).
async function oneClip(req) {
  const id = ab.positiveId(req.params.id);
  const c = id ? (await pool.query(
    `SELECT c.id, c.set_id, c.file_name, c.size, c.file_path, c.upload_status, c.upload_session, c.uploaded_bytes, s.folder_path
       FROM ai_upload_clips c JOIN ai_upload_sets s ON s.id = c.set_id
      WHERE c.id = $1 AND c.hidden_at IS NULL AND s.used_at IS NULL AND s.created_by_user_id = $2`, [id, req.user.id]
  )).rows[0] : null;
  if (!c) throw fail(404, GONE);
  return c;
}

// The edit styles to pick from: the concepts with their edit template on (Settings › Creative Playbook › Edit templates).
async function styles() {
  return (await pool.query('SELECT concept_name FROM concept_templates WHERE is_on ORDER BY lower(concept_name)')).rows.map((r) => r.concept_name);
}

// The ads made from uploaded clips, newest first, with where each is up to in Meta (it goes there through Meta Upload).
async function uploadJobs() {
  const jobs = (await jobsWithVideos(`WHERE j.runner = 'cloud' AND j.brief->'cloud' ? 'upload_set'`, [], MAX_JOBS)).map(forBrowser);
  const videos = jobs.flatMap((j) => j.videos);
  if (!videos.length) return jobs;
  const sent = new Map((await pool.query(
    `SELECT id AS meta_upload_id, ai_video_id, meta_status, meta_step, meta_error, meta_warnings, meta_ad_id, meta_ad_name, meta_adset_name, meta_done_at
       FROM meta_uploads WHERE ai_video_id = ANY($1::int[]) AND hidden_at IS NULL`, [videos.map((v) => v.id)]
  )).rows.map((r) => [r.ai_video_id, r]));
  videos.forEach((v) => {
    const row = sent.get(v.id);
    if (row) { const { ai_video_id: _id, ...where } = row; Object.assign(v, where); }
  });
  return jobs;
}

// CORE & UGC and the folders inside it, made once per start of the app, the first time someone opens the page. In the background: an ad's own
// folders are made as it needs them anyway.
let standing = null;
function makeStandingFolders() {
  if (!standing) {
    standing = store.connected().then(({ client, base }) => client.createFolders(cu.standingFolders(base)))
      .catch((err) => { standing = null; console.error('ai-uploads: could not make the CORE & UGC folders', err.message); });
  }
  return standing;
}

router.get('/', route(async (req, res) => {
  const dropbox = await store.status();
  if (dropbox.connected && dropbox.base_path) makeStandingFolders();
  res.json({
    dropbox: { connected: Boolean(dropbox.connected && dropbox.base_path) },
    worker: await workerSummary(),
    styles: await styles(),
    kinds: cu.KINDS.map(({ key, label }) => ({ key, label })),
    folder: cu.FOLDER,
    clips: (await openClips(req.user.id)).map(publicClip),
    jobs: await uploadJobs(),
    chunk_bytes: mu.CHUNK_BYTES,
    max_clips: cu.MAX_CLIPS,
    max_song_mb: Math.floor(cloud.MAX_MUSIC_BYTES / 1024 / 1024),
  });
}));

// ---------- The clips ----------
// Starts a clip. The same file dragged in again carries on where it stopped, or is the one already there.
router.post('/videos', route(async (req, res) => {
  const name = String((req.body && req.body.file_name) || '').trim().slice(0, 200);
  const size = Number(req.body && req.body.size);
  const problem = cu.clipProblem({ name, size });
  if (problem) throw fail(400, problem);
  const seconds = Number(req.body.seconds);
  const set = await openSet(req.user.id);
  const clips = await openClips(req.user.id);
  const same = clips.find((c) => c.file_name === name && Number(c.size) === size);
  if (same) return res.json({ video: publicClip(same), already: same.upload_status === 'ready', chunk_bytes: mu.CHUNK_BYTES });
  const full = cu.setProblem(clips, size);
  if (full) throw fail(400, full);
  const c = (await pool.query(
    `INSERT INTO ai_upload_clips AS c (set_id, file_name, size, seconds) VALUES ($1, $2, $3, $4) RETURNING ${CLIP_COLUMNS}`,
    [set.id, name, size, seconds > 0 && seconds < 100000 ? seconds : null]
  )).rows[0];
  res.status(201).json({ video: publicClip(c), already: false, chunk_bytes: mu.CHUNK_BYTES });
}));

const parentOf = (p) => p.slice(0, p.lastIndexOf('/'));

// Out of the ad's folder, so the video maker never sees it. One that's already gone from Dropbox is fine.
async function moveAway(client, base, clip, filePath) {
  if (!filePath || !dbx.isInside(filePath, cu.root(base))) return;
  const to = cu.removedPath(base, clip);
  try {
    await client.createFolders([parentOf(to)]);
    await client.move(filePath, to);
  } catch (err) {
    if (!(err instanceof dbx.DropboxError && err.status === 409 && /not_found/.test(err.summary))) throw err;
  }
}

router.put('/videos/:id/data', express.raw({ type: () => true, limit: mu.CHUNK_BYTES + 1024 }), route(async (req, res) => {
  const clip = await oneClip(req);
  if (clip.upload_status !== 'uploading') return res.json({ uploaded_bytes: Number(clip.uploaded_bytes), done: true });
  let where = null;
  const done = await receivePiece({
    db: pool,
    table: 'ai_upload_clips',
    row: clip,
    offset: Number(req.query.offset),
    buffer: req.body,
    place: async () => {
      where = await store.connected();
      // the ad's own folder, named once (the date in Australia), whatever clip gets there first
      const folder = clip.folder_path || (await pool.query(
        'UPDATE ai_upload_sets SET folder_path = COALESCE(folder_path, $2) WHERE id = $1 RETURNING folder_path',
        [clip.set_id, cu.waitingFolder(where.base, am.todayInAustralia(), clip.set_id)]
      )).rows[0].folder_path;
      return { client: where.client, target: dbx.joinPath(folder, dbx.safeName(clip.file_name)) };
    },
  });
  if (done.body.done) { // taken off (✕) while its last piece was on the way: the file has only just landed, so it goes now
    const now = (await pool.query('SELECT hidden_at, file_path FROM ai_upload_clips WHERE id = $1', [clip.id])).rows[0];
    if (now && now.hidden_at) await moveAway(where.client, where.base, clip, now.file_path);
  }
  res.status(done.status).json(done.body);
}));

router.put('/videos/:id/thumb', express.raw({ type: () => true, limit: mu.MAX_THUMB_BYTES }), route(async (req, res) => {
  const clip = await oneClip(req);
  if (!mu.isJpeg(req.body)) throw fail(400, 'That still has to be a JPEG.');
  await pool.query('UPDATE ai_upload_clips SET thumb = $2 WHERE id = $1', [clip.id, req.body]);
  res.json({ ok: true });
}));

router.get('/videos/:id/thumb', route(async (req, res) => {
  const clip = await oneClip(req);
  const data = (await pool.query('SELECT thumb FROM ai_upload_clips WHERE id = $1', [clip.id])).rows[0].thumb;
  if (!data) return res.status(404).end();
  res.set('Cache-Control', 'private, max-age=86400');
  res.type('image/jpeg').end(data);
}));

router.get('/videos/:id/play', route(async (req, res) => {
  const clip = await oneClip(req);
  if (clip.upload_status !== 'ready') throw fail(409, "That clip hasn't finished uploading.");
  const { client } = await store.connected();
  res.redirect(await client.playLink(clip.file_path));
}));

router.delete('/videos/:id', route(async (req, res) => {
  const clip = await oneClip(req);
  if (clip.file_path) {
    const { client, base } = await store.connected();
    await moveAway(client, base, clip, clip.file_path);
  }
  await pool.query('UPDATE ai_upload_clips SET hidden_at = now() WHERE id = $1', [clip.id]);
  res.json({ ok: true });
}));

// ---------- The ad ----------
const newJob = (db, { folderName, brief, userId }) => db.query(
  `INSERT INTO ai_builder_jobs (folder_name, brief, remake, requested_by_user_id, progress, runner)
   VALUES ($1, $2, true, $3, 'Waiting for the cloud video maker', 'cloud') RETURNING id, status, progress, created_at`,
  [folderName, JSON.stringify(brief), userId]
);

router.post('/make', route(async (req, res) => {
  const b = req.body || {};
  const name = cu.cleanName(b.name);
  if (!name) throw fail(400, "Say what's in the clips first.");
  const kind = cu.kindOf(b.kind);
  if (!kind) throw fail(400, 'Pick which folder it goes in first.');
  const style = String(b.style || '').trim();
  if (style && !(await styles()).includes(style)) throw fail(400, "That edit style isn't there any more. Pick another.");
  const clips = await openClips(req.user.id);
  if (!clips.length) throw fail(400, 'Add at least one clip first.');
  const left = clips.filter((c) => c.upload_status !== 'ready').length;
  if (left) throw fail(409, `${left === 1 ? "1 clip hasn't" : `${left} clips haven't`} finished uploading. Wait for ${left === 1 ? 'it' : 'them'}, or take ${left === 1 ? 'it' : 'them'} off with ✕.`);
  const { client, base } = await store.connected();
  const song = typeof b.music_path === 'string' ? b.music_path.trim() : '';
  if (song && !dbx.isInside(song, cloud.paths(base).music)) throw fail(400, 'Upload the song again.');
  const setNow = async () => (await pool.query('SELECT id, folder_path, used_at FROM ai_upload_sets WHERE id = $1', [clips[0].set_id])).rows[0];
  const set = await setNow();
  if (set.used_at) throw fail(409, 'That ad is already being made.');
  const folder = set.folder_path ? await client.getMetadata(set.folder_path) : null;
  if ((!folder || folder['.tag'] !== 'folder') && (await setNow()).used_at) throw fail(409, 'That ad is already being made.'); // a second press, just behind the first
  if (!folder || folder['.tag'] !== 'folder') throw fail(400, "Those clips aren't in Dropbox any more. Take them off with ✕ and upload them again.");

  const home = cu.homeFolder(base, kind, name, set.folder_path);
  const hook = cloud.cleanHook(b.hook);
  const conceptName = style || cu.AI_PICK;
  const brief = cu.briefFor({
    base,
    footagePath: home,
    setId: set.id,
    clipCount: clips.length,
    kind,
    name,
    style,
    hook,
    musicPaths: song ? [song] : [],
    notes: b.notes,
    lessons: await aiLessons.loadFor(pool, conceptName),
    template: style ? await templateFor({ concept_name: style, product_name: name }) : {},
  });

  // closing the set, moving its folder and queueing the ad go together, so two presses make one ad (the second waits here, then finds it closed)
  const db = await pool.connect();
  let job;
  let moved = false;
  try {
    await db.query('BEGIN');
    const mine = await db.query('UPDATE ai_upload_sets SET used_at = now() WHERE id = $1 AND used_at IS NULL RETURNING id', [set.id]);
    if (!mine.rowCount) throw fail(409, 'That ad is already being made.');
    await client.createFolders([parentOf(home)]);
    await client.move(set.folder_path, home);
    moved = true;
    await db.query('UPDATE ai_upload_sets SET folder_path = $2 WHERE id = $1', [set.id, home]);
    await db.query(`UPDATE ai_upload_clips SET file_path = $2::text || right(file_path, -length($3::text))
        WHERE set_id = $1 AND hidden_at IS NULL AND lower(left(file_path, length($3::text))) = lower($3::text)`, [set.id, home, set.folder_path]);
    job = (await newJob(db, { folderName: dbx.safeName(name, 200) || 'Uploaded clips', brief, userId: req.user.id })).rows[0];
    await db.query('UPDATE ai_upload_sets SET job_id = $2 WHERE id = $1', [set.id, job.id]);
    await db.query('COMMIT');
  } catch (err) {
    await db.query('ROLLBACK').catch(() => {});
    if (moved) await client.move(home, set.folder_path).catch(() => {}); // no ad after all: the clips go back to waiting
    throw err;
  } finally {
    db.release();
  }
  res.status(201).json({ job });
}));

router.post('/retry', route(async (req, res) => {
  const jobId = ab.positiveId(req.body && req.body.job_id);
  const prev = jobId ? (await jobsWithVideos(`WHERE j.id = $1 AND j.runner = 'cloud' AND j.brief->'cloud' ? 'upload_set'`, [jobId], 1))[0] : null;
  if (!prev) throw fail(404, "That ad isn't there any more.");
  if (!['failed', 'cancelled'].includes(prev.status)) throw fail(409, prev.status === 'done' ? 'That ad was made.' : 'That ad is still being made.');
  const problem = await makeAgainProblem(prev);
  if (problem) throw fail(problem.status, problem.error);
  const c = prev.brief.cloud;
  const picked = c.concept_name !== cu.AI_PICK;
  const { template: _t, reference: _r, template_notes: _n, template_problem: _p, template_when_fits: _w, ...asked } = c;
  const brief = {
    ...prev.brief,
    cloud: { ...asked, retry_of: prev.id, lessons: await aiLessons.loadFor(pool, c.concept_name), ...(picked ? await templateFor(c) : {}) },
  };
  res.status(201).json({ job: (await newJob(pool, { folderName: prev.folder_name, brief, userId: req.user.id })).rows[0] });
}));

module.exports = { router };
