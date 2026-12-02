// Best sellers x Creative Playbook concepts (v2.0.0; alerts v2.0.1). READ-ONLY: reads ApparelMagic's cached sales and catalogue and this app's own Meta tables; never calls Meta, never writes.
//
// Rows: the top product families (Planning's own families, Core or not) by ApparelMagic online units in the last 30 days.
// For each: how many unique creatives are LIVE on Meta now, and for every ACTIVE Creative Playbook concept (Settings > Creative Playbook) whether it is live, made but not active
// (on Meta for this product before, nothing with it live now) or never made (no matched ad with it, live or paused). "Live" and "unique" are exactly the Planning engine's own
// definitions (productAdPerformance groups copies into one creative; creativeRecency.summarize: delivering inside live_delivery_days), so the count agrees with Core >
// Creative Opportunities' "Active Ads".
// A creative's concept comes from Ad Matching (meta_ad_classifications), resolved through the approved vocabulary and its historical spellings. WNDRR's rule (2026-12): a
// CONCRETE FLATLAY on a VIDEO is the Concrete Drop concept, so a video tagged Concrete Flatlay counts under Concrete Drop.
// Nothing here changes a recommendation: it is a separate view over the same facts.

const VIDEO_CONCEPT_OF = { 'CONCRETE FLATLAY': 'CONCRETE DROP' };
const MEDIA_KINDS = new Set(['video', 'image', 'carousel', 'gif']);
const DEFAULT_LIMIT = 30;

const keyOf = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();

// pure: the Playbook entries as columns, each with the approved concept it stands for (null when its name is not an approved concept or a known spelling of one)
function columnsFrom(playbookRows, resolve) {
  return (playbookRows || []).map((r) => {
    const res = resolve ? resolve(r.name) : { status: 'unlisted' };
    const concept = res && (res.status === 'approved' || res.status === 'alias') ? res.name : null;
    return { id: r.id, name: r.name, format: r.default_format || null, concept };
  });
}

// pure: one creative's concept (approved name or null) and media, from its member ads' classifications. Most common approved concept across the ads wins (ties: the first ad's);
// falls back to the creative's own first recorded label. A concept that is NOT approved (unlisted, removed, empty) counts as no concept.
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

// pure: a matched ad's media: Ad Matching's own media type, else the media word in its name (Video / Image / Carousel / GIF), else unknown
function adMedia(row) {
  if (row.media_type && MEDIA_KINDS.has(row.media_type)) return row.media_type;
  const m = require('./metaNameParsing').mediaTokensFromName(row.ad_name || '')[0];
  return m && MEDIA_KINDS.has(m) ? m : null;
}

// pure: the whole view. families [{ key, name, category, is_core, style_codes, codes }], salesOf(f) -> { units30, units7, available, complete },
// perfByFamily Map<key, { creatives, insights_last_day }> (LIVE identity), historyByFamily Map<key, [{ meta_ad_id, ad_name, effective_status, label, media_type }]> (every matched ad, any status),
// summarize = creativeRecency.summarize, imageOf(f) -> url|null.
// Per Playbook concept a product is: 'live' (a creative with it is delivering now), 'made_not_active' (it exists on Meta for this product but nothing with it is live),
// 'made' (it exists, and what is live cannot be judged because Meta delivery is too old) or 'not_made' (no matched ad with it, ever).
function buildMatrix({ families, salesOf, perfByFamily, historyByFamily = new Map(), resolve, playbookRows, summarize, today, cfg, imageOf = () => null, limit = DEFAULT_LIMIT }) {
  const columns = columnsFrom(playbookRows, resolve);
  const byConcept = new Map(columns.filter((c) => c.concept).map((c) => [c.concept, c]));
  const approvedOf = (label) => { const r = label ? resolve(label) : null; return r && (r.status === 'approved' || r.status === 'alias') ? r.name : null; };
  const ranked = (families || [])
    .map((f) => ({ f, s: salesOf(f) }))
    .filter((x) => x.s && x.s.available && x.s.units30 > 0)
    .sort((a, b) => b.s.units30 - a.s.units30 || String(a.f.name).localeCompare(String(b.f.name)))
    .slice(0, limit);
  const rows = ranked.map(({ f, s }, i) => {
    const history = historyByFamily.get(f.key) || [];
    const classByAd = new Map(history.map((h) => [String(h.meta_ad_id), { label: h.label || null, media_type: adMedia(h) }]));
    // ever made: every matched ad for the product, live or not
    const made = new Map(columns.map((c) => [c.id, []]));
    let unclassified = 0;
    for (const h of history) {
      let concept = approvedOf(h.label);
      if (!concept) { unclassified += 1; continue; }
      if (adMedia(h) === 'video' && VIDEO_CONCEPT_OF[concept]) concept = VIDEO_CONCEPT_OF[concept];
      const col = byConcept.get(concept);
      if (col) made.get(col.id).push(h.ad_name || String(h.meta_ad_id));
    }
    // live now: Planning's own identity and delivery window
    const ev = (perfByFamily && perfByFamily.get(f.key)) || { creatives: [], insights_last_day: null };
    const sum = summarize(ev.creatives || [], today, cfg, { insightsLastDay: ev.insights_last_day || null });
    const live = sum.live; // null = delivery cannot be judged: never shown as zero, never called "not active"
    const liveBy = new Map(columns.map((c) => [c.id, []]));
    let otherLive = 0; let noConceptLive = 0;
    if (live !== null) {
      for (const c of sum.list.filter((x) => x.live_status === 'delivering')) {
        const { concept } = creativeConcept(c, classByAd, resolve);
        const col = concept ? byConcept.get(concept) : null;
        if (col) liveBy.get(col.id).push(c.name || 'Unnamed creative'); else if (concept) otherLive += 1; else noConceptLive += 1;
      }
    }
    const concepts = columns.filter((c) => c.concept).map((c) => {
      const nLive = liveBy.get(c.id).length; const madeNames = made.get(c.id);
      const state = nLive > 0 ? 'live' : (madeNames.length ? (live === null ? 'made' : 'made_not_active') : 'not_made');
      return { id: c.id, name: c.name, state, live: nLive, made: madeNames.length, examples: (nLive ? liveBy.get(c.id) : madeNames).slice(0, 5) };
    });
    return {
      rank: i + 1, key: f.key, name: f.name, category: f.category || null, is_core: !!f.is_core, image_url: imageOf(f),
      units30: s.units30, units7: s.units7 === undefined ? null : s.units7, sales_complete: s.complete === undefined ? null : s.complete,
      live, live_unknown: live === null, other_live: otherLive, no_concept_live: noConceptLive,
      concepts, not_made: concepts.filter((c) => c.state === 'not_made').map((c) => c.name), made_not_active: concepts.filter((c) => c.state === 'made_not_active').map((c) => c.name),
      unclassified_ads: unclassified, matched_ads: history.length,
    };
  });
  const summary = {
    products: rows.length,
    with_not_made: rows.filter((r) => r.not_made.length > 0).length,
    with_inactive: rows.filter((r) => r.made_not_active.length > 0).length,
    with_alerts: rows.filter((r) => r.not_made.length > 0 || r.made_not_active.length > 0).length,
    all_live: rows.filter((r) => r.live !== null && r.concepts.length > 0 && r.concepts.every((c) => c.state === 'live')).length,
    no_live_ads: rows.filter((r) => r.live === 0).length,
    live_unknown: rows.filter((r) => r.live === null).length,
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
  // never start a cold ApparelMagic sales crawl from a page view: use the cache only once it has data (the same rule as Planning)
  const salesByStyle = deps.salesByStyle !== undefined ? deps.salesByStyle : (apparelmagic.getAmCacheStatus().sales.hasData ? await apparelmagic.getSalesByStyle() : null);
  if (!salesByStyle) return { available: false, reason: 'ApparelMagic sales are still loading. Try again in a few minutes.' };

  const planningContext = require('./planningContext');
  const settings = deps.settings || await planningContext.loadSettings(db);
  const cfg = require('./creativePlanningConfig').resolve(settings.creative_planning_config || {}).config;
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
  const top = families.filter((f) => salesOf(f).available && salesOf(f).units30 > 0)
    .sort((a, b) => salesOf(b).units30 - salesOf(a).units30 || String(a.name).localeCompare(String(b.name))).slice(0, limit);

  const benchmarks = deps.benchmarks || await require('./metaBenchmarks').getEffective();
  const perfByFamily = deps.performance || (top.length ? await require('./productAdPerformance').loadProductAdPerformance(top.map((f) => ({ key: f.key, codes: f.codes })), {
    db, rules: benchmarks.rules, coded: benchmarks.coded, config: cfg, today, nameCopies: require('./metaNameCopies'),
  }) : new Map());
  // every matched ad for these products, live or paused (catalogue ads and ads excluded from intelligence left out): what has EVER been made, and each ad's concept + media
  const codeToFamily = new Map(); top.forEach((f) => (f.codes || []).forEach((c) => { if (!codeToFamily.has(c)) codeToFamily.set(c, []); codeToFamily.get(c).push(f.key); }));
  const historyByFamily = new Map(top.map((f) => [f.key, []]));
  if (codeToFamily.size) {
    const dpa = require('./metaDpa');
    const rows = deps.history || (await db.query(
      `SELECT ma.meta_ad_id, ma.ad_name, ma.effective_status, mp.product_code, COALESCE(NULLIF(btrim(mac.concept_label), ''), ct.name) AS label, mac.media_type
         FROM meta_ads ma
         JOIN meta_ad_products mp ON mp.meta_ad_id = ma.meta_ad_id
         LEFT JOIN meta_ad_classifications mac ON mac.meta_ad_id = ma.meta_ad_id
         LEFT JOIN concept_types ct ON ct.id = mac.concept_type_id
        WHERE mp.product_code = ANY($1::text[]) AND ma.match_status IN ('confirmed', 'auto_matched')
          AND NOT COALESCE(mac.excluded_from_intelligence, false) AND ${dpa.notDpaStandalone('ma')}`, [[...codeToFamily.keys()]])).rows;
    const seen = new Set();
    for (const r of rows) {
      for (const key of codeToFamily.get(r.product_code) || []) {
        const k = `${key}|${r.meta_ad_id}`; if (seen.has(k)) continue; seen.add(k);
        historyByFamily.get(key).push(r);
      }
    }
  }
  const resolve = deps.resolve || await require('./metaMatchingVocab').loadConceptResolver(db);
  const playbookRows = deps.playbookRows || (await db.query('SELECT id, name, default_format FROM proven_winners WHERE active ORDER BY rank ASC, id ASC')).rows;
  const stockOf = (code) => (am.amStock ? Math.max(0, Number(am.amStock.get(code)) || 0) : 0);
  const imageOf = (f) => {
    const withImg = (f.style_codes || []).filter((c) => (am.amDetails.get(c) || {}).imageUrl);
    const best = withImg.sort((a, b) => stockOf(b) - stockOf(a))[0];
    return best ? am.amDetails.get(best).imageUrl : null;
  };
  const view = buildMatrix({ families: top, salesOf, perfByFamily, historyByFamily, resolve, playbookRows, summarize: require('./creativeRecency').summarize, today, cfg, imageOf, limit });
  return {
    available: true, generated_at: new Date().toISOString(), today, limit,
    live_window_days: Number(cfg.live_delivery_days) || 7,
    sales_note: window && window.failed_requests > 0 ? 'Some ApparelMagic sales days could not be read, so recent sales may be under-counted.' : null,
    ...view,
  };
}

module.exports = { buildMatrix, columnsFrom, creativeConcept, adMedia, loadBestSellerConcepts, VIDEO_CONCEPT_OF, DEFAULT_LIMIT, keyOf };
