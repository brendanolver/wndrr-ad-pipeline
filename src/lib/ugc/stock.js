'use strict';
// Stock for choosing and checking UGC gift products (docs/ugc-module.md), read the way Tuesday's Ambassador Portal reads it while an ambassador
// gift is put together (wndrrtuesday src/lib/ambassadors/quick-send/inventory/): per exact SKU (style code + size; a WNDRR style code already
// names the colour), in warehouse 1002 where gifts are picked, as AVAILABLE stock (after open orders), never the all-warehouse total.
// Read-only: every call here is a GET through amOrders' lookups.
//
// A reading is one of:
//   known      ApparelMagic gave a figure (0 = out of stock)
//   unknown    it couldn't be asked, or its answer can't be trusted (no figure in 1002, a SKU on two records): "Unable to check stock"
//   not_found  ApparelMagic has no such SKU (the product isn't made in that size)
// Unknown is never treated as stock: a gift can't be sent on it.
//
// Planning and ordering are separate (v3.3.5). Any size ApparelMagic has can go on a brief, in stock or not, so a brief can be written before a drop
// lands: a line without enough stock is "awaiting stock" (awaiting: true). The gift check and the send still need every line in stock, read fresh.

const am = require('./amOrders');
const sizes = require('./sizes');

const trim = (v) => (v == null ? '' : String(v).trim());
const DISPLAY_TTL_MS = 60 * 1000; // a reading is reused for a minute unless a fresh one is asked for
const LOW_STOCK = 3;
const cache = new Map(); // sku_alt -> { at, reading }

function stockLabel(r) {
  if (!r) return 'Unable to check stock';
  if (r.state === 'not_found') return 'Not made in this size';
  if (r.state !== 'known') return 'Unable to check stock';
  if (r.available <= 0) return 'Out of stock';
  if (r.available <= LOW_STOCK) return `Only ${r.available} left`;
  return `${r.available} in stock`;
}

// One SKU: its ApparelMagic record, then its available stock in 1002.
async function readSku(alt, { get, fresh = false, now = Date.now() } = {}) {
  const key = trim(alt).toUpperCase();
  const hit = cache.get(key);
  if (!fresh && hit && now - hit.at < DISPLAY_TTL_MS) return hit.reading;
  const opts = get ? { get } : {};
  const found = await am.lookupSku(key, opts);
  let reading;
  if (!found.ok) {
    const notMade = /isn't in ApparelMagic/.test(found.problem || '');
    reading = { sku_alt: key, sku_id: null, state: notMade ? 'not_found' : 'unknown', available: null, reason: notMade ? 'ApparelMagic has no such SKU.' : found.problem };
  } else {
    const read = await am.readAvailable(found.sku_id, opts);
    if (!read.ok) reading = { sku_alt: key, sku_id: found.sku_id, state: 'unknown', available: null, reason: "ApparelMagic couldn't be asked for stock just now." };
    // no_record: ApparelMagic answered, and holds no figure for the SKU there (it has never been in that warehouse). Never stock; for a brief, not in yet.
    else if (read.available === null) reading = { sku_alt: key, sku_id: found.sku_id, state: 'unknown', no_record: true, available: null, reason: `ApparelMagic has no stock figure for it in warehouse ${am.WAREHOUSE_ID}.` };
    else reading = { sku_alt: key, sku_id: found.sku_id, state: 'known', available: read.available, reason: null };
    reading.price = found.price;
    reading.grams = found.grams;
  }
  reading.label = stockLabel(reading);
  reading.checked_at = new Date(now).toISOString();
  // Only a definite answer is kept: an unreachable ApparelMagic is asked again next time.
  if (reading.state !== 'unknown') cache.set(key, { at: now, reading });
  else cache.delete(key);
  return reading;
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  const worker = async () => { while (i < items.length) { const n = i++; out[n] = await fn(items[n], n); } };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

const SIZE_ORDER = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL', '4XL', '5XL'];
function sortSizes(list) {
  const rank = (s) => {
    const c = sizes.canonicalSize(s);
    if (/^\d+$/.test(c)) return 100 + Number(c);
    const i = SIZE_ORDER.indexOf(c);
    return i >= 0 ? i : 500;
  };
  return [...new Set(list.map(trim).filter(Boolean))].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

// The brief's products against stock, fresh. lines: [{ id, style_code, size, quantity, product_name }]. Lines for the same SKU count together,
// so two lines of the same tee in M can't each claim the last one. Returns { ok, lines: [{ id, sku_alt, state, available, wanted, status, message }] }
//   status: 'ok' | 'insufficient' | 'out_of_stock' | 'unknown' | 'not_found'. awaiting: ApparelMagic has the SKU but not enough of it (or none in 1002 yet).
async function checkLines(lines, { get, fresh = true, canRead = am.settings().canRead } = {}) {
  const alts = [...new Set(lines.map((l) => am.skuAlt(l.style_code, l.size)))];
  const readings = new Map();
  if (canRead) (await mapLimit(alts, 4, (alt) => readSku(alt, { get, fresh }))).forEach((r, i) => readings.set(alts[i], r));
  const wanted = new Map();
  lines.forEach((l) => { const alt = am.skuAlt(l.style_code, l.size); wanted.set(alt, (wanted.get(alt) || 0) + (Number(l.quantity) || 0)); });
  const out = lines.map((l) => {
    const alt = am.skuAlt(l.style_code, l.size);
    const r = readings.get(alt) || { state: 'unknown', available: null, reason: "ApparelMagic isn't connected here." };
    const need = wanted.get(alt);
    const name = `${trim(l.product_name) || trim(l.style_code)}${trim(l.size) ? ` (${trim(l.size)})` : ''}`;
    let status;
    let message;
    if (r.state === 'not_found') { status = 'not_found'; message = `${name} isn't made in this size: choose another size or product.`; }
    else if (r.state !== 'known') { status = 'unknown'; message = `Unable to check stock for ${name}. ${r.reason || ''}`.trim(); }
    else if (r.available <= 0) { status = 'out_of_stock'; message = `${name} is out of stock.`; }
    else if (r.available < need) { status = 'insufficient'; message = `${name}: only ${r.available} available, and the gift has ${need}.`; }
    else { status = 'ok'; message = null; }
    const awaiting = status === 'out_of_stock' || status === 'insufficient' || Boolean(r.no_record);
    return { id: l.id == null ? null : l.id, sku_alt: alt, state: r.state, available: r.available, wanted: need, status, awaiting, label: stockLabel(r), message };
  });
  return { ok: out.every((l) => l.status === 'ok'), lines: out, checked_at: new Date().toISOString(), can_check: canRead };
}

// Products about to be saved on a brief. Only a size ApparelMagic doesn't have at all is refused (nothing is saved then): a size with no stock, or one that
// can't be checked right now, is saved and waits for its stock. This never says a gift can be sent: gifting.js checks every line again, fresh.
// wanted / have: [{ id, style_code, size, product_name }] (have: what the brief holds now). known: SKUs already seen in ApparelMagic's stock list, which
// need no asking. Returns why it can't be saved, or null.
const normStyle = (v) => trim(v).toUpperCase().replace(/\s+/g, '');
async function gate(wanted, have = [], { known = null, get, canRead = am.settings().canRead } = {}) {
  if (!canRead || !wanted.length) return null;
  const byId = new Map(have.map((p) => [Number(p.id), p]));
  const changed = wanted.map((p) => ({ ...p, style_code: normStyle(p.style_code), size: trim(p.size) })).filter((p) => {
    const cur = p.id != null && p.id !== '' ? byId.get(Number(p.id)) : null;
    return (!cur || trim(cur.size) !== p.size || normStyle(cur.style_code) !== p.style_code) && !(known && known.has(am.skuAlt(p.style_code, p.size)));
  });
  if (!changed.length) return null;
  const r = await checkLines(changed, { get, fresh: false, canRead });
  const bad = r.lines.filter((l) => l.status === 'not_found');
  return bad.length ? `Not saved: ${[...new Set(bad.map((l) => l.message))].join(' ')}` : null;
}

const clearCache = () => cache.clear();

module.exports = { readSku, checkLines, gate, normStyle, stockLabel, sortSizes, clearCache };
