'use strict';
// UGC creators from a spreadsheet (docs/ugc-module.md › Importing creators): a Google Sheets link (read by sheetLink.js), a tab downloaded
// as CSV, or cells pasted from Google Sheets or Excel (tab-separated). preview() only reads. importCreators() adds the new rows in one transaction.
// A row whose email, Instagram or TikTok matches a creator already here (or an earlier row of the same sheet) is skipped, never overwritten.
// Nothing here logs a row or sends it anywhere: rows hold home addresses and phone numbers.

const { parseCsv } = require('../csvParse');
const { AU_STATES, auStateCode, auDeliveryProblems } = require('./address');
const store = require('./store');
const { splitSheetTags } = require('./creatorTags');

const MAX_ROWS = 500;
const MAX_TEXT = 1500000;

// Headings are compared lowercased with everything but letters and digits removed ("Rate / video" → "ratevideo").
const HEADINGS = {
  name: ['name', 'fullname', 'creator', 'creatorname'],
  instagram_handle: ['handle', 'instagram', 'instagramhandle', 'ig', 'ighandle', 'insta', 'instahandle'],
  tiktok_handle: ['tiktok', 'tiktokhandle', 'tt'],
  email: ['email', 'emailaddress'],
  phone: ['mobile', 'phone', 'phonenumber', 'mobilenumber', 'mob', 'contactnumber'],
  address: ['address', 'fulladdress', 'postaladdress', 'shippingaddress', 'deliveryaddress'],
  address_line1: ['addressline1', 'address1', 'street', 'streetaddress'],
  address_line2: ['addressline2', 'address2'],
  suburb: ['suburb', 'city', 'town', 'suburbcity'],
  state: ['state'],
  postcode: ['postcode', 'postalcode', 'zip', 'zipcode'],
  country: ['country'],
  top_size: ['topsize', 'top', 'tops', 'shirtsize', 'teesize'],
  bottom_size: ['bottomsize', 'bottom', 'bottoms', 'pantsize', 'pantssize'],
  bottom_waist_size: ['waist', 'waistsize'],
  rate_per_video: ['rate', 'rates', 'ratepervideo', 'ratevideo', 'fee', 'ugcrate', 'ugcvideorate', 'videorate', 'ugcfee'],
  reel_rate: ['reelrate', 'reelrates', 'postrate', 'rateperreel', 'rateperpost', 'reelfee', 'instagramrate', 'igrate'],
  rate_notes: ['ratenotes', 'ratesnotes', 'ratenote', 'rateinfo', 'usage', 'usagerights'],
  status: ['status'],
  notes: ['notes', 'note'],
  genres: ['genre', 'genres', 'niche'],
  avatars: ['avatar', 'avatars'],
};
const FIELD_LABEL = {
  name: 'Name', instagram_handle: 'Instagram', tiktok_handle: 'TikTok', email: 'Email', phone: 'Phone',
  address: 'Address (split into street, suburb, state and postcode)', address_line1: 'Address', address_line2: 'Address line 2',
  suburb: 'Suburb', state: 'State', postcode: 'Postcode', country: 'Country', top_size: 'Top size',
  bottom_size: 'Bottom size (letters) and waist (numbers)', bottom_waist_size: 'Waist',
  rate_per_video: 'UGC video rate (a "$500/Reel" goes to the Reel rate)', reel_rate: 'Reel / post rate', rate_notes: 'Rate notes',
  status: 'Status', notes: 'Notes', genres: 'Genre ("influencer/content" is two)', avatars: 'Avatar',
};
const BY_KEY = new Map(Object.entries(HEADINGS).flatMap(([field, keys]) => keys.map((k) => [k, field])));
const keyOf = (h) => String(h || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const clean = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
const columnLetter = (i) => { let s = ''; let n = i + 1; while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; };

// ---------- reading the sheet ----------
// Tab or comma, judged on the first few lines: a pasted sheet can start with a one-cell title row.
function delimiterOf(text) {
  const lines = String(text).split(/\r?\n/).slice(0, 6);
  const tabs = lines.reduce((n, l) => n + (l.match(/\t/g) || []).length, 0);
  const commas = lines.reduce((n, l) => n + (l.match(/,/g) || []).length, 0);
  const semis = lines.reduce((n, l) => n + (l.match(/;/g) || []).length, 0);
  if (tabs && tabs >= commas / 4) return '\t';
  return semis > commas ? ';' : ',';
}

// The heading row: the first of the top five rows that names a creator column and at least one other known column.
function findHeading(rows) {
  for (let i = 0; i < Math.min(rows.length, 5); i += 1) {
    const fields = rows[i].map((h) => BY_KEY.get(keyOf(h))).filter(Boolean);
    if (fields.includes('name') && fields.length >= 2) return i;
  }
  return -1;
}

function mapColumns(heading) {
  const used = new Set();
  return heading.map((h, i) => {
    const title = clean(h);
    let field = BY_KEY.get(keyOf(title)) || null;
    if (field && used.has(field)) field = null; // a second "Notes" column goes into the notes like any other
    if (field) used.add(field);
    return { index: i, heading: title || `Column ${columnLetter(i)}`, field, label: field ? FIELD_LABEL[field] : 'Notes' };
  });
}

// ---------- cleaning one row ----------
function titleCaseIfLower(v) {
  const t = clean(v);
  return t && t === t.toLowerCase() ? t.replace(/(^|[\s'-])([a-z])/g, (m, a, b) => a + b.toUpperCase()) : t;
}

// "@name", "instagram.com/name/" and "tiktok.com/@name" all become "name".
function cleanHandle(v) {
  let t = clean(v);
  if (!t) return null;
  const url = t.match(/(?:instagram\.com|tiktok\.com)\/@?([^/?#\s]+)/i);
  if (url) t = url[1];
  return t.replace(/^@+/, '').replace(/\/+$/, '') || null;
}

// Sheets drops the leading 0 of an Australian mobile typed as a number (0412 345 678 → 412345678).
function cleanPhone(v) {
  const t = clean(v);
  if (!t) return { phone: null };
  if (/^4\d{8}$/.test(t.replace(/\s/g, ''))) return { phone: `0${t.replace(/\s/g, '')}`, note: 'Phone: added the leading 0 the spreadsheet dropped.' };
  return { phone: t };
}

const SIZE_WORDS = {
  xxsmall: 'XXS', extraextrasmall: 'XXS', xsmall: 'XS', extrasmall: 'XS', small: 'S', sm: 'S', medium: 'M', med: 'M',
  large: 'L', lg: 'L', xlarge: 'XL', extralarge: 'XL', xxlarge: 'XXL', extraextralarge: 'XXL', '2xl': 'XXL', xxxl: '3XL', '3xl': '3XL',
};
const ALPHA_SIZE = /^(XXS|XS|S|M|L|XL|XXL|3XL)$/;
function sizeWord(t) {
  const k = t.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (SIZE_WORDS[k]) return SIZE_WORDS[k];
  const up = t.toUpperCase();
  return ALPHA_SIZE.test(up) ? up : null;
}
// "small" → S, "S-M" and "M/L" stay as two sizes, anything else is kept as typed.
function cleanSize(v) {
  const t = clean(v);
  if (!t) return null;
  const parts = t.split(/\s*([-/])\s*/);
  const words = parts.filter((_, i) => i % 2 === 0).map(sizeWord);
  if (words.every(Boolean)) return parts.map((p, i) => (i % 2 ? p : words[i / 2])).join('').slice(0, 20);
  return t.slice(0, 20);
}
// Bottoms can be letters, a waist, or both ("XL, 38").
function splitBottom(v) {
  const t = clean(v);
  if (!t) return {};
  const tokens = t.split(/\s*[,;]\s*|\s+/).filter(Boolean);
  const waist = tokens.find((x) => /^\d{2}$/.test(x));
  const letters = tokens.filter((x) => !/^\d+$/.test(x) && /[a-z]/i.test(x));
  if (!waist && !letters.length) return { bottom_alpha_size: t.slice(0, 20) };
  return { bottom_alpha_size: letters.length ? cleanSize(letters.join(' ')) : null, bottom_waist_size: waist || null };
}

// "$500/Reel" or "$300 per UGC video" in a comments column.
function rateFrom(text) {
  const m = String(text || '').match(/\$\s*(\d[\d,]*(?:\.\d{1,2})?)\s*(?:\/|per|a|each)?\s*(?:ugc\s*)?(?:video|vid|reel|post|tiktok)s?\b/i);
  return m ? Number(m[1].replace(/,/g, '')) : null;
}

// Each amount in a cell and what it is for: a (UGC) video is content made for us, so the UGC video rate; a Reel, post, story or TikTok goes
// on their own account, so the Reel / post rate. "$300/UGC video, $500/Reel" gives both. The first amount of each kind wins.
const RATE_RE = /\$\s*(\d[\d,]*(?:\.\d{1,2})?)\s*(?:\/|per|a|each)?\s*(ugc\s*)?(video|vid|reel|post|story|tiktok)s?\b/gi;
// A cell that is only one such rate, with nothing else worth keeping.
const ONLY_A_RATE = /^\s*\$\s*[\d,.]+\s*(?:\/|per|a|each)?\s*(?:ugc\s*)?(?:video|vid|reel|post|story|tiktok)s?\s*$/i;
function ratesFrom(text) {
  const out = { ugc: null, reel: null };
  for (const m of String(text || '').matchAll(RATE_RE)) {
    const kind = (m[2] || /^vid/i.test(m[3])) ? 'ugc' : 'reel';
    if (out[kind] == null) out[kind] = Number(m[1].replace(/,/g, ''));
  }
  return out;
}

// ---------- addresses ----------
const STATE_PATTERN = `(${[...AU_STATES, 'New South Wales', 'Victoria', 'Queensland', 'South Australia', 'Western Australia', 'Tasmania',
  'Northern Territory', 'Australian Capital Territory'].join('|')})`;
const TAIL_STATE_POSTCODE = new RegExp(`^(.*?)[,\\s]+${STATE_PATTERN}\\.?[,\\s]+(\\d{4})$`, 'i');
const TAIL_POSTCODE_STATE = new RegExp(`^(.*?)[,\\s]+(\\d{4})\\.?[,\\s]+${STATE_PATTERN}$`, 'i');
const TAIL_STATE = new RegExp(`^(.*?)[,\\s]+${STATE_PATTERN}$`, 'i');
const STREET_TYPES = /^(street|st|road|rd|avenue|ave|av|place|pl|way|drive|dr|court|ct|crescent|cres|cr|lane|ln|parade|pde|terrace|tce|close|cl|boulevard|blvd|highway|hwy|circuit|cct|grove|gr|rise|esplanade|esp|square|sq|walk|loop|mews|row|track|trail|vista|view|link|glade|gardens|gdns|heights|hts|quay|promenade|prom)\.?$/i;

// Splits "12 Smith St Fitzroy" into street and suburb after the last street-type word.
function splitStreetSuburb(text) {
  const words = text.split(/\s+/);
  for (let i = words.length - 2; i >= 1; i -= 1) {
    if (STREET_TYPES.test(words[i])) return { street: words.slice(0, i + 1).join(' '), suburb: words.slice(i + 1).join(' ') };
  }
  return null;
}

// One address cell → street, suburb, state and postcode. Messages never repeat the address itself.
function splitAddress(raw) {
  let t = clean(raw).replace(/[.,\s]+$/, '');
  if (!t) return { fields: {}, notes: [] };
  t = t.replace(/[,\s]+(australia|aus)$/i, '');
  let head; let state; let postcode = null;
  let m = t.match(TAIL_STATE_POSTCODE);
  if (m) [, head, state, postcode] = m;
  else if ((m = t.match(TAIL_POSTCODE_STATE))) [, head, postcode, state] = m;
  else if ((m = t.match(TAIL_STATE))) [, head, state] = m;
  if (!m) {
    return {
      fields: { address_line1: t.slice(0, 255) },
      notes: ["Address: no Australian state found, so it's kept as one line. Check it (and the country) before gifting."],
    };
  }
  const notes = [];
  const parts = head.split(',').map((p) => p.trim()).filter(Boolean);
  let suburb = null;
  let street = parts;
  if (parts.length >= 2 && !/^\d/.test(parts[parts.length - 1])) {
    suburb = parts[parts.length - 1];
    street = parts.slice(0, -1);
  } else {
    const last = parts[parts.length - 1] || '';
    const split = splitStreetSuburb(last);
    if (split) { suburb = split.suburb; street = [...parts.slice(0, -1), split.street]; }
    else notes.push("Address: couldn't tell the street from the suburb. Fill in the suburb before gifting.");
  }
  const fields = {
    address_line1: street.join(', ').slice(0, 255) || null,
    suburb: suburb ? suburb.replace(/\b([a-z])/g, (c) => c.toUpperCase()).slice(0, 120) : null, // "Alexandra hills" → "Alexandra Hills"
    state: auStateCode(state),
    postcode,
  };
  if (!postcode) notes.push('Address: no postcode. Add it before gifting.');
  else {
    for (const p of auDeliveryProblems({ ...fields, country: 'Australia' })) notes.push(`Address: ${p.charAt(0).toLowerCase()}${p.slice(1)}`);
  }
  return { fields, notes };
}

// ---------- one row ----------
function rowToCreator(cells, columns, { defaultStatus }) {
  const input = {};
  const notes = [];
  const extra = [];
  const hint = { ugc: null, reel: null };
  const hintFrom = (text) => { const r = ratesFrom(text); if (hint.ugc == null) hint.ugc = r.ugc; if (hint.reel == null) hint.reel = r.reel; };
  for (const col of columns) {
    const value = clean(cells[col.index]);
    if (!value) continue;
    switch (col.field) {
      case 'name': input.name = titleCaseIfLower(value); break;
      case 'instagram_handle': case 'tiktok_handle': input[col.field] = cleanHandle(value); break;
      case 'email': input.email = value; break;
      case 'phone': { const p = cleanPhone(value); input.phone = p.phone; if (p.note) notes.push(p.note); break; }
      case 'address': { const a = splitAddress(value); Object.assign(input, a.fields); notes.push(...a.notes); break; }
      case 'state': input.state = auStateCode(value) || value; break;
      case 'top_size': input.top_size = cleanSize(value); break;
      case 'bottom_size': Object.assign(input, splitBottom(value)); break;
      case 'rate_per_video': case 'reel_rate': {
        // A rate column: "$500/Reel" goes to the Reel rate whatever the column is called; a plain amount goes to the column's own rate.
        const r = ratesFrom(value);
        if (r.ugc == null && r.reel == null) input[col.field] = value;
        else {
          if (r.ugc != null) input.rate_per_video = r.ugc;
          if (r.reel != null) input.reel_rate = r.reel;
          if (!ONLY_A_RATE.test(value)) extra.push(`${col.heading}: ${value}`);
        }
        break;
      }
      case 'rate_notes': input.rate_notes = value; break;
      case 'status': {
        const s = value.toLowerCase();
        if (store.CREATOR_STATUSES.includes(s)) input.status = s; else extra.push(`${col.heading}: ${value}`);
        break;
      }
      case 'notes': extra.unshift(value); hintFrom(value); break;
      case 'genres': case 'avatars': input[col.field] = [...(input[col.field] || []), ...splitSheetTags(value)]; break;
      case null: {
        extra.push(`${col.heading}: ${value}`);
        if (/comment|note|rate|fee/i.test(col.heading)) hintFrom(value);
        break;
      }
      default: input[col.field] = value;
    }
  }
  if (input.rate_per_video == null && hint.ugc != null) {
    input.rate_per_video = hint.ugc;
    notes.push(`UGC video rate: $${hint.ugc}, read from the notes.`);
  }
  if (input.reel_rate == null && hint.reel != null) {
    input.reel_rate = hint.reel;
    notes.push(`Reel / post rate: $${hint.reel}, read from the notes.`);
  }
  if (extra.length) input.notes = extra.join('\n').slice(0, 4000);
  if (!input.status) input.status = defaultStatus;
  return { input, notes };
}

// ---------- preview ----------
const matchKeys = (c) => [
  c.email && `email:${String(c.email).trim().toLowerCase()}`,
  c.instagram_handle && `ig:${String(c.instagram_handle).trim().toLowerCase()}`,
  c.tiktok_handle && `tt:${String(c.tiktok_handle).trim().toLowerCase()}`,
  !c.email && !c.instagram_handle && !c.tiktok_handle && c.name && `name:${String(c.name).trim().toLowerCase()}`,
].filter(Boolean);
const MATCH_REASON = { email: 'the same email', ig: 'the same Instagram', tt: 'the same TikTok', name: 'the same name' };

async function existingKeys(db) {
  const rows = (await db.query('SELECT name, email, instagram_handle, tiktok_handle FROM ugc_creators')).rows;
  const keys = new Map();
  for (const r of rows) {
    // a creator already here is matched on every key they have, so a sheet row with only a name still finds them
    for (const k of [...matchKeys(r), r.name && `name:${r.name.trim().toLowerCase()}`].filter(Boolean)) if (!keys.has(k)) keys.set(k, r.name);
  }
  return keys;
}

// CSV or pasted text, or rows already split into cells (a Google Sheet read through the Sheets API).
function readSheet(source) {
  let rows;
  if (Array.isArray(source)) {
    rows = source.map((r) => (Array.isArray(r) ? r.map((c) => (c == null ? '' : String(c))) : []));
    if (!rows.some((r) => r.some((c) => clean(c)))) throw new store.InputError('That sheet is empty.');
  } else {
    const raw = String(source || '');
    if (!raw.trim()) throw new store.InputError('Paste a Google Sheet link, choose a CSV file or paste the cells first.');
    if (raw.length > MAX_TEXT) throw new store.InputError('That sheet is too big. Import it in parts of up to 500 creators.');
    if (/^PK\u0003\u0004/.test(raw)) throw new store.InputError('That looks like an Excel file. Download the tab as CSV instead (File › Download › Comma-separated values).');
    rows = parseCsv(raw, delimiterOf(raw));
  }
  const at = findHeading(rows);
  if (at < 0) throw new store.InputError("Couldn't find the heading row. The sheet needs a Name column and at least one other column (Handle, Email, Address...).");
  const columns = mapColumns(rows[at]);
  const body = rows.slice(at + 1).map((cells, i) => ({ line: at + i + 2, cells })).filter((r) => r.cells.some((c) => clean(c)));
  if (body.length > MAX_ROWS) throw new store.InputError(`That sheet has ${body.length} creators. Import up to ${MAX_ROWS} at a time.`);
  return { columns, body, headingLine: at + 1 };
}

// What an import would do, row by row. Reads ugc_creators only.
async function preview(db, source, { defaultStatus = 'active' } = {}) {
  const status = store.CREATOR_STATUSES.includes(defaultStatus) ? defaultStatus : 'active';
  const { columns, body, headingLine } = readSheet(source);
  const known = await existingKeys(db);
  const seen = new Map();
  const rows = body.map(({ line, cells }) => {
    const { input, notes } = rowToCreator(cells, columns, { defaultStatus: status });
    let creator;
    try {
      creator = store.validateCreator(input);
    } catch (err) {
      if (!(err instanceof store.InputError)) throw err;
      return { line, action: 'error', reason: input.name ? err.message : 'No name.', creator: { ...input }, notes };
    }
    const keys = matchKeys(creator);
    const here = keys.find((k) => known.has(k));
    if (here) return { line, action: 'skip', reason: `Already here: ${known.get(here)} has ${MATCH_REASON[here.split(':')[0]]}.`, creator, notes };
    const earlier = keys.find((k) => seen.has(k));
    if (earlier) return { line, action: 'skip', reason: `Same person as row ${seen.get(earlier)} (${MATCH_REASON[earlier.split(':')[0]]}).`, creator, notes };
    keys.forEach((k) => seen.set(k, line));
    return { line, action: 'add', creator, notes };
  });
  const count = (a) => rows.filter((r) => r.action === a).length;
  return {
    heading_line: headingLine,
    columns: columns.map(({ heading, field, label }) => ({ heading, field, label })),
    rows,
    counts: { add: count('add'), skip: count('skip'), error: count('error') },
    default_status: status,
  };
}

// Adds every row the preview marks "add", in one transaction. `expectAdd` is the count the person saw: if it differs (someone added a creator
// in between), nothing is added and they preview again.
async function importCreators(pool, source, { defaultStatus, expectAdd, userId } = {}) {
  const plan = await preview(pool, source, { defaultStatus });
  if (expectAdd != null && Number(expectAdd) !== plan.counts.add) {
    throw new store.InputError('The creators changed since the preview. Preview the sheet again.', 409);
  }
  const toAdd = plan.rows.filter((r) => r.action === 'add');
  if (!toAdd.length) return { added: [], counts: plan.counts };
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const added = [];
    for (const r of toAdd) added.push((await store.createCreator(client, r.creator, userId, { via: 'imported from a spreadsheet' })).id);
    await client.query('COMMIT');
    return { added, counts: plan.counts };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  MAX_ROWS, delimiterOf, findHeading, mapColumns, splitAddress, cleanSize, splitBottom, cleanPhone, cleanHandle, rateFrom, ratesFrom,
  rowToCreator, readSheet, preview, importCreators,
};
