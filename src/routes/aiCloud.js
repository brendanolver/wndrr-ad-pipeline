// Cloud ads maker (v2.0.7): /api/ai-cloud, behind the Editing module.
// Each Creative Production concept on an Upcoming Drops product gets a Generate button: the app finds the
// raw footage in Dropbox, takes optional songs, and queues a job that the cloud video maker (its own
// Railway service, see docs/ai-ads-builder.md) picks up through /api/ai-builder/machine. Videos, picks
// and previews use the same tables and endpoints as the AI Ads Builder.
const express = require('express');
const { pool } = require('../db');
const ab = require('../lib/aiBuilder');
const cloud = require('../lib/aiCloud');
const dbx = require('../lib/dropbox');
const store = require('../lib/dropboxStore');
const { jobsWithVideos } = require('./aiBuilder');

const router = express.Router();

// Like ab.catchErrors (a failure answers instead of crashing the app), and an error carrying a 4xx status
// (or a Dropbox problem) answers with its own plain message.
function route(handler) {
  return ab.catchErrors(async (req, res, next) => {
    try {
      await handler(req, res, next);
    } catch (err) {
      if (res.headersSent) throw err;
      if (err.status >= 400 && err.status < 500 && !(err instanceof dbx.DropboxError)) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      if (err instanceof dbx.DropboxError) {
        console.error('ai-cloud dropbox call failed', err.status, err.summary);
        return res.status(502).json({ error: `Dropbox had a problem: ${err.message.replace(/^Dropbox said: /, '')}` });
      }
      throw err;
    }
  });
}

const isAdmin = (req) => req.user && req.user.role === 'admin';
const VIDEO_FILE = /\.(mp4|mov|m4v|mkv|webm|avi)$/i;

async function workerSummary() {
  const m = (await pool.query(
    `SELECT activity, last_seen_at FROM ai_builder_machines WHERE kind = 'cloud' AND revoked_at IS NULL
     ORDER BY last_seen_at DESC NULLS LAST LIMIT 1`
  )).rows[0];
  return { online: Boolean(m) && ab.isOnline(m.last_seen_at), activity: m ? m.activity : null, last_seen_at: m ? m.last_seen_at : null };
}

async function productConcepts(dropId, productCode, assetId = null) {
  return (await pool.query(
    `SELECT s.slot_rank, s.source, s.description, ca.id, ca.concept_name, ca.format, ca.status, ca.angle, ca.execution, ca.hook_variations
       FROM drop_product_plans p
       JOIN drop_product_plan_slots s ON s.plan_id = p.id
       JOIN creative_assets ca ON ca.id = s.fulfilled_by_asset_id
      WHERE p.drop_id = $1 AND p.product_code = $2 AND ca.archived_at IS NULL AND ca.concept_dev_status <> 'killed'
        AND ($3::int IS NULL OR ca.id = $3)
      ORDER BY s.slot_rank`, [dropId, productCode, assetId]
  )).rows;
}

function productKey(req, source) {
  const dropId = ab.positiveId(source.drop_id);
  const productCode = String(source.product_code || '').trim().slice(0, 64);
  if (!dropId || !productCode) throw Object.assign(new Error('Pick a drop product.'), { status: 400 });
  return { dropId, productCode };
}

// ---------- One product: its concepts, Dropbox, the video maker, and the ads made so far ----------
router.get('/product', route(async (req, res) => {
  const { dropId, productCode } = productKey(req, req.query);
  const concepts = (await productConcepts(dropId, productCode)).map((c) => ({
    id: c.id, rank: c.slot_rank, concept_name: c.concept_name, format: c.format, status: c.status,
    proven: c.source === 'proven', hooks: ab.hooksOf(c), type: cloud.formatHint(c.concept_name),
  }));
  const jobs = await jobsWithVideos(`WHERE j.drop_id = $1 AND j.product_code = $2 AND j.runner = 'cloud'`, [dropId, productCode], 30);
  res.json({
    dropbox: { ...(await store.status()), can_connect: isAdmin(req) },
    worker: await workerSummary(),
    concepts,
    jobs,
    max_songs: cloud.MAX_SONGS,
    max_song_mb: Math.floor(cloud.MAX_MUSIC_BYTES / 1024 / 1024),
  });
}));

// ---------- Finding the raw footage ----------
// Week folders in RAW FOOTAGE ("2026 WK48"), newest first. A shoot folder is one with videos in it
// ("rug drop - chop chop box fit tee"); a drop's own folder ("december injection 1.") holds shoots one level down.
let footageCache = null; // { base, at, list }
const FOOTAGE_CACHE_MS = 10 * 60 * 1000;

function shootsInWeek(weekEntry, week, entries) {
  const lower = (p) => p.toLowerCase();
  const folders = new Map();
  const parentOf = (p) => p.slice(0, p.lastIndexOf('/'));
  entries.filter((e) => e['.tag'] === 'folder').forEach((e) => folders.set(lower(e.path_display), { e, direct: 0, total: 0, children: [] }));
  entries.filter((e) => e['.tag'] === 'file' && VIDEO_FILE.test(e.name) && !e.name.startsWith('.')).forEach((f) => {
    let p = lower(parentOf(f.path_display));
    const direct = folders.get(p);
    if (direct) direct.direct += 1;
    while (p.length > lower(weekEntry.path_display).length) {
      const node = folders.get(p);
      if (node) node.total += 1;
      p = parentOf(p);
    }
  });
  folders.forEach((node, p) => {
    const parent = folders.get(parentOf(p));
    if (parent) parent.children.push(node);
  });
  const top = [...folders.entries()].filter(([p]) => parentOf(p) === lower(weekEntry.path_display)).map(([, n]) => n);
  const out = [];
  const add = (node, label, parent = null) => {
    if (node.total) out.push({ path: node.e.path_display, name: node.e.name, parent, week, label, videos: node.total });
  };
  top.forEach((node) => {
    const isShoot = node.direct > 0 || /\s[-–—]|[-–—]\s/.test(node.e.name) || !node.children.length;
    if (isShoot) add(node, `${week.label} › ${node.e.name}`);
    else node.children.forEach((child) => add(child, `${week.label} › ${node.e.name} › ${child.e.name}`, node.e.name));
  });
  return out;
}

async function footageIndex(client, base, refresh) {
  if (!refresh && footageCache && footageCache.base === base && Date.now() - footageCache.at < FOOTAGE_CACHE_MS) return footageCache.list;
  const root = cloud.paths(base).rawFootage;
  let top;
  try {
    top = await client.listFolder(root);
  } catch (err) {
    if (err.status === 409) throw Object.assign(new Error(`Can't find the raw footage folder in Dropbox (${root.replace(base, 'WNDRR')}).`), { status: 409 });
    throw err;
  }
  const weeks = top.filter((e) => e['.tag'] === 'folder').map((e) => ({ e, week: cloud.weekOf(e.name) })).filter((w) => w.week)
    .sort((a, b) => b.week.key - a.week.key).slice(0, cloud.WEEKS_TO_SEARCH);
  const list = [];
  const queue = [...weeks];
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, async () => {
    while (queue.length) {
      const { e, week } = queue.shift();
      list.push(...shootsInWeek(e, week, await client.listFolder(e.path_display, { recursive: true })));
    }
  }));
  footageCache = { base, at: Date.now(), list };
  return list;
}

router.get('/footage', route(async (req, res) => {
  const productName = String(req.query.product_name || '').slice(0, 200);
  const conceptName = String(req.query.concept_name || '').slice(0, 200);
  const { client, base } = await store.connected();
  const list = await footageIndex(client, base, req.query.refresh === '1');
  const ranked = cloud.rankFootage(list, productName, conceptName);
  const videos = new Map(list.map((f) => [f.path, f.videos]));
  res.json({
    folders: ranked.folders.slice(0, 60).map((f) => ({ ...f, videos: videos.get(f.path) || 0 })),
    suggested: ranked.suggested,
    weeks_searched: cloud.WEEKS_TO_SEARCH,
  });
}));

// ---------- Songs (optional) ----------
// The browser sends the file itself; it's saved in Dropbox "AI ADS BUILDER/3. MUSIC" for the video maker.
router.post('/music', express.raw({ type: () => true, limit: cloud.MAX_MUSIC_BYTES }), route(async (req, res) => {
  const name = String(req.query.file_name || '');
  if (!cloud.validMusicName(name)) {
    return res.status(400).json({ error: `Upload a song file (${cloud.MUSIC_EXTENSIONS.join(', ')}), or a video with the song in it.` });
  }
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'That file was empty.' });
  const { client, base } = await store.connected();
  const saved = await client.upload(cloud.musicPath(base, name), req.body);
  res.status(201).json({ path: saved.path_display, name: saved.name });
}));

// ---------- Generate ----------
router.post('/jobs', route(async (req, res) => {
  const b = req.body || {};
  const { dropId, productCode } = productKey(req, b);
  const assetId = ab.positiveId(b.asset_id);
  const concept = assetId ? (await productConcepts(dropId, productCode, assetId))[0] : null;
  if (!concept) return res.status(404).json({ error: "That concept isn't on this product's Creative Production list any more." });
  const productName = dbx.safeName(b.product_name, 200) || productCode;
  const { client, base } = await store.connected();
  const footagePath = typeof b.footage_path === 'string' ? b.footage_path.trim() : '';
  if (!dbx.isInside(footagePath, base) || footagePath.toLowerCase() === base.toLowerCase()) return res.status(400).json({ error: 'Pick the footage folder.' });
  const footage = await client.getMetadata(footagePath);
  if (!footage || footage['.tag'] !== 'folder') return res.status(400).json({ error: "That footage folder isn't in Dropbox any more. Press Look again." });
  const where = cloud.paths(base);
  const musicPaths = (Array.isArray(b.music_paths) ? b.music_paths : []).filter((p) => typeof p === 'string');
  if (musicPaths.length > cloud.MAX_SONGS) return res.status(400).json({ error: `Up to ${cloud.MAX_SONGS} songs.` });
  if (musicPaths.some((p) => !dbx.isInside(p, where.music))) return res.status(400).json({ error: 'Upload the songs again.' });
  const busy = await pool.query(
    `SELECT id FROM ai_builder_jobs WHERE runner = 'cloud' AND status IN ('queued', 'working') AND drop_id = $1 AND product_code = $2
       AND brief->'team_concepts'->0->>'creative_asset_id' = $3`, [dropId, productCode, String(concept.id)]
  );
  if (busy.rows.length) return res.status(409).json({ error: 'Ads for this concept are already being made.' });
  const brief = ab.buildBrief({
    concepts: [{ ...concept, angle: concept.angle || concept.description, product_name: productName }],
    allowNewIdeas: false,
    notes: b.notes,
  });
  brief.cloud = {
    product_name: productName,
    concept_name: concept.concept_name,
    format_hint: cloud.formatHint(concept.concept_name),
    footage_path: footage.path_display,
    music_paths: musicPaths,
    examples_root: where.examples,
    output_root: cloud.outputRoot(base, productName, concept.concept_name),
    videos: 5,
  };
  const job = (await pool.query(
    `INSERT INTO ai_builder_jobs (folder_name, brief, remake, requested_by_user_id, progress, drop_id, product_code, runner)
     VALUES ($1, $2, true, $3, 'Waiting for the cloud video maker', $4, $5, 'cloud') RETURNING id, status, progress, created_at`,
    [footage.name, JSON.stringify(brief), req.user.id, dropId, productCode]
  )).rows[0];
  res.status(201).json({ job });
}));

// ---------- Connecting Dropbox (an admin, once) ----------
function adminOnly(req) {
  if (!isAdmin(req)) throw Object.assign(new Error('Only an admin can connect Dropbox.'), { status: 403 });
}

router.post('/dropbox/start', route(async (req, res) => {
  adminOnly(req);
  const appKey = String((req.body && req.body.app_key) || '').trim();
  if (!dbx.validAppKey(appKey)) return res.status(400).json({ error: "That doesn't look like a Dropbox App key (letters and numbers, from the app's Settings tab)." });
  res.json({ url: await store.startConnect(appKey) });
}));

router.post('/dropbox/finish', route(async (req, res) => {
  adminOnly(req);
  const code = String((req.body && req.body.code) || '').trim();
  if (!code || code.length > 200) return res.status(400).json({ error: 'Paste the code Dropbox showed you.' });
  res.json(await store.finishConnect(code, req.user.id));
}));

router.post('/dropbox/base', route(async (req, res) => {
  adminOnly(req);
  const basePath = String((req.body && req.body.base_path) || '').trim();
  if (!basePath.startsWith('/') || basePath.includes('..')) return res.status(400).json({ error: 'Type the folder path starting with /, e.g. /KOH Industries/WNDRR' });
  footageCache = null;
  res.json(await store.setBase(basePath));
}));

router.delete('/dropbox', route(async (req, res) => {
  adminOnly(req);
  await store.disconnect();
  footageCache = null;
  res.json({ ok: true });
}));

module.exports = { router, shootsInWeek };
