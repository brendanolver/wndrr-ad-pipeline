// Best sellers x Creative Playbook concepts (v2.0.0; alerts v2.0.1; stock + what we have + awaiting review v2.0.2). READ-ONLY: reads ApparelMagic's cached sales, stock and catalogue
// and this app's own Meta tables; never calls Meta, never writes.
//
// Rows: the top product families (Planning's own families, Core or not) by ApparelMagic online units in the last 30 days that CAN have new content made: at least
// opp_min_stock_units (40) AVAILABLE units (the same shootable rule Planning uses; unknown stock is not shootable). Gift-with-purchase items are left out. Sold-out / nearly sold-out
// best sellers that would otherwise have made the list are counted and named, not silently dropped.
// For each: how many unique creatives are ACTIVE on Meta now, what concepts it HAS running (Playbook ones, and any other approved concept), and for every ACTIVE Creative Playbook
// concept (Settings > Creative Playbook) whether it is live, made but not running (on Meta for this product before, nothing with it live now) or never tried, plus one plain sentence.
//
// Active = Planning's own identity and delivery window (productAdPerformance groups copies into one creative; creativeRecency.summarize: delivering inside live_delivery_days) for
// ads Ad Matching has matched to the product, PLUS active ads still awaiting review in Ad Matching whose top product suggestion is this product (labelled "awaiting review": they are
// why a matched-only count can read 0 while ads are running). A pending ad that is a copy of a creative already counted (same Meta creative or the same name bar "- Copy") is not
// counted twice.
// Concept per ad: Ad Matching's concept (meta_ad_classifications), else its concept suggestion, else the concept slot of a current-format ad name (#batch_week_date_PRODUCT_CATEGORY_
// HOOK_Media_Single_CREATOR_CONCEPT_PAGE). Resolved through the approved vocabulary and its historical spellings. WNDRR's rule (2026-12): a CONCRETE FLATLAY on a VIDEO is the
// Concrete Drop concept. Nothing here changes a recommendation: it is a separate view over the same facts.

const VIDEO_CONCEPT_OF = { 'CONCRETE FLATLAY': 'CONCRETE DROP' };
const MEDIA_KINDS = new Set(['video', 'image', 'carousel', 'gif']);
const MEDIA_WORDS = { VIDEO: 'video', IMAGE: 'image', STATIC: 'image', PHOTO: 'image', GIF: 'gif', CAROUSEL: 'carousel' };
const DEFAULT_LIMIT = 30;
const EXCLUDED_CATEGORIES = ['GWP']; // gift with purchase: given away, not a product to make content for
const INSIGHTS_STALE_DAYS = 3;
const COPY_RE = /\s+[-–—−]\s+copy(?:\s*\d{1,3})?\s*$/i;

const keyOf = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
const addDays = (ymd, n) => { const d = new Date(`${ymd}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const ymdOf = (v) => (v ? (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10)) : null);

function stripCopies(name) {
  let n = String(name || ''); let prev;
  do { prev = n; n = n.replace(COPY_RE, '').trim(); } while (n !== prev);
  return n;
}

// pure: the concept slot of a current-format WNDRR ad name, or null (older layouts are not guessed)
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

// pure: an ad's raw concept text (Ad Matching, else its suggestion, else the name)
const adConceptText = (row) => row.label || row.suggested_concept || conceptFromName(row.ad_name) || null;

// pure: the Playbook entries as columns, each with the approved concept it stands for (null when its name is not an approved concept or a known spelling of one)
function columnsFrom(playbookRows, resolve) {
  return (playbookRows || []).map((r) => {
    const res = resolve ? resolve(r.name) : { status: 'unlisted' };
    const concept = res && (res.status === 'approved' || res.status === 'alias') ? res.name : null;
    return { id: r.id, name: r.name, format: r.default_format || null, concept };
  });
}

// pure: approved concept (with the video rule) for one ad row, or null
function rowConcept(row, resolve) {
  const t = adConceptText(row);
  const res = t ? resolve(t) : null;
  let concept = res && (res.status === 'approved' || res.status === 'alias') ? res.name : null;
  if (concept && adMedia(row) === 'video' && VIDEO_CONCEPT_OF[concept]) concept = VIDEO_CONCEPT_OF[concept];
  return concept;
}

// pure: one creative's concept (approved name or null) and media, from its member ads. Most common approved concept across the ads wins (ties: the first ad's); falls back to the
// creative's own first recorded label. A concept that is NOT approved (unlisted, removed, empty) counts as no concept.
function creativeConcept(creative, classByAd, resolve) {
  const ads = Array.isArray(creative.ads) ? creative.ads : [];
  const counts = new Map(); let first = null;
  const medias = new Map();
  for (const a of ads) {
    const c = classByAd.get(String(a.id));
    if (!c) continue;
    if (c.media_type && MEDIA_KINDS.has(c.media_type)) medias.set(c.media_type, (medias.get(c.media_type) || 0) + 1);
    const res = c.label ? resolve(c.label) : null;
    const name = res && (res.status === 'approved' || res.status === 'alias') ? res.name : null;
    if (!name) continue;
    if (!first) first = name;
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  let concept = null;
  if (counts.size) { const top = Math.max(...counts.values()); concept = counts.get(first) === top ? first : [...counts.entries()].find(([, n]) => n === top)[0]; }
  if (!concept && creative.concept) { const res = resolve(creative.concept); if (res && (res.status === 'approved' || res.status === 'alias')) concept = res.name; }
  let media = null;
  if (medias.size) { const top = Math.max(...medias.values()); media = [...medias.entries()].find(([, n]) => n === top)[0]; }
  if (!media && creative.media && MEDIA_KINDS.has(creative.media)) media = creative.media;
  if (concept && media === 'video' && VIDEO_CONCEPT_OF[concept]) concept = VIDEO_CONCEPT_OF[concept];
  return { concept, media };
}

const listOf = (names) => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`);
const andList = (names) => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

// pure: the one-line "what to do" for a row
function adviceFor(r) {
  const sold = `Selling well (${Number(r.units30 || 0).toLocaleString('en-AU')} in 30 days)`;
  const parts = [];
  if (r.not_made.length) parts.push(`never tried ${listOf(r.not_made)} on it (worth making)`);
  if (r.made_not_active.length) parts.push(`${andList(r.made_not_active)} ${r.made_not_active.length === 1 ? "isn't" : "aren't"} running (worth bringing back)`);
  if (!parts.length) return r.live === null ? `${sold}. Can't tell what's running: Meta delivery data is too old.` : `${sold}, and every winning concept is running.`;
  return `${sold} but ${parts.join(', and ')}.`;
}

// pure: the whole view.
//   families [{ key, name, category, is_core, style_codes, codes }]   salesOf(f) -> { units30, units7, available, complete }   stockOf(f) -> { known, units }
//   perfByFamily Map<key, { creatives, insights_last_day }> (matched, LIVE identity)   historyByFamily Map<key, rows> (matched ads, any status)
//   pendingByFamily Map<key, rows> (ads awaiting review whose top product suggestion is this product, any status; rows carry effective_status, meta_creative_id, last_day)
//   insightsFresh: the newest stored Meta delivery is recent enough to say what is live   nameCopies: metaNameCopies (copy base names)
function buildMatrix({ families, salesOf, stockOf = () => ({ known: true, units: Infinity }), minStock = 0, perfByFamily, historyByFamily = new Map(), pendingByFamily = new Map(),
  insightsFresh = true, nameCopies = null, resolve, playbookRows, summarize, today, cfg, imageOf = () => null, limit = DEFAULT_LIMIT }) {
  const columns = columnsFrom(playbookRows, resolve);
  const byConcept = new Map(columns.filter((c) => c.concept).map((c) => [c.concept, c]));
  const liveCutoff = addDays(today, -(Number(cfg && cfg.live_delivery_days) || 7));
  const baseOf = (name) => (nameCopies && nameCopies.baseOf ? nameCopies.baseOf(name) : stripCopies(name)) || null;
  const excluded = new Set(EXCLUDED_CATEGORIES.map((c) => c.toLowerCase()));
  const selling = (families || [])
    .filter((f) => !excluded.has(String(f.category || '').trim().toLowerCase()))
    .map((f) => ({ f, s: salesOf(f), st: stockOf(f) }))
    .filter((x) => x.s && x.s.available && x.s.units30 > 0)
    .sort((a, b) => b.s.units30 - a.s.units30 || String(a.f.name).localeCompare(String(b.f.name)));
  const makeable = (x) => x.st && x.st.known && x.st.units >= minStock;
  const shown = selling.filter(makeable).slice(0, limit);
  const floor = shown.length === limit ? shown[shown.length - 1].s.units30 : 0;
  const hidden = selling.filter((x) => !makeable(x) && x.s.units30 >= floor).map((x) => ({ name: x.f.name, units30: x.s.units30, stock: x.st && x.st.known ? x.st.units : null }));

  const rows = shown.map(({ f, s, st }, i) => {
    const history = historyByFamily.get(f.key) || [];
    const pending = pendingByFamily.get(f.key) || [];
    const classByAd = new Map([...history, ...pending].map((h) => [String(h.meta_ad_id), { label: adConceptText(h), media_type: adMedia(h) }]));
    // a "- Copy" of an ad takes the original's concept when it has none of its own (copies are the same creative re-posted)
    const conceptByBase = new Map();
    [...history, ...pending].forEach((h) => { const c = rowConcept(h, resolve); const b = baseOf(h.ad_name); if (c && b && !conceptByBase.has(b)) conceptByBase.set(b, c); });
    const conceptOf = (h) => rowConcept(h, resolve) || conceptByBase.get(baseOf(h.ad_name)) || null;
    // ever made: matched ads and ads awaiting review for this product, live or not
    const made = new Map(columns.map((c) => [c.id, []]));
    let unclassified = 0;
    for (const h of [...history, ...pending]) {
      const concept = conceptOf(h);
      if (!concept) { unclassified += 1; continue; }
      const col = byConcept.get(concept);
      if (col) made.get(col.id).push(h.ad_name || String(h.meta_ad_id));
    }
    // active now: matched creatives (Planning's identity) + pending ads that are not copies of those
    const ev = (perfByFamily && perfByFamily.get(f.key)) || { creatives: [], insights_last_day: null };
    const sum = summarize(ev.creatives || [], today, cfg, { insightsLastDay: ev.insights_last_day || null });
    const matchedLive = insightsFresh ? sum.live : null;
    const liveBy = new Map(columns.map((c) => [c.id, []]));
    const otherLive = new Map(); let noConceptLive = 0; let pendingLive = 0;
    const tally = (concept, label) => {
      const col = concept ? byConcept.get(concept) : null;
      if (col) liveBy.get(col.id).push(label); else if (concept) otherLive.set(concept, (otherLive.get(concept) || 0) + 1); else noConceptLive += 1;
    };
    if (matchedLive !== null) {
      const liveList = sum.list.filter((x) => x.live_status === 'delivering');
      const seenCreative = new Set(); const seenBase = new Set();
      sum.list.forEach((c) => (c.ads || []).forEach((a) => { if (a.creative_id) seenCreative.add(String(a.creative_id)); const b = baseOf(a.name); if (b) seenBase.add(b); }));
      liveList.forEach((c) => { const { concept } = creativeConcept(c, classByAd, resolve); tally(concept, c.name || 'Unnamed creative'); });
      const groups = new Map();
      pending.filter((p) => p.effective_status === 'ACTIVE' && ymdOf(p.last_day) && ymdOf(p.last_day) >= liveCutoff).forEach((p) => {
        const b = baseOf(p.ad_name);
        if ((p.meta_creative_id && seenCreative.has(String(p.meta_creative_id))) || (b && seenBase.has(b))) return; // a copy of a creative already counted
        const k = p.meta_creative_id ? `c:${p.meta_creative_id}` : b ? `n:${b}` : `a:${p.meta_ad_id}`;
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(p);
      });
      groups.forEach((ads) => {
        const counts = new Map(); ads.forEach((a) => { const c = conceptOf(a); if (c) counts.set(c, (counts.get(c) || 0) + 1); });
        const concept = counts.size ? [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0] : null;
        tally(concept, `${ads[0].ad_name || ads[0].meta_ad_id} (awaiting review)`);
        pendingLive += 1;
      });
    }
    const live = matchedLive === null ? null : matchedLive + pendingLive;
    const concepts = columns.filter((c) => c.concept).map((c) => {
      const nLive = liveBy.get(c.id).length; const madeNames = made.get(c.id);
      const state = nLive > 0 ? 'live' : (madeNames.length ? (live === null ? 'made' : 'made_not_active') : 'not_made');
      return { id: c.id, name: c.name, state, live: nLive, made: madeNames.length, examples: (nLive ? liveBy.get(c.id) : madeNames).slice(0, 5) };
    });
    const nameOf = (concept) => concept.toLowerCase().replace(/(^|[\s/-])([a-z])/g, (m, p, ch) => p + ch.toUpperCase());
    const row = {
      rank: i + 1, key: f.key, name: f.name, category: f.category || null, is_core: !!f.is_core, image_url: imageOf(f),
      units30: s.units30, units7: s.units7 === undefined ? null : s.units7, sales_complete: s.complete === undefined ? null : s.complete, stock: st && st.known ? st.units : null,
      live, live_unknown: live === null, pending_live: pendingLive, no_concept_live: noConceptLive,
      other_live: [...otherLive.entries()].sort((a, b) => b[1] - a[1]).map(([c, n]) => ({ name: nameOf(c), count: n })),
      concepts, have: concepts.filter((c) => c.state === 'live').map((c) => c.name),
      not_made: concepts.filter((c) => c.state === 'not_made').map((c) => c.name), made_not_active: concepts.filter((c) => c.state === 'made_not_active').map((c) => c.name),
      unclassified_ads: unclassified, matched_ads: history.length + pending.length,
    };
    row.advice = adviceFor(row);
    return row;
  });
  const summary = {
    products: rows.length,
    with_not_made: rows.filter((r) => r.not_made.length > 0).length,
    with_inactive: rows.filter((r) => r.made_not_active.length > 0).length,
    with_alerts: rows.filter((r) => r.not_made.length > 0 || r.made_not_active.length > 0).length,
    all_live: rows.filter((r) => r.live !== null && r.concepts.length > 0 && r.concepts.every((c) => c.state === 'live')).length,
    no_live_ads: rows.filter((r) => r.live === 0).length,
    live_unknown: rows.filter((r) => r.live === null).length,
    hidden_low_stock: hidden.length, hidden, min_stock: minStock,
  };
  return { columns, rows, summary };
}

// loader: gathers the inputs. deps (all optional) let a test run it without ApparelMagic or a database.
async function loadBestSellerConcepts({ deps = {}, now = new Date(), limit = DEFAULT_LIMIT } = {}) {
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
  const families = deps.families || planningContext.buildAllFamilies(am.amDetails);
  const planningSales = require('./planningSales');
  const window = salesByStyle.window || null;
  const salesCache = new Map();
  const salesOf = (f) => {
    if (salesCache.has(f.key)) return salesCache.get(f.key);
    const r = planningSales.familySales({ style_codes: f.style_codes, salesByStyle, window, launchDate: null, today, tierSales: null, cfg });
    const v = { available: !!r.sales.available, units30: r.sales.units30 || 0, units7: r.sales.units7 || 0, complete: r.quality.sales_complete };
    salesCache.set(f.key, v);
    return v;
  };
  // AVAILABLE stock only (incoming stock never counts, as in Planning)
  const stockOf = (f) => ({ known: (f.style_codes || []).some((c) => am.amStock.has(c)), units: (f.style_codes || []).reduce((n, c) => n + Math.max(0, Number(am.amStock.get(c)) || 0), 0) });
  const nameCopies = require('./metaNameCopies');
  // pick the families first (cheap), then read Meta data for those only
  const pre = buildMatrix({ families, salesOf, stockOf, minStock, perfByFamily: new Map(), resolve: () => ({ status: 'unlisted' }), playbookRows: [], summarize: () => ({ list: [], live: 0 }), today, cfg, limit });
  const top = pre.rows.map((r) => families.find((f) => f.key === r.key)).filter(Boolean);

  const benchmarks = deps.benchmarks || await require('./metaBenchmarks').getEffective();
  const perfByFamily = deps.performance || (top.length ? await require('./productAdPerformance').loadProductAdPerformance(top.map((f) => ({ key: f.key, codes: f.codes })), {
    db, rules: benchmarks.rules, coded: benchmarks.coded, config: cfg, today, nameCopies,
  }) : new Map());
  const codeToFamily = new Map(); top.forEach((f) => (f.codes || []).forEach((c) => { if (!codeToFamily.has(c)) codeToFamily.set(c, []); codeToFamily.get(c).push(f.key); }));
  const group = (rows) => {
    const out = new Map(top.map((f) => [f.key, []])); const seen = new Set();
    for (const r of rows) for (const key of codeToFamily.get(r.product_code) || []) { const k = `${key}|${r.meta_ad_id}`; if (!seen.has(k)) { seen.add(k); out.get(key).push(r); } }
    return out;
  };
  let historyByFamily = new Map(); let pendingByFamily = new Map();
  if (codeToFamily.size) {
    const dpa = require('./metaDpa');
    const codes = [...codeToFamily.keys()];
    // every matched ad for these products, live or paused (catalogue ads and ads excluded from intelligence left out)
    historyByFamily = group(deps.history || (await db.query(
      `SELECT ma.meta_ad_id, ma.ad_name, ma.effective_status, mp.product_code, COALESCE(NULLIF(btrim(mac.concept_label), ''), ct.name) AS label, mac.media_type
         FROM meta_ads ma
         JOIN meta_ad_products mp ON mp.meta_ad_id = ma.meta_ad_id
         LEFT JOIN meta_ad_classifications mac ON mac.meta_ad_id = ma.meta_ad_id
         LEFT JOIN concept_types ct ON ct.id = mac.concept_type_id
        WHERE mp.product_code = ANY($1::text[]) AND ma.match_status IN ('confirmed', 'auto_matched')
          AND NOT COALESCE(mac.excluded_from_intelligence, false) AND ${dpa.notDpaStandalone('ma')}`, [codes])).rows);
    // ads still awaiting review in Ad Matching whose TOP product suggestion is one of these products, any status, with their concept / media suggestions and last delivery day
    pendingByFamily = group(deps.pending || (await db.query(
      `SELECT ma.meta_ad_id, ma.ad_name, ma.effective_status, ma.meta_creative_id, ps.value_key AS product_code,
              COALESCE(NULLIF(btrim(mac.concept_label), ''), ct.name) AS label, mac.media_type,
              (SELECT s2.value_label FROM meta_ad_suggestions s2 WHERE s2.meta_ad_id = ma.meta_ad_id AND s2.field = 'concept' ORDER BY s2.confidence DESC LIMIT 1) AS suggested_concept,
              (SELECT s3.value_key FROM meta_ad_suggestions s3 WHERE s3.meta_ad_id = ma.meta_ad_id AND s3.field = 'media_type' ORDER BY s3.confidence DESC LIMIT 1) AS suggested_media,
              (SELECT to_char(MAX(d.insight_date), 'YYYY-MM-DD') FROM meta_ad_insights_daily d WHERE d.meta_ad_id = ma.meta_ad_id AND (d.spend > 0 OR d.impressions > 0)) AS last_day
         FROM meta_ads ma
         JOIN (SELECT DISTINCT ON (meta_ad_id) meta_ad_id, value_key FROM meta_ad_suggestions WHERE field = 'product' ORDER BY meta_ad_id, confidence DESC) ps ON ps.meta_ad_id = ma.meta_ad_id
         LEFT JOIN meta_ad_classifications mac ON mac.meta_ad_id = ma.meta_ad_id
         LEFT JOIN concept_types ct ON ct.id = mac.concept_type_id
        WHERE ma.match_status IN ('unmatched', 'suggested') AND ps.value_key = ANY($1::text[])
          AND NOT COALESCE(mac.excluded_from_intelligence, false) AND ${dpa.notDpaStandalone('ma')}`, [codes])).rows);
  }
  const newest = deps.insightsLastDay !== undefined ? deps.insightsLastDay : ((await db.query("SELECT to_char(MAX(insight_date), 'YYYY-MM-DD') AS d FROM meta_ad_insights_daily")).rows[0] || {}).d;
  const insightsFresh = !!newest && ymdOf(newest) >= addDays(today, -INSIGHTS_STALE_DAYS);
  const resolve = deps.resolve || await require('./metaMatchingVocab').loadConceptResolver(db);
  const playbookRows = deps.playbookRows || (await db.query('SELECT id, name, default_format FROM proven_winners WHERE active ORDER BY rank ASC, id ASC')).rows;
  const imageOf = (f) => {
    const withImg = (f.style_codes || []).filter((c) => (am.amDetails.get(c) || {}).imageUrl);
    const best = withImg.sort((a, b) => (Number(am.amStock.get(b)) || 0) - (Number(am.amStock.get(a)) || 0))[0];
    return best ? am.amDetails.get(best).imageUrl : null;
  };
  const view = buildMatrix({ families: top, salesOf, stockOf, minStock, perfByFamily, historyByFamily, pendingByFamily, insightsFresh, nameCopies, resolve, playbookRows,
    summarize: require('./creativeRecency').summarize, today, cfg, imageOf, limit });
  view.summary.hidden_low_stock = pre.summary.hidden_low_stock; view.summary.hidden = pre.summary.hidden; // stock exclusions are judged over ALL families, not just the shown ones
  return {
    available: true, generated_at: new Date().toISOString(), today, limit,
    live_window_days: Number(cfg.live_delivery_days) || 7, insights_last_day: newest || null,
    sales_note: window && window.failed_requests > 0 ? 'Some ApparelMagic sales days could not be read, so recent sales may be under-counted.' : null,
    ...view,
  };
}

module.exports = { buildMatrix, columnsFrom, creativeConcept, rowConcept, conceptFromName, adMedia, adviceFor, loadBestSellerConcepts, VIDEO_CONCEPT_OF, EXCLUDED_CATEGORIES, DEFAULT_LIMIT, keyOf };
