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
const stock = require('../lib/ugc/stock');
const awaiting = require('../lib/ugc/awaiting');
const catalogue = require('../lib/ugc/catalogue');
const screenshotRead = require('../lib/ugc/screenshotRead');
const giftSetup = require('../lib/ugc/setup');
const productImage = require('../lib/ugc/productImage');
const briefEmail = require('../lib/ugc/briefEmail');
const guides = require('../lib/ugc/guide');
const tracker = require('../lib/ugc/tracker');
const audiences = require('../lib/ugc/audiences');

const router = express.Router();

const route = (fn) => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err instanceof store.InputError) return res.status(err.status).json({ error: err.message, ...(err.field ? { field: err.field } : {}), ...(err.index != null ? { index: err.index } : {}) });
    if (err instanceof copyAi.AiError) return res.status(err.code === 'not_configured' ? 503 : 502).json({ error: err.message });
    if (err instanceof screenshotRead.ReadError) return res.status(err.status).json({ error: err.message });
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

// Products about to be saved on a brief: a size ApparelMagic doesn't have is refused; one with no stock yet is saved, and waits for it (stock.gate).
// Saving never orders anything. The gift check (gifting.js) reads every line's stock again before a person can send it.
const normStyle = stock.normStyle;
async function productGate(wanted, have = []) {
  const list = wanted.filter((p) => p && p.style_code);
  const sizes = await catalogue.sizesFor(list.map((p) => p.style_code));
  const known = new Set(Object.entries(sizes).flatMap(([style, s]) => s.filter((x) => x.state !== 'loading').map((x) => am.skuAlt(style, x.size))));
  const why = await stock.gate(list, have, { known });
  if (why) throw new store.InputError(why, 409, 'products');
}
// After products are saved: what ApparelMagic says about their stock is kept with them (awaiting.js). A check that fails never undoes the save, and a slow
// one is not waited for: it carries on, and the page's own stock check shows what it found.
const STOCK_WAIT_MS = 4000;
async function withStock(brief) {
  if (!brief.products.length || brief.shipments.some((s) => s.status !== 'cancelled')) return brief;
  try {
    const checking = awaiting.check(pool, brief.id, { fresh: false });
    checking.catch(() => {}); // it may fail after we stopped waiting
    await Promise.race([checking, new Promise((resolve) => { setTimeout(resolve, STOCK_WAIT_MS).unref(); })]);
    return await store.getBrief(pool, brief.id);
  } catch (err) {
    console.error('UGC stock after a save:', err.message);
    return brief;
  }
}
// A stock answer with the sizes each line can be changed to, for the product list.
async function withSizes(out, lines) {
  const sizes = await catalogue.sizesFor(lines.map((l) => l.style_code));
  const styleOf = new Map(lines.map((l) => [Number(l.id), normStyle(l.style_code)])); // by id: a product may have been added or removed during the check
  return { ...out, lines: out.lines.map((l) => ({ ...l, sizes: sizes[styleOf.get(Number(l.id))] || [] })) };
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

// ---------- UGC Tracker (docs/ugc-module.md, "UGC Tracker") ----------
// The Tracker's whole page in one read: the four targets with their counts, and a row per creator. Counts and rows come from the stored
// creators, briefs and content; nothing is typed in twice.
// Each KPI card has its own period: ?contacted=-1&delivered=-2 moves those cards back that many weeks / months / quarters (0 or absent = the current one).
const cardOffsets = (q) => Object.fromEntries(tracker.TARGET_KEYS.map((k) => {
  const n = q[k] == null || q[k] === '' ? 0 : Number(q[k]);
  if (!Number.isInteger(n) || n > 0 || n < -520) throw new store.InputError('A card can only move back a whole number of periods.');
  return [k, n];
}));
router.get('/tracker/kpis', route(async (req, res) => { res.json(await tracker.kpis(pool, { offsets: cardOffsets(req.query) })); }));
router.get('/tracker', route(async (req, res) => {
  const today = jobLib.melbourneToday();
  const [kpis, rows] = await Promise.all([tracker.kpis(pool, { today, offsets: cardOffsets(req.query) }), tracker.listRows(pool, { today })]);
  res.json({
    today, kpis, rows,
    vocab: {
      types: tracker.TYPES.map((k) => ({ key: k, label: tracker.TYPE_LABEL[k] })),
      stages: tracker.STAGES, statuses_by_type: tracker.STATUSES_BY_TYPE,
      relationships: tracker.RELATIONSHIPS.map((k) => ({ key: k, label: tracker.RELATIONSHIP_LABEL[k] })),
      channels: tracker.CHANNELS,
    },
    settings: await tracker.getSettings(pool),
    me: req.user ? { id: req.user.id, name: req.user.name || null } : null,
  });
}));
router.get('/targets', route(async (req, res) => { res.json({ targets: await tracker.getTargets(pool) }); }));
router.put('/targets', route(async (req, res) => { res.json({ targets: await tracker.saveTargets(pool, req.body || {}, uid(req)) }); }));
router.get('/tracker-settings', route(async (req, res) => { res.json({ settings: await tracker.getSettings(pool) }); }));
router.put('/tracker-settings', route(async (req, res) => { res.json({ settings: await tracker.saveSettings(pool, req.body || {}, uid(req)) }); }));
// A creator's pipeline fields: type, stage, closing out, next action, follow-up date, retainer details. The rules are in lib/ugc/tracker.js planChange.
router.patch('/creators/:id/tracking', route(async (req, res) => {
  const creator = await tracker.updateTracking(pool, id(req.params.id), req.body || {}, uid(req));
  res.json({ creator });
}));
// Make a creator Active, Inactive or Archived, with an optional reason ({ relationship, note }). Nothing is deleted and no KPI changes (tracker.setRelationship).
router.post('/creators/:id/classification', route(async (req, res) => {
  res.json({ creator: await tracker.setRelationship(pool, id(req.params.id), req.body || {}, uid(req)) });
}));
router.post('/creators/:id/contact', route(async (req, res) => {
  res.status(201).json(await tracker.logContact(pool, id(req.params.id), req.body || {}, uid(req)));
}));
router.get('/creators/:id/drawer', route(async (req, res) => {
  res.json(await tracker.creatorDrawer(pool, id(req.params.id)));
}));
router.get('/creators/:id/ads', route(async (req, res) => {
  res.json(await tracker.creatorAds(pool, id(req.params.id), req.query.days));
}));
// Performance tab: each creator's results over the last N days from the stored Meta data, and outreach week by week.
router.get('/performance', route(async (req, res) => {
  const [table, outreach] = await Promise.all([tracker.performanceTable(pool, req.query.days), tracker.outreachByWeek(pool, { weeks: req.query.weeks })]);
  res.json({ ...table, outreach });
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
// Genre and Avatar tags already used, for the profile's suggestions (v3.0.7).
router.get('/creator-tags', route(async (req, res) => {
  res.json(await store.creatorTagOptions(pool));
}));
router.get('/creators/:id', route(async (req, res) => {
  const cid = id(req.params.id);
  const [creator, briefs, events, emails] = await Promise.all([store.getCreator(pool, cid), store.listBriefs(pool, { creatorId: cid }), store.creatorEvents(pool, cid), store.creatorEmails(pool, cid)]);
  res.json({ creator, briefs, events, emails });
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

// ---------- The Creator Guide (lib/ugc/guide.js) ----------
// The approved master PDF: everyone with the UGC module can view and download any version, an admin adds the next one. The PDF is sent as it is
// (application/pdf, up to 20 MB: server.js), with its name and note in headers.
const sendPdf = (req, res, pdf, name) => {
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `${req.query.download ? 'attachment' : 'inline'}; filename="${name}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.send(pdf);
};
const versionOf = (req) => (req.query.version ? id(req.query.version) : null);
const isAdmin = (req) => Boolean(req.user && req.user.role === 'admin');
router.get('/guide', route(async (req, res) => { res.json({ versions: await guides.versions(pool), can_replace: isAdmin(req) }); }));
router.get('/guide/pdf', route(async (req, res) => {
  const g = versionOf(req) ? await guides.byVersion(pool, versionOf(req)) : await guides.current(pool);
  if (!g) throw new store.InputError("The Creator Guide hasn't been added yet.", 404);
  sendPdf(req, res, await guides.viewable(g), g.file_name);
}));
// The guide with a made-up creator's pages in it, to check how it reads before a real brief goes out.
router.get('/guide/sample', route(async (req, res) => { const s = await guides.sample(pool, versionOf(req)); sendPdf(req, res, s.pdf, s.name); }));
router.post('/guide', route(async (req, res) => {
  if (!isAdmin(req)) throw new store.InputError('Only an admin can replace the Creator Guide.', 403);
  const header = (k) => { try { return decodeURIComponent(String(req.get(k) || '')); } catch (_) { return ''; } };
  const versions = await guides.add(pool, { pdf: Buffer.isBuffer(req.body) ? req.body : null, fileName: header('x-file-name'), note: header('x-guide-note'), userId: uid(req) });
  res.status(201).json({ versions, can_replace: true });
}));
// The guide's inspiration stills and the public videos they open. Everyone can see them, an admin sets them.
router.get('/guide/:version/videos', route(async (req, res) => { res.json({ videos: await guides.videos(pool, id(req.params.version)) }); }));
router.put('/guide/:version/videos', route(async (req, res) => {
  if (!isAdmin(req)) throw new store.InputError("Only an admin can change the guide's videos.", 403);
  res.json({ videos: await guides.setVideos(pool, id(req.params.version), (req.body || {}).videos) });
}));
router.get('/guide/:version/stills/:image', route(async (req, res) => {
  const jpeg = await guides.still(pool, id(req.params.version), req.params.image);
  res.set({ 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
  res.send(jpeg);
}));

// Who we are targeting: Concept Dev's Customer Avatars, and the suggestions not saved there yet. keep: a brief's own saved audience, listed even when
// it has been switched off since. Read-only: a new one is saved through /api/customer-avatars.
router.get('/audiences', route(async (req, res) => { res.json(await audiences.list(pool, { keep: req.query.keep ? id(req.query.keep) : null })); }));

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
    brief: {
      angle: b.angle || null, concept: b.concept || null, direction: b.direction || null, videos_requested: Number(b.videos_requested) || 1, raw_footage: b.raw_footage === true,
      hook_variations: Number(b.hook_variations) || 0, audience: b.audience || null, creative_direction: b.creative_direction || null,
    },
    profile: await audiences.resolve(pool, { avatarId: b.avatar_id, audience: b.audience }),
    // WNDRR's saved Do's & don'ts are still the rules Claude writes by, though they are no longer repeated in a brief
    creator, products, sections: want, mention: b.mention_notes, avoid: b.avoid_notes, guidelines: b.dos || b.donts ? { dos: b.dos, donts: b.donts } : await store.getDefaults(pool),
  });
  res.json(out);
}));

// ---------- Briefs ----------
router.get('/briefs', route(async (req, res) => {
  res.json({ briefs: await store.listBriefs(pool, { creatorId: req.query.creator_id ? id(req.query.creator_id) : undefined, includeClosed: req.query.open !== '1' }) });
}));
router.post('/briefs', route(async (req, res) => {
  const body = req.body || {};
  if (Array.isArray(body.products)) await productGate(body.products);
  res.status(201).json({ brief: await withStock(await store.createBrief(pool, body, uid(req))) });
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
    brief: job, creator, products: job.products, sections: b.sections, profile: await audiences.resolve(pool, { avatarId: job.avatar_id, audience: job.audience }),
    mention: b.mention_notes !== undefined ? b.mention_notes : job.mention_notes, avoid: b.avoid_notes !== undefined ? b.avoid_notes : job.avoid_notes,
  });
  res.json(out);
}));
// The brief builder's Save draft / Save and continue: everything on the builder, products included, in one go. Never orders, ships, sends or uploads.
router.put('/briefs/:id/builder', route(async (req, res) => {
  const body = req.body || {};
  if (Array.isArray(body.products)) await productGate(body.products, (await store.getBrief(pool, id(req.params.id))).products);
  const brief = await store.saveBuilder(pool, id(req.params.id), body, uid(req));
  res.json({ brief: Array.isArray(body.products) ? await withStock(brief) : brief });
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
// ---------- Email brief (lib/ugc/briefEmail.js) ----------
// The signed-in person's own mailbox: its state, Connect email (their own mailbox password, checked by the mail server before it is kept), and
// Disconnect. The password is never sent back.
router.get('/mailbox', route(async (req, res) => { res.json({ mailbox: await briefEmail.service().status(pool, req.user) }); }));
router.post('/mailbox', route(async (req, res) => { res.json({ mailbox: await briefEmail.service().connect(pool, req.user, (req.body || {}).password) }); }));
router.delete('/mailbox', route(async (req, res) => { res.json({ mailbox: await briefEmail.service().disconnect(pool, req.user) }); }));
// The composer: the saved brief's PDF and what the email starts with. Nothing is sent or marked.
router.post('/briefs/:id/email/prepare', route(async (req, res) => { res.json(await briefEmail.service().prepare(pool, id(req.params.id), req.user)); }));
// Preview PDF: the saved brief's PDF, as it would be attached now.
router.get('/briefs/:id/email/pdf', route(async (req, res) => {
  const a = await briefEmail.service().previewPdf(pool, id(req.params.id));
  sendPdf(req, res, a.pdf, a.name);
}));
// Send email: only this press sends. 409 { changed } when the brief or its PDF moved on since the preview (nothing sent).
router.post('/briefs/:id/email/send', route(async (req, res) => {
  const out = await briefEmail.service().send(pool, id(req.params.id), req.user, req.body || {});
  if (out.changed) return res.status(409).json({ error: 'The brief changed since you previewed it, so nothing was sent. Check the updated PDF, then send.', changed: true, attachment: out.attachment });
  res.json(out);
}));
router.post('/briefs/:id/emails/:eid/resolve', route(async (req, res) => {
  res.json(await briefEmail.service().resolve(pool, id(req.params.id), id(req.params.eid), req.user, Boolean((req.body || {}).sent)));
}));
// One sent email, as it went (its PDF is the route after this one).
router.get('/briefs/:id/emails/:eid', route(async (req, res) => { res.json({ email: await briefEmail.service().sentEmail(pool, id(req.params.id), id(req.params.eid)) }); }));
// The exact PDF an email carried.
router.get('/briefs/:id/emails/:eid/pdf', route(async (req, res) => {
  const a = await briefEmail.service().sentPdf(pool, id(req.params.id), id(req.params.eid));
  sendPdf(req, res, a.pdf, a.name);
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
  const bid = id(req.params.id);
  await liveBrief(bid);
  const b = req.body || {};
  await productGate([b]);
  res.status(201).json({ brief: await store.addProduct(pool, bid, b, uid(req)) });
}));
router.patch('/briefs/:id/products/:pid', route(async (req, res) => {
  const bid = id(req.params.id);
  const pid = id(req.params.pid);
  const job = await liveBrief(bid);
  const cur = job.products.find((p) => p.id === pid);
  if (!cur) throw new store.InputError('Product not found on this brief.', 404);
  const b = req.body || {};
  const next = { ...cur, ...(b.size !== undefined ? { size: b.size } : {}), ...(b.quantity !== undefined ? { quantity: b.quantity } : {}) };
  await productGate([next], [cur]);
  res.json({ brief: await store.updateProduct(pool, bid, pid, b) });
}));
// The brief's products against fresh stock: each line's status and sizes, for the product list. Reads ApparelMagic only; what it says is kept with the
// products, so a line that is waiting for stock is marked, and marked again when the stock is in. Never orders.
router.post('/briefs/:id/products/stock', route(async (req, res) => {
  const job = await store.getBrief(pool, id(req.params.id));
  const out = await withSizes(await awaiting.check(pool, job.id), job.products);
  res.json({ ...out, brief: await store.getBrief(pool, job.id) });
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
  // send_key: the page's id for this one press, so a double click, a refresh or a retry after a timeout returns the parcel it already made.
  const out = await gifting.send(pool, id(req.params.id), { fingerprint: b.fingerprint, pickPriority: b.pick_priority, cardMessage: b.card_message, stopAfterAm: b.stop_after_am === true, sendKey: b.send_key, userId: uid(req) });
  res.status(out.replayed ? 200 : 201).json(out);
}));
// After a send that timed out or was interrupted: did that press make a parcel? Read-only. Never sends anything.
router.get('/briefs/:id/gift/attempt', route(async (req, res) => {
  const bid = id(req.params.id);
  const shipment = await gifting.findAttempt(pool, bid, req.query.key);
  res.json({ shipment, brief: await store.getBrief(pool, bid) });
}));
// Recording what was done by hand: an ApparelMagic order number (checked against ApparelMagic), a tracking number, dispatch and delivery dates,
// or cancelling the parcel. The status follows from that evidence.
router.patch('/briefs/:id/shipments/:sid', route(async (req, res) => {
  const bid = id(req.params.id);
  await gifting.recordByHand(pool, bid, id(req.params.sid), req.body || {}, { userId: uid(req) });
  res.json({ brief: await store.getBrief(pool, bid) });
}));
// "Check again": the parcel's ApparelMagic order, read from ApparelMagic (by its number, or by its Customer PO). Read-only in ApparelMagic.
router.post('/briefs/:id/shipments/:sid/check-order', route(async (req, res) => {
  const bid = id(req.params.id);
  const out = await gifting.checkOrder(pool, bid, id(req.params.sid), { userId: uid(req) });
  res.json({ ...out, brief: await store.getBrief(pool, bid) });
}));
// After an unclear answer, once a fresh search found no order: free the parcel to be ordered again (a person presses it).
router.post('/briefs/:id/shipments/:sid/release', route(async (req, res) => {
  requireSender(req);
  const bid = id(req.params.id);
  await liveBrief(bid);
  await gifting.releaseParcel(pool, bid, id(req.params.sid), { userId: uid(req) });
  res.json({ brief: await store.getBrief(pool, bid) });
}));
// After an unclear Shippit answer, once a person found it isn't in Shippit: the Shippit step may run again.
router.post('/briefs/:id/shipments/:sid/release-shipping', route(async (req, res) => {
  requireSender(req);
  const bid = id(req.params.id);
  await liveBrief(bid);
  await gifting.releaseShipping(pool, bid, id(req.params.sid), { userId: uid(req) });
  res.json({ brief: await store.getBrief(pool, bid) });
}));
// Is gifting set up? Read-only checks of the switches, ApparelMagic and Shippit. No key or token is ever returned.
router.get('/gifting/setup', route(async (req, res) => {
  requireSender(req);
  res.json(await giftSetup.check());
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
// Products (lib/ugc/catalogue.js): one card per colour with every size, found by words (name, colour, style code or SKU), by an ApparelMagic collection, or
// both, a page at a time. Nothing is listed until one of them is given. Read-only, from what the app already holds.
const cardCreator = async (v) => (v ? store.getCreator(pool, id(v)) : null);
router.get('/products/collections', route(async (req, res) => { res.json(await catalogue.listCollections({ today: jobLib.melbourneToday() })); }));
router.get('/products/cards', route(async (req, res) => {
  const { q, collection, offset, creator_id: cid } = req.query;
  res.json(await catalogue.findCards({ q: String(q || '').slice(0, 200), collection: String(collection || '').slice(0, 200), offset, creator: await cardCreator(cid), today: jobLib.melbourneToday() }));
}));

// A product's photo, by style code (the colour is part of the style code, so it is that colour's photo), from the app's own address: see
// lib/ugc/productImage.js for why. 404 when there is no usable picture, which the page shows as "Image unavailable". Read-only.
router.get('/products/image', route(async (req, res) => {
  const image = await productImage.images().get(req.query.style);
  if (!image) return res.status(404).json({ error: 'Image unavailable' });
  res.set({ 'Content-Type': image.type, 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'" });
  res.send(image.bytes);
}));

// Any list of products against fresh stock (read-only): the builder's list before it is saved. lines: [{ style_code, size, quantity }], 20 at most.
router.post('/products/stock', route(async (req, res) => {
  const lines = (Array.isArray(req.body && req.body.lines) ? req.body.lines.slice(0, 20) : [])
    .map((l, i) => ({ id: i, style_code: normStyle(l && l.style_code), size: String((l && l.size) || '').trim(), quantity: Math.max(1, Math.min(10, Number(l && l.quantity) || 1)), product_name: l && l.product_name }))
    .filter((l) => l.style_code);
  res.json(await withSizes(await stock.checkLines(lines, { fresh: true }), lines));
}));

// Products from a screenshot (or a pasted list): Claude reads the lines, they are matched to ApparelMagic's catalogue, and everything comes back
// for a person to check, with a card (sizes and stock) for each match. Nothing is added, ordered or stored. Read-only.
const catalogueRows = (map) => [...map].filter(([style]) => apparelmagic.isWndrrStyleCode(style)).map(([style, d]) => ({
  style_code: style,
  product_name: d.productName || style,
  colour: apparelmagic.resolveColourName(map, style) || apparelmagic.resolveColourLabel(map, style),
}));
router.post('/products/read', route(async (req, res) => {
  if (!screenshotRead.allowRead(uid(req))) throw new store.InputError('That is a lot of screenshots in an hour. Try again later, or search for the products.', 429);
  const body = req.body || {};
  const rows = apparelmagic.configured() ? catalogueRows(await apparelmagic.getStyleCatalogue()) : [];
  const names = [...new Set(rows.map((r) => r.product_name).filter(Boolean))];
  const lines = screenshotRead.matchLines(await screenshotRead.readLines(body, { catalogueNames: names }), rows);
  const found = await catalogue.cardsFor(lines.flatMap((l) => l.candidates.map((c) => c.style_code)), { creator: await cardCreator(body.creator_id), today: jobLib.melbourneToday() });
  res.json({ lines, ...found, catalogue_checked: rows.length > 0 });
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
