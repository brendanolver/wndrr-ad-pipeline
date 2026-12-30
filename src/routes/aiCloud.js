// Cloud ads maker (v2.0.7): /api/ai-cloud, behind the Editing module.
// Each Creative Production concept on an Upcoming Drops product gets a Generate button: the app finds the
// footage in Dropbox (the concept's own folder, 1. FOOTAGE IN/<DROP>/<STYLE>/<CONCEPT>, which the app makes
// for every drop; else the best shoot in RAW FOOTAGE), takes songs, and queues a job that the cloud video maker (its own
// Railway service, see docs/ai-ads-builder.md) picks up through /api/ai-builder/machine. Videos, picks
// and previews use the same tables and endpoints as the AI Ads Builder.
const express = require('express');
const { pipeline } = require('stream/promises');
const { pool } = require('../db');
const ab = require('../lib/aiBuilder');
const cloud = require('../lib/aiCloud');
const dbx = require('../lib/dropbox');
const store = require('../lib/dropboxStore');
const apparelmagic = require('../lib/apparelmagic');
const { deriveProductCode } = apparelmagic;
const aiLessons = require('../lib/aiLessons');
const conceptTemplates = require('../lib/conceptTemplates'); // v2.5.5: edit templates
const zoomedDrops = require('../lib/zoomedDrops');
const myAds = require('../lib/myAds');
const dropFootage = require('../lib/footageIndex'); // v2.6.8: each drop's footage, looked at once and kept
const productionStatus = require('../lib/productionStatus'); // v2.6.8: Filmed / Edited / Uploaded to Meta follow what really happened
const editChoices = require('../lib/editChoices'); // v2.7.4: the Make Edits window's text and song for each concept
const provenHooks = require('../lib/provenHooks'); // v2.7.7: the hooks of the concept's best-selling past ads
const hookFonts = require('../lib/hookFonts'); // v2.7.8: the hook text fonts the Make Edits window offers
const copyAi = require('../lib/copyAi');
const { jobsWithVideos } = require('./aiBuilder');
const { songsHad } = require('../lib/songsHad'); // v3.1.1: "change the song" never goes back to one the ad has had
const uploadTraining = require('../lib/uploadTraining');
const { takeOf } = require('../lib/freshAd'); // v3.3.0
const regenerate = require('../lib/regenerate'); // v2.8.1: Generate New Version in the View Ads workspace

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
const VIDEO_FILE = cloud.VIDEO_FILE;

async function workerSummary() {
  const m = (await pool.query(
    `SELECT activity, last_seen_at FROM ai_builder_machines WHERE kind = 'cloud' AND revoked_at IS NULL
     ORDER BY last_seen_at DESC NULLS LAST LIMIT 1`
  )).rows[0];
  return { online: Boolean(m) && ab.isOnline(m.last_seen_at), activity: m ? m.activity : null, last_seen_at: m ? m.last_seen_at : null };
}

async function productConcepts(dropId, productCode, assetId = null) {
  return (await pool.query(
    `SELECT s.slot_rank, s.source, s.description, ca.id, ca.concept_name, ca.format, ca.status, ca.angle, ca.execution, ca.hook_variations,
            pw.name AS playbook_name
       FROM drop_product_plans p
       JOIN drop_product_plan_slots s ON s.plan_id = p.id
       JOIN creative_assets ca ON ca.id = s.fulfilled_by_asset_id
       LEFT JOIN proven_winners pw ON pw.id = s.proven_winner_id
      WHERE p.drop_id = $1 AND p.product_code = $2 AND ca.archived_at IS NULL AND ca.concept_dev_status <> 'killed'
        AND ($3::int IS NULL OR ca.id = $3)
      ORDER BY s.slot_rank`, [dropId, productCode, assetId]
  )).rows;
}

// ---------- A drop's folder names ----------
// The drop's folder name: the name Upcoming Drops shows ("December Drop 2" for an unnamed drop). v2.2.5: it follows the drop's
// name, moving the drop's folders when the name changes (lib/dropFolders.js folderFor).
async function dropName(dropId) {
  return require('../lib/dropFolders').folderFor(dropId);
}

// product code -> the name its folders use (its first colourway's style name, the same name the drop page shows
// without ApparelMagic), so the footage folder and the ADS OUT folder always agree.
async function productNames(dropId, db = pool) {
  const names = new Map();
  (await db.query('SELECT style_code, name FROM styles WHERE drop_id = $1 ORDER BY style_code', [dropId])).rows.forEach((s) => {
    const code = deriveProductCode(s.style_code);
    if (!names.has(code) && s.name) names.set(code, s.name);
  });
  return names;
}

// One concept's folders and what's in its footage folder so far (it may not exist yet).
async function conceptFolder(client, base, drop, productName, conceptName) {
  const f = cloud.conceptFolders(base, drop, productName, conceptName);
  let entries = [];
  try {
    entries = await client.listFolder(f.footage, { recursive: true });
  } catch (err) {
    if (err.status !== 409) throw err; // not made yet
  }
  const files = entries.filter((e) => e['.tag'] === 'file' && !e.name.startsWith('.'));
  return {
    path: f.footage,
    label: cloud.shortLabel(base, f.footage),
    out_label: cloud.shortLabel(base, f.out),
    videos: files.filter((e) => VIDEO_FILE.test(e.name)).length,
    songs: files.filter((e) => cloud.SONG_FILE.test(e.name)).map((e) => ({ name: e.name, path: e.path_display })),
  };
}

// The folders were made for these drops in the last few minutes (and with the same concepts): skip Dropbox.
const foldersMade = new Map(); // drop id -> { key, at }
const FOLDERS_FRESH_MS = 10 * 60 * 1000;

function productKey(req, source) {
  const dropId = ab.positiveId(source.drop_id);
  const productCode = String(source.product_code || '').trim().slice(0, 64);
  if (!dropId || !productCode) throw Object.assign(new Error('Pick a drop product.'), { status: 400 });
  return { dropId, productCode };
}

// ---------- v2.6.8: each concept's footage, from the drop's kept Dropbox listing (lib/footageIndex.js) ----------
// The drop's FOOTAGE IN folder, as the folders the app makes are named (the same folder Make my ads looks in).
async function footageRoot(dropId, base) {
  return dbx.joinPath(cloud.paths(base).footageIn, cloud.upperName(await dropName(dropId)));
}
// concepts: [{ id, concept_name, format, product_code? }] -> { checked_at, error, syncing, fresh, concepts: { [asset id]: footage } }.
// No Dropbox call: only the kept listing. A still image needs none ('not_required'); before the first look a video concept is 'checking'.
async function footageOf(dropId, concepts, productCode = null) {
  const st = await store.status();
  const base = st.connected ? st.base_path : null;
  const row = base ? await dropFootage.load(pool, dropId) : null;
  const drop = base ? await dropName(dropId) : null;
  const names = base ? await productNames(dropId) : new Map();
  const out = {};
  concepts.forEach((c) => {
    if (c.format === 'static') { out[c.id] = { status: 'not_required' }; return; }
    if (!base) { out[c.id] = { status: 'unknown' }; return; }
    const code = c.product_code || productCode;
    const folder = cloud.conceptFolders(base, drop, names.get(code) || code, c.concept_name).footage;
    const label = cloud.shortLabel(base, folder);
    if (!row || !row.checked_at) { out[c.id] = { status: 'checking', path: folder, label }; return; }
    out[c.id] = { ...dropFootage.conceptFootage(row.files, folder), path: folder, label };
  });
  return {
    checked_at: row ? row.checked_at : null,
    error: row ? row.error : null,
    syncing: dropFootage.isSyncing(dropId),
    fresh: dropFootage.isFresh(row),
    concepts: out,
  };
}

// Every product concept on the drop with its usable videos (asset id -> videos), for the statuses (lib/productionStatus.js).
async function dropFootageCounts(dropId) {
  const all = (await pool.query(
    `SELECT p.product_code, ca.id, ca.concept_name, ca.format
       FROM drop_product_plans p
       JOIN drop_product_plan_slots s ON s.plan_id = p.id
       JOIN creative_assets ca ON ca.id = s.fulfilled_by_asset_id
      WHERE p.drop_id = $1 AND ca.archived_at IS NULL AND ca.concept_dev_status <> 'killed'`, [dropId]
  )).rows;
  const f = await footageOf(dropId, all);
  return new Map(all.map((c) => [Number(c.id), Number((f.concepts[c.id] || {}).videos) || 0]));
}

// Looks in Dropbox now (one listing of the drop's FOOTAGE IN folder), keeps it, and moves the drop's concepts on to what's really happened.
async function syncFootage(dropId) {
  const { client, base } = await store.connected();
  const fresh = await dropFootage.syncOnce(pool, dropId, { client, root: await footageRoot(dropId, base) });
  let moved = 0;
  try {
    moved = await productionStatus.reconcileDrop(pool, dropId, await dropFootageCounts(dropId));
  } catch (err) {
    console.error(`production status: drop ${dropId} couldn't be brought up to date:`, err.message);
  }
  return { checked_at: fresh.checked_at, files: fresh.file_count, moved };
}

// ---------- One product: its concepts, Dropbox, the video maker, and the ads made so far ----------
// v2.8.1: what the page shows of a set. The edit template, its reference ad, the lessons and the ad a Redo started from are only for the
// video maker (and a few KB each), so they aren't sent to the browser every few seconds.
const BRIEF_FOR_VIDEO_MAKER = ['template', 'reference', 'template_notes', 'template_problem', 'template_when_fits', 'lessons', 'before', 'keep', 'examples_root', 'songs_had', 'style_choices', 'proven_hooks'];
const RESULT_FOR_VIDEO_MAKER = ['engine', 'examples', 'template'];
function forBrowser(job) {
  const out = { ...job };
  if (job.brief && job.brief.cloud) {
    const c = { ...job.brief.cloud };
    BRIEF_FOR_VIDEO_MAKER.forEach((k) => delete c[k]);
    out.brief = { ...job.brief, cloud: c };
  }
  if (job.result) {
    const r = { ...job.result };
    RESULT_FOR_VIDEO_MAKER.forEach((k) => delete r[k]);
    out.result = r;
  }
  return out;
}
// v2.8.1: each ad's version number in its concept: 1 for the first one made, counting every ad (hidden ones too), so the numbers stay put
async function withVersions(dropId, productCode, jobs) {
  const rows = (await pool.query(
    `SELECT v.id, row_number() OVER (PARTITION BY j.brief->'team_concepts'->0->>'creative_asset_id' ORDER BY v.id)::int AS version
       FROM ai_builder_videos v JOIN ai_builder_jobs j ON j.id = v.job_id
      WHERE j.drop_id = $1 AND j.product_code = $2 AND j.runner = 'cloud' AND j.drop_creative_id IS NULL`, [dropId, productCode]
  )).rows;
  const byId = new Map(rows.map((r) => [r.id, r.version]));
  jobs.forEach((j) => (j.videos || []).forEach((v) => { v.version = byId.get(v.id) || null; }));
}

router.get('/product', route(async (req, res) => {
  const { dropId, productCode } = productKey(req, req.query);
  const concepts = (await productConcepts(dropId, productCode)).map((c) => ({
    id: c.id, rank: c.slot_rank, concept_name: c.concept_name, format: c.format, status: c.status,
    proven: c.source === 'proven', hooks: ab.hooksOf(c), type: cloud.formatHint(c.concept_name),
  }));
  // v2.8.1: up to 100 sets (the workspace's library keeps every version), each without the parts of its brief only the video maker reads
  const jobs = (await jobsWithVideos(`WHERE j.drop_id = $1 AND j.product_code = $2 AND j.runner = 'cloud'`, [dropId, productCode], 100)).map(forBrowser);
  await withVersions(dropId, productCode, jobs);
  const who = await myAds.whoOf(pool, req.user.id);
  // v3.1.0: the stills uploaded on a still image concept's row, and where each is up to in Meta
  const stills = await require('../lib/conceptStills').forAssets(pool, concepts.filter((c) => c.format !== 'video').map((c) => c.id));
  res.json({
    dropbox: { ...(await store.status()), can_connect: isAdmin(req) },
    worker: await workerSummary(),
    concepts,
    jobs,
    stills,
    footage: await footageOf(dropId, concepts, productCode), // v2.6.8: each concept's footage, from the kept Dropbox listing
    me: { assignee: who.assignee }, // v2.6.8: for "Assigned to me"
    max_songs: cloud.MAX_SONGS,
    max_song_mb: Math.floor(cloud.MAX_MUSIC_BYTES / 1024 / 1024),
  });
}));

// v2.6.8: look in Dropbox for the drop's footage. The product page asks when what it has is more than a few minutes old (force: Sync now).
router.post('/footage-sync', route(async (req, res) => {
  const dropId = ab.positiveId(req.body && req.body.drop_id);
  if (!dropId) return res.status(400).json({ error: 'Pick a drop.' });
  const row = await dropFootage.load(pool, dropId);
  if (!(req.body && req.body.force) && dropFootage.isFresh(row)) return res.json({ checked_at: row.checked_at, files: row.file_count, fresh: true });
  res.json(await syncFootage(dropId));
}));

// ---------- A drop's folders, made for the team ----------
// 1. FOOTAGE IN/<DROP>/<STYLE>/<CONCEPT> and 2. ADS OUT/<DROP>/<STYLE>/<CONCEPT> for every video concept in the
// drop's plan. The page asks for this whenever a drop product's AI Ads section opens; it's quick when they exist.
router.post('/folders', route(async (req, res) => {
  const dropId = ab.positiveId(req.body && req.body.drop_id);
  if (!dropId) return res.status(400).json({ error: 'Pick a drop.' });
  const drop = await dropName(dropId);
  const { client, base } = await store.connected();
  const names = await productNames(dropId);
  const rows = (await pool.query(
    `SELECT p.product_code, ca.concept_name
       FROM drop_product_plans p
       JOIN drop_product_plan_slots s ON s.plan_id = p.id
       JOIN creative_assets ca ON ca.id = s.fulfilled_by_asset_id
      WHERE p.drop_id = $1 AND ca.format = 'video' AND ca.archived_at IS NULL AND ca.concept_dev_status <> 'killed'
      ORDER BY p.product_code, s.slot_rank`, [dropId]
  )).rows;
  const byProduct = new Map();
  rows.forEach((r) => {
    const name = names.get(r.product_code) || r.product_code;
    if (!byProduct.has(name)) byProduct.set(name, []);
    byProduct.get(name).push(r.concept_name);
  });
  const list = cloud.dropFolderPaths(base, drop, [...byProduct].map(([name, concepts]) => ({ name, concepts })));
  const key = `${base}|${list.join('|')}`;
  const last = foldersMade.get(dropId);
  let created = 0;
  if (!last || last.key !== key || Date.now() - last.at > FOLDERS_FRESH_MS) {
    ({ created } = await client.createFolders(list));
    foldersMade.set(dropId, { key, at: Date.now() });
  }
  const top = cloud.conceptFolders(base, drop, 'x', 'x');
  res.json({
    created,
    folders: list.length,
    footage_root: cloud.shortLabel(base, top.footage.split('/').slice(0, -2).join('/')),
    out_root: cloud.shortLabel(base, top.out.split('/').slice(0, -2).join('/')),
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

// The concept's own folder in 1. FOOTAGE IN comes first (and is the pick once it has videos); the recent shoots
// in RAW FOOTAGE follow, best match first, for footage that never got moved across.
router.get('/footage', route(async (req, res) => {
  let productName = String(req.query.product_name || '').slice(0, 200);
  const conceptName = String(req.query.concept_name || '').slice(0, 200);
  const { client, base } = await store.connected();
  let folder = null;
  const dropId = ab.positiveId(req.query.drop_id);
  const productCode = String(req.query.product_code || '').trim().slice(0, 64);
  if (dropId && productCode && conceptName) {
    const drop = await dropName(dropId);
    productName = (await productNames(dropId)).get(productCode) || productName || productCode;
    folder = await conceptFolder(client, base, drop, productName, conceptName);
  }
  // v2.6.8: quick: the concept's own folder only, when it has footage (the product page already knows it does). The search of RAW FOOTAGE's
  // recent weeks, the slow part, only happens when someone asks to use a different folder.
  if (req.query.quick === '1' && folder && folder.videos) {
    const own = { path: folder.path, name: conceptName, label: folder.label, videos: folder.videos, product_match: true, concept_folder: true };
    return res.json({ folders: [own], suggested: own.path, concept_folder: folder, weeks_searched: cloud.WEEKS_TO_SEARCH, quick: true });
  }
  const list = await footageIndex(client, base, req.query.refresh === '1');
  const ranked = cloud.rankFootage(list, productName, conceptName);
  const videos = new Map(list.map((f) => [f.path, f.videos]));
  const folders = ranked.folders.slice(0, 60).map((f) => ({ ...f, videos: videos.get(f.path) || 0 }));
  const own = folder && folder.videos
    ? { path: folder.path, name: conceptName, label: folder.label, videos: folder.videos, product_match: true, concept_folder: true }
    : null;
  res.json({
    folders: own ? [own, ...folders] : folders,
    suggested: own ? own.path : ranked.suggested,
    concept_folder: folder,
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
// v2.4.1: a product's category, for the zoomed-in rule: the stock system's ("SHORTS"), else the app's own; the name is the last resort.
async function productCategory(dropId, productCode) {
  const styles = (await pool.query(
    `SELECT s.style_code, c.name AS category_name FROM styles s LEFT JOIN categories c ON c.id = s.category_id WHERE s.drop_id = $1 ORDER BY s.style_code`, [dropId]
  )).rows.filter((s) => deriveProductCode(s.style_code) === productCode);
  let category = null;
  if (styles.length && apparelmagic.configured()) {
    try {
      const catalogue = await Promise.race([apparelmagic.getStyleCatalogue(), new Promise((resolve) => setTimeout(() => resolve(null), 8000).unref())]);
      const hit = catalogue && styles.map((s) => catalogue.get(s.style_code)).find((d) => d && d.category);
      if (hit) category = hit.category;
    } catch (e) {
      // the app's own category, or the name, instead
    }
  }
  return { category, appCategory: (styles.find((s) => s.category_name) || {}).category_name || null };
}

// v2.4.1: one product concept's ads, queued for the cloud video maker. Shared by Generate (below) and Make my ads (/mine).
// footage: the Dropbox folder (path_display, name). videos: how many (v2.5.0: always 1).
// Every set carries the lessons that fit its concept, and a Concrete Drop how many of its videos are zoomed in.
async function createProductJob({ dropId, productCode, concept, productName, footage, musicPaths = [], hook = '', notes = '', userId, videos = null, batch = false, songSource = null, usedHooks = null, font = null, look = null, format = null }) {
  const busy = await pool.query(
    `SELECT id FROM ai_builder_jobs WHERE runner = 'cloud' AND status IN ('queued', 'working') AND drop_id = $1 AND product_code = $2
       AND brief->'team_concepts'->0->>'creative_asset_id' = $3`, [dropId, productCode, String(concept.id)]
  );
  if (busy.rows.length) throw Object.assign(new Error('Ads for this concept are already being made.'), { status: 409 });
  const { base } = await store.connected();
  const drop = await dropName(dropId);
  const where = cloud.paths(base);
  const brief = ab.buildBrief({
    concepts: [{ ...concept, angle: concept.angle || concept.description, product_name: productName }],
    allowNewIdeas: false,
    notes,
  });
  // v2.7.5: from the Make Edits window (usedHooks given): the hook entered, then Concept Dev hooks not used yet; blank, the video maker writes them
  if (usedHooks) brief.team_concepts[0].hooks = editChoices.setHooks(brief.team_concepts[0].hooks, hook, usedHooks);
  cloud.withHook(brief.team_concepts[0], hook);
  const count = videos || cloud.videosFor({ musicPaths, hook }); // v2.5.0: always 1; v2.7.5: the window's Variations
  // v2.9.0 (WNDRR, 16 Dec 2026: Ambassador Panel's Concrete Drop "oddly just shows the black one" from 5 to 6s): the bulk Make Edits and Make
  // my ads lists didn't carry the Creative Playbook concept, so their Concrete Drops never found the "Concrete Flat-Lay Drop" edit template
  // and were planned freely (jobs 52-70: the black tee twice in a row, no close-ups). Looked up from the concept's plan slot when it's missing.
  const playbookConcept = String(concept.playbook_name || '').replace(/\s+/g, ' ').trim()
    || String((await conceptTemplates.playbookNameOf(pool, concept.id).catch(() => '')) || '').replace(/\s+/g, ' ').trim() || null;
  const typeOf = productTypeLater(dropId, productCode); // v2.5.9
  const zoom = zoomedDrops.ZOOM_CONCEPT.test(concept.concept_name)
    ? zoomedDrops.zoomFor({ conceptName: concept.concept_name, ...(await productCategory(dropId, productCode)), productName, videos: count })
    : null;
  brief.cloud = {
    product_name: productName,
    concept_name: concept.concept_name,
    format_hint: cloud.formatHint(concept.concept_name),
    footage_path: footage.path_display,
    music_paths: musicPaths,
    ...(songSource ? { song_source: songSource } : {}), // v2.7.4: a library song picked in the Make Edits window ({ library: id }), which the video maker uses as a Redo's own song
    examples_root: where.examples,
    output_root: cloud.outputRoot(base, productName, concept.concept_name, drop),
    videos: count,
    hook: hook || null,
    ...(font ? { text_font: font.id, text_weight: font.weight } : {}), // v2.7.8: the font picked in the Make Edits window (lib/hookFonts.js)
    ...(look && look.color ? { text_color: look.color } : {}), // v2.7.9: and the hook's colour and size
    ...(look && look.size ? { text_size: look.size } : {}),
    lessons: await aiLessons.loadFor(pool, concept.concept_name), // v2.4.1: what the AI has learnt from the team's feedback
    ...(playbookConcept ? { playbook_concept: playbookConcept } : {}), // v2.5.7: the Creative Playbook concept it was planned from
    ...(await templateFor({ concept_name: concept.concept_name, playbook_concept: playbookConcept, product_name: productName }, null, typeOf, null, format)), // v2.5.5: edited like the team's reference ad (lib/conceptTemplates.js); v2.5.9: its product type's own example when it has one
    ...(zoom ? { zoom } : {}), // v2.4.1: { group, zoomed, videos }: how many are the zoomed-in version (lib/zoomedDrops.js)
    ...(batch ? { batch: true } : {}),
  };
  if (typeOf.found) brief.cloud.product_type = typeOf.found; // v2.5.9: so Redo and Song & hook copy the same example
  return insertUnlessBusy({ dropId, productCode, assetId: concept.id }, (db) => db.query(
    `INSERT INTO ai_builder_jobs (folder_name, brief, remake, requested_by_user_id, progress, drop_id, product_code, runner)
     VALUES ($1, $2, true, $3, 'Waiting for the cloud video maker', $4, $5, 'cloud') RETURNING id, status, progress, created_at`,
    [footage.name, JSON.stringify(brief), userId, dropId, productCode]
  ));
}

// v2.6.8 (WNDRR: "prevent duplicate editing jobs from being created accidentally"): a product concept's job is added only while nothing for
// it is being made, checked and added under one lock per concept, so two presses at once (Make edits and Make ads together, two people)
// make one set, not two. insert(db) runs the INSERT on the locked connection and returns its result.
const JOB_LOCK = 815268;
async function insertUnlessBusy({ dropId, productCode, assetId }, insert) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1, $2)', [JOB_LOCK, Number(assetId)]);
    const busy = await client.query(
      `SELECT id FROM ai_builder_jobs WHERE runner = 'cloud' AND status IN ('queued', 'working') AND drop_id = $1 AND product_code = $2
         AND brief->'team_concepts'->0->>'creative_asset_id' = $3`, [dropId, productCode, String(assetId)]
    );
    if (busy.rows.length) throw Object.assign(new Error('Ads for this concept are already being made.'), { status: 409 });
    const row = (await insert(client)).rows[0];
    await client.query('COMMIT');
    return row;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

router.post('/jobs', route(async (req, res) => {
  const b = req.body || {};
  const { dropId, productCode } = productKey(req, b);
  const assetId = ab.positiveId(b.asset_id);
  const concept = assetId ? (await productConcepts(dropId, productCode, assetId))[0] : null;
  if (!concept) return res.status(404).json({ error: "That concept isn't on this product's Creative Production list any more." });
  const productName = (await productNames(dropId)).get(productCode) || dbx.safeName(b.product_name, 200) || productCode;
  const { client, base } = await store.connected();
  const footagePath = typeof b.footage_path === 'string' ? b.footage_path.trim() : '';
  if (!dbx.isInside(footagePath, base) || footagePath.toLowerCase() === base.toLowerCase()) return res.status(400).json({ error: 'Pick the footage folder.' });
  const footage = await client.getMetadata(footagePath);
  if (!footage || footage['.tag'] !== 'folder') return res.status(400).json({ error: "That footage folder isn't in Dropbox any more. Press Look again." });
  const where = cloud.paths(base);
  const musicPaths = (Array.isArray(b.music_paths) ? b.music_paths : []).filter((p) => typeof p === 'string');
  if (musicPaths.length > cloud.MAX_SONGS) return res.status(400).json({ error: `Up to ${cloud.MAX_SONGS} songs.` });
  if (musicPaths.some((p) => !dbx.isInside(p, where.music))) return res.status(400).json({ error: 'Upload the songs again.' });
  // songs dropped in beside the footage count too (after any uploaded here)
  const beside = (await client.listFolder(footage.path_display, { recursive: true }))
    .filter((e) => e['.tag'] === 'file' && cloud.SONG_FILE.test(e.name) && !e.name.startsWith('.'))
    .map((e) => e.path_display).sort();
  beside.forEach((p) => { if (musicPaths.length < cloud.MAX_SONGS && !musicPaths.includes(p)) musicPaths.push(p); });
  const job = await createProductJob({
    dropId, productCode, concept, productName, footage, musicPaths, hook: cloud.cleanHook(b.hook), notes: b.notes, userId: req.user.id,
  });
  res.status(201).json({ job });
}));

// v2.5.0: before an ad is made again (Make again with changes, or Song & hook): its run is finished, the concept is still there, nothing
// for it is being made, and the footage folder is still in Dropbox. Returns { status, error } or null.
async function makeAgainProblem(prev) {
  if (prev.status === 'queued' || prev.status === 'working') return { status: 409, error: 'These ads are still being made.' };
  let busy;
  const uploadSet = ab.positiveId(prev.brief.cloud.upload_set);
  if (uploadSet) { // v3.1.0: clips uploaded on the AI Ads Builder page: no drop, product or concept row to check
    busy = await pool.query(`SELECT id FROM ai_builder_jobs WHERE runner = 'cloud' AND status IN ('queued', 'working') AND brief->'cloud'->>'upload_set' = $1
         AND COALESCE((brief->'cloud'->>'take')::int, 1) = $2`, [String(uploadSet), takeOf(prev.brief.cloud)]); // v3.3.0: Video 2 can be changed while Video 1 is made
  } else if (prev.drop_creative_id) {
    const c = (await pool.query('SELECT id, format FROM drop_creatives WHERE id = $1', [prev.drop_creative_id])).rows[0];
    if (!c) return { status: 404, error: "That concept isn't on the drop any more." };
    if (c.format === 'static') return { status: 400, error: 'This one is a still image, so there are no videos to make.' };
    busy = await pool.query(`SELECT id FROM ai_builder_jobs WHERE drop_creative_id = $1 AND status IN ('queued', 'working')`, [c.id]);
  } else {
    const assetId = ab.positiveId(prev.brief.team_concepts && prev.brief.team_concepts[0] && prev.brief.team_concepts[0].creative_asset_id);
    const concept = assetId && prev.drop_id && prev.product_code ? (await productConcepts(prev.drop_id, prev.product_code, assetId))[0] : null;
    if (!concept) return { status: 404, error: "That concept isn't on this product's Creative Production list any more." };
    busy = await pool.query(
      `SELECT id FROM ai_builder_jobs WHERE runner = 'cloud' AND status IN ('queued', 'working') AND drop_id = $1 AND product_code = $2
         AND brief->'team_concepts'->0->>'creative_asset_id' = $3`, [prev.drop_id, prev.product_code, String(concept.id)]);
  }
  if (busy.rows.length) return { status: 409, error: uploadSet ? 'An ad from these clips is already being made.' : 'Ads for this concept are already being made.' };
  const { client } = await store.connected();
  const footage = await client.getMetadata(prev.brief.cloud.footage_path);
  if (!footage || footage['.tag'] !== 'folder') {
    return { status: 400, error: uploadSet ? "Those clips aren't in Dropbox any more. Upload them again." : "That footage folder isn't in Dropbox any more. Use Make ads to pick the footage again." };
  }
  return null;
}

// v2.5.5: a product concept's edit template as it is now (a whole drop ad never has one).
// v2.5.7: under the Creative Playbook concept it was planned from, then its own name (lib/conceptTemplates.js forConcept). assetId: the
// drop's concept, for jobs made before v2.5.7 (no playbook_concept in their brief).
// v2.5.9: productType: the product's type (BOX FIT TEES...) or a function that finds it, for a template with an example per product type.
// v3.0.2: a Concrete Drop carries both its formats (lib/conceptTemplates.js formatsFor); usedFormat: the one the earlier ad of a Redo, Song &
// hook or Try again was made as (its job's result.template.format), so it stays that format.
// The format fields start empty, so an earlier job's (spread in first) never outlive the templates as they are now.
const NO_FORMATS = { template_other: undefined, template_format: undefined, template_concept: undefined, template_filmed: undefined, format_picked: undefined };
// v3.0.3: pickedFormat, Concrete Drop's version picked in the Make Edits window ('drop' or 'zoom'): only that one is sent, and the job keeps
// the pick (format_picked), so its Redo, Song & hook and Try again (c is the earlier job's brief.cloud) stay that version without a check
const templateFor = async (c, assetId = null, productType = null, usedFormat = null, pickedFormat = null) => {
  if (!(c && c.concept_name && !c.whole_drop)) return {};
  const picked = conceptTemplates.pickedFormatOf(pickedFormat || c.format_picked);
  const found = await conceptTemplates.forConcept(pool, { conceptName: c.concept_name, playbookName: c.playbook_concept, assetId, productType, productName: c.product_name || null, usedFormat, pickedFormat: picked });
  return { ...NO_FORMATS, ...found, ...(picked && found.template_format ? { format_picked: picked === conceptTemplates.ZOOM_NAME ? 'zoom' : 'drop' } : {}) };
};
const assetOf = (job) => ((job && job.brief && job.brief.team_concepts) || [])[0]?.creative_asset_id || null;
const formatOfJob = (job) => (job && job.result && job.result.template && typeof job.result.template.format === 'string' ? job.result.template.format : null);
// v2.5.9: a product's type, as Send to Meta and the concept swaps see it, found only when it's asked for (it can ask the stock system), and
// once. fn.found: what was found. null when it can't be told.
function productTypeLater(dropId, productCode) {
  let found = null;
  const fn = () => {
    if (!found) {
      found = (async () => {
        if (!dropId || !productCode) return null;
        try {
          const { productInfo } = require('./aiMeta');
          return require('../lib/conceptSwaps').cleanType((await productInfo(dropId, productCode)).productType) || null;
        } catch (e) {
          return null;
        }
      })().then((t) => { fn.found = t; return t; });
    }
    return found;
  };
  fn.found = null;
  return fn;
}
// an earlier job's product type: kept in its brief (v2.5.9), or found
// v3.1.1: an uploaded ad has no product behind it, so its type comes from the name typed (lib/uploadTraining.js)
const typeOfJob = (prev) => prev.brief.cloud.product_type
  || (prev.brief.cloud.upload_set ? () => uploadTraining.typeOf(prev.brief.cloud.product_name) : productTypeLater(prev.drop_id, prev.product_code));

// A song's own name, without the date it was saved under in the songs folder
const songFileName = (p) => p.split('/').pop().replace(/^\d{4}-\d{2}-\d{2}\s+/, '');

// ---------- v2.1.6: Make again with changes ----------
// Not happy with a run? The team types what to change; the same footage folder and songs are made again, with the feedback for the AI
// (cloud.feedbackNotes). Works for product concepts and Overall Drop Creative alike. The earlier ads stay where they are.
router.post('/redo', route(async (req, res) => {
  const b = req.body || {};
  const jobId = ab.positiveId(b.job_id);
  const feedback = cloud.cleanFeedback(b.feedback);
  if (!jobId) return res.status(400).json({ error: 'Pick the ads to make again.' });
  if (!feedback) return res.status(400).json({ error: 'Say what to change first.' });
  const prev = (await jobsWithVideos(`WHERE j.id = $1 AND j.runner = 'cloud'`, [jobId], 1))[0];
  if (!prev || !prev.brief || !prev.brief.cloud || !prev.brief.cloud.footage_path) return res.status(404).json({ error: "Those ads aren't there any more." });
  // v3.1.1 (Edit ads on the AI Ads Builder page sends everything written for an ad together): a new hook line and/or song with the note
  const musicPath = typeof b.music_path === 'string' ? b.music_path.trim() : '';
  if (musicPath && !dbx.isInside(musicPath, cloud.paths((await store.connected()).base).music)) return res.status(400).json({ error: 'Upload the song again.' });
  const problem = await makeAgainProblem(prev);
  if (problem) return res.status(problem.status).json({ error: problem.error });
  // v2.5.0: redoing an ad made with Song & hook plans it afresh (not the same clips again), with that ad's song
  const { keep, remake: _remake, before: _before, template: _t, reference: _r, template_notes: _n, template_problem: _p, template_when_fits: _w, ...earlier } = prev.brief.cloud;
  const songSource = keep && keep.song && !(earlier.music_paths || []).length ? keep.song : null;
  // v2.5.4: the ad(s) the note is about, so the video maker changes them instead of starting again (lib/aiCloud.js beforeFor)
  const shown = (await pool.query(
    'SELECT id, hook, song, seconds, file_path, recipe, hidden_at FROM ai_builder_videos WHERE job_id = $1 ORDER BY video_number, id', [prev.id])).rows;
  const before = cloud.beforeFor(prev, shown);
  const originalNotes = cloud.originalNotesOf(prev.brief);
  const typed = cloud.cleanHook(b.hook);
  const newHook = typed && !shown.some((v) => !v.hidden_at && cloud.cleanHook(v.hook).toLowerCase() === typed.toLowerCase()) ? typed : '';
  const team = (prev.brief.team_concepts || []).map((c) => ({ ...c, hooks: [...(c.hooks || [])] }));
  if (team[0]) cloud.withHook(team[0], newHook);
  if (musicPath) delete earlier.song_source; // the new song, not the one it had
  const brief = {
    ...prev.brief,
    team_concepts: team,
    notes: cloud.feedbackNotes(feedback, prev.videos.map((v) => v.hook), originalNotes),
    cloud: {
      ...earlier,
      ...(musicPath ? { music_paths: [musicPath] } : songSource ? { song_source: songSource } : {}),
      ...(newHook ? { hook: newHook } : {}),
      videos: cloud.videosFor(), // v2.5.0: 1, even when the ads being redone were a set of 5
      feedback: {
        text: feedback,
        from_job_id: prev.id,
        ...(newHook ? { new_hook: newHook } : {}),
        ...(musicPath ? { new_song: songFileName(musicPath) } : {}),
      },
      songs_had: await songsHad(pool, prev.id), // v3.1.1
      history: cloud.redoHistory(prev.brief.cloud), // v2.5.4: the notes before this one, oldest first
      original_notes: originalNotes,
      ...(before ? { before } : {}),
      lessons: await aiLessons.loadFor(pool, prev.brief.cloud.concept_name), // v2.4.1: the lessons as they are now
      ...(await templateFor(prev.brief.cloud, assetOf(prev), typeOfJob(prev), formatOfJob(prev))), // v2.5.5: the edit template as it is now
    },
  };
  const job = (await pool.query(
    `INSERT INTO ai_builder_jobs (folder_name, brief, remake, requested_by_user_id, progress, drop_id, product_code, runner, drop_creative_id)
     VALUES ($1, $2, true, $3, 'Waiting for the cloud video maker', $4, $5, 'cloud', $6) RETURNING id, status, progress, created_at`,
    [prev.folder_name, JSON.stringify(brief), req.user.id, prev.drop_id, prev.product_code, prev.drop_creative_id || null]
  )).rows[0];
  res.status(201).json({ job });
  // v2.4.1: the AI learns from the feedback for every ad after this one (in the background; a failure only costs this lesson).
  // v2.5.4: only what the note means for every ad; it sees the earlier notes on this ad (lib/aiLessons.js)
  learnFrom({ feedback, history: brief.cloud.history, conceptName: prev.brief.cloud.concept_name, productName: prev.brief.cloud.product_name, jobId: job.id, userId: req.user.id });
}));

// ---------- v2.5.0: Song & hook ----------
// WNDRR (10 Dec 2026): "if there is no song and hook initially added, lets also have a spot where you can add it in after the video is made".
// One ad is made again with the song uploaded and/or the hook line typed. With its recipe (ads made from v2.5.0) it keeps the same clips in
// the same order, text style and pace, the cuts landing on the new song's beat, and nothing is planned again (no Claude cost). Without one
// (an older ad) it's planned again from the same footage, with that song and hook line. The earlier ad stays where it is.
router.post('/remake', route(async (req, res) => {
  const b = req.body || {};
  const videoId = ab.positiveId(b.video_id);
  if (!videoId) return res.status(400).json({ error: 'Pick the ad first.' });
  const v = (await pool.query('SELECT id, job_id, hook, song, video_number, recipe FROM ai_builder_videos WHERE id = $1', [videoId])).rows[0];
  const prev = v ? (await jobsWithVideos(`WHERE j.id = $1 AND j.runner = 'cloud'`, [v.job_id], 1))[0] : null;
  if (!prev || !prev.brief || !prev.brief.cloud || !prev.brief.cloud.footage_path) return res.status(404).json({ error: "That ad isn't there any more." });
  const hook = cloud.cleanHook(b.hook);
  const musicPath = typeof b.music_path === 'string' ? b.music_path.trim() : '';
  const newHook = Boolean(hook) && hook.toLowerCase() !== cloud.cleanHook(v.hook).toLowerCase();
  if (!musicPath && !newHook) return res.status(400).json({ error: 'Type a new hook line or upload a song first.' });
  const { base } = await store.connected();
  if (musicPath && !dbx.isInside(musicPath, cloud.paths(base).music)) return res.status(400).json({ error: 'Upload the song again.' });
  const problem = await makeAgainProblem(prev);
  if (problem) return res.status(problem.status).json({ error: problem.error });
  const keep = cloud.keepFrom(v.recipe, prev.result && prev.result.engine);
  const useHook = hook || cloud.cleanHook(v.hook);
  const team = (prev.brief.team_concepts || []).map((c) => ({ ...c, hooks: [...(c.hooks || [])] }));
  if (team[0]) cloud.withHook(team[0], useHook);
  const { feedback, keep: _oldKeep, remake: _oldRemake, before: _oldBefore, history: _oldHistory, template: _t, reference: _r, template_notes: _n, template_problem: _p, template_when_fits: _w, ...earlier } = prev.brief.cloud; // v2.5.4: not a Redo
  const brief = {
    ...prev.brief,
    team_concepts: team,
    cloud: {
      ...earlier,
      videos: 1,
      hook: useHook || null,
      // the new song; else (same clips) the ad's own song, which the video maker finds from the recipe; else the songs it had
      music_paths: musicPath ? [musicPath] : keep ? [] : (earlier.music_paths || []),
      ...(keep ? { keep } : {}),
      remake: { from_job_id: prev.id, from_video_id: v.id, video_number: v.video_number, new_song: musicPath ? songFileName(musicPath) : null, new_hook: newHook ? hook : null, same_clips: Boolean(keep) },
      lessons: await aiLessons.loadFor(pool, earlier.concept_name),
      ...(await templateFor(prev.brief.cloud, assetOf(prev), typeOfJob(prev), formatOfJob(prev))), // v2.5.5: the edit template as it is now (its song, and the shots when it's planned again)
    },
  };
  const job = (await pool.query(
    `INSERT INTO ai_builder_jobs (folder_name, brief, remake, requested_by_user_id, progress, drop_id, product_code, runner, drop_creative_id)
     VALUES ($1, $2, true, $3, 'Waiting for the cloud video maker', $4, $5, 'cloud', $6) RETURNING id, status, progress, created_at`,
    [prev.folder_name, JSON.stringify(brief), req.user.id, prev.drop_id, prev.product_code, prev.drop_creative_id || null]
  )).rows[0];
  res.status(201).json({ job, same_clips: Boolean(keep) });
}));

// ---------- v2.8.1: Generate New Version (the View Ads workspace) ----------
// WNDRR (15 Dec 2026): "When generating a new version, use the selected ad as the starting point rather than starting the entire concept
// from scratch. Any settings that have not been changed should remain the same." One ad, its hook, font and weight, song and editing
// instructions as the workspace has them, and 1 to 5 versions. lib/regenerate.js works out the new set; the ad itself is never touched.
router.post('/regenerate', route(async (req, res) => {
  const b = req.body || {};
  const videoId = ab.positiveId(b.video_id);
  if (!videoId) return res.status(400).json({ error: 'Pick the ad first.' });
  const v = (await pool.query(
    'SELECT id, job_id, hook, song, seconds, video_number, recipe, file_path, hidden_at FROM ai_builder_videos WHERE id = $1', [videoId])).rows[0];
  const prev = v ? (await jobsWithVideos(`WHERE j.id = $1 AND j.runner = 'cloud'`, [v.job_id], 1))[0] : null;
  if (!prev || !prev.brief || !prev.brief.cloud || !prev.brief.cloud.footage_path || prev.drop_creative_id || !prev.drop_id) {
    return res.status(404).json({ error: "That ad isn't there any more." });
  }
  const assetId = ab.positiveId(assetOf(prev));
  const { base } = await store.connected();
  // the song, checked as the Make Edits window's are: a song in the concept's own footage folder, one uploaded to the songs folder, a
  // library song, the example ad's, or (keep) the ad's own
  const m = b.music && typeof b.music === 'object' ? b.music : { kind: 'keep' };
  const keepSong = !m.kind || m.kind === 'keep';
  const footagePath = prev.brief.cloud.footage_path;
  const folderSongs = m.kind === 'folder' && typeof m.path === 'string' && dbx.isInside(m.path, footagePath) && cloud.SONG_FILE.test(m.path) ? [m.path] : [];
  const choice = editChoices.readChoice(
    { hook: b.hook, font: b.font, weight: b.weight, position: b.position, variations: b.variations, song: keepSong ? { kind: 'example' } : m },
    { folderSongs, musicRoot: cloud.paths(base).music, isInside: dbx.isInside },
  );
  const instructions = cloud.cleanFeedback(b.instructions);
  const problem = await makeAgainProblem(prev);
  if (problem) return res.status(problem.status).json({ error: problem.error });
  const concept = (await productConcepts(prev.drop_id, prev.product_code, assetId))[0];
  const used = (await usedOf(prev.drop_id, prev.product_code, [assetId])).get(String(assetId));
  const lib = choice.songSource && choice.songSource.library ? editChoices.librarySong(choice.songSource.library) : null;
  const songName = keepSong ? null : choice.musicPaths.length ? choice.musicPaths[0].split('/').pop().replace(/^\d{4}-\d{2}-\d{2}\s+/, '') : lib ? `Song ${lib.id}` : null;
  const plan = regenerate.planFor({
    prev, video: v, choice, keepSong, instructions, songName,
    conceptHooks: concept ? ab.hooksOf(concept) : [], usedHooks: used ? used.hooks : [],
  });
  plan.brief.cloud.lessons = await aiLessons.loadFor(pool, prev.brief.cloud.concept_name);
  if (instructions) plan.brief.cloud.songs_had = await songsHad(pool, prev.id); // v3.1.1
  Object.assign(plan.brief.cloud, await templateFor(prev.brief.cloud, assetOf(prev), typeOfJob(prev), formatOfJob(prev))); // the edit template as it is now
  // one set per concept at a time, under the same lock as Make Edits, so two presses make one
  const job = await insertUnlessBusy({ dropId: prev.drop_id, productCode: prev.product_code, assetId }, (db) => db.query(
    `INSERT INTO ai_builder_jobs (folder_name, brief, remake, requested_by_user_id, progress, drop_id, product_code, runner)
     VALUES ($1, $2, true, $3, 'Waiting for the cloud video maker', $4, $5, 'cloud') RETURNING id, status, progress, created_at`,
    [prev.folder_name, JSON.stringify(plan.brief), req.user.id, prev.drop_id, prev.product_code]
  ));
  res.status(201).json({ job, mode: plan.mode, versions: plan.brief.cloud.videos, changes: plan.changes });
  // the AI learns from editing instructions, as from Make again with changes
  if (plan.learn) learnFrom({ feedback: instructions, history: plan.brief.cloud.history, conceptName: prev.brief.cloud.concept_name, productName: prev.brief.cloud.product_name, jobId: job.id, userId: req.user.id });
}));

// v2.8.1: Download on the workspace: the ad itself (the full-size file in Dropbox), not the small preview the app plays.
// ?check=1 first (the page asks whether it's there, so a missing file is a message, not a broken download), then the file.
router.get('/videos/:id/download', route(async (req, res) => {
  const id = ab.positiveId(req.params.id);
  const v = id ? (await pool.query(
    `SELECT v.file_path, j.runner, j.brief FROM ai_builder_videos v JOIN ai_builder_jobs j ON j.id = v.job_id WHERE v.id = $1 AND j.runner = 'cloud'`, [id])).rows[0] : null;
  if (!v || !v.file_path) return res.status(404).json({ error: "That ad isn't there any more." });
  const { client, base } = await store.connected();
  // v3.1.0: the saved path is inside the job's own output folder ("Run 105 - …/v1_….mp4"), as Send to Meta reads it. It was read as a full
  // path before, so every download said the ad wasn't in the WNDRR Dropbox folder.
  const filePath = require('../lib/aiMeta').videoDropboxPath(v, v, base);
  if (!filePath || !dbx.isInside(filePath, base)) return res.status(404).json({ error: "That ad isn't in the WNDRR Dropbox folder." });
  const name = filePath.split('/').pop().replace(/["\r\n\\/]/g, '') || `ad-${id}.mp4`;
  if (req.query.check) {
    const meta = await client.getMetadata(filePath);
    if (!meta || meta['.tag'] !== 'file') return res.status(404).json({ error: `${name} isn't in Dropbox any more (it may have been moved or renamed).` });
    return res.json({ name, size: meta.size || null });
  }
  const file = await client.openDownload(filePath);
  res.set('Content-Disposition', `attachment; filename="${name.replace(/[^\x20-\x7E]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`);
  res.set('Cache-Control', 'private, no-store');
  res.type(/\.mov$/i.test(name) ? 'video/quicktime' : 'video/mp4');
  if (file.size) res.set('Content-Length', String(file.size));
  await pipeline(file.stream, res);
}));

// v3.1.1: one note at a time. Edit ads can send ten together, and each one is read against the lessons the one before it left (side by side,
// they'd write the same lesson ten times). One that takes over 2 minutes stops holding the others up.
let learning = Promise.resolve();
function learnFrom(args) {
  learning = learning.then(() => {
    let timer;
    const learnt = aiLessons.learn(pool, { ...args, call: require('../lib/copyAi').callModel })
      .then((r) => { if (r.added || r.changed || r.removed) console.log(`AI lessons from job ${args.jobId}: ${r.added} added, ${r.changed} changed, ${r.removed || 0} removed`); })
      .catch((err) => console.error(`AI lessons: couldn't learn from job ${args.jobId}:`, err.code || '', err.message))
      .finally(() => clearTimeout(timer));
    return Promise.race([learnt, new Promise((resolve) => { timer = setTimeout(resolve, 120000); })]);
  }).catch((err) => console.error('AI lessons:', err.message));
}

// ---------- v2.4.1: Make my ads ----------
// Every video concept on a drop that's assigned to the signed-in person (their Assigned To name, Settings › Users), product concepts and
// Overall Drop Creative alike. GET lists them (with ?footage=1 it also looks in each one's FOOTAGE IN folder); POST makes 1 ad for each one
// that has footage and no ads yet. See lib/myAds.js.
// v2.4.2: assignee null = every video concept on the drop (Make all ads)
async function myConcepts(dropId, assignee) {
  const product = (await pool.query(
    `SELECT p.product_code, s.slot_rank, s.source, s.description, ca.id, ca.concept_name, ca.format, ca.status, ca.angle, ca.execution, ca.hook_variations,
            pw.name AS playbook_name
       FROM drop_product_plans p
       JOIN drop_product_plan_slots s ON s.plan_id = p.id
       JOIN creative_assets ca ON ca.id = s.fulfilled_by_asset_id
       LEFT JOIN proven_winners pw ON pw.id = s.proven_winner_id
      WHERE p.drop_id = $1 AND ca.format = 'video' AND ca.archived_at IS NULL AND ca.concept_dev_status <> 'killed'
        AND ($2::text IS NULL OR lower(btrim(ca.concept_assignee)) = lower(btrim($2::text)))
      ORDER BY p.product_code, s.slot_rank`, [dropId, assignee]
  )).rows;
  const dk = require('../lib/dropConcepts');
  const all = (await pool.query(`SELECT c.*, ${dk.startedSql('c')} AS started FROM drop_creatives c WHERE c.drop_id = $1 ORDER BY c.sort_order, c.id`, [dropId])).rows;
  const shown = dk.shown((await require('../lib/dropFolders').productCodes(dropId)).length, all.filter((c) => c.started).length);
  const whole = shown ? all.filter((c) => c.format !== 'static' && (assignee == null || String(c.assignee || '').trim().toLowerCase() === assignee.trim().toLowerCase())) : [];
  // the ads made so far: a set being made, or a finished one with ads nobody hid
  const jobs = (await pool.query(
    `SELECT j.status, j.drop_creative_id, j.product_code, j.brief->'team_concepts'->0->>'creative_asset_id' AS asset_id,
            (SELECT count(*)::int FROM ai_builder_videos v WHERE v.job_id = j.id AND v.hidden_at IS NULL) AS shown
       FROM ai_builder_jobs j WHERE j.drop_id = $1 AND j.runner = 'cloud' AND j.status IN ('queued', 'working', 'done')`, [dropId]
  )).rows;
  const names = await productNames(dropId);
  const sum = (list) => ({ busy: list.some((j) => j.status !== 'done'), adsShown: list.filter((j) => j.status === 'done').reduce((n, j) => n + j.shown, 0) });
  return [
    ...product.map((c) => ({
      key: `p${c.id}`, kind: 'product', concept: c, product_code: c.product_code, product_name: names.get(c.product_code) || c.product_code, concept_name: c.concept_name,
      ...sum(jobs.filter((j) => !j.drop_creative_id && j.product_code === c.product_code && j.asset_id === String(c.id))),
    })),
    ...whole.map((c) => ({
      key: `d${c.id}`, kind: 'whole_drop', creative: c, product_name: 'Overall Drop Creative', concept_name: c.concept_name,
      ...sum(jobs.filter((j) => j.drop_creative_id === c.id)),
    })),
  ];
}

// How many videos are in each concept's own FOOTAGE IN folder. v2.4.2: one Dropbox listing of the drop's whole FOOTAGE IN folder, however
// many concepts (Make all ads can be every concept on the drop); a folder that isn't there yet has none.
async function withFootage(dropId, items) {
  const { client, base } = await store.connected();
  const drop = await dropName(dropId);
  const dc = require('../lib/dropCreatives');
  const root = dbx.joinPath(cloud.paths(base).footageIn, cloud.upperName(drop));
  let entries = [];
  try {
    entries = await client.listFolder(root, { recursive: true });
  } catch (err) {
    if (err.status !== 409) throw err; // the drop's folder isn't made yet
  }
  // v2.6.8: the product pages get this listing too (the Footage column), instead of looking again
  await dropFootage.save(pool, dropId, root, entries).catch((err) => console.error('footage index: not kept:', err.message));
  const files = { videoFile: VIDEO_FILE, songFile: cloud.SONG_FILE };
  items.forEach((it) => {
    const folder = it.kind === 'product'
      ? cloud.conceptFolders(base, drop, it.product_name, it.concept_name).footage
      : dc.folders(base, drop, it.concept_name, cloud.FOLDERS).footage;
    const f = myAds.footageIn(entries, folder, files);
    Object.assign(it, { footage_path: folder, footage_label: cloud.shortLabel(base, folder), footage_videos: f.videos, songs: it.kind === 'product' ? f.songs.map((x) => x.path) : [] });
  });
  return items;
}

const forPage = (it) => ({
  key: it.key, kind: it.kind, product_code: it.product_code || null, product_name: it.product_name, concept_name: it.concept_name,
  status: it.footage_videos === undefined && !it.busy && !it.adsShown ? null : myAds.statusOf({ footageVideos: it.footage_videos, busy: it.busy, adsShown: it.adsShown }),
  footage_videos: it.footage_videos === undefined ? null : it.footage_videos,
  footage_label: it.footage_label || null,
});

// v2.5.3: the ads this person started that are still being made, or finished in the last 2 hours, so the app can pop up a
// notification on their screen when they're ready (public/adsNotify.js). Both video makers (cloud and Mac).
router.get('/my-jobs', route(async (req, res) => {
  const jobs = (await pool.query(
    `SELECT j.id, j.status, j.runner, j.drop_id, j.product_code, j.drop_creative_id, j.folder_name, j.finished_at,
            left(j.error, 200) AS error,
            j.brief->'cloud'->>'concept_name' AS concept_name, j.brief->'cloud'->>'product_name' AS product_name,
            j.brief->'cloud'->>'upload_set' AS upload_set,
            (SELECT count(*)::int FROM ai_builder_videos v WHERE v.job_id = j.id) AS videos
       FROM ai_builder_jobs j
      WHERE j.requested_by_user_id = $1
        AND (j.status IN ('queued', 'working') OR j.finished_at > now() - interval '2 hours')
      ORDER BY j.id DESC
      LIMIT 50`, [req.user.id]
  )).rows;
  res.json({ jobs });
}));

router.get('/mine', route(async (req, res) => {
  const dropId = ab.positiveId(req.query.drop_id);
  if (!dropId) return res.status(400).json({ error: 'Pick a drop.' });
  const who = await myAds.whoOf(pool, req.user.id);
  if (!who.all && !who.assignee) return res.json({ assignee: null, all: false, items: [], videos_each: myAds.VIDEOS_EACH });
  let items = await myConcepts(dropId, who.all ? null : who.assignee);
  if (req.query.footage === '1' && items.length) items = await withFootage(dropId, items);
  res.json({ assignee: who.assignee, all: who.all, items: items.map(forPage), videos_each: myAds.VIDEOS_EACH, worker: req.query.footage === '1' ? await workerSummary() : null });
}));

router.post('/mine', route(async (req, res) => {
  const dropId = ab.positiveId(req.body && req.body.drop_id);
  if (!dropId) return res.status(400).json({ error: 'Pick a drop.' });
  const who = await myAds.whoOf(pool, req.user.id);
  if (!who.all && !who.assignee) return res.status(400).json({ error: "Your Assigned To name isn't set yet (Settings › Users › Edit)." });
  const items = await withFootage(dropId, await myConcepts(dropId, who.all ? null : who.assignee));
  const { client } = await store.connected();
  const { createDropCreativeJob } = require('./dropCreatives');
  const made = [];
  const skipped = [];
  for (const it of items) {
    const status = myAds.statusOf({ footageVideos: it.footage_videos, busy: it.busy, adsShown: it.adsShown });
    if (status !== 'ready') { skipped.push({ ...forPage(it), status }); continue; }
    try {
      let job;
      if (it.kind === 'product') {
        const footage = await client.getMetadata(it.footage_path);
        job = await createProductJob({
          dropId, productCode: it.product_code, concept: it.concept, productName: it.product_name, footage,
          musicPaths: it.songs.slice(0, cloud.MAX_SONGS), userId: req.user.id, videos: myAds.VIDEOS_EACH, batch: true,
        });
      } else {
        job = await createDropCreativeJob({ creative: it.creative, userId: req.user.id, videos: myAds.VIDEOS_EACH, batch: true });
      }
      made.push({ ...forPage(it), status: 'queued', job_id: job.id });
    } catch (err) {
      if (!(err.status >= 400 && err.status < 500)) throw err;
      skipped.push({ ...forPage(it), status: 'error', error: err.message });
    }
  }
  res.status(made.length ? 201 : 200).json({ assignee: who.assignee, all: who.all, made, skipped, worker: await workerSummary() });
}));

// ---------- v2.6.8: Make edits, for the concepts ticked on a product's Creative Production ----------
// WNDRR (15 Dec 2026): "select multiple concepts and initiate editing for all selected concepts in one action". The same as Make my ads
// (the drop's button stays), for the ticked concepts of one product: each one with footage in its own Dropbox folder, nothing being made and
// no ads yet gets a set queued for the cloud video maker, with the footage and songs in its folder. The rest are skipped and say why.
// Ads already made are never touched. v2.7.2 (WNDRR: "I should be able to make new versions?"): a ticked concept that has ads already gets a
// new set too, beside them (as its + does with nothing changed); only no footage or a set still being made skips one.
router.post('/product-make', route(async (req, res) => {
  const b = req.body || {};
  const { dropId, productCode } = productKey(req, b);
  const ids = new Set((Array.isArray(b.asset_ids) ? b.asset_ids : []).map(ab.positiveId).filter(Boolean));
  if (!ids.size) return res.status(400).json({ error: 'Tick the concepts to make edits for.' });
  if (ids.size > 50) return res.status(400).json({ error: 'Up to 50 concepts at once.' });
  const mine = (await myConcepts(dropId, null)).filter((it) => it.kind === 'product' && it.product_code === productCode && ids.has(Number(it.concept.id)));
  const items = await withFootage(dropId, mine); // a fresh look in Dropbox, kept for the Footage column too
  const { client, base } = await store.connected();
  // v2.7.4: the text and song chosen for each concept in the Make Edits window (none: as before, the Concept Dev hooks and Automatic).
  // All are checked before anything is queued, so a song that went missing stops the whole press instead of half of it.
  const choices = b.choices && typeof b.choices === 'object' ? b.choices : {};
  const chosen = new Map();
  const problems = [];
  for (const it of items) {
    try {
      chosen.set(it, editChoices.readChoice(choices[String(it.concept.id)], { folderSongs: it.songs, musicRoot: cloud.paths(base).music, isInside: dbx.isInside }));
    } catch (err) {
      if (err.status !== 400) throw err;
      problems.push(`${it.concept_name}: ${err.message}`);
    }
  }
  if (problems.length) return res.status(400).json({ error: problems.join(' ') });
  const used = await usedOf(dropId, productCode, items.map((it) => it.concept.id)); // v2.7.5: so extra variations skip hooks on ads already
  const made = [];
  const skipped = [];
  for (const it of items) {
    const status = myAds.statusOf({ footageVideos: it.footage_videos, busy: it.busy, adsShown: it.adsShown });
    const row = { asset_id: Number(it.concept.id), concept_name: it.concept_name };
    if (status === 'busy' || !it.footage_videos) { skipped.push({ ...row, status: status === 'busy' ? 'busy' : 'no_footage' }); continue; }
    if (status === 'has_ads') row.more = true; // new versions beside the ones made already
    const choice = chosen.get(it);
    const fromWindow = Boolean(choices[String(it.concept.id)]);
    const videos = fromWindow ? choice.variations : myAds.VIDEOS_EACH; // v2.7.5: the window's Variations (1 to 5)
    try {
      const footage = await client.getMetadata(it.footage_path);
      const job = await createProductJob({
        dropId, productCode, concept: it.concept, productName: it.product_name, footage,
        musicPaths: choice.musicPaths, songSource: choice.songSource, hook: choice.hook, userId: req.user.id, batch: true,
        videos, usedHooks: fromWindow ? used.get(String(it.concept.id)).hooks : null, font: choice.font, look: choice.look,
        format: choice.format || null, // v3.0.3: Concrete Drop's version, when one was picked
      });
      made.push({ ...row, status: 'queued', job_id: job.id, videos });
    } catch (err) {
      if (!(err.status >= 400 && err.status < 500)) throw err;
      skipped.push({ ...row, status: 'error', error: err.message });
    }
  }
  // ticked, but not a video concept on this product's list any more
  ids.forEach((id) => { if (!mine.some((it) => Number(it.concept.id) === id)) skipped.push({ asset_id: id, status: 'not_on_list' }); });
  res.status(made.length ? 201 : 200).json({ made, skipped, worker: await workerSummary() });
  // the concepts with footage are Filmed now (in the background)
  dropFootageCounts(dropId).then((counts) => productionStatus.reconcileDrop(pool, dropId, counts))
    .catch((err) => console.error('production status:', err.message));
}));

// ---------- v2.7.4: the Make Edits window ----------
// WNDRR (15 Dec 2026): "Should it pop up with each concept and you add a text or can generate one and then add music?" Before Make Edits
// queues anything, a window shows one line per ticked concept: its on-screen text (the next Concept Dev hook not used yet, or one Claude
// writes) and its song (Automatic, a song in its footage folder, a proven library song, or one uploaded). These routes fill and serve it.

// The hooks and library songs a product's concepts have had already: on their ads (hidden ones too), and typed for sets still being made.
// Map of asset id (text) -> { hooks, library }.
async function usedOf(dropId, productCode, assetIds) {
  const out = new Map(assetIds.map((id) => [String(id), { hooks: [], library: [] }]));
  if (!assetIds.length) return out;
  const rows = (await pool.query(
    `SELECT j.brief->'team_concepts'->0->>'creative_asset_id' AS asset_id, j.status,
            j.brief->'cloud'->>'hook' AS typed, j.brief->'cloud'->'song_source'->>'library' AS chosen_song,
            coalesce((SELECT json_agg(json_build_object('hook', v.hook, 'song', v.recipe->'song'->>'library')) FROM ai_builder_videos v WHERE v.job_id = j.id), '[]'::json) AS videos
       FROM ai_builder_jobs j
      WHERE j.drop_id = $1 AND j.product_code = $2 AND j.runner = 'cloud' AND j.drop_creative_id IS NULL
        AND j.brief->'team_concepts'->0->>'creative_asset_id' = ANY($3::text[])
      ORDER BY j.id`, [dropId, productCode, assetIds.map(String)]
  )).rows;
  rows.forEach((r) => {
    const u = out.get(String(r.asset_id));
    if (!u) return;
    const busy = r.status === 'queued' || r.status === 'working';
    if (busy && r.typed) u.hooks.push(r.typed);
    if (busy && Number(r.chosen_song)) u.library.push(Number(r.chosen_song));
    (r.videos || []).forEach((v) => {
      if (v.hook) u.hooks.push(v.hook);
      if (Number(v.song)) u.library.push(Number(v.song));
    });
  });
  return out;
}

router.get('/make-plan', route(async (req, res) => {
  const { dropId, productCode } = productKey(req, req.query);
  const ids = new Set(String(req.query.asset_ids || '').split(',').map(ab.positiveId).filter(Boolean));
  if (!ids.size) return res.status(400).json({ error: 'Tick the concepts to make edits for.' });
  if (ids.size > 50) return res.status(400).json({ error: 'Up to 50 concepts at once.' });
  const mine = (await myConcepts(dropId, null)).filter((it) => it.kind === 'product' && it.product_code === productCode && ids.has(Number(it.concept.id)));
  const items = await withFootage(dropId, mine); // a fresh look, so the songs listed are the ones there now
  const used = await usedOf(dropId, productCode, items.map((it) => it.concept.id));
  const concepts = [];
  const toRead = [];
  const typeOf = productTypeLater(dropId, productCode); // v2.7.9: a product type's own example (its text colour)
  for (const it of items) {
    const u = used.get(String(it.concept.id));
    const hooks = ab.hooksOf(it.concept).map(cloud.cleanHook).filter(Boolean);
    const next = editChoices.nextHook(hooks, u.hooks);
    const format = cloud.formatHint(it.concept_name);
    const template = await conceptTemplates.templateOn(pool, { conceptName: it.concept_name, assetId: it.concept.id });
    // v2.7.7: the hooks of the concept's best-selling past ads read so far (for the ▾ list); the others are read in the background
    const names = { conceptName: it.concept_name, playbookName: await conceptTemplates.playbookNameOf(pool, it.concept.id) };
    // v2.7.8: the font it starts on, from its example ad (lib/hookFonts.js defaultFor)
    const example = await conceptTemplates.exampleTextOf(pool, { ...names, productType: typeOf }).catch(() => null);
    const font = hookFonts.defaultFor(example);
    const look = hookFonts.lookFor(template ? example : null, Boolean(template)); // v2.7.9: the colour and size it starts on (its template's, else White, M)
    const proven = await provenHooks.forConcept(pool, names).catch(() => ({ label: '', hooks: [] }));
    // v3.0.3: Concrete Drop's Auto · Drop · Zoom buttons, when the concept has both formats ({ usual } or null)
    const formats = await conceptTemplates.formatChoice(pool, { conceptName: it.concept_name, playbookName: names.playbookName, productType: typeOf, productName: it.product_name }).catch(() => null);
    toRead.push(names);
    concepts.push({
      asset_id: Number(it.concept.id),
      concept_name: it.concept_name,
      status: myAds.statusOf({ footageVideos: it.footage_videos, busy: it.busy, adsShown: it.adsShown }),
      clips: it.footage_videos || 0,
      ads: it.adsShown || 0,
      hooks,
      used_hooks: next.used,
      suggested_hook: next.hook,
      all_hooks_used: next.all_used,
      folder_songs: it.songs.map((p) => ({ path: p, name: p.split('/').pop() })),
      template,
      format,
      format_label: editChoices.FORMAT_LABELS[format] || null,
      songs: editChoices.songsFor(format, u.library),
      proven_hooks: proven.hooks,
      proven_label: proven.label,
      font,
      look,
      formats,
    });
  }
  provenHooks.warm(pool, toRead);
  res.json({ concepts, fonts: hookFonts.forWindow(), looks: hookFonts.looksForWindow(), max_upload_mb: Math.round(cloud.MAX_MUSIC_BYTES / 1024 / 1024), song_files: cloud.MUSIC_EXTENSIONS, max_variations: editChoices.MAX_VARIATIONS });
}));

// ✨ Write one: Claude writes one on-screen hook for a concept, in the voice of its Concept Dev hooks, unlike the ones used already
// (and unlike any typed for the other concepts in the window: avoid).
// v2.7.6: what Generate tells Claude about the product: its colourways (the stock system's names, else the end of each style code), its
// category and its photo's link (the first colourway the stock system has one for). Never waits more than a few seconds for the stock system.
async function productLook(dropId, productCode) {
  const styles = (await pool.query(
    `SELECT s.style_code, c.name AS category_name FROM styles s LEFT JOIN categories c ON c.id = s.category_id WHERE s.drop_id = $1 ORDER BY s.style_code`, [dropId]
  )).rows.filter((s) => deriveProductCode(s.style_code) === productCode);
  let catalogue = null;
  if (styles.length && apparelmagic.configured()) {
    try {
      catalogue = await Promise.race([apparelmagic.getStyleCatalogue(), new Promise((resolve) => setTimeout(() => resolve(null), 4000).unref())]);
    } catch (e) {
      catalogue = null;
    }
  }
  const colours = styles.map((s) => {
    let name = null;
    try { name = catalogue ? apparelmagic.resolveColourName(catalogue, s.style_code) : null; } catch (e) { name = null; }
    return name || String(s.style_code).slice(String(productCode).length).replace(/^[-_\s]+/, '');
  }).filter(Boolean);
  const hit = catalogue && styles.map((s) => catalogue.get(s.style_code)).find((d) => d && d.category);
  const pic = catalogue && styles.map((s) => catalogue.get(s.style_code)).find((d) => d && /^https:\/\//i.test(String(d.imageUrl || '')));
  return { colours: [...new Set(colours)], type: (hit && hit.category) || (styles.find((s) => s.category_name) || {}).category_name || '', photo: pic ? pic.imageUrl : null };
}

router.post('/write-hook', route(async (req, res) => {
  const b = req.body || {};
  const { dropId, productCode } = productKey(req, b);
  const assetId = ab.positiveId(b.asset_id);
  const concept = assetId ? (await productConcepts(dropId, productCode, assetId))[0] : null;
  if (!concept) return res.status(404).json({ error: "That concept isn't on this product's Creative Production list any more." });
  const productName = (await productNames(dropId)).get(productCode) || productCode;
  const used = (await usedOf(dropId, productCode, [assetId])).get(String(assetId));
  const avoid = (Array.isArray(b.avoid) ? b.avoid : []).map(cloud.cleanHook).filter(Boolean).slice(0, 20);
  // v2.7.6: what Claude studies first -- the example ad (the video maker's study of it, its picture, the team's note) and the product's colours
  // v2.7.7: and the hooks of the concept's best-selling past ads (covers not read yet are read first, for up to 12 seconds)
  const [study, example, look, proven] = await Promise.all([
    conceptTemplates.studyOf(pool, { conceptName: concept.concept_name, playbookName: concept.playbook_name, productType: productTypeLater(dropId, productCode) }).catch(() => null),
    editChoices.exampleFor(pool, assetId).catch(() => null),
    productLook(dropId, productCode).catch(() => ({ colours: [], type: '', photo: null })),
    provenHooks.forConcept(pool, { conceptName: concept.concept_name, playbookName: concept.playbook_name }, { read: true, budgetMs: 12000 }).catch(() => null),
  ]);
  const productImage = look.photo ? await editChoices.photoFrom(look.photo) : null;
  const ask = {
    productName, productType: look.type, colours: look.colours, productImage, concept, study, example, proven,
    teamHooks: ab.hooksOf(concept), usedHooks: [...used.hooks, ...avoid], current: cloud.cleanHook(b.current),
  };
  let answer;
  try {
    answer = await copyAi.callModel(editChoices.hookRequest(ask));
  } catch (err) {
    if (err instanceof copyAi.AiError) return res.status(err.code === 'not_configured' ? 503 : 502).json({ error: `Couldn't write one: ${err.message}` });
    throw err;
  }
  let hook = editChoices.parseHook(answer.text);
  if (!hook) return res.status(502).json({ error: "Claude didn't write a hook. Try again." });
  // v2.7.6: too long to read at a glance: asked once more to say it shorter (the shorter one is kept)
  if (hook.length > editChoices.HOOK_MAX) {
    try {
      const shorter = editChoices.parseHook((await copyAi.callModel(editChoices.hookRequest({ ...ask, tooLong: hook }))).text);
      if (shorter && shorter.length < hook.length) hook = shorter;
    } catch (e) {
      // the first one stands (the window marks it Long)
    }
  }
  res.json({ hook });
}));

// ▶ A library song, to listen to in the window (the app's copy of the video maker's library).
router.get('/library-song/:id', route(async (req, res) => {
  const file = editChoices.libraryFile(req.params.id);
  if (!file) return res.status(404).json({ error: "That song isn't in the library." });
  res.set('Cache-Control', 'private, max-age=86400');
  res.type('audio/mp4');
  res.sendFile(file);
}));

// ▶ A song in a concept's footage folder (or one uploaded to the songs folder): Dropbox's 4-hour link to it.
router.get('/song-preview', route(async (req, res) => {
  const p = String(req.query.path || '');
  const { client, base } = await store.connected();
  if (!dbx.isInside(p, base) || !cloud.validMusicName(p.split('/').pop())) return res.status(400).json({ error: 'Pick a song.' });
  res.redirect(await client.playLink(p));
}));

// v2.6.8: a product concept's ads that didn't get made, made again exactly as asked (same footage, songs, hook and note), without touching
// anything else that was queued with it. The edit template and lessons are the ones there are now.
router.post('/retry', route(async (req, res) => {
  const jobId = ab.positiveId(req.body && req.body.job_id);
  if (!jobId) return res.status(400).json({ error: 'Pick the ads to try again.' });
  const prev = (await jobsWithVideos(`WHERE j.id = $1 AND j.runner = 'cloud'`, [jobId], 1))[0];
  if (!prev || !prev.brief || !prev.brief.cloud || !prev.brief.cloud.footage_path || prev.drop_creative_id) return res.status(404).json({ error: "Those ads aren't there any more." });
  if (prev.status !== 'failed') return res.status(409).json({ error: prev.status === 'done' ? 'These ads were made.' : 'These ads are still being made.' });
  const problem = await makeAgainProblem(prev);
  if (problem) return res.status(problem.status).json({ error: problem.error });
  const { template: _t, reference: _r, template_notes: _n, template_problem: _p, template_when_fits: _w, template_other: _o, template_format: _f, template_concept: _c, template_filmed: _m, format_picked: _fp, ...asked } = prev.brief.cloud;
  const brief = {
    ...prev.brief,
    cloud: {
      ...asked,
      retry_of: prev.id,
      lessons: await aiLessons.loadFor(pool, prev.brief.cloud.concept_name),
      ...(await templateFor(prev.brief.cloud, assetOf(prev), typeOfJob(prev), formatOfJob(prev))),
    },
  };
  const job = await insertUnlessBusy({ dropId: prev.drop_id, productCode: prev.product_code, assetId: assetOf(prev) }, (db) => db.query(
    `INSERT INTO ai_builder_jobs (folder_name, brief, remake, requested_by_user_id, progress, drop_id, product_code, runner)
     VALUES ($1, $2, true, $3, 'Waiting for the cloud video maker', $4, $5, 'cloud') RETURNING id, status, progress, created_at`,
    [prev.folder_name, JSON.stringify(brief), req.user.id, prev.drop_id, prev.product_code]
  ));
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

// v2.6.8: every upcoming drop's footage is looked at in the background (a little after start-up, then every 10 minutes), so a product page
// already knows what's in Dropbox when it's opened. One listing per drop, only when what's kept is older than a few minutes. FOOTAGE_SYNC=off
// turns it off.
const FOOTAGE_EVERY_MS = 10 * 60 * 1000;
async function syncUpcomingFootage() {
  if (!(await store.status()).connected) return;
  const drops = (await pool.query(
    `SELECT DISTINCT d.id FROM drops d JOIN drop_product_plans p ON p.drop_id = d.id
      WHERE d.launch_date IS NULL OR d.launch_date >= (now() AT TIME ZONE 'Australia/Sydney')::date - 14 ORDER BY d.id`
  )).rows.map((r) => r.id);
  for (const dropId of drops) {
    if (dropFootage.isFresh(await dropFootage.load(pool, dropId))) continue;
    try {
      await syncFootage(dropId);
    } catch (err) {
      console.error(`Footage check for drop ${dropId} failed:`, err.message);
    }
  }
}
function startFootageScheduler() {
  if (process.env.FOOTAGE_SYNC === 'off') return;
  const run = () => syncUpcomingFootage().catch((err) => console.error('Footage check failed:', err.message));
  setTimeout(run, 90 * 1000).unref();
  setInterval(run, FOOTAGE_EVERY_MS).unref();
}

module.exports = { router, shootsInWeek, dropName, productNames, startFootageScheduler, syncUpcomingFootage, route, workerSummary, forBrowser, makeAgainProblem, templateFor };
