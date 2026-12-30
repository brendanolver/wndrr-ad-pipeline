'use strict';
// v3.2.8 (WNDRR, 30 Dec 2026): Meta Upload shows the style name only, "Apply to all" for the product and the concept, the website's bundles
// (with BUNDLE as a Product type), and links each ad to the page of the colour that's on screen first.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const bundles = require('../src/lib/bundles');
const fc = require('../src/lib/firstColour');
const am = require('../src/lib/aiMeta');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const plain = (v) => JSON.parse(JSON.stringify(v));
const tile = (href) => `<a href="${href}" class="campaign-tile-grid__link">`;
const PAGE = ['/collections/bundle-tees-buy-3-save-40', '/collections/bundle-shorts-buy-3-save-20', '/collections/halo-collection', '/collections/bundle-shorts-buy-3-save-20', 'https://www.wndrr.com/collections/bundle-hoodies-buy-4-save-25?x=1', 'https://evil.example/collections/nope'].map(tile).join('\n');

test('the bundles are the tiles on the bundle page, in its order, once each, and only WNDRR ones', () => {
  assert.deepEqual(bundles.tilesOf(PAGE), ['bundle-tees-buy-3-save-40', 'bundle-shorts-buy-3-save-20', 'halo-collection', 'bundle-hoodies-buy-4-save-25']);
  assert.deepEqual(bundles.tilesOf(''), []);
  assert.equal(bundles.BUNDLES.length, 8);
});

test('what a bundle is comes from its own address, and nothing is made up', () => {
  assert.deepEqual(bundles.bundleOf('bundle-shorts-buy-3-save-20'), {
    id: 'bundle-shorts-buy-3-save-20', count: 3, what: 'SHORTS', off: 20, name: '3 SHORTS', label: '3 SHORTS BUNDLE (20% OFF)',
    offer: 'Buy 3 shorts, get 20% off.', headline: 'BUY 3 SHORTS, GET 20% OFF', url: 'https://www.wndrr.com/collections/bundle-shorts-buy-3-save-20',
  });
  assert.equal(bundles.bundleOf('bundle-tees-buy-3-save-40').label, '3 GRAPHIC TEES BUNDLE (40% OFF)');
  assert.equal(bundles.bundleOf('halo-collection').url, 'https://www.wndrr.com/collections/halo-collection');
  const odd = bundles.bundleOf('winter-packs'); // a new tile whose address doesn't say the deal
  assert.deepEqual([odd.off, odd.offer, odd.headline], [null, '', 'WINTER PACKS BUNDLE']);
});

test('the ad text: the text on screen, the deal once, then the site', () => {
  const b = bundles.bundleOf('bundle-shorts-buy-3-save-20');
  assert.equal(bundles.copyFor(b, 'Your summer uniform'), 'Your summer uniform\n\nBuy 3 selected shorts, save 20%.\n\nwww.wndrr.com');
  assert.equal(bundles.copyFor(b, 'Buy 3 get 20% off'), 'Buy 3 get 20% off\n\nMix and match your 3 shorts.\n\nwww.wndrr.com', 'said on screen already');
  assert.equal(bundles.copyFor(b, ''), 'Buy 3 selected shorts, save 20%.\n\nwww.wndrr.com');
});

test('the list: the website\'s, kept for hours; the saved one when the website can\'t be read', async () => {
  const kept = bundles._kept;
  const reset = () => Object.assign(kept, { ids: null, at: 0, triedAt: 0, asking: null });
  reset();
  const down = await bundles.list({ now: () => 1e12, read: async () => { throw new Error('429'); } });
  assert.equal(down.length, 8);
  reset();
  let asked = 0;
  const up = { read: async (p) => { asked += 1; assert.equal(p, '/pages/bundles-deals'); return PAGE; } };
  assert.deepEqual((await bundles.list({ ...up, now: () => 1e12 })).map((b) => b.name), ['3 GRAPHIC TEES', '3 SHORTS', 'HALO SETS', '4 HOODIES']);
  await bundles.list({ ...up, now: () => 1e12 + 3600e3 });
  assert.equal(asked, 1, 'not asked again within the hours');
  await bundles.list({ now: () => 1e12 + 7 * 3600e3, read: async () => '<html>redesigned</html>' });
  assert.equal(kept.ids.length, 4, 'a page with no tiles never empties the list');
  assert.equal(bundles.known('bundle-hoodies-buy-4-save-25').name, '4 HOODIES');
  assert.equal(bundles.known('bundle-sweats-buy-2-save-20').name, '2 SWEATS', 'one picked before it came down still works');
  assert.equal(bundles.known('../../admin'), null);
  assert.equal(bundles.known({}), null);
  reset();
});

test('BUNDLE is a Product type in the send window and in the ad name, and not a Playbook one', () => {
  assert.equal(am.SEND_TYPES[0], 'BUNDLE');
  assert.ok(!am.PRODUCT_TYPES.includes('BUNDLE'));
  const name = am.aiAdName({ date: '2026-12-30', productName: '3 SHORTS', productCategory: '', productType: 'BUNDLE', hook: 'YOUR SUMMER UNIFORM', conceptName: 'STYLING', creator: 'MARK', urlLinkPage: 'sale_bundle', mediaType: 'video' });
  assert.match(name, /_3 SHORTS_BUNDLE_.*_STYLING_Sale\/Bundle Page$/);
});

const P = (title, handle, extra) => ({ title, handle, available: true, image: `https://cdn.shopify.com/${handle}.jpg?v=1`, body: '<p>x</p>', ...extra });
const JORTS = [P('REAPER CARPENTER SHORT - BLUE', 'reaper-carpenter-short-blue'), P('REAPER CARPENTER SHORT - BLACK', 'reaper-carpenter-short-black', { available: false }), P('REAPER PANEL TRACKSHORT - BLACK', 'reaper-panel-trackshort-black'), P('REAPER CARPENTER SHORT - BLUE', 'reaper-carpenter-short-blue')];

test('a product\'s colours: only its own, once each, with their real pages', () => {
  assert.deepEqual(fc.coloursIn(JORTS, 'Reaper  Carpenter Short').map((c) => [c.colour, c.url, c.available]), [
    ['Blue', 'https://www.wndrr.com/products/reaper-carpenter-short-blue', true], ['Black', 'https://www.wndrr.com/products/reaper-carpenter-short-black', false]]);
  assert.equal(fc.coloursIn([P('HALO TRACKSHORT - WASHED BLACK/RED', 'h')], 'HALO TRACKSHORT')[0].colour, 'Washed Black/Red');
  assert.deepEqual(fc.coloursIn([P('REAPER CARPENTER SHORT', 'x'), P('REAPER CARPENTER SHORT - RED', '../bad')], 'REAPER CARPENTER SHORT'), []);
  assert.deepEqual(fc.coloursIn(null, 'X'), []);
});

test('the website is asked once, more only when its answer was full, and a refusal is no colours, not an error', async () => {
  fc._cache.clear();
  const asked = [];
  const answer = (products) => JSON.stringify({ resources: { results: { products } } });
  const read1 = async (p) => { asked.push(decodeURIComponent(p)); return answer(JORTS); };
  const [a, b] = await Promise.all([fc.coloursFor('REAPER CARPENTER SHORT', { read: read1 }), fc.coloursFor('REAPER CARPENTER SHORT', { read: read1 })]);
  assert.equal(a.length, 2); assert.equal(b.length, 2); assert.equal(asked.length, 1);
  const ten = Array.from({ length: 10 }, (_, i) => P(`SOHO TEE - C${i}`, `soho-tee-c${i}`));
  const more = await fc.coloursFor('SOHO TEE', { colourNames: ['C1', 'Sage'], read: async (p) => { const q = decodeURIComponent(p); asked.push(q); return answer(/Sage/.test(q) ? [P('SOHO TEE - SAGE', 'soho-tee-sage')] : ten); } });
  assert.equal(more.length, 11);
  assert.equal(asked.length, 3, 'only the colour that was left out is asked for');
  assert.deepEqual(await fc.coloursFor('NOPE', { read: async () => { throw new Error('the website answered 429'); } }), []);
  fc._cache.clear();
});

test('Claude\'s answer counts only when it is one of the colours', () => {
  const colours = fc.coloursIn(JORTS, 'REAPER CARPENTER SHORT');
  assert.deepEqual([fc.answerIn('{"colour":"BLACK","sure":true}', colours)].map((r) => [r.colour.handle, r.sure]), [['reaper-carpenter-short-black', true]]);
  assert.deepEqual(fc.answerIn('{"colour":"Green","sure":true}', colours), { colour: null, sure: false });
  assert.deepEqual(fc.answerIn('{"colour":null,"sure":false}', colours), { colour: null, sure: false });
  assert.deepEqual(fc.answerIn('no idea', colours), { colour: null, sure: false });
  assert.equal(fc.answerIn('{"colour":"Blue"}', colours).sure, false, 'not said to be sure: not sure');
});

// One upload's row, and Claude's answers counted
function one(row, said) {
  const saves = []; let calls = 0; let sent = null;
  const db = { query: async (sql, v) => { if (/^SELECT/.test(sql)) return { rows: row ? [row] : [] }; saves.push([sql, JSON.parse(v[1])]); row.first_colour = JSON.parse(v[1]); return { rows: [] }; } };
  const deps = { read: async () => JSON.stringify({ resources: { results: { products: JORTS } } }), get: async () => ({ media_type: 'image/jpeg', data: 'cGljIA==' }), callModel: async (q) => { calls += 1; sent = q; return { text: said }; } };
  return { go: (id = 1, still = false) => fc.forUpload(db, id, { productCode: 'W26GK019', name: 'REAPER CARPENTER SHORT', still }, deps), saves, calls: () => calls, sent: () => sent };
}

test('the first colour is looked at once, kept, and its page used', async () => {
  fc._cache.clear(); fc._photos.clear();
  const u = one({ first_colour: null, open_frames: [Buffer.from('a'), Buffer.from('b'), Buffer.from('c')], thumb: Buffer.from('t') }, '{"colour":"Black","sure":true}');
  const [a, b] = await Promise.all([u.go(), u.go()]); // the page and the window at once
  assert.deepEqual(a, { colour: 'Black', url: 'https://www.wndrr.com/products/reaper-carpenter-short-black', available: false, sure: true, only: false });
  assert.deepEqual(b, a);
  assert.equal(u.calls(), 1);
  assert.equal(u.sent().messages[0].content.filter((c) => c.type === 'image').length, 5, '3 opening frames and a shop photo of each colour');
  await u.go();
  assert.equal(u.calls(), 1, 'kept');
  assert.deepEqual(u.saves[0][1], { code: 'W26GK019', handle: 'reaper-carpenter-short-black', sure: true });
  assert.match(u.saves[0][0], /AND product_code = \$3/, 'never saved over a product picked since');
});

test('not sure, or only the later picture to go on: it says to check', async () => {
  const unsure = await one({ first_colour: null, open_frames: [Buffer.from('a')], thumb: null }, '{"colour":"Blue","sure":false}').go();
  assert.equal(fc.linkNote(unsure).check, true);
  const thumb = await one({ first_colour: null, open_frames: null, thumb: Buffer.from('t') }, '{"colour":"Blue","sure":true}').go();
  assert.equal(thumb.sure, false);
  assert.equal((await one({ first_colour: null, open_frames: null, thumb: Buffer.from('t') }, '{"colour":"Blue","sure":true}').go(1, true)).sure, true, 'a still is all there is of it');
  assert.equal(await one({ first_colour: null, open_frames: [Buffer.from('a')], thumb: null }, '{"colour":null,"sure":false}').go(), null, 'not seen: the caller keeps its own link');
  assert.equal(await one({ first_colour: null, open_frames: null, thumb: null }, '').go(), null);
  assert.deepEqual(fc.linkNote({ colour: 'Blue', sure: true, available: true, only: false }), { note: 'Goes to the Blue page, the first colour in the video.', check: false });
  assert.match(fc.linkNote({ colour: 'Black', sure: true, available: false, only: false }).note, /Black is sold out on the website right now/);
  assert.equal(fc.linkNote({ colour: 'Black', sure: true, available: false, only: true }).check, true);
});

const PRODUCTS = [{ drop_id: 34, product_code: 'W27BK022', name: 'REAPER PANEL TRACKSHORT', drop: 'January Drop 1' }, { drop_id: 30, product_code: 'W27BK022', name: 'REAPER PANEL TRACKSHORT', drop: 'December Drop 2' }, { drop_id: null, product_code: 'W26GK019', name: 'REAPER CARPENTER SHORT', drop: '', year: 2026 }];
const DEALS = [{ id: 'bundle-tees-buy-3-save-40', label: '3 GRAPHIC TEES BUNDLE (40% OFF)' }, { id: 'bundle-shorts-buy-3-save-20', label: '3 SHORTS BUNDLE (20% OFF)' }];
function page(videos = []) {
  const sent = []; const said = []; const drawn = [];
  const ctx = vm.createContext({
    document: { addEventListener() {}, getElementById: () => null, querySelector: () => null, activeElement: null }, window: { addEventListener() {} }, addEventListener() {}, console, setTimeout: (f) => { f(); return 0; }, clearTimeout,
    escapeHtml: (s) => String(s), aibAttr: (s) => String(s == null ? '' : s), mpmHighlight: (s) => String(s), toast: (t, bad) => said.push([t, Boolean(bad)]),
    api: async (url, opts) => {
      if (!opts) return { products: PRODUCTS, bundles: DEALS };
      const body = JSON.parse(opts.body); sent.push([url, body]);
      if (!/apply$/.test(url)) return { video: { id: 1 } };
      const from = ctx.vids.find((v) => url.includes(`/${v.id}/`));
      return { videos: body.video_ids.map((id) => ({ ...ctx.vids.find((v) => v.id === id), ...(body.what === 'product' ? { no_product: false, drop_id: from.drop_id, product_code: from.product_code, bundle: from.bundle, bundle_label: from.bundle_label } : { concept_name: from.concept_name }), hook: 'OLD' })) };
    },
  });
  vm.runInContext(read('public/metaUpload.js'), ctx);
  ctx.vids = videos; ctx.drawn = drawn;
  vm.runInContext('muState.videos = vids; muRender = () => { drawn.push(1); };', ctx);
  return { run: (code) => vm.runInContext(code, ctx), sent, said, drawn };
}
const V = (id, more) => ({ id, file_name: `${id}.mov`, size: 1, uploaded_bytes: 1, upload_status: 'ready', meta_status: null, no_product: false, drop_id: null, product_code: null, bundle: null, concept_name: '', hook: `HOOK ${id}`, ...more });

test('the list: bundles first, then the style names on their own, a product in two drops once', async () => {
  const p = page();
  await p.run('muLoadProducts()');
  assert.deepEqual(plain(p.run("muMatches('').list")), ['REAPER PANEL TRACKSHORT', 'REAPER CARPENTER SHORT']);
  assert.equal(p.run("muState.byLabel.get('REAPER PANEL TRACKSHORT').drop_id"), 34, 'the newest drop');
  const box = "(() => { const input = { value: QQ, dataset: { chosen: '' }, setAttribute() {}, classList: { toggle() {}, add() {} } }; return { id: 1, input, results: { hidden: true, innerHTML: '' }, box: { closest: () => ({ classList: { remove() {} } }) } }; })()";
  const open = (q) => p.run(`(() => { const r = ${box.replace('QQ', JSON.stringify(q))}; muPickOpen(r); return r.results.innerHTML; })()`);
  const all = open('');
  assert.ok(all.indexOf('No product') < all.indexOf('3 GRAPHIC TEES BUNDLE') && all.indexOf('3 SHORTS BUNDLE') < all.indexOf('REAPER PANEL'), 'No product, bundles, products');
  assert.doesNotMatch(all, /Drop 1|W27BK022|2026/);
  assert.match(open('shorts bundle'), /3 SHORTS BUNDLE/);
  assert.doesNotMatch(open('shorts bundle'), /GRAPHIC|No product matches|No bundle/);
  assert.deepEqual(plain(p.run("muMatches('w26gk019').list")), ['REAPER CARPENTER SHORT'], 'a code still finds it');
  await p.run(`(() => { const r = ${box.replace('QQ', "'shorts bundle'")}; muPickOpen(r); muPickChoose(r, '3 SHORTS BUNDLE (20% OFF)'); return muState.pending; })()`);
  assert.deepEqual(p.sent, [['/meta-upload/videos/1', { product: { bundle: 'bundle-shorts-buy-3-save-20' } }]]);
});

test('a row with a bundle shows it, and each row has its two Apply to all buttons only when there is more than one', () => {
  const many = page([V(1), V(2)]);
  const html = many.run(`muItemHtml(${JSON.stringify(V(1, { bundle: 'bundle-shorts-buy-3-save-20', bundle_label: '3 SHORTS BUNDLE (20% OFF)' }))})`);
  assert.match(html, /value="3 SHORTS BUNDLE \(20% OFF\)"/);
  assert.match(html, /muApplyToAll\(1, 'product'\)/);
  assert.match(html, /muApplyToAll\(1, 'concept'\)/);
  assert.equal(many.run('muHasProduct({ bundle: "x" })'), true);
  assert.doesNotMatch(page([V(1)]).run(`muItemHtml(${JSON.stringify(V(1))})`), /muApplyToAll/);
});

test('Apply to all: that box on the others waiting, nothing else, never one already sent', async () => {
  const vids = [V(1, { product_code: 'W26GK019', concept_name: 'STYLING' }), V(2, { product_code: 'W27BK022', drop_id: 34, concept_name: 'REVIEW' }), V(3), V(4, { meta_status: 'done', product_code: 'W27BK022' }), V(5, { meta_status: 'queued' })];
  const p = page(vids);
  await p.run("muApplyToAll(1, 'product')"); await p.run('muState.pending');
  assert.deepEqual(p.sent, [['/meta-upload/videos/1/apply', { what: 'product', video_ids: [2, 3] }]]);
  const after = plain(p.run('muState.videos'));
  assert.deepEqual(after.map((v) => v.product_code), ['W26GK019', 'W26GK019', 'W26GK019', 'W27BK022', null]);
  assert.deepEqual(after.map((v) => v.concept_name), ['STYLING', 'REVIEW', '', '', ''], 'the concept is left alone');
  assert.deepEqual(after.map((v) => v.hook), vids.map((v) => v.hook), 'so is the rest of the row');
  assert.deepEqual(p.said, [['That product is on all 3 now.', false]]);
  await p.run("muApplyToAll(3, 'concept')");
  assert.deepEqual(p.said[1], ['Pick a concept first, then press Apply to all.', true]);
  assert.equal(p.sent.length, 1);
});

test('the server: Apply to all is limited to what is still waiting, and a bundle gets its page, name and type', () => {
  const src = read('src/routes/metaUpload.js');
  assert.match(src, /u\.hidden_at IS NULL AND NOT u\.from_concept AND \(u\.meta_status IS NULL OR u\.meta_status = 'failed'\) RETURNING/);
  assert.match(src, /product: \['no_product', 'drop_id', 'product_code', 'bundle'\], concept: \['concept_name'\]/);
  assert.match(src, /urlLinkPage: 'sale_bundle'/);
  assert.match(src, /set\('bundle', deal \? deal\.id : null\)/, 'picking a product or No product takes the bundle off');
  assert.match(src, /link: \(page && page\.url\) \|\| pc\.link/);
  const sql = read('db/schema.sql');
  ['bundle VARCHAR(120)', 'open_frames BYTEA[]', 'first_colour JSONB'].forEach((c) => assert.ok(sql.includes(`ALTER TABLE meta_uploads ADD COLUMN IF NOT EXISTS ${c};`), c));
});
