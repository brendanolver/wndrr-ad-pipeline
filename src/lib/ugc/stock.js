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
// Unknown is never treated as zero or as stock: it blocks the line until a retry reads a figure.
//
// The picker's readings are kept for a minute so clicking between products doesn't re-ask ApparelMagic; adding a product, the gift check and
// sending always read again (fresh).

const am = require('./amOrders');
const apparelmagic = require('../apparelmagic');
const sizes = require('./sizes');

const trim = (v) => (v == null ? '' : String(v).trim());
const DISPLAY_TTL_MS = 60 * 1000;
const LOW_STOCK = 3;
const MAX_QTY = 10; // a brief product holds 1 to 10 (ugc_brief_products.quantity)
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
    else if (read.available === null) reading = { sku_alt: key, sku_id: found.sku_id, state: 'unknown', available: null, reason: `ApparelMagic has no stock figure for it in warehouse ${am.WAREHOUSE_ID}.` };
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

// What the catalogue says about a style, and the sizes it is made in: its size range first, else the sizes its SKUs carry. [] = one size.
async function describeStyle(styleCode, deps = {}) {
  const style = trim(styleCode).toUpperCase();
  const catalogue = deps.catalogue || (apparelmagic.configured() ? await apparelmagic.getStyleCatalogue().catch(() => null) : null);
  const ranges = deps.sizeRanges !== undefined ? deps.sizeRanges : (apparelmagic.configured() ? await apparelmagic.getSizeRanges().catch(() => null) : null);
  const d = catalogue ? catalogue.get(style) : null;
  let list = catalogue ? apparelmagic.resolveStyleSizing(catalogue, ranges, style).sizes : [];
  if (!list.length) {
    const stockSizes = deps.stockSizes !== undefined ? deps.stockSizes : (apparelmagic.configured() ? await apparelmagic.getStockSizes().catch(() => null) : null);
    const bySize = stockSizes && stockSizes.sizes ? stockSizes.sizes.get(style) : null;
    if (bySize) list = [...bySize.keys()];
  }
  return {
    style_code: style,
    known: Boolean(d),
    product_name: d ? d.productName || style : null,
    colour: d ? apparelmagic.resolveColourName(catalogue, style) || apparelmagic.resolveColourLabel(catalogue, style) : null,
    image_url: d ? d.imageUrl || null : null,
    category: d ? d.category || null : null,
    sizes: sortSizes(list),
  };
}

// A product as the picker shows it: every size with its stock, the creator's usual size, and which size to start on.
//   usual.state: 'ok' (preselected) | 'out_of_stock' | 'unknown' (couldn't check) | 'not_made' (the product isn't made in it)
//                | 'none_saved' (no size saved for this kind of product) | 'na' (one size, or nothing to go on)
// Nothing is ever substituted: when the saved size can't be used, no size is preselected and the page says why.
async function productOptions(styleCode, { creator = null, get, fresh = false, deps = {}, canRead = am.settings().canRead } = {}) {
  const info = await describeStyle(styleCode, deps);
  // One size: no size range at all (the SKU is the style code alone), or a range of just "OS" / "One size" (the SKU carries it).
  const oneSize = info.sizes.length === 0 || (info.sizes.length === 1 && sizes.systemOf(info.sizes[0]) === 'one_size');
  const list = info.sizes.length ? info.sizes : [''];
  const readings = canRead
    ? await mapLimit(list, 4, (size) => readSku(am.skuAlt(info.style_code, size), { get, fresh }))
    : list.map((size) => ({ sku_alt: am.skuAlt(info.style_code, size), state: 'unknown', available: null, reason: "ApparelMagic isn't connected here." }));
  const sizeRows = list.map((size, i) => {
    const r = readings[i];
    return { size, sku_alt: r.sku_alt, state: r.state, available: r.available, label: stockLabel(r), reason: r.reason || null, can_add: r.state === 'known' && r.available > 0 };
  });
  const u = sizes.usualSizeFor({ name: info.product_name, category: info.category, sizes: info.sizes }, creator || {});
  let usual;
  if (oneSize || !u.group) usual = { state: 'na', group: null, saved: '', size: null };
  else if (!u.saved) usual = { state: 'none_saved', group: u.label, saved: '', size: null };
  else if (!u.size) usual = { state: 'not_made', group: u.label, saved: u.saved, size: null };
  else {
    const row = sizeRows.find((r) => r.size === u.size);
    usual = { state: row.can_add ? 'ok' : row.state === 'known' ? 'out_of_stock' : 'unknown', group: u.label, saved: u.saved, size: u.size };
  }
  const preselect = oneSize ? (sizeRows[0].can_add ? sizeRows[0].size : null) : usual.state === 'ok' ? usual.size : null;
  return { ...info, one_size: oneSize, sizes: sizeRows, usual, preselect, can_check: canRead, checked_at: new Date().toISOString() };
}

// The brief's products against stock, fresh. lines: [{ id, style_code, size, quantity, product_name }]. Lines for the same SKU count together,
// so two lines of the same tee in M can't each claim the last one. Returns { ok, lines: [{ id, sku_alt, state, available, wanted, status, message }] }
//   status: 'ok' | 'insufficient' | 'out_of_stock' | 'unknown' | 'not_found'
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
    return { id: l.id == null ? null : l.id, sku_alt: alt, state: r.state, available: r.available, wanted: need, status, label: stockLabel(r), message };
  });
  return { ok: out.every((l) => l.status === 'ok'), lines: out, checked_at: new Date().toISOString(), can_check: canRead };
}

// Products about to be saved on a brief, against fresh stock in warehouse 1002. A new line, a new size or a bigger quantity is refused when
// ApparelMagic says there isn't enough (lines of the same SKU count together) or the product isn't made in that size, and nothing is saved.
// strict (adding one product from the picker): stock that can't be checked right now refuses it too. Otherwise (saving the builder) that line is
// saved, a draft can always be saved, and it shows "Unable to check stock" until it can be: the gift check never sends it unchecked.
// wanted / have: [{ id, style_code, size, quantity, product_name }] (have: what the brief holds now). Returns why it can't be saved, or null.
const normStyle = (v) => trim(v).toUpperCase().replace(/\s+/g, '');
async function gate(wanted, have = [], { strict = false, get, canRead = am.settings().canRead } = {}) {
  if (!canRead || !wanted.length) return null;
  const lines = wanted.map((p) => ({ ...p, style_code: normStyle(p.style_code), size: trim(p.size), quantity: Number(p.quantity) || 1 }));
  const byId = new Map(have.map((p) => [Number(p.id), p]));
  const changed = lines.filter((p) => {
    const cur = p.id != null && p.id !== '' ? byId.get(Number(p.id)) : null;
    return !cur || trim(cur.size) !== p.size || Number(cur.quantity) < p.quantity || normStyle(cur.style_code) !== p.style_code;
  });
  if (!changed.length) return null;
  const alts = new Set(changed.map((p) => am.skuAlt(p.style_code, p.size)));
  const r = await checkLines(lines.filter((p) => alts.has(am.skuAlt(p.style_code, p.size))), { get, fresh: true, canRead });
  const bad = r.lines.filter((l) => l.status !== 'ok' && (strict || l.status !== 'unknown'));
  return bad.length ? `Not saved: ${[...new Set(bad.map((l) => l.message))].join(' ')}` : null;
}

const clearCache = () => cache.clear();

module.exports = { readSku, productOptions, describeStyle, checkLines, gate, normStyle, stockLabel, sortSizes, clearCache, MAX_QTY, LOW_STOCK };
