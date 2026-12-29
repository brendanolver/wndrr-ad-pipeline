// Overall drop creative (v2.1.4): /api/drop-creatives, behind the Drops module.
// One ad that uses several or all of a drop's products together, listed on the Upcoming Drops page under the
// product cards in the same table as a product's Creative Production (concept, reference link, AI Ads, assigned to,
// Filmed / Edited / Uploaded to Meta). AI Ads: the cloud video maker makes 5 music edits from the concept's own
// Dropbox folder (1. FOOTAGE IN/<DROP>/WHOLE DROP/<CONCEPT>); that needs the Editing module, like Make ads on a product.
// Nothing here touches creative_assets, so product coverage, targets and planning numbers are unchanged.
// See docs/whole-drop-creatives.md.
const express = require('express');
const { pool } = require('../db');
const ab = require('../lib/aiBuilder');
const cloud = require('../lib/aiCloud');
const dc = require('../lib/dropCreatives');
const exampleAds = require('../lib/exampleAds');
const dbx = require('../lib/dropbox');
const store = require('../lib/dropboxStore');
const { canUseAiAds } = require('../lib/permissions');
const { buildCoverage } = require('../lib/coverage');
const { fetchAmData, getRules } = require('../lib/planningData');
const { isAdExcludedCategory } = require('../lib/apparelmagic');
const { computeDropDisplayNames } = require('./drops');
const { jobsWithVideos } = require('./aiBuilder');
const { autoAssignee, assignPeople } = require('../lib/dropAssign');
const dk = require('../lib/dropConcepts');

const router = express.Router();

// A failure answers instead of crashing the app; a 4xx error or a Dropbox problem answers with its own plain message.
function route(handler) {
  return ab.catchErrors(async (req, res, next) => {
    try {
      await handler(req, res, next);
    } catch (err) {
      if (res.headersSent) throw err;
      if (err instanceof dbx.DropboxError) {
        console.error('drop-creatives dropbox call failed', err.status, err.summary);
        return res.status(502).json({ error: `Dropbox had a problem: ${err.message.replace(/^Dropbox said: /, '')}` });
      }
      if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: err.message });
      throw err;
    }
  });
}

const notFound = (message) => Object.assign(new Error(message), { status: 404 });

async function loadDrop(dropId) {
  const drop = (await pool.query('SELECT id, name, launch_date, dropbox_folder FROM drops WHERE id = $1', [dropId])).rows[0];
  if (!drop) throw notFound("That drop isn't there any more.");
  const display = drop.name || computeDropDisplayNames((await pool.query('SELECT id, name, launch_date FROM drops')).rows).get(drop.id) || `Drop ${drop.id}`;
  const launch = drop.launch_date instanceof Date ? drop.launch_date.toISOString().slice(0, 10) : String(drop.launch_date || '').slice(0, 10);
  return { ...drop, display_name: display, launch: launch || null };
}

// The drop's products as the drop page groups them (accessories left out), with their colours: the video maker uses clips of each.
async function dropProducts(dropId) {
  const [styles, rules, am] = await Promise.all([
    pool.query('SELECT * FROM styles WHERE drop_id = $1 ORDER BY style_code ASC', [dropId]),
    getRules(),
    fetchAmData(),
  ]);
  const rows = am.amDetails ? styles.rows.filter((s) => !isAdExcludedCategory(am.amDetails.get(s.style_code))) : styles.rows;
  const coverage = buildCoverage(rows, {
    assetCounts: new Map(), amStock: am.amStock, amOnOrder: am.amOnOrder, amDetails: am.amDetails, amSizeRanges: am.amSizeRanges, rules, liveMetaCounts: null,
  });
  return coverage.map((c) => ({
    code: c.product_code,
    name: c.product_name,
    colours: c.styles.map((s) => s.colour_label).filter(Boolean),
    image: c.images[0] || null,
  }));
}

async function loadCreative(id) {
  const c = (await pool.query('SELECT * FROM drop_creatives WHERE id = $1', [id])).rows[0];
  if (!c) throw notFound("That whole drop creative isn't there any more.");
  return c;
}

async function workerSummary() {
  const m = (await pool.query(
    `SELECT activity, last_seen_at FROM ai_builder_machines WHERE kind = 'cloud' AND revoked_at IS NULL ORDER BY last_seen_at DESC NULLS LAST LIMIT 1`
  )).rows[0];
  return { online: Boolean(m) && ab.isOnline(m.last_seen_at), activity: m ? m.activity : null };
}

// The drop's Dropbox folder name (the same one the product AI Ads use). v2.2.5: it follows the drop's name (lib/dropFolders.js).
async function dropFolderName(drop) {
  return require('../lib/dropFolders').folderFor(drop.id);
}

// v2.1.5: the first time an upcoming drop is opened, its table gets the team's concepts (any it already has by name are skipped).
// Claiming the drop's flag first means two people opening it at once can't add them twice, and one someone removes stays removed.
// A drop that has launched is just marked and left as it is.
// v2.3.7: the concepts are the active ones in Settings › Creative Playbook › Overall Drop Creative, in its order (lib/dropConcepts.js),
// and a drop with one product gets none (WNDRR, 7 Dec 2026: "if its an individual product, we don't need the overall drop creative"):
// it isn't marked either, so it gets them when a second product joins it.
async function addPlaceholders(dropId, userId) {
  if ((await require('../lib/dropFolders').productCodes(dropId)).length < 2) return;
  const claimed = await pool.query(
    `UPDATE drops SET overall_creative_seeded = true
      WHERE id = $1 AND overall_creative_seeded = false
      RETURNING (launch_date IS NULL OR launch_date >= (now() AT TIME ZONE 'Australia/Sydney')::date) AS upcoming`, [dropId]
  );
  if (!claimed.rows.length || !claimed.rows[0].upcoming) return;
  // v2.1.6: each starts assigned by WNDRR's rule (a still image, Concrete Drop, Unboxing or UGC -> Shez, anything else -> Mark; v2.1.7: the people are set in Settings)
  // v2.2.3: with the team's example for the concept (a Meta ad, by its name) when that ad is in the app's Meta data
  await dk.addToDrop(pool, dropId, await dk.missingFor(pool, dropId), userId);
}

// v2.2.3: an example typed as a Meta ad's name -> that ad (400 when it isn't one of WNDRR's); the row going back carries the ad's name
async function resolveAdExample(f) {
  if (!f.reference_ad) return f;
  const ex = await exampleAds.resolveExample(pool, f.reference_ad);
  delete f.reference_ad;
  f.reference_link = ex.link;
  f.reference_meta_ad_id = ex.meta_ad_id;
  return f;
}
async function withAdName(row) {
  if (!row || !row.reference_meta_ad_id) return row && { ...row, reference_ad_name: null };
  const ad = (await pool.query('SELECT ad_name FROM meta_ads WHERE meta_ad_id = $1', [row.reference_meta_ad_id])).rows[0];
  return { ...row, reference_ad_name: ad ? ad.ad_name : null };
}

// ---------- A drop's whole drop creatives ----------
router.get('/', route(async (req, res) => {
  const dropId = ab.positiveId(req.query.drop_id);
  if (!dropId) return res.status(400).json({ error: 'Pick a drop.' });
  await loadDrop(dropId);
  await addPlaceholders(dropId, req.user.id);
  // v2.3.7: in the Settings order (Settings › Creative Playbook › Overall Drop Creative); one added on this drop alone sits at the bottom
  const all = (await pool.query(
    `SELECT c.*, m.ad_name AS reference_ad_name, ${dk.startedSql('c')} AS started
       FROM drop_creatives c
       LEFT JOIN meta_ads m ON m.meta_ad_id = c.reference_meta_ad_id
       LEFT JOIN drop_creative_concepts k ON k.id = c.concept_id
      WHERE c.drop_id = $1 ORDER BY (k.rank IS NULL), k.rank, c.sort_order, c.id`, [dropId])).rows;
  // v2.3.7: a drop with one product has no Overall Drop Creative, unless work on one of its concepts has started (nothing done is hidden)
  const shown = dk.shown((await require('../lib/dropFolders').productCodes(dropId)).length, all.filter((c) => c.started).length);
  const creatives = shown ? all : [];
  const canMakeAds = await canUseAiAds(req.user.id); // v2.3.9: comes with Upcoming Drops (the AI switch is the sidebar page only)
  let jobs = [];
  let worker = null;
  if (canMakeAds) {
    if (creatives.length) jobs = await jobsWithVideos(`WHERE j.drop_creative_id = ANY($1::int[]) AND j.runner = 'cloud'`, [creatives.map((c) => c.id)], 60);
    worker = await workerSummary();
  }
  res.json({
    shown,
    creatives,
    jobs,
    stills: await require('../lib/conceptStills').forDropCreatives(pool, creatives.filter((c) => c.format === 'static').map((c) => c.id)), // v3.1.0
    can_make_ads: canMakeAds,
    worker,
    max_songs: cloud.MAX_SONGS,
    max_song_mb: Math.floor(cloud.MAX_MUSIC_BYTES / 1024 / 1024),
  });
}));

router.post('/', route(async (req, res) => {
  const dropId = ab.positiveId(req.body && req.body.drop_id);
  if (!dropId) return res.status(400).json({ error: 'Pick a drop.' });
  await loadDrop(dropId);
  const f = await resolveAdExample(dc.cleanFields({ concept_name: '', ...req.body }));
  const order = (await pool.query('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM drop_creatives WHERE drop_id = $1', [dropId])).rows[0].n;
  const people = 'assignee' in f ? null : await assignPeople(pool);
  const row = (await pool.query(
    // v2.3.7: a name that's in Settings takes that concept's place in the order; any other name sits at the bottom
    `INSERT INTO drop_creatives (drop_id, concept_name, reference_link, assignee, stage, format, sort_order, created_by_user_id, reference_meta_ad_id, concept_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9,
             (SELECT id FROM drop_creative_concepts WHERE lower(btrim(name)) = lower(btrim($2)) ORDER BY rank, id LIMIT 1)) RETURNING *`,
    // v2.1.6: nobody picked = WNDRR's rule (a still image, Concrete Drop, Unboxing or UGC -> Shez, anything else -> Mark)
    [dropId, f.concept_name, f.reference_link || null, 'assignee' in f ? f.assignee : autoAssignee({ concept_name: f.concept_name, format: f.format || 'video' }, people), f.stage || 'planned', f.format || 'video', order, req.user.id, f.reference_meta_ad_id || null]
  )).rows[0];
  res.status(201).json({ creative: await withAdName(row) });
}));

router.put('/:id', route(async (req, res) => {
  const current = await loadCreative(ab.positiveId(req.params.id));
  const f = await resolveAdExample(dc.cleanFields(req.body));
  const keys = Object.keys(f);
  if (!keys.length) return res.json({ creative: await withAdName(current) });
  const sets = keys.map((k, i) => `${k} = $${i + 2}`);
  const row = (await pool.query(
    `UPDATE drop_creatives SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 RETURNING *`,
    [current.id, ...keys.map((k) => f[k])]
  )).rows[0];
  res.json({ creative: await withAdName(row) });
}));

router.delete('/:id', route(async (req, res) => {
  const r = await pool.query('DELETE FROM drop_creatives WHERE id = $1 RETURNING id', [ab.positiveId(req.params.id)]);
  if (!r.rows.length) throw notFound("That whole drop creative isn't there any more.");
  res.status(204).end();
}));

// ---------- Making ads (music edits, the cloud video maker) ----------
async function needsEditing(req) {
  if (!(await canUseAiAds(req.user.id))) throw Object.assign(new Error('Making AI ads needs Upcoming Drops (Settings › Users).'), { status: 403 });
}

// The creative's Dropbox folders (made if they aren't there yet) and what's in its footage folder so far.
router.get('/:id/footage', route(async (req, res) => {
  await needsEditing(req);
  const creative = await loadCreative(ab.positiveId(req.params.id));
  const drop = await loadDrop(creative.drop_id);
  const { client, base } = await store.connected();
  const f = dc.folders(base, await dropFolderName(drop), creative.concept_name, cloud.FOLDERS);
  await client.createFolders([f.footage, f.out]);
  const files = (await client.listFolder(f.footage, { recursive: true })).filter((e) => e['.tag'] === 'file' && !e.name.startsWith('.'));
  res.json({
    path: f.footage,
    label: cloud.shortLabel(base, f.footage),
    out_label: cloud.shortLabel(base, f.out),
    videos: files.filter((e) => cloud.VIDEO_FILE.test(e.name)).length,
    songs: files.filter((e) => cloud.SONG_FILE.test(e.name)).map((e) => ({ name: e.name, path: e.path_display })),
  });
}));

// v2.4.1: one Overall Drop Creative's ads, queued for the cloud video maker. Shared by Make ads (below) and Make my ads (routes/aiCloud.js /mine).
// videos: how many to make (Make my ads asks for 1); otherwise 1 with a song or a hook line, else 5. Throws a 4xx error with a plain message.
const fail = (status, message) => Object.assign(new Error(message), { status });
async function createDropCreativeJob({ creative, userId, musicPaths: given = [], hook: typedHook = '', notes = '', videos = null, batch = false }) {
  if (creative.format === 'static') throw fail(400, 'This one is a still image, so there are no videos to make.');
  const drop = await loadDrop(creative.drop_id);
  const products = await dropProducts(creative.drop_id);
  const dropFolder = await dropFolderName(drop);
  const { client, base } = await store.connected();
  const f = dc.folders(base, dropFolder, creative.concept_name, cloud.FOLDERS);
  const where = cloud.paths(base);
  let entries;
  try {
    entries = (await client.listFolder(f.footage, { recursive: true })).filter((e) => e['.tag'] === 'file' && !e.name.startsWith('.'));
  } catch (err) {
    if (err.status === 409) throw fail(400, `Put the footage in Dropbox first: ${cloud.shortLabel(base, f.footage)}`);
    throw err;
  }
  if (!entries.some((e) => cloud.VIDEO_FILE.test(e.name))) throw fail(400, `There are no videos in ${cloud.shortLabel(base, f.footage)} yet. Put the footage in, then press Make ads.`);
  const musicPaths = (Array.isArray(given) ? given : []).filter((p) => typeof p === 'string');
  if (musicPaths.length > cloud.MAX_SONGS) throw fail(400, `Up to ${cloud.MAX_SONGS} songs.`);
  if (musicPaths.some((p) => !dbx.isInside(p, where.music))) throw fail(400, 'Upload the songs again.');
  entries.filter((e) => cloud.SONG_FILE.test(e.name)).map((e) => e.path_display).sort()
    .forEach((p) => { if (musicPaths.length < cloud.MAX_SONGS && !musicPaths.includes(p)) musicPaths.push(p); });
  const busy = await pool.query(`SELECT id FROM ai_builder_jobs WHERE drop_creative_id = $1 AND status IN ('queued', 'working')`, [creative.id]);
  if (busy.rows.length) throw fail(409, 'Ads for this one are already being made.');
  const hook = cloud.cleanHook(typedHook);
  const brief = ab.buildBrief({ concepts: [dc.teamConcept(creative, drop.display_name)], allowNewIdeas: false, notes });
  cloud.withHook(brief.team_concepts[0], hook);
  brief.cloud = {
    product_name: `${drop.display_name} (whole drop)`,
    concept_name: creative.concept_name,
    format_hint: cloud.formatHint(creative.concept_name),
    footage_path: f.footage,
    music_paths: musicPaths,
    examples_root: where.examples,
    output_root: f.out,
    videos: videos || cloud.videosFor({ musicPaths, hook }), // v2.5.0: always 1
    hook: hook || null,
    whole_drop: { drop_name: drop.display_name, products: products.map((p) => p.colours.length ? `${p.name} (${p.colours.join(', ')})` : p.name) },
    lessons: await require('../lib/aiLessons').loadFor(pool, creative.concept_name), // v2.4.1: what the AI has learnt from the team's feedback
    ...(batch ? { batch: true } : {}),
  };
  return (await pool.query(
    `INSERT INTO ai_builder_jobs (folder_name, brief, remake, requested_by_user_id, progress, drop_id, product_code, runner, drop_creative_id)
     VALUES ($1, $2, true, $3, 'Waiting for the cloud video maker', $4, NULL, 'cloud', $5) RETURNING id, status, progress, created_at`,
    [dbx.safeName(creative.concept_name, 200) || 'Whole drop', JSON.stringify(brief), userId, drop.id, creative.id]
  )).rows[0];
}

router.post('/:id/make-ads', route(async (req, res) => {
  await needsEditing(req);
  const b = req.body || {};
  const creative = await loadCreative(ab.positiveId(req.params.id));
  const job = await createDropCreativeJob({ creative, userId: req.user.id, musicPaths: b.music_paths, hook: b.hook, notes: b.notes });
  res.status(201).json({ job });
}));

module.exports = { router, addPlaceholders, createDropCreativeJob, loadDrop };
