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
    if (err instanceof store.InputError) return res.status(err.status).json({ error: err.message });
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
  });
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

// Claude writes the brief from the creator, the products and the team's direction. Overwrites the brief text (the history says so).
router.post('/briefs/:id/write-brief', route(async (req, res) => {
  const bid = id(req.params.id);
  const b = await store.getBrief(pool, bid);
  const creator = await store.getCreator(pool, b.creator_id);
  const { brief, model } = await ugcBrief.writeBrief({ brief: b, creator, products: b.products });
  res.json({ brief: await store.saveBriefText(pool, bid, brief, { model, userId: uid(req) }) });
}));
// A person's edits to the brief text.
router.put('/briefs/:id/brief', route(async (req, res) => {
  const clean = ugcBrief.normaliseBrief(req.body && req.body.brief);
  if (!clean) throw new store.InputError('The brief needs at least one hook, script line or shot.');
  res.json({ brief: await store.saveBriefText(pool, id(req.params.id), clean, { userId: uid(req) }) });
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
  res.status(201).json({ brief: await store.addContent(pool, id(req.params.id), req.body || {}, uid(req)) });
}));
router.patch('/briefs/:id/content/:cid', route(async (req, res) => {
  res.json({ brief: await store.reviewContent(pool, id(req.params.id), id(req.params.cid), req.body || {}, uid(req)) });
}));

// ---------- Gifting ----------
router.post('/briefs/:id/gift/preview', route(async (req, res) => {
  res.json({ preview: await gifting.preview(pool, id(req.params.id)) });
}));
router.post('/briefs/:id/gift/send', route(async (req, res) => {
  requireSender(req);
  const b = req.body || {};
  // pick_priority ('urgent' | 'no_rush') and card_message go in the ApparelMagic order's Notes, as on Tuesday's ambassador gifts.
  const out = await gifting.send(pool, id(req.params.id), { fingerprint: b.fingerprint, pickPriority: b.pick_priority, cardMessage: b.card_message, userId: uid(req) });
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
  await gifting.placeAmOrder(pool, bid, id(req.params.sid), { userId: uid(req), pickPriority: req.body && req.body.pick_priority });
  res.json({ brief: await store.getBrief(pool, bid) });
}));
router.post('/briefs/:id/shipments/:sid/shippit', route(async (req, res) => {
  requireSender(req);
  const bid = id(req.params.id);
  await gifting.createShippitOrder(pool, bid, id(req.params.sid), { userId: uid(req) });
  res.json({ brief: await store.getBrief(pool, bid) });
}));
router.post('/briefs/:id/shipments/:sid/refresh-tracking', route(async (req, res) => {
  const bid = id(req.params.id);
  await gifting.refreshTracking(pool, bid, id(req.params.sid), { userId: uid(req) });
  res.json({ brief: await store.getBrief(pool, bid) });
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
