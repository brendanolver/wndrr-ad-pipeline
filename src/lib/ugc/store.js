'use strict';
// UGC module: the database side (db/ugc.sql). Every function takes the pool (or a client) first, so tests run against a throwaway database.
// Only ugc_* tables are written. Meta results are READ from the stored Meta tables (meta_ad_classifications, meta_ad_insights_daily):
// no Meta call is made here.

const CREATOR_STATUSES = ['prospect', 'active', 'paused', 'archived'];
const BRIEF_STATUSES = ['draft', 'briefed', 'gifting', 'filming', 'content_received', 'approved', 'live', 'cancelled'];
const PAYMENT_STATUSES = ['unpaid', 'approved', 'paid', 'not_applicable'];
const CONTENT_STATUSES = ['received', 'approved', 'changes_requested', 'rejected', 'sent_to_meta'];
const SHIPMENT_STATUSES = ['draft', 'am_ordered', 'shippit_created', 'in_transit', 'delivered', 'needs_attention', 'cancelled'];

class InputError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// node-postgres turns a DATE into a Date at the server's local midnight, which JSON then shifts to UTC (20 Dec in Sydney becomes
// "2026-12-19T13:00Z"). The UGC dates go out as plain 'YYYY-MM-DD' instead. Done here, not with a global type parser, so no other page changes.
const DATE_COLUMNS = ['due_date', 'usage_rights_until', 'delivered_on'];
const pad = (n) => String(n).padStart(2, '0');
function plainDates(row) {
  if (!row) return row;
  for (const k of DATE_COLUMNS) {
    if (row[k] instanceof Date) row[k] = `${row[k].getFullYear()}-${pad(row[k].getMonth() + 1)}-${pad(row[k].getDate())}`;
  }
  return row;
}
function str(v, max, label) {
  if (v == null) return null;
  const t = String(v).trim();
  if (!t) return null;
  if (t.length > max) throw new InputError(`${label} is too long (${max} characters at most).`);
  return t;
}
function money(v, label) {
  if (v == null || String(v).trim() === '') return null;
  const n = Number(String(v).replace(/[$,\s]/g, ''));
  if (!Number.isFinite(n) || n < 0 || n > 1e6) throw new InputError(`${label} must be an amount in dollars.`);
  return Math.round(n * 100) / 100;
}
function day(v, label) {
  if (v == null || String(v).trim() === '') return null;
  const t = String(v).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t) || Number.isNaN(Date.parse(`${t}T00:00:00Z`))) throw new InputError(`${label} must be a date.`);
  return t;
}
function oneOf(v, allowed, label) {
  if (!allowed.includes(v)) throw new InputError(`${label} must be one of: ${allowed.join(', ')}.`);
  return v;
}
function int(v, lo, hi, label) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < lo || n > hi) throw new InputError(`${label} must be a whole number from ${lo} to ${hi}.`);
  return n;
}
function handle(v, label) {
  const t = str(v, 100, label);
  return t ? t.replace(/^@+/, '') : null;
}
function email(v) {
  const t = str(v, 255, 'Email');
  if (t && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t)) throw new InputError("That email address doesn't look right.");
  return t;
}
function link(v, label) {
  const t = str(v, 2000, label);
  if (!t) return null;
  let u;
  try { u = new URL(t); } catch (_) { throw new InputError(`${label} must be a web link (https://...).`); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new InputError(`${label} must be a web link (https://...).`);
  return u.toString();
}

// ---------- Creators ----------
const CREATOR_FIELDS = {
  name: (v) => str(v, 255, 'Name'),
  email,
  phone: (v) => str(v, 50, 'Phone'),
  instagram_handle: (v) => handle(v, 'Instagram'),
  tiktok_handle: (v) => handle(v, 'TikTok'),
  status: (v) => oneOf(v, CREATOR_STATUSES, 'Status'),
  top_size: (v) => str(v, 20, 'Top size'),
  bottom_alpha_size: (v) => str(v, 20, 'Bottom size'),
  bottom_waist_size: (v) => str(v, 20, 'Waist size'),
  address_line1: (v) => str(v, 255, 'Address'),
  address_line2: (v) => str(v, 255, 'Address line 2'),
  suburb: (v) => str(v, 120, 'Suburb'),
  state: (v) => str(v, 60, 'State'),
  postcode: (v) => str(v, 12, 'Postcode'),
  country: (v) => str(v, 60, 'Country') || 'Australia',
  rate_per_video: (v) => money(v, 'UGC video rate'),
  reel_rate: (v) => money(v, 'Reel / post rate'),
  rate_notes: (v) => str(v, 1000, 'Rate notes'),
  notes: (v) => str(v, 4000, 'Notes'),
  content_creator_id: (v) => (v == null || v === '' ? null : int(v, 1, 2147483647, 'Linked filming person')),
};

function pick(input, fields) {
  const out = {};
  for (const [k, clean] of Object.entries(fields)) if (input && has(input, k)) out[k] = clean(input[k]);
  return out;
}

function uniqueEmail(err) {
  if (err && err.code === '23505' && /email/.test(err.constraint || err.detail || '')) throw new InputError('Another creator already has that email address.', 409);
  throw err;
}

async function listCreators(db, { status } = {}) {
  const params = [];
  let where = '';
  if (status === 'current') where = "WHERE c.status <> 'archived'";
  else if (status) { params.push(oneOf(status, CREATOR_STATUSES, 'Status')); where = 'WHERE c.status = $1'; }
  return (await db.query(
    `SELECT c.*, cc.name AS content_creator_name,
            (SELECT COUNT(*)::int FROM ugc_briefs b WHERE b.creator_id = c.id) AS briefs,
            (SELECT COUNT(*)::int FROM ugc_briefs b WHERE b.creator_id = c.id AND b.status NOT IN ('live', 'cancelled')) AS open_briefs
       FROM ugc_creators c LEFT JOIN content_creators cc ON cc.id = c.content_creator_id
       ${where}
      ORDER BY (c.status = 'archived'), lower(c.name), c.id`, params)).rows;
}

async function getCreator(db, id) {
  const row = (await db.query(
    'SELECT c.*, cc.name AS content_creator_name FROM ugc_creators c LEFT JOIN content_creators cc ON cc.id = c.content_creator_id WHERE c.id = $1', [id])).rows[0];
  if (!row) throw new InputError('Creator not found.', 404);
  return row;
}

// The cleaned fields of a new creator, or an InputError saying what's wrong. The spreadsheet import checks each row with this before adding any.
function validateCreator(input) {
  const data = pick(input, CREATOR_FIELDS);
  if (!data.name) throw new InputError('Name is required.');
  return data;
}

async function createCreator(db, input, userId, { via } = {}) {
  const data = validateCreator(input);
  const cols = [...Object.keys(data), 'created_by_user_id'];
  const vals = [...Object.values(data), userId || null];
  try {
    const row = (await db.query(
      `INSERT INTO ugc_creators (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`, vals)).rows[0];
    await logEvent(db, { creatorId: row.id, kind: 'creator_added', message: `${data.name} added as a UGC creator${via ? ` (${via})` : ''}.`, userId });
    return getCreator(db, row.id);
  } catch (err) {
    return uniqueEmail(err);
  }
}

async function updateCreator(db, id, input, userId) {
  const before = await getCreator(db, id);
  const data = pick(input, CREATOR_FIELDS);
  if (has(data, 'name') && !data.name) throw new InputError('Name is required.');
  const keys = Object.keys(data);
  if (!keys.length) return before;
  try {
    await db.query(
      `UPDATE ugc_creators SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`, [id, ...Object.values(data)]);
  } catch (err) {
    uniqueEmail(err);
  }
  if (has(data, 'status') && data.status !== before.status) {
    await logEvent(db, { creatorId: id, kind: 'creator_status', message: `Status: ${before.status} → ${data.status}.`, userId });
  }
  return getCreator(db, id);
}

// Only a creator with no briefs can be deleted (a mistake); anyone with work on record is archived instead.
async function deleteCreator(db, id) {
  const n = (await db.query('SELECT COUNT(*)::int AS n FROM ugc_briefs WHERE creator_id = $1', [id])).rows[0].n;
  if (n > 0) throw new InputError('This creator has briefs, so they are archived instead of deleted (set their status to Archived).', 409);
  const r = await db.query('DELETE FROM ugc_creators WHERE id = $1', [id]);
  if (!r.rowCount) throw new InputError('Creator not found.', 404);
}

// ---------- Briefs ----------
const BRIEF_FIELDS = {
  title: (v) => str(v, 255, 'Title'),
  concept: (v) => str(v, 255, 'Concept'),
  status: (v) => oneOf(v, BRIEF_STATUSES, 'Status'),
  due_date: (v) => day(v, 'Due date'),
  videos_requested: (v) => int(v, 1, 20, 'Videos'),
  fee: (v) => money(v, 'Fee'),
  payment_status: (v) => oneOf(v, PAYMENT_STATUSES, 'Payment'),
  usage_rights: (v) => str(v, 2000, 'Usage rights'),
  usage_rights_until: (v) => day(v, 'Usage rights until'),
  direction: (v) => str(v, 4000, 'Direction'),
};

const BRIEF_LIST_SQL = `
  SELECT b.id, b.creator_id, b.title, b.concept, b.status, b.due_date, b.videos_requested, b.fee, b.payment_status,
         b.usage_rights_until, b.updated_at, b.created_at, (b.brief IS NOT NULL) AS has_brief,
         c.name AS creator_name, c.instagram_handle,
         (SELECT COUNT(*)::int FROM ugc_brief_products p WHERE p.brief_id = b.id) AS products,
         (SELECT COUNT(*)::int FROM ugc_content x WHERE x.brief_id = b.id) AS content,
         (SELECT COUNT(*)::int FROM ugc_content x WHERE x.brief_id = b.id AND x.status IN ('approved', 'sent_to_meta')) AS content_approved,
         (SELECT s.status FROM ugc_shipments s WHERE s.brief_id = b.id ORDER BY s.created_at DESC, s.id DESC LIMIT 1) AS shipment_status
    FROM ugc_briefs b JOIN ugc_creators c ON c.id = b.creator_id`;

async function listBriefs(db, { creatorId, includeClosed = true } = {}) {
  const where = [];
  const params = [];
  if (creatorId) { params.push(creatorId); where.push(`b.creator_id = $${params.length}`); }
  if (!includeClosed) where.push("b.status NOT IN ('live', 'cancelled')");
  return (await db.query(
    `${BRIEF_LIST_SQL} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY (b.status IN ('live', 'cancelled')), b.due_date NULLS LAST, b.id DESC`, params)).rows.map(plainDates);
}

async function getBrief(db, id) {
  const brief = (await db.query(
    `SELECT b.*, c.name AS creator_name, cr.name AS created_by_name
       FROM ugc_briefs b JOIN ugc_creators c ON c.id = b.creator_id LEFT JOIN users cr ON cr.id = b.created_by_user_id
      WHERE b.id = $1`, [id])).rows[0];
  if (!brief) throw new InputError('Brief not found.', 404);
  const [products, shipments, content, events] = await Promise.all([
    db.query('SELECT * FROM ugc_brief_products WHERE brief_id = $1 ORDER BY id', [id]),
    db.query('SELECT * FROM ugc_shipments WHERE brief_id = $1 ORDER BY created_at DESC, id DESC', [id]),
    db.query(
      `SELECT x.*, u.name AS reviewed_by_name FROM ugc_content x LEFT JOIN users u ON u.id = x.reviewed_by_user_id
        WHERE x.brief_id = $1 ORDER BY x.created_at, x.id`, [id]),
    db.query(
      `SELECT e.id, e.kind, e.message, e.created_at, u.name AS user_name FROM ugc_events e LEFT JOIN users u ON u.id = e.user_id
        WHERE e.brief_id = $1 ORDER BY e.created_at DESC, e.id DESC LIMIT 100`, [id]),
  ]);
  return { ...plainDates(brief), products: products.rows, shipments: shipments.rows.map(plainDates), content: content.rows, events: events.rows };
}

async function createBrief(db, input, userId) {
  const creatorId = int(input && input.creator_id, 1, 2147483647, 'Creator');
  const creator = await getCreator(db, creatorId);
  if (creator.status === 'archived') throw new InputError('This creator is archived. Set them back to Active first.', 409);
  const data = pick(input, BRIEF_FIELDS);
  if (!data.title) throw new InputError('Title is required.');
  if (data.fee == null && creator.rate_per_video != null) data.fee = Number(creator.rate_per_video) * (data.videos_requested || 1);
  const cols = ['creator_id', ...Object.keys(data), 'created_by_user_id'];
  const vals = [creatorId, ...Object.values(data), userId || null];
  const row = (await db.query(
    `INSERT INTO ugc_briefs (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`, vals)).rows[0];
  await logEvent(db, { briefId: row.id, creatorId, kind: 'brief_created', message: `Brief "${data.title}" created.`, userId });
  return getBrief(db, row.id);
}

async function updateBrief(db, id, input, userId) {
  const before = (await db.query('SELECT id, creator_id, status, payment_status FROM ugc_briefs WHERE id = $1', [id])).rows[0];
  if (!before) throw new InputError('Brief not found.', 404);
  const data = pick(input, BRIEF_FIELDS);
  if (has(data, 'title') && !data.title) throw new InputError('Title is required.');
  const keys = Object.keys(data);
  if (keys.length) {
    await db.query(`UPDATE ugc_briefs SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`, [id, ...Object.values(data)]);
  }
  if (has(data, 'status') && data.status !== before.status) {
    await logEvent(db, { briefId: id, creatorId: before.creator_id, kind: 'status', message: `Status: ${label(before.status)} → ${label(data.status)}.`, userId });
  }
  if (has(data, 'payment_status') && data.payment_status !== before.payment_status) {
    await logEvent(db, { briefId: id, creatorId: before.creator_id, kind: 'payment', message: `Payment: ${label(before.payment_status)} → ${label(data.payment_status)}.`, userId });
  }
  return getBrief(db, id);
}

async function saveBriefText(db, id, briefJson, { model = null, userId = null } = {}) {
  const r = await db.query(
    `UPDATE ugc_briefs SET brief = $2, brief_model = $3::text, brief_generated_at = CASE WHEN $3::text IS NULL THEN brief_generated_at ELSE now() END,
            updated_at = now() WHERE id = $1 RETURNING creator_id`, [id, JSON.stringify(briefJson), model]);
  if (!r.rowCount) throw new InputError('Brief not found.', 404);
  await logEvent(db, {
    briefId: id, creatorId: r.rows[0].creator_id, kind: model ? 'brief_written' : 'brief_edited',
    message: model ? `Claude wrote the brief (${model}).` : 'Brief edited.', userId,
  });
  return getBrief(db, id);
}

// Statuses only ever move FORWARD on their own (a shipment, content arriving, an approval); a person can still set any status by hand.
const label = (s) => String(s || '').replace(/_/g, ' ');
async function advanceStatus(db, id, to, userId) {
  const rank = BRIEF_STATUSES.indexOf(to);
  const row = (await db.query('SELECT status, creator_id FROM ugc_briefs WHERE id = $1', [id])).rows[0];
  if (!row || row.status === 'cancelled' || BRIEF_STATUSES.indexOf(row.status) >= rank) return false;
  await db.query('UPDATE ugc_briefs SET status = $2, updated_at = now() WHERE id = $1', [id, to]);
  await logEvent(db, { briefId: id, creatorId: row.creator_id, kind: 'status', message: `Status: ${label(row.status)} → ${label(to)}.`, userId });
  return true;
}

// ---------- Products ----------
const PRODUCT_FIELDS = {
  style_code: (v) => {
    const t = str(v, 40, 'Style code');
    return t ? t.toUpperCase().replace(/\s+/g, '') : null;
  },
  product_name: (v) => str(v, 255, 'Product'),
  colour: (v) => str(v, 120, 'Colour'),
  size: (v) => str(v, 20, 'Size'),
  quantity: (v) => int(v, 1, 10, 'Quantity'),
};

async function addProduct(db, briefId, input, userId) {
  const data = pick(input, PRODUCT_FIELDS);
  if (!data.style_code) throw new InputError('Pick a product (its style code).');
  const brief = (await db.query('SELECT creator_id FROM ugc_briefs WHERE id = $1', [briefId])).rows[0];
  if (!brief) throw new InputError('Brief not found.', 404);
  const cols = ['brief_id', ...Object.keys(data)];
  await db.query(`INSERT INTO ugc_brief_products (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')})`, [briefId, ...Object.values(data)]);
  await logEvent(db, { briefId, creatorId: brief.creator_id, kind: 'product_added', message: `Added ${data.product_name || data.style_code}${data.size ? `, size ${data.size}` : ''}.`, userId });
  return getBrief(db, briefId);
}

async function updateProduct(db, briefId, productId, input) {
  const data = pick(input, { size: PRODUCT_FIELDS.size, quantity: PRODUCT_FIELDS.quantity, colour: PRODUCT_FIELDS.colour });
  const keys = Object.keys(data);
  if (keys.length) {
    const r = await db.query(
      `UPDATE ugc_brief_products SET ${keys.map((k, i) => `${k} = $${i + 3}`).join(', ')} WHERE id = $1 AND brief_id = $2`, [productId, briefId, ...Object.values(data)]);
    if (!r.rowCount) throw new InputError('Product not found on this brief.', 404);
  }
  return getBrief(db, briefId);
}

async function removeProduct(db, briefId, productId) {
  const r = await db.query('DELETE FROM ugc_brief_products WHERE id = $1 AND brief_id = $2', [productId, briefId]);
  if (!r.rowCount) throw new InputError('Product not found on this brief.', 404);
  return getBrief(db, briefId);
}

// ---------- Content ----------
async function addContent(db, briefId, input, userId) {
  const url = link(input && input.url, 'Link');
  if (!url) throw new InputError('Paste the link the creator sent (Dropbox, Google Drive, WeTransfer...).');
  const brief = (await db.query('SELECT creator_id FROM ugc_briefs WHERE id = $1', [briefId])).rows[0];
  if (!brief) throw new InputError('Brief not found.', 404);
  const kind = input.kind ? oneOf(input.kind, ['video', 'image'], 'Kind') : 'video';
  const title = str(input.title, 255, 'Title');
  await db.query('INSERT INTO ugc_content (brief_id, title, url, kind, created_by_user_id) VALUES ($1, $2, $3, $4, $5)', [briefId, title, url, kind, userId || null]);
  await logEvent(db, { briefId, creatorId: brief.creator_id, kind: 'content_added', message: `Content received${title ? `: ${title}` : ''}.`, userId });
  await advanceStatus(db, briefId, 'content_received', userId);
  return getBrief(db, briefId);
}

async function reviewContent(db, briefId, contentId, input, userId) {
  const row = (await db.query('SELECT x.*, b.creator_id FROM ugc_content x JOIN ugc_briefs b ON b.id = x.brief_id WHERE x.id = $1 AND x.brief_id = $2', [contentId, briefId])).rows[0];
  if (!row) throw new InputError('Content not found on this brief.', 404);
  const status = input.status ? oneOf(input.status, CONTENT_STATUSES, 'Status') : row.status;
  const feedback = has(input, 'feedback') ? str(input.feedback, 4000, 'Feedback') : row.feedback;
  let metaAdId = row.meta_ad_id;
  if (has(input, 'meta_ad_id')) {
    metaAdId = str(input.meta_ad_id, 64, 'Meta ad ID');
    if (metaAdId && !/^\d{6,30}$/.test(metaAdId)) throw new InputError('The Meta ad ID is the long number in Ads Manager.');
  }
  if (status === 'changes_requested' && !feedback) throw new InputError('Say what needs to change, so the creator knows.');
  const reviewed = status !== row.status;
  await db.query(
    `UPDATE ugc_content SET status = $3, feedback = $4, meta_ad_id = $5,
            reviewed_by_user_id = CASE WHEN $6 THEN $7 ELSE reviewed_by_user_id END, reviewed_at = CASE WHEN $6 THEN now() ELSE reviewed_at END
      WHERE id = $1 AND brief_id = $2`, [contentId, briefId, status, feedback, metaAdId, reviewed, userId || null]);
  if (reviewed) {
    await logEvent(db, { briefId, creatorId: row.creator_id, kind: 'content_review', message: `${row.title || 'Content'}: ${label(status)}${feedback && status !== 'approved' ? ` (${feedback.slice(0, 200)})` : ''}.`, userId });
    if (status === 'approved') await advanceStatus(db, briefId, 'approved', userId);
    if (status === 'sent_to_meta') await advanceStatus(db, briefId, 'live', userId);
  }
  return getBrief(db, briefId);
}

// ---------- Shipments ----------
// The first Customer PO poFor(1), poFor(2)... that no parcel has yet: Tuesday's "JESS LEE 15/12/26", then "JESS LEE 15/12/26 #2"
// for a second parcel for the same person that day (amOrders.customerPoFor).
async function nextCustomerPo(db, poFor) {
  for (let seq = 1; seq < 100; seq++) {
    const po = poFor(seq);
    if (!(await db.query('SELECT 1 FROM ugc_shipments WHERE upper(customer_po) = upper($1)', [po])).rows.length) return po;
  }
  throw new InputError('There are already 99 parcels for this person today.', 409);
}

async function insertShipment(db, { briefId, customerPo, shipTo, lines, grams, pickPriority = null, cardMessage = null, userId }) {
  return (await db.query(
    `INSERT INTO ugc_shipments (brief_id, customer_po, ship_to, lines, parcel_grams, pick_priority, card_message, created_by_user_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
    [briefId, customerPo, JSON.stringify(shipTo), JSON.stringify(lines), grams || null, pickPriority, cardMessage, userId || null])).rows[0];
}

// Claims a parcel for ONE outside call (Tuesday's compare-and-set before every ApparelMagic or Shippit POST), so a double click or two people
// can't both send it. The claim is "Needs attention" with what to check, so a call that never comes back (a crash, a timeout) leaves the parcel
// locked for a person, never free to be sent again. Returns false when someone else got there first.
async function claimShipment(db, briefId, shipmentId, { from, needsAmOrder = false, message }) {
  const r = await db.query(
    `UPDATE ugc_shipments SET status = 'needs_attention', last_error = $4, updated_at = now()
      WHERE id = $1 AND brief_id = $2 AND status = ANY($3::text[]) AND tracking_number IS NULL
        AND ${needsAmOrder ? 'am_order_id IS NOT NULL' : 'am_order_id IS NULL'}`,
    [shipmentId, briefId, from, String(message).slice(0, 1000)]);
  return r.rowCount === 1;
}

const SHIPMENT_FIELDS = {
  status: (v) => oneOf(v, SHIPMENT_STATUSES, 'Status'),
  am_order_id: (v) => {
    const t = str(v, 40, 'ApparelMagic order');
    if (t && !/^\d+$/.test(t)) throw new InputError('The ApparelMagic order number is digits only.');
    return t;
  },
  tracking_number: (v) => {
    const t = str(v, 60, 'Tracking number');
    if (t && !/^[A-Za-z0-9_-]{4,60}$/.test(t)) throw new InputError("That doesn't look like a tracking number.");
    return t;
  },
  tracking_url: (v) => link(v, 'Tracking link'),
  tracking_state: (v) => str(v, 60, 'Tracking state'),
  last_error: (v) => str(v, 1000, 'Problem'),
  delivered_on: (v) => day(v, 'Delivered on'),
};

async function getShipment(db, briefId, shipmentId) {
  const row = (await db.query('SELECT * FROM ugc_shipments WHERE id = $1 AND brief_id = $2', [shipmentId, briefId])).rows[0];
  if (!row) throw new InputError('Shipment not found on this brief.', 404);
  return plainDates(row);
}

async function updateShipment(db, briefId, shipmentId, input, userId, { event } = {}) {
  const before = await getShipment(db, briefId, shipmentId);
  const data = pick(input, SHIPMENT_FIELDS);
  const keys = Object.keys(data);
  if (keys.length) {
    await db.query(`UPDATE ugc_shipments SET ${keys.map((k, i) => `${k} = $${i + 3}`).join(', ')}, updated_at = now() WHERE id = $1 AND brief_id = $2`,
      [shipmentId, briefId, ...Object.values(data)]);
  }
  const brief = (await db.query('SELECT creator_id FROM ugc_briefs WHERE id = $1', [briefId])).rows[0];
  if (event) await logEvent(db, { briefId, creatorId: brief.creator_id, kind: 'shipment', message: event, userId });
  else if (has(data, 'status') && data.status !== before.status) {
    await logEvent(db, { briefId, creatorId: brief.creator_id, kind: 'shipment', message: `Parcel ${before.customer_po}: ${label(before.status)} → ${label(data.status)}.`, userId });
  }
  const status = has(data, 'status') ? data.status : before.status;
  if (['am_ordered', 'shippit_created', 'in_transit'].includes(status)) await advanceStatus(db, briefId, 'gifting', userId);
  if (status === 'delivered') await advanceStatus(db, briefId, 'filming', userId);
  return getShipment(db, briefId, shipmentId);
}

// ---------- History ----------
async function logEvent(db, { creatorId = null, briefId = null, kind, message, userId = null }) {
  await db.query('INSERT INTO ugc_events (creator_id, brief_id, kind, message, user_id) VALUES ($1, $2, $3, $4, $5)',
    [creatorId, briefId, kind, String(message).slice(0, 1000), userId || null]);
}

async function creatorEvents(db, creatorId) {
  return (await db.query(
    `SELECT e.id, e.kind, e.message, e.created_at, e.brief_id, u.name AS user_name FROM ugc_events e LEFT JOIN users u ON u.id = e.user_id
      WHERE e.creator_id = $1 ORDER BY e.created_at DESC, e.id DESC LIMIT 100`, [creatorId])).rows;
}

// ---------- Meta results (stored data only) ----------
// A creator's ads are the ones Ad Matching gave their name as Creator (case and spaces ignored), plus any ad typed on their approved content.
async function creatorPerformance(db, creatorId, days = 90) {
  const creator = await getCreator(db, creatorId);
  const d = int(days, 7, 730, 'Days');
  const row = (await db.query(
    `WITH ads AS (
        SELECT c.meta_ad_id FROM meta_ad_classifications c
         WHERE lower(regexp_replace(btrim(c.creator_name), '\\s+', ' ', 'g')) = lower(regexp_replace(btrim($1), '\\s+', ' ', 'g'))
        UNION
        SELECT x.meta_ad_id FROM ugc_content x JOIN ugc_briefs b ON b.id = x.brief_id
         WHERE b.creator_id = $2 AND x.meta_ad_id IS NOT NULL)
     SELECT COUNT(DISTINCT ads.meta_ad_id)::int AS ads,
            COUNT(DISTINCT i.meta_ad_id)::int AS ads_with_results,
            COALESCE(SUM(i.spend), 0)::float AS spend,
            COALESCE(SUM(i.impressions), 0)::bigint AS impressions,
            COALESCE(SUM(i.outbound_clicks), 0)::bigint AS clicks,
            COALESCE(SUM(i.purchases), 0)::bigint AS purchases,
            COALESCE(SUM(i.purchase_value), 0)::float AS purchase_value
       FROM ads LEFT JOIN meta_ad_insights_daily i
         ON i.meta_ad_id = ads.meta_ad_id AND i.insight_date >= (CURRENT_DATE - $3::int)`, [creator.name, creatorId, d])).rows[0];
  const spend = Number(row.spend) || 0;
  return {
    days: d,
    ads: row.ads,
    ads_with_results: row.ads_with_results,
    spend,
    impressions: Number(row.impressions),
    clicks: Number(row.clicks),
    purchases: Number(row.purchases),
    purchase_value: Number(row.purchase_value) || 0,
    roas: spend > 0 ? Math.round(((Number(row.purchase_value) || 0) / spend) * 100) / 100 : null,
    cpa: Number(row.purchases) > 0 ? Math.round((spend / Number(row.purchases)) * 100) / 100 : null,
  };
}

async function summary(db) {
  const rows = (await db.query(
    `SELECT status, COUNT(*)::int AS n FROM ugc_briefs GROUP BY status`)).rows;
  const byStatus = Object.fromEntries(BRIEF_STATUSES.map((s) => [s, 0]));
  rows.forEach((r) => { byStatus[r.status] = r.n; });
  const extra = (await db.query(
    `SELECT (SELECT COUNT(*)::int FROM ugc_creators WHERE status = 'active') AS active_creators,
            (SELECT COUNT(*)::int FROM ugc_briefs WHERE payment_status = 'approved') AS awaiting_payment,
            (SELECT COALESCE(SUM(fee), 0)::float FROM ugc_briefs WHERE payment_status = 'approved') AS awaiting_payment_amount,
            (SELECT COUNT(*)::int FROM ugc_briefs WHERE due_date < CURRENT_DATE AND status NOT IN ('approved', 'live', 'cancelled')) AS overdue,
            (SELECT COUNT(*)::int FROM ugc_content WHERE status = 'received') AS to_review,
            (SELECT COUNT(*)::int FROM ugc_shipments WHERE status = 'needs_attention') AS parcels_need_attention`)).rows[0];
  return { by_status: byStatus, ...extra };
}

module.exports = {
  InputError, CREATOR_STATUSES, BRIEF_STATUSES, PAYMENT_STATUSES, CONTENT_STATUSES, SHIPMENT_STATUSES,
  listCreators, getCreator, validateCreator, createCreator, updateCreator, deleteCreator,
  listBriefs, getBrief, createBrief, updateBrief, saveBriefText, advanceStatus,
  addProduct, updateProduct, removeProduct,
  addContent, reviewContent,
  nextCustomerPo, insertShipment, claimShipment, getShipment, updateShipment,
  logEvent, creatorEvents, creatorPerformance, summary,
};
