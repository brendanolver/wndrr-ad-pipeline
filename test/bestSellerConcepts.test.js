'use strict';
// v2.0.0: Core > Best Sellers. The top products by ApparelMagic online units in 30 days (Core or not) x the active Creative Playbook concepts, counting unique LIVE creatives.
// Creatives are built by the REAL grouping code (productAdPerformance over a stubbed database) and "live" is creativeRecency.summarize, so the counts share Planning's identity.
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

const fam = (key, name, is_core = false) => ({ key, name, category: 'TEES', is_core, codes: [key], style_codes: [`${key}BLK`, `${key}WHI`] });
const F_TEE = fam('W26AA001', 'Box Fit Tee', true);
const F_HOOD = fam('W26BB002', 'Heavy Hood');
const F_ZERO = fam('W26CC003', 'Old Short');
const F_STALE = fam('W26DD004', 'Track Pant');

const teeAds = [
  ad('t1', 'W26AA001', { concept: 'ITW', media: 'video', name: 'ITW video' }),                       // alias -> In the Wild
  ad('t2', 'W26AA001', { concept: 'CONCRETE FLAT LAY', media: 'image', name: 'Concrete static' }),   // alias -> Concrete Flatlay (image)
  ad('t3', 'W26AA001', { concept: 'CONCRETE FLAT LAY', media: 'video', name: 'Concrete video' }),    // a Concrete Flatlay VIDEO is Concrete Drop
  ad('t4', 'W26AA001', { concept: 'TALK THROUGH', media: 'video', name: 'Talk through' }),          // approved, not in the Playbook -> Other
  ad('t5', 'W26AA001', { media: 'video', name: 'Untagged' }),                                         // no concept recorded
  ad('t6', 'W26AA001', { concept: 'RUG DROP', media: 'video', name: 'Old rug drop', last: day(30) }), // stopped delivering: not live
  ad('t7', 'W26AA001', { concept: 'ITW', media: 'video', name: 'ITW video - Copy', creative: 'cr_t7' }), // a copy of t1: ONE creative
];

let fixture;
test.before(async () => {
  const performance = new Map([
    [F_TEE.key, await loadFam(F_TEE, teeAds)],
    [F_HOOD.key, await loadFam(F_HOOD, [])],
    [F_STALE.key, await loadFam(F_STALE, [ad('s1', 'W26DD004', { concept: 'STYLING', media: 'video', last: day(9) })], day(9))], // newest stored delivery 9 days old
  ]);
  const hist = (a, status = 'ACTIVE') => ({ meta_ad_id: a.meta_ad_id, ad_name: a.ad_name, effective_status: status, product_code: a.product_codes[0], label: a.concept_label, media_type: a.media_type });
  const historyRows = [...teeAds.map((a) => hist(a, a.meta_ad_id === 't6' ? 'PAUSED' : 'ACTIVE')), hist(ad('s1', 'W26DD004', { concept: 'STYLING', media: 'video' }))];
  const salesByStyle = new Map([
    ['W26AA001BLK', { qty7: 20, qty30: 70 }], ['W26AA001WHI', { qty7: 10, qty30: 50 }],
    ['W26BB002BLK', { qty7: 50, qty30: 200 }],
    ['W26DD004BLK', { qty7: 9, qty30: 40 }],
  ]);
  salesByStyle.window = { failed_requests: 0 };
  const amDetails = new Map([['W26AA001BLK', { imageUrl: 'https://img/tee-blk.jpg' }], ['W26AA001WHI', { imageUrl: 'https://img/tee-whi.jpg' }]]);
  const amStock = new Map([['W26AA001BLK', 5], ['W26AA001WHI', 80]]);
  const queries = [];
  const db = { query: async (sql, params) => { queries.push({ sql, params }); return /FROM meta_ads ma/.test(sql) ? { rows: historyRows.filter((r) => params[0].includes(r.product_code)) } : { rows: [] }; } };
  const deps = { db, today: TODAY, am: { amConfigured: true, amDetails, amStock }, salesByStyle, settings: {}, families: [F_TEE, F_HOOD, F_ZERO, F_STALE], benchmarks: { rules: RULES, coded: CODED }, performance, resolve, playbookRows: PLAYBOOK };
  fixture = { view: await bsc.loadBestSellerConcepts({ deps }), deps, queries };
});

test('rows: top products by 30-day online units, Core or not; products with no sales are left out', () => {
  const { view } = fixture;
  assert.equal(view.available, true);
  assert.deepEqual(view.rows.map((r) => [r.rank, r.name, r.units30]), [[1, 'Heavy Hood', 200], [2, 'Box Fit Tee', 120], [3, 'Track Pant', 40]]);
  assert.equal(view.rows[1].is_core, true); assert.equal(view.rows[0].is_core, false, 'a non-Core best seller is included');
  assert.equal(view.rows[1].image_url, 'https://img/tee-whi.jpg', 'the best-stocked colourway\'s picture');
  assert.deepEqual(view.columns.map((c) => [c.name, c.concept]), [['In the Wild', 'IN THE WILD'], ['Concrete Flatlay', 'CONCRETE FLATLAY'], ['Concrete Drop', 'CONCRETE DROP'], ['Rug Drop', 'RUG DROP'], ['Styling', 'STYLING']]);
});

test('per concept: live, made but not active, or never made; a Concrete Flatlay video is Concrete Drop; copies count once', () => {
  const tee = fixture.view.rows.find((r) => r.key === F_TEE.key);
  assert.equal(tee.live, 5, 'ITW (its copy counted once), concrete static, concrete video, talk through, untagged');
  assert.deepEqual(tee.concepts.map((c) => [c.name, c.state]), [['In the Wild', 'live'], ['Concrete Flatlay', 'live'], ['Concrete Drop', 'live'], ['Rug Drop', 'made_not_active'], ['Styling', 'not_made']]);
  assert.deepEqual(tee.not_made, ['Styling']); assert.deepEqual(tee.made_not_active, ['Rug Drop']);
  assert.deepEqual(tee.concepts.find((c) => c.name === 'Rug Drop').examples, ['Old rug drop'], 'the paused ad is named, so the team can find it');
  assert.equal(tee.unclassified_ads, 1, 'the untagged ad is counted as having no concept recorded'); assert.equal(tee.matched_ads, 7);
});

test('a best seller with no ads has every concept never made; one whose Meta delivery is too old shows what was made without calling it "not active"', () => {
  const hood = fixture.view.rows.find((r) => r.key === F_HOOD.key);
  assert.equal(hood.live, 0); assert.deepEqual(hood.not_made, PLAYBOOK.map((p) => p.name)); assert.deepEqual(hood.made_not_active, []);
  const stale = fixture.view.rows.find((r) => r.key === F_STALE.key);
  assert.equal(stale.live, null); assert.equal(stale.live_unknown, true);
  assert.equal(stale.concepts.find((c) => c.name === 'Styling').state, 'made');
  assert.deepEqual(stale.made_not_active, []); assert.equal(stale.not_made.length, 4, 'never made does not depend on delivery being fresh');
});

test('summary', () => {
  assert.deepEqual(fixture.view.summary, { products: 3, with_not_made: 3, with_inactive: 1, with_alerts: 3, all_live: 0, no_live_ads: 1, live_unknown: 1 });
});

test('the limit keeps only the top N; one read-only query reads every matched ad (any status), catalogue and excluded ads left out', async () => {
  const top1 = await bsc.loadBestSellerConcepts({ deps: fixture.deps, limit: 1 });
  assert.deepEqual(top1.rows.map((r) => r.name), ['Heavy Hood']);
  const q = fixture.queries.find((x) => /FROM meta_ads ma/.test(x.sql));
  assert.ok(q && q.params[0].includes('W26AA001'));
  assert.match(q.sql, /match_status IN \('confirmed', 'auto_matched'\)/); assert.match(q.sql, /excluded_from_intelligence/); assert.match(q.sql, /DPA|dpmc/);
  assert.doesNotMatch(q.sql, /effective_status\s*=/, 'paused ads count as made');
  assert.doesNotMatch(q.sql, /\b(INSERT|UPDATE|DELETE)\b/, 'read-only');
});

test('a video found only from its ad name still counts as Concrete Drop', () => {
  const view = bsc.buildMatrix({ families: [F_HOOD], salesOf: () => ({ available: true, units30: 9, units7: 2 }), perfByFamily: new Map(),
    historyByFamily: new Map([[F_HOOD.key, [{ meta_ad_id: 'h1', ad_name: '#300_26-WK20_HEAVY HOOD_SWEATS_*_Video_Single_*_CONCRETE FLAT LAY_Product', effective_status: 'PAUSED', label: 'CONCRETE FLAT LAY', media_type: null }]]]),
    resolve, playbookRows: PLAYBOOK, summarize: require('../src/lib/creativeRecency').summarize, today: TODAY, cfg: CFG });
  const r = view.rows[0];
  assert.equal(r.concepts.find((c) => c.name === 'Concrete Drop').state, 'made_not_active');
  assert.equal(r.concepts.find((c) => c.name === 'Concrete Flatlay').state, 'not_made');
});

test('a creative\'s concept: most common approved concept across its ads; unlisted text is no concept; falls back to the creative\'s own label', () => {
  const cls = (pairs) => new Map(pairs.map(([id, label, media]) => [id, { label, media_type: media }]));
  const c = (ids, extra = {}) => ({ ads: ids.map((id) => ({ id })), ...extra });
  assert.equal(bsc.creativeConcept(c(['a', 'b', 'c']), cls([['a', 'STYLING', 'video'], ['b', 'RUG DROP', 'video'], ['c', 'RUG DROP TRY ON', 'video']]), resolve).concept, 'RUG DROP');
  assert.equal(bsc.creativeConcept(c(['a']), cls([['a', 'SOMETHING MADE UP', 'video']]), resolve).concept, null);
  assert.equal(bsc.creativeConcept(c(['a']), cls([['a', 'CONCRETE FLAT LAY VIDEO', 'video']]), resolve).concept, 'CONCRETE DROP', 'the historical "video" spelling still lands on Concrete Drop for a video');
  assert.equal(bsc.creativeConcept(c(['a']), cls([['a', 'CONCRETE FLATLAY', 'image']]), resolve).concept, 'CONCRETE FLATLAY');
  assert.equal(bsc.creativeConcept(c(['x'], { concept: 'ITW', media: 'video' }), new Map(), resolve).concept, 'IN THE WILD');
});

test('a Playbook entry whose name is not an approved concept never raises an alert', () => {
  const cols = bsc.columnsFrom([...PLAYBOOK, { id: 99, name: 'Sock Puppet Theatre', default_format: 'video' }], resolve);
  assert.equal(cols.find((c) => c.id === 99).concept, null);
  const view = bsc.buildMatrix({ families: [F_HOOD], salesOf: () => ({ available: true, units30: 5, units7: 1 }), perfByFamily: new Map(), classByAd: new Map(), resolve,
    playbookRows: [...PLAYBOOK, { id: 99, name: 'Sock Puppet Theatre' }], summarize: require('../src/lib/creativeRecency').summarize, today: TODAY, cfg: CFG });
  assert.ok(!view.rows[0].not_made.includes('Sock Puppet Theatre'));
  assert.ok(!view.rows[0].concepts.some((c) => c.name === 'Sock Puppet Theatre'));
});

test('unavailable, never guessed: no ApparelMagic sales yet means no view (a cold sales crawl is never started from a page)', async () => {
  const v = await bsc.loadBestSellerConcepts({ deps: { ...fixture.deps, salesByStyle: null } });
  assert.equal(v.available, false); assert.match(v.reason, /sales are still loading/);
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
  assert.match(fnSrc(pl, 'plLoadBestSellers'), /api\(`\/opportunities\/best-sellers/);
  assert.match(css, /\.core-bestsellers-panel\[hidden\]\{display:none;\}/);
});

test('page: one line per product with its active ads, then alerts only: never made, made but not active; the summary and the alerts filter', () => {
  const out = render(fixture.view);
  assert.doesNotMatch(out, /<table/, 'a list, not a table');
  assert.match(out, /Of your top 3 sellers, <b>3<\/b> have a winning concept that was never made, and <b>1<\/b> has one made but not active\. 1 has no active ads at all\./);
  assert.match(out, /<span class="bsa-tag bsa-tag-red">Never made<\/span><span class="bsa-chip bsa-chip-red">Styling<\/span>/);
  assert.match(out, /<span class="bsa-tag bsa-tag-amber">Made, not active<\/span><span class="bsa-chip bsa-chip-amber" title="Old rug drop">Rug Drop<\/span>/);
  assert.match(out, /<b>5<\/b><small>active ads<\/small>/);
  assert.match(out, /<b class="bsa-zero">0<\/b>/, 'a best seller with no active ads');
  assert.match(out, /Can't tell what's active: Meta delivery data is too old/);
  assert.match(out, /1 of its 7 matched ads has no concept recorded in Ad Matching, so "never made" may be wrong/);
  assert.match(out, /A Concrete Flatlay video counts as Concrete Drop/);
  const allLive = { ...fixture.view.rows[1], concepts: fixture.view.rows[1].concepts.map((c) => ({ ...c, state: 'live' })), not_made: [], made_not_active: [] };
  assert.match(render({ ...fixture.view, rows: [allLive] }), /All 5 winning concepts live/);
  assert.doesNotMatch(render({ ...fixture.view, rows: [allLive] }, { onlyAlerts: true }), /Box Fit Tee/, 'the filter hides a product with nothing to act on');
  assert.match(render({ available: false, reason: 'ApparelMagic sales are still loading.' }), /ApparelMagic sales are still loading/);
  assert.match(fnSrc(pl, 'plApplyCoreTab'), /bs\.summary\.with_alerts/, 'the tab count is the number of best sellers with an alert');
  assert.match(html, /id="bsc-only-alerts"> Only products with alerts/);
});

test('route: GET /api/opportunities/best-sellers is read-only and uses the test injection like the other Planning routes', () => {
  const r = read('src/routes/opportunities.js');
  assert.match(r, /router\.get\('\/best-sellers'/);
  const block = r.slice(r.indexOf("router.get('/best-sellers'"), r.indexOf('// GET /api/opportunities/insights'));
  assert.match(block, /opportunityDeps/); assert.doesNotMatch(block, /pool\.query|INSERT|UPDATE|DELETE/);
});
