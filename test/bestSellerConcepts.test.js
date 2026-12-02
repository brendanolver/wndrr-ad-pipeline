'use strict';
// v2.0.0-2.0.2: Core > Best Sellers. The top SHOOTABLE products by ApparelMagic online units in 30 days (Core or not, gifts left out, sold-out / nearly sold-out hidden and counted):
// active ads (matched + awaiting review), what concepts each HAS running, and for every active Creative Playbook concept: running, made but not running, or never tried.
// Matched creatives are built by the REAL grouping code (productAdPerformance over a stubbed database) and "live" is creativeRecency.summarize, so counts share Planning's identity.
// The concept vocabulary and aliases are parsed from the shipped seed. No database, no network.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const perf = require('../src/lib/productAdPerformance');
const nameCopies = require('../src/lib/metaNameCopies');
const vocab = require('../src/lib/metaMatchingVocab');
const bsc = require('../src/lib/bestSellerConcepts');
const health = require('../src/lib/metaFunnelHealth');
const { CFG, TODAY, day } = require('./_planningFixtures');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const RULES = health.effectiveRules(); const CODED = health.COLOUR_CODED;

// the approved vocabulary and historical spellings, exactly as shipped
const seedSql = read('db/schema.sql');
const seed = seedSql.slice(seedSql.indexOf('-- Approved Ad Matching concepts'));
const approved = [...seed.matchAll(/\('concept', '((?:[^']|'')+)', '((?:[^']|'')+)', '((?:[^']|'')+)', (\d+), (\d+)\)/g)].map((m, i) => ({ name: m[1], vocab_id: i + 1, concept_type_id: null }));
const aliasBlock = seed.slice(seed.indexOf('INSERT INTO meta_matching_concept_aliases'));
const aliases = [...aliasBlock.matchAll(/\('((?:[^']|'')+)', '((?:[^']|'')+)', (NULL|'(?:[^']|'')+'), (true|false)\)/g)]
  .map((m) => ({ alias: m[1], alias_key: m[2], approved_name: m[3] === 'NULL' ? null : m[3].slice(1, -1), removed: m[4] === 'true' }));
const resolve = vocab.makeConceptResolver(approved, aliases);

const PLAYBOOK = [
  { id: 11, name: 'In the Wild', default_format: 'video' }, { id: 12, name: 'Concrete Flatlay', default_format: 'static' }, { id: 13, name: 'Concrete Drop', default_format: 'video' },
  { id: 14, name: 'Rug Drop', default_format: 'video' }, { id: 15, name: 'Styling', default_format: 'video' },
];

// one Meta ad row as productAdPerformance's query returns it
const ad = (id, code, o = {}) => ({
  meta_ad_id: id, ad_name: o.name || `Ad ${id}`, meta_creative_id: o.creative === undefined ? `cr_${id}` : o.creative, created_time: `${day(60)}T00:00:00Z`, funnel: 'MOF',
  first_day: day(40), last_day: o.last === undefined ? day(1) : o.last, life_spend: 400, concept_label: o.concept || null, creator_name: null, creative_style_id: null, media_type: o.media || null,
  product_codes: [code], delivery_rows: 14, t_spend: 400, t_imp: 40000, t_clk: 800, t_pur: 8, t_val: 1600,
  f_spend: 0, f_imp: 0, f_clk: 0, f_pur: 0, f_val: 0, g_spend: 0, g_imp: 0, g_clk: 0, g_pur: 0, g_val: 0, r_spend: 0, r_imp: 0, r_clk: 0, r_pur: 0, r_val: 0, p_spend: 0, p_imp: 0, p_clk: 0, p_pur: 0, p_val: 0,
});
const stubPerfDb = (rows, newest) => ({ query: async (sql) => (/creative-origins/.test(sql) ? { rows: [] } : /MIN\(insight_date\)/.test(sql) ? { rows: [{ d: day(200), n: newest }] } : { rows }) });
const loadFam = async (fam, rows, newest = day(1)) => (await perf.loadProductAdPerformance([fam], { db: stubPerfDb(rows, newest), rules: RULES, coded: CODED, today: TODAY, nameCopies })).get(fam.key) || { creatives: [], insights_last_day: newest };

const fam = (key, name, is_core = false, category = 'TEES') => ({ key, name, category, is_core, codes: [key], style_codes: [`${key}BLK`, `${key}WHI`] });
const F_TEE = fam('W26AA001', 'Box Fit Tee', true);
const F_HOOD = fam('W26BB002', 'Heavy Hood');
const F_ZERO = fam('W26CC003', 'Old Short');
const F_STALE = fam('W26DD004', 'Track Pant');
const F_LOW = fam('W26EE005', 'Low Stock Tee');
const F_GWP = fam('W26FF006', 'Accent Beach Towel', false, 'GWP');

const teeAds = [
  ad('t1', 'W26AA001', { concept: 'ITW', media: 'video', name: 'ITW video' }),                       // alias -> In the Wild
  ad('t2', 'W26AA001', { concept: 'CONCRETE FLAT LAY', media: 'image', name: 'Concrete static' }),   // alias -> Concrete Flatlay (image)
  ad('t3', 'W26AA001', { concept: 'CONCRETE FLAT LAY', media: 'video', name: 'Concrete video' }),    // a Concrete Flatlay VIDEO is Concrete Drop
  ad('t4', 'W26AA001', { concept: 'TALK THROUGH', media: 'video', name: 'Talk through' }),          // approved, not in the Playbook -> other concept running
  ad('t5', 'W26AA001', { media: 'video', name: 'Untagged' }),                                         // no concept recorded anywhere
  ad('t6', 'W26AA001', { concept: 'RUG DROP', media: 'video', name: 'Old rug drop', last: day(30) }), // stopped delivering: made, not running
  ad('t7', 'W26AA001', { concept: 'ITW', media: 'video', name: 'ITW video - Copy', creative: 'cr_t7' }), // a copy of t1: ONE creative
];
const hist = (a, status = 'ACTIVE') => ({ meta_ad_id: a.meta_ad_id, ad_name: a.ad_name, effective_status: status, product_code: a.product_codes[0], label: a.concept_label, media_type: a.media_type });
// ads awaiting review in Ad Matching whose top product suggestion is the product
const pend = (id, code, o) => ({ meta_ad_id: id, ad_name: o.name, effective_status: o.status || 'ACTIVE', meta_creative_id: o.creative || `cr_${id}`, product_code: code, label: o.label || null, media_type: o.media || null,
  suggested_concept: o.sconcept || null, suggested_media: o.smedia || null, last_day: o.last === undefined ? day(2) : o.last });
const pendingRows = [
  pend('p1', 'W26AA001', { name: 'ITW video - Copy 2' }),                                       // a copy of a creative already counted: not counted twice
  pend('p2', 'W26AA001', { name: 'Fit check new', sconcept: 'FIT CHECK', smedia: 'video' }),   // a new running ad awaiting review: counted
  pend('h1', 'W26BB002', { name: '#331_26-WK44_26-10_HEAVY HOOD_SWEATS_CLEAN_Video_Single_MARK_IN THE WILD_Product - Copy 2' }), // concept only in the name
  pend('h2', 'W26BB002', { name: 'Old hood rug drop', label: 'RUG DROP', media: 'video', status: 'PAUSED', last: day(40) }),
];

let fixture;
test.before(async () => {
  const performance = new Map([
    [F_TEE.key, await loadFam(F_TEE, teeAds)],
    [F_HOOD.key, await loadFam(F_HOOD, [])],
    [F_STALE.key, await loadFam(F_STALE, [ad('s1', 'W26DD004', { concept: 'STYLING', media: 'video', last: day(9) })])],
  ]);
  const historyRows = [...teeAds.map((a) => hist(a, a.meta_ad_id === 't6' ? 'PAUSED' : 'ACTIVE')), hist(ad('s1', 'W26DD004', { concept: 'STYLING', media: 'video' }))];
  const salesByStyle = new Map([
    ['W26AA001BLK', { qty7: 20, qty30: 70 }], ['W26AA001WHI', { qty7: 10, qty30: 50 }], ['W26BB002BLK', { qty7: 50, qty30: 200 }], ['W26DD004BLK', { qty7: 9, qty30: 40 }],
    ['W26EE005BLK', { qty7: 90, qty30: 500 }], ['W26FF006BLK', { qty7: 80, qty30: 400 }],
  ]);
  salesByStyle.window = { failed_requests: 0 };
  const amDetails = new Map([['W26AA001BLK', { imageUrl: 'https://img/tee-blk.jpg' }], ['W26AA001WHI', { imageUrl: 'https://img/tee-whi.jpg' }]]);
  const amStock = new Map([['W26AA001BLK', 5], ['W26AA001WHI', 80], ['W26BB002BLK', 100], ['W26DD004BLK', 50], ['W26EE005BLK', 10], ['W26FF006BLK', 900]]);
  const queries = [];
  const db = { query: async (sql, params) => {
    queries.push({ sql, params });
    if (/meta_ad_suggestions WHERE field = 'product'/.test(sql)) return { rows: pendingRows.filter((r) => params[0].includes(r.product_code)) };
    if (/FROM meta_ads ma/.test(sql)) return { rows: historyRows.filter((r) => params[0].includes(r.product_code)) };
    if (/MAX\(insight_date\)/.test(sql)) return { rows: [{ d: day(1) }] };
    return { rows: [] };
  } };
  const deps = { db, today: TODAY, am: { amConfigured: true, amDetails, amStock }, salesByStyle, settings: {}, families: [F_TEE, F_HOOD, F_ZERO, F_STALE, F_LOW, F_GWP], benchmarks: { rules: RULES, coded: CODED }, performance, resolve, playbookRows: PLAYBOOK };
  fixture = { view: await bsc.loadBestSellerConcepts({ deps }), deps, queries };
});
const rowOf = (k) => fixture.view.rows.find((r) => r.key === k);

test('rows: top SHOOTABLE sellers by 30-day units, Core or not; no sales, gifts and low stock left out; low stock counted and named', () => {
  const { view } = fixture;
  assert.equal(view.available, true);
  assert.deepEqual(view.rows.map((r) => [r.rank, r.name, r.units30, r.stock]), [[1, 'Heavy Hood', 200, 100], [2, 'Box Fit Tee', 120, 85], [3, 'Track Pant', 40, 50]]);
  assert.equal(view.summary.min_stock, 40, "Planning's own shootable minimum");
  assert.deepEqual(view.summary.hidden, [{ name: 'Low Stock Tee', units30: 500, stock: 10 }], 'the sold-out best seller is named, not silently dropped');
  assert.ok(!view.rows.some((r) => r.name === 'Accent Beach Towel') && !view.summary.hidden.some((h) => h.name === 'Accent Beach Towel'), 'gift with purchase is not a best seller to make content for');
  assert.equal(rowOf(F_TEE.key).image_url, 'https://img/tee-whi.jpg', "the best-stocked colourway's picture");
});

test('what it has: running Playbook concepts, other concepts running, made but not running, never tried; copies count once', () => {
  const tee = rowOf(F_TEE.key);
  assert.equal(tee.live, 6, 'ITW (copies as one), concrete static, concrete video, talk through, untagged, and the new fit check awaiting review');
  assert.equal(tee.pending_live, 1, 'the awaiting-review copy of the ITW creative is not counted again');
  assert.deepEqual(tee.concepts.map((c) => [c.name, c.state]), [['In the Wild', 'live'], ['Concrete Flatlay', 'live'], ['Concrete Drop', 'live'], ['Rug Drop', 'made_not_active'], ['Styling', 'not_made']]);
  assert.deepEqual(tee.have, ['In the Wild', 'Concrete Flatlay', 'Concrete Drop']);
  assert.deepEqual(tee.other_live, [{ name: 'Talk Through', count: 1 }, { name: 'Fit Check', count: 1 }]);
  assert.deepEqual(tee.concepts.find((c) => c.name === 'Rug Drop').examples, ['Old rug drop'], 'the paused ad is named, so the team can find it');
  assert.equal(tee.unclassified_ads, 1); assert.equal(tee.matched_ads, 9);
  assert.equal(tee.advice, 'Selling well (120 in 30 days) but never tried Styling on it (worth making), and Rug Drop isn\'t running (worth bringing back).');
});

test('awaiting review: a running ad Ad Matching has not confirmed yet still counts as active, and its concept can come from the ad name', () => {
  const hood = rowOf(F_HOOD.key);
  assert.equal(hood.live, 1, 'not 0: the ad is running, only its match is unconfirmed');
  assert.equal(hood.pending_live, 1);
  assert.equal(hood.concepts.find((c) => c.name === 'In the Wild').state, 'live', 'IN THE WILD read from the concept slot of the name');
  assert.equal(hood.concepts.find((c) => c.name === 'Rug Drop').state, 'made_not_active', 'a paused ad awaiting review still shows it was made');
  assert.deepEqual(hood.not_made, ['Concrete Flatlay', 'Concrete Drop', 'Styling']);
  assert.match(hood.advice, /never tried Concrete Flatlay, Concrete Drop or Styling on it \(worth making\), and Rug Drop isn't running \(worth bringing back\)\.$/);
});

test('a product whose only ad stopped delivering has 0 active ads and that concept made but not running', () => {
  const stale = rowOf(F_STALE.key);
  assert.equal(stale.live, 0);
  assert.equal(stale.concepts.find((c) => c.name === 'Styling').state, 'made_not_active');
  assert.equal(stale.not_made.length, 4);
});

test('Meta delivery too old to judge: no active count, nothing called "not running", "never tried" still shown', async () => {
  const v = await bsc.loadBestSellerConcepts({ deps: { ...fixture.deps, insightsLastDay: day(9) } });
  const tee = v.rows.find((r) => r.key === F_TEE.key);
  assert.equal(tee.live, null); assert.equal(tee.pending_live, 0); assert.deepEqual(tee.made_not_active, []);
  assert.equal(tee.concepts.find((c) => c.name === 'Rug Drop').state, 'made');
  assert.equal(tee.concepts.find((c) => c.name === 'In the Wild').state, 'made');
  assert.deepEqual(tee.not_made, ['Styling']);
});

test('summary', () => {
  assert.deepEqual(fixture.view.summary, {
    products: 3, with_not_made: 3, with_inactive: 3, with_alerts: 3, all_live: 0, no_live_ads: 1, live_unknown: 0,
    hidden_low_stock: 1, hidden: [{ name: 'Low Stock Tee', units30: 500, stock: 10 }], min_stock: 40,
  });
});

test('the limit keeps only the top N shootable sellers; the queries are read-only, read every matched ad, and only the TOP product suggestion of an ad awaiting review', async () => {
  const top1 = await bsc.loadBestSellerConcepts({ deps: fixture.deps, limit: 1 });
  assert.deepEqual(top1.rows.map((r) => r.name), ['Heavy Hood']);
  const histQ = fixture.queries.find((x) => /FROM meta_ads ma/.test(x.sql) && /meta_ad_products/.test(x.sql));
  assert.match(histQ.sql, /match_status IN \('confirmed', 'auto_matched'\)/); assert.doesNotMatch(histQ.sql, /effective_status\s*=/, 'paused ads count as made');
  const pendQ = fixture.queries.find((x) => /meta_ad_suggestions WHERE field = 'product'/.test(x.sql));
  assert.match(pendQ.sql, /DISTINCT ON \(meta_ad_id\)[\s\S]*ORDER BY meta_ad_id, confidence DESC/, 'only the strongest product suggestion');
  assert.match(pendQ.sql, /match_status IN \('unmatched', 'suggested'\)/);
  for (const q of fixture.queries) assert.doesNotMatch(q.sql, /\b(INSERT|UPDATE|DELETE)\b/, 'read-only');
});

test('concept from a current-format ad name; media from the name; a Concrete Flatlay video is Concrete Drop; older layouts are not guessed', () => {
  assert.equal(bsc.conceptFromName('#331_26-WK44_26-10_AMBASSADOR 1/4 ZIP_SWEATS_COMFORT_Video_Single_JAMES_WHITE WALL TRY ON_Product - Copy 2'), 'WHITE WALL TRY ON');
  assert.equal(bsc.conceptFromName('MID SALE 58 #338_26-WK44_28-10_REPRESENT TECH TRACKSHORT_SHORTS_UNDER $35_Video_Single_*_CONCRETE FLAT LAY_Product'), 'CONCRETE FLAT LAY');
  assert.equal(bsc.conceptFromName('#283_26-WK15_08-04_MANTRA_BOX FIT TEES_RUG DROP_Video_Campaign_Single_Product'), null, 'old layout: not guessed');
  assert.equal(bsc.adMedia({ ad_name: '#300_26-WK20_X_Y_*_Video_Single_*_CONCRETE FLAT LAY_Product' }), 'video');
  assert.equal(bsc.rowConcept({ ad_name: '#300_26-WK20_X_Y_*_Video_Single_*_CONCRETE FLAT LAY_Product' }, resolve), 'CONCRETE DROP');
  assert.equal(bsc.rowConcept({ ad_name: '#300_26-WK20_X_Y_*_Image_Single_*_CONCRETE FLAT LAY_Product' }, resolve), 'CONCRETE FLATLAY');
  assert.equal(bsc.rowConcept({ ad_name: 'x', label: null, suggested_concept: 'ITW' }, resolve), 'IN THE WILD', 'Ad Matching suggestion used when nothing is confirmed');
});

test("a creative's concept: most common approved concept across its ads; unlisted text is no concept; falls back to the creative's own label", () => {
  const cls = (pairs) => new Map(pairs.map(([id, label, media]) => [id, { label, media_type: media }]));
  const c = (ids, extra = {}) => ({ ads: ids.map((id) => ({ id })), ...extra });
  assert.equal(bsc.creativeConcept(c(['a', 'b', 'c']), cls([['a', 'STYLING', 'video'], ['b', 'RUG DROP', 'video'], ['c', 'RUG DROP TRY ON', 'video']]), resolve).concept, 'RUG DROP');
  assert.equal(bsc.creativeConcept(c(['a']), cls([['a', 'SOMETHING MADE UP', 'video']]), resolve).concept, null);
  assert.equal(bsc.creativeConcept(c(['a']), cls([['a', 'CONCRETE FLAT LAY VIDEO', 'video']]), resolve).concept, 'CONCRETE DROP');
  assert.equal(bsc.creativeConcept(c(['x'], { concept: 'ITW', media: 'video' }), new Map(), resolve).concept, 'IN THE WILD');
});

test('a Playbook entry whose name is not an approved concept never raises an alert', () => {
  const cols = bsc.columnsFrom([...PLAYBOOK, { id: 99, name: 'Sock Puppet Theatre', default_format: 'video' }], resolve);
  assert.equal(cols.find((c) => c.id === 99).concept, null);
  const view = bsc.buildMatrix({ families: [F_HOOD], salesOf: () => ({ available: true, units30: 5, units7: 1 }), perfByFamily: new Map(), resolve,
    playbookRows: [...PLAYBOOK, { id: 99, name: 'Sock Puppet Theatre' }], summarize: require('../src/lib/creativeRecency').summarize, today: TODAY, cfg: CFG });
  assert.ok(!view.rows[0].not_made.includes('Sock Puppet Theatre'));
});

test('unavailable, never guessed: no sales or no stock yet means no view (a cold sales crawl is never started from a page)', async () => {
  assert.match((await bsc.loadBestSellerConcepts({ deps: { ...fixture.deps, salesByStyle: null } })).reason, /sales are still loading/);
  assert.match((await bsc.loadBestSellerConcepts({ deps: { ...fixture.deps, am: { ...fixture.deps.am, amStock: null } } })).reason, /stock has not loaded/);
  assert.match(read('src/lib/bestSellerConcepts.js'), /getAmCacheStatus\(\)\.sales\.hasData \? await apparelmagic\.getSalesByStyle\(\) : null/);
});

// ── the page ──
const html = read('public/index.html'); const pl = read('public/planning.js'); const css = read('public/styles.css');
const fnSrc = (src, name) => { const i = src.indexOf(`function ${name}(`); return src.slice(i, src.indexOf('\n}\n', i) + 2); };
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const render = new Function('plEsc', 'plNum', 'plThumb', 'PL_NOIMG', `${fnSrc(pl, 'plBestSellersHtml')}; return plBestSellersHtml;`)(
  (v) => esc(v === null || v === undefined ? '' : v), (v) => Number(v || 0).toLocaleString('en-AU'), (u) => (u ? `<img src="${u}">` : ''), '<svg></svg>');

test('page: a third Core tab "Best Sellers" with its own hidden panel, loaded the first time it is opened', () => {
  assert.match(html, /data-core-tab="opportunities"[\s\S]*data-core-tab="catalogue"[\s\S]*data-core-tab="bestsellers"/);
  assert.match(html, /<div class="core-bestsellers-panel" id="core-view-bestsellers" role="tabpanel"[^>]*\bhidden\b/);
  assert.match(pl, /const PL_CORE_TABS = \['opportunities', 'catalogue', 'bestsellers'\];/);
  const apply = fnSrc(pl, 'plApplyCoreTab');
  assert.match(apply, /bsp\.hidden = tab !== 'bestsellers'/);
  assert.match(apply, /if \(tab === 'bestsellers' && !state\.bestSellers && !state\.bestSellersLoading\) plLoadBestSellers\(\);/);
  assert.match(apply, /bs\.summary\.with_alerts/, 'the tab count is the number of best sellers with an alert');
  assert.match(fnSrc(pl, 'plLoadBestSellers'), /api\(`\/opportunities\/best-sellers/);
  assert.match(css, /\.core-bestsellers-panel\[hidden\]\{display:none;\}/);
});

test('page: one line per product: what to do, what is running, never tried, made but not running; awaiting review, stock, hidden best sellers', () => {
  const out = render(fixture.view);
  assert.doesNotMatch(out, /<table/, 'a list, not a table');
  assert.match(out, /Of your top 3 sellers with stock to shoot, <b>3<\/b> have a winning concept we've never tried, and <b>3<\/b> have one that isn't running\./);
  assert.match(out, /1 other best seller is hidden: sold out or under 40 in stock, so no new content can be shot\./);
  assert.match(out, /title="Low Stock Tee: 10 in stock, 500 sold in 30 days"/);
  assert.match(out, /<p class="bsa-advice">Selling well \(120 in 30 days\) but never tried Styling on it \(worth making\), and Rug Drop isn't running \(worth bringing back\)\.<\/p>/);
  assert.match(out, /<span class="bsa-tag bsa-tag-green">Running<\/span><span class="bsa-chip bsa-chip-green"[^>]*>In the Wild<\/span>/);
  assert.match(out, /<span class="bsa-chip bsa-chip-grey">Talk Through<\/span>/, 'other concepts running are shown too');
  assert.match(out, /<span class="bsa-tag bsa-tag-red">Never tried<\/span><span class="bsa-chip bsa-chip-red">Styling<\/span>/);
  assert.match(out, /<span class="bsa-tag bsa-tag-amber">Made, not running<\/span><span class="bsa-chip bsa-chip-amber" title="Old rug drop">Rug Drop<\/span>/);
  assert.match(out, /incl\. 1 awaiting review/);
  assert.match(out, /120 sold in 30 days · 85 in stock/);
  assert.match(out, /<b class="bsa-zero">0<\/b>/, 'a best seller with no active ads');
  const allLive = { ...rowOf(F_TEE.key), concepts: rowOf(F_TEE.key).concepts.map((c) => ({ ...c, state: 'live' })), not_made: [], made_not_active: [], advice: 'Selling well (120 in 30 days), and every winning concept is running.' };
  assert.doesNotMatch(render({ ...fixture.view, rows: [allLive] }, { onlyAlerts: true }), /Box Fit Tee/, 'the filter hides a product with nothing to act on');
  assert.match(render({ available: false, reason: 'ApparelMagic sales are still loading.' }), /ApparelMagic sales are still loading/);
});

test('route: GET /api/opportunities/best-sellers is read-only and uses the test injection like the other Planning routes', () => {
  const r = read('src/routes/opportunities.js');
  assert.match(r, /router\.get\('\/best-sellers'/);
  const block = r.slice(r.indexOf("router.get('/best-sellers'"), r.indexOf('// GET /api/opportunities/insights'));
  assert.match(block, /opportunityDeps/); assert.doesNotMatch(block, /pool\.query|INSERT|UPDATE|DELETE/);
});
