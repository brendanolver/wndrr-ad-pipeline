// Meta Upload (v2.4.6): /api/meta-upload, its own page in the sidebar.
// (WNDRR, 10 Dec 2026: "a section … that does exactly what it does in the upcoming drops when we are sending ads to meta, but its
// more for like miscellaneous ones, so shez can drag/upload a video in and then it fills out the template and can get sent to meta")
//   GET    /products            the drops' products to pick from (newest drop first)
//   GET    /videos              the videos dragged in, newest first, with where each is up to in Meta
//   POST   /videos              starts one (name, size); PUT /videos/:id/data?offset=N sends it in 8 MB pieces to Dropbox
//                               (AI ADS BUILDER/META UPLOADS/<month>); PUT /videos/:id/thumb is a still the browser takes
//   GET    /concepts            the team's approved concepts (the same list as Ad Matching), for the Concept pick list (v2.4.7)
//   PATCH  /videos/:id          what it's for (a product, or no product), the concept, the text on screen
//   POST   /videos/:id/read-text  Claude reads the words on screen from a few stills of the video's first seconds (v2.4.7)
//   DELETE /videos/:id          takes it off the page (the file stays in Dropbox)
//   POST   /preview, /write-copy, /send   the same check window as Upcoming Drops (src/routes/aiMeta.js): the team's Meta
//                               template filled in, then queued as ads in the Creative Library campaign
//                               (switched on since v2.9.7; paused drafts before).
const express = require('express');
const { pool } = require('../db');
const ab = require('../lib/aiBuilder');
const am = require('../lib/aiMeta');
const mu = require('../lib/metaUpload');
const meta = require('../lib/metaWrite');
const store = require('../lib/dropboxStore');
const dbx = require('../lib/dropbox');
const providers = require('../lib/aiProviders');
const copyAi = require('../lib/copyAi');
const vocab = require('../lib/metaMatchingVocab');
const { deriveProductCode } = require('../lib/apparelmagic');
const { computeDropDisplayNames } = require('./drops');
const aim = require('./aiMeta');

const { route, fail, idList, MAX_ADS, busyOrDone } = aim;
const router = express.Router();
// A Meta object's own on/off switch (`status`), or null when Meta didn't say.
const onOff = (status) => (status === 'ACTIVE' ? true : status ? false : null);

const COLUMNS = `u.id, u.file_name, u.size, u.file_path, u.upload_status, u.uploaded_bytes, (u.thumb IS NOT NULL) AS has_thumb,
  u.seconds, u.width, u.height, u.drop_id, u.product_code, u.no_product, u.concept_name, u.hook, u.created_at,
  u.meta_status, u.meta_step, u.meta_error, u.meta_warnings, u.meta_payload, u.meta_ad_id, u.meta_ad_name, u.meta_adset_name,
  u.meta_sent_at, u.meta_done_at, us.name AS uploaded_by`;

async function uploadsByIds(ids) {
  if (!ids.length) return [];
  return (await pool.query(
    `SELECT ${COLUMNS} FROM meta_uploads u LEFT JOIN users us ON us.id = u.uploaded_by_user_id
      WHERE u.id = ANY($1::int[]) AND u.hidden_at IS NULL ORDER BY u.id`, [ids]
  )).rows;
}

async function oneUpload(req) {
  const id = ab.positiveId(req.params.id);
  const [v] = id ? await uploadsByIds([id]) : [];
  if (!v) throw fail(404, "That video isn't on Meta Upload any more.");
  return v;
}

const publicRow = (v) => {
  const { meta_payload: payload, file_path: filePath, ...rest } = v;
  return { ...rest, size: Number(v.size), uploaded_bytes: Number(v.uploaded_bytes), seconds: v.seconds == null ? null : Number(v.seconds), in_dropbox: Boolean(filePath) };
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
  res.json({ products: mu.productList(rows, deriveProductCode) });
}));

router.get('/concepts', route(async (req, res) => {
  const list = await vocab.listConcepts();
  res.json({ concepts: list.map((c) => ({ name: c.name, group: c.group || null })) });
}));

// ---------- The videos ----------
router.get('/videos', route(async (req, res) => {
  const rows = (await pool.query(
    `SELECT ${COLUMNS} FROM meta_uploads u LEFT JOIN users us ON us.id = u.uploaded_by_user_id
      WHERE u.hidden_at IS NULL AND (u.meta_status IS DISTINCT FROM 'done' OR u.meta_done_at > now() - interval '60 days')
      ORDER BY u.created_at DESC, u.id DESC LIMIT 300`
  )).rows;
  res.json({ videos: rows.map(publicRow), chunk_bytes: mu.CHUNK_BYTES, max_bytes: mu.MAX_BYTES });
}));

// Starts an upload. The same file dragged in again by the same person (an upload that stopped part-way) carries on where it was.
router.post('/videos', route(async (req, res) => {
  const name = String((req.body && req.body.file_name) || '').trim().slice(0, 200);
  const size = Number(req.body && req.body.size);
  if (!mu.validVideoName(name)) throw fail(400, `Only videos (${mu.VIDEO_EXTENSIONS.join(', ')}) can go to Meta from here.`);
  if (!Number.isSafeInteger(size) || size <= 0) throw fail(400, 'That file was empty.');
  if (size > mu.MAX_BYTES) throw fail(400, 'That video is over 1 GB, which is more than Meta takes. Export a smaller one.');
  const num = (v, max) => (Number.isFinite(Number(v)) && Number(v) > 0 && Number(v) < max ? Number(v) : null);
  const userId = req.user ? req.user.id : null;
  const again = (await pool.query(
    `SELECT id FROM meta_uploads WHERE upload_status = 'uploading' AND hidden_at IS NULL AND file_name = $1 AND size = $2
        AND uploaded_by_user_id IS NOT DISTINCT FROM $3 AND created_at > now() - interval '2 days'
      ORDER BY id DESC LIMIT 1`, [name, size, userId]
  )).rows[0];
  const id = again ? again.id : (await pool.query(
    `INSERT INTO meta_uploads (file_name, size, seconds, width, height, uploaded_by_user_id) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [name, size, num(req.body.seconds, 100000), num(req.body.width, 20000), num(req.body.height, 20000), userId]
  )).rows[0].id;
  const [v] = await uploadsByIds([id]);
  res.status(201).json({ video: publicRow(v), chunk_bytes: mu.CHUNK_BYTES });
}));

// One piece of the video. Pieces come in order; a piece that isn't the next one gets 409 with where to carry on from.
router.put('/videos/:id/data', express.raw({ type: () => true, limit: mu.CHUNK_BYTES + 1024 }), route(async (req, res) => {
  const id = ab.positiveId(req.params.id);
  const v = id ? (await pool.query(
    `SELECT id, file_name, size, upload_status, upload_session, uploaded_bytes, created_at FROM meta_uploads WHERE id = $1 AND hidden_at IS NULL`, [id]
  )).rows[0] : null;
  if (!v) throw fail(404, "That video isn't on Meta Upload any more.");
  if (v.upload_status !== 'uploading') return res.json({ uploaded_bytes: Number(v.uploaded_bytes), done: true });
  const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const piece = mu.checkPiece({ size: v.size, uploaded: v.uploaded_bytes, offset: Number(req.query.offset), length: body.length });
  if (!piece.ok) return res.status(409).json({ error: 'That piece came out of order.', code: piece.error, uploaded_bytes: Number(v.uploaded_bytes) });

  const offset = Number(req.query.offset);
  const { client, base } = await store.connected();
  const target = mu.uploadPath(base, v.file_name, am.todayInAustralia());
  let session = v.upload_session;
  let saved = null;
  try {
    if (piece.first && piece.last) saved = await client.upload(target, body);
    else if (piece.first) session = await client.uploadStart(body);
    else if (!piece.last) await client.uploadAppend(session, offset, body);
    else saved = await client.uploadFinish(session, offset, target, body);
  } catch (err) {
    // Dropbox lost the upload (it keeps an unfinished one for a few days, or the offsets no longer match): start again from the top.
    if (err instanceof dbx.DropboxError && err.status === 409 && !piece.first) {
      await pool.query(`UPDATE meta_uploads SET uploaded_bytes = 0, upload_session = NULL WHERE id = $1`, [v.id]);
      return res.status(409).json({ error: 'Dropbox lost the upload, so it starts again.', code: 'restart', uploaded_bytes: 0 });
    }
    throw err;
  }
  const r = saved
    ? await pool.query(
      `UPDATE meta_uploads SET uploaded_bytes = $3, upload_session = NULL, upload_status = 'ready', file_path = $4
        WHERE id = $1 AND uploaded_bytes = $2 RETURNING id`, [v.id, offset, piece.end, saved.path_display || saved.path_lower || target]
    )
    : await pool.query(
      `UPDATE meta_uploads SET uploaded_bytes = $3, upload_session = $4 WHERE id = $1 AND uploaded_bytes = $2 RETURNING id`,
      [v.id, offset, piece.end, session]
    );
  if (!r.rowCount) {
    const now = (await pool.query('SELECT uploaded_bytes FROM meta_uploads WHERE id = $1', [v.id])).rows[0];
    return res.status(409).json({ error: 'That piece came out of order.', code: 'out_of_order', uploaded_bytes: now ? Number(now.uploaded_bytes) : 0 });
  }
  res.json({ uploaded_bytes: piece.end, done: Boolean(saved) });
}));

router.put('/videos/:id/thumb', express.raw({ type: () => true, limit: mu.MAX_THUMB_BYTES }), route(async (req, res) => {
  const id = ab.positiveId(req.params.id);
  if (!id || !mu.isJpeg(req.body)) throw fail(400, 'That still has to be a JPEG.');
  const r = await pool.query('UPDATE meta_uploads SET thumb = $2 WHERE id = $1 AND hidden_at IS NULL', [id, req.body]);
  if (!r.rowCount) throw fail(404, "That video isn't on Meta Upload any more.");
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

// Watching it: the full-size file, from a 4-hour Dropbox link.
router.get('/videos/:id/play', route(async (req, res) => {
  const v = await oneUpload(req);
  if (v.upload_status !== 'ready') throw fail(409, "That video hasn't finished uploading.");
  const { client } = await store.connected();
  const full = (await pool.query('SELECT file_path FROM meta_uploads WHERE id = $1', [v.id])).rows[0];
  res.redirect(await client.playLink(full.file_path));
}));

router.patch('/videos/:id', route(async (req, res) => {
  const v = await oneUpload(req);
  if (['queued', 'working', 'done'].includes(v.meta_status)) throw fail(409, 'That video has already gone to Meta.');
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
    if (p === 'none') { set('no_product', true); set('drop_id', null); set('product_code', null); }
    else if (p && typeof p === 'object') {
      const dropId = ab.positiveId(p.drop_id);
      const code = String(p.product_code || '').trim().toUpperCase().slice(0, 64);
      if (!dropId || !code) throw fail(400, 'Pick a product from the list.');
      const ok = (await pool.query('SELECT style_code FROM styles WHERE drop_id = $1', [dropId])).rows.some((s) => deriveProductCode(s.style_code) === code);
      if (!ok) throw fail(400, "That product isn't on that drop any more. Pick another.");
      set('no_product', false); set('drop_id', dropId); set('product_code', code);
    } else { set('no_product', false); set('drop_id', null); set('product_code', null); }
  }
  if (sets.length) await pool.query(`UPDATE meta_uploads SET ${sets.join(', ')} WHERE id = $1`, vals);
  const [row] = await uploadsByIds([v.id]);
  res.json({ video: publicRow(row) });
}));

// The text on screen, read by Claude (the same Claude key as Write new text). The browser sends a few stills from the first
// seconds of the video, where the hook is. With none (a video added on another computer, or one Dropbox won't let the browser
// read), it reads the still saved when the video was added. It fills the Text on screen box only while that's empty, unless
// someone pressed Read from video (replace).
router.post('/videos/:id/read-text', route(async (req, res) => {
  const v = await oneUpload(req);
  if (['queued', 'working', 'done'].includes(v.meta_status)) throw fail(409, 'That video has already gone to Meta.');
  const body = req.body || {};
  let frames = (Array.isArray(body.frames) ? body.frames : []).slice(0, mu.MAX_FRAMES).map(mu.frameBuffer).filter(Boolean);
  if (!frames.length) {
    const saved = (await pool.query('SELECT thumb FROM meta_uploads WHERE id = $1', [v.id])).rows[0];
    if (saved && saved.thumb) frames = [saved.thumb];
  }
  if (!frames.length) throw fail(409, "There's no still of this video to read yet. Try again once it has uploaded.");
  const prompt = mu.readTextPrompt(frames.length);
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
  if (['queued', 'working'].includes(v.meta_status)) throw fail(409, "That video is being sent to Meta, so it can't come off the page yet.");
  await pool.query('UPDATE meta_uploads SET hidden_at = now() WHERE id = $1', [v.id]);
  res.json({ ok: true });
}));

// ---------- The check window (the same one as Upcoming Drops) ----------
const productChosen = (v) => v.no_product || Boolean(v.drop_id && v.product_code);

router.post('/preview', route(async (req, res) => {
  if (!meta.configured()) throw meta.notConfigured();
  const ids = idList(req.body && req.body.video_ids);
  if (!ids.length) throw fail(400, 'Pick at least one video first.');
  const videos = (await uploadsByIds(ids)).filter((v) => v.upload_status === 'ready');
  if (!videos.length) throw fail(404, "Those videos aren't on Meta Upload any more.");
  const unset = videos.filter((v) => !productChosen(v));
  if (unset.length) throw fail(400, `Pick what ${unset.length === 1 ? `“${unset[0].file_name}” is` : `${unset.length} of the videos are`} for first: a product, or No product.`);

  const { campaign, sets, defaults, nextBatch } = await aim.metaBasics();
  const date = am.todayInAustralia();
  const creators = await aim.creatorNames();
  const groups = new Map();
  videos.forEach((v) => {
    const key = v.no_product ? 'none' : `${v.drop_id}|${v.product_code}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(v);
  });

  const byId = new Map();
  const types = new Set();
  let firstDrop = null;
  for (const [key, list] of groups) {
    if (key === 'none') {
      list.forEach((v) => {
        const hookText = am.hookCopy({ hook: v.hook, productName: '', colours: [] });
        byId.set(v.id, {
          product_label: 'No product',
          name: (creator) => am.aiAdName({ date, productName: '', productCategory: '', productType: '', hook: v.hook, conceptName: v.concept_name, creator, urlLinkPage: 'home' }),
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
    if (!firstDrop) firstDrop = info.drop;
    if (info.productType) types.add(info.productType);
    const { texts } = await aim.hookTextsFor(list, info);
    const needCopy = list.some((v) => !texts.get(v.id));
    const pc = await aim.productCopy({ productCode: list[0].product_code, fullName: info.fullName, campaignId: campaign.id, needCopy });
    const ownNote = pc.copySource === 'approved' ? "From this product's approved copy in Ad Setup."
      : pc.copySource === 'written' ? "From this product's latest copy in Ad Setup (not approved yet)."
        : pc.copySource === 'creative_library' ? `This product has no copy in Ad Setup, so it's from its newest Creative Library ad${pc.fromAd && pc.fromAd.ad_name ? ` (${pc.fromAd.ad_name})` : ''}. Check it fits.`
          : 'This product has no ad text in Ad Setup yet, so write it (or press Write new text).';
    list.forEach((v) => {
      const fromHook = texts.get(v.id);
      byId.set(v.id, {
        product_label: `${am.productTitle(info.fullName)} · ${info.drop.label || ''}`.replace(/ · $/, ''),
        name: (creator) => am.aiAdName({ date, productName: info.productName, productCategory: info.productCategory, productType: info.productType, hook: v.hook, conceptName: v.concept_name, creator }),
        product_type: info.productType || '',
        primary_text: fromHook || pc.primaryText,
        text_from_hook: Boolean(fromHook),
        text_note: [fromHook ? 'Starts with the text on screen, then the product and its colours.' : ownNote, pc.linkNote ? `Link: ${pc.linkNote}` : ''].filter(Boolean).join(' '),
        headline: pc.headline,
        link: pc.link || '',
        can_write_copy: true,
      });
    });
  }

  const items = videos.map((v) => {
    const f = byId.get(v.id);
    // A video that didn't reach Meta keeps what was typed for it last time.
    const was = v.meta_status === 'failed' && v.meta_payload ? v.meta_payload : null;
    const creator = (v.meta_payload && v.meta_payload.creator) || '';
    return {
      video_id: v.id,
      has_thumb: v.has_thumb,
      thumb_url: `/api/meta-upload/videos/${v.id}/thumb`,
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
      headline: (was && was.headline) || f.headline,
      description: (was && was.description) || am.DROP_DESCRIPTION,
      link: (was && was.link) || f.link,
      cta: (was && was.cta) || 'SHOP_NOW',
      can_write_copy: f.can_write_copy,
    };
  });

  const suggested = firstDrop ? am.suggestAdSet(sets, firstDrop.label) : null;
  res.json({
    mode: 'upload',
    // v2.9.7: new ads go in switched on; whether the campaign and each ad set are on in Meta (their own switch), so the window can
    // say when an ad won't run yet. null = Meta didn't say.
    campaign: { id: campaign.id, name: campaign.name, on: onOff(campaign.status) },
    adsets: sets.slice(0, 60).map((s) => ({ id: s.id, name: s.name, ad_count: s.ad_count, created_time: s.created_time, batch: am.batchFromAdSetName(s.name), on: onOff(s.status) })),
    suggested_adset_id: suggested ? suggested.id : null,
    new_adset_name: firstDrop
      ? am.newAdSetName({ dropName: firstDrop.label, launchDate: firstDrop.launch_date, batchNumber: nextBatch })
      : am.newAdSetName({ dropName: 'Misc', launchDate: date, batchNumber: nextBatch }),
    page: { id: defaults.page_id, name: defaults.page_name },
    instagram: { id: defaults.instagram_user_id, username: defaults.instagram_username },
    note: 'Each ad is filled in from what you picked for its video. Check every box, then press Create.',
    display_link: am.DISPLAY_LINK,
    product_types: [...new Set([...types, ...am.PRODUCT_TYPES])],
    creators,
    cta_options: am.CTA_OPTIONS,
    can_write_copy: providers.providerConfig(providers.DEFAULT_PROVIDER).configured,
    items,
  });
}));

router.post('/write-copy', route(async (req, res) => {
  const id = ab.positiveId(req.body && req.body.video_id);
  const [v] = id ? await uploadsByIds([id]) : [];
  if (!v) throw fail(404, "That video isn't on Meta Upload any more.");
  if (!v.drop_id || !v.product_code) throw fail(400, 'New text needs a product. With no product, write it yourself.');
  res.json({ options: await aim.writeCopyOptions({ dropId: v.drop_id, productCode: v.product_code, video: v, previous: req.body.previous }) });
}));

router.post('/send', route(async (req, res) => {
  if (!meta.configured()) throw meta.notConfigured();
  const raw = Array.isArray(req.body && req.body.ads) ? req.body.ads.slice(0, MAX_ADS) : [];
  if (!raw.length) throw fail(400, 'No ads to send.');
  const cleaned = raw.map(am.cleanAd);
  const videos = await uploadsByIds(cleaned.map((c) => c.ad.video_id).filter(Boolean));
  const byId = new Map(videos.map((v) => [v.id, v]));
  const problems = [];
  cleaned.forEach((c, i) => {
    const v = byId.get(c.ad.video_id);
    const list = [...c.problems];
    if (!v) list.push("This video isn't on Meta Upload any more.");
    else if (v.upload_status !== 'ready') list.push("This video hasn't finished uploading.");
    else if (busyOrDone(v)) list.push(v.meta_status === 'done' ? 'This video is already in Meta.' : 'This video is already being sent.');
    if (list.length) problems.push({ index: i, video_id: c.ad.video_id, problems: list });
  });
  const names = cleaned.map((c) => c.ad.name.toLowerCase());
  names.forEach((n, i) => { if (n && names.indexOf(n) !== i) problems.push({ index: i, video_id: cleaned[i].ad.video_id, problems: ['Two ads have the same name. Change one.'] }); });

  const { campaign, sets, adSet: chosen, batch } = await aim.chooseAdSet(req.body.adset);
  if (problems.length) return res.status(400).json({ error: 'Some ads need fixing first.', problems });
  const adSet = chosen.id ? chosen : { id: await meta.createAdSet(campaign.id, chosen.name, sets[0]), name: chosen.name };

  let queued = 0;
  for (const c of cleaned) {
    const ad = { ...c.ad, name: am.withBatch(c.ad.name, batch) };
    const r = await pool.query(
      `UPDATE meta_uploads SET meta_status = 'queued', meta_step = NULL, meta_error = NULL, meta_warnings = '[]'::jsonb,
              meta_payload = $2, meta_adset_id = $3, meta_adset_name = $4, meta_ad_name = $5,
              meta_sent_by_user_id = $6, meta_sent_at = now(), meta_done_at = NULL
        WHERE id = $1 AND upload_status = 'ready' AND hidden_at IS NULL AND (meta_status IS NULL OR meta_status = 'failed')`,
      [ad.video_id, JSON.stringify(ad), adSet.id, adSet.name, ad.name, req.user ? req.user.id : null]
    );
    queued += r.rowCount;
  }
  aim.kick();
  res.json({ queued, campaign: { id: campaign.id, name: campaign.name }, adset: { id: adSet.id, name: adSet.name, new: !chosen.id } }); // new: made now, switched off (v2.9.9)
}));

module.exports = { router };
