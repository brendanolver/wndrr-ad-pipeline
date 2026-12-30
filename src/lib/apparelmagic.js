// ApparelMagic API client.
//
// Reuses the integration pattern already proven in aminventory/server.js and
// adcreationworkflow/src/apparelmagic.js: signed GET requests to
// https://{subdomain}.app.apparelmagic.com/api/json/{endpoint} with a `time`
// (unix seconds) + `token` query param. Same cursor-based pagination
// (filtering on the last id seen, not page-number) confirmed live against
// this account in adcreationworkflow.
//
// Credentials come from AM_SUBDOMAIN / AM_TOKEN env vars, unset by default —
// configured() lets callers degrade gracefully instead of crashing when
// Planning is opened before these are set up.

const https = require('https');
const { getCached, cacheStatus } = require('./amCache');

// TTLs match the values already proven in production (demandplanning):
// stock/on-order need to be fresher, the full catalogue (launch dates, CORE
// group, images) barely changes so it can go longer between crawls.
const STOCK_TTL = 45 * 60 * 1000;
const ON_ORDER_TTL = 45 * 60 * 1000;
const CATALOGUE_TTL = 6 * 60 * 60 * 1000;
const SIZE_RANGES_TTL = 24 * 60 * 60 * 1000; // size ranges essentially never change

const AM_SUBDOMAIN = process.env.AM_SUBDOMAIN;
const AM_TOKEN = process.env.AM_TOKEN;
const WAREHOUSE_IDS = (process.env.AM_WAREHOUSE_IDS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const IDLE_MS = 2 * 60 * 1000;

function configured() {
  return Boolean(AM_SUBDOMAIN && AM_TOKEN);
}

function amRequest(method, endpoint, params = {}) {
  if (!configured()) {
    return Promise.reject(new Error('ApparelMagic is not configured (AM_SUBDOMAIN / AM_TOKEN missing)'));
  }
  const t = Math.floor(Date.now() / 1000);
  const qs = new URLSearchParams({ time: t, token: AM_TOKEN, ...params }).toString();
  const url = `https://${AM_SUBDOMAIN}.app.apparelmagic.com/api/json/${endpoint}/?${qs}`;

  return new Promise((resolve, reject) => {
    const req = https.request(url, { method, headers: { 'User-Agent': 'WNDRR-Ad-Pipeline/1.0' } }, (res) => {
      let raw = '';
      res.on('data', (chunk) => { raw += chunk; });
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, data: JSON.parse(raw) });
        } catch {
          resolve({ status: res.statusCode, data: raw });
        }
      });
    });
    req.on('error', reject);
    // Nothing at all for two minutes: give up, so whatever is waiting (a crawl, a stock check, a save) fails and can be tried again instead of hanging.
    req.setTimeout(IDLE_MS, () => req.destroy(new Error('ApparelMagic did not answer in time')));
    req.end();
  });
}

const ID_FIELD_CANDIDATES = ['product_id', 'sku_id', 'id'];

async function fetchAllPages(endpoint, params, maxPages = 500) {
  const pageSize = 200;
  const rows = [];
  let afterId = null;
  let idField = null;

  for (let i = 0; i < maxPages; i++) {
    const requestParams = { 'pagination[page_size]': pageSize, ...params };
    if (idField != null && afterId != null) {
      requestParams['parameters[0][field]'] = idField;
      requestParams['parameters[0][operator]'] = '>';
      requestParams['parameters[0][value]'] = afterId;
    }

    const result = await amRequest('GET', endpoint, requestParams);
    if (result.status !== 200) {
      throw new Error(`ApparelMagic ${endpoint} returned status ${result.status}: ${JSON.stringify(result.data)}`);
    }
    const batch = result.data?.response || [];
    rows.push(...batch);
    if (!batch.length) break;

    if (idField == null) {
      idField = ID_FIELD_CANDIDATES.find((f) => batch[0][f] !== undefined) || null;
      if (idField == null) break;
    }

    afterId = batch[batch.length - 1][idField];
    if (batch.length < pageSize) break;
  }
  return rows;
}

// Total Stock On Hand per style, summed across configured warehouses (or all
// warehouses if AM_WAREHOUSE_IDS is unset). The returned Map is style-level
// (what every existing caller reads). The SAME crawl also records stock per SIZE
// -- no extra AM requests -- on the Map's `.sizes` property (style -> Map(size ->
// qty)), used only by the Core creative plan's size-availability warning. The
// size field name on /inventory rows is read defensively (see SIZE_FIELDS) and
// reported on `.sizeField` / `.sample` so it can be verified in production
// (GET /api/debug/am/sku-sizes/:productCode) rather than assumed.
//
// Field is `qty_avail_sell` from /sku_warehouse, not `qty_inventory` --
// verified in production (demandplanning's V2 branch, AM data migration):
// AM's plain /inventory endpoint has no warehouse dimension at all (a
// company-wide blend across every warehouse), and /sku_warehouse's
// `qty_avail_sell` is the field that actually matches what AM's own UI shows
// filtered to a specific warehouse. warehouse_id 1002 is confirmed (via
// /warehouses) to be "Shopify Online Store" -- the natural default for
// AM_WAREHOUSE_IDS here, same warehouse aminventory/adcreationworkflow used.
async function getStockByStyle() {
  return getCached('stock', STOCK_TTL, fetchStockByStyleUncached);
}

// Candidate /inventory fields that may carry a SKU's size (UNVERIFIED against the live
// account: the first one present on a row wins; none present = size data unavailable).
const SIZE_FIELDS = ['size', 'size_name', 'size_label', 'sku_size', 'attr_3'];
function rowSize(row) {
  for (const f of SIZE_FIELDS) {
    const v = row[f];
    if (v !== undefined && v !== null && String(v).trim() !== '') return { size: String(v).trim().toUpperCase(), field: f };
  }
  return null;
}

// style -> Map(size -> qty) from the same cached crawl; empty when AM exposes no size field.
async function getStockSizes() {
  const stock = await getStockByStyle();
  return { sizes: stock.sizes || new Map(), sizeField: stock.sizeField || null };
}

async function fetchStockByStyleUncached() {
  const skuRows = await fetchAllPages('inventory', {});
  const styleBySku = new Map();
  const sizeBySku = new Map();
  let sizeField = null;
  for (const row of skuRows) {
    if (row.sku_id != null && row.style_number) {
      styleBySku.set(String(row.sku_id), row.style_number);
      const sz = rowSize(row);
      if (sz) { sizeBySku.set(String(row.sku_id), sz.size); if (!sizeField) sizeField = sz.field; }
    }
  }

  const whParams = WAREHOUSE_IDS.length === 1 ? { warehouse_id: WAREHOUSE_IDS[0] } : {};
  const whRows = await fetchAllPages('sku_warehouse', whParams);

  const stockByStyle = new Map();
  const sizes = new Map(); // style -> Map(size -> qty)
  const rowsBySku = new Map(); // sku_id -> its /sku_warehouse rows, for .skus below
  for (const row of whRows) {
    if (row && row.sku_id != null) {
      const skuId = String(row.sku_id);
      if (!rowsBySku.has(skuId)) rowsBySku.set(skuId, []);
      rowsBySku.get(skuId).push({ sku_id: skuId, warehouse_id: row.warehouse_id, qty_avail_sell: row.qty_avail_sell, qty_inventory: row.qty_inventory, qty_open_sales: row.qty_open_sales });
    }
    if (WAREHOUSE_IDS.length > 1 && !WAREHOUSE_IDS.includes(String(row.warehouse_id))) continue;
    const style = styleBySku.get(String(row.sku_id));
    if (!style) continue;
    const qty = parseFloat(row.qty_avail_sell) || 0;
    stockByStyle.set(style, (stockByStyle.get(style) || 0) + qty);
    const size = sizeBySku.get(String(row.sku_id));
    if (size) {
      if (!sizes.has(style)) sizes.set(style, new Map());
      sizes.get(style).set(size, (sizes.get(style).get(size) || 0) + qty);
    }
  }
  stockByStyle.sizes = sizes;
  stockByStyle.sizeField = sizeField; // null = no size field found on /inventory rows
  // v3.3.5: every SKU a style really has, with its own warehouse rows, from the same crawl (no extra requests): the UGC product picker's sizes and stock
  // (lib/ugc/catalogue.js). A one-size SKU has size ''. Nothing else reads it.
  const skus = new Map(); // STYLE -> [{ size, sku_id, rows }]
  for (const [skuId, styleNumber] of styleBySku) {
    const style = String(styleNumber).trim().toUpperCase();
    if (!skus.has(style)) skus.set(style, []);
    skus.get(style).push({ size: sizeBySku.get(skuId) || '', sku_id: skuId, rows: rowsBySku.get(skuId) || [] });
  }
  stockByStyle.skus = skus;
  stockByStyle.warehouses = whParams.warehouse_id ? [String(whParams.warehouse_id)] : null; // null = every warehouse was read
  stockByStyle.crawledAt = new Date().toISOString();
  stockByStyle.sample = { inventoryKeys: skuRows[0] ? Object.keys(skuRows[0]) : [], skuWarehouseKeys: whRows[0] ? Object.keys(whRows[0]) : [] };
  return stockByStyle; // Map<style_code, total SOH> (+ .sizes / .sizeField / .sample)
}

// Units currently on order from suppliers (open purchase orders, not yet
// received) -- account 1068 is WNDRR's purchase-order account in AM,
// confirmed in production (demandplanning's fetchAMOrdersFromAPI). With
// is_open=1, AM embeds order_items directly in each order.
async function getOnOrderByStyle() {
  return getCached('onOrder', ON_ORDER_TTL, fetchOnOrderByStyleUncached);
}

async function fetchOnOrderByStyleUncached() {
  const orders = await fetchAllPages('orders', { account_number: '1068', is_open: 1 });
  const onOrderByStyle = new Map();
  for (const order of orders) {
    for (const item of order.order_items || []) {
      const qty = parseFloat(item.qty_open || 0);
      if (qty <= 0) continue;
      const style = (item.style_number || '').trim();
      if (!style) continue;
      onOrderByStyle.set(style, (onOrderByStyle.get(style) || 0) + qty);
    }
  }
  return onOrderByStyle; // Map<style_code, qty on order>
}

// Online sales channel customer accounts in AM -- confirmed live in
// production (demandplanning V2's syncAMSales). AM's /orders endpoint has
// no date-RANGE filter, only an exact-date one, so a rolling window means
// one request per (day, customer) pair -- 365 days x 2 customers -- run
// with bounded concurrency below rather than serially.
const AM_ONLINE_CUSTOMERS = ['ONLINE SALES', 'ICONIC ONLINE SALES'];
const SALES_WINDOW_DAYS = 365;
const SALES_DAILY_DAYS = 120; // per-day units kept for the most recent days (sales since a recent launch)
const SALES_TTL = 12 * 60 * 60 * 1000; // ~730-request crawl -- twice a day, not per request
const SALES_CONCURRENCY = 10;
// Same prefix pattern confirmed live in demandplanning V2 (AM_PRODUCT_STYLE_RE)
// -- order_items[].style_number sometimes carries a trailing size/service
// suffix, so this is a prefix match, not deriveProductCode's stricter one.
const AM_STYLE_PREFIX_RE = /^[A-Z]\d{2}[A-Z]{2}\d{3}[A-Z]{3}/;

async function runWithConcurrency(items, limit, fn) {
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const item = items[i++];
      await fn(item);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

// Trailing-year rolling sales, summed straight into the three windows this
// app surfaces (7D/30D/365D) rather than kept as a per-day breakdown like
// demandplanning's salesBySkuDay -- nothing here needs a day-by-day trend.
// Style-level only (this pipeline has no per-size SKU breakdown), so unlike
// demandplanning no sku_id->SKU lookup is needed: AM's order_items already
// carry style_number directly.
async function getSalesByStyle() {
  return getCached('sales', SALES_TTL, fetchSalesByStyleUncached);
}

async function fetchSalesByStyleUncached() {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);

  const jobs = [];
  for (let daysAgo = 0; daysAgo < SALES_WINDOW_DAYS; daysAgo++) {
    const d = new Date(today);
    d.setUTCDate(d.getUTCDate() - daysAgo);
    const usDate = `${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCDate()).padStart(2, '0')}/${d.getUTCFullYear()}`;
    for (const customer of AM_ONLINE_CUSTOMERS) {
      jobs.push({ daysAgo, customer, usDate });
    }
  }

  const salesByStyle = new Map(); // style_code -> { qty7, qty14, qty30, qty365, months: { 'YYYY-MM': units }, daily: { daysAgo: units } (last SALES_DAILY_DAYS days, sparse) }
  // calendar month of each crawled day, so the SAME crawl also yields monthly units per style (Creative Planning's seasonality reads these)
  const monthOfDaysAgo = (daysAgo) => { const d = new Date(today); d.setUTCDate(d.getUTCDate() - daysAgo); return d.toISOString().slice(0, 7); };
  function addQty(style, daysAgo, qty) {
    if (qty <= 0) return;
    let entry = salesByStyle.get(style);
    if (!entry) {
      entry = { qty7: 0, qty14: 0, qty30: 0, qty365: 0, months: {}, daily: {} };
      salesByStyle.set(style, entry);
    }
    if (daysAgo < 7) entry.qty7 += qty;
    if (daysAgo < 14) entry.qty14 += qty; // Batch 27: additive (7 / 30 / 365 are unchanged)
    if (daysAgo < SALES_DAILY_DAYS) entry.daily[daysAgo] = (entry.daily[daysAgo] || 0) + qty; // Batch 27: lets recent launches be measured since their official launch date
    if (daysAgo < 30) entry.qty30 += qty;
    entry.qty365 += qty;
    const ym = monthOfDaysAgo(daysAgo);
    entry.months[ym] = (entry.months[ym] || 0) + qty;
  }

  let failedRequests = 0; // a day that could not be read is UNDER-counted: tracked and reported, never silent
  const failedDays = new Set(); // daysAgo values with at least one failed request (Batch 27: so recent windows can say they are incomplete)
  await runWithConcurrency(jobs, SALES_CONCURRENCY, async ({ daysAgo, customer, usDate }) => {
    let result;
    try {
      result = await amRequest('GET', 'orders', { customer_name: customer, date: usDate });
    } catch {
      failedRequests += 1; failedDays.add(daysAgo);
      return; // one bad day/customer combo shouldn't fail the whole crawl
    }
    if (result.status !== 200) { failedRequests += 1; failedDays.add(daysAgo); return; }
    const orders = result.data?.response || [];
    for (const order of orders) {
      if ((order.credit_status || '') !== 'Approved') continue;
      for (const item of order.order_items || []) {
        const style = (item.style_number || '').trim().toUpperCase();
        if (!AM_STYLE_PREFIX_RE.test(style)) continue;
        const qty = (parseFloat(item.qty) || 0) - (parseFloat(item.qty_cxl) || 0);
        addQty(style, daysAgo, qty);
      }
    }
  });

  // what period the numbers cover (the crawl is exactly SALES_WINDOW_DAYS back from today), so seasonality knows how much history it really has
  const from = new Date(today); from.setUTCDate(from.getUTCDate() - (SALES_WINDOW_DAYS - 1));
  salesByStyle.window = { from: from.toISOString().slice(0, 10), to: today.toISOString().slice(0, 10), days: SALES_WINDOW_DAYS, customers: AM_ONLINE_CUSTOMERS.slice(), source: 'apparelmagic', total_requests: jobs.length, failed_requests: failedRequests, failed_days: [...failedDays].sort((a, b) => a - b), fetched_at: new Date().toISOString(), today: today.toISOString().slice(0, 10) };
  return salesByStyle; // Map<style_code, { qty7, qty30, qty365, months }> + .window
}

// WNDRR's modern style codes are a fixed 11 characters: W + 2-digit year +
// 2-letter collection code + 3-digit number + 3-letter colour (e.g.
// "W26IA004NAV"), confirmed in production (demandplanning's styleFromSku
// pattern). The base product -- what coverage/creative targets should group
// by, since colourways of the same product share one creative need -- is
// the first 8 characters; the colour is the last 3. Older/non-standard
// codes that don't match fall back to being their own group of one.
const WNDRR_STYLE_CODE_RE = /^W\d{2}[A-Z]{2}\d{3}[A-Z]{3}$/;
function deriveProductCode(styleCode) {
  const code = (styleCode || '').toUpperCase().trim();
  if (WNDRR_STYLE_CODE_RE.test(code)) return code.slice(0, 8);
  return code;
}

// True only for a real WNDRR apparel style code in the fixed format above.
// AM's catalogue also contains non-apparel line items -- shipping/return
// protection add-ons and similar third-party-app SKUs -- with their own
// unrelated code formats; this excludes them structurally rather than via
// a product-name blocklist that would need maintaining as new ones appear.
function isWndrrStyleCode(styleCode) {
  return WNDRR_STYLE_CODE_RE.test((styleCode || '').toUpperCase().trim());
}

// Confirmed live (GET /api/debug/am/product/<code>): the image is NOT a flat
// field on the product record -- `images` is an array of picture objects,
// each with an `img` URL and an `is_catalog_image` flag. Prefer the one
// flagged as the catalog image; fall back to the first if none is flagged.
function extractImage(row) {
  const images = Array.isArray(row.images) ? row.images : [];
  if (!images.length) return null;
  const catalogImage = images.find((img) => img.is_catalog_image === '1' || img.is_catalog_image === 1);
  return (catalogImage || images[0]).img || null;
}

// Every picture AM holds for a style, with whatever front/back hint the record itself carries (a label-like field or the
// file name). Nothing is inferred from the product: `role` is set only when the image object says so.
const ROLE_LABEL_KEYS = ['name', 'title', 'description', 'caption', 'label', 'type', 'view', 'angle', 'position', 'alt', 'file_name', 'filename', 'tag'];
function imageRole(img) {
  const text = ROLE_LABEL_KEYS.map((k) => (typeof img[k] === 'string' ? img[k] : '')).join(' ').toLowerCase();
  const fromLabel = /\bfront\b/.test(text) ? 'front' : /\b(back|rear)\b/.test(text) ? 'back' : null;
  if (fromLabel) return { role: fromLabel, basis: 'label' };
  let name = '';
  try { name = new URL(String(img.img || '')).pathname.split('/').pop().toLowerCase(); } catch (e) { name = String(img.img || '').toLowerCase(); }
  const fromName = /(^|[^a-z])front([^a-z]|$)/.test(name) ? 'front' : /(^|[^a-z])(back|rear)([^a-z]|$)/.test(name) ? 'back' : null;
  return fromName ? { role: fromName, basis: 'filename' } : { role: null, basis: null };
}
function extractImages(row) {
  const images = Array.isArray(row.images) ? row.images : [];
  return images.filter((img) => img && typeof img.img === 'string' && img.img).map((img) => {
    const r = imageRole(img);
    return { url: img.img, catalog: img.is_catalog_image === '1' || img.is_catalog_image === 1, role: r.role, role_basis: r.basis };
  });
}
// What to show for a product. WNDRR's normal catalogue case is ONE ApparelMagic picture (the catalogue image) that already
// contains the front and back views side by side, so the default is a SINGLE image shown once: layout 'single', main = the
// catalogue image (else the first picture that is not labelled "back"). Two separate pictures are used ONLY when the records
// themselves say so -- one labelled front and a different one labelled back (label field or file name): layout 'front_back'.
// Nothing is inferred from picture order (an unlabelled second picture is never assumed to be a back view), the same
// picture is never put in two slots, and a missing back is simply not shown. `basis` says how the main picture was chosen
// ('catalog' | 'label' | 'filename' | 'position') so a surprising choice can be debugged from /api/debug/am/product/<code>.
function pickFrontBack(images) {
  const imgs = Array.isArray(images) ? images : [];
  if (!imgs.length) return { layout: 'none', main: null, front: null, back: null, count: 0 };
  const frontLabelled = imgs.find((i) => i.role === 'front');
  const backLabelled = imgs.find((i) => i.role === 'back' && i !== frontLabelled);
  if (frontLabelled && backLabelled) {
    const front = { url: frontLabelled.url, basis: frontLabelled.role_basis };
    return { layout: 'front_back', main: front, front, back: { url: backLabelled.url, basis: backLabelled.role_basis }, count: imgs.length };
  }
  const mainImg = frontLabelled || imgs.find((i) => i.catalog && i.role !== 'back') || imgs.find((i) => i.role !== 'back') || imgs[0];
  const basis = mainImg.role === 'front' ? mainImg.role_basis : mainImg.catalog ? 'catalog' : 'position';
  const main = { url: mainImg.url, basis };
  return { layout: 'single', main, front: main, back: null, count: imgs.length };
}

// mid_code is WNDRR's OFFICIAL product launch date (confirmed by WNDRR, Oct 2026), held per style (= colourway) as free text; '0' / blank means none. (Earlier code
// comments cited the Demand Planning integration for this; it is now confirmed directly.) Launch logic lives in launchStatus.js. CORE membership is the AM product
// group. '0' in mid_code means empty, not a real date.
const CORE_GROUPS = new Set(['AA CORE STYLES', 'ACCESSORIES CURRENT']);
function normGroupName(g) {
  return String(g || '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
}

// The team doesn't run ads for Accessories -- checked against AM's own
// `category` field (distinct from `group`, used for isCore/CORE_GROUPS
// above). Shared by Core Creative Testing and Upcoming/Past Drops so the
// exclusion rule lives in exactly one place.
const AD_EXCLUDED_CATEGORY = 'ACCESSORIES';
function isAdExcludedCategory(details) {
  return details?.category === AD_EXCLUDED_CATEGORY;
}

// AU day-first date parsing ("30-07-26", "30/07/2026"), also accepts ISO.
// Returns a Date or null if unparseable. A launch date drives which products are recommended, so it is read STRICTLY: only the formats above are accepted
// (an untidy value such as "1 Nov" used to fall through to Date.parse, which can invent a year such as 2001 and make a future launch look like the past),
// real calendar dates only (31/02 is rejected), and a year outside 2015-2100 is treated as unreadable. Unreadable is reported (launchDateRaw is kept), never guessed.
function parseLaunchDate(value) {
  if (!value) return null;
  const s = String(value).trim();
  let y; let mo; let d;
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/);
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
  else {
    const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    const year = (t) => (t.length === 2 ? 2000 + Number(t) : Number(t));
    const monthNo = (t) => MONTHS.indexOf(String(t).slice(0, 3).toLowerCase()) + 1;
    if ((m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/))) { d = +m[1]; mo = +m[2]; y = year(m[3]); }
    else if ((m = s.match(/^(\d{1,2})[ -]([A-Za-z]{3,9})[ ,-]+(\d{2}|\d{4})$/)) && monthNo(m[2])) { d = +m[1]; mo = monthNo(m[2]); y = year(m[3]); }
    else if ((m = s.match(/^([A-Za-z]{3,9}) (\d{1,2}),? (\d{2}|\d{4})$/)) && monthNo(m[1])) { d = +m[2]; mo = monthNo(m[1]); y = year(m[3]); }
    else return null;
  }
  if (y < 2015 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const dt = new Date(y, mo - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d ? dt : null;
}

// One catalogue crawl of /products, returning everything Planning needs per
// style: display name/image (from `description`, "PRODUCT NAME - COLOUR"),
// launch date (`mid_code`), and CORE/Proven status (`group`).
async function getStyleCatalogue() {
  return getCached('catalogue', CATALOGUE_TTL, fetchStyleCatalogueUncached);
}

async function fetchStyleCatalogueUncached() {
  const rows = await fetchAllPages('products', {});
  const map = new Map();
  for (const row of rows) {
    const style = (row.style_number || '').trim();
    if (!style) continue;
    const description = (row.description || '').trim();
    const dashIdx = description.lastIndexOf(' - ');
    const productName = (dashIdx >= 0 ? description.slice(0, dashIdx) : description).trim() || null;
    // The segment after the last " - " in description is conventionally the
    // colourway name (e.g. "Pulse Heavy Weight Tee - Faded Black") -- kept
    // separate from productName rather than re-parsed by every caller.
    const colourNameFromDescription = dashIdx >= 0 ? description.slice(dashIdx + 3).trim() || null : null;
    // The web storefront title carries the same "PRODUCT - COLOUR" split on most rows where description does not (found by Tuesday's Drops/Quick Send,
    // which read it the same way). Kept as its own field; only the Shoot Plan's Send to Warehouse list reads it (resolveColourName).
    const webTitle = (row.web_title || '').trim();
    const webDash = webTitle.lastIndexOf(' - ');
    const colourNameFromWebTitle = webDash >= 0 ? webTitle.slice(webDash + 3).trim() || null : null;
    const midCode = (row.mid_code || '').trim();
    const launchDateRaw = midCode && midCode !== '0' ? midCode : null;

    map.set(style, {
      productName,
      imageUrl: extractImage(row),
      images: extractImages(row),
      launchDateRaw,
      launchDate: parseLaunchDate(launchDateRaw),
      launchDateReadable: launchDateRaw ? parseLaunchDate(launchDateRaw) !== null : null, // null = no date recorded; false = a value is recorded but cannot be read
      isCore: CORE_GROUPS.has(normGroupName(row.group)),
      // AM's own `category` field -- confirmed live in production
      // (demandplanning's per-style AM product lookup) -- distinct from
      // `group` (used for isCore above). '' when AM has no category set.
      category: (row.category || '').trim().toUpperCase(),
      // v3.3.5: AM's own collection name ("2027 AW1 - IKIZAMA"), as it is written there; '' when it has none. Read by the UGC product picker only.
      collection: String(row.collection || row.group || '').trim(),
      // Unverified against live WNDRR AM data (see resolveColourLabel/
      // resolveStyleSizing) -- read defensively, never assumed present.
      colorCode: row.color_code != null ? String(row.color_code).trim() || null : null,
      sizeRangeId: row.size_range_id != null ? String(row.size_range_id).trim() || null : null,
      colourNameFromDescription,
      colourNameFromWebTitle,
    });
  }
  return map; // Map<style_code, { productName, imageUrl, launchDateRaw, launchDate, isCore, category, collection, colorCode, sizeRangeId, colourNameFromDescription, colourNameFromWebTitle }>
}

// Resolves a display-friendly colour name for a style, falling back to null
// (caller shows the raw style code instead) when AM has neither a
// description-derived colour segment nor a color_code. Unverified field
// names -- see the module-level caveat on fetchStyleCatalogueUncached.
function resolveColourLabel(amDetails, styleCode) {
  const details = amDetails ? amDetails.get(styleCode) : null;
  if (!details) return null;
  return details.colourNameFromDescription || details.colorCode || null;
}

// A readable colour NAME for a style (v1.9.7, Shoot Plan > Send to Warehouse only): the web title's colour, else the description's; null when neither has one
// (the caller then shows the style code). Unlike resolveColourLabel it never returns a bare colour code. Other screens keep using resolveColourLabel.
function resolveColourName(amDetails, styleCode) {
  const details = amDetails ? amDetails.get(styleCode) : null;
  if (!details) return null;
  return details.colourNameFromWebTitle || details.colourNameFromDescription || null;
}

// Resolves the sizes selectable for a style, plus whether they read as a
// waist-measurement range (every value parses as a plain integer, e.g.
// "28","30","32") or an alpha range (e.g. "S","M","L") -- computed purely
// from the observed size strings rather than a hardcoded assumption, so it
// degrades safely for any product/account where size_range_id isn't
// resolvable. Returns { sizes: [], system: null } when nothing resolves.
function resolveStyleSizing(amDetails, sizeRanges, styleCode) {
  const details = amDetails ? amDetails.get(styleCode) : null;
  const rangeId = details ? details.sizeRangeId : null;
  const range = rangeId && sizeRanges ? sizeRanges.get(rangeId) : null;
  const sizes = range ? range.sizes : [];
  if (!sizes.length) return { sizes: [], system: null };
  const system = sizes.every((s) => /^\d+$/.test(s)) ? 'waist' : 'alpha';
  return { sizes, system };
}

// Dedicated size-range entity -- not currently called anywhere else in this
// codebase. Each row is one named size range (e.g. "Mens Alpha", "Waist
// 28-40") with its ordered size slots in size_01..size_16 (unused slots are
// empty strings, filtered out here). Unverified field names -- see the
// module-level caveat on fetchStyleCatalogueUncached.
async function getSizeRanges() {
  return getCached('sizeRanges', SIZE_RANGES_TTL, fetchSizeRangesUncached);
}

async function fetchSizeRangesUncached() {
  const rows = await fetchAllPages('size_ranges', {});
  const map = new Map();
  for (const row of rows) {
    const id = row.id != null ? String(row.id).trim() : null;
    if (!id) continue;
    const sizes = [];
    for (let i = 1; i <= 16; i++) {
      const key = `size_${String(i).padStart(2, '0')}`;
      const val = (row[key] || '').trim();
      if (val) sizes.push(val);
    }
    map.set(id, { name: (row.name || '').trim() || null, sizes });
  }
  return map; // Map<size_range_id, { name, sizes: string[] }>
}

// Exposed only for the debug route -- lets us see a raw response shape
// (e.g. to find the real image field) without guessing.
async function rawRequest(endpoint, params) {
  return amRequest('GET', endpoint, params);
}

// Fire off all four crawls once at server boot (not awaited by the
// caller) so the cache is warm by the time a real request arrives, instead
// of the first Planning page load after every deploy blocking for however
// long a cold full-catalogue crawl takes. Safe no-op if AM isn't configured.
// getSalesByStyle is by far the most expensive (~730 requests) -- Core
// Creative Testing degrades gracefully (null velocity) while it's still
// warming rather than blocking on it.
function warmAmCache() {
  if (!configured()) return;
  Promise.all([getStockByStyle(), getStyleCatalogue(), getOnOrderByStyle(), getSalesByStyle(), getSizeRanges()]).catch((err) => {
    console.error('ApparelMagic cache warm-up failed (will retry on first real request):', err.message);
  });
}

function getAmCacheStatus() {
  return {
    stock: cacheStatus('stock'),
    catalogue: cacheStatus('catalogue'),
    onOrder: cacheStatus('onOrder'),
    sales: cacheStatus('sales'),
    sizeRanges: cacheStatus('sizeRanges'),
  };
}

module.exports = {
  extractImages,
  pickFrontBack,
  configured,
  getStockByStyle,
  getStockSizes,
  getStyleCatalogue,
  getOnOrderByStyle,
  getSalesByStyle,
  getSizeRanges,
  resolveColourLabel,
  resolveColourName,
  resolveStyleSizing,
  deriveProductCode,
  isWndrrStyleCode,
  parseLaunchDate,
  rawRequest,
  warmAmCache,
  getAmCacheStatus,
  AD_EXCLUDED_CATEGORY,
  isAdExcludedCategory,
};
