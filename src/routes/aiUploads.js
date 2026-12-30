// AI Ads Builder page (v3.1.0): /api/ai-uploads. Upload your own clips, get an ad.
// (WNDRR, 29 Dec 2026: "this doesnt really work, because its for like random uploads, so lets have it so you just upload what you want
// rather than the dropbox making the folder and finding it")
//   GET    /                    the page: the ads being set up on it (their clips and what's typed), the ads made, the edit styles to pick from
//   POST   /ads                 one more ad to set up; PUT /ads/:id keeps what's typed; DELETE /ads/:id takes it off the page
//   POST   /videos              starts a clip of an ad (set_id, name, size); PUT /videos/:id/data?offset=N sends it in 8 MB pieces to Dropbox, the same way as
//                               Meta Upload (public/metaUpload.js muSendFile); PUT /videos/:id/thumb is a still the browser takes
//   GET    /videos/:id/thumb, /videos/:id/play
//   DELETE /videos/:id          takes a clip off (its file moves out of the ad's folder; nothing is deleted)
//   POST   /make                makes one of the ads (set_id), with the cloud video maker (the one Upcoming Drops uses). Make ads on the page
//                               asks once for each ad that's ready, so one that can't start doesn't stop the others
//   POST   /retry               an ad that didn't get made, asked for again as it was
// v3.1.1 (WNDRR, 29 Dec 2026: "would be good if i can upload footage and put the in for on for more than one video ... press make ads and it makes
// all 10"): each ad being set up is an open set of its own, up to 20 on a person's page. Making it closes the set and moves its clips from
// CORE & UGC/NOT USED to the folder picked (Core products, UGC, Collabs, Brand, Other), under what they're called (lib/clipUploads.js).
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
const training = require('../lib/uploadTraining');
const { receivePiece } = require('../lib/pieceUpload');
const { jobsWithVideos } = require('./aiBuilder');
const { route, workerSummary, forBrowser, makeAgainProblem, templateFor } = require('./aiCloud');

const router = express.Router();
const fail = (status, message) => Object.assign(new Error(message), { status });
const MAX_JOBS = 200;
const GONE = "That clip isn't there any more. Refresh the page.";

const CLIP_COLUMNS = 'c.id, c.set_id, c.file_name, c.size, c.upload_status, c.uploaded_bytes, c.seconds, (c.thumb IS NOT NULL) AS has_thumb';
const publicClip = (c) => ({ ...c, size: Number(c.size), uploaded_bytes: Number(c.uploaded_bytes), seconds: c.seconds == null ? null : Number(c.seconds) });

// The clips of one ad, in the order they were added.
async function clipsOf(setId) {
  return (await pool.query(`SELECT ${CLIP_COLUMNS} FROM ai_upload_clips c WHERE c.set_id = $1 AND c.hidden_at IS NULL ORDER BY c.id`, [setId])).rows;
}

// The ads this person is setting up, in the order they were added, each with its clips.
async function openAds(userId) {
  const sets = (await pool.query('SELECT id, details FROM ai_upload_sets WHERE created_by_user_id = $1 AND used_at IS NULL ORDER BY id', [userId])).rows;
  if (!sets.length) return [];
  const clips = (await pool.query(
    `SELECT ${CLIP_COLUMNS} FROM ai_upload_clips c WHERE c.set_id = ANY($1::int[]) AND c.hidden_at IS NULL ORDER BY c.id`, [sets.map((s) => s.id)])).rows;
  return sets.map((s) => ({ id: s.id, details: cu.cleanDetails(s.details), clips: clips.filter((c) => c.set_id === s.id).map(publicClip) }));
}

// One of the ads this person is setting up (nobody can add to or make someone else's). made: what to say when it's been made already.
async function oneSet(req, setId, made = 'That ad is already being made.') {
  const id = ab.positiveId(setId);
  if (!id) throw fail(400, 'This page has been updated. Refresh it, then try again.'); // a page from before v3.1.1, still open
  const s = (await pool.query('SELECT id, folder_path, used_at, job_id FROM ai_upload_sets WHERE id = $1 AND created_by_user_id = $2', [id, req.user.id])).rows[0];
  if (!s || (s.used_at && !s.job_id)) throw fail(404, "That ad isn't on the page any more. Refresh the page.");
  if (s.used_at) throw fail(409, made);
  return s;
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
    mixed_style: cu.MIXED, // v3.3.0: first in the list
    max_takes: cu.MAX_TAKES,
    kinds: cu.KINDS.map(({ key, label }) => ({ key, label })),
    folder: cu.FOLDER,
    ads: await openAds(req.user.id),
    max_ads: cu.MAX_ADS,
    jobs: await uploadJobs(),
    chunk_bytes: mu.CHUNK_BYTES,
    max_clips: cu.MAX_CLIPS,
    max_song_mb: Math.floor(cloud.MAX_MUSIC_BYTES / 1024 / 1024),
  });
}));

// ---------- The ads being set up (v3.1.1) ----------
router.post('/ads', route(async (req, res) => {
  const open = (await pool.query('SELECT count(*)::int AS n FROM ai_upload_sets WHERE created_by_user_id = $1 AND used_at IS NULL', [req.user.id])).rows[0].n;
  if (open >= cu.MAX_ADS) throw fail(400, `Up to ${cu.MAX_ADS} ads at once. Make these first, then add more.`);
  const s = (await pool.query('INSERT INTO ai_upload_sets (created_by_user_id, details) VALUES ($1, $2) RETURNING id', [req.user.id, JSON.stringify(cu.cleanDetails(req.body))])).rows[0];
  res.status(201).json({ id: s.id });
}));

router.put('/ads/:id', route(async (req, res) => {
  const s = await oneSet(req, req.params.id);
  await pool.query('UPDATE ai_upload_sets SET details = $2 WHERE id = $1 AND used_at IS NULL', [s.id, JSON.stringify(cu.cleanDetails(req.body))]);
  res.json({ ok: true });
}));

// Off the page without being made. Its clips are in CORE & UGC/NOT USED already, and stay there.
router.delete('/ads/:id', route(async (req, res) => {
  const s = await oneSet(req, req.params.id);
  const gone = await pool.query('UPDATE ai_upload_sets SET used_at = now() WHERE id = $1 AND used_at IS NULL RETURNING id', [s.id]);
  if (!gone.rowCount) throw fail(409, 'That ad is already being made.');
  res.json({ ok: true });
}));

// ---------- The clips ----------
// Starts a clip. The same file dragged in again carries on where it stopped, or is the one already there.
router.post('/videos', route(async (req, res) => {
  const name = String((req.body && req.body.file_name) || '').trim().slice(0, 200);
  const size = Number(req.body && req.body.size);
  const problem = cu.clipProblem({ name, size });
  if (problem) throw fail(400, problem);
  const seconds = Number(req.body.seconds);
  const set = await oneSet(req, req.body.set_id);
  const clips = await clipsOf(set.id);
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
  if (done.body.done && where) { // taken off (✕) while its last piece was on the way: the file has only just landed, so it goes now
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

// v3.1.1: what the team has taught the AI, for an ad of this style; left to the AI, the styles for it to pick from (lib/uploadTraining.js)
async function knownFor({ style, name, hook }) {
  if (style) return { training: await training.trainingFor(pool, { style, productName: name, hook, templateFor }) };
  const choices = await training.styleChoices(pool, name);
  return { training: { lessons: await aiLessons.loadFor(pool, cu.AI_PICK), ...(choices.length ? { style_choices: choices } : {}) } };
}

router.post('/make', route(async (req, res) => {
  const b = req.body || {};
  const name = cu.cleanName(b.name);
  if (!name) throw fail(400, "Say what's in the clips first.");
  const kind = cu.kindOf(b.kind);
  if (!kind) throw fail(400, 'Pick which folder it goes in first.');
  const style = String(b.style || '').trim();
  if (style && style !== cu.MIXED && !(await styles()).includes(style)) throw fail(400, "That edit style isn't there any more. Pick another.");
  const set = await oneSet(req, b.set_id);
  const clips = await clipsOf(set.id);
  if (!clips.length) throw fail(400, 'Add at least one clip first.');
  const left = clips.filter((c) => c.upload_status !== 'ready').length;
  if (left) throw fail(409, `${left === 1 ? "1 clip hasn't" : `${left} clips haven't`} finished uploading. Wait for ${left === 1 ? 'it' : 'them'}, or take ${left === 1 ? 'it' : 'them'} off with ✕.`);
  const { client, base } = await store.connected();
  const song = typeof b.music_path === 'string' ? b.music_path.trim() : '';
  if (song && !dbx.isInside(song, cloud.paths(base).music)) throw fail(400, 'Upload the song again.');
  const folder = set.folder_path ? await client.getMetadata(set.folder_path) : null;
  if (!folder || folder['.tag'] !== 'folder') await oneSet(req, set.id); // a second press, just behind the first, hears that it's being made
  if (!folder || folder['.tag'] !== 'folder') throw fail(400, "Those clips aren't in Dropbox any more. Take them off with ✕ and upload them again.");

  const home = cu.homeFolder(base, kind, name, set.folder_path);
  const hook = cloud.cleanHook(b.hook);
  const asked = {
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
    ...(await knownFor({ style, name, hook })),
  };
  // v3.3.0: this many different videos from the clips, a job each, so one can be changed or sent without the others. A hook line or song given goes on
  // the first; the others get their own (WNDRR never puts one song on two videos).
  const takes = cu.takesOf(b.count);
  const others = takes > 1 ? { ...asked, hook: '', musicPaths: [], ...(hook ? await knownFor({ style, name, hook: '' }) : {}) } : null;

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
    for (let take = 1; take <= takes; take += 1) {
      const row = (await newJob(db, { folderName: dbx.safeName(name, 200) || 'Uploaded clips', brief: cu.briefFor({ ...(take === 1 ? asked : others), take }), userId: req.user.id })).rows[0];
      job = job || row;
    }
    await db.query('UPDATE ai_upload_sets SET job_id = $2 WHERE id = $1', [set.id, job.id]);
    await db.query('COMMIT');
  } catch (err) {
    await db.query('ROLLBACK').catch(() => {});
    if (moved) await client.move(home, set.folder_path).catch(() => {}); // no ad after all: the clips go back to waiting
    throw err;
  } finally {
    db.release();
  }
  res.status(201).json({ job, videos: takes });
}));

// v3.3.0: one more video from clips that were uploaded before, different from the ones made already (the video maker is told about them, lib/freshAd.js).
// job_id: any ad made from them. What was asked for the first time still counts; its words and song don't, so this one gets its own.
router.post('/another', route(async (req, res) => {
  const jobId = ab.positiveId(req.body && req.body.job_id);
  const prev = jobId ? (await jobsWithVideos(`WHERE j.id = $1 AND j.runner = 'cloud' AND j.brief->'cloud' ? 'upload_set'`, [jobId], 1))[0] : null;
  if (!prev) throw fail(404, "That ad isn't there any more.");
  const c = prev.brief.cloud;
  const { client, base } = await store.connected();
  const footage = await client.getMetadata(c.footage_path);
  if (!footage || footage['.tag'] !== 'folder') throw fail(400, "Those clips aren't in Dropbox any more, so nothing more can be made from them.");
  const kind = cu.KINDS.find((k) => k.label === c.upload_kind) || cu.KINDS[0];
  // a style that has been turned off since is left to the AI
  const was = c.concept_name;
  const style = was === cu.MIXED || (was !== cu.AI_PICK && !(c.ai_picked && c.ai_picked.style) && (await styles()).includes(was)) ? was : '';
  const db = await pool.connect();
  let job;
  try {
    await db.query('BEGIN');
    const set = (await db.query('SELECT id FROM ai_upload_sets WHERE id = $1 FOR UPDATE', [c.upload_set])).rows[0]; // two presses: two videos, not the same number twice
    if (!set) throw fail(404, "That ad isn't there any more.");
    const last = (await db.query(
      `SELECT max(COALESCE((brief->'cloud'->>'take')::int, 1))::int AS n FROM ai_builder_jobs WHERE runner = 'cloud' AND brief->'cloud'->>'upload_set' = $1`, [String(c.upload_set)])).rows[0].n;
    if (last >= cu.MAX_TAKES_EVER) throw fail(400, `That's ${cu.MAX_TAKES_EVER} videos from the same clips. Upload some more footage for the next one.`);
    const brief = cu.briefFor({
      base, footagePath: c.footage_path, setId: c.upload_set, clipCount: c.clip_count, kind, name: c.product_name, style, hook: '', musicPaths: [],
      notes: cloud.originalNotesOf(prev.brief), take: last + 1, ...(await knownFor({ style, name: c.product_name, hook: '' })),
    });
    job = (await newJob(db, { folderName: prev.folder_name, brief, userId: req.user.id })).rows[0];
    await db.query('COMMIT');
  } catch (err) {
    await db.query('ROLLBACK').catch(() => {});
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
  const { template: _t, reference: _r, template_notes: _n, template_problem: _p, template_when_fits: _w, proven_hooks: _h, style_choices: _c, ...asked } = c;
  // a version of an ad (a note, or a new song or hook) stays as that ad is; one that was never made gets everything known now
  const again = Boolean(c.feedback || c.remake);
  const style = c.concept_name !== cu.AI_PICK ? c.concept_name : '';
  const known = again
    ? { lessons: await aiLessons.loadFor(pool, c.concept_name), ...(style ? await templateFor(c, null, c.product_type || null) : {}) }
    : (await knownFor({ style, name: c.product_name, hook: c.hook })).training;
  if (!style && !again) delete asked.ai_picked; // it picks again
  const brief = { ...prev.brief, cloud: { ...asked, retry_of: prev.id, ...known } };
  res.status(201).json({ job: (await newJob(pool, { folderName: prev.folder_name, brief, userId: req.user.id })).rows[0] });
}));

module.exports = { router };
