// v3.2.3 (WNDRR, 30 Dec 2026: "why arent all the products coming up?"): every WNDRR product, not only the Upcoming Drops ones, for
// Meta Upload's "What's it for?". A core or older product (REAPER CARPENTER SHORT) has no drop, so it was never on that list.
// Where they come from, in order (nothing here waits on the stock system, or writes anything):
//   1. the app's own styles
//   2. the stock system's catalogue, once the app has it in memory
//   3. the product list saved for Ad Matching (the active meta_catalogue_snapshots one), so they're all there straight after a restart
const apparelmagic = require('./apparelmagic');

// A real clothing code: letter, 2-digit year, collection, number, (an old A/B letter,) colour. The product is its first 8 characters.
// Leaves out what isn't a product (order protection, return cover).
const STYLE_RE = /^([A-Z]\d{2}[A-Z]{2}\d{3})[A-Z]?[A-Z]{3}$/;
const PRODUCT_RE = /^[A-Z]\d{2}[A-Z]{2}\d{3}$/;
const oneLine = (t) => String(t == null ? '' : t).replace(/\s+/g, ' ').trim();
const upper = (t) => oneLine(t).toUpperCase();
const codeOf = (styleCode) => (STYLE_RE.exec(upper(styleCode)) || [])[1] || null;

// pure. styles: [{ style_code, name }]; catalogue: Map(style code -> { productName }) or null; families: [{ product_code, product_name }];
// skip: the product codes already on the page's list (a drop's). One per code, newest season first.
function catalogueList({ styles = [], catalogue = null, families = [], skip = new Set() }) {
  const found = new Map();
  const add = (code, name, own) => {
    if (code && oneLine(name) && !skip.has(code) && !found.has(code)) found.set(code, { name: oneLine(name), own });
  };
  styles.forEach((s) => add(codeOf(s.style_code), s.name, true));
  if (catalogue) catalogue.forEach((d, style) => add(codeOf(style), d && d.productName, false));
  families.forEach((f) => add(PRODUCT_RE.test(upper(f.product_code)) ? upper(f.product_code) : null, f.product_name, false));
  return [...found].map(([code, f]) => ({ drop_id: null, product_code: code, name: f.name, drop: '', year: 2000 + Number(code.slice(1, 3)), own: f.own }))
    .sort((a, b) => b.year - a.year || Number(b.own) - Number(a.own) || b.product_code.localeCompare(a.product_code))
    .map(({ own, ...p }) => p);
}

const inMemory = async () => (apparelmagic.configured() && apparelmagic.getAmCacheStatus().catalogue.hasData ? apparelmagic.getStyleCatalogue() : null);
const SAVED = `SELECT f.product_code, f.product_name FROM meta_catalogue_families f JOIN meta_catalogue_snapshots s ON s.id = f.snapshot_id WHERE s.active`;

async function list(db, skip) {
  const [styles, families, catalogue] = await Promise.all([
    db.query('SELECT style_code, name FROM styles ORDER BY style_code').then((r) => r.rows),
    db.query(SAVED).then((r) => r.rows),
    inMemory().catch(() => null),
  ]);
  return catalogueList({ styles, families, catalogue, skip });
}

// One product by its code: { code, name, category (the app's own), styleCodes (its colourways) }, or null if there's no such product.
async function find(db, productCode, stock) {
  const code = upper(productCode);
  if (!PRODUCT_RE.test(code)) return null;
  const catalogue = stock === undefined ? await inMemory().catch(() => null) : stock;
  const own = (await db.query(
    `SELECT s.style_code, s.name, c.name AS category_name FROM styles s LEFT JOIN categories c ON c.id = s.category_id
      WHERE s.style_code LIKE $1 ORDER BY s.style_code`, [`${code}%`]
  )).rows.filter((s) => codeOf(s.style_code) === code);
  const inStock = catalogue ? [...catalogue].filter(([style]) => codeOf(style) === code) : [];
  const saved = own.length || inStock.length ? [] : (await db.query(`${SAVED} AND f.product_code = $1`, [code])).rows;
  const name = [...own.map((s) => s.name), ...inStock.map(([, d]) => d && d.productName), ...saved.map((f) => f.product_name)].map(oneLine).find(Boolean);
  if (!name) return null;
  return {
    code, name,
    category: (own.find((s) => s.category_name) || {}).category_name || null,
    styleCodes: [...new Set([...own.map((s) => upper(s.style_code)), ...inStock.map(([style]) => upper(style))])].sort(),
  };
}

const singular = (w) => (w.length > 3 && !w.endsWith('SS') ? w.replace(/S$/, '') : w);
const endsWith = (name, type) => {
  const n = upper(name).split(' ').map(singular);
  const t = upper(type).split(' ').map(singular);
  return t[0] !== '' && n.length > t.length && t.every((w, i) => n[n.length - t.length + i] === w);
};
// The team's Product Type a name ends with ("REAPER CARPENTER SHORT" -> "SHORTS"), the longest that fits, or null.
const typeInName = (name, types) => types.filter((t) => endsWith(name, t)).sort((a, b) => b.length - a.length)[0] || null;

// The product's slot in an ad name, as the team writes it for a product with no drop: tees and sweats leave out the type that comes next
// ("PHANTOM_HEAVY WEIGHT TEES", "GLOBE PANEL HOOD_SWEATS"); anything else keeps its full name ("REAPER CARPENTER SHORT_SHORTS").
function adNameSlot(name, type) {
  const full = upper(name);
  if (!type || !(upper(type).includes(' ') || upper(type) === 'SWEATS') || !endsWith(full, type)) return full;
  return full.split(' ').slice(0, -upper(type).split(' ').length).join(' ');
}

// v3.2.4: a WNDRR product page from a past ad's link, without its tracking or test bits ("?abtr=true&view=…"), or null for any other link.
function productPage(link) {
  let u;
  try { u = new URL(String(link || '').trim()); } catch (e) { return null; }
  if (u.protocol !== 'https:' || !/^(www\.)?wndrr\.com$/i.test(u.hostname) || !/\/products\/[^/]+\/?$/.test(u.pathname)) return null;
  return `${u.origin}${u.pathname.replace(/\/$/, '')}`;
}

// The product page this product's own newest ads go to: ads matched to this one product only (Ad Matching), newest first, up to 3 looked at.
// adCopy: Meta's look-up of one ad (metaWrite.adCopy). { url, page } or null.
async function linkFromLastAd(db, productCode, adCopy) {
  const ads = (await db.query(
    `SELECT a.meta_ad_id FROM meta_ad_products p JOIN meta_ads a ON a.meta_ad_id = p.meta_ad_id
      WHERE p.product_code = $1 AND NOT EXISTS (SELECT 1 FROM meta_ad_products o WHERE o.meta_ad_id = p.meta_ad_id AND o.product_code <> p.product_code)
      ORDER BY a.created_time DESC NULLS LAST, a.id DESC LIMIT 3`, [upper(productCode)]
  )).rows;
  for (const ad of ads) {
    const url = productPage((await adCopy(ad.meta_ad_id)).link);
    if (url) return { url, page: url.split('/').pop() };
  }
  return null;
}

module.exports = { list, find, catalogueList, codeOf, typeInName, adNameSlot, productPage, linkFromLastAd };
