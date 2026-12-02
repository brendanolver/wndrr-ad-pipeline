'use strict';
// v2.0.6: Core > Best Sellers. The top SHOOTABLE sellers by ApparelMagic online units in 30 days (Core or not, gifts left out, sold-out / nearly sold-out hidden and named), how many
// ads we have EVER made for each, and when the newest one first launched, flagged when that is longer ago than Planning's recent_creative_days ("needs fresh creative").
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

// one ad row as the loader's query returns it (any status, any age)
const row = (id, code, o) => ({
  meta_ad_id: id, ad_name: o.name, meta_creative_id: o.creative || `cr_${id}`, created_time: `${o.created}T03:00:00Z`, product_code: code, awaiting_review: !!o.awaiting,
  label: o.label || null, media_type: o.media || null, suggested_concept: o.sconcept || null, suggested_media: o.smedia || null,
});
const adRows = [
  row('1001', 'W26AA001', { name: 'ITW video', created: day(20), label: 'ITW', media: 'video' }),
  row('1002', 'W26AA001', { name: 'ITW video - Copy', created: day(19), label: 'ITW', media: 'video' }),                     // a copy: ONE ad
  row('1003', 'W26AA001', { name: 'Concrete static', creative: 'cr_shared', created: day(30), label: 'CONCRETE FLAT LAY', media: 'image' }),
  row('1006', 'W26AA001', { name: 'Concrete static v2', creative: 'cr_shared', created: day(5), awaiting: true }),              // the same creative re-used later: still launched day(30)
  row('1004', 'W26AA001', { name: '#331_26-WK44_26-10_BOX FIT TEE_TEES_CLEAN_Video_Single_MARK_CONCRETE FLAT LAY_Product', created: day(25) }), // concept from the name
  row('1005', 'W26AA001', { name: 'Fit check new', created: day(3), awaiting: true, sconcept: 'FIT CHECK', smedia: 'video' }), // the newest new ad
  row('1005', 'W26AA001', { name: 'Fit check new', created: day(3), awaiting: true, sconcept: 'FIT CHECK', smedia: 'video' }), // the same row twice: counted once
  row('2001', 'W26BB002', { name: 'Hood ITW', created: day(45), label: 'IN THE WILD', media: 'video' }),
  row('2002', 'W26BB002', { name: 'Hood ITW - Copy', created: day(2), label: 'IN THE WILD', media: 'video' }),                  // copied into a new campaign 2 days ago: NOT fresh creative
  row('2003', 'W26BB002', { name: 'Hood rug drop', created: day(300), label: 'RUG DROP', media: 'video' }),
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
    return { rows: [] };
  } };
  const deps = { db, today: TODAY, am: { amConfigured: true, amDetails, amStock }, salesByStyle, settings: {}, families: [F_TEE, F_HOOD, F_ZERO, F_PANT, F_LOW, F_GWP], resolve };
  fixture = { view: await bsa.loadBestSellerAds({ deps }), deps, queries };
});
const rowOf = (k) => fixture.view.rows.find((r) => r.key === k);

test('rows: top SHOOTABLE sellers by 30-day units, Core or not; no sales, gifts and low stock left out; low stock counted and named', () => {
  const { view } = fixture;
  assert.equal(view.available, true);
  assert.deepEqual(view.rows.map((r) => [r.rank, r.name, r.units30, r.stock]), [[1, 'Heavy Hood', 200, 100], [2, 'Box Fit Tee', 120, 85], [3, 'Track Pant', 40, 50]]);
  assert.deepEqual(view.summary, { products: 3, needs_fresh: 2, never_made: 1, fresh_days: 30, hidden_low_stock: 1, hidden: [{ name: 'Low Stock Tee', units30: 500, stock: 10 }], min_stock: 40 });
  assert.ok(!view.rows.some((r) => r.name === 'Accent Beach Towel'), 'gift with purchase is not a best seller to make content for');
  assert.equal(rowOf(F_TEE.key).image_url, 'https://img/tee-whi.jpg', "the best-stocked colourway's picture");
});

test('ads made: every ad ever, copies and re-used creatives counted once; last new ad = the newest FIRST launch', () => {
  const tee = rowOf(F_TEE.key);
  assert.equal(tee.made, 4, 'ITW (and its copy), concrete static (and its re-use), the concrete video, the fit check');
  assert.equal(tee.last_new_ad, day(3)); assert.equal(tee.days_since_new, 3); assert.equal(tee.needs_fresh, false);
  assert.equal(tee.awaiting_review, 1, 'only the fit check is wholly unconfirmed; the re-used creative is confirmed through its original');
  assert.deepEqual(tee.ads.map((a) => [a.name, a.launched, a.concept]), [
    ['Fit check new', day(3), 'Fit Check'], ['ITW video', day(20), 'In the Wild'],
    ['#331_26-WK44_26-10_BOX FIT TEE_TEES_CLEAN_Video_Single_MARK_CONCRETE FLAT LAY_Product', day(25), 'Concrete Drop'], ['Concrete static', day(30), 'Concrete Flatlay'],
  ]);
  assert.equal(tee.ads.find((a) => a.name === 'ITW video').ad_id, '1001', 'preview opens the original, not the copy');
});

test('copying an old ad into a new campaign is not fresh creative: the product still needs some', () => {
  const hood = rowOf(F_HOOD.key);
  assert.equal(hood.made, 2);
  assert.equal(hood.last_new_ad, day(45), 'the copy made 2 days ago does not count as new');
  assert.equal(hood.days_since_new, 45); assert.equal(hood.needs_fresh, true);
  const pant = rowOf(F_PANT.key);
  assert.equal(pant.made, 0); assert.equal(pant.last_new_ad, null); assert.equal(pant.needs_fresh, true);
});

test("the line follows Planning's recent_creative_days setting", async () => {
  const v = await bsa.loadBestSellerAds({ deps: { ...fixture.deps, settings: { creative_planning_config: { recent_creative_days: 60 } } } });
  assert.equal(v.summary.fresh_days, 60);
  assert.equal(v.rows.find((r) => r.key === F_HOOD.key).needs_fresh, false, '45 days is inside a 60-day line');
});

test('the list shows the newest ads; the count covers them all', () => {
  const many = Array.from({ length: 15 }, (_, i) => row(String(3000 + i), 'W26AA001', { name: `Ad number ${i}`, created: day(i + 1) }));
  const v = bsa.buildView({ families: [F_TEE], salesOf: () => ({ available: true, units30: 9 }), adsByFamily: new Map([[F_TEE.key, many]]), resolve, today: TODAY });
  assert.equal(v.rows[0].made, 15); assert.equal(v.rows[0].ads.length, bsa.ADS_SHOWN); assert.equal(v.rows[0].more_ads, 15 - bsa.ADS_SHOWN);
  assert.equal(v.rows[0].ads[0].name, 'Ad number 0', 'newest first');
});

test('the query: every matched ad of any status, plus the TOP product suggestion of an ad awaiting review; no Dynamic Product Ads; read-only', async () => {
  const q = fixture.queries.find((x) => /FROM meta_ads ma/.test(x.sql));
  assert.doesNotMatch(q.sql, /effective_status/, 'paused and old ads still count as made');
  assert.match(q.sql, /match_status IN \('confirmed', 'auto_matched'\)/);
  assert.match(q.sql, /match_status IN \('unmatched', 'suggested'\)/);
  assert.match(q.sql, /DISTINCT ON \(meta_ad_id\)[\s\S]*ORDER BY meta_ad_id, confidence DESC/, 'only the strongest product suggestion');
  assert.match(q.sql, /NOT COALESCE\(\(COALESCE\(UPPER\(mc\.objective\)/, 'Dynamic Product Ads left out');
  assert.deepEqual(q.params[0].sort(), ['W26AA001', 'W26BB002', 'W26DD004'], 'Meta is read for the shown products only');
  for (const x of fixture.queries) assert.doesNotMatch(x.sql, /\b(INSERT|UPDATE|DELETE)\b/, 'read-only');
  const top1 = await bsa.loadBestSellerAds({ deps: fixture.deps, limit: 1 });
  assert.deepEqual(top1.rows.map((r) => r.name), ['Heavy Hood']);
});

test('helpers: concept from a current-format name and the video rule', () => {
  assert.equal(bsa.conceptFromName('#331_26-WK44_26-10_AMBASSADOR 1/4 ZIP_SWEATS_COMFORT_Video_Single_JAMES_WHITE WALL TRY ON_Product - Copy 2'), 'WHITE WALL TRY ON');
  assert.equal(bsa.conceptFromName('MID SALE 58 #338_26-WK44_28-10_REPRESENT TECH TRACKSHORT_SHORTS_UNDER $35_Video_Single_*_CONCRETE FLAT LAY_Product'), 'CONCRETE FLAT LAY');
  assert.equal(bsa.conceptFromName('#283_26-WK15_08-04_MANTRA_BOX FIT TEES_RUG DROP_Video_Campaign_Single_Product'), null, 'old layout: not guessed');
  assert.equal(bsa.rowConcept({ ad_name: '#300_26-WK20_X_Y_*_Image_Single_*_CONCRETE FLAT LAY_Product' }, resolve), 'CONCRETE FLATLAY');
  assert.equal(bsa.rowConcept({ ad_name: '#300_26-WK20_X_Y_*_Video_Single_*_CONCRETE FLAT LAY_Product' }, resolve), 'CONCRETE DROP');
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
const PE = require('../public/planningExplain.js');
const plAgo = new Function(`${pl.match(/const plAgo = [^\n]*/)[0]}; return plAgo;`)();
const render = new Function('plEsc', 'plNum', 'plThumb', 'PL_NOIMG', 'ccThumbHtml', 'PE', 'plAgo',
  `${fnSrc(pl, 'plBestSellerAdHtml')}; ${fnSrc(pl, 'plBestSellersHtml')}; return plBestSellersHtml;`)(
  (v) => esc(v === null || v === undefined ? '' : v), (v) => Number(v || 0).toLocaleString('en-AU'), (u) => (u ? `<img src="${u}">` : ''), '<svg></svg>',
  (id) => `<button class="cc-thumb" data-cc-open="${id}" data-thumb-ad="${id}"></button>`, PE, plAgo);

test('page: a third Core tab "Best Sellers", loaded the first time it is opened; the tab count is best sellers that need fresh creative', () => {
  assert.match(html, /data-core-tab="opportunities"[\s\S]*data-core-tab="catalogue"[\s\S]*data-core-tab="bestsellers"/);
  assert.match(html, /<div class="core-bestsellers-panel" id="core-view-bestsellers" role="tabpanel"[^>]*\bhidden\b/);
  const apply = fnSrc(pl, 'plApplyCoreTab');
  assert.match(apply, /bsp\.hidden = tab !== 'bestsellers'/);
  assert.match(apply, /if \(tab === 'bestsellers' && !state\.bestSellers && !state\.bestSellersLoading\) plLoadBestSellers\(\);/);
  assert.match(apply, /bs\.summary\.needs_fresh/);
  assert.match(fnSrc(pl, 'plLoadBestSellers'), /api\(`\/opportunities\/best-sellers/);
  assert.match(css, /\.core-bestsellers-panel\[hidden\]\{display:none;\}/);
  assert.match(pl, /addEventListener\('toggle', [\s\S]{0,200}ccHydrateThumbs\(el\)[\s\S]{0,20}, true\);/, 'previews load only for the product that is opened');
});

test('page: one line per product with ads made and how long since the last new ad; stale ones flagged; opening it lists the newest ads with launch dates', () => {
  const out = render(fixture.view);
  assert.doesNotMatch(out, /<table|active ads|Never tried/, 'no table, no active-ad count, no concept alerts');
  assert.match(out, /<b class="bsa-zero">2<\/b> of your top 3 sellers with stock to shoot haven't had a new ad in 30 days or more\./);
  assert.match(out, /1 other best seller is hidden: sold out or under 40 in stock, so no new content can be shot\./);
  assert.match(out, /<details class="bsa-row"><summary><span class="bsa-rank">2<\/span>[\s\S]*?Box Fit Tee[\s\S]*?120 sold in 30 days · 85 in stock[\s\S]*?<b>4<\/b><small>ads made<\/small><small class="bsa-pending">incl\. 1 awaiting review<\/small><\/span><span class="bsa-last"><b>3 days ago<\/b><small>last new ad · 9 October 2026<\/small><\/span>/);
  assert.match(out, /<details class="bsa-row bsa-row-stale"><summary><span class="bsa-rank">1<\/span>[\s\S]*?Heavy Hood[\s\S]*?<b>45 days ago<\/b><small>last new ad · 28 August 2026<\/small><small class="bsa-flag">Needs fresh creative<\/small>/);
  assert.match(out, /<div class="bsa-row bsa-row-stale">[\s\S]*?Track Pant[\s\S]*?<b>0<\/b><small>ads made<\/small>[\s\S]*?<b>None found<\/b><small>no ads matched to it in Ad Matching<\/small>/);
  assert.match(out, /<button class="cc-thumb" data-cc-open="1001" data-thumb-ad="1001"><\/button><div class="bsa-ad-main"><button type="button" class="bsa-ad-name" data-cc-open="1001"[^>]*>ITW video<\/button><div class="bsa-ad-tags"><span class="bsa-tag-date">Launched 22 September 2026<\/span><span class="bsa-tag-concept">In the Wild<\/span>/);
  assert.match(out, /Awaiting review<\/span>/);
  const v15 = { ...fixture.view, rows: [{ ...rowOf(F_TEE.key), more_ads: 3 }] };
  assert.match(render(v15), /<li class="bsa-more">and 3 older ads<\/li>/);
  assert.match(render({ ...fixture.view, summary: { ...fixture.view.summary, needs_fresh: 0 } }), /All of your top 3 sellers with stock to shoot have had a new ad in the last 30 days\./);
  assert.match(render({ available: false, reason: 'ApparelMagic sales are still loading.' }), /ApparelMagic sales are still loading/);
});

test('route: GET /api/opportunities/best-sellers serves this view, read-only, with the test injection like the other Planning routes', () => {
  const r = read('src/routes/opportunities.js');
  const block = r.slice(r.indexOf("router.get('/best-sellers'"), r.indexOf('// GET /api/opportunities/insights'));
  assert.match(block, /require\('\.\.\/lib\/bestSellerAds'\)\.loadBestSellerAds/);
  assert.match(block, /opportunityDeps/); assert.doesNotMatch(block, /pool\.query|INSERT|UPDATE|DELETE/);
});
