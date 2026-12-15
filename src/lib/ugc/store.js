'use strict';
// UGC module: the database side (db/ugc.sql). Every function takes the pool (or a client) first, so tests run against a throwaway database.
// Only ugc_* tables are written. Meta results are READ from the stored Meta tables (meta_ad_classifications, meta_ad_insights_daily) and a
// content's Meta Upload row (meta_uploads): no Meta call is made here. A brief is shown as a creator "job"; lib/ugc/job.js works out its state.

const jobLib = require('./job');
const tracking = require('./tracking');
const ugcBrief = require('../../../public/ugcBrief');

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
const DATE_COLUMNS = ['due_date', 'usage_rights_until', 'delivered_on', 'shipped_on', 'expected_delivery_on'];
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
function bool(v) {
  if (v === true || v === false) return v;
  return /^(1|true|on|yes)$/i.test(String(v == null ? '' : v).trim());
}
function userRef(v, label) {
  return v == null || v === '' ? null : int(v, 1, 2147483647, label);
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
  mention_notes: (v) => str(v, 4000, 'Things to mention'),
  avoid_notes: (v) => str(v, 4000, 'Things not to mention'),
  owner_user_id: (v) => userRef(v, 'Owner'),
  raw_footage: bool,
};

// Which parts of the brief are shared: a list of known section keys (an unknown key is an error, an empty list is allowed).
function sections(v) {
  if (!Array.isArray(v)) throw new InputError('Sections must be a list.');
  const bad = v.filter((k) => !ugcBrief.KEYS.includes(k));
  if (bad.length) throw new InputError(`Unknown brief section: ${bad.join(', ')}.`);
  return ugcBrief.KEYS.filter((k) => v.includes(k));
}
function noSuchUser(err) {
  if (err && err.code === '23503' && /user/.test(err.constraint || err.detail || '')) throw new InputError("That person isn't a user here.");
  throw err;
}

const ADDRESS_OK_SQL = `(NULLIF(btrim(c.address_line1), '') IS NOT NULL AND NULLIF(btrim(c.suburb), '') IS NOT NULL
  AND NULLIF(btrim(c.state), '') IS NOT NULL AND NULLIF(btrim(c.postcode), '') IS NOT NULL)`;
const CONTENT_SQL = `
  SELECT x.*, u.name AS reviewed_by_name, mu.upload_status AS mu_upload_status, mu.meta_status AS mu_meta_status, mu.meta_error AS mu_meta_error,
         mu.meta_ad_id AS mu_meta_ad_id, mu.meta_ad_name AS mu_meta_ad_name, mu.file_name AS mu_file_name, (mu.hidden_at IS NOT NULL) AS mu_hidden
    FROM ugc_content x LEFT JOIN users u ON u.id = x.reviewed_by_user_id LEFT JOIN meta_uploads mu ON mu.id = x.meta_upload_id`;

const JOB_LIST_SQL = `
  SELECT b.id, b.creator_id, b.title, b.concept, b.status, b.due_date, b.videos_requested, b.raw_footage, b.fee, b.payment_status,
         b.usage_rights, b.usage_rights_until, b.brief, b.brief_sections, b.brief_sent_at, b.last_chased_at, b.updated_at, b.created_at,
         COALESCE(b.owner_user_id, b.created_by_user_id) AS owner_id, ou.name AS owner_name,
         c.name AS creator_name, c.instagram_handle, ${ADDRESS_OK_SQL} AS address_ok,
         (SELECT COUNT(*)::int FROM ugc_brief_products p WHERE p.brief_id = b.id) AS products
    FROM ugc_briefs b JOIN ugc_creators c ON c.id = b.creator_id LEFT JOIN users ou ON ou.id = COALESCE(b.owner_user_id, b.created_by_user_id)`;

// What the overview list shows of a job's state (the job page gets all of it).
function listState(st) {
  const c = st.content;
  return {
    stage: st.stage, flags: st.flags, next_action: st.next_action, next_date: st.next_date, filters: st.filters, priority: st.priority,
    sort_date: st.sort_date, overdue_days: st.overdue_days, closed: st.closed,
    counts: { total: c.total, received: c.received, approved: c.approved, videos: c.videos, uploaded: c.uploaded, to_review: c.to_review },
  };
}

// Every job (or every open one) with its state, worked out from its parcels and content. The overview filters and counts these on the page.
async function listJobs(db, { creatorId, includeClosed = true, today = jobLib.melbourneToday() } = {}) {
  const where = [];
  const params = [];
  if (creatorId) { params.push(creatorId); where.push(`b.creator_id = $${params.length}`); }
  if (!includeClosed) where.push("b.status NOT IN ('live', 'cancelled')");
  const jobs = (await db.query(`${JOB_LIST_SQL} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY b.id DESC`, params)).rows.map(plainDates);
  if (!jobs.length) return [];
  const ids = jobs.map((j) => j.id);
  const [ships, content] = await Promise.all([
    db.query('SELECT * FROM ugc_shipments WHERE brief_id = ANY($1::int[]) ORDER BY created_at DESC, id DESC', [ids]),
    db.query(`${CONTENT_SQL} WHERE x.brief_id = ANY($1::int[]) ORDER BY x.created_at, x.id`, [ids]),
  ]);
  const group = (rows) => rows.reduce((m, r) => m.set(r.brief_id, [...(m.get(r.brief_id) || []), r]), new Map());
  const shipsBy = group(ships.rows.map(plainDates));
  const contentBy = group(content.rows);
  return jobs.map((j) => {
    const st = jobLib.jobState(j, { shipments: shipsBy.get(j.id) || [], content: contentBy.get(j.id) || [], today });
    const { brief: _b, brief_sections: _s, usage_rights: _u, ...row } = j;
    return { ...row, has_brief: st.has_brief, state: listState(st) };
  });
}

// A creator's jobs (the creator window lists them).
async function listBriefs(db, opts = {}) {
  return listJobs(db, opts);
}

async function getBrief(db, id, { today = jobLib.melbourneToday() } = {}) {
  const brief = (await db.query(
    `SELECT b.*, c.name AS creator_name, c.instagram_handle, ${ADDRESS_OK_SQL} AS address_ok, cr.name AS created_by_name,
            COALESCE(b.owner_user_id, b.created_by_user_id) AS owner_id, ou.name AS owner_name, su.name AS brief_sent_by_name, ch.name AS last_chased_by_name
       FROM ugc_briefs b JOIN ugc_creators c ON c.id = b.creator_id LEFT JOIN users cr ON cr.id = b.created_by_user_id
       LEFT JOIN users ou ON ou.id = COALESCE(b.owner_user_id, b.created_by_user_id) LEFT JOIN users su ON su.id = b.brief_sent_by_user_id
       LEFT JOIN users ch ON ch.id = b.last_chased_by_user_id
      WHERE b.id = $1`, [id])).rows[0];
  if (!brief) throw new InputError('Job not found.', 404);
  const [products, shipments, content, events] = await Promise.all([
    db.query('SELECT * FROM ugc_brief_products WHERE brief_id = $1 ORDER BY id', [id]),
    db.query('SELECT * FROM ugc_shipments WHERE brief_id = $1 ORDER BY created_at DESC, id DESC', [id]),
    db.query(`${CONTENT_SQL} WHERE x.brief_id = $1 ORDER BY x.created_at, x.id`, [id]),
    db.query(
      `SELECT e.id, e.kind, e.message, e.created_at, u.name AS user_name FROM ugc_events e LEFT JOIN users u ON u.id = e.user_id
        WHERE e.brief_id = $1 ORDER BY e.created_at DESC, e.id DESC LIMIT 100`, [id]),
  ]);
  const job = { ...plainDates(brief), products: products.rows, shipments: shipments.rows.map((r) => ({ ...plainDates(r), tracking_label: r.tracking_state ? tracking.labelOf(r.tracking_state) : null })), content: content.rows, events: events.rows };
  job.state = jobLib.jobState(job, { shipments: job.shipments, content: job.content, today });
  return job;
}

async function createBrief(db, input, userId) {
  const creatorId = int(input && input.creator_id, 1, 2147483647, 'Creator');
  const creator = await getCreator(db, creatorId);
  if (creator.status === 'archived') throw new InputError('This creator is archived. Set them back to Active first.', 409);
  const data = pick(input, BRIEF_FIELDS);
  if (!data.title) throw new InputError('Title is required.');
  if (data.fee == null && creator.rate_per_video != null) data.fee = Number(creator.rate_per_video) * (data.videos_requested || 1);
  // A $0 job (gift only) has no payment to track.
  if (data.fee === 0 && !has(data, 'payment_status')) data.payment_status = 'not_applicable';
  if (!has(data, 'owner_user_id') && userId) data.owner_user_id = userId;
  // A new job starts with Hooks only (v2.7.1); the team ticks more when they want them.
  data.brief_sections = JSON.stringify(has(input, 'brief_sections') ? sections(input.brief_sections) : ugcBrief.HOOKS_ONLY);
  const cols = ['creator_id', ...Object.keys(data), 'created_by_user_id'];
  const vals = [creatorId, ...Object.values(data), userId || null];
  let row;
  try {
    row = (await db.query(
      `INSERT INTO ugc_briefs (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`, vals)).rows[0];
  } catch (err) { noSuchUser(err); }
  await logEvent(db, { briefId: row.id, creatorId, kind: 'brief_created', message: `Job "${data.title}" created.`, userId });
  return getBrief(db, row.id);
}

async function updateBrief(db, id, input, userId) {
  const before = (await db.query('SELECT id, creator_id, status, payment_status FROM ugc_briefs WHERE id = $1', [id])).rows[0];
  if (!before) throw new InputError('Job not found.', 404);
  const data = pick(input, BRIEF_FIELDS);
  if (has(data, 'title') && !data.title) throw new InputError('Title is required.');
  const keys = Object.keys(data);
  if (keys.length) {
    try {
      await db.query(`UPDATE ugc_briefs SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`, [id, ...Object.values(data)]);
    } catch (err) { noSuchUser(err); }
  }
  if (has(data, 'status') && data.status !== before.status) {
    await logEvent(db, { briefId: id, creatorId: before.creator_id, kind: 'status', message: `Status: ${label(before.status)} → ${label(data.status)}.`, userId });
  }
  if (has(data, 'payment_status') && data.payment_status !== before.payment_status) {
    await logEvent(db, { briefId: id, creatorId: before.creator_id, kind: 'payment', message: `Payment: ${label(before.payment_status)} → ${label(data.payment_status)}.`, userId });
  }
  return getBrief(db, id);
}

// Saves the brief as the person has it: the text of every section (ticked or not), which sections are shared, and the team's two notes.
// `model` is set when the person accepted Claude's suggestion, so the history says where the words came from. An empty brief can be saved.
async function saveBriefText(db, id, { brief, sections: shared, mention_notes: mention, avoid_notes: avoid, model = null } = {}, userId = null) {
  const sets = ['brief = $2'];
  const vals = [id, JSON.stringify(brief)];
  if (shared !== undefined) { vals.push(JSON.stringify(sections(shared))); sets.push(`brief_sections = $${vals.length}`); }
  if (mention !== undefined) { vals.push(str(mention, 4000, 'Things to mention')); sets.push(`mention_notes = $${vals.length}`); }
  if (avoid !== undefined) { vals.push(str(avoid, 4000, 'Things not to mention')); sets.push(`avoid_notes = $${vals.length}`); }
  if (model) { vals.push(String(model).slice(0, 100)); sets.push(`brief_model = $${vals.length}`, 'brief_generated_at = now()'); }
  const r = await db.query(`UPDATE ugc_briefs SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 RETURNING creator_id`, vals);
  if (!r.rowCount) throw new InputError('Job not found.', 404);
  await logEvent(db, {
    briefId: id, creatorId: r.rows[0].creator_id, kind: model ? 'brief_written' : 'brief_edited',
    message: model ? `Brief saved with Claude's draft (${model}).` : 'Brief saved.', userId,
  });
  return getBrief(db, id);
}

// The creator-facing brief of a stored job, as ugcBrief builds it for the page.
function creatorBriefModel(job) {
  return { title: job.title, creatorName: job.creator_name, brief: job.brief || {}, sections: job.brief_sections, mention: job.mention_notes, avoid: job.avoid_notes };
}

// "Mark as sent": the team copied the brief and sent it themselves. A brief with nothing to share can't be marked as sent.
async function markBriefSent(db, id, userId) {
  const job = await getBrief(db, id);
  if (ugcBrief.isEmpty(creatorBriefModel(job))) throw new InputError('There is nothing in this brief to send yet. Add some hooks (or tick a section with text), then save.', 409);
  await db.query('UPDATE ugc_briefs SET brief_sent_at = now(), brief_sent_by_user_id = $2, updated_at = now() WHERE id = $1', [id, userId || null]);
  await logEvent(db, { briefId: id, creatorId: job.creator_id, kind: 'brief_sent', message: 'Brief marked as sent to the creator.', userId });
  await advanceStatus(db, id, 'briefed', userId);
  return getBrief(db, id);
}

// "Mark as chased": someone chased the creator (by message, outside the app). Copying the message alone never records this.
const CHASE_ABOUT = { content: 'missing content', changes: 'the changes asked for', parcel: 'the parcel' };
async function recordChase(db, id, { about, note } = {}, userId) {
  const what = CHASE_ABOUT[about];
  if (!what) throw new InputError('Say what the chase was about.');
  const r = await db.query('UPDATE ugc_briefs SET last_chased_at = now(), last_chased_by_user_id = $2, updated_at = now() WHERE id = $1 RETURNING creator_id', [id, userId || null]);
  if (!r.rowCount) throw new InputError('Job not found.', 404);
  const extra = str(note, 300, 'Note');
  await logEvent(db, { briefId: id, creatorId: r.rows[0].creator_id, kind: 'chased', message: `Chased the creator about ${what}${extra ? ` (${extra})` : ''}.`, userId });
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
// One piece of content is one deliverable ('video-1' .. 'video-N', or 'raw'): a second row for the same deliverable is a new version (a revision),
// and the newest is the one that counts. A folder link that holds several videos is added once per video it holds.
function deliverableFor(job, v) {
  const t = str(v, 20, 'Deliverable');
  if (!t) return null;
  if (!jobLib.expectedDeliverables(job).some((d) => d.key === t)) throw new InputError("That isn't one of this job's deliverables.");
  return t;
}

async function addContent(db, briefId, input, userId) {
  const url = link(input && input.url, 'Link');
  if (!url) throw new InputError('Paste the link the creator sent (Dropbox, Google Drive, WeTransfer...).');
  const job = (await db.query('SELECT creator_id, videos_requested, raw_footage FROM ugc_briefs WHERE id = $1', [briefId])).rows[0];
  if (!job) throw new InputError('Job not found.', 404);
  const kind = input.kind ? oneOf(input.kind, ['video', 'image'], 'Content type') : 'video';
  const title = str(input.title, 255, 'Title');
  const deliverable = deliverableFor(job, input.deliverable);
  const earlier = deliverable ? (await db.query('SELECT COUNT(*)::int AS n FROM ugc_content WHERE brief_id = $1 AND deliverable = $2', [briefId, deliverable])).rows[0].n : 0;
  await db.query('INSERT INTO ugc_content (brief_id, title, url, kind, deliverable, created_by_user_id) VALUES ($1, $2, $3, $4, $5, $6)',
    [briefId, title, url, kind, deliverable, userId || null]);
  const what = [jobLib.deliverableLabel(deliverable), title].filter(Boolean).join(': ') || 'Content';
  await logEvent(db, { briefId, creatorId: job.creator_id, kind: 'content_added', message: `${what} received${earlier ? ` (version ${earlier + 1})` : ''}.`, userId });
  await advanceStatus(db, briefId, 'content_received', userId);
  return getBrief(db, briefId);
}

async function reviewContent(db, briefId, contentId, input, userId) {
  const row = (await db.query('SELECT x.*, b.creator_id, b.videos_requested, b.raw_footage FROM ugc_content x JOIN ugc_briefs b ON b.id = x.brief_id WHERE x.id = $1 AND x.brief_id = $2', [contentId, briefId])).rows[0];
  if (!row) throw new InputError('Content not found on this job.', 404);
  const status = input.status ? oneOf(input.status, CONTENT_STATUSES, 'Status') : row.status;
  const feedback = has(input, 'feedback') ? str(input.feedback, 4000, 'Feedback') : row.feedback;
  let metaAdId = row.meta_ad_id;
  if (has(input, 'meta_ad_id')) {
    metaAdId = str(input.meta_ad_id, 64, 'Meta ad ID');
    if (metaAdId && !/^\d{6,30}$/.test(metaAdId)) throw new InputError('The Meta ad ID is the long number in Ads Manager.');
  }
  if (status === 'changes_requested' && !feedback) throw new InputError('Say what needs to change, so the creator knows.');
  if (status === 'rejected' && status !== row.status && !feedback) throw new InputError('Say why it was rejected, so the history explains it.');
  // Replacing a link that doesn't open, or matching content added before v2.7.1 to a deliverable.
  const url = has(input, 'url') ? link(input.url, 'Link') : row.url;
  if (!url) throw new InputError('Paste the new link.');
  const linkProblem = has(input, 'link_problem') ? bool(input.link_problem) : url !== row.url ? false : Boolean(row.link_problem_at);
  const deliverable = has(input, 'deliverable') ? deliverableFor(row, input.deliverable) : row.deliverable;
  const reviewed = status !== row.status;
  await db.query(
    `UPDATE ugc_content SET status = $3, feedback = $4, meta_ad_id = $5, url = $8, deliverable = $9,
            link_problem_at = CASE WHEN $10 THEN COALESCE(link_problem_at, now()) ELSE NULL END,
            reviewed_by_user_id = CASE WHEN $6 THEN $7 ELSE reviewed_by_user_id END, reviewed_at = CASE WHEN $6 THEN now() ELSE reviewed_at END
      WHERE id = $1 AND brief_id = $2`, [contentId, briefId, status, feedback, metaAdId, reviewed, userId || null, url, deliverable, linkProblem]);
  const name = [jobLib.deliverableLabel(deliverable), row.title].filter(Boolean).join(': ') || 'Content';
  if (reviewed) {
    await logEvent(db, { briefId, creatorId: row.creator_id, kind: 'content_review', message: `${name}: ${label(status)}${feedback && status !== 'approved' ? ` (${feedback.slice(0, 200)})` : ''}.`, userId });
    if (status === 'approved') await advanceStatus(db, briefId, 'approved', userId);
  }
  if (url !== row.url) await logEvent(db, { briefId, creatorId: row.creator_id, kind: 'content_link', message: `${name}: link replaced.`, userId });
  else if (linkProblem && !row.link_problem_at) await logEvent(db, { briefId, creatorId: row.creator_id, kind: 'content_link', message: `${name}: the link doesn't open (needs a new link or access).`, userId });
  if (deliverable !== row.deliverable) await logEvent(db, { briefId, creatorId: row.creator_id, kind: 'content_matched', message: `${row.title || 'Content'} matched to ${jobLib.deliverableLabel(deliverable) || 'no deliverable'}.`, userId });
  if (metaAdId !== row.meta_ad_id && metaAdId) await logEvent(db, { briefId, creatorId: row.creator_id, kind: 'content_meta', message: `${name}: Meta ad ${metaAdId} recorded by hand.`, userId });
  return getBrief(db, briefId);
}

// Links an approved video to the video it was dropped into on Meta Upload, so its progress there (waiting, sending, in Meta, failed) shows on the job.
async function linkMetaUpload(db, briefId, contentId, metaUploadId, userId) {
  const row = (await db.query('SELECT x.*, b.creator_id FROM ugc_content x JOIN ugc_briefs b ON b.id = x.brief_id WHERE x.id = $1 AND x.brief_id = $2', [contentId, briefId])).rows[0];
  if (!row) throw new InputError('Content not found on this job.', 404);
  if (row.status !== 'approved') throw new InputError('Approve this content before it goes to Meta.', 409);
  const muId = int(metaUploadId, 1, 2147483647, 'Meta Upload video');
  const mu = (await db.query('SELECT id, file_name, meta_status FROM meta_uploads WHERE id = $1', [muId])).rows[0];
  if (!mu) throw new InputError("That video isn't on Meta Upload.", 404);
  const other = (await db.query('SELECT id FROM ugc_content WHERE meta_upload_id = $1 AND id <> $2', [muId, contentId])).rows[0];
  if (other) throw new InputError('That Meta Upload video already belongs to other content.', 409);
  if (row.meta_upload_id && row.meta_upload_id !== muId) {
    const cur = (await db.query('SELECT meta_status FROM meta_uploads WHERE id = $1', [row.meta_upload_id])).rows[0];
    if (cur && ['queued', 'working', 'done'].includes(cur.meta_status)) throw new InputError('This content has already gone to Meta.', 409);
  }
  await db.query('UPDATE ugc_content SET meta_upload_id = $3 WHERE id = $1 AND brief_id = $2', [contentId, briefId, muId]);
  const name = [jobLib.deliverableLabel(row.deliverable), row.title].filter(Boolean).join(': ') || 'Content';
  if (row.meta_upload_id !== muId) await logEvent(db, { briefId, creatorId: row.creator_id, kind: 'content_meta', message: `${name}: added to Meta Upload as "${mu.file_name}".`, userId });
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
  shipped_on: (v) => day(v, 'Shipped on'),
  expected_delivery_on: (v) => day(v, 'Expected arrival'),
};

async function getShipment(db, briefId, shipmentId) {
  const row = (await db.query('SELECT * FROM ugc_shipments WHERE id = $1 AND brief_id = $2', [shipmentId, briefId])).rows[0];
  if (!row) throw new InputError('Parcel not found on this job.', 404);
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
// A creator's ads are the ones Ad Matching gave their name as Creator (case and spaces ignored), plus any ad typed on their content and any ad
// their content became through Meta Upload.
async function creatorPerformance(db, creatorId, days = 90) {
  const creator = await getCreator(db, creatorId);
  const d = int(days, 7, 730, 'Days');
  const row = (await db.query(
    `WITH ads AS (
        SELECT c.meta_ad_id FROM meta_ad_classifications c
         WHERE lower(regexp_replace(btrim(c.creator_name), '\\s+', ' ', 'g')) = lower(regexp_replace(btrim($1), '\\s+', ' ', 'g'))
        UNION
        SELECT x.meta_ad_id FROM ugc_content x JOIN ugc_briefs b ON b.id = x.brief_id
         WHERE b.creator_id = $2 AND x.meta_ad_id IS NOT NULL
        UNION
        SELECT mu.meta_ad_id FROM ugc_content x JOIN ugc_briefs b ON b.id = x.brief_id JOIN meta_uploads mu ON mu.id = x.meta_upload_id
         WHERE b.creator_id = $2 AND mu.meta_ad_id IS NOT NULL)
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

// Who can own a job: the app's active users.
async function listPeople(db) {
  return (await db.query('SELECT id, name FROM users WHERE active = true ORDER BY lower(name), id')).rows;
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
  listJobs, listBriefs, getBrief, createBrief, updateBrief, saveBriefText, markBriefSent, recordChase, creatorBriefModel, advanceStatus,
  addProduct, updateProduct, removeProduct,
  addContent, reviewContent, linkMetaUpload, listPeople,
  nextCustomerPo, insertShipment, claimShipment, getShipment, updateShipment,
  logEvent, creatorEvents, creatorPerformance, summary,
};
