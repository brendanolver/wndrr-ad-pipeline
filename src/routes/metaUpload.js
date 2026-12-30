// Meta Upload (v2.4.6): /api/meta-upload, its own page in the sidebar.
// (WNDRR, 10 Dec 2026: "a section … that does exactly what it does in the upcoming drops when we are sending ads to meta, but its
// more for like miscellaneous ones, so shez can drag/upload a video in and then it fills out the template and can get sent to meta")
//   GET    /products            what to pick from: the website's bundles (v3.2.8), then the drops' products (newest drop first) and every other one (v3.2.3)
//   GET    /videos              the videos dragged in, newest first, with where each is up to in Meta
//   POST   /videos              starts one (name, size); PUT /videos/:id/data?offset=N sends it in 8 MB pieces to Dropbox
//                               (AI ADS BUILDER/META UPLOADS/<month>); PUT /videos/:id/thumb is a still the browser takes
//   GET    /concepts            the team's approved concepts (the same list as Ad Matching), for the Concept pick list (v2.4.7)
//   PATCH  /videos/:id          what it's for (a product, or no product), the concept, the text on screen
//   POST   /videos/:id/apply    puts its product (or bundle), or its concept, on the other uploads named (v3.2.8)
//   POST   /videos/:id/read-text  Claude reads the words on screen from a few stills of the video's first seconds (v2.4.7)
//   DELETE /videos/:id          takes it off the page (the file stays in Dropbox)
//   POST   /from-ads            ads made on the AI Ads Builder page (from clips uploaded there), added here to send (v3.1.0)
//   POST   /preview, /library, /captions (v3.2.9), /write-copy, /send   the same check window as Upcoming Drops (src/routes/aiMeta.js): the team's Meta
//                               template filled in, then queued as ads in the creative library picked there
//                               (switched on since v2.9.7; paused drafts before).
// v3.1.0 (WNDRR, 29 Dec 2026: "need to be able to upload a still here too"): a still image (JPG or PNG) goes the same way, as an image ad.
// Also mounted at /api/concept-stills (conceptStills, below) behind the same access as the AI ads on Upcoming Drops: a still uploaded on a
// static concept's own row (a product's Creative Production, or Overall Drop Creative). There, only those stills can be seen or sent.
const express = require('express');
const { pool } = require('../db');
const ab = require('../lib/aiBuilder');
const am = require('../lib/aiMeta');
const mu = require('../lib/metaUpload');
const cs = require('../lib/conceptStills');
const meta = require('../lib/metaWrite');
const store = require('../lib/dropboxStore');
const { receivePiece } = require('../lib/pieceUpload');
const { AI_PICK } = require('../lib/clipUploads');
const providers = require('../lib/aiProviders');
const copyAi = require('../lib/copyAi');
const vocab = require('../lib/metaMatchingVocab');
const { deriveProductCode } = require('../lib/apparelmagic');
const allProducts = require('../lib/allProducts');
const bundles = require('../lib/bundles');
const firstColour = require('../lib/firstColour');
const captions = require('../lib/captions');
const { computeDropDisplayNames } = require('./drops');
const aim = require('./aiMeta');

const { route, fail, idList, MAX_ADS, busyOrDone } = aim;
const router = express.Router();

const COLUMNS = `u.id, u.file_name, u.size, u.file_path, u.upload_status, u.uploaded_bytes, (u.thumb IS NOT NULL) AS has_thumb,
  u.seconds, u.width, u.height, u.drop_id, u.product_code, u.no_product, u.bundle, u.concept_name, u.hook, u.created_at,
  u.from_concept, u.creative_asset_id, u.drop_creative_id,
  u.meta_status, u.meta_step, u.meta_error, u.meta_warnings, u.meta_payload, u.meta_ad_id, u.meta_ad_name, u.meta_adset_name,
  u.meta_sent_at, u.meta_done_at, us.name AS uploaded_by`;

async function uploadsByIds(ids) {
  if (!ids.length) return [];
  return (await pool.query(
    `SELECT ${COLUMNS} FROM meta_uploads u LEFT JOIN users us ON us.id = u.uploaded_by_user_id
      WHERE u.id = ANY($1::int[]) AND u.hidden_at IS NULL ORDER BY u.id`, [ids]
  )).rows;
}
// v3.1.0: the rows this address may use: at /api/concept-stills, only stills uploaded on a concept's row.
const uploadsFor = async (req, ids) => (await uploadsByIds(ids)).filter((v) => !req.conceptStills || v.from_concept);
const gone = (req) => (req.conceptStills ? "That still isn't there any more. Refresh the page." : "That video isn't on Meta Upload any more.");
const isStill = (v) => mu.isStill(v && v.file_name);
// The same messages for a still: "This video is already in Meta." -> "This still is already in Meta."
const wordFor = (v, text) => (isStill(v) ? text.replace(/\bvideo\b/g, 'still') : text);

// At /api/concept-stills, an id that isn't a concept's still isn't there (every /videos/:id address below).
router.param('id', (req, res, next, value) => {
  if (!req.conceptStills) return next();
  const id = ab.positiveId(value);
  return (id ? uploadsFor(req, [id]) : Promise.resolve([]))
    .then((rows) => (rows.length ? next() : res.status(404).json({ error: gone(req) })))
    .catch(next);
});

async function oneUpload(req) {
  const id = ab.positiveId(req.params.id);
  const [v] = id ? await uploadsFor(req, [id]) : [];
  if (!v) throw fail(404, gone(req));
  return v;
}

const publicRow = (v) => {
  const { meta_payload: payload, file_path: filePath, ...rest } = v;
  return { ...rest, is_still: isStill(v), size: Number(v.size), uploaded_bytes: Number(v.uploaded_bytes), seconds: v.seconds == null ? null : Number(v.seconds), in_dropbox: Boolean(filePath), bundle_label: v.bundle ? bundles.bundleOf(v.bundle).label : null };
};

// ---------- What to pick from ----------
router.get('/products', route(async (req, res) => {
  const drops = (await pool.query('SELECT id, name, launch_date FROM drops')).rows;
  const labels = computeDropDisplayNames(drops);
  const label = new Map(drops.map((d) => [d.id, d.name || labels.get(d.id) || `Drop ${d.id}`]));
  const rows = (await pool.query(
    `SELECT d.id AS drop_id, d.launch_date, s.style_code, s.name AS style_name
       FROM styles s JOIN drops d ON d.id = s.drop_id
      ORDER BY d.launch_date DESC NULLS LAST, d.id DESC, s.style_code`
  )).rows.map((r) => ({ ...r, drop_label: label.get(r.drop_id) }));
  const inDrops = mu.productList(rows, deriveProductCode);
  const [others, deals] = await Promise.all([allProducts.list(pool, new Set(inDrops.map((p) => p.product_code))), bundles.list()]);
  res.json({ products: [...inDrops, ...others], bundles: deals.map(({ id, label }) => ({ id, label })) });
}));

router.get('/concepts', route(async (req, res) => {
  const list = await vocab.listConcepts();
  res.json({ concepts: list.map((c) => ({ name: c.name, group: c.group || null })) });
}));

// ---------- The videos ----------
router.get('/videos', route(async (req, res) => {
  const rows = (await pool.query(
    `SELECT ${COLUMNS} FROM meta_uploads u LEFT JOIN users us ON us.id = u.uploaded_by_user_id
      WHERE u.hidden_at IS NULL AND NOT u.from_concept AND (u.meta_status IS DISTINCT FROM 'done' OR u.meta_done_at > now() - interval '60 days')
      ORDER BY u.created_at DESC, u.id DESC LIMIT 300`
  )).rows;
  res.json({ videos: rows.map(publicRow), chunk_bytes: mu.CHUNK_BYTES, max_bytes: mu.MAX_BYTES, max_still_bytes: mu.MAX_STILL_BYTES });
}));

// Starts an upload. The same file dragged in again by the same person (an upload that stopped part-way) carries on where it was.
router.post('/videos', route(async (req, res) => {
  const name = String((req.body && req.body.file_name) || '').trim().slice(0, 200);
  const size = Number(req.body && req.body.size);
  const problem = mu.fileProblem({ name, size, stillsOnly: Boolean(req.conceptStills) });
  if (problem) throw fail(400, problem);
  // v3.1.0: a still uploaded on a concept's row belongs to that concept: its drop, product and name come from there
  const concept = req.conceptStills ? await cs.target(pool, req.body) : null;
  const num = (v, max) => (Number.isFinite(Number(v)) && Number(v) > 0 && Number(v) < max ? Number(v) : null);
  const userId = req.user ? req.user.id : null;
  const again = (await pool.query(
    `SELECT id FROM meta_uploads WHERE upload_status = 'uploading' AND hidden_at IS NULL AND file_name = $1 AND size = $2
        AND uploaded_by_user_id IS NOT DISTINCT FROM $3 AND created_at > now() - interval '2 days'
        AND from_concept = $4 AND creative_asset_id IS NOT DISTINCT FROM $5 AND drop_creative_id IS NOT DISTINCT FROM $6
      ORDER BY id DESC LIMIT 1`, [name, size, userId, Boolean(concept), concept ? concept.creative_asset_id : null, concept ? concept.drop_creative_id : null]
  )).rows[0];
  const id = again ? again.id : (await pool.query(
    `INSERT INTO meta_uploads (file_name, size, seconds, width, height, uploaded_by_user_id, from_concept, creative_asset_id, drop_creative_id, drop_id, product_code, concept_name)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
    [name, size, num(req.body.seconds, 100000), num(req.body.width, 20000), num(req.body.height, 20000), userId,
      Boolean(concept), ...(concept ? [concept.creative_asset_id, concept.drop_creative_id, concept.drop_id, concept.product_code, concept.concept_name] : [null, null, null, null, null])]
  )).rows[0].id;
  const [v] = await uploadsByIds([id]);
  res.status(201).json({ video: publicRow(v), chunk_bytes: mu.CHUNK_BYTES });
}));

// v3.1.0: ads made from someone's own clips on the AI Ads Builder page (routes/aiUploads.js). They aren't a drop product's, so they're added
// here, where what each is for gets picked, and go to Meta like any other video. The file is the finished ad in 2. ADS OUT: nothing is copied.
router.post('/from-ads', route(async (req, res) => {
  const ids = idList(req.body && req.body.video_ids);
  if (!ids.length) throw fail(400, 'Pick at least one ad first.');
  const ads = (await pool.query(
    `SELECT v.id, v.file_path, v.hook, v.seconds, v.concept_name, v.thumb, j.runner, j.brief
       FROM ai_builder_videos v JOIN ai_builder_jobs j ON j.id = v.job_id
      WHERE v.id = ANY($1::int[]) AND v.hidden_at IS NULL AND j.runner = 'cloud' AND j.brief->'cloud' ? 'upload_set' ORDER BY v.id`, [ids]
  )).rows;
  if (!ads.length) throw fail(404, "Those ads aren't there any more. Refresh the page.");
  const { client, base } = await store.connected();
  const approved = await vocab.listConcepts();
  let added = 0;
  for (const ad of ads) {
    const filePath = am.videoDropboxPath(ad, ad, base);
    const file = filePath ? await client.getMetadata(filePath) : null;
    if (!file || file['.tag'] !== 'file') throw fail(409, `“${ad.hook || 'That ad'}” isn't in Dropbox where it was saved (it may have been moved or renamed).`);
    const style = ad.brief.cloud.concept_name;
    added += (await pool.query(
      `INSERT INTO meta_uploads (file_name, size, file_path, upload_status, uploaded_bytes, thumb, seconds, concept_name, hook, uploaded_by_user_id, ai_video_id)
       VALUES ($1, $2, $3, 'ready', $2, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (ai_video_id) WHERE ai_video_id IS NOT NULL AND hidden_at IS NULL DO NOTHING`,
      // shown as what the person called the clips: the file's own name ("v1_song-from-….mp4") says little
      [`${ad.brief.cloud.product_name || 'Ad'}.mp4`, file.size || 0, file.path_display || filePath, ad.thumb, ad.seconds, style && style !== AI_PICK ? mu.approvedConcept(approved, style) : null, ad.hook || null, req.user ? req.user.id : null, ad.id]
    )).rowCount;
  }
  res.status(201).json({ added, already: ads.length - added });
}));

// One piece of the video. Pieces come in order; a piece that isn't the next one gets 409 with where to carry on from.
router.put('/videos/:id/data', express.raw({ type: () => true, limit: mu.CHUNK_BYTES + 1024 }), route(async (req, res) => {
  const id = ab.positiveId(req.params.id);
  const v = id ? (await pool.query(
    `SELECT id, file_name, size, upload_status, upload_session, uploaded_bytes, created_at FROM meta_uploads WHERE id = $1 AND hidden_at IS NULL`, [id]
  )).rows[0] : null;
  if (!v) throw fail(404, gone(req));
  if (v.upload_status !== 'uploading') return res.json({ uploaded_bytes: Number(v.uploaded_bytes), done: true });
  const done = await receivePiece({
    db: pool,
    table: 'meta_uploads',
    row: v,
    offset: Number(req.query.offset),
    buffer: req.body,
    check: async (first) => {
      if (!isStill(v) || mu.stillBytesOk(first)) return;
      await pool.query('UPDATE meta_uploads SET hidden_at = now(), open_frames = NULL WHERE id = $1', [v.id]);
      throw fail(400, "It isn't really a JPG or PNG inside (an iPhone photo with its name changed, perhaps). Export it as a JPG, then upload that.");
    },
    place: async () => {
      const { client, base } = await store.connected();
      return { client, target: mu.uploadPath(base, v.file_name, am.todayInAustralia()) };
    },
  });
  res.status(done.status).json(done.body);
}));

router.put('/videos/:id/thumb', express.raw({ type: () => true, limit: mu.MAX_THUMB_BYTES }), route(async (req, res) => {
  const id = ab.positiveId(req.params.id);
  if (!id || !mu.isJpeg(req.body)) throw fail(400, 'That still has to be a JPEG.');
  const r = await pool.query('UPDATE meta_uploads SET thumb = $2 WHERE id = $1 AND hidden_at IS NULL', [id, req.body]);
  if (!r.rowCount) throw fail(404, gone(req));
  res.json({ ok: true });
}));

router.get('/videos/:id/thumb', (req, res) => {
  const id = ab.positiveId(req.params.id);
  if (!id) return res.status(404).end();
  pool.query('SELECT thumb FROM meta_uploads WHERE id = $1', [id]).then((r) => {
    const data = r.rows[0] && r.rows[0].thumb;
    if (!data) return res.status(404).end();
    res.set('Cache-Control', 'private, max-age=86400');
    res.type('image/jpeg').end(data);
  }).catch(() => res.status(500).end());
});

// Watching it: the full-size file, from a 4-hour Dropbox link. A still (v3.1.0) comes through the app, so the browser can read it too.
router.get('/videos/:id/play', route(async (req, res) => {
  const v = await oneUpload(req);
  if (v.upload_status !== 'ready') throw fail(409, wordFor(v, "That video hasn't finished uploading."));
  const { client } = await store.connected();
  const full = (await pool.query('SELECT file_path FROM meta_uploads WHERE id = $1', [v.id])).rows[0];
  if (isStill(v)) {
    const file = await client.openDownload(full.file_path);
    res.set({ 'Content-Type': mu.stillType(v.file_name), 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' });
    if (file.size) res.set('Content-Length', String(file.size));
    file.stream.on('error', () => res.destroy());
    res.on('close', () => file.stream.destroy());
    file.stream.pipe(res);
    return;
  }
  res.redirect(await client.playLink(full.file_path));
}));

router.patch('/videos/:id', route(async (req, res) => {
  const v = await oneUpload(req);
  if (['queued', 'working', 'done'].includes(v.meta_status)) throw fail(409, wordFor(v, 'That video has already gone to Meta.'));
  const body = req.body || {};
  const sets = [];
  const vals = [v.id];
  const set = (col, val) => { vals.push(val); sets.push(`${col} = $${vals.length}`); };
  const text = (t, max) => String(t == null ? '' : t).replace(/\s+/g, ' ').trim().slice(0, max) || null;
  if ('concept_name' in body) {
    const picked = text(body.concept_name, 120);
    set('concept_name', picked ? mu.approvedConcept(await vocab.listConcepts(), picked) : null);
  }
  if ('hook' in body) set('hook', text(body.hook, 300));
  if ('product' in body) {
    const p = body.product;
    const deal = p && typeof p === 'object' && p.bundle ? bundles.known(String(p.bundle)) : null;
    if (p && p.bundle && !deal) throw fail(400, "That bundle isn't on the website any more. Refresh the page, then pick another.");
    set('bundle', deal ? deal.id : null); // v3.2.8
    if (p === 'none') { set('no_product', true); set('drop_id', null); set('product_code', null); }
    else if (deal) { set('no_product', false); set('drop_id', null); set('product_code', null); }
    else if (p && typeof p === 'object') {
      const dropId = ab.positiveId(p.drop_id) || null;
      const code = String(p.product_code || '').trim().toUpperCase().slice(0, 64);
      if (!code || (p.drop_id && !dropId)) throw fail(400, 'Pick a product from the list.');
      if (!dropId && !(await allProducts.find(pool, code))) throw fail(400, "That product isn't in the product list. Pick another."); // v3.2.3: a product with no drop
      const ok = !dropId || (await pool.query('SELECT style_code FROM styles WHERE drop_id = $1', [dropId])).rows.some((s) => deriveProductCode(s.style_code) === code);
      if (!ok) throw fail(400, "That product isn't on that drop any more. Pick another.");
      set('no_product', false); set('drop_id', dropId); set('product_code', code);
    } else { set('no_product', false); set('drop_id', null); set('product_code', null); }
  }
  if (sets.length) await pool.query(`UPDATE meta_uploads SET ${sets.join(', ')} WHERE id = $1`, vals);
  const [row] = await uploadsByIds([v.id]);
  res.json({ video: publicRow(row) });
  if ('product' in body) lookAhead([row]);
}));

// v3.2.8 (WNDRR, 30 Dec 2026: "click apply to all and it fills in the product and another one for the concept"): what: 'product' or 'concept'.
// Only uploads still waiting on this page change.
router.post('/videos/:id/apply', route(async (req, res) => {
  const v = await oneUpload(req);
  const { what } = req.body || {};
  const to = [...new Set((Array.isArray(req.body && req.body.video_ids) ? req.body.video_ids : []).map(ab.positiveId).filter(Boolean))].filter((id) => id !== v.id).slice(0, 300);
  const columns = { product: ['no_product', 'drop_id', 'product_code', 'bundle'], concept: ['concept_name'] }[what];
  if (!columns) throw fail(400, 'Apply what? The product or the concept.');
  if (what === 'product' && !productChosen(v)) throw fail(400, 'Pick what this one is for first.');
  if (what === 'concept' && !v.concept_name) throw fail(400, 'Pick a concept first.');
  const changed = (await pool.query(
    `UPDATE meta_uploads u SET ${columns.map((c) => `${c} = s.${c}`).join(', ')} FROM meta_uploads s
      WHERE s.id = $1 AND u.id = ANY($2::int[]) AND u.hidden_at IS NULL AND NOT u.from_concept AND (u.meta_status IS NULL OR u.meta_status = 'failed') RETURNING u.id`, [v.id, to]
  )).rows.map((r) => r.id);
  const rows = await uploadsByIds(changed);
  res.json({ videos: rows.map(publicRow) });
  if (what === 'product') lookAhead(rows);
}));

// v3.2.8: which colour is on screen first is worked out as soon as the product is picked, so the window opens without a wait. It's asked for
// again there, so a problem here only means that one waits a moment.
async function colourPage(v, info, deps) {
  return firstColour.forUpload(pool, v.id, { productCode: v.product_code, name: info.fullName, colourNames: aim.stockColours(info.catalogue, info.codes), still: isStill(v) }, deps);
}
function lookAhead(rows) {
  if (!providers.providerConfig('anthropic').configured) return;
  const byProduct = new Map();
  rows.filter((v) => v && v.product_code).forEach((v) => byProduct.set(groupOf(v), [...(byProduct.get(groupOf(v)) || []), v]));
  byProduct.forEach((list) => {
    aim.productInfo(list[0].drop_id, list[0].product_code)
      .then((info) => Promise.all(list.map((v) => colourPage(v, info))))
      .catch((e) => console.warn(`[first-colour] ${list[0].product_code}: ${e.message}`));
  });
}

// The text on screen, read by Claude (the same Claude key as Write new text). The browser sends a few stills from the first
// seconds of the video, where the hook is. With none (a video added on another computer, or one Dropbox won't let the browser
// read), it reads the still saved when the video was added. It fills the Text on screen box only while that's empty, unless
// someone pressed Read from video (replace).
router.post('/videos/:id/read-text', route(async (req, res) => {
  const v = await oneUpload(req);
  if (['queued', 'working', 'done'].includes(v.meta_status)) throw fail(409, wordFor(v, 'That video has already gone to Meta.'));
  const body = req.body || {};
  let frames = (Array.isArray(body.frames) ? body.frames : []).slice(0, mu.MAX_FRAMES).map(mu.frameBuffer).filter(Boolean);
  // v3.2.8: the opening is kept until it's sent, to tell which colour is on screen first; what was worked out from less is worked out again
  if (frames.length) await pool.query('UPDATE meta_uploads SET open_frames = $2::bytea[], first_colour = NULL WHERE id = $1', [v.id, frames.slice(0, 3)]);
  if (frames.length && v.product_code) lookAhead([v]);
  if (!frames.length) {
    const saved = (await pool.query('SELECT thumb FROM meta_uploads WHERE id = $1', [v.id])).rows[0];
    if (saved && saved.thumb) frames = [saved.thumb];
  }
  if (!frames.length) throw fail(409, isStill(v) ? "This still can't be read yet. Try again once it has uploaded." : "There's no still of this video to read yet. Try again once it has uploaded.");
  const prompt = mu.readTextPrompt(frames.length, { still: isStill(v) });
  let answer;
  try {
    answer = await copyAi.callModel({
      system: prompt.system,
      maxTokens: 2000,
      messages: [{
        role: 'user',
        content: [
          ...frames.map((b) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: b.toString('base64') } })),
          { type: 'text', text: prompt.text },
        ],
      }],
    });
  } catch (err) {
    if (err instanceof copyAi.AiError) throw fail(err.code === 'not_configured' ? 503 : 502, `Couldn't read the text: ${err.message}`);
    throw err;
  }
  const found = mu.readTextAnswer(answer.text);
  if (found) {
    await pool.query(
      `UPDATE meta_uploads SET hook = $2 WHERE id = $1${body.replace ? '' : " AND (hook IS NULL OR btrim(hook) = '')"}`, [v.id, found]
    );
  }
  const [row] = await uploadsByIds([v.id]);
  res.json({ text: found, video: publicRow(row) });
}));

router.delete('/videos/:id', route(async (req, res) => {
  const v = await oneUpload(req);
  if (['queued', 'working'].includes(v.meta_status)) throw fail(409, wordFor(v, "That video is being sent to Meta, so it can't come off the page yet."));
  // v3.1.0: a concept's still that's in Meta is what its row counts as uploaded, so it stays
  if (req.conceptStills && v.meta_status === 'done') throw fail(409, "That still is already in Meta, so it stays on the concept. Switch the ad off in Ads Manager instead.");
  await pool.query('UPDATE meta_uploads SET hidden_at = now(), open_frames = NULL WHERE id = $1', [v.id]);
  res.json({ ok: true });
}));

// ---------- The check window (the same one as Upcoming Drops) ----------
const productChosen = (v) => v.no_product || Boolean(v.product_code) || Boolean(v.bundle) || v.from_concept;
const groupOf = (v) => (v.bundle ? `bundle|${v.bundle}` : v.product_code ? `${v.drop_id || ''}|${v.product_code}` : v.from_concept && v.drop_id ? `drop|${v.drop_id}|${v.concept_name}` : 'none');

const COLOUR_WAIT_MS = 25000;

// v3.1.0: an Overall Drop Creative still is for the whole drop, not one product: named the way the team names them
// ("…_DECEMBER DROP 2_OTHER_*_Image_Single_*_RANGE LAYOUT_New Arrivals"), with the text, headline and link of the team's last ad of the
// same concept to start from (one light look in Meta). Nothing is made up: with no such ad the text is left to write.
async function wholeDropCopy(conceptName) {
  let last = null;
  try {
    const ad = await cs.lastAdOf(pool, conceptName);
    if (ad) last = await meta.adCopy(ad.meta_ad_id);
  } catch (err) {
    if (err && err.rateLimited) throw err;
    last = null;
  }
  const from = last && (last.primary_text || last.link || last.headline) ? last : null;
  const what = conceptName || 'whole-drop';
  return {
    primary_text: from ? from.primary_text : '',
    headline: from ? from.headline : '',
    link: (from && from.link) || 'https://www.wndrr.com',
    check_text: true, // shown in amber: it isn't this drop's own text, and the ad goes in switched on
    text_note: from
      ? `From your last ${what} ad (${from.ad_name}). Change anything that was about that drop${from.link ? ', and check the link' : ". That ad's link couldn't be read, so check the link"}.`
      : `No past ${what} ad to copy from, so write the ad text and headline, and check the link.`,
  };
}

router.post('/preview', route(async (req, res) => {
  if (!meta.configured()) throw meta.notConfigured();
  const ids = idList(req.body && req.body.video_ids);
  if (!ids.length) throw fail(400, req.conceptStills ? 'Upload a still first.' : 'Pick at least one video or still first.');
  const videos = (await uploadsFor(req, ids)).filter((v) => v.upload_status === 'ready');
  if (!videos.length) throw fail(404, req.conceptStills ? "Those stills aren't there any more. Refresh the page." : "Those aren't on Meta Upload any more.");
  const unset = videos.filter((v) => !productChosen(v));
  if (unset.length) throw fail(400, `Pick what ${unset.length === 1 ? `“${unset[0].file_name}” is` : `${unset.length} of them are`} for first: a product, a bundle, or No product.`);

  // v3.1.8: a still on a drop's concept starts on the DROPS library; on Meta Upload the person picks (UGC, core, promotions, a drop)
  const { libraries, campaign, dropCampaign, nextBatch } = await aim.metaBasics({ drop: Boolean(req.conceptStills), choose: Boolean(req.body.choose_library) });
  const date = am.todayInAustralia();
  const creators = await aim.creatorNames();
  const groups = new Map();
  videos.forEach((v) => {
    const key = v.no_product ? 'none' : groupOf(v);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(v);
  });

  // v3.2.9: each ad's text is written by AI once the window is open (POST /captions); one written before is shown straight away
  const canWrite = providers.providerConfig(providers.DEFAULT_PROVIDER).configured;
  const forWriter = (v) => ({ id: v.id, hook: v.hook, still: isStill(v) });
  const written = (what, list) => (canWrite ? captions.kept(pool, 'meta_uploads', what, list.map(forWriter)) : new Map());
  const byId = new Map();
  const types = new Set();
  let firstDrop = null;
  const media = (v) => (isStill(v) ? 'image' : 'video');
  for (const [key, list] of groups) {
    if (key.startsWith('drop|')) {
      const drop = await aim.dropInfo(list[0].drop_id);
      if (!firstDrop) firstDrop = drop;
      const conceptName = await cs.approvedName(pool, list[0].concept_name);
      const copy = await wholeDropCopy(conceptName);
      list.forEach((v) => {
        byId.set(v.id, {
          product_label: `${drop.label || 'Whole drop'} · whole drop`,
          name: (creator) => am.aiAdName({ date, productName: drop.label || '', productCategory: 'OTHER', productType: 'OTHER', hook: v.hook, conceptName, creator, urlLinkPage: 'new_arrivals', mediaType: media(v) }),
          product_type: 'OTHER',
          ...copy,
          text_from_hook: false,
          can_write_copy: false,
        });
      });
      continue;
    }
    // v3.2.8: a bundle on the website: its own page, and named the way the team names them ("…_3 FOR $100 BUNDLE_…_Sale/Bundle Page")
    if (key.startsWith('bundle|')) {
      const deal = bundles.bundleOf(list[0].bundle);
      types.add(am.BUNDLE_TYPE);
      const have = await written(deal.id, list);
      list.forEach((v) => {
        byId.set(v.id, {
          product_label: deal.label,
          name: (creator) => am.aiAdName({ date, productName: deal.name, productCategory: '', productType: am.BUNDLE_TYPE, hook: v.hook, conceptName: v.concept_name, creator, urlLinkPage: 'sale_bundle', mediaType: media(v) }),
          product_type: am.BUNDLE_TYPE,
          primary_text: have.get(v.id) || bundles.copyFor(deal, am.hookLine(v.hook)),
          text_from_hook: Boolean(am.hookLine(v.hook)),
          text_note: have.has(v.id) ? captions.NOTE_BUNDLE : v.hook ? 'Starts with the text on screen, then the bundle.' : 'The bundle, from the website.',
          write_caption: canWrite && !have.has(v.id),
          headline: deal.headline,
          link: deal.url,
          link_note: "Goes to this bundle's page on the website.",
          can_write_copy: true,
        });
      });
      continue;
    }
    if (key === 'none') {
      list.forEach((v) => {
        const hookText = am.hookCopy({ hook: v.hook, productName: '', colours: [] });
        byId.set(v.id, {
          product_label: 'No product',
          name: (creator) => am.aiAdName({ date, productName: '', productCategory: '', productType: '', hook: v.hook, conceptName: v.concept_name, creator, urlLinkPage: 'home', mediaType: media(v) }),
          product_type: '',
          primary_text: hookText,
          text_from_hook: Boolean(hookText),
          text_note: hookText ? 'Starts with the text on screen. No product, so check the headline and link.' : 'No product, so write the ad text and headline, and check the link.',
          headline: '',
          link: 'https://www.wndrr.com',
          can_write_copy: false,
        });
      });
      continue;
    }
    const info = await aim.productInfo(list[0].drop_id, list[0].product_code);
    if (!firstDrop && info.drop.id) firstDrop = info.drop;
    const spelt = new Map(); // v3.1.0: a concept row's still has the concept's own name; the ad name has the team's approved spelling
    for (const v of list) if (v.from_concept) spelt.set(v.id, await cs.approvedName(pool, v.concept_name));
    if (info.productType) types.add(info.productType);
    const { texts } = await aim.hookTextsFor(list, info);
    const needCopy = list.some((v) => !texts.get(v.id));
    // v3.2.8: the page of the colour that's on screen first; one that can't be told in time keeps the product's own link
    const pages = new Map();
    if (providers.providerConfig('anthropic').configured) {
      await Promise.all(list.map((v) => Promise.race([colourPage(v, info), new Promise((r) => { setTimeout(() => r(null), COLOUR_WAIT_MS); })])
        .then((found) => { if (found) pages.set(v.id, found); }, (e) => console.warn(`[first-colour] upload ${v.id}: ${e.message}`))));
    }
    const pc = await aim.productCopy({ needLink: list.some((v) => !pages.has(v.id)), productCode: list[0].product_code, fullName: info.fullName, campaignId: info.drop.id && dropCampaign ? dropCampaign.id : null, needCopy }); // no drop: not in the drops' library
    const ownNote = pc.copySource === 'approved' ? "From this product's approved copy in Ad Setup."
      : pc.copySource === 'written' ? "From this product's latest copy in Ad Setup (not approved yet)."
        : pc.copySource === 'creative_library' ? `This product has no copy in Ad Setup, so it's from its newest Creative Library ad${pc.fromAd && pc.fromAd.ad_name ? ` (${pc.fromAd.ad_name})` : ''}. Check it fits.`
          : 'This product has no ad text in Ad Setup yet, so write it (or press Write new text).';
    const have = await written(list[0].product_code, list);
    list.forEach((v) => {
      const fromHook = texts.get(v.id);
      const mayWrite = canWrite && (Boolean(fromHook) || !['approved', 'written'].includes(pc.copySource)); // someone's own copy in Ad Setup stays
      const page = pages.get(v.id);
      // no page: its own link, never a guess at the colour, and it always says to check
      const said = page ? firstColour.linkNote(page, { still: isStill(v) })
        : { check: true, note: !pc.link ? "This product's page wasn't found on the website, so paste its link." : pc.linkNote ? `Link: ${pc.linkNote}` : `The ${isStill(v) ? 'colour' : 'first colour'} couldn't be matched to the website, so check this is the right page.` };
      byId.set(v.id, {
        // v3.2.8 (WNDRR: "we dont need that, just the style name"): the drop only beside a still on its drop's own concept
        product_label: `${am.productTitle(info.fullName)} · ${(v.from_concept && info.drop.label) || ''}`.replace(/ · $/, ''),
        name: (creator) => am.aiAdName({ date, productName: info.productName, productCategory: info.productCategory, productType: info.productType, hook: v.hook, conceptName: spelt.get(v.id) || v.concept_name, creator, mediaType: media(v) }),
        product_type: info.productType || '',
        primary_text: (mayWrite && have.get(v.id)) || fromHook || pc.primaryText,
        text_from_hook: Boolean(fromHook),
        write_caption: mayWrite && !have.has(v.id),
        text_note: mayWrite && have.has(v.id) ? captions.NOTE : fromHook ? 'Starts with the text on screen, then the product and its colours.' : ownNote,
        headline: pc.headline,
        link: (page && page.url) || pc.link || '',
        link_note: said.note,
        check_link: said.check,
        can_write_copy: true,
      });
    });
  }

  const items = videos.map((v) => {
    const f = byId.get(v.id);
    // A video that didn't reach Meta keeps what was typed for it last time.
    const was = v.meta_status === 'failed' && v.meta_payload ? v.meta_payload : null;
    // v3.1.0: a still starts with "*" (no one on camera), as the team names its stills; anyone in it can be typed over it
    const creator = (v.meta_payload && v.meta_payload.creator) || (isStill(v) ? '*' : '');
    return {
      video_id: v.id,
      is_still: isStill(v),
      has_thumb: v.has_thumb,
      thumb_url: `${req.baseUrl || '/api/meta-upload'}/videos/${v.id}/thumb`,
      file_name: v.file_name,
      concept_name: v.concept_name,
      hook: v.hook,
      already: busyOrDone(v) ? v.meta_status : null,
      meta_ad_name: v.meta_ad_name,
      name: f.name(creator),
      creator,
      creator_from: creator ? 'this_video' : null,
      footage_group: null,
      product_label: f.product_label,
      product_type: (was && was.product_type) || f.product_type,
      primary_text: (was && was.primary_text) || f.primary_text,
      text_from_hook: f.text_from_hook,
      text_note: was ? 'What was typed last time (it didn’t reach Meta).' : f.text_note,
      check_text: !was && Boolean(f.check_text),
      write_caption: !was && Boolean(f.write_caption),
      caption_group: groupOf(v),
      headline: (was && was.headline) || f.headline,
      description: (was && was.description) || am.DROP_DESCRIPTION,
      link: (was && was.link) || f.link,
      link_note: was && was.link ? '' : f.link_note || '',
      check_link: !(was && was.link) && Boolean(f.check_link),
      cta: (was && was.cta) || 'SHOP_NOW',
      can_write_copy: f.can_write_copy,
    };
  });

  res.json({
    mode: 'upload',
    libraries, // v3.1.8: to pick from
    drop_id: firstDrop ? firstDrop.id : null,
    ...(await aim.libraryView(campaign, firstDrop ? firstDrop.label : null)),
    next_batch: nextBatch, // v3.1.9
    new_adset_name: firstDrop
      ? am.newAdSetName({ dropName: firstDrop.label, launchDate: firstDrop.launch_date, batchNumber: nextBatch })
      : am.newAdSetName({ dropName: 'Misc', launchDate: date, batchNumber: nextBatch }),
    note: req.conceptStills ? 'Filled in from the concept. Check every box, then press Create.'
      : `Each ad is filled in from what you picked for ${videos.every(isStill) ? 'its still' : videos.some(isStill) ? 'it' : 'its video'}. Check every box, then press Create.`,
    display_link: am.DISPLAY_LINK,
    product_types: [...new Set([...types, ...am.SEND_TYPES])],
    creators,
    cta_options: am.CTA_OPTIONS,
    can_write_copy: canWrite,
    items,
  });
}));

router.post('/library', aim.libraryRoute); // v3.1.8: another creative library was picked in the window

router.post('/write-copy', route(async (req, res) => {
  const id = ab.positiveId(req.body && req.body.video_id);
  const [v] = id ? await uploadsFor(req, [id]) : [];
  if (!v) throw fail(404, gone(req));
  if (!v.product_code && !v.bundle) throw fail(400, 'New text needs a product or a bundle. With neither, write it yourself.');
  res.json({ options: await aim.writeCopyOptions({ dropId: v.drop_id, productCode: v.product_code, bundle: v.bundle ? bundles.bundleOf(v.bundle) : null, video: { ...v, still: isStill(v) }, previous: req.body.previous }) });
}));

// v3.2.9: the first text of each ad (the window asks once it's open, one product or bundle at a time)
router.post('/captions', route(async (req, res) => {
  aim.needWriter();
  const videos = (await uploadsFor(req, idList(req.body && req.body.video_ids))).filter((v) => v.product_code || v.bundle);
  if (!videos.length) throw fail(404, gone(req));
  const groups = new Map();
  videos.forEach((v) => groups.set(groupOf(v), [...(groups.get(groupOf(v)) || []), v]));
  const out = [];
  for (const list of groups.values()) {
    const { bundle, product_code: code, drop_id: dropId } = list[0];
    const subject = bundle ? { bundle: bundles.bundleOf(bundle) } : await aim.captionSubject(await aim.productInfo(dropId, code));
    const wrote = await captions.first(pool, 'meta_uploads', { what: bundle || code, subject, videos: list.map((v) => ({ id: v.id, hook: v.hook, still: isStill(v) })) });
    out.push(...wrote.map((c) => ({ video_id: c.id, text: c.text, note: bundle ? captions.NOTE_BUNDLE : captions.NOTE })));
  }
  res.json({ captions: out });
}));

router.post('/send', route(async (req, res) => {
  if (!meta.configured()) throw meta.notConfigured();
  const raw = Array.isArray(req.body && req.body.ads) ? req.body.ads.slice(0, MAX_ADS) : [];
  if (!raw.length) throw fail(400, 'No ads to send.');
  const cleaned = raw.map(am.cleanAd);
  const videos = await uploadsFor(req, cleaned.map((c) => c.ad.video_id).filter(Boolean));
  const byId = new Map(videos.map((v) => [v.id, v]));
  const problems = [];
  cleaned.forEach((c, i) => {
    const v = byId.get(c.ad.video_id);
    const list = [...c.problems];
    if (!v) list.push(gone(req).replace(/^That/, 'This'));
    else if (v.upload_status !== 'ready') list.push("This video hasn't finished uploading.");
    else if (busyOrDone(v)) list.push(v.meta_status === 'done' ? 'This video is already in Meta.' : 'This video is already being sent.');
    if (list.length) problems.push({ index: i, video_id: c.ad.video_id, problems: list.map((t) => wordFor(v, t)) });
  });
  const names = cleaned.map((c) => c.ad.name.toLowerCase());
  names.forEach((n, i) => { if (n && names.indexOf(n) !== i) problems.push({ index: i, video_id: cleaned[i].ad.video_id, problems: ['Two ads have the same name. Change one.'] }); });

  const { campaign, sets, adSet: chosen, batch } = await aim.chooseAdSet(req.body);
  if (problems.length) return res.status(400).json({ error: 'Some ads need fixing first.', problems });
  const adSet = chosen.id ? chosen : { id: await meta.createAdSet(campaign.id, chosen.name, (await aim.adSetToCopy(campaign, sets)).template), name: chosen.name };

  let queued = 0;
  for (const c of cleaned) {
    const ad = { ...c.ad, name: am.withBatch(c.ad.name, batch), campaign_id: campaign.id };
    const r = await pool.query(
      `UPDATE meta_uploads SET meta_status = 'queued', meta_step = NULL, meta_error = NULL, meta_warnings = '[]'::jsonb,
              meta_payload = $2, meta_adset_id = $3, meta_adset_name = $4, meta_ad_name = $5,
              meta_sent_by_user_id = $6, meta_sent_at = now(), meta_done_at = NULL, open_frames = NULL
        WHERE id = $1 AND upload_status = 'ready' AND hidden_at IS NULL AND (meta_status IS NULL OR meta_status = 'failed')`,
      [ad.video_id, JSON.stringify(ad), adSet.id, adSet.name, ad.name, req.user ? req.user.id : null]
    );
    queued += r.rowCount;
  }
  aim.kick();
  res.json({ queued, campaign: { id: campaign.id, name: campaign.name }, adset: { id: adSet.id, name: adSet.name, new: !chosen.id } }); // new: made now, switched off (v2.9.9)
}));

// ---------- v3.1.0: /api/concept-stills ----------
// The same upload, check window and queue for a still uploaded on its concept's row, open to everyone who can send that page's video ads to
// Meta (Upcoming Drops), without opening the rest of Meta Upload to them: only these addresses, and only stills from a concept's row.
const conceptStills = express.Router();
const CONCEPT_STILLS_ALLOWED = [
  ['POST', /^\/videos$/], ['PUT', /^\/videos\/\d+\/(data|thumb)$/], ['GET', /^\/videos\/\d+\/(thumb|play)$/], ['DELETE', /^\/videos\/\d+$/],
  ['POST', /^\/(preview|library|write-copy|send)$/],
];
conceptStills.use((req, res, next) => {
  if (!CONCEPT_STILLS_ALLOWED.some(([method, path]) => method === req.method && path.test(req.path))) return res.status(404).json({ error: 'Not found' });
  req.conceptStills = true;
  return next();
}, router);

module.exports = { router, conceptStills };
