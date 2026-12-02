'use strict';
// v2.0.3: Core > Best Sellers, simplified. The top SHOOTABLE sellers by ApparelMagic online units in 30 days (Core or not, gifts left out, sold-out / nearly sold-out hidden and
// named), how many ads each has ACTIVE (active campaigns only), and a drop-down of those ads: preview, name, concept, and every campaign it sits in (linked to Ads Manager).
// The concept vocabulary and aliases are parsed from the shipped seed. No database, no network.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vocab = require('../src/lib/metaMatchingVocab');
const bsa = require('../src/lib/bestSellerAds');
const { TODAY, day } = require('./_planningFixtures');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

// the approved vocabulary and historical spellings, exactly as shipped
const seedSql = read('db/schema.sql');
const seed = seedSql.slice(seedSql.indexOf('-- Approved Ad Matching concepts'));
const approved = [...seed.matchAll(/\('concept', '((?:[^']|'')+)', '((?:[^']|'')+)', '((?:[^']|'')+)', (\d+), (\d+)\)/g)].map((m, i) => ({ name: m[1], vocab_id: i + 1, concept_type_id: null }));
const aliasBlock = seed.slice(seed.indexOf('INSERT INTO meta_matching_concept_aliases'));
const aliases = [...aliasBlock.matchAll(/\('((?:[^']|'')+)', '((?:[^']|'')+)', (NULL|'(?:[^']|'')+'), (true|false)\)/g)]
  .map((m) => ({ alias: m[1], alias_key: m[2], approved_name: m[3] === 'NULL' ? null : m[3].slice(1, -1), removed: m[4] === 'true' }));
const resolve = vocab.makeConceptResolver(approved, aliases);

const fam = (key, name, is_core = false, category = 'TEES') => ({ key, name, category, is_core, codes: [key], style_codes: [`${key}BLK`, `${key}WHI`] });
const F_TEE = fam('W26AA001', 'Box Fit Tee', true);
const F_HOOD = fam('W26BB002', 'Heavy Hood');
const F_ZERO = fam('W26CC003', 'Old Short');
const F_PANT = fam('W26DD004', 'Track Pant');
const F_LOW = fam('W26EE005', 'Low Stock Tee');
const F_GWP = fam('W26FF006', 'Accent Beach Towel', false, 'GWP');

const T081 = { meta_campaign_id: 'c081', campaign_name: '#081 | TOM | Testing + New Drops' };
const T028 = { meta_campaign_id: 'c028', campaign_name: '#028 | MOF | Testing + New Drops' };
// one ACTIVE ad row, as the loader's query returns it (the query itself keeps only ACTIVE ads in ACTIVE campaigns)
const row = (id, code, o) => ({
  meta_ad_id: id, ad_name: o.name, meta_creative_id: o.creative || `cr_${id}`, created_time: `${o.created}T00:00:00Z`, product_code: code, awaiting_review: !!o.awaiting,
  meta_campaign_id: (o.camp || {}).meta_campaign_id || null, campaign_name: (o.camp || {}).campaign_name || null, last_day: o.last === undefined ? day(1) : o.last,
  label: o.label || null, media_type: o.media || null, suggested_concept: o.sconcept || null, suggested_media: o.smedia || null,
});
const adRows = [
  row('1001', 'W26AA001', { name: 'ITW video', camp: T081, created: day(20), label: 'ITW', media: 'video' }),
  row('1002', 'W26AA001', { name: 'ITW video - Copy', camp: T028, created: day(19), label: 'ITW', media: 'video' }),       // the same ad copied into MOF: ONE ad, two campaigns
  row('1003', 'W26AA001', { name: 'Concrete static', creative: 'cr_shared', camp: T081, created: day(30), label: 'CONCRETE FLAT LAY', media: 'image', last: day(2) }),
  row('1006', 'W26AA001', { name: 'Concrete static v2', creative: 'cr_shared', camp: T028, created: day(5), awaiting: true }),  // the same creative re-used, awaiting review
  row('1004', 'W26AA001', { name: '#331_26-WK44_26-10_BOX FIT TEE_TEES_CLEAN_Video_Single_MARK_CONCRETE FLAT LAY_Product', camp: T028, created: day(25), last: day(20) }), // concept from the name; no spend lately
  row('1005', 'W26AA001', { name: 'Fit check new', camp: T081, created: day(3), awaiting: true, sconcept: 'FIT CHECK', smedia: 'video' }),
  row('1005', 'W26AA001', { name: 'Fit check new', camp: T081, created: day(3), awaiting: true, sconcept: 'FIT CHECK', smedia: 'video' }), // the same row twice: counted once
  row('2001', 'W26BB002', { name: 'Hood ITW', created: day(4), awaiting: true, label: 'IN THE WILD', media: 'video' }),      // campaign not synced into the app yet
];

let fixture;
test.before(async () => {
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
    if (/FROM meta_ads ma/.test(sql)) return { rows: adRows.filter((r) => params[0].includes(r.product_code)) };
    if (/MAX\(insight_date\)/.test(sql)) return { rows: [{ d: day(1) }] };
    if (/meta_sync_runs/.test(sql)) return { rows: [{ t: '2026-10-12T01:00:00Z' }] };
    if (/meta_account_settings/.test(sql)) return { rows: [{ meta_ad_account_id: 'act_1234567890' }] };
    return { rows: [] };
  } };
  const deps = { db, today: TODAY, am: { amConfigured: true, amDetails, amStock }, salesByStyle, settings: {}, families: [F_TEE, F_HOOD, F_ZERO, F_PANT, F_LOW, F_GWP], resolve };
  fixture = { view: await bsa.loadBestSellerAds({ deps }), deps, queries };
});
const rowOf = (k) => fixture.view.rows.find((r) => r.key === k);

test('rows: top SHOOTABLE sellers by 30-day units, Core or not; no sales, gifts and low stock left out; low stock counted and named', () => {
  const { view } = fixture;
  assert.equal(view.available, true);
  assert.deepEqual(view.rows.map((r) => [r.rank, r.name, r.units30, r.stock, r.active]), [[1, 'Heavy Hood', 200, 100, 1], [2, 'Box Fit Tee', 120, 85, 4], [3, 'Track Pant', 40, 50, 0]]);
  assert.deepEqual(view.summary, { products: 3, no_active: 1, active_ads: 5, hidden_low_stock: 1, hidden: [{ name: 'Low Stock Tee', units30: 500, stock: 10 }], min_stock: 40 });
  assert.ok(!view.rows.some((r) => r.name === 'Accent Beach Towel'), 'gift with purchase is not a best seller to make content for');
  assert.equal(rowOf(F_TEE.key).image_url, 'https://img/tee-whi.jpg', "the best-stocked colourway's picture");
  assert.equal(view.status_as_of, '2026-10-12T01:00:00.000Z', 'when Meta statuses were last synced, so the count can be trusted');
});

test('the drop-down: one entry per ad (copies and re-used creatives folded), newest first, with every campaign it is in linked to that ad in Ads Manager', () => {
  const tee = rowOf(F_TEE.key);
  assert.deepEqual(tee.ads.map((a) => a.name), ['Fit check new', 'ITW video', '#331_26-WK44_26-10_BOX FIT TEE_TEES_CLEAN_Video_Single_MARK_CONCRETE FLAT LAY_Product', 'Concrete static']);
  const itw = tee.ads.find((a) => a.name === 'ITW video');
  assert.equal(itw.ad_id, '1001', 'preview opens the original, not the copy');
  assert.deepEqual(itw.campaigns, [
    { name: '#028 | MOF | Testing + New Drops', campaign_id: 'c028', ad_id: '1002', url: 'https://adsmanager.facebook.com/adsmanager/manage/ads?act=1234567890&selected_ad_ids=1002' },
    { name: '#081 | TOM | Testing + New Drops', campaign_id: 'c081', ad_id: '1001', url: 'https://adsmanager.facebook.com/adsmanager/manage/ads?act=1234567890&selected_ad_ids=1001' },
  ]);
  const concrete = tee.ads.find((a) => a.name === 'Concrete static');
  assert.equal(concrete.campaigns.length, 2, 'the same creative in two campaigns is one ad');
  assert.equal(concrete.awaiting_review, false, 'confirmed for the product through its original');
  assert.deepEqual(tee.ads.map((a) => a.concept), ['Fit Check', 'In the Wild', 'Concrete Drop', 'Concrete Flatlay'], 'a Concrete Flatlay video is Concrete Drop; concept read from the name when none is recorded');
  assert.equal(tee.awaiting_review, 1); assert.equal(tee.not_spending, 1);
  assert.equal(tee.ads.find((a) => a.ad_id === '1004').spending, false, 'active on Meta but nothing delivered in 7 days');
});

test('awaiting review counts: a running ad not yet confirmed in Ad Matching still counts as active; a campaign the app has not synced is shown as such', () => {
  const hood = rowOf(F_HOOD.key);
  assert.equal(hood.active, 1); assert.equal(hood.awaiting_review, 1);
  assert.equal(hood.ads[0].awaiting_review, true);
  assert.equal(hood.ads[0].campaigns[0].name, null);
  assert.equal(rowOf(F_PANT.key).active, 0); assert.deepEqual(rowOf(F_PANT.key).ads, []);
});

test('Meta delivery too old to judge spend: nothing is called "not spending"', async () => {
  const v = await bsa.loadBestSellerAds({ deps: { ...fixture.deps, insightsLastDay: day(9) } });
  const tee = v.rows.find((r) => r.key === F_TEE.key);
  assert.equal(tee.active, 4); assert.equal(tee.not_spending, 0);
  assert.ok(tee.ads.every((a) => a.spending === null));
});

test('the query: only ACTIVE ads in ACTIVE campaigns, matched or the TOP product suggestion of an ad awaiting review, no Dynamic Product Ads; read-only', async () => {
  const q = fixture.queries.find((x) => /FROM meta_ads ma/.test(x.sql));
  assert.match(q.sql, /WHERE a\.effective_status = 'ACTIVE' AND \(mc\.effective_status IS NULL OR mc\.effective_status = 'ACTIVE'\)/);
  assert.match(q.sql, /match_status IN \('confirmed', 'auto_matched'\)/);
  assert.match(q.sql, /match_status IN \('unmatched', 'suggested'\)/);
  assert.match(q.sql, /DISTINCT ON \(meta_ad_id\)[\s\S]*ORDER BY meta_ad_id, confidence DESC/, 'only the strongest product suggestion');
  assert.match(q.sql, /LEFT JOIN meta_campaigns mc/);
  assert.match(q.sql, /NOT COALESCE\(\(COALESCE\(UPPER\(mc\.objective\)/, 'Dynamic Product Ads left out');
  assert.deepEqual(q.params[0].sort(), ['W26AA001', 'W26BB002', 'W26DD004'], 'Meta is read for the shown products only');
  for (const x of fixture.queries) assert.doesNotMatch(x.sql, /\b(INSERT|UPDATE|DELETE)\b/, 'read-only');
  const top1 = await bsa.loadBestSellerAds({ deps: fixture.deps, limit: 1 });
  assert.deepEqual(top1.rows.map((r) => r.name), ['Heavy Hood']);
});

test('helpers: concept from a current-format name, the video rule, Ads Manager links only with real ids', () => {
  assert.equal(bsa.conceptFromName('#331_26-WK44_26-10_AMBASSADOR 1/4 ZIP_SWEATS_COMFORT_Video_Single_JAMES_WHITE WALL TRY ON_Product - Copy 2'), 'WHITE WALL TRY ON');
  assert.equal(bsa.conceptFromName('MID SALE 58 #338_26-WK44_28-10_REPRESENT TECH TRACKSHORT_SHORTS_UNDER $35_Video_Single_*_CONCRETE FLAT LAY_Product'), 'CONCRETE FLAT LAY');
  assert.equal(bsa.conceptFromName('#283_26-WK15_08-04_MANTRA_BOX FIT TEES_RUG DROP_Video_Campaign_Single_Product'), null, 'old layout: not guessed');
  assert.equal(bsa.rowConcept({ ad_name: '#300_26-WK20_X_Y_*_Image_Single_*_CONCRETE FLAT LAY_Product' }, resolve), 'CONCRETE FLATLAY');
  assert.equal(bsa.rowConcept({ ad_name: '#300_26-WK20_X_Y_*_Video_Single_*_CONCRETE FLAT LAY_Product' }, resolve), 'CONCRETE DROP');
  assert.equal(bsa.adsManagerUrl(null, '1001'), null);
  assert.equal(bsa.adsManagerUrl('act_1', 'x"><script>'), null);
});

test('unavailable, never guessed: no sales or no stock yet means no view (a cold sales crawl is never started from a page)', async () => {
  assert.match((await bsa.loadBestSellerAds({ deps: { ...fixture.deps, salesByStyle: null } })).reason, /sales are still loading/);
  assert.match((await bsa.loadBestSellerAds({ deps: { ...fixture.deps, am: { ...fixture.deps.am, amStock: null } } })).reason, /stock has not loaded/);
  assert.match(read('src/lib/bestSellerAds.js'), /getAmCacheStatus\(\)\.sales\.hasData \? await apparelmagic\.getSalesByStyle\(\) : null/);
});

// ── the page ──
const html = read('public/index.html'); const pl = read('public/planning.js'); const css = read('public/styles.css');
const fnSrc = (src, name) => { const i = src.indexOf(`function ${name}(`); return src.slice(i, src.indexOf('\n}\n', i) + 2); };
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const render = new Function('plEsc', 'plNum', 'plThumb', 'PL_NOIMG', 'ccThumbHtml', `${fnSrc(pl, 'plBestSellerAdHtml')}; ${fnSrc(pl, 'plBestSellersHtml')}; return plBestSellersHtml;`)(
  (v) => esc(v === null || v === undefined ? '' : v), (v) => Number(v || 0).toLocaleString('en-AU'), (u) => (u ? `<img src="${u}">` : ''), '<svg></svg>',
  (id) => `<button class="cc-thumb" data-cc-open="${id}" data-thumb-ad="${id}"></button>`);

test('page: a third Core tab "Best Sellers", loaded the first time it is opened; the tab count is best sellers with no active ads', () => {
  assert.match(html, /data-core-tab="opportunities"[\s\S]*data-core-tab="catalogue"[\s\S]*data-core-tab="bestsellers"/);
  assert.match(html, /<div class="core-bestsellers-panel" id="core-view-bestsellers" role="tabpanel"[^>]*\bhidden\b/);
  assert.doesNotMatch(html, /bsc-only-alerts/); assert.doesNotMatch(pl, /bsc-only-alerts/);
  const apply = fnSrc(pl, 'plApplyCoreTab');
  assert.match(apply, /bsp\.hidden = tab !== 'bestsellers'/);
  assert.match(apply, /if \(tab === 'bestsellers' && !state\.bestSellers && !state\.bestSellersLoading\) plLoadBestSellers\(\);/);
  assert.match(apply, /bs\.summary\.no_active/);
  assert.match(fnSrc(pl, 'plLoadBestSellers'), /api\(`\/opportunities\/best-sellers/);
  assert.match(css, /\.core-bestsellers-panel\[hidden\]\{display:none;\}/);
  assert.match(pl, /addEventListener\('toggle', [\s\S]{0,200}ccHydrateThumbs\(el\)[\s\S]{0,20}, true\);/, 'previews load only for the product that is opened');
});

test('page: one line per product with its active-ad count; opening it lists each ad with a preview, its concept and its campaigns', () => {
  const out = render(fixture.view);
  assert.doesNotMatch(out, /<table|Never tried|Made, not running/, 'no table and no concept alerts');
  assert.match(out, /Your top 3 sellers with stock to shoot have <b>5<\/b> active ads between them\. <b class="bsa-zero">1<\/b> has no active ads\./);
  assert.match(out, /1 other best seller is hidden: sold out or under 40 in stock, so no new content can be shot\./);
  assert.match(out, /<details class="bsa-row"><summary><span class="bsa-rank">2<\/span>[\s\S]*?Box Fit Tee[\s\S]*?120 sold in 30 days · 85 in stock[\s\S]*?<b>4<\/b><small>active ads<\/small><small class="bsa-pending">incl\. 1 awaiting review<\/small><small class="bsa-idle">1 not spending<\/small>/);
  assert.match(out, /<button class="cc-thumb" data-cc-open="1001" data-thumb-ad="1001"><\/button><div class="bsa-ad-main"><button type="button" class="bsa-ad-name" data-cc-open="1001"[^>]*>ITW video<\/button>/);
  assert.match(out, /<a class="bsa-camp" href="https:\/\/adsmanager\.facebook\.com\/adsmanager\/manage\/ads\?act=1234567890&amp;selected_ad_ids=1002" target="_blank" rel="noopener noreferrer"[^>]*>#028 \| MOF \| Testing \+ New Drops/);
  assert.match(out, /<span class="bsa-tag-concept">Concrete Drop<\/span>/);
  assert.match(out, /Awaiting review<\/span>/); assert.match(out, /No spend in 7 days<\/span>/);
  assert.match(out, /Campaign not synced yet/);
  assert.match(out, /<div class="bsa-row bsa-row-none">[\s\S]*?Track Pant[\s\S]*?<b class="bsa-zero">0<\/b>[\s\S]*?None in an active campaign/);
  assert.match(out, /Ad status from Meta as of/);
  assert.match(render({ available: false, reason: 'ApparelMagic sales are still loading.' }), /ApparelMagic sales are still loading/);
});

test('route: GET /api/opportunities/best-sellers serves this view, read-only, with the test injection like the other Planning routes', () => {
  const r = read('src/routes/opportunities.js');
  const block = r.slice(r.indexOf("router.get('/best-sellers'"), r.indexOf('// GET /api/opportunities/insights'));
  assert.match(block, /require\('\.\.\/lib\/bestSellerAds'\)\.loadBestSellerAds/);
  assert.match(block, /opportunityDeps/); assert.doesNotMatch(block, /pool\.query|INSERT|UPDATE|DELETE/);
});
