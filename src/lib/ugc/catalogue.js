'use strict';
// Choosing products for a brief, the way WNDRR staff order on Tuesday's Shop stock tab (wndrrtuesday src/lib/staff-shop.ts, which this follows):
// one card per colour with a button per size, found by search or by ApparelMagic's own collections, newest first. See docs/ugc-module.md.
//
// Read-only, and only from what the app already keeps from ApparelMagic (the product catalogue and the stock crawl): nothing here asks ApparelMagic for
// each product, so browsing is quick and its stock figures are "as at" the crawl. A product put on a brief is checked live (stock.js), and nothing here
// orders anything. A size with no stock is still offered: a brief can be planned before a drop lands.

const am = require('./amOrders');
const apparelmagic = require('../apparelmagic');
const sizes = require('./sizes');
const { sortSizes, normStyle } = require('./stock');

const trim = (v) => (v == null ? '' : String(v).trim());
const PAGE = 24;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// ---------- collections (pure; Tuesday's rules) ----------
const normaliseCollection = (name) => trim(name).replace(/\s+/g, ' ').toUpperCase() || null;
const newestFirst = (a, b) => ((a || '') < (b || '') ? 1 : (a || '') > (b || '') ? -1 : 0);
// "2027 AW1 - IKIZAMA" -> 20271. Within a year: AW1, AW2, then SS1, SS2, SS3 (the order WNDRR releases them). null: the name isn't a season.
function seasonRank(name) {
  const m = /^(\d{4})\s+(AW|SS)\s*(\d)\b/i.exec(trim(name));
  return m ? Number(m[1]) * 10 + (m[2].toUpperCase() === 'AW' ? 0 : 3) + Number(m[3]) : null;
}
const isArchive = (name) => /ARCHIVE/i.test(name);
const DATED_SHARE = 0.5; // a collection is dated only when at least half its products have a launch date (one late style can't date an archive)
const fmtDate = (day) => { const [y, m, d] = day.split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };

// Every collection among the products ([{ collection, launch_date: 'YYYY-MM-DD' | null }]), newest first:
//   1. those with launch dates, by their newest launch; a season with no dates yet takes its place by season order and is never shown a date
//   2. other collections without dates (core ranges, accessories), A to Z
//   3. archives last
function collections(products, today) {
  const by = new Map();
  for (const p of products) {
    const name = normaliseCollection(p.collection);
    if (!name) continue;
    const c = by.get(name) || { total: 0, dates: [] };
    c.total += 1;
    if (p.launch_date) c.dates.push(p.launch_date);
    by.set(name, c);
  }
  const all = [...by].map(([name, c]) => {
    const dates = [...new Set(c.dates)].sort(newestFirst);
    const dated = c.dates.length > 0 && c.dates.length / c.total >= DATED_SHARE;
    return { name, products: c.total, latest: dated ? dates[0] : null, first: dated ? dates[dates.length - 1] : null, rank: seasonRank(name) };
  });
  const seasons = all.filter((c) => c.rank != null && c.latest && !isArchive(c.name));
  const keyed = all.map((c) => {
    if (isArchive(c.name)) return { c, group: 2, date: '', rank: 0 };
    if (c.latest) return { c, group: 0, date: c.latest, rank: c.rank || 0 };
    if (c.rank != null) {
      const before = seasons.filter((s) => s.rank < c.rank).sort((a, b) => b.rank - a.rank)[0];
      const after = seasons.filter((s) => s.rank > c.rank).sort((a, b) => a.rank - b.rank)[0];
      const near = before || after;
      return { c, group: 0, date: before && !after ? '9999-12-31' : near ? near.latest : '0000-00-00', rank: c.rank };
    }
    return { c, group: 1, date: '', rank: 0 };
  });
  return keyed.sort((a, b) => a.group - b.group || newestFirst(a.date, b.date) || b.rank - a.rank || a.c.name.localeCompare(b.c.name)).map(({ c }) => ({
    name: c.name,
    products: c.products,
    latest_launch: c.latest,
    date_text: c.latest ? `${c.latest > today ? 'Launches' : 'Latest drop'} ${fmtDate(c.latest)}` : null,
    upcoming: Boolean(c.first && c.first > today),
  }));
}

// ---------- cards (pure) ----------
const styleKeyOf = (code) => (/^[A-Z0-9]{11}$/.test(code) ? code.slice(0, 8) : code);

// 0: exactly this style code, SKU or name (or "name colour"); 1: a code starting with it, or a name containing it; 2: the rest.
function searchRank(p, query) {
  const q = trim(query).toLowerCase().replace(/\s+/g, ' ');
  if (!q) return 2;
  const codes = [p.style_code, styleKeyOf(p.style_code), ...p.skus].map((c) => c.toLowerCase());
  const name = trim(p.product_name).toLowerCase().replace(/\s+/g, ' ');
  if (codes.includes(q) || name === q || `${name} ${trim(p.colour).toLowerCase()}` === q) return 0;
  return codes.some((c) => c.startsWith(q)) || name.includes(q) ? 1 : 2;
}
// Every word typed is in the name, a style code or SKU, the colour, the category or the collection.
function matches(p, query) {
  const want = trim(query).toLowerCase().split(/\s+/).filter(Boolean);
  if (!want.length) return true;
  const hay = [p.product_name, p.style_code, p.colour, p.category, p.collection, ...p.skus].filter(Boolean).join(' ').toLowerCase();
  return want.every((w) => hay.includes(w));
}
// Best match first, then the newest launch, then the name. A style's colours always stay together.
function sortProducts(list, query = '') {
  const styles = new Map();
  list.forEach((p, at) => {
    const key = styleKeyOf(p.style_code);
    const rank = searchRank(p, query);
    const s = styles.get(key) || { key, rank, newest: p.launch_date, name: trim(p.product_name), items: [] };
    s.rank = Math.min(s.rank, rank);
    if (newestFirst(p.launch_date, s.newest) < 0) s.newest = p.launch_date;
    s.items.push({ p, rank, at });
    styles.set(key, s);
  });
  return [...styles.values()].sort((a, b) => a.rank - b.rank || newestFirst(a.newest, b.newest) || a.name.localeCompare(b.name) || a.key.localeCompare(b.key))
    .flatMap((s) => s.items.sort((a, b) => a.rank - b.rank || a.at - b.at).map((i) => i.p));
}

// ---------- what the app holds from ApparelMagic ----------
const isoDay = (d) => (d instanceof Date && !Number.isNaN(d.getTime()) ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : null);

// One of the app's crawls if it has finished once, without waiting for a first one (they take minutes after a restart): null while it is still loading.
async function held(name, load) {
  const pending = load().catch(() => null); // starts it, or refreshes an old one behind the scenes
  const st = apparelmagic.getAmCacheStatus()[name];
  return st && st.hasData ? pending : null;
}
// wait: a search waits for the catalogue, since there is nothing to show without it. A save never does.
async function source(deps, { wait = true } = {}) {
  if (deps) return { catalogue: deps.catalogue || null, ranges: deps.ranges || null, stock: deps.stock || null };
  if (!apparelmagic.configured()) return { catalogue: null, ranges: null, stock: null };
  const [catalogue, ranges, stock] = await Promise.all([
    wait ? apparelmagic.getStyleCatalogue() : held('catalogue', apparelmagic.getStyleCatalogue),
    held('sizeRanges', apparelmagic.getSizeRanges),
    held('stock', apparelmagic.getStockByStyle),
  ]);
  return { catalogue, ranges, stock };
}

// The sizes a style really has, in order: [{ size, available }]. From its SKUs (a size range can list sizes the product was never made in), or from its size
// range while the stock crawl is still loading. available: pieces free in the gift warehouse, by the order check's own rule, or null when it isn't known.
function sizesOf(style, src) {
  const list = src.stock && src.stock.skus ? src.stock.skus.get(style) : null;
  if (list && list.length) {
    const by = new Map();
    list.forEach((s) => { if (!by.has(s.size)) by.set(s.size, s); });
    const order = by.size === 1 && by.has('') ? [''] : sortSizes([...by.keys()]);
    return order.map((size) => ({ size, available: am.availableFrom(by.get(size).rows, by.get(size).sku_id) }));
  }
  if (src.stock && src.stock.skus) return []; // the crawl knows every SKU, and this style has none
  const ranged = src.catalogue ? apparelmagic.resolveStyleSizing(src.catalogue, src.ranges, style).sizes : [];
  return (ranged.length ? sortSizes(ranged) : ['']).map((size) => ({ size, available: null }));
}

function productOf(style, src) {
  const d = src.catalogue.get(style);
  if (!d) return null;
  const list = sizesOf(style, src);
  return {
    style_code: style,
    product_name: d.productName || style,
    colour: apparelmagic.resolveColourName(src.catalogue, style) || apparelmagic.resolveColourLabel(src.catalogue, style),
    category: d.category || null,
    collection: normaliseCollection(d.collection),
    launch_date: isoDay(d.launchDate),
    image_url: d.imageUrl || null,
    sizes: list,
    skus: list.map((s) => am.skuAlt(style, s.size)),
  };
}
// Every WNDRR style with at least one SKU. Kept for as long as the catalogue and the crawl it came from are the ones in use.
let kept = null;
function allProducts(src) {
  if (!src.catalogue) return [];
  if (kept && kept.catalogue === src.catalogue && kept.stock === src.stock && kept.ranges === src.ranges) return kept.list;
  const list = [...src.catalogue.keys()].filter((s) => apparelmagic.isWndrrStyleCode(s)).map((s) => productOf(s, src)).filter((p) => p && p.sizes.length);
  kept = { catalogue: src.catalogue, stock: src.stock, ranges: src.ranges, list };
  return list;
}

// state: in_stock | none (no stock: it can still be planned, and waits for stock) | loading (the figure isn't in yet)
const withState = (s, stockReady) => ({ size: s.size, available: s.available, state: s.available > 0 ? 'in_stock' : !stockReady ? 'loading' : 'none' });
// A product as the picker draws it: one colour, every size with its stock, and which size is the creator's usual one.
function cardOf(p, creator, today, stockReady) {
  const u = sizes.usualSizeFor({ name: p.product_name, category: p.category, sizes: p.sizes.map((s) => s.size) }, creator || {});
  const { skus: _skus, sizes: list, ...rest } = p;
  return {
    ...rest,
    upcoming: Boolean(p.launch_date && p.launch_date > today),
    launch_text: p.launch_date ? fmtDate(p.launch_date) : null,
    one_size: list.length === 1 && (list[0].size === '' || sizes.systemOf(list[0].size) === 'one_size'),
    usual: u.group ? { group: u.label, saved: u.saved, size: u.size } : null,
    sizes: list.map((s) => withState(s, stockReady)),
  };
}
const meta = (src) => ({ stock_ready: Boolean(src.stock), stock_at: (src.stock && src.stock.crawledAt) || null });

async function listCollections({ today, deps } = {}) {
  const src = await source(deps);
  return { collections: collections(allProducts(src), today), connected: Boolean(src.catalogue) };
}

// Products by words, by collection, or both, a page at a time. Neither: nothing (the whole catalogue is never sent).
async function findCards({ q = '', collection = '', offset = 0, creator = null, today, deps } = {}) {
  const query = trim(q);
  const wanted = normaliseCollection(collection);
  const src = await source(deps);
  if (query.length < 2 && !wanted) return { cards: [], total: 0, offset: 0, ...meta(src), connected: Boolean(src.catalogue) };
  const found = sortProducts(allProducts(src).filter((p) => (!wanted || p.collection === wanted) && (query.length < 2 || matches(p, query))), query.length < 2 ? '' : query);
  const from = Math.max(0, Math.floor(Number(offset) || 0));
  return { cards: found.slice(from, from + PAGE).map((p) => cardOf(p, creator, today, Boolean(src.stock))), total: found.length, offset: from, ...meta(src), connected: Boolean(src.catalogue) };
}

// Cards for named styles (the products a screenshot was matched to), in that order.
async function cardsFor(styles, { creator = null, today, deps } = {}) {
  const src = await source(deps);
  const out = {};
  if (src.catalogue) {
    [...new Set((styles || []).map(normStyle))].forEach((s) => { const p = productOf(s, src); if (p && p.sizes.length) out[s] = cardOf(p, creator, today, Boolean(src.stock)); });
  }
  return { cards: out, ...meta(src) };
}

// The sizes each style on a brief can be changed to: { STYLE: [{ size, available, state }] }. A style ApparelMagic no longer lists has none. Empty while the
// catalogue is still loading after a restart: saving waits for nothing, and the save gate asks ApparelMagic about those products itself.
async function sizesFor(styles, { deps } = {}) {
  if (!(styles || []).length) return {};
  const src = await source(deps, { wait: false }).catch(() => null);
  const out = {};
  if (src && src.catalogue) [...new Set((styles || []).map(normStyle))].forEach((s) => { out[s] = sizesOf(s, src).map((x) => withState(x, Boolean(src.stock))); });
  return out;
}

module.exports = { PAGE, normaliseCollection, seasonRank, collections, searchRank, matches, sortProducts, sizesOf, cardOf, listCollections, findCards, cardsFor, sizesFor };
