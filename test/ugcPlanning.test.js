// v3.3.5: choosing products by colour, size and collection (lib/ugc/catalogue.js), who a brief is for (lib/ugc/audiences.js), the guide's inspiration
// videos (lib/ugc/creatorPdf.js) and the Creator Tracker's width. Made-up products, people and pictures only; nothing leaves the machine.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PDFDocument, PDFName, PDFDict } = require('pdf-lib');

const cat = require('../src/lib/ugc/catalogue');
const audiences = require('../src/lib/ugc/audiences');
const brief = require('../src/lib/ugc/brief');
const creatorPdf = require('../src/lib/ugc/creatorPdf');
const guides = require('../src/lib/ugc/guide');
const { guideWithStills, readPdf } = require('./_ugcGuide');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const TODAY = '2026-12-30';

// ---------- the catalogue ----------
// what the app keeps from ApparelMagic: style -> details, and style -> its SKUs with their warehouse rows
let sku = 100;
const day = (d) => (d ? new Date(`${d}T00:00:00`) : null);
function held(list) {
  const catalogue = new Map(); const skus = new Map();
  for (const p of list) {
    catalogue.set(p.code, { productName: p.name, category: p.category || 'TOPS', collection: p.collection || null, launchDate: day(p.launch), imageUrl: null });
    skus.set(p.code, Object.entries(p.sizes).map(([size, n]) => { sku += 1; const id = String(sku); return { size, sku_id: id, rows: n == null ? [] : [{ sku_id: id, warehouse_id: '1002', qty_avail_sell: String(n), qty_inventory: String(n), qty_open_sales: '0' }] }; }));
  }
  return { catalogue, ranges: null, stock: { skus, crawledAt: '2026-12-30T00:00:00Z' } };
}
const DEPS = held([
  { code: 'W26TE105BLK', name: 'Sample box tee', collection: '2026 SS2 - Sample Two', launch: '2026-11-20', sizes: { L: 4, S: 9, M: 0, XL: null } },
  { code: 'W26TE105WHT', name: 'Sample box tee', collection: '2026 ss2 -  SAMPLE TWO', launch: '2026-11-20', sizes: { S: 1, M: 2 } },
  { code: 'W27TP102BLK', name: 'Sample trackpant', category: 'BOTTOMS', collection: '2027 AW1 - SAMPLE ONE', launch: '2027-02-10', sizes: { S: 0, M: 0, L: 0 } },
  { code: 'W26FL103GRY', name: 'Sample hood', collection: '2026 AW2 - SAMPLE OLD', launch: '2026-05-01', sizes: { M: 3 } },
]);

test('collections: ApparelMagic\'s own names, newest first by launch date; undated ones after, archives last', () => {
  const P = (collection, launch_date) => ({ collection, launch_date });
  const list = cat.collections([
    P('2026 SS1 - ALPHA', '2026-09-10'), P('2026 SS1 - ALPHA', '2026-10-01'), P('2027 AW1 - BETA', '2027-02-10'), P('CORE', null), P('ARCHIVE 2024', '2026-12-01'),
    P('2026 SS2 -  gamma', '2026-11-20'), P('2026 SS2 - GAMMA', null), P('2027 AW2 - DELTA', null), P('ACCESSORIES', null), P(null, '2026-12-01'), P('', null),
  ], TODAY);
  assert.deepEqual(list.map((c) => c.name), ['2027 AW2 - DELTA', '2027 AW1 - BETA', '2026 SS2 - GAMMA', '2026 SS1 - ALPHA', 'ACCESSORIES', 'CORE', 'ARCHIVE 2024']);
  assert.deepEqual(list.map((c) => c.date_text), [null, 'Launches 10 Feb 2027', 'Latest drop 20 Nov 2026', 'Latest drop 1 Oct 2026', null, null, 'Latest drop 1 Dec 2026'], 'a season with no date is placed by its name and never shown one');
  assert.deepEqual(list.map((c) => c.upcoming).slice(0, 3), [false, true, false]);
  assert.equal(list[2].products, 2, 'one collection, however its name was typed');
});

test('products: each colour on its own with every size beside it; no stock is still offered, and the usual size is marked', async () => {
  const r = await cat.findCards({ q: 'box tee', creator: { top_size: 'M' }, today: TODAY, deps: DEPS });
  assert.deepEqual(r.cards.map((c) => c.style_code), ['W26TE105BLK', 'W26TE105WHT']);
  assert.deepEqual(r.cards[0].sizes, [
    { size: 'S', available: 9, state: 'in_stock' }, { size: 'M', available: 0, state: 'none' }, { size: 'L', available: 4, state: 'in_stock' }, { size: 'XL', available: null, state: 'none' },
  ], 'in size order, with what can and can\'t be picked told apart');
  assert.equal(r.cards[0].usual.size, 'M', 'the usual size is marked even with no stock, never swapped for another');
  assert.equal(r.cards[0].skus, undefined, 'only what the page draws is sent');
  const cold = await cat.findCards({ q: 'box tee', today: TODAY, deps: { ...DEPS, stock: null } });
  assert.ok(cold.stock_ready === false && cold.cards.every((c) => c.sizes.every((s) => s.state === 'loading')), 'before the stock list is in, nothing is called out of stock');
});

test('search: name, style code, SKU, colour code and collection; nothing typed sends nothing, and a collection comes a page at a time', async () => {
  const find = async (o) => (await cat.findCards({ today: TODAY, deps: DEPS, ...o })).cards.map((c) => c.style_code);
  assert.deepEqual(await find({ q: 'trackpant' }), ['W27TP102BLK']);
  assert.equal((await find({ q: 'w26te105wht' }))[0], 'W26TE105WHT');
  assert.equal((await find({ q: 'W26TE105WHTM' }))[0], 'W26TE105WHT', 'a whole SKU finds its colour');
  assert.deepEqual(await find({ q: 'sample old' }), ['W26FL103GRY'], 'by its collection');
  assert.deepEqual(await find({ collection: '2026 ss2 - sample two' }), ['W26TE105BLK', 'W26TE105WHT']);
  assert.deepEqual(await find({ collection: '2026 SS2 - SAMPLE TWO', q: 'WHT' }), ['W26TE105WHT'], 'words within a collection');
  assert.deepEqual([await find({}), await find({ q: 'x' })], [[], []], 'the whole catalogue is never sent');
  const many = held(Array.from({ length: 40 }, (_, i) => ({ code: `W26TE${200 + i}BLK`, name: `Sample ${200 + i}`, collection: '2026 SS2 - BIG', launch: '2026-11-20', sizes: { M: 1 } })));
  const one = await cat.findCards({ collection: '2026 SS2 - BIG', today: TODAY, deps: many });
  const two = await cat.findCards({ collection: '2026 SS2 - BIG', offset: cat.PAGE, today: TODAY, deps: many });
  assert.deepEqual([one.total, one.cards.length, two.cards.length], [40, cat.PAGE, 40 - cat.PAGE]);
  assert.equal(new Set([...one.cards, ...two.cards].map((c) => c.style_code)).size, 40);
  assert.deepEqual((await cat.sizesFor(['W27TP102BLK', 'W99XX999ZZZ'], { deps: DEPS })), { W27TP102BLK: ['S', 'M', 'L'].map((size) => ({ size, available: 0, state: 'none' })), W99XX999ZZZ: [] });
});

test('ApparelMagic slow or down: a save never waits for a first crawl, and a refresh that fails keeps the old copy without stopping the server', async () => {
  // a fresh process with a made-up ApparelMagic that never answers
  const run = (code) => require('child_process').spawnSync(process.execPath, ['-e', code], { cwd: path.join(__dirname, '..'), encoding: 'utf8', timeout: 20000, env: { ...process.env, AM_SUBDOMAIN: 'made-up', AM_TOKEN: 'made-up' } });
  const cold = run(`require('https').request = () => ({ on() {}, end() {}, setTimeout() {} });
    const cat = require('./src/lib/ugc/catalogue');
    (async () => { console.log(JSON.stringify([await cat.sizesFor([]), await cat.sizesFor(['W27TP102BLK'])])); process.exit(0); })();`);
  assert.equal(cold.stdout.trim(), '[{},{}]', cold.stderr);
  const stale = run(`const c = require('./src/lib/amCache');
    (async () => {
      await c.getCached('x', 0, async () => ['old']);
      await new Promise((r) => setTimeout(r, 5));
      const got = await c.getCached('x', 0, async () => { throw new Error('made-up failure'); });
      await new Promise((r) => setTimeout(r, 50));
      console.log(JSON.stringify([got, c.cacheStatus('x').hasData, c.cacheStatus('x').fetching]));
    })();`);
  assert.equal(stale.status, 0, stale.stderr);
  assert.equal(stale.stdout.trim(), '[["old"],true,false]');
  assert.match(read('src', 'lib', 'apparelmagic.js'), /req\.setTimeout\(IDLE_MS/, 'a request that is never answered gives up');
});

test('the picker page: one click on a size adds it, there is no second Add step, and nothing in it can order', () => {
  const ugc = read('public', 'ugc.js');
  const css = read('public', 'ugc.css');
  assert.doesNotMatch(ugc, /data-act="pick-add"|>Add product</, 'no confirmation step');
  assert.match(ugc, /Awaiting Stock/);
  assert.match(ugc, /Can't be picked until stock arrives\./);
  const from = ugc.indexOf('/products/cards'); const routes = read('src', 'routes', 'ugc.js');
  assert.ok(from > 0);
  assert.match(routes, /router\.get\('\/products\/collections'/);
  assert.match(routes, /router\.get\('\/products\/cards'/);
  for (const f of ['catalogue.js', 'awaiting.js', 'stock.js']) {
    const src = read('src', 'lib', 'ugc', f);
    assert.doesNotMatch(src, /placeOrder|createOrder|\bpost\(|method:\s*'POST'|require\('\.\/(gifting|shippit)'\)/, `${f} only reads`);
  }
  assert.match(css, /\.tk-fit\{container-type:inline-size;overflow-x:visible;\}/);
  assert.match(css, /\.tk-main\{table-layout:fixed;\}/, 'the tracker\'s columns share the width there is');
  assert.doesNotMatch(css, /\.tk-table\{min-width/);
  const widths = (block) => [...block.matchAll(/\.tk-c-\w+\{width:([\d.]+)%;\}/g)].reduce((a, m) => a + Number(m[1]), 0);
  css.split('\n').filter((l) => /\.tk-c-creator\{/.test(l)).forEach((l) => assert.equal(Math.round(widths(l) * 10), 1000, l.trim().slice(0, 60)));
});

// ---------- who we are targeting ----------
test('audiences: the six suggestions each have a whole profile; the creator reads the audience, not the team\'s label for it', () => {
  assert.deepEqual(audiences.SUGGESTIONS.map((s) => s.name), ['Everyday streetwear shoppers', 'Aspirational streetwear shoppers', 'Music and nightlife audiences', 'Comfort and fit-focused shoppers', 'Partners shopping for their boyfriend', 'Parents shopping for their son']);
  for (const s of audiences.SUGGESTIONS) for (const f of audiences.PROFILE_FIELDS) assert.ok(s[f] && s[f].length > 30, `${s.name}: ${f}`);
  assert.equal(audiences.creatorWords('Zed — Weekend Streetwear Buyer'), 'Weekend Streetwear Buyer');
  assert.equal(audiences.creatorWords('Comfort and fit-focused shoppers'), 'Comfort and fit-focused shoppers');
  assert.equal(audiences.creatorWords('Zed'), 'Zed');
});

test('Claude writes for the audience\'s profile, and is told never to quote it; a custom audience is just its words', () => {
  const ask = (audience, profile) => {
    const m = brief.buildMessages({ brief: { videos_requested: 1, audience }, creator: { name: 'Test Creator' }, products: [], sections: ['direction', 'hooks', 'script'], mention: '', avoid: '', guidelines: null, profile });
    return JSON.stringify(m);
  };
  const s = audiences.SUGGESTIONS[5];
  const withProfile = ask(s.name, { words: s.name, ...s });
  for (const f of audiences.PROFILE_FIELDS) assert.ok(withProfile.includes(JSON.stringify(s[f]).slice(1, -1)), f);
  assert.match(withProfile, /Never quote it, name the audience or describe them in the brief/);
  const own = ask('Skaters over forty', null);
  assert.match(own, /Target audience: Skaters over forty\./);
  assert.doesNotMatch(own, /About them:/);
  assert.doesNotMatch(ask('', null), /Target audience/);
});

// ---------- the guide's inspiration videos ----------
const DOC = { name: 'Test Creator', direction: 'Show the fit.', deliverables: ['1 edited vertical video'], products: [], hooks: [], notes: [], avoid: [], captions: [], scripts: [], references: [] };

test('inspiration videos: only a matched still is clickable, with "Watch video" under it; everything else on the page stays as it was', async () => {
  const guide = await guideWithStills();
  const found = await creatorPdf.stills(guide);
  assert.deepEqual(found.map((s) => s.page), [3, 3], 'the two upright stills, not the photo');
  assert.equal(new Set(found.map((s) => s.image)).size, 2);
  const url = 'https://www.example.com/video/1?a=(b)&c=1';
  const videos = [{ image: found[1].image, url }];
  const out = await creatorPdf.render({ guide, videos, doc: DOC });
  const pages = await readPdf(out.pdf);
  const at = pages.findIndex((p) => p.links.length);
  assert.match(pages[at].text, /Guide page 3/, 'the links are on the guide\'s own page, wherever it has moved to');
  assert.deepEqual(pages.map((p) => p.links.length).filter(Boolean), [2], 'the picture and its label');
  assert.equal(pages[at].links[0].replace(/\\/g, ''), url);
  assert.equal((pages[at].text.match(/Watch video/g) || []).length, 1, 'the still with no link has no label');
  const doc = await PDFDocument.load(out.pdf);
  const rects = doc.getPages()[at].node.Annots().asArray().map((r) => doc.context.lookup(r, PDFDict).lookup(PDFName.of('Rect')).asArray().map((n) => Math.round(n.asNumber())));
  assert.deepEqual(rects[0], [329, 153, 582, 603], 'right over its picture (the second one, left to right)');
  assert.ok(rects[1][3] <= 153 && rects[1][1] > 55, 'the label sits between the picture and the footer');
  // the same links give the same file; none gives exactly what there was before
  assert.ok((await creatorPdf.render({ guide, videos, doc: DOC })).pdf.equals(out.pdf));
  assert.ok((await creatorPdf.render({ guide, doc: DOC })).pdf.equals((await creatorPdf.render({ guide, videos: [], doc: DOC })).pdf));
  const bare = await readPdf((await creatorPdf.render({ guide, videos: [{ image: 'f'.repeat(40), url }], doc: DOC })).pdf);
  assert.ok(bare.every((p) => !p.links.length && !/Watch video/.test(p.text)), 'a link for a picture that isn\'t there does nothing');
  // the guide on its own: untouched without links, clickable with them
  assert.equal(await creatorPdf.withLinks(guide, []), guide);
  assert.deepEqual((await readPdf(await creatorPdf.withLinks(guide, videos))).map((p) => p.links.length), [0, 0, 2, 0]);
  assert.equal((await creatorPdf.stillJpeg(guide, found[0].image)).toString('latin1'), '\xff\xd8one');
  assert.equal(await creatorPdf.stillJpeg(guide, 'nope'), null);
});

test('inspiration videos: a link has to be one a creator can open, never Ads Manager', () => {
  assert.equal(guides.publicLink(' https://www.instagram.com/p/AbC123/ ', 0), 'https://www.instagram.com/p/AbC123/');
  assert.equal(guides.publicLink('www.tiktok.com/@sample/video/1', 0), 'https://www.tiktok.com/@sample/video/1');
  assert.equal(guides.publicLink('https://www.facebook.com/ads/library/?id=1', 0), 'https://www.facebook.com/ads/library/?id=1', 'the public Ad Library is fine');
  assert.equal(guides.publicLink('  ', 0), null);
  for (const bad of ['https://adsmanager.facebook.com/adsmanager/manage/ads?act=1', 'https://business.facebook.com/latest', 'https://www.facebook.com/adsmanager/manage', 'https://www.facebook.com/ads/manager/account', 'https://fb.com/adsmanager/manage', 'https://www.facebook.com//adsmanager/manage', 'http://example.com/a', 'javascript:alert(1)', 'https://localhost/a', 'https://a:b@example.com/', 'not a link']) {
    assert.throws(() => guides.publicLink(bad, 2), (e) => e.status === 400 && e.field === 'video_3', bad);
  }
});
