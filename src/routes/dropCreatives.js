// Whole drop creatives (v2.1.2): /api/drop-creatives, behind the Drops module.
// One ad that shows several or all of a drop's products together, planned on the Upcoming Drops page above
// the product cards. Claude can suggest ideas for a drop and write one up (idea, script, hooks, what to shoot).
// Music edits can be made by the cloud video maker from the concept's own Dropbox folder
// (1. FOOTAGE IN/<DROP>/WHOLE DROP/<CONCEPT>); making ads needs the Editing module, like Make ads on a product.
// Nothing here touches creative_assets, so product coverage, targets and planning numbers are unchanged.
// See docs/whole-drop-creatives.md.
const express = require('express');
const { pool } = require('../db');
const ab = require('../lib/aiBuilder');
const cloud = require('../lib/aiCloud');
const dc = require('../lib/dropCreatives');
const copyAi = require('../lib/copyAi');
const dbx = require('../lib/dropbox');
const store = require('../lib/dropboxStore');
const { canAccessModule } = require('../lib/permissions');
const { buildCoverage } = require('../lib/coverage');
const { fetchAmData, getRules } = require('../lib/planningData');
const { isAdExcludedCategory } = require('../lib/apparelmagic');
const { computeDropDisplayNames } = require('./drops');
const { jobsWithVideos } = require('./aiBuilder');

const router = express.Router();

// A failure answers instead of crashing the app; a 4xx error, a Dropbox problem or an AI problem answers with its own plain message.
function route(handler) {
  return ab.catchErrors(async (req, res, next) => {
    try {
      await handler(req, res, next);
    } catch (err) {
      if (res.headersSent) throw err;
      if (err instanceof copyAi.AiError) {
        if (err.detail) console.error('drop-creatives AI call failed', err.code);
        return res.status(err.code === 'not_configured' ? 503 : 502).json({ error: err.message, code: err.code });
      }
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

// The drop's products as the drop page groups them (accessories left out), with colours and one picture each.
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

const featuredOf = (creative, products) => {
  const codes = creative.product_codes || [];
  const list = codes.length ? products.filter((p) => codes.includes(p.code)) : products;
  return list.length ? list : products;
};

async function workerSummary() {
  const m = (await pool.query(
    `SELECT activity, last_seen_at FROM ai_builder_machines WHERE kind = 'cloud' AND revoked_at IS NULL ORDER BY last_seen_at DESC NULLS LAST LIMIT 1`
  )).rows[0];
  return { online: Boolean(m) && ab.isOnline(m.last_seen_at), activity: m ? m.activity : null };
}

// The drop's Dropbox folder name, fixed the first time it's used (the same one the product AI Ads use).
async function dropFolderName(drop) {
  if (drop.dropbox_folder) return drop.dropbox_folder;
  const label = dbx.safeName(drop.display_name, 120) || `Drop ${drop.id}`;
  await pool.query('UPDATE drops SET dropbox_folder = $2 WHERE id = $1 AND dropbox_folder IS NULL', [drop.id, label]);
  return (await pool.query('SELECT dropbox_folder FROM drops WHERE id = $1', [drop.id])).rows[0].dropbox_folder || label;
}

// Asks Claude with the product pictures; if the pictures can't be used (a picture link Claude can't open), asks again without them.
async function askClaude(build) {
  try {
    return await copyAi.callModel(build(true));
  } catch (err) {
    if (err instanceof copyAi.AiError && err.code === 'bad_request') return copyAi.callModel(build(false));
    throw err;
  }
}

// ---------- A drop's whole drop creatives ----------
router.get('/', route(async (req, res) => {
  const dropId = ab.positiveId(req.query.drop_id);
  if (!dropId) return res.status(400).json({ error: 'Pick a drop.' });
  await loadDrop(dropId);
  const creatives = (await pool.query(
    `SELECT dc.*, u.name AS created_by FROM drop_creatives dc LEFT JOIN users u ON u.id = dc.created_by_user_id
      WHERE dc.drop_id = $1 ORDER BY dc.sort_order, dc.id`, [dropId]
  )).rows;
  const usedBefore = (await pool.query(
    `SELECT concept_name, MAX(edit_style) AS edit_style FROM drop_creatives WHERE drop_id <> $1
      GROUP BY concept_name ORDER BY MAX(created_at) DESC LIMIT 12`, [dropId]
  )).rows;
  const canMakeAds = await canAccessModule(req.user.id, 'editing');
  let jobs = [];
  let dropbox = null;
  let worker = null;
  if (canMakeAds) {
    if (creatives.length) jobs = await jobsWithVideos(`WHERE j.drop_creative_id = ANY($1::int[]) AND j.runner = 'cloud'`, [creatives.map((c) => c.id)], 60);
    dropbox = await store.status();
    worker = await workerSummary();
  }
  const starterNames = new Set(dc.STARTERS.map((s) => s.concept_name.toLowerCase()));
  res.json({
    creatives,
    jobs,
    starters: [...dc.STARTERS, ...usedBefore.filter((u) => !starterNames.has(u.concept_name.toLowerCase())).map((u) => ({ concept_name: u.concept_name, edit_style: u.edit_style, idea: null, used_before: true }))],
    ai: { configured: copyAi.aiConfig().configured },
    can_make_ads: canMakeAds,
    dropbox,
    worker,
    max_songs: cloud.MAX_SONGS,
    max_song_mb: Math.floor(cloud.MAX_MUSIC_BYTES / 1024 / 1024),
  });
}));

router.post('/', route(async (req, res) => {
  const dropId = ab.positiveId(req.body && req.body.drop_id);
  if (!dropId) return res.status(400).json({ error: 'Pick a drop.' });
  await loadDrop(dropId);
  const codes = (await dropProducts(dropId)).map((p) => p.code);
  const f = dc.cleanFields({ edit_style: 'music', ...req.body }, codes);
  if (!f.concept_name) return res.status(400).json({ error: 'Give it a name.' });
  const order = (await pool.query('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM drop_creatives WHERE drop_id = $1', [dropId])).rows[0].n;
  const row = (await pool.query(
    `INSERT INTO drop_creatives (drop_id, concept_name, edit_style, product_codes, idea, script, hooks, shots, assignee, status, source, sort_order, created_by_user_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING *`,
    [dropId, f.concept_name, f.edit_style, f.product_codes || [], f.idea || null, f.script || null, f.hooks || '[]', f.shots || '[]',
      f.assignee || null, f.status || 'idea', f.source || 'team', order, req.user.id]
  )).rows[0];
  res.status(201).json({ creative: row });
}));

router.put('/:id', route(async (req, res) => {
  const current = await loadCreative(ab.positiveId(req.params.id));
  const codes = Object.prototype.hasOwnProperty.call(req.body || {}, 'product_codes') ? (await dropProducts(current.drop_id)).map((p) => p.code) : [];
  const f = dc.cleanFields(req.body, codes);
  delete f.source;
  const keys = Object.keys(f);
  if (!keys.length) return res.json({ creative: current });
  const sets = keys.map((k, i) => `${k} = $${i + 2}`);
  const row = (await pool.query(
    `UPDATE drop_creatives SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 RETURNING *`,
    [current.id, ...keys.map((k) => f[k])]
  )).rows[0];
  res.json({ creative: row });
}));

router.delete('/:id', route(async (req, res) => {
  const r = await pool.query('DELETE FROM drop_creatives WHERE id = $1 RETURNING id', [ab.positiveId(req.params.id)]);
  if (!r.rows.length) throw notFound("That whole drop creative isn't there any more.");
  res.status(204).end();
}));

// ---------- AI ----------
// A few ideas for this drop (not saved: the page shows them with an Add button each).
router.post('/suggest', route(async (req, res) => {
  const b = req.body || {};
  const dropId = ab.positiveId(b.drop_id);
  if (!dropId) return res.status(400).json({ error: 'Pick a drop.' });
  const drop = await loadDrop(dropId);
  const products = await dropProducts(dropId);
  if (!products.length) return res.status(400).json({ error: 'This drop has no products yet, so there is nothing to plan around.' });
  const existing = (await pool.query('SELECT concept_name FROM drop_creatives WHERE drop_id = $1 ORDER BY sort_order, id', [dropId])).rows.map((r) => r.concept_name);
  const usedBefore = (await pool.query(
    `SELECT concept_name FROM drop_creatives WHERE drop_id <> $1 GROUP BY concept_name ORDER BY MAX(created_at) DESC LIMIT 20`, [dropId]
  )).rows.map((r) => r.concept_name);
  const facts = { drop: { name: drop.display_name, launch_date: drop.launch }, products, existing, usedBefore: [...new Set([...usedBefore, ...dc.STARTERS.map((s) => s.concept_name)])], direction: String(b.direction || '').trim().slice(0, 500), count: b.count };
  const answer = await askClaude((withImages) => dc.suggestPrompt({ ...facts, withImages }));
  const ideas = dc.parseSuggestions(answer.text, products.map((p) => p.code));
  if (!ideas.length) return res.status(502).json({ error: "Claude's answer couldn't be read. Try again." });
  res.json({ ideas });
}));

// Writes up one creative: idea, script (or talking points), hooks and what to shoot. Not saved: it fills the
// edit window, and the team saves it. The window's unsaved name / style / idea / products are used if sent.
router.post('/:id/write', route(async (req, res) => {
  const current = await loadCreative(ab.positiveId(req.params.id));
  const drop = await loadDrop(current.drop_id);
  const products = await dropProducts(current.drop_id);
  if (!products.length) return res.status(400).json({ error: 'This drop has no products yet.' });
  const draft = dc.cleanFields(Object.fromEntries(Object.entries(req.body || {}).filter(([k]) => ['concept_name', 'edit_style', 'idea', 'product_codes'].includes(k))), products.map((p) => p.code));
  const creative = { ...current, ...draft, notes: String((req.body && req.body.notes) || '').trim().slice(0, 500) };
  const answer = await askClaude((withImages) => dc.writePrompt({
    drop: { name: drop.display_name, launch_date: drop.launch }, products, creative, featured: featuredOf(creative, products), withImages,
  }));
  const written = dc.parseWritten(answer.text);
  if (!written) return res.status(502).json({ error: "Claude's answer couldn't be read. Try again." });
  res.json({ written });
}));

// ---------- Making ads (music edits, the cloud video maker) ----------
async function needsEditing(req) {
  if (!(await canAccessModule(req.user.id, 'editing'))) throw Object.assign(new Error('Making AI ads needs the Editing module.'), { status: 403 });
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

router.post('/:id/make-ads', route(async (req, res) => {
  await needsEditing(req);
  const b = req.body || {};
  const creative = await loadCreative(ab.positiveId(req.params.id));
  if (creative.edit_style !== 'music') {
    return res.status(400).json({ error: creative.edit_style === 'talking'
      ? "The AI video maker can only make music edits so far. Talking videos (with someone's voice and captions) are coming next."
      : 'Static creatives are pictures, so there are no videos to make.' });
  }
  const drop = await loadDrop(creative.drop_id);
  const products = await dropProducts(creative.drop_id);
  const featured = featuredOf(creative, products);
  const dropFolder = await dropFolderName(drop);
  const { client, base } = await store.connected();
  const f = dc.folders(base, dropFolder, creative.concept_name, cloud.FOLDERS);
  const where = cloud.paths(base);
  let entries;
  try {
    entries = (await client.listFolder(f.footage, { recursive: true })).filter((e) => e['.tag'] === 'file' && !e.name.startsWith('.'));
  } catch (err) {
    if (err.status === 409) return res.status(400).json({ error: `Put the footage in Dropbox first: ${cloud.shortLabel(base, f.footage)}` });
    throw err;
  }
  if (!entries.some((e) => cloud.VIDEO_FILE.test(e.name))) return res.status(400).json({ error: `There are no videos in ${cloud.shortLabel(base, f.footage)} yet. Put the footage in, then press Make ads.` });
  const musicPaths = (Array.isArray(b.music_paths) ? b.music_paths : []).filter((p) => typeof p === 'string');
  if (musicPaths.length > cloud.MAX_SONGS) return res.status(400).json({ error: `Up to ${cloud.MAX_SONGS} songs.` });
  if (musicPaths.some((p) => !dbx.isInside(p, where.music))) return res.status(400).json({ error: 'Upload the songs again.' });
  entries.filter((e) => cloud.SONG_FILE.test(e.name)).map((e) => e.path_display).sort()
    .forEach((p) => { if (musicPaths.length < cloud.MAX_SONGS && !musicPaths.includes(p)) musicPaths.push(p); });
  const busy = await pool.query(`SELECT id FROM ai_builder_jobs WHERE drop_creative_id = $1 AND status IN ('queued', 'working')`, [creative.id]);
  if (busy.rows.length) return res.status(409).json({ error: 'Ads for this one are already being made.' });
  const brief = ab.buildBrief({ concepts: [dc.teamConcept(creative, drop.display_name)], allowNewIdeas: false, notes: b.notes });
  brief.cloud = {
    product_name: `${drop.display_name} (whole drop)`,
    concept_name: creative.concept_name,
    format_hint: cloud.formatHint(creative.concept_name),
    footage_path: f.footage,
    music_paths: musicPaths,
    examples_root: where.examples,
    output_root: f.out,
    videos: 5,
    whole_drop: { drop_name: drop.display_name, products: featured.map((p) => p.colours.length ? `${p.name} (${p.colours.join(', ')})` : p.name) },
  };
  const job = (await pool.query(
    `INSERT INTO ai_builder_jobs (folder_name, brief, remake, requested_by_user_id, progress, drop_id, product_code, runner, drop_creative_id)
     VALUES ($1, $2, true, $3, 'Waiting for the cloud video maker', $4, NULL, 'cloud', $5) RETURNING id, status, progress, created_at`,
    [dbx.safeName(creative.concept_name, 200) || 'Whole drop', JSON.stringify(brief), req.user.id, drop.id, creative.id]
  )).rows[0];
  res.status(201).json({ job });
}));

module.exports = { router };
