// Core > Best Sellers (v2.0.0; v2.0.6: ads made + last new ad). READ-ONLY: reads ApparelMagic's cached sales, stock and catalogue and this app's own Meta tables; never calls Meta,
// never writes.
//
// Rows: the top product families (Planning's own families, Core or not) by ApparelMagic online units in the last 30 days that CAN have new content made: at least
// opp_min_stock_units (40) AVAILABLE units (unknown stock is not shootable). Gift-with-purchase items are left out. Sold-out / nearly sold-out best sellers that would otherwise
// have made the list are counted and named, not silently dropped.
//
// Per row: how many ads we have ever made for it, and when the newest one was first launched, so a best seller that has gone a while without fresh creative stands out. "Needs
// fresh creative" uses Planning's own recent_creative_days (30), the same line Planning uses for "No recent creative".
// Ads for a product = every ad Ad Matching has matched to it (any status, any age), plus ads still awaiting review whose TOP product suggestion is it. Dynamic Product Ads and ads
// excluded from intelligence are left out. One ad = one creative: ads sharing a Meta creative, or the same name bar "- Copy", are one ad, and its launch date is the EARLIEST of its
// copies, so copying an old ad into a new campaign never makes a product look freshly served. Launch date = Meta's created_time (it never goes stale, unlike on/off status).
// Each ad carries its concept (Ad Matching, else its suggestion, else the concept slot of a current-format name; a Concrete Flatlay video is Concrete Drop) as a label only.

const DEFAULT_LIMIT = 30;
const ADS_SHOWN = 12; // newest ads listed per product (the count covers them all)
const EXCLUDED_CATEGORIES = ['GWP']; // gift with purchase: given away, not a product to make content for
const VIDEO_CONCEPT_OF = { 'CONCRETE FLATLAY': 'CONCRETE DROP' };
const MEDIA_KINDS = new Set(['video', 'image', 'carousel', 'gif']);
const MEDIA_WORDS = { VIDEO: 'video', IMAGE: 'image', STATIC: 'image', PHOTO: 'image', GIF: 'gif', CAROUSEL: 'carousel' };
const COPY_RE = /\s+[-–—−]\s+copy(?:\s*\d{1,3})?\s*$/i;

const ymdOf = (v) => (v ? (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10)) : null);
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);

function stripCopies(name) {
  let n = String(name || ''); let prev;
  do { prev = n; n = n.replace(COPY_RE, '').trim(); } while (n !== prev);
  return n;
}

// pure: the concept slot of a current-format WNDRR ad name (#batch_week_date_PRODUCT_CATEGORY_HOOK_Media_Single_CREATOR_CONCEPT_PAGE), or null (older layouts are not guessed)
function conceptFromName(name) {
  const segs = stripCopies(name).replace(/^\s*(HYPE|LIVE|MID SALE|LAST CHANCE)\b[^#]*/i, '').split('_').map((x) => x.trim());
  const up = segs.map((x) => x.toUpperCase());
  const mi = up.findIndex((x) => MEDIA_WORDS[x]);
  if (mi < 0 || !['SINGLE', 'CAROUSEL'].includes(up[mi + 1]) || segs.length <= mi + 3) return null;
  const c = segs[mi + 3];
  return c && c !== '*' ? c : null;
}

// pure: an ad's media: Ad Matching's media type, else its media suggestion, else the media word in its name
function adMedia(row) {
  if (row.media_type && MEDIA_KINDS.has(row.media_type)) return row.media_type;
  if (row.suggested_media && MEDIA_KINDS.has(row.suggested_media)) return row.suggested_media;
  const up = stripCopies(row.ad_name || '').split(/_|\||\+|\s[–—-]\s/).map((x) => x.trim().toUpperCase());
  const w = up.find((x) => MEDIA_WORDS[x]);
  return w ? MEDIA_WORDS[w] : null;
}

// pure: approved concept (with the video rule) for one ad row, or null
function rowConcept(row, resolve) {
  const t = row.label || row.suggested_concept || conceptFromName(row.ad_name) || null;
  const res = t && resolve ? resolve(t) : null;
  let concept = res && (res.status === 'approved' || res.status === 'alias') ? res.name : null;
  if (concept && adMedia(row) === 'video' && VIDEO_CONCEPT_OF[concept]) concept = VIDEO_CONCEPT_OF[concept];
  return concept;
}

const SMALL_WORDS = new Set(['the', 'a', 'an', 'of', 'and', 'or', 'to', 'with']);
const titleCase = (s) => String(s || '').toLowerCase().split(' ').map((w, i) => (i > 0 && SMALL_WORDS.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');

// pure: the top shootable sellers and the best sellers hidden for stock
function rankFamilies({ families, salesOf, stockOf = () => ({ known: true, units: Infinity }), minStock = 0, limit = DEFAULT_LIMIT }) {
  const excluded = new Set(EXCLUDED_CATEGORIES.map((c) => c.toLowerCase()));
  const selling = (families || [])
    .filter((f) => !excluded.has(String(f.category || '').trim().toLowerCase()))
    .map((f) => ({ f, s: salesOf(f), st: stockOf(f) }))
    .filter((x) => x.s && x.s.available && x.s.units30 > 0)
    .sort((a, b) => b.s.units30 - a.s.units30 || String(a.f.name).localeCompare(String(b.f.name)));
  const shootable = (x) => x.st && x.st.known && x.st.units >= minStock;
  const shown = selling.filter(shootable).slice(0, limit);
  const floor = shown.length === limit ? shown[shown.length - 1].s.units30 : 0;
  const hidden = selling.filter((x) => !shootable(x) && x.s.units30 >= floor).map((x) => ({ name: x.f.name, units30: x.s.units30, stock: x.st && x.st.known ? x.st.units : null }));
  return { shown, hidden };
}

// pure: one product's ad rows -> one entry per ad (copies and re-used creatives folded together), newest launch first
//   rows: { meta_ad_id, ad_name, meta_creative_id, created_time, awaiting_review, label, media_type, suggested_concept, suggested_media }
function groupAds(rows, { baseOf = stripCopies, resolve = null } = {}) {
  const groups = []; const byCreative = new Map(); const byBase = new Map();
  for (const r of rows || []) {
    const b = baseOf(r.ad_name) || null; const c = r.meta_creative_id ? String(r.meta_creative_id) : null;
    let g = (c && byCreative.get(c)) || (b && byBase.get(b));
    if (!g) { g = []; groups.push(g); }
    g.push(r);
    if (c && !byCreative.has(c)) byCreative.set(c, g);
    if (b && !byBase.has(b)) byBase.set(b, g);
  }
  const ads = groups.map((g) => {
    const ordered = [...g].sort((a, b) => Number(a.awaiting_review) - Number(b.awaiting_review) || String(a.created_time || '~').localeCompare(String(b.created_time || '~')));
    const lead = ordered[0];
    const counts = new Map(); g.forEach((r) => { const k = rowConcept(r, resolve); if (k) counts.set(k, (counts.get(k) || 0) + 1); });
    const concept = counts.size ? [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0] : null;
    return {
      ad_id: String(lead.meta_ad_id), name: stripCopies(lead.ad_name) || String(lead.meta_ad_id), concept: concept ? titleCase(concept) : null, media: adMedia(lead),
      awaiting_review: g.every((r) => r.awaiting_review), launched: g.map((r) => ymdOf(r.created_time)).filter(Boolean).sort()[0] || null, copies: g.length,
    };
  });
  return ads.sort((a, b) => String(b.launched || '').localeCompare(String(a.launched || '')) || a.name.localeCompare(b.name));
}

// pure: the whole view
function buildView({ families, salesOf, stockOf, minStock = 0, adsByFamily = new Map(), resolve = null, baseOf = stripCopies, today, freshDays = 30, imageOf = () => null, limit = DEFAULT_LIMIT }) {
  const { shown, hidden } = rankFamilies({ families, salesOf, stockOf, minStock, limit });
  const rows = shown.map(({ f, s, st }, i) => {
    const ads = groupAds(adsByFamily.get(f.key) || [], { baseOf, resolve });
    const last = ads.map((a) => a.launched).filter(Boolean).sort().pop() || null;
    const since = last && today ? Math.max(0, daysBetween(last, today)) : null;
    return {
      rank: i + 1, key: f.key, name: f.name, category: f.category || null, is_core: !!f.is_core, image_url: imageOf(f) || null,
      units30: s.units30, units7: s.units7 === undefined ? null : s.units7, stock: st && st.known ? st.units : null,
      made: ads.length, last_new_ad: last, days_since_new: since, needs_fresh: !ads.length || since === null || since >= freshDays,
      awaiting_review: ads.filter((a) => a.awaiting_review).length, ads: ads.slice(0, ADS_SHOWN), more_ads: Math.max(0, ads.length - ADS_SHOWN),
    };
  });
  return {
    rows,
    summary: { products: rows.length, needs_fresh: rows.filter((r) => r.needs_fresh).length, never_made: rows.filter((r) => r.made === 0).length, fresh_days: freshDays,
      hidden_low_stock: hidden.length, hidden, min_stock: minStock },
  };
}

const ADS_MADE_SQL = (dpa) => `
  SELECT a.meta_ad_id, a.ad_name, a.meta_creative_id, a.created_time, a.product_code, a.awaiting_review,
         COALESCE(NULLIF(btrim(mac.concept_label), ''), ct.name) AS label, mac.media_type,
         (SELECT s2.value_label FROM meta_ad_suggestions s2 WHERE s2.meta_ad_id = a.meta_ad_id AND s2.field = 'concept' ORDER BY s2.confidence DESC LIMIT 1) AS suggested_concept,
         (SELECT s3.value_key FROM meta_ad_suggestions s3 WHERE s3.meta_ad_id = a.meta_ad_id AND s3.field = 'media_type' ORDER BY s3.confidence DESC LIMIT 1) AS suggested_media
    FROM (
      SELECT ma.meta_ad_id, ma.ad_name, ma.meta_creative_id, ma.meta_campaign_id, ma.created_time, mp.product_code, false AS awaiting_review
        FROM meta_ads ma JOIN meta_ad_products mp ON mp.meta_ad_id = ma.meta_ad_id
       WHERE ma.match_status IN ('confirmed', 'auto_matched') AND mp.product_code = ANY($1::text[])
      UNION ALL
      SELECT ma.meta_ad_id, ma.ad_name, ma.meta_creative_id, ma.meta_campaign_id, ma.created_time, ps.value_key, true
        FROM meta_ads ma
        JOIN (SELECT DISTINCT ON (meta_ad_id) meta_ad_id, value_key FROM meta_ad_suggestions WHERE field = 'product' ORDER BY meta_ad_id, confidence DESC) ps ON ps.meta_ad_id = ma.meta_ad_id
       WHERE ma.match_status IN ('unmatched', 'suggested') AND ps.value_key = ANY($1::text[])
    ) a
    LEFT JOIN meta_campaigns mc ON mc.meta_campaign_id = a.meta_campaign_id
    LEFT JOIN meta_ad_classifications mac ON mac.meta_ad_id = a.meta_ad_id
    LEFT JOIN concept_types ct ON ct.id = mac.concept_type_id
   WHERE NOT COALESCE(mac.excluded_from_intelligence, false) AND ${dpa.notDpaPredicate('a', 'mc')}`;

// The loader. deps (tests): db, today, am { amConfigured, amDetails, amStock }, salesByStyle, settings, families, ads (rows), resolve
async function loadBestSellerAds({ deps = {}, now = new Date(), limit = DEFAULT_LIMIT } = {}) {
  const db = deps.db || require('../db').pool;
  const apparelmagic = require('./apparelmagic');
  const { ymdInZone, REPORTING_TIMEZONE } = require('./metaPerformance');
  const today = deps.today || ymdInZone(now, REPORTING_TIMEZONE);
  const am = deps.am || await require('./planningData').fetchAmData();
  if (!am.amConfigured || !am.amDetails) {
    return { available: false, reason: am.amConfigured ? 'The ApparelMagic catalogue has not loaded yet. Try again in a few minutes.' : 'ApparelMagic is not configured, so best sellers cannot be listed.' };
  }
  if (!am.amStock) return { available: false, reason: 'ApparelMagic stock has not loaded yet, so it is not known which best sellers can be shot. Try again in a few minutes.' };
  // never start a cold ApparelMagic sales crawl from a page view: use the cache only once it has data (the same rule as Planning)
  const salesByStyle = deps.salesByStyle !== undefined ? deps.salesByStyle : (apparelmagic.getAmCacheStatus().sales.hasData ? await apparelmagic.getSalesByStyle() : null);
  if (!salesByStyle) return { available: false, reason: 'ApparelMagic sales are still loading. Try again in a few minutes.' };

  const planningContext = require('./planningContext');
  const settings = deps.settings || await planningContext.loadSettings(db);
  const cfg = require('./creativePlanningConfig').resolve(settings.creative_planning_config || {}).config;
  const minStock = Number.isFinite(Number(cfg.opp_min_stock_units)) ? Number(cfg.opp_min_stock_units) : 40;
  const freshDays = Number(cfg.recent_creative_days) || 30;
  const families = deps.families || planningContext.buildAllFamilies(am.amDetails);
  const planningSales = require('./planningSales');
  const window = salesByStyle.window || null;
  const salesCache = new Map();
  const salesOf = (f) => {
    if (salesCache.has(f.key)) return salesCache.get(f.key);
    const r = planningSales.familySales({ style_codes: f.style_codes, salesByStyle, window, launchDate: null, today, tierSales: null, cfg });
    const v = { available: !!r.sales.available, units30: r.sales.units30 || 0, units7: r.sales.units7 || 0 };
    salesCache.set(f.key, v);
    return v;
  };
  // AVAILABLE stock only (incoming stock never counts, as in Planning)
  const stockOf = (f) => ({ known: (f.style_codes || []).some((c) => am.amStock.has(c)), units: (f.style_codes || []).reduce((n, c) => n + Math.max(0, Number(am.amStock.get(c)) || 0), 0) });

  // pick the families first (cheap), then read Meta data for those only
  const { shown } = rankFamilies({ families, salesOf, stockOf, minStock, limit });
  const codeToFamily = new Map();
  shown.forEach(({ f }) => (f.codes || []).forEach((c) => { if (!codeToFamily.has(c)) codeToFamily.set(c, []); codeToFamily.get(c).push(f.key); }));
  const adsByFamily = new Map(shown.map(({ f }) => [f.key, []]));
  if (codeToFamily.size) {
    const rows = deps.ads || (await db.query(ADS_MADE_SQL(require('./metaDpa')), [[...codeToFamily.keys()]])).rows;
    const seen = new Set();
    for (const r of rows) for (const key of codeToFamily.get(r.product_code) || []) {
      const k = `${key}|${r.meta_ad_id}`; if (seen.has(k)) continue; seen.add(k); adsByFamily.get(key).push(r);
    }
  }
  const resolve = deps.resolve || await require('./metaMatchingVocab').loadConceptResolver(db);
  const nameCopies = require('./metaNameCopies');
  const imageOf = (f) => {
    const withImg = (f.style_codes || []).filter((c) => (am.amDetails.get(c) || {}).imageUrl);
    const best = withImg.sort((a, b) => (Number(am.amStock.get(b)) || 0) - (Number(am.amStock.get(a)) || 0))[0];
    return best ? am.amDetails.get(best).imageUrl : null;
  };
  const view = buildView({ families, salesOf, stockOf, minStock, adsByFamily, resolve, baseOf: (n) => nameCopies.baseOf(n), today, freshDays, imageOf, limit });
  return {
    available: true, generated_at: new Date().toISOString(), today, limit,
    sales_note: window && window.failed_requests > 0 ? 'Some ApparelMagic sales days could not be read, so recent sales may be under-counted.' : null,
    ...view,
  };
}

module.exports = { loadBestSellerAds, buildView, rankFamilies, groupAds, rowConcept, conceptFromName, adMedia, stripCopies, EXCLUDED_CATEGORIES, DEFAULT_LIMIT, ADS_SHOWN, ADS_MADE_SQL };
