'use strict';
// UGC module: the database side (db/ugc.sql). Every function takes the pool (or a client) first, so tests run against a throwaway database.
// Only ugc_* tables are written. Meta results are READ from the stored Meta tables (meta_ad_classifications, meta_ad_insights_daily) and a
// content's Meta Upload row (meta_uploads): no Meta call is made here. A brief is shown as a creator "job"; lib/ugc/job.js works out its state.

const jobLib = require('./job');
const tracking = require('./tracking');
const ugcBrief = require('../../../public/ugcBrief');
const briefText = require('./brief');
const { countryName } = require('./address');
const creatorTags = require('./creatorTags');

const CREATOR_STATUSES = ['prospect', 'active', 'paused', 'archived'];
const BRIEF_STATUSES = ['draft', 'briefed', 'gifting', 'filming', 'content_received', 'approved', 'live', 'cancelled'];
const PAYMENT_STATUSES = ['unpaid', 'approved', 'paid', 'not_applicable'];
const CONTENT_STATUSES = ['received', 'approved', 'changes_requested', 'rejected', 'sent_to_meta'];
const SHIPMENT_STATUSES = ['draft', 'am_ordered', 'shippit_created', 'in_transit', 'delivered', 'needs_attention', 'cancelled'];

// field: which form field the problem is with, so the page can say so beside it.
class InputError extends Error {
  constructor(message, status = 400, field = null, index = null) { super(message); this.status = status; this.field = field; this.index = index; }
}

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// node-postgres turns a DATE into a Date at the server's local midnight, which JSON then shifts to UTC (20 Dec in Sydney becomes
// "2026-12-19T13:00Z"). The UGC dates go out as plain 'YYYY-MM-DD' instead. Done here, not with a global type parser, so no other page changes.
const DATE_COLUMNS = ['due_date', 'usage_rights_until', 'delivered_on', 'shipped_on', 'expected_delivery_on', 'am_order_date', 'next_follow_up_on', 'retained_since', 'starts_on'];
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
function link(v, label, field) {
  const t = str(v, 2000, label);
  if (!t) return null;
  let u;
  try { u = new URL(t); } catch (_) { throw new InputError(`${label} must be a web link (https://...).`, 400, field); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new InputError(`${label} must be a web link (https://...).`, 400, field);
  return u.toString();
}
// A list of short lines (Do's, Don'ts): a list, or text with one line each. Blank lines are dropped.
function lines(v, label, max = 12) {
  const arr = Array.isArray(v) ? v : v == null ? [] : String(v).split(/\r?\n/);
  const out = arr.map((x) => String(x == null ? '' : x).replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (out.length > max) throw new InputError(`${label}: ${max} lines at most.`);
  if (out.some((x) => x.length > 400)) throw new InputError(`${label}: each line is 400 characters at most.`);
  return out;
}
// Reference examples: [{ url, label }] as JSON for a JSONB column. An empty row is dropped; a label alone, or a link that isn't a complete web
// link (the same rule as the builder: ugcBrief.refProblem), is refused with the row's position (index, from 0) so the page can show it there.
function refsJson(v) {
  if (v == null || v === '') return JSON.stringify([]);
  if (!Array.isArray(v)) throw new InputError('Reference examples must be a list.', 400, 'reference_links');
  const out = [];
  v.forEach((r, i) => {
    const problem = ugcBrief.refProblem(r);
    if (problem) throw new InputError(`Reference ${i + 1}: ${problem.message}`, 400, 'reference_links', i);
    const url = link(r && r.url, `Reference ${i + 1}`, 'reference_links');
    const label = str(r && r.label, 80, `Reference ${i + 1}'s label`);
    if (!url) return;
    out.push({ url, label: label || '' });
  });
  if (out.length > 10) throw new InputError('Ten reference examples at most.', 400, 'reference_links');
  return JSON.stringify(out);
}
const ANGLE_KEYS = ugcBrief.ANGLES.map((a) => a.key);
const GUIDELINE_SOURCES = ['defaults', 'edited'];
// Runs fn in one transaction when db is the pool; a client (or anything else) runs it as it is.
async function tx(db, fn) {
  if (!db || typeof db.connect !== 'function' || typeof db.release === 'function' || !('totalCount' in db)) return fn(db);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// ---------- Creators ----------
// Genre and Avatar tags (v3.0.7): a list, or one tag per line (as the page sends them). Empty clears them.
function tagList(v, label) {
  if (v == null || v === '') return [];
  const list = Array.isArray(v) ? v : String(v).split(/\r?\n/);
  const tags = creatorTags.uniqueTags(list.map((t) => (t == null ? '' : String(t))));
  const long = tags.find((t) => t.length > creatorTags.MAX_TAG_LENGTH);
  if (long) throw new InputError(`${label}: "${long.slice(0, 24)}…" is too long (${creatorTags.MAX_TAG_LENGTH} characters at most).`);
  if (tags.length > creatorTags.MAX_TAGS) throw new InputError(`${label}: ${creatorTags.MAX_TAGS} at most.`);
  return tags;
}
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
  country: (v) => countryName(str(v, 60, 'Country')),
  rate_per_video: (v) => money(v, 'UGC video rate'),
  reel_rate: (v) => money(v, 'Reel / post rate'),
  rate_notes: (v) => str(v, 1000, 'Rate notes'),
  notes: (v) => str(v, 4000, 'Notes'),
  genres: (v) => tagList(v, 'Genre'),
  avatars: (v) => tagList(v, 'Avatar'),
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
            (SELECT COUNT(*)::int FROM ugc_briefs b WHERE b.creator_id = c.id AND b.deleted_at IS NULL) AS briefs,
            (SELECT COUNT(*)::int FROM ugc_briefs b WHERE b.creator_id = c.id AND b.deleted_at IS NULL AND b.status NOT IN ('live', 'cancelled')) AS open_briefs
       FROM ugc_creators c LEFT JOIN content_creators cc ON cc.id = c.content_creator_id
       ${where}
      ORDER BY (c.status = 'archived'), lower(c.name), c.id`, params)).rows.map(plainDates);
}

// Every Genre and Avatar already used, most used first, for the profile's suggestions.
// "UGC" and "ugc" count as one tag, shown in its most used spelling.
async function creatorTagOptions(db) {
  const rows = (await db.query(
    `SELECT 'genres' AS field, t AS tag, COUNT(*)::int AS n FROM ugc_creators, unnest(genres) AS t GROUP BY t
     UNION ALL SELECT 'avatars', t, COUNT(*)::int FROM ugc_creators, unnest(avatars) AS t GROUP BY t`)).rows;
  const out = {};
  for (const field of ['genres', 'avatars']) {
    const byKey = new Map();
    for (const r of rows.filter((x) => x.field === field)) {
      const k = r.tag.toLowerCase();
      const e = byKey.get(k) || { n: 0, best: r.tag, bestN: 0 };
      e.n += r.n;
      if (r.n > e.bestN || (r.n === e.bestN && r.tag < e.best)) { e.best = r.tag; e.bestN = r.n; }
      byKey.set(k, e);
    }
    out[field] = [...byKey.values()].sort((a, b) => b.n - a.n || a.best.localeCompare(b.best)).map((e) => e.best);
  }
  return out;
}

async function getCreator(db, id) {
  const row = (await db.query(
    'SELECT c.*, cc.name AS content_creator_name FROM ugc_creators c LEFT JOIN content_creators cc ON cc.id = c.content_creator_id WHERE c.id = $1', [id])).rows[0];
  if (!row) throw new InputError('Creator not found.', 404);
  return plainDates(row);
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
    // A new creator is Active on the Tracker unless they are added already archived (an import row can say so).
    if (data.status === 'archived') { cols.push('relationship', 'relationship_changed_at'); vals.push('archived', new Date().toISOString()); }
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
    // The Tracker's Archived classification and this status move together: archiving here archives there, and un-archiving brings them back to Active.
    if (data.status === 'archived' && before.relationship !== 'archived') {
      await db.query("UPDATE ugc_creators SET relationship = 'archived', relationship_changed_at = now(), relationship_changed_by_user_id = $2 WHERE id = $1", [id, userId || null]);
    } else if (before.status === 'archived' && data.status !== 'archived' && before.relationship === 'archived') {
      await db.query("UPDATE ugc_creators SET relationship = 'active', relationship_note = NULL, relationship_changed_at = now(), relationship_changed_by_user_id = $2 WHERE id = $1", [id, userId || null]);
    }
  }
  return getCreator(db, id);
}

// Only a creator with no briefs can be deleted (a mistake); anyone with work on record is archived instead.
async function deleteCreator(db, id) {
  const n = (await db.query('SELECT COUNT(*)::int AS n FROM ugc_briefs WHERE creator_id = $1', [id])).rows[0].n;
  if (n > 0) throw new InputError('This creator has briefs (deleted briefs count too), so they are archived instead of deleted (set their status to Archived).', 409);
  const r = await db.query('DELETE FROM ugc_creators WHERE id = $1', [id]);
  if (!r.rowCount) throw new InputError('Creator not found.', 404);
}

// ---------- Briefs ----------
const withField = (field, fn) => (v) => {
  try { return fn(v); } catch (err) { if (err instanceof InputError && !err.field) err.field = field; throw err; }
};
const BRIEF_FIELDS = {
  title: (v) => str(v, 255, 'Title'),
  concept: (v) => str(v, 255, 'Concept'),
  angle: withField('angle', (v) => (v == null || v === '' ? null : oneOf(v, ANGLE_KEYS, 'Creative angle'))),
  status: (v) => oneOf(v, BRIEF_STATUSES, 'Status'),
  due_date: withField('due_date', (v) => day(v, 'Content due')),
  videos_requested: withField('videos_requested', (v) => int(v, 1, 20, 'Edited videos')),
  fee: withField('fee', (v) => money(v, 'Agreed fee')),
  payment_status: (v) => oneOf(v, PAYMENT_STATUSES, 'Payment'),
  usage_rights: (v) => str(v, 2000, 'Usage rights'),
  usage_rights_until: (v) => day(v, 'Usage rights until'),
  direction: withField('direction', (v) => str(v, 4000, 'What we want')),
  mention_notes: withField('mention_notes', (v) => str(v, 4000, 'Things to mention')),
  avoid_notes: withField('avoid_notes', (v) => str(v, 4000, 'Things not to mention')),
  owner_user_id: (v) => userRef(v, 'Owner'),
  raw_footage: bool,
  // v3.3.1: the simplified brief (docs/ugc-module.md)
  hook_variations: withField('hook_variations', (v) => (v == null || v === '' ? 0 : int(v, 0, 20, 'Hook variations'))),
  clean_edit: bool,
  audience: withField('audience', (v) => str(v, 200, 'Who are we targeting')),
  avatar_id: withField('audience', (v) => (v == null || v === '' ? null : int(v, 1, 2147483647, 'Audience'))), // v3.3.5: the saved audience (customer_avatars)
  creative_direction: withField('creative_direction', (v) => str(v, 8000, 'Content direction')),
  extra_deliverables: withField('extra_deliverables', (v) => str(v, 2000, 'Additional deliverables')),
  brand_notes: withField('brand_notes', (v) => str(v, 4000, 'Brand notes')),
  include_brand_notes: bool,
  reference_links: refsJson,
  include_references: bool,
  guidelines_source: (v) => (v == null || v === '' ? null : oneOf(v, GUIDELINE_SOURCES, 'Guidelines')),
  content_folder_url: withField('content_folder_url', (v) => link(v, "The creator's folder link")),
};
// A saved audience deleted from the library since the page opened: the brief keeps its words and saves without the link.
async function savedAudience(db, data) {
  if (data.avatar_id && !(await db.query('SELECT 1 FROM customer_avatars WHERE id = $1', [data.avatar_id])).rows.length) data.avatar_id = null;
  return data;
}
// Styling is the existing STYLING concept; choosing it sets the concept too.
function angleConcept(data) {
  const a = has(data, 'angle') ? ugcBrief.angleOf(data.angle) : null;
  if (a && a.concept) data.concept = a.concept;
  return data;
}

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

// A delivery address: street, suburb, postcode and, in Australia, the state. Outside Australia the state (region) is optional (v3.0.7).
const ADDRESS_OK_SQL = `(NULLIF(btrim(c.address_line1), '') IS NOT NULL AND NULLIF(btrim(c.suburb), '') IS NOT NULL
  AND NULLIF(btrim(c.postcode), '') IS NOT NULL
  AND (NULLIF(btrim(c.state), '') IS NOT NULL OR lower(btrim(COALESCE(c.country, ''))) NOT IN ('', 'australia', 'au', 'aus')))`;
const CONTENT_SQL = `
  SELECT x.*, u.name AS reviewed_by_name, mu.upload_status AS mu_upload_status, mu.meta_status AS mu_meta_status, mu.meta_error AS mu_meta_error,
         mu.meta_ad_id AS mu_meta_ad_id, mu.meta_ad_name AS mu_meta_ad_name, mu.file_name AS mu_file_name, (mu.hidden_at IS NOT NULL) AS mu_hidden
    FROM ugc_content x LEFT JOIN users u ON u.id = x.reviewed_by_user_id LEFT JOIN meta_uploads mu ON mu.id = x.meta_upload_id`;

// Which brief this is for its creator that month (Melbourne), so two untitled briefs read "Dec 2026" and "Dec 2026 (2)".
const MONTH_SEQ_SQL = `(SELECT COUNT(*)::int FROM ugc_briefs b2 WHERE b2.creator_id = b.creator_id AND b2.id <= b.id
    AND to_char(b2.created_at AT TIME ZONE 'Australia/Melbourne', 'YYYY-MM') = to_char(b.created_at AT TIME ZONE 'Australia/Melbourne', 'YYYY-MM'))`;
const JOB_LIST_SQL = `
  SELECT b.id, b.creator_id, b.title, b.concept, b.angle, b.status, b.due_date, b.videos_requested, b.raw_footage, b.fee, b.payment_status,
         b.direction, b.brief, b.brief_sections, b.mention_notes, b.creative_direction, b.brief_sent_at, b.last_chased_at, b.updated_at, b.created_at, ${MONTH_SEQ_SQL} AS month_seq,
         COALESCE(b.owner_user_id, b.created_by_user_id) AS owner_id, ou.name AS owner_name, b.deleted_at, du.name AS deleted_by_name,
         c.name AS creator_name, c.instagram_handle, ${ADDRESS_OK_SQL} AS address_ok,
         (SELECT COUNT(*)::int FROM ugc_brief_products p WHERE p.brief_id = b.id) AS products,
         (SELECT COUNT(*)::int FROM ugc_brief_products p WHERE p.brief_id = b.id AND p.awaiting_since IS NOT NULL AND p.stock_ready_at IS NULL) AS products_awaiting,
         (SELECT COUNT(*)::int FROM ugc_brief_products p WHERE p.brief_id = b.id AND p.stock_ready_at IS NOT NULL) AS products_arrived
    FROM ugc_briefs b JOIN ugc_creators c ON c.id = b.creator_id LEFT JOIN users ou ON ou.id = COALESCE(b.owner_user_id, b.created_by_user_id)
    LEFT JOIN users du ON du.id = b.deleted_by_user_id`;

// What the overview list shows of a job's state (the job page gets all of it).
function listState(st) {
  const c = st.content;
  return {
    stage: st.stage, flags: st.flags, next_action: st.next_action, next_date: st.next_date, filters: st.filters, priority: st.priority,
    sort_date: st.sort_date, overdue_days: st.overdue_days, closed: st.closed, stock: st.stock,
    counts: { total: c.total, received: c.received, approved: c.approved, videos: c.videos, videos_received: c.videos_received, videos_approved: c.videos_approved, uploaded: c.uploaded, to_review: c.to_review },
  };
}

// Every brief (or every open one) with its state, worked out from its parcels and content. The overview filters and counts these on the page.
// Deleted briefs are left out, except with `deleted`, which lists only them (the "Deleted briefs" view).
async function listJobs(db, { creatorId, includeClosed = true, deleted = false, today = jobLib.melbourneToday() } = {}) {
  const where = [deleted ? 'b.deleted_at IS NOT NULL' : 'b.deleted_at IS NULL'];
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
    const { brief: _b, brief_sections: _s, direction: _d, mention_notes: _m, creative_direction: _c, ...row } = j;
    const name = jobLib.jobLabel(j);
    return { ...row, label: name.label, short_label: name.short, has_brief: st.has_brief, is_draft: st.is_draft, state: listState(st) };
  });
}

// A creator's jobs (the creator window lists them).
async function listBriefs(db, opts = {}) {
  return listJobs(db, opts);
}

async function getBrief(db, id, { today = jobLib.melbourneToday() } = {}) {
  const brief = (await db.query(
    `SELECT b.*, c.name AS creator_name, c.email AS creator_email, c.instagram_handle, ${ADDRESS_OK_SQL} AS address_ok, cr.name AS created_by_name,
            COALESCE(b.owner_user_id, b.created_by_user_id) AS owner_id, ou.name AS owner_name, su.name AS brief_sent_by_name, ch.name AS last_chased_by_name,
            ${MONTH_SEQ_SQL} AS month_seq, du.name AS deleted_by_name, fu.name AS content_folder_set_by_name
       FROM ugc_briefs b JOIN ugc_creators c ON c.id = b.creator_id LEFT JOIN users cr ON cr.id = b.created_by_user_id
       LEFT JOIN users du ON du.id = b.deleted_by_user_id LEFT JOIN users fu ON fu.id = b.content_folder_set_by_user_id
       LEFT JOIN users ou ON ou.id = COALESCE(b.owner_user_id, b.created_by_user_id) LEFT JOIN users su ON su.id = b.brief_sent_by_user_id
       LEFT JOIN users ch ON ch.id = b.last_chased_by_user_id
      WHERE b.id = $1`, [id])).rows[0];
  if (!brief) throw new InputError('Brief not found.', 404);
  const [products, shipments, content, events, emails] = await Promise.all([
    db.query('SELECT * FROM ugc_brief_products WHERE brief_id = $1 ORDER BY id', [id]),
    db.query('SELECT * FROM ugc_shipments WHERE brief_id = $1 ORDER BY created_at DESC, id DESC', [id]),
    db.query(`${CONTENT_SQL} WHERE x.brief_id = $1 ORDER BY x.created_at, x.id`, [id]),
    db.query(
      `SELECT e.id, e.kind, e.message, e.created_at, u.name AS user_name FROM ugc_events e LEFT JOIN users u ON u.id = e.user_id
        WHERE e.brief_id = $1 ORDER BY e.created_at DESC, e.id DESC LIMIT 100`, [id]),
    // Emails of this brief (Email brief), newest first: never the PDF itself, only its name, size and checksum.
    db.query(
      `SELECT e.id, e.status, e.from_email, e.to_email, e.subject, e.created_at, e.accepted_at, e.pdf_name, e.pdf_sha256, octet_length(e.pdf) AS pdf_bytes,
              e.guide_version, e.pdf_pages, e.saved_to_sent, e.error, e.resolved_at, u.name AS sent_by_name, r.name AS resolved_by_name
         FROM ugc_brief_emails e LEFT JOIN users u ON u.id = e.sent_by_user_id LEFT JOIN users r ON r.id = e.resolved_by_user_id
        WHERE e.brief_id = $1 ORDER BY e.created_at DESC, e.id DESC LIMIT 20`, [id]),
  ]);
  const job = { ...plainDates(brief), emails: emails.rows, products: products.rows, shipments: shipments.rows.map((r) => ({ ...plainDates(r), tracking_label: r.tracking_state ? tracking.labelOf(r.tracking_state) : null })), content: content.rows, events: events.rows };
  job.state = jobLib.jobState(job, { shipments: job.shipments, content: job.content, today });
  const name = jobLib.jobLabel(job);
  job.label = name.label;
  job.short_label = name.short;
  job.is_draft = job.state.is_draft;
  return job;
}

// ---------- The WNDRR defaults a new brief copies ----------
async function getDefaults(db) {
  const r = (await db.query(
    'SELECT d.*, u.name AS updated_by_name FROM ugc_brief_defaults d LEFT JOIN users u ON u.id = d.updated_by_user_id WHERE d.id = 1')).rows[0];
  if (!r) return { dos: [], donts: [], brand_notes: '', reference_links: [], updated_at: null, updated_by_name: null };
  return { dos: r.dos || [], donts: r.donts || [], brand_notes: r.brand_notes || '', reference_links: r.reference_links || [], updated_at: r.updated_at, updated_by_name: r.updated_by_name || null };
}

// Saves the defaults for FUTURE briefs. Briefs made already keep their own copy: nothing here touches ugc_briefs.
async function saveDefaults(db, input = {}, userId = null) {
  const dos = lines(input.dos, "Do's");
  const donts = lines(input.donts, "Don'ts");
  const brand = str(input.brand_notes, 4000, 'Brand notes');
  const refs = refsJson(input.reference_links);
  await db.query(
    `INSERT INTO ugc_brief_defaults (id, dos, donts, brand_notes, reference_links, updated_by_user_id, updated_at) VALUES (1, $1, $2, $3, $4, $5, now())
     ON CONFLICT (id) DO UPDATE SET dos = EXCLUDED.dos, donts = EXCLUDED.donts, brand_notes = EXCLUDED.brand_notes, reference_links = EXCLUDED.reference_links,
       updated_by_user_id = EXCLUDED.updated_by_user_id, updated_at = now()`,
    [JSON.stringify(dos), JSON.stringify(donts), brand, refs, userId || null]);
  return getDefaults(db);
}

// A new brief, from the builder's first save (or the API). No title is needed. Anything the builder sends is saved as it is: the brief text, the
// sections, the notes and the products. What it doesn't send comes from the WNDRR defaults: the Do's & don'ts (marked as filled from the defaults),
// the brand notes and the reference examples, all copied into the brief. Nothing here orders, ships or sends anything.
async function createBrief(db, input = {}, userId = null) {
  const creatorId = int(input && input.creator_id, 1, 2147483647, 'Creator');
  const creator = await getCreator(db, creatorId);
  if (creator.status === 'archived') throw new InputError('This creator is archived. Set them back to Active first.', 409);
  const data = await savedAudience(db, angleConcept(pick(input, BRIEF_FIELDS)));
  // A fee left out entirely starts from their UGC video rate × videos. One sent empty is "not agreed yet" and stays empty (never 0).
  if (!has(input, 'fee') && creator.rate_per_video != null) data.fee = Number(creator.rate_per_video) * (data.videos_requested || 1);
  // Raw footage is always asked for in a new brief.
  if (!has(data, 'raw_footage')) data.raw_footage = true;
  // A $0 brief (gift only) has no payment to track.
  if (data.fee === 0 && !has(data, 'payment_status')) data.payment_status = 'not_applicable';
  if (!has(data, 'owner_user_id') && userId) data.owner_user_id = userId;
  const shared = has(input, 'sections') ? input.sections : has(input, 'brief_sections') ? input.brief_sections : ugcBrief.DEFAULT_SECTIONS;
  data.brief_sections = JSON.stringify(sections(shared));
  const defaults = await getDefaults(db);
  let text;
  if (input.brief !== undefined && input.brief !== null) {
    text = briefText.normaliseBrief(input.brief);
    if (!text) throw new InputError("That isn't a brief.");
  } else {
    text = briefText.normaliseBrief({ dos: defaults.dos, donts: defaults.donts });
    data.guidelines_source = 'defaults';
  }
  data.brief = JSON.stringify(text);
  if (!has(input, 'brand_notes')) data.brand_notes = defaults.brand_notes || null;
  if (!has(input, 'reference_links')) data.reference_links = JSON.stringify(defaults.reference_links || []);
  const model = typeof input.model === 'string' && input.model.trim() ? input.model.trim().slice(0, 100) : null;
  if (model) { data.brief_model = model; data.brief_generated_at = new Date(); }
  if (input.brief_format === 2) data.brief_format = 2;
  const products = has(input, 'products') ? cleanProducts(input.products) : [];
  const id = await tx(db, async (c) => {
    const cols = ['creator_id', ...Object.keys(data), 'created_by_user_id'];
    const vals = [creatorId, ...Object.values(data), userId || null];
    let row;
    try {
      row = (await c.query(
        `INSERT INTO ugc_briefs (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`, vals)).rows[0];
    } catch (err) { noSuchUser(err); }
    for (const p of products) await insertProduct(c, row.id, p);
    await logEvent(c, { briefId: row.id, creatorId, kind: 'brief_created', message: `Brief${data.title ? ` "${data.title}"` : ''} for ${creator.name} created${products.length ? ` with ${products.length === 1 ? '1 product' : `${products.length} products`}` : ''}.`, userId });
    return row.id;
  });
  return getBrief(db, id);
}

// ---------- The brief builder's save ----------
// Everything on the builder in one save: the creator and assignment details, the creative angle, the brief text (every section, switched on or
// not), the notes, the Do's & don'ts, the brand notes and references, and the product list. Only the fields sent change. Products are saved as
// the list on the page (added, changed, removed); once the gift has been sent they are fixed. Nothing here orders, ships, sends or uploads.
const BUILDER_FIELDS = ['hook_variations', 'clean_edit', 'audience', 'avatar_id', 'creative_direction', 'extra_deliverables', 'angle', 'concept', 'videos_requested', 'raw_footage', 'due_date', 'fee', 'direction', 'mention_notes', 'avoid_notes',
  'brand_notes', 'include_brand_notes', 'reference_links', 'include_references', 'guidelines_source'];
async function saveBuilder(db, id, input = {}, userId = null) {
  const before = (await db.query(
    'SELECT id, creator_id, status, payment_status, brief_generated_at, products_changed_at, deleted_at FROM ugc_briefs WHERE id = $1', [id])).rows[0];
  if (!before) throw new InputError('Brief not found.', 404);
  notDeleted(before);
  const fields = Object.fromEntries(BUILDER_FIELDS.filter((k) => has(input, k)).map((k) => [k, input[k]]));
  const data = await savedAudience(db, angleConcept(pick(fields, BRIEF_FIELDS)));
  if (input.brief_format === 2) data.brief_format = 2;
  if (input.brief !== undefined) {
    const text = briefText.normaliseBrief(input.brief || {});
    if (!text) throw new InputError("That isn't a brief.");
    data.brief = JSON.stringify(text);
  }
  if (input.sections !== undefined) data.brief_sections = JSON.stringify(sections(input.sections));
  if (has(data, 'fee')) {
    if (data.fee === 0 && before.payment_status === 'unpaid') data.payment_status = 'not_applicable';
    else if (data.fee > 0 && before.payment_status === 'not_applicable') data.payment_status = 'unpaid';
  }
  const model = typeof input.model === 'string' && input.model.trim() ? input.model.trim().slice(0, 100) : null;
  const products = has(input, 'products') ? cleanProducts(input.products) : null;
  let creator = null;
  if (has(input, 'creator_id') && Number(input.creator_id) !== before.creator_id) {
    creator = await getCreator(db, int(input.creator_id, 1, 2147483647, 'Creator'));
    if (creator.status === 'archived') throw new InputError('That creator is archived. Set them back to Active first.', 409, 'creator_id');
    const used = (await db.query(
      `SELECT (SELECT COUNT(*) FROM ugc_shipments WHERE brief_id = $1 AND status <> 'cancelled')::int AS ships, (SELECT COUNT(*) FROM ugc_content WHERE brief_id = $1)::int AS content`, [id])).rows[0];
    if (used.ships || used.content) throw new InputError('This brief already has a gift or content, so its creator can\'t change. Start a new brief for them instead.', 409, 'creator_id');
    data.creator_id = creator.id;
  }
  await tx(db, async (c) => {
    const notes = products ? await syncProducts(c, id, products) : [];
    const productsChanged = notes.length > 0;
    if (model) { data.brief_model = model; data.brief_generated_at = new Date(); }
    // The products changed after Claude drafted from them: flag it, never rewrite the brief. The page says when the products are checked.
    if (input.products_changed === true || (productsChanged && !model && before.brief_generated_at)) data.products_changed_at = before.products_changed_at || new Date();
    else if (input.products_changed === false || input.products_checked === true || (model && !productsChanged)) data.products_changed_at = null;
    const keys = Object.keys(data);
    if (keys.length) {
      try {
        await c.query(`UPDATE ugc_briefs SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`, [id, ...Object.values(data)]);
      } catch (err) { noSuchUser(err); }
    }
    const creatorId = creator ? creator.id : before.creator_id;
    if (creator) await logEvent(c, { briefId: id, creatorId, kind: 'brief_creator', message: `Creator changed to ${creator.name}.`, userId });
    if (notes.length) await logEvent(c, { briefId: id, creatorId, kind: 'products', message: `${notes.join('; ')}.`, userId });
    await logEvent(c, { briefId: id, creatorId, kind: model ? 'brief_written' : 'brief_edited', message: model ? `Brief saved with Claude's draft (${model}).` : 'Brief saved.', userId });
  });
  return getBrief(db, id);
}

async function updateBrief(db, id, input, userId) {
  const before = (await db.query('SELECT id, creator_id, status, payment_status, content_folder_url, deleted_at FROM ugc_briefs WHERE id = $1', [id])).rows[0];
  if (!before) throw new InputError('Brief not found.', 404);
  notDeleted(before);
  const data = await savedAudience(db, angleConcept(pick(input, BRIEF_FIELDS)));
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
  if (has(data, 'content_folder_url') && data.content_folder_url !== before.content_folder_url) {
    await db.query('UPDATE ugc_briefs SET content_folder_set_at = CASE WHEN $2::text IS NULL THEN NULL ELSE now() END, content_folder_set_by_user_id = CASE WHEN $2::text IS NULL THEN NULL ELSE $3::int END WHERE id = $1',
      [id, data.content_folder_url || null, userId || null]);
    await logEvent(db, { briefId: id, creatorId: before.creator_id, kind: 'content_folder', message: data.content_folder_url ? "The creator's folder link saved." : "The creator's folder link removed.", userId });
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
  if (!r.rowCount) throw new InputError('Brief not found.', 404);
  await logEvent(db, {
    briefId: id, creatorId: r.rows[0].creator_id, kind: model ? 'brief_written' : 'brief_edited',
    message: model ? `Brief saved with Claude's draft (${model}).` : 'Brief saved.', userId,
  });
  return getBrief(db, id);
}

// The creator-facing brief of a stored brief, as ugcBrief builds it for the page.
function creatorBriefModel(job) {
  if (ugcBrief.isGuided(job)) return ugcBrief.jobModel(job);
  return {
    creatorName: job.creator_name, raw: Boolean(job.raw_footage), brief: job.brief || {}, sections: job.brief_sections, include: job.mention_notes, avoid: job.avoid_notes,
    brandNotes: job.include_brand_notes ? job.brand_notes : null, references: job.reference_links || null, // v3.0.1: references always shared
    products: (job.products || []).map((p) => ({ name: p.product_name || p.style_code, colour: p.colour, size: p.size, quantity: p.quantity })),
  };
}

// "Mark as sent": the team copied the brief and sent it themselves. A brief needs something written for it (hooks, a script, shots, captions, notes,
// brand notes or references) before it can be marked as sent: the standard Do's & don'ts and the products alone aren't a brief.
async function markBriefSent(db, id, userId) {
  const job = await getBrief(db, id);
  notDeleted(job);
  if (!ugcBrief.hasSpecifics(creatorBriefModel(job))) throw new InputError('There is nothing in this brief to send yet. Add the content direction, then save.', 409);
  await db.query('UPDATE ugc_briefs SET brief_sent_at = now(), brief_sent_by_user_id = $2, brief_format = CASE WHEN brief_sent_at IS NULL THEN 2 ELSE brief_format END, updated_at = now() WHERE id = $1', [id, userId || null]);
  await logEvent(db, { briefId: id, creatorId: job.creator_id, kind: 'brief_sent', message: 'Brief marked as sent to the creator.', userId });
  await advanceStatus(db, id, 'briefed', userId);
  return getBrief(db, id);
}

// ---------- Deleting a brief (recoverable) ----------
// A deleted brief leaves the lists, searches and counts, and can't be changed until it is restored. Nothing is removed: its products, gift
// orders, parcels, content, Meta upload links and history all stay, and deleting never cancels or deletes an order, a parcel or a Meta upload.
// The creator's profile is never touched.
function notDeleted(row) {
  if (row && row.deleted_at) throw new InputError('This brief is deleted. Restore it from Deleted briefs first.', 409);
}
// What a brief has outside the app: shown before deleting, so it's clear none of it is cancelled.
async function linkedRecords(db, id) {
  return (await db.query(
    `SELECT (SELECT COUNT(*) FROM ugc_shipments WHERE brief_id = $1 AND am_order_id IS NOT NULL)::int AS orders,
            (SELECT COUNT(*) FROM ugc_shipments WHERE brief_id = $1 AND status <> 'cancelled')::int AS parcels,
            (SELECT COUNT(*) FROM ugc_content WHERE brief_id = $1 AND meta_upload_id IS NOT NULL)::int AS meta_uploads`, [id])).rows[0];
}
async function deleteBrief(db, id, userId) {
  const job = await getBrief(db, id);
  if (job.deleted_at) return job;
  await db.query('UPDATE ugc_briefs SET deleted_at = now(), deleted_by_user_id = $2 WHERE id = $1 AND deleted_at IS NULL', [id, userId || null]);
  await logEvent(db, { briefId: id, creatorId: job.creator_id, kind: 'brief_deleted', message: `Brief "${job.label}" deleted. It can be restored from Deleted briefs.`, userId });
  return getBrief(db, id);
}
async function restoreBrief(db, id, userId) {
  const job = await getBrief(db, id);
  if (!job.deleted_at) return job;
  await db.query('UPDATE ugc_briefs SET deleted_at = NULL, deleted_by_user_id = NULL WHERE id = $1', [id]);
  await logEvent(db, { briefId: id, creatorId: job.creator_id, kind: 'brief_restored', message: `Brief "${job.label}" restored.`, userId });
  return getBrief(db, id);
}

// "Mark as chased": someone chased the creator (by message, outside the app). Copying the message alone never records this.
const CHASE_ABOUT = { content: 'missing content', changes: 'the changes asked for', parcel: 'the parcel' };
async function recordChase(db, id, { about, note } = {}, userId) {
  const what = CHASE_ABOUT[about];
  if (!what) throw new InputError('Say what the chase was about.');
  const r = await db.query('UPDATE ugc_briefs SET last_chased_at = now(), last_chased_by_user_id = $2, updated_at = now() WHERE id = $1 RETURNING creator_id', [id, userId || null]);
  if (!r.rowCount) throw new InputError('Brief not found.', 404);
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
  image_url: (v) => { const t = str(v, 2000, 'Image'); return t && /^https?:\/\//i.test(t) ? t : null; },
};

// The builder's product list, checked before anything is written: [{ id (when already saved), style_code, product_name, colour, size, quantity }].
function cleanProducts(listIn) {
  if (!Array.isArray(listIn)) throw new InputError('Products must be a list.', 400, 'products');
  if (listIn.length > 20) throw new InputError('Twenty products at most.', 400, 'products');
  return listIn.map((p) => {
    const data = pick(p || {}, PRODUCT_FIELDS);
    if (!data.style_code) throw new InputError('Pick each product from the catalogue (its style code).', 400, 'products');
    if (!has(data, 'quantity')) data.quantity = 1;
    const pid = p && p.id != null && p.id !== '' ? int(p.id, 1, 2147483647, 'Product') : null;
    return { id: pid, ...data };
  });
}
async function insertProduct(db, briefId, data) {
  const { id: _id, ...row } = data;
  const cols = ['brief_id', ...Object.keys(row)];
  await db.query(`INSERT INTO ugc_brief_products (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')})`, [briefId, ...Object.values(row)]);
}
const productName = (p) => `${p.product_name || p.style_code}${p.size ? `, size ${p.size}` : ''}`;
// A different size is a different SKU, and fewer pieces may no longer be short: what the last stock check said no longer applies (and it isn't stock arriving).
const NOT_CHECKED = ', awaiting_since = NULL, stock_ready_at = NULL, stock_checked_at = NULL';
// Makes the brief's products match the list. Returns what changed (for the history); nothing when it already matches. Refuses any change once a
// parcel exists (not cancelled): what was ordered is what the brief lists.
async function syncProducts(db, briefId, wanted) {
  const have = (await db.query('SELECT * FROM ugc_brief_products WHERE brief_id = $1 ORDER BY id', [briefId])).rows;
  const byId = new Map(have.map((p) => [p.id, p]));
  const plan = { add: [], change: [], remove: [] };
  const keep = new Set();
  for (const p of wanted) {
    if (p.id != null) {
      const cur = byId.get(p.id);
      if (!cur) throw new InputError('A product on this brief was changed elsewhere. Reload the brief and try again.', 409, 'products');
      keep.add(p.id);
      if ((cur.size || null) !== (p.size || null) || Number(cur.quantity) !== Number(p.quantity) || (has(p, 'colour') && (cur.colour || null) !== (p.colour || null))) plan.change.push({ cur, p });
    } else plan.add.push(p);
  }
  have.forEach((p) => { if (!keep.has(p.id)) plan.remove.push(p); });
  if (!plan.add.length && !plan.change.length && !plan.remove.length) return [];
  await productsLocked(db, briefId);
  const notes = [];
  for (const p of plan.add) { await insertProduct(db, briefId, p); notes.push(`Added ${productName(p)}`); }
  for (const { cur, p } of plan.change) {
    await db.query(`UPDATE ugc_brief_products SET size = $3, quantity = $4, colour = COALESCE($5, colour)${(cur.size || null) !== (p.size || null) || Number(p.quantity) < Number(cur.quantity) ? NOT_CHECKED : ''} WHERE id = $1 AND brief_id = $2`, [cur.id, briefId, p.size || null, p.quantity, has(p, 'colour') ? p.colour : null]);
    notes.push(`Changed ${productName({ ...cur, size: p.size })} × ${p.quantity}`);
  }
  for (const p of plan.remove) { await db.query('DELETE FROM ugc_brief_products WHERE id = $1 AND brief_id = $2', [p.id, briefId]); notes.push(`Removed ${productName(p)}`); }
  return notes;
}

// Once a parcel exists (not cancelled), what was ordered is what the brief lists: its products can't change. The reason is said only as far as it
// is true: submitted to the warehouse (a Shippit order), placed in ApparelMagic, or just recorded.
async function productsLocked(db, briefId) {
  const r = (await db.query(`SELECT COUNT(*)::int AS n,
      bool_or(tracking_number IS NOT NULL OR status IN ('shippit_created', 'in_transit', 'delivered')) AS submitted, bool_or(am_order_id IS NOT NULL) AS ordered
    FROM ugc_shipments WHERE brief_id = $1 AND status <> 'cancelled'`, [briefId])).rows[0];
  if (!r.n) return;
  const why = r.submitted ? 'This order has been submitted to the warehouse. Products can no longer be edited here.'
    : r.ordered ? 'This order has been placed in ApparelMagic. Products can no longer be edited here.'
      : 'A parcel is recorded for this brief, so its products can no longer be edited here.';
  throw new InputError(why, 409, 'products');
}

// Adds a product, or tops up the line that already has the same product and size (one line per SKU, as Tuesday keeps one).
async function addProduct(db, briefId, input, userId) {
  const data = pick(input, PRODUCT_FIELDS);
  if (!data.style_code) throw new InputError('Pick a product (its style code).');
  const brief = (await db.query('SELECT creator_id FROM ugc_briefs WHERE id = $1', [briefId])).rows[0];
  if (!brief) throw new InputError('Brief not found.', 404);
  await productsLocked(db, briefId);
  const same = (await db.query("SELECT * FROM ugc_brief_products WHERE brief_id = $1 AND style_code = $2 AND upper(coalesce(size, '')) = upper(coalesce($3, '')) ORDER BY id LIMIT 1",
    [briefId, data.style_code, data.size || null])).rows[0];
  if (same) {
    const qty = Number(same.quantity) + (has(data, 'quantity') ? data.quantity : 1);
    if (qty > 10) throw new InputError(`${data.product_name || data.style_code}${data.size ? `, size ${data.size},` : ''} is already on the brief × ${same.quantity}: ten of one product at most.`);
    await db.query('UPDATE ugc_brief_products SET quantity = $3 WHERE id = $1 AND brief_id = $2', [same.id, briefId, qty]);
    await logEvent(db, { briefId, creatorId: brief.creator_id, kind: 'product_added', message: `${data.product_name || data.style_code}${data.size ? `, size ${data.size}` : ''}: now × ${qty}.`, userId });
    return getBrief(db, briefId);
  }
  const cols = ['brief_id', ...Object.keys(data)];
  await db.query(`INSERT INTO ugc_brief_products (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')})`, [briefId, ...Object.values(data)]);
  await logEvent(db, { briefId, creatorId: brief.creator_id, kind: 'product_added', message: `Added ${data.product_name || data.style_code}${data.size ? `, size ${data.size}` : ''}.`, userId });
  return getBrief(db, briefId);
}

async function updateProduct(db, briefId, productId, input) {
  const data = pick(input, { size: PRODUCT_FIELDS.size, quantity: PRODUCT_FIELDS.quantity, colour: PRODUCT_FIELDS.colour });
  const keys = Object.keys(data);
  if (keys.length) {
    await productsLocked(db, briefId);
    const rows = (await db.query('SELECT * FROM ugc_brief_products WHERE brief_id = $1 ORDER BY id', [briefId])).rows;
    const cur = rows.find((p) => p.id === Number(productId));
    if (!cur) throw new InputError('Product not found on this brief.', 404);
    const up = (v) => String(v || '').toUpperCase();
    const resized = has(data, 'size') && up(data.size) !== up(cur.size);
    // Changed to a size the brief already has: one line per SKU, so the two become one.
    const same = resized ? rows.find((p) => p.id !== cur.id && p.style_code === cur.style_code && up(p.size) === up(data.size)) : null;
    if (same) {
      const qty = Number(same.quantity) + Number(has(data, 'quantity') ? data.quantity : cur.quantity);
      if (qty > 10) throw new InputError(`${cur.product_name || cur.style_code}${data.size ? `, size ${data.size},` : ''} is already on the brief × ${same.quantity}: ten of one product at most.`);
      await db.query('WITH gone AS (DELETE FROM ugc_brief_products WHERE id = $3 AND brief_id = $4 RETURNING id) UPDATE ugc_brief_products SET quantity = $2 WHERE id = $1 AND EXISTS (SELECT 1 FROM gone)',
        [same.id, qty, cur.id, briefId]); // one statement, so a failure can't count the pieces twice
    } else {
      await db.query(`UPDATE ugc_brief_products SET ${keys.map((k, i) => `${k} = $${i + 3}`).join(', ')}${resized || (has(data, 'quantity') && Number(data.quantity) < Number(cur.quantity)) ? NOT_CHECKED : ''} WHERE id = $1 AND brief_id = $2`, [cur.id, briefId, ...Object.values(data)]);
    }
  }
  return getBrief(db, briefId);
}

async function removeProduct(db, briefId, productId) {
  await productsLocked(db, briefId);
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
  if (!jobLib.expectedDeliverables(job).some((d) => d.key === t)) throw new InputError("That isn't one of this brief's deliverables.");
  return t;
}

// With the creator's folder saved on the job (content_folder_url), an item can be marked received from the folder without a link of its own
// (from_folder: true, url NULL). Receiving never approves anything: each item is still reviewed on its own.
async function addContent(db, briefId, input, userId) {
  const url = link(input && input.url, 'Link');
  const job = (await db.query('SELECT creator_id, videos_requested, raw_footage, content_folder_url FROM ugc_briefs WHERE id = $1', [briefId])).rows[0];
  if (!job) throw new InputError('Brief not found.', 404);
  const fromFolder = !url && bool(input && input.from_folder);
  if (!url && !(fromFolder && job.content_folder_url)) {
    throw new InputError(job.content_folder_url ? 'Mark it as received from the folder, or paste its own link.' : "Paste the creator's folder link first (or a link for this one).");
  }
  const kind = input.kind ? oneOf(input.kind, ['video', 'image'], 'Content type') : 'video';
  const title = str(input.title, 255, 'Title');
  const deliverable = deliverableFor(job, input.deliverable);
  const earlier = deliverable ? (await db.query('SELECT COUNT(*)::int AS n FROM ugc_content WHERE brief_id = $1 AND deliverable = $2', [briefId, deliverable])).rows[0].n : 0;
  await db.query('INSERT INTO ugc_content (brief_id, title, url, kind, deliverable, created_by_user_id) VALUES ($1, $2, $3, $4, $5, $6)',
    [briefId, title, url, kind, deliverable, userId || null]);
  const what = [jobLib.deliverableLabel(deliverable), title].filter(Boolean).join(': ') || 'Content';
  await logEvent(db, { briefId, creatorId: job.creator_id, kind: 'content_added', message: `${what} received${earlier ? ` (version ${earlier + 1})` : ''}${url ? '' : " (in the creator's folder)"}.`, userId });
  await advanceStatus(db, briefId, 'content_received', userId);
  return getBrief(db, briefId);
}

async function reviewContent(db, briefId, contentId, input, userId) {
  const row = (await db.query('SELECT x.*, b.creator_id, b.videos_requested, b.raw_footage FROM ugc_content x JOIN ugc_briefs b ON b.id = x.brief_id WHERE x.id = $1 AND x.brief_id = $2', [contentId, briefId])).rows[0];
  if (!row) throw new InputError('Content not found on this brief.', 404);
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
  if (has(input, 'url') && !url) throw new InputError('Paste the new link.');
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
  if (!row) throw new InputError('Content not found on this brief.', 404);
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

async function insertShipment(db, { briefId, customerPo, shipTo, lines, grams, pickPriority = null, cardMessage = null, userId, sendKey = null }) {
  return (await db.query(
    `INSERT INTO ugc_shipments (brief_id, customer_po, ship_to, lines, parcel_grams, pick_priority, card_message, created_by_user_id, send_key)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
    [briefId, customerPo, JSON.stringify(shipTo), JSON.stringify(lines), grams || null, pickPriority, cardMessage, userId || null, sendKey])).rows[0];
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
  if (!row) throw new InputError('Parcel not found on this brief.', 404);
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

// Every brief emailed to a creator, newest first, for their profile: which brief, to whom, when, by whom, and the Creator Guide version. Never the
// PDF or the message (those are opened one at a time).
async function creatorEmails(db, creatorId) {
  return (await db.query(
    `SELECT e.id, e.brief_id, e.status, e.from_email, e.to_email, e.subject, e.created_at, e.accepted_at, e.pdf_name, octet_length(e.pdf) AS pdf_bytes, e.guide_version, e.pdf_pages,
            u.name AS sent_by_name, (b.deleted_at IS NOT NULL) AS brief_deleted
       FROM ugc_brief_emails e JOIN ugc_briefs b ON b.id = e.brief_id LEFT JOIN users u ON u.id = e.sent_by_user_id
      WHERE b.creator_id = $1 AND e.status IN ('accepted', 'confirmed', 'unsure') ORDER BY e.created_at DESC, e.id DESC LIMIT 50`, [creatorId])).rows;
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
    `SELECT status, COUNT(*)::int AS n FROM ugc_briefs WHERE deleted_at IS NULL GROUP BY status`)).rows;
  const byStatus = Object.fromEntries(BRIEF_STATUSES.map((s) => [s, 0]));
  rows.forEach((r) => { byStatus[r.status] = r.n; });
  const extra = (await db.query(
    `SELECT (SELECT COUNT(*)::int FROM ugc_creators WHERE status = 'active') AS active_creators,
            (SELECT COUNT(*)::int FROM ugc_briefs WHERE deleted_at IS NULL AND payment_status = 'approved') AS awaiting_payment,
            (SELECT COALESCE(SUM(fee), 0)::float FROM ugc_briefs WHERE deleted_at IS NULL AND payment_status = 'approved') AS awaiting_payment_amount,
            (SELECT COUNT(*)::int FROM ugc_briefs WHERE deleted_at IS NULL AND due_date < CURRENT_DATE AND status NOT IN ('approved', 'live', 'cancelled')) AS overdue,
            (SELECT COUNT(*)::int FROM ugc_content x JOIN ugc_briefs b ON b.id = x.brief_id WHERE b.deleted_at IS NULL AND x.status = 'received') AS to_review,
            (SELECT COUNT(*)::int FROM ugc_shipments s JOIN ugc_briefs b ON b.id = s.brief_id WHERE b.deleted_at IS NULL AND s.status = 'needs_attention') AS parcels_need_attention,
            (SELECT COUNT(*)::int FROM ugc_briefs WHERE deleted_at IS NOT NULL) AS deleted_briefs`)).rows[0];
  return { by_status: byStatus, ...extra };
}

module.exports = {
  InputError, CREATOR_STATUSES, BRIEF_STATUSES, PAYMENT_STATUSES, CONTENT_STATUSES, SHIPMENT_STATUSES,
  listCreators, getCreator, creatorTagOptions, validateCreator, createCreator, updateCreator, deleteCreator,
  listJobs, listBriefs, getBrief, createBrief, updateBrief, saveBuilder, saveBriefText, markBriefSent, recordChase, creatorBriefModel, advanceStatus,
  deleteBrief, restoreBrief, linkedRecords,
  getDefaults, saveDefaults, refsJson,
  addProduct, updateProduct, removeProduct,
  addContent, reviewContent, linkMetaUpload, listPeople,
  nextCustomerPo, insertShipment, claimShipment, getShipment, updateShipment,
  logEvent, creatorEvents, creatorEmails, creatorPerformance, summary, plainDates,
};
