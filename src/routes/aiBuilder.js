// AI Ads Builder (v2.0.4). Two routers:
//   userRouter    /api/ai-builder          the page (signed-in team, Editing module)
//   machineRouter /api/ai-builder/machine  the Video Engine on a Mac (its own token, no cookie)
// The Mac does the rendering from Dropbox footage; this side only queues jobs, stores small
// previews and records which ads were picked. Nothing here writes to Meta. See docs/ai-ads-builder.md.
const express = require('express');
const { pool } = require('../db');
const ab = require('../lib/aiBuilder');
const dropboxStore = require('../lib/dropboxStore');
const { cleanRecipe } = require('../lib/aiCloud'); // v2.5.0

// Express 4 doesn't catch a failed promise in a route: without safe() one bad query would crash the whole app.
const safe = ab.catchErrors;
const idOf = (req) => ab.positiveId(req.params.id);

const userRouter = express.Router();
const machineRouter = express.Router();

const VIDEO_META_COLUMNS = `v.id, v.job_id, v.file_path, v.concept_name, v.concept_source, v.concept_format,
  v.creative_asset_id, v.video_number, v.hook, v.song, v.seconds, v.size, v.picked, v.picked_at,
  (v.preview IS NOT NULL) AS has_preview, (v.thumb IS NOT NULL) AS has_thumb,
  v.meta_status, v.meta_step, v.meta_ad_id, v.meta_ad_name, v.meta_adset_name, v.meta_error, v.meta_warnings, v.meta_done_at, v.hidden_at,
  (v.recipe IS NOT NULL) AS has_recipe, v.created_at,
  v.recipe->>'text_font' AS text_font, v.recipe->>'text_weight' AS text_weight, v.recipe->'song' AS song_source, v.recipe->'text_position' AS text_position, v.recipe->'text_y' AS text_y,
  v.reviewed, v.reviewed_at, (SELECT name FROM users ru WHERE ru.id = v.reviewed_by_user_id) AS reviewed_by`; // v2.8.1: font and song for the View Ads workspace; v2.8.6: the team's review status; v2.9.8: the hook text's spot

async function activeMachine() {
  const r = await pool.query(
    `SELECT id, name, folders, activity, last_seen_at, created_at FROM ai_builder_machines
     WHERE revoked_at IS NULL AND kind = 'mac' ORDER BY created_at DESC LIMIT 1`
  );
  return r.rows[0] || null;
}

// Jobs (newest first) with their videos' details, never the media itself.
async function jobsWithVideos(where, params, limit) {
  const jobs = (await pool.query(
    `SELECT j.id, j.folder_name, j.status, j.brief, j.remake, j.progress, j.error, j.result, j.drop_id, j.product_code, j.runner, j.drop_creative_id,
            j.created_at, j.started_at, j.finished_at, u.name AS requested_by
     FROM ai_builder_jobs j LEFT JOIN users u ON u.id = j.requested_by_user_id
     ${where} ORDER BY j.created_at DESC, j.id DESC LIMIT ${Number(limit)}`, params
  )).rows;
  const ids = jobs.map((j) => j.id);
  const videos = ids.length
    ? (await pool.query(`SELECT ${VIDEO_META_COLUMNS} FROM ai_builder_videos v WHERE v.job_id = ANY($1::int[]) ORDER BY v.job_id, v.id`, [ids])).rows
    : [];
  const byJob = new Map(ids.map((id) => [id, []]));
  videos.forEach((v) => byJob.get(v.job_id).push(v));
  jobs.forEach((j) => { j.videos = byJob.get(j.id); });
  return jobs;
}

const machineSummary = (machine) => machine && {
  name: machine.name,
  online: ab.isOnline(machine.last_seen_at),
  last_seen_at: machine.last_seen_at,
  activity: machine.activity,
};

// ---------- The page ----------

userRouter.get('/', safe(async (req, res) => {
  try {
    const machine = await activeMachine();
    const jobs = await jobsWithVideos(`WHERE j.runner = 'mac'`, [], 40);
    res.json({
      machine: machineSummary(machine),
      folders: machine ? ab.folderStatuses(machine.folders, jobs) : [],
      jobs,
      can_connect: req.user.role === 'admin',
    });
  } catch (err) {
    console.error('ai-builder state failed', err);
    res.status(500).json({ error: 'Could not load the AI Ads Builder.' });
  }
}));

// ---------- One Upcoming Drops product ----------
// The product page's "AI ads" section: the product's Creative Production concepts (from its drop plan),
// the footage folder that matches it, and the AI jobs started from this product.
userRouter.get('/product', safe(async (req, res) => {
  const dropId = ab.positiveId(req.query.drop_id);
  const productCode = String(req.query.product_code || '').trim().slice(0, 64);
  const productName = String(req.query.product_name || '').slice(0, 200);
  if (!dropId || !productCode) return res.status(400).json({ error: 'Pick a drop product.' });
  const machine = await activeMachine();
  const concepts = (await pool.query(
    `SELECT s.slot_rank, s.source, ca.id, ca.concept_name, ca.format, ca.status, ca.hook_variations
       FROM drop_product_plans p
       JOIN drop_product_plan_slots s ON s.plan_id = p.id
       JOIN creative_assets ca ON ca.id = s.fulfilled_by_asset_id
      WHERE p.drop_id = $1 AND p.product_code = $2 AND ca.archived_at IS NULL AND ca.concept_dev_status <> 'killed'
      ORDER BY s.slot_rank`, [dropId, productCode]
  )).rows.map((c) => ({
    id: c.id, rank: c.slot_rank, concept_name: c.concept_name, format: c.format, status: c.status,
    proven: c.source === 'proven', hooks: ab.hooksOf(c),
  }));
  const jobs = await jobsWithVideos(`WHERE j.drop_id = $1 AND j.product_code = $2 AND j.runner = 'mac'`, [dropId, productCode], 10);
  const folders = machine ? ab.foldersForProduct(machine.folders, productName) : [];
  res.json({
    machine: machineSummary(machine),
    concepts,
    folders,
    suggested_folder: ab.suggestedFolder(folders, jobs),
    jobs,
    max_concepts: ab.MAX_TEAM_CONCEPTS,
  });
}));

// The team's concepts with hooks, best match to the footage folder first.
userRouter.get('/concepts', safe(async (req, res) => {
  try {
    const folder = String(req.query.folder || '');
    const rows = (await pool.query(
      `SELECT ca.id, ca.concept_name, ca.angle, ca.execution, ca.hook_variations, ca.updated_at,
              COALESCE(spi.product_name, s.name) AS product_name
       FROM creative_assets ca
       LEFT JOIN shoot_plan_items spi ON spi.id = ca.shoot_plan_item_id
       LEFT JOIN styles s ON s.id = ca.style_id
       WHERE ca.archived_at IS NULL AND ca.concept_dev_status <> 'killed' AND ca.format = 'video'
         AND jsonb_array_length(ca.hook_variations) > 0
         AND ca.updated_at > now() - interval '180 days'
       ORDER BY ca.updated_at DESC LIMIT 400`
    )).rows;
    const concepts = rows
      .map((c) => ({ id: c.id, concept_name: c.concept_name, product_name: c.product_name, angle: c.angle, hooks: ab.hooksOf(c), score: ab.matchScore(folder, c.product_name) }))
      .filter((c) => c.hooks.length)
      .sort((a, b) => b.score - a.score);
    res.json({ concepts });
  } catch (err) {
    console.error('ai-builder concepts failed', err);
    res.status(500).json({ error: 'Could not load the concepts.' });
  }
}));

userRouter.post('/jobs', safe(async (req, res) => {
  try {
    const body = req.body || {};
    const { folder_name: folderName, concept_ids: conceptIds = [], allow_new_ideas: allowNewIdeas = true, notes = '', remake = false } = body;
    if (!ab.validFolderName(folderName)) return res.status(400).json({ error: 'Pick a footage folder.' });
    // Started from an Upcoming Drops product page: remember which one.
    const dropId = ab.positiveId(body.drop_id) || null;
    const productCode = dropId && typeof body.product_code === 'string' ? body.product_code.trim().slice(0, 64) || null : null;
    const machine = await activeMachine();
    if (!machine) return res.status(409).json({ error: 'No Mac is connected yet.' });
    if (!(machine.folders || []).some((f) => f && f.name === folderName)) {
      return res.status(400).json({ error: `The Mac can't see a folder called "${folderName}" in 1. FOOTAGE IN.` });
    }
    const busy = await pool.query(`SELECT id FROM ai_builder_jobs WHERE folder_name = $1 AND runner = 'mac' AND status IN ('queued', 'working')`, [folderName]);
    if (busy.rows.length) return res.status(409).json({ error: 'Ads for this folder are already being made.' });
    const ids = (Array.isArray(conceptIds) ? conceptIds : []).map(Number).filter(Number.isInteger).slice(0, ab.MAX_TEAM_CONCEPTS);
    const concepts = ids.length
      ? (await pool.query(
        `SELECT ca.id, ca.concept_name, ca.angle, ca.execution, ca.hook_variations, COALESCE(spi.product_name, s.name) AS product_name
         FROM creative_assets ca
         LEFT JOIN shoot_plan_items spi ON spi.id = ca.shoot_plan_item_id
         LEFT JOIN styles s ON s.id = ca.style_id
         WHERE ca.id = ANY($1::int[]) AND ca.archived_at IS NULL`, [ids])).rows
      : [];
    if (dropId && productCode && concepts.length) {
      // A drop concept's own description (from Creative Production) tells the AI what it is when there's no angle.
      const notesBySlot = (await pool.query(
        `SELECT s.fulfilled_by_asset_id AS id, s.description FROM drop_product_plans p
           JOIN drop_product_plan_slots s ON s.plan_id = p.id
          WHERE p.drop_id = $1 AND p.product_code = $2 AND s.description IS NOT NULL`, [dropId, productCode])).rows;
      concepts.forEach((c) => {
        const slot = notesBySlot.find((n) => n.id === c.id);
        if (!c.angle && slot) c.angle = slot.description;
      });
    }
    if (!allowNewIdeas && !concepts.length) return res.status(400).json({ error: 'Pick at least one team concept, or let the AI add its own ideas.' });
    const brief = ab.buildBrief({ concepts: ids.map((id) => concepts.find((c) => c.id === id)).filter(Boolean), allowNewIdeas, notes });
    const job = (await pool.query(
      `INSERT INTO ai_builder_jobs (folder_name, brief, remake, requested_by_user_id, progress, drop_id, product_code)
       VALUES ($1, $2, $3, $4, 'Waiting for the Mac to pick it up', $5, $6) RETURNING *`,
      [folderName, JSON.stringify(brief), Boolean(remake), req.user.id, dropId, productCode]
    )).rows[0];
    res.status(201).json({ job });
  } catch (err) {
    console.error('ai-builder create job failed', err);
    res.status(500).json({ error: 'Could not start the job.' });
  }
}));

userRouter.post('/jobs/:id/cancel', safe(async (req, res) => {
  const r = await pool.query(
    `UPDATE ai_builder_jobs SET status = 'cancelled', progress = NULL, finished_at = now(), updated_at = now()
     WHERE id = $1 AND status = 'queued' RETURNING id`, [idOf(req)]
  );
  if (!r.rows.length) return res.status(409).json({ error: 'Only a job that has not started yet can be cancelled.' });
  res.json({ ok: true });
}));

// v2.8.6: picking or hiding an edit reviews it (someone looked at it and chose); unpicking and bringing it back keep its review status.
const REVIEW_ON = (on) => `reviewed = reviewed OR ${on},
       reviewed_at = CASE WHEN ${on} AND NOT reviewed THEN now() ELSE reviewed_at END,
       reviewed_by_user_id = CASE WHEN ${on} AND NOT reviewed THEN $3::int ELSE reviewed_by_user_id END`;

userRouter.patch('/videos/:id', safe(async (req, res) => {
  // v2.8.6: { reviewed: true } is Mark as Reviewed, { reviewed: false } marks it unreviewed again. Shared by the team; picks and Meta stay.
  if (req.body && 'reviewed' in req.body) {
    const on = Boolean(req.body.reviewed);
    const v = await pool.query(
      `UPDATE ai_builder_videos SET reviewed = $2, reviewed_at = CASE WHEN $2 THEN now() ELSE NULL END,
         reviewed_by_user_id = CASE WHEN $2 THEN $3::int ELSE NULL END
       WHERE id = $1 RETURNING id, picked, reviewed, reviewed_at`, [idOf(req), on, req.user.id]
    );
    if (!v.rows.length) return res.status(404).json({ error: 'Video not found.' });
    return res.json(v.rows[0]);
  }
  // v2.1.7: { hidden: true } is the ✕ on an ad (hides it and unpicks it), { hidden: false } brings it back.
  // An ad that's in Meta or on its way there can't be hidden.
  if (req.body && 'hidden' in req.body) {
    const hide = Boolean(req.body.hidden);
    const h = await pool.query(
      `UPDATE ai_builder_videos
          SET hidden_at = CASE WHEN $2 THEN COALESCE(hidden_at, now()) ELSE NULL END,
              hidden_by_user_id = CASE WHEN $2 THEN $3::int ELSE NULL END,
              picked = CASE WHEN $2 THEN false ELSE picked END,
              picked_by_user_id = CASE WHEN $2 THEN NULL ELSE picked_by_user_id END,
              picked_at = CASE WHEN $2 THEN NULL ELSE picked_at END,
              ${REVIEW_ON('$2')}
        WHERE id = $1 AND (NOT $2 OR meta_status IS NULL OR meta_status = 'failed')
        RETURNING id, picked, hidden_at, reviewed`, [idOf(req), hide, req.user.id]
    );
    if (h.rows.length) return res.json(h.rows[0]);
    const exists = await pool.query('SELECT 1 FROM ai_builder_videos WHERE id = $1', [idOf(req)]);
    if (!exists.rows.length) return res.status(404).json({ error: 'Video not found.' });
    return res.status(409).json({ error: 'This ad is already in Meta (or on its way), so it stays.' });
  }
  const picked = Boolean(req.body && req.body.picked);
  const r = await pool.query(
    `UPDATE ai_builder_videos SET picked = $2, picked_by_user_id = CASE WHEN $2 THEN $3::int ELSE NULL END,
       picked_at = CASE WHEN $2 THEN now() ELSE NULL END,
       hidden_at = CASE WHEN $2 THEN NULL ELSE hidden_at END,
       ${REVIEW_ON('$2')}
     WHERE id = $1 RETURNING id, picked, reviewed`, [idOf(req), picked, req.user.id]
  );
  if (!r.rows.length) return res.status(404).json({ error: 'Video not found.' });
  res.json(r.rows[0]);
}));

async function sendMedia(req, res, column, type) {
  const r = await pool.query(`SELECT ${column} AS data FROM ai_builder_videos WHERE id = $1`, [idOf(req)]);
  const data = r.rows[0] && r.rows[0].data;
  if (!data) return res.status(404).end();
  res.set('Cache-Control', 'private, max-age=86400');
  res.set('Accept-Ranges', 'bytes');
  res.type(type);
  const range = ab.parseRange(req.headers.range, data.length);
  if (range === 'unsatisfiable') {
    res.set('Content-Range', `bytes */${data.length}`);
    return res.status(416).end();
  }
  if (range) {
    res.status(206).set('Content-Range', `bytes ${range.start}-${range.end}/${data.length}`);
    return res.end(data.subarray(range.start, range.end + 1));
  }
  res.end(data);
}
userRouter.get('/videos/:id/preview', (req, res) => sendMedia(req, res, 'preview', 'video/mp4').catch(() => res.status(500).end()));
userRouter.get('/videos/:id/thumb', (req, res) => sendMedia(req, res, 'thumb', 'image/jpeg').catch(() => res.status(500).end()));

// Connecting a Mac (admin only). The token is returned once; only its hash is stored.
// Connecting a new Mac disconnects the old one (one builder at a time).
userRouter.post('/machines', safe(async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Only an admin can connect a Mac.' });
  const token = ab.newToken();
  const name = String((req.body && req.body.name) || 'Mac').trim().slice(0, 120) || 'Mac';
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`UPDATE ai_builder_machines SET revoked_at = now() WHERE revoked_at IS NULL AND kind = 'mac'`);
    await client.query(`INSERT INTO ai_builder_machines (name, token_hash, created_by_user_id) VALUES ($1, $2, $3)`, [name, ab.hashToken(token), req.user.id]);
    await client.query('COMMIT');
    res.status(201).json({ token });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('ai-builder connect failed', err);
    res.status(500).json({ error: 'Could not connect the Mac.' });
  } finally {
    client.release();
  }
}));

userRouter.delete('/machines/current', safe(async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Only an admin can disconnect the Mac.' });
  await pool.query(`UPDATE ai_builder_machines SET revoked_at = now() WHERE revoked_at IS NULL AND kind = 'mac'`);
  res.json({ ok: true });
}));

// ---------- The Mac ----------

machineRouter.use(safe(async (req, res, next) => {
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '');
  if (!m) return res.status(401).json({ error: 'Missing token' });
  try {
    const hash = ab.hashToken(m[1].trim());
    let r = await pool.query(`SELECT id, name, kind FROM ai_builder_machines WHERE token_hash = $1 AND revoked_at IS NULL`, [hash]);
    // v2.0.7: the cloud video maker (its own Railway service) shares VIDEO_WORKER_TOKEN with this app.
    if (!r.rows.length && ab.isCloudToken(m[1].trim(), process.env.VIDEO_WORKER_TOKEN)) {
      r = await pool.query(
        `INSERT INTO ai_builder_machines (name, kind, token_hash) VALUES ('Cloud video maker', 'cloud', $1)
         ON CONFLICT (token_hash) DO UPDATE SET revoked_at = NULL, kind = 'cloud' RETURNING id, name, kind`, [hash]
      );
    }
    if (!r.rows.length) return res.status(401).json({ error: 'This Mac is not connected (or was disconnected). Connect it again from the AI Ads Builder page.' });
    req.machine = r.rows[0];
    next();
  } catch (err) {
    console.error('ai-builder machine auth failed', err);
    res.status(500).json({ error: 'Server error' });
  }
}));

async function machineJob(req, res) {
  const r = await pool.query(`SELECT * FROM ai_builder_jobs WHERE id = $1`, [idOf(req)]);
  const job = r.rows[0];
  if (!job || job.machine_id !== req.machine.id) {
    res.status(404).json({ error: 'Job not found for this Mac' });
    return null;
  }
  return job;
}

// Every ~20 seconds: the folders it can see and what it's doing. Answers with the next job to make.
machineRouter.post('/heartbeat', safe(async (req, res) => {
  try {
    const body = req.body || {};
    const folders = (Array.isArray(body.folders) ? body.folders : [])
      .filter((f) => f && ab.validFolderName(f.name)).slice(0, 300)
      .map((f) => ({ name: f.name, videos: Math.max(0, Number(f.videos) || 0), made: Boolean(f.made) }));
    const activity = body.activity ? String(body.activity).slice(0, 300) : null;
    await pool.query(`UPDATE ai_builder_machines SET folders = $2, activity = $3, last_seen_at = now() WHERE id = $1`, [req.machine.id, JSON.stringify(folders), activity]);
    // A job this Mac had started but no longer reports as its current one was cut off (Mac restarted or crashed).
    const working = Number(body.working_job_id) || 0;
    const cloud = req.machine.kind === 'cloud';
    await pool.query(
      `UPDATE ai_builder_jobs SET status = 'failed', error = $3, finished_at = now(), updated_at = now()
       WHERE machine_id = $1 AND status = 'working' AND id <> $2`,
      [req.machine.id, working, cloud ? 'The cloud video maker restarted while making these. Press Generate to try again.' : 'The Mac stopped while making these. Press Make ads to try again.']
    );
    // The Mac only takes jobs from the AI Ads Builder page; the cloud video maker only takes Generate jobs.
    const next = working ? null : (await pool.query(
      `SELECT * FROM ai_builder_jobs WHERE status = 'queued' AND runner = $1 ORDER BY created_at ASC, id ASC LIMIT 1`, [cloud ? 'cloud' : 'mac']
    )).rows[0];
    // v3.3.0: an ad from uploaded clips hears about the ones before it (lib/freshAd.js)
    res.json({ job: next ? await require('../lib/freshAd').handOver(pool, next).catch(() => next) : null });
  } catch (err) {
    console.error('ai-builder heartbeat failed', err);
    res.status(500).json({ error: 'Server error' });
  }
}));

machineRouter.post('/jobs/:id/start', safe(async (req, res) => {
  const r = await pool.query(
    `UPDATE ai_builder_jobs SET status = 'working', machine_id = $2, started_at = now(), updated_at = now(), progress = 'Starting'
     WHERE id = $1 AND status = 'queued' RETURNING *`, [idOf(req), req.machine.id]
  );
  if (!r.rows.length) return res.status(409).json({ error: 'Job is no longer waiting' });
  res.json({ job: r.rows[0] });
}));

machineRouter.post('/jobs/:id/progress', safe(async (req, res) => {
  const job = await machineJob(req, res);
  if (!job) return;
  await pool.query(`UPDATE ai_builder_jobs SET progress = $2, updated_at = now() WHERE id = $1`, [job.id, String((req.body && req.body.message) || '').slice(0, 300)]);
  res.json({ ok: true });
}));

machineRouter.post('/jobs/:id/videos', safe(async (req, res) => {
  try {
    const job = await machineJob(req, res);
    if (!job) return;
    const b = req.body || {};
    if (typeof b.file_path !== 'string' || !b.file_path || b.file_path.length > 400) return res.status(400).json({ error: 'file_path required' });
    const preview = ab.decodeMedia(b.preview_b64, ab.MAX_PREVIEW_BYTES);
    const thumb = ab.decodeMedia(b.thumb_b64, ab.MAX_THUMB_BYTES);
    const teamIds = ((job.brief && job.brief.team_concepts) || []).map((c) => c.creative_asset_id);
    const assetId = teamIds.includes(Number(b.creative_asset_id)) ? Number(b.creative_asset_id) : null;
    const text = (v, n) => (v == null ? null : String(v).slice(0, n));
    const r = await pool.query(
      `INSERT INTO ai_builder_videos (job_id, file_path, concept_name, concept_source, concept_format, creative_asset_id,
         video_number, hook, song, seconds, size, preview, thumb, recipe, reviewed)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,false)
       ON CONFLICT (job_id, file_path) DO UPDATE SET concept_name = EXCLUDED.concept_name, concept_source = EXCLUDED.concept_source,
         concept_format = EXCLUDED.concept_format, creative_asset_id = EXCLUDED.creative_asset_id, video_number = EXCLUDED.video_number,
         hook = EXCLUDED.hook, song = EXCLUDED.song, seconds = EXCLUDED.seconds, size = EXCLUDED.size,
         preview = COALESCE(EXCLUDED.preview, ai_builder_videos.preview), thumb = COALESCE(EXCLUDED.thumb, ai_builder_videos.thumb),
         recipe = COALESCE(EXCLUDED.recipe, ai_builder_videos.recipe)
       RETURNING id`,
      [job.id, b.file_path, text(b.concept_name, 200), text(b.concept_source, 20), text(b.concept_format, 30), assetId,
        Number.isInteger(b.video_number) ? b.video_number : null, text(b.hook, 300), text(b.song, 100),
        Number.isFinite(Number(b.seconds)) ? Number(b.seconds) : null, text(b.size, 10), preview, thumb,
        // v2.5.0: how it was made, for Song & hook (lib/aiCloud.js cleanRecipe; anything else is dropped)
        cleanRecipe(b.recipe) ? JSON.stringify(cleanRecipe(b.recipe)) : null]
    );
    res.json({ id: r.rows[0].id });
  } catch (err) {
    console.error('ai-builder video upload failed', err);
    res.status(500).json({ error: 'Server error' });
  }
}));

// v2.0.7: the cloud video maker reads footage and saves ads with a short-lived Dropbox token (never the refresh token).
machineRouter.post('/dropbox', safe(async (req, res) => {
  if (req.machine.kind !== 'cloud') return res.status(403).json({ error: 'Only the cloud video maker uses Dropbox through the app.' });
  try {
    res.json(await dropboxStore.tokenForWorker());
  } catch (err) {
    if (err.status === 409) return res.status(409).json({ error: err.message });
    throw err;
  }
}));

// v2.5.5: the cloud video maker studied a concept's Creative Playbook example: keep its edit template (lib/conceptTemplates.js)
machineRouter.post('/templates', safe(async (req, res) => {
  if (req.machine.kind !== 'cloud') return res.status(403).json({ error: 'Only the cloud video maker makes edit templates.' });
  const b = req.body || {};
  if (typeof b.concept_name !== 'string' || !b.concept_name.trim()) return res.status(400).json({ error: 'Which concept?' });
  const saved = await require('../lib/conceptTemplates').saveBuilt(pool, b.concept_name, b.template);
  if (!saved) return res.status(400).json({ error: "That isn't an edit template, the concept's edit template is off, or it wasn't studied from one of the concept's own example ads." });
  res.json({ ok: true, shots: saved.shots.length });
}));

// v3.1.1: an ad left to the AI on the AI Ads Builder page: the video maker has seen the clips and picked one of the team's edit styles (or none).
// Answers with the job's brief as if that style had been picked on the page (lib/uploadTraining.js), which the ad is then made from.
machineRouter.post('/jobs/:id/style', safe(async (req, res) => {
  const job = await machineJob(req, res);
  if (!job) return;
  const b = req.body || {};
  const style = typeof b.style === 'string' && b.style.trim() ? b.style.trim() : null;
  const brief = await require('../lib/uploadTraining').pickedFor(pool, job, {
    style, why: b.why, base: (await dropboxStore.connected()).base, templateFor: require('./aiCloud').templateFor,
  });
  if (!brief) return res.status(400).json({ error: "That isn't one of the edit styles to pick from." });
  await pool.query('UPDATE ai_builder_jobs SET brief = $2, updated_at = now() WHERE id = $1', [job.id, JSON.stringify(brief)]);
  res.json({ cloud: brief.cloud, team: (brief.team_concepts || [])[0] || null });
}));

machineRouter.post('/jobs/:id/finish', safe(async (req, res) => {
  const job = await machineJob(req, res);
  if (!job) return;
  const b = req.body || {};
  const status = b.status === 'done' ? 'done' : 'failed';
  await pool.query(
    `UPDATE ai_builder_jobs SET status = $2, error = $3, result = $4, progress = NULL, finished_at = now(), updated_at = now() WHERE id = $1`,
    [job.id, status, status === 'failed' ? String(b.error || 'Something went wrong on the Mac.').slice(0, 1000) : null, b.result ? JSON.stringify(b.result) : null]
  );
  res.json({ ok: true });
  // v2.5.1: what it couldn't do goes on Settings › Creative Playbook › What the AI couldn't do (in the background; see lib/aiLimitations.js)
  if (status === 'done' && job.runner === 'cloud') require('../lib/aiLimitations').kick();
  // v2.6.8: a product concept with ads made is Edited on its product page (lib/productionStatus.js), in the background
  if (status === 'done' && job.runner === 'cloud') require('../lib/productionStatus').jobDoneLater(pool, job.id);
}));

module.exports = { userRouter, machineRouter, jobsWithVideos };
