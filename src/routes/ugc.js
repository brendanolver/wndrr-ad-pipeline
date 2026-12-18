'use strict';
// UGC module API (docs/ugc-module.md). Mounted at /api/ugc behind requireAuth + requireModuleAccess('ugc') in server.js.
// Writes only ugc_* tables. ApparelMagic and Shippit are written only through lib/ugc/amOrders.js and lib/ugc/shippit.js, and only when their
// live switches are on; placing a gift there needs an admin or lead. Claude is called only when a person asks for a brief.

const express = require('express');
const { pool } = require('../db');
const store = require('../lib/ugc/store');
const gifting = require('../lib/ugc/gifting');
const creatorImport = require('../lib/ugc/creatorImport');
const sheetLink = require('../lib/ugc/sheetLink');
const ugcBrief = require('../lib/ugc/brief');
const jobLib = require('../lib/ugc/job');
const am = require('../lib/ugc/amOrders');
const shippit = require('../lib/ugc/shippit');
const apparelmagic = require('../lib/apparelmagic');
const copyAi = require('../lib/copyAi');
const vocab = require('../lib/metaMatchingVocab');

const router = express.Router();

const route = (fn) => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err instanceof store.InputError) return res.status(err.status).json({ error: err.message, ...(err.field ? { field: err.field } : {}) });
    if (err instanceof copyAi.AiError) return res.status(err.code === 'not_configured' ? 503 : 502).json({ error: err.message });
    return next(err);
  }
};
const id = (v) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new store.InputError('Not found.', 404);
  return n;
};
const uid = (req) => (req.user ? req.user.id : null);
// Nothing new happens on a deleted brief (a gift, content): restore it first. Reading it is still fine.
async function liveBrief(bid) {
  const job = await store.getBrief(pool, bid);
  if (job.deleted_at) throw new store.InputError('This brief is deleted. Restore it from Deleted briefs first.', 409);
  return job;
}
function requireSender(req) {
  if (!req.user || !['admin', 'lead'].includes(req.user.role)) throw new store.InputError('Only an admin or a lead can send gifts.', 403);
}

// ---------- Overview ----------
router.get('/status', route(async (req, res) => {
  res.json({
    apparelmagic: am.publicStatus(am.settings()),
    shippit: shippit.publicStatus(shippit.settings()),
    claude: { configured: copyAi.aiConfig().configured },
    summary: await store.summary(pool),
    statuses: { creator: store.CREATOR_STATUSES, brief: store.BRIEF_STATUSES, payment: store.PAYMENT_STATUSES, content: store.CONTENT_STATUSES, shipment: store.SHIPMENT_STATUSES },
    can_send: Boolean(req.user && ['admin', 'lead'].includes(req.user.role)),
    me: req.user ? { id: req.user.id, name: req.user.name || null } : null,
    today: jobLib.melbourneToday(),
  });
}));

// ---------- Briefs overview (v2.7.1; the API still calls them jobs) ----------
// Every brief with its state (lib/ugc/job.js). Completed and cancelled ones only with ?closed=1. Deleted briefs never, except with ?deleted=1,
// which lists only them (the "Deleted briefs" view). The page searches, filters and counts these.
router.get('/jobs', route(async (req, res) => {
  const today = jobLib.melbourneToday();
  const deleted = req.query.deleted === '1';
  res.json({ jobs: await store.listJobs(pool, { includeClosed: deleted || req.query.closed === '1', deleted, today }), today });
}));
router.get('/people', route(async (req, res) => {
  res.json({ people: await store.listPeople(pool) });
}));

// ---------- Creators ----------
router.get('/creators', route(async (req, res) => {
  res.json({ creators: await store.listCreators(pool, { status: req.query.status || undefined }) });
}));
router.post('/creators', route(async (req, res) => {
  res.status(201).json({ creator: await store.createCreator(pool, req.body || {}, uid(req)) });
}));
// A spreadsheet of creators: a Google Sheets link, a CSV file or pasted cells. Preview reads only; import adds the new rows in one go and
// skips anyone already here. A link is read again on import; if that changes who would be added, nothing is added (expect_add).
async function importSource(b) {
  if (b.sheet_url && String(b.sheet_url).trim()) {
    const sheet = await sheetLink.readSheetLink(b.sheet_url);
    return { input: sheet.text != null ? sheet.text : sheet.rows, source: { kind: 'google_sheet', via: sheet.via, tab: sheet.tab } };
  }
  return { input: b.text, source: { kind: 'text' } };
}
router.post('/creators/import/preview', route(async (req, res) => {
  const b = req.body || {};
  const { input, source } = await importSource(b);
  res.json({ ...(await creatorImport.preview(pool, input, { defaultStatus: b.status })), source });
}));
router.post('/creators/import', route(async (req, res) => {
  const b = req.body || {};
  const { input } = await importSource(b);
  res.status(201).json(await creatorImport.importCreators(pool, input, { defaultStatus: b.status, expectAdd: b.expect_add, userId: uid(req) }));
}));
router.get('/creators/:id', route(async (req, res) => {
  const cid = id(req.params.id);
  const [creator, briefs, events] = await Promise.all([store.getCreator(pool, cid), store.listBriefs(pool, { creatorId: cid }), store.creatorEvents(pool, cid)]);
  res.json({ creator, briefs, events });
}));
router.patch('/creators/:id', route(async (req, res) => {
  res.json({ creator: await store.updateCreator(pool, id(req.params.id), req.body || {}, uid(req)) });
}));
router.delete('/creators/:id', route(async (req, res) => {
  await store.deleteCreator(pool, id(req.params.id));
  res.status(204).end();
}));
router.get('/creators/:id/performance', route(async (req, res) => {
  res.json({ performance: await store.creatorPerformance(pool, id(req.params.id), req.query.days || 90) });
}));

// ---------- The WNDRR defaults every new brief copies (Do's & don'ts, brand notes, reference examples) ----------
// Anyone with the UGC module can change them. Saving changes future briefs only: briefs already made keep their own copy.
router.get('/brief-defaults', route(async (req, res) => {
  res.json({ defaults: await store.getDefaults(pool) });
}));
router.put('/brief-defaults', route(async (req, res) => {
  res.json({ defaults: await store.saveDefaults(pool, req.body || {}, uid(req)) });
}));

// Claude drafts hooks and "What to include" points (and a script or captions when the brief has them) from what is on the builder now, saved or
// not: the creator, the angle, the AI instructions, the products, the brief's points and limits, and its Do's & don'ts. Products are optional.
// It is a SUGGESTION: nothing is saved here. Never shots or the Do's & don'ts.
router.post('/brief-draft', route(async (req, res) => {
  const b = req.body || {};
  const want = b.sections === undefined ? ugcBrief.DEFAULT_DRAFT : ugcBrief.draftableOf(b.sections);
  if (!want.length) throw new store.InputError('Nothing for Claude to draft: it writes hooks, the points to include, a script or caption ideas.');
  const creator = await store.getCreator(pool, id(b.creator_id));
  const products = (Array.isArray(b.products) ? b.products : []).slice(0, 20).map((p) => ({
    style_code: String((p && p.style_code) || '').slice(0, 40), product_name: String((p && p.product_name) || '').slice(0, 255),
    colour: p && p.colour ? String(p.colour).slice(0, 120) : null, size: p && p.size ? String(p.size).slice(0, 20) : null,
  })).filter((p) => p.style_code || p.product_name);
  const out = await ugcBrief.draftBrief({
    brief: { angle: b.angle || null, concept: b.concept || null, direction: b.direction || null, videos_requested: Number(b.videos_requested) || 1, raw_footage: b.raw_footage === true },
    creator, products, sections: want, mention: b.mention_notes, avoid: b.avoid_notes, guidelines: { dos: b.dos, donts: b.donts },
  });
  res.json(out);
}));

// ---------- Briefs ----------
router.get('/briefs', route(async (req, res) => {
  res.json({ briefs: await store.listBriefs(pool, { creatorId: req.query.creator_id ? id(req.query.creator_id) : undefined, includeClosed: req.query.open !== '1' }) });
}));
router.post('/briefs', route(async (req, res) => {
  res.status(201).json({ brief: await store.createBrief(pool, req.body || {}, uid(req)) });
}));
router.get('/briefs/:id', route(async (req, res) => {
  res.json({ brief: await store.getBrief(pool, id(req.params.id)) });
}));
router.patch('/briefs/:id', route(async (req, res) => {
  res.json({ brief: await store.updateBrief(pool, id(req.params.id), req.body || {}, uid(req)) });
}));

// Claude drafts the ticked sections from the creator, the products, the team's direction and the notes on the page (saved or not). It is a
// SUGGESTION: nothing is saved here. The page shows it beside the brief; a person accepts or discards it, then saves.
router.post('/briefs/:id/write-brief', route(async (req, res) => {
  const bid = id(req.params.id);
  const b = req.body || {};
  const job = await store.getBrief(pool, bid);
  const creator = await store.getCreator(pool, job.creator_id);
  const out = await ugcBrief.draftBrief({
    brief: job, creator, products: job.products, sections: b.sections,
    mention: b.mention_notes !== undefined ? b.mention_notes : job.mention_notes, avoid: b.avoid_notes !== undefined ? b.avoid_notes : job.avoid_notes,
  });
  res.json(out);
}));
// The brief builder's Save draft / Save and continue: everything on the builder, products included, in one go. Never orders, ships, sends or uploads.
router.put('/briefs/:id/builder', route(async (req, res) => {
  res.json({ brief: await store.saveBuilder(pool, id(req.params.id), req.body || {}, uid(req)) });
}));
// Saves the brief as it is on the page: every section's text (ticked or not), which sections are shared, and the two notes.
router.put('/briefs/:id/brief', route(async (req, res) => {
  const b = req.body || {};
  const clean = ugcBrief.normaliseBrief(b.brief || {});
  if (!clean) throw new store.InputError("That isn't a brief.");
  const model = typeof b.model === 'string' && b.model.trim() ? b.model.trim() : null;
  res.json({ brief: await store.saveBriefText(pool, id(req.params.id), { brief: clean, sections: b.sections, mention_notes: b.mention_notes, avoid_notes: b.avoid_notes, model }, uid(req)) });
}));
router.post('/briefs/:id/brief-sent', route(async (req, res) => {
  res.json({ brief: await store.markBriefSent(pool, id(req.params.id), uid(req)) });
}));
// Delete brief (recoverable) and Restore. Anyone with the UGC module can do both, as they can edit briefs. Deleting hides the brief from the
// lists and counts; it never cancels or deletes a gift order, a parcel or a Meta upload, and the creator's profile stays.
router.get('/briefs/:id/linked', route(async (req, res) => {
  res.json({ linked: await store.linkedRecords(pool, id(req.params.id)) });
}));
router.post('/briefs/:id/delete', route(async (req, res) => {
  res.json({ brief: await store.deleteBrief(pool, id(req.params.id), uid(req)) });
}));
router.post('/briefs/:id/restore', route(async (req, res) => {
  res.json({ brief: await store.restoreBrief(pool, id(req.params.id), uid(req)) });
}));
// "Mark as chased" after messaging the creator outside the app (about: content | changes | parcel).
router.post('/briefs/:id/chased', route(async (req, res) => {
  const b = req.body || {};
  res.json({ brief: await store.recordChase(pool, id(req.params.id), { about: b.about, note: b.note }, uid(req)) });
}));

router.post('/briefs/:id/products', route(async (req, res) => {
  res.status(201).json({ brief: await store.addProduct(pool, id(req.params.id), req.body || {}, uid(req)) });
}));
router.patch('/briefs/:id/products/:pid', route(async (req, res) => {
  res.json({ brief: await store.updateProduct(pool, id(req.params.id), id(req.params.pid), req.body || {}) });
}));
router.delete('/briefs/:id/products/:pid', route(async (req, res) => {
  res.json({ brief: await store.removeProduct(pool, id(req.params.id), id(req.params.pid)) });
}));

router.post('/briefs/:id/content', route(async (req, res) => {
  await liveBrief(id(req.params.id));
  res.status(201).json({ brief: await store.addContent(pool, id(req.params.id), req.body || {}, uid(req)) });
}));
router.patch('/briefs/:id/content/:cid', route(async (req, res) => {
  res.json({ brief: await store.reviewContent(pool, id(req.params.id), id(req.params.cid), req.body || {}, uid(req)) });
}));
// The approved video was dropped into Meta Upload from the job page: link the two, so the job shows how it gets on in Meta.
router.post('/briefs/:id/content/:cid/meta-upload', route(async (req, res) => {
  res.json({ brief: await store.linkMetaUpload(pool, id(req.params.id), id(req.params.cid), req.body && req.body.meta_upload_id, uid(req)) });
}));

// ---------- Gifting ----------
router.post('/briefs/:id/gift/preview', route(async (req, res) => {
  await liveBrief(id(req.params.id));
  res.json({ preview: await gifting.preview(pool, id(req.params.id)) });
}));
router.post('/briefs/:id/gift/send', route(async (req, res) => {
  requireSender(req);
  await liveBrief(id(req.params.id));
  const b = req.body || {};
  // pick_priority ('urgent' | 'no_rush') and card_message go in the ApparelMagic order's Notes, as on Tuesday's ambassador gifts.
  // stop_after_am: the page asks for the Shippit order as its own step, so it can show each one as it happens.
  const out = await gifting.send(pool, id(req.params.id), { fingerprint: b.fingerprint, pickPriority: b.pick_priority, cardMessage: b.card_message, stopAfterAm: b.stop_after_am === true, userId: uid(req) });
  res.status(201).json(out);
}));
// Recording what was done by hand (an ApparelMagic order number, a tracking number, delivered).
router.patch('/briefs/:id/shipments/:sid', route(async (req, res) => {
  const bid = id(req.params.id);
  await store.updateShipment(pool, bid, id(req.params.sid), req.body || {}, uid(req));
  res.json({ brief: await store.getBrief(pool, bid) });
}));
router.post('/briefs/:id/shipments/:sid/am-order', route(async (req, res) => {
  requireSender(req);
  const bid = id(req.params.id);
  await liveBrief(bid);
  await gifting.placeAmOrder(pool, bid, id(req.params.sid), { userId: uid(req), pickPriority: req.body && req.body.pick_priority });
  res.json({ brief: await store.getBrief(pool, bid) });
}));
router.post('/briefs/:id/shipments/:sid/shippit', route(async (req, res) => {
  requireSender(req);
  const bid = id(req.params.id);
  await liveBrief(bid);
  await gifting.createShippitOrder(pool, bid, id(req.params.sid), { userId: uid(req) });
  res.json({ brief: await store.getBrief(pool, bid) });
}));
// Read-only. When Shippit can't be read, the tracking already on the parcel stays and the answer says why ({ ok: false, problem }).
router.post('/briefs/:id/shipments/:sid/refresh-tracking', route(async (req, res) => {
  const bid = id(req.params.id);
  const out = await gifting.refreshTracking(pool, bid, id(req.params.sid), { userId: uid(req) });
  res.json({ brief: await store.getBrief(pool, bid), ok: out.ok, problem: out.ok ? null : out.problem });
}));

// ---------- Pickers ----------
// Products: ApparelMagic's catalogue (cached, read-only) when connected, plus the app's own Styles, matched on style code or name.
router.get('/products', route(async (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  if (q.length < 2) return res.json({ products: [] });
  const out = new Map();
  if (apparelmagic.configured()) {
    try {
      const [catalogue, sizeRanges] = await Promise.all([apparelmagic.getStyleCatalogue(), apparelmagic.getSizeRanges().catch(() => null)]);
      for (const [style, d] of catalogue) {
        if (out.size >= 30) break;
        if (!apparelmagic.isWndrrStyleCode(style)) continue;
        if (!style.toLowerCase().includes(q) && !(d.productName || '').toLowerCase().includes(q)) continue;
        out.set(style, {
          style_code: style,
          product_name: d.productName || style,
          colour: apparelmagic.resolveColourName(catalogue, style) || apparelmagic.resolveColourLabel(catalogue, style),
          image_url: d.imageUrl || null,
          sizes: apparelmagic.resolveStyleSizing(catalogue, sizeRanges, style).sizes,
          source: 'apparelmagic',
        });
      }
    } catch (err) {
      console.error('UGC product search: ApparelMagic catalogue unavailable:', err.message);
    }
  }
  const like = `%${q.replace(/[%_\\]/g, '\\$&')}%`;
  const local = (await pool.query(
    'SELECT style_code, name FROM styles WHERE lower(style_code) LIKE $1 OR lower(name) LIKE $1 ORDER BY style_code LIMIT 30', [like])).rows;
  for (const s of local) {
    if (out.size >= 30) break;
    if (!out.has(s.style_code)) out.set(s.style_code, { style_code: s.style_code, product_name: s.name || s.style_code, colour: null, image_url: null, sizes: [], source: 'styles' });
  }
  res.json({ products: [...out.values()] });
}));

router.get('/concepts', route(async (req, res) => {
  const list = await vocab.listConcepts();
  res.json({ concepts: list.map((c) => ({ name: c.name, group: c.group || null })) });
}));

router.get('/filming-people', route(async (req, res) => {
  const rows = (await pool.query(
    `SELECT cc.id, cc.name FROM content_creators cc LEFT JOIN users u ON u.id = cc.user_id
      WHERE cc.user_id IS NULL OR u.active = true ORDER BY cc.name`)).rows;
  res.json({ people: rows });
}));

module.exports = router;
