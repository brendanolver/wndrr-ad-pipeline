// v3.2.3 (WNDRR, 30 Dec 2026: "why arent all the products coming up? also when you select what type of video it is … would be good if you can
// type and search rather than scroll"): Meta Upload finds every product, in a drop or not, and concepts by typing.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const all = require('../src/lib/allProducts');
const am = require('../src/lib/aiMeta');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const plain = (v) => JSON.parse(JSON.stringify(v));

test('every product once: the app\'s styles, the stock system, the saved list; never a drop\'s again, or something that isn\'t clothing', () => {
  const list = all.catalogueList({
    styles: [{ style_code: 'W26GK019BLU', name: 'REAPER CARPENTER SHORT' }, { style_code: 'W26GK019BLK', name: 'REAPER CARPENTER SHORT' }, { style_code: 'ORDERPROTECTION', name: 'ORDER TRANSIT PROTECTION' },
      { style_code: 'W25CG017AGRY', name: 'TOKEN BEANIE' }, { style_code: 'W27CA001BKO', name: 'REAPER RAGLAN BOX FIT TEE' }],
    catalogue: new Map([['W26GK019BLU', { productName: 'Other spelling' }], ['W19CE013BLK', { productName: 'ASSASSIN  HOOD SWEAT' }], ['W26AA001BLK', { productName: null }]]),
    families: [{ product_code: 'W19CE013', product_name: 'ASSASSIN HOOD SWEAT' }, { product_code: 'W26ZZ001', product_name: 'STOCK ONLY TEE' }, { product_code: 'REDORETURNS', product_name: 'Free Return Coverage' }],
    skip: new Set(['W27CA001']),
  });
  assert.deepEqual(list, [
    { drop_id: null, product_code: 'W26GK019', name: 'REAPER CARPENTER SHORT', drop: '', year: 2026 }, // the app's own before the rest of its season
    { drop_id: null, product_code: 'W26ZZ001', name: 'STOCK ONLY TEE', drop: '', year: 2026 },
    { drop_id: null, product_code: 'W25CG017', name: 'TOKEN BEANIE', drop: '', year: 2025 },
    { drop_id: null, product_code: 'W19CE013', name: 'ASSASSIN HOOD SWEAT', drop: '', year: 2019 },
  ]);
});

test('one product by its code, from wherever it is; nothing for a made-up code', async () => {
  const asked = [];
  const db = (styles, saved) => ({ query: async (sql, vals) => { asked.push(sql); return { rows: /FROM styles/.test(sql) ? styles : saved.filter((f) => f.product_code === vals[0]) }; } });
  const own = await all.find(db([{ style_code: 'W26GK019BLK', name: 'REAPER CARPENTER SHORT', category_name: 'SHORTS' }], []), 'w26gk019', new Map([['W26GK019BLU', { productName: 'X' }], ['W26GK018BLU', { productName: 'Y' }]]));
  assert.deepEqual(own, { code: 'W26GK019', name: 'REAPER CARPENTER SHORT', category: 'SHORTS', styleCodes: ['W26GK019BLK', 'W26GK019BLU'] });
  assert.deepEqual(await all.find(db([], [{ product_code: 'W19CE013', product_name: 'ASSASSIN HOOD SWEAT' }]), 'W19CE013', null), { code: 'W19CE013', name: 'ASSASSIN HOOD SWEAT', category: null, styleCodes: [] });
  assert.equal(await all.find(db([], []), 'W99ZZ999', null), null);
  asked.length = 0;
  assert.equal(await all.find(db([], []), "W%' OR 1=1", null), null);
  assert.equal(asked.length, 0, 'a code that isn\'t one never reaches the database');
});

test('the ad name has the product the way the team writes it', () => {
  const slot = (name, type) => all.adNameSlot(name, type);
  assert.equal(slot('REAPER CARPENTER SHORT', 'SHORTS'), 'REAPER CARPENTER SHORT');
  assert.equal(slot('ORBIT FLEECE JACKET', 'OUTERWEAR'), 'ORBIT FLEECE JACKET');
  assert.equal(slot('PHANTOM HEAVY WEIGHT TEE', 'HEAVY WEIGHT TEES'), 'PHANTOM');
  assert.equal(slot('GLOBE PANEL HOOD SWEAT', 'SWEATS'), 'GLOBE PANEL HOOD');
  assert.equal(slot('BOX FIT TEE', 'BOX FIT TEES'), 'BOX FIT TEE', 'never left empty');
  assert.equal(slot('REAPER  CARPENTER SHORT', null), 'REAPER CARPENTER SHORT');
  assert.equal(all.typeInName('REAPER CARPENTER SHORT', am.PRODUCT_TYPES), 'SHORTS');
  assert.equal(all.typeInName('ORBIT FLEECE JACKET', am.PRODUCT_TYPES), null);
  assert.match(am.aiAdName({ date: '2026-12-30', productName: slot('REAPER CARPENTER SHORT', 'SHORTS'), productCategory: '', productType: 'SHORTS', hook: 'YOUR SUMMER UNIFORM', conceptName: 'IN THE WILD', creator: '*' }),
    /_REAPER CARPENTER SHORT_SHORTS_.*_Video_Single_\*_IN THE WILD_Product$/);
});

test('the server gives the ad window those facts, with no drop', () => {
  const src = read('src/routes/aiMeta.js');
  assert.match(src, /if \(!dropId\) return catalogueProductInfo\(productCode\);/);
  assert.match(src, /productName: allProducts\.adNameSlot\(p\.name, productType\), productCategory: ''/);
  const routes = read('src/routes/metaUpload.js');
  assert.match(routes, /if \(!firstDrop && info\.drop\.id\) firstDrop = info\.drop;/, 'a product with no drop never picks the ad set of one');
  assert.match(routes, /const dropId = ab\.positiveId\(p\.drop_id\) \|\| null;/, 'no drop is saved as none, not drop 0');
  assert.match(routes, /if \(!dropId && !\(await allProducts\.find\(pool, code\)\)\)/, 'only a real product can be saved');
});

test('new text for a product with no drop never says it is new', () => {
  const cw = require('../src/lib/captionWriter');
  const { isNewRelease } = require('../src/routes/aiMeta');
  const now = Date.parse('2026-12-30');
  const at = (launch, code, id = 7) => isNewRelease({ drop: { id, launch_date: launch }, codes: [code] }, now);
  assert.equal(at('2026-12-08', 'W26MA002BKG'), true);
  assert.equal(at('2027-02-04', 'W27MA002BKG'), true, 'not launched yet');
  assert.equal(at('2026-10-01', 'W26MA002BKG'), false, 'out for three months');
  assert.equal(at('2026-11-11', 'W24IK018BLK'), false, 'an older style back in a new drop');
  assert.equal(isNewRelease({ drop: {}, codes: ['W26GK019BLU'] }, now), false, 'no drop');
  const subject = { name: 'Reaper Carpenter Short', colours: ['blue'], features: [], isNew: false };
  assert.match(cw.factLines(subject).join(' '), /isn't a new release/);
  assert.match(cw.problemsWith('New jorts just landed\n\nThe Reaper Carpenter Short is available now in blue.', { subject, ad: { hook: '' } }).join(' '), /new|landed/i);
});

const CONCEPTS = [['STYLING', 'STYLING & TRY-ONS'], ['TRY ON', 'STYLING & TRY-ONS'], ['FACELESS TRY ON', 'STYLING & TRY-ONS'], ['CONCRETE FLATLAY', 'FLAT LAYS'], ['CONCRETE DROP', 'FLAT LAYS'], ['IN THE WILD', 'UGC'], ['REVIEW', null]].map(([name, group]) => ({ name, group }));
function page() {
  const saved = [];
  const ctx = vm.createContext({
    document: { addEventListener() {}, getElementById: () => null, querySelector: () => null, activeElement: null }, window: { addEventListener() {} }, addEventListener() {}, console, setTimeout, clearTimeout, saved,
    escapeHtml: (s) => String(s), aibAttr: (s) => String(s == null ? '' : s), mpmHighlight: (s) => String(s), toast() {},
    api: async (url, opts) => {
      if (opts) { saved.push([url, JSON.parse(opts.body)]); return { video: { id: 7 } }; }
      return { products: [{ drop_id: 34, product_code: 'W27BK022', name: 'REAPER PANEL TRACKSHORT', drop: 'January Drop 1' }, { drop_id: null, product_code: 'W26GK019', name: 'REAPER CARPENTER SHORT', drop: '', year: 2026 },
        { drop_id: null, product_code: 'W21DE010', name: 'OFFCUT HOOD SWEAT', drop: '', year: 2021 }, { drop_id: null, product_code: 'W20EE009', name: 'OFFCUT HOOD SWEAT', drop: '', year: 2020 }] };
    },
  });
  vm.runInContext(read('public/metaUpload.js'), ctx);
  ctx.concepts = CONCEPTS;
  vm.runInContext('muState.concepts = concepts;', ctx);
  const run = (code) => vm.runInContext(code, ctx);
  return { run, saved };
}
const box = (value, chosen = '') => `(() => { const set = new Set(); const input = { value: ${JSON.stringify(value)}, dataset: { chosen: ${JSON.stringify(chosen)} }, setAttribute() {}, classList: { toggle() {}, add() {} } };
  return { id: 7, input, results: { hidden: true, innerHTML: '' }, box: { closest: () => ({ classList: { remove() {} } }) } }; })()`;

test('the product box: a product with no drop is found, shown and saved', async () => {
  const p = page();
  await p.run('muLoadProducts()');
  const find = (q) => plain(p.run(`muMatches(${JSON.stringify(q)}).list`));
  assert.deepEqual(find('REAPER CARPENTER SHORT'), ['REAPER CARPENTER SHORT']);
  assert.deepEqual(find('reaper shorts'), ['REAPER PANEL TRACKSHORT', 'REAPER CARPENTER SHORT'], 'v3.2.8: the style name only, no drop');
  assert.deepEqual(find('offcut hood'), ['OFFCUT HOOD SWEAT (W21DE010)', 'OFFCUT HOOD SWEAT (W20EE009)'], 'two seasons of the same name can be told apart');
  await p.run(`(() => { const r = ${box('reaper car')}; muPickOpen(r); shown = r.results.innerHTML; muPickChoose(r, 'REAPER CARPENTER SHORT'); return muState.pending; })()`);
  assert.match(p.run('shown'), /REAPER CARPENTER SHORT<\/span><\/li>/);
  assert.deepEqual(p.saved, [['/meta-upload/videos/7', { product: { drop_id: null, product_code: 'W26GK019' } }]]);
  const item = (v) => p.run(`muItemHtml(${JSON.stringify({ id: 7, file_name: 'a.mov', size: 1, uploaded_bytes: 1, upload_status: 'ready', ...v })})`);
  assert.match(item({ drop_id: null, product_code: 'W26GK019' }), /mu-for">What's it for\?[\s\S]*value="REAPER CARPENTER SHORT"/);
  assert.match(item({ drop_id: null, product_code: 'W27BK022' }), /value="REAPER PANEL TRACKSHORT"/, 'picked before it joined a drop');
  assert.match(item({ drop_id: null, product_code: null }), /mu-for need"/);
  assert.equal(p.run('muHasProduct({ drop_id: null, product_code: "W26GK019" })'), true);
  assert.equal(p.run('muHasProduct({ drop_id: null, product_code: null })'), false);
});

test('the concept box: typing finds it, by part of the name or its first letters', async () => {
  const p = page();
  const find = (q) => plain(p.run(`muConceptMatches(${JSON.stringify(q)}).list.map((c) => c.name)`));
  assert.deepEqual(find('wild'), ['IN THE WILD']);
  assert.deepEqual(find('itw'), ['IN THE WILD']);
  assert.deepEqual(find('try'), ['TRY ON', 'FACELESS TRY ON'], 'starts with it first');
  assert.deepEqual(find('drop concrete'), ['CONCRETE DROP']);
  assert.deepEqual(find('reviews'), ['REVIEW']);
  assert.deepEqual(find('zzz'), []);
  assert.equal(find('').length, CONCEPTS.length);
  await p.run(`(() => { const r = { ...${box('')}, concept: true }; muPickOpen(r); whole = r.results.innerHTML; r.input.value = 'zzz'; muPickOpen(r); none = r.results.innerHTML; muPickChoose(r, 'IN THE WILD'); return muState.pending; })()`);
  assert.equal((p.run('whole').match(/mu-group/g) || []).length, 4, 'the whole list has its headings');
  assert.doesNotMatch(p.run('whole'), /No product/);
  assert.match(p.run('none'), /No concept matches “zzz”/);
  assert.deepEqual(p.saved, [['/meta-upload/videos/7', { concept_name: 'IN THE WILD' }]]);
  assert.match(p.run("muConceptHtml({ id: 7, concept_name: 'In the wild' })"), /value="IN THE WILD"/);
  assert.match(p.run("muConceptHtml({ id: 7, concept_name: 'Old one' })"), /value="Old one"/, 'one saved before that isn\'t on the list stays');
});

// v3.2.4: a product outside a drop gets its link from its own newest ad.
test('only a WNDRR product page counts as the link, without its tracking bits', () => {
  assert.equal(all.productPage('https://www.wndrr.com/products/reaper-carpenter-short-blue'), 'https://www.wndrr.com/products/reaper-carpenter-short-blue');
  assert.equal(all.productPage('https://www.wndrr.com/products/halo-jumbo-trackpant-black?abtr=true&view=eab-test'), 'https://www.wndrr.com/products/halo-jumbo-trackpant-black');
  ['https://www.wndrr.com', 'https://www.wndrr.com/collections/sale', 'https://wndrr.com.evil.example/products/x', 'http://www.wndrr.com/products/x', '', null].forEach((l) => assert.equal(all.productPage(l), null, String(l)));
});

test('the newest of its own ads that goes to a product page', async () => {
  const links = { 3: 'https://www.wndrr.com/collections/sale', 2: 'https://www.wndrr.com/products/reaper-carpenter-short-blue', 1: 'https://www.wndrr.com/products/old' };
  const asked = [];
  const db = (ids) => ({ query: async (sql, vals) => { asked.push(vals[0]); assert.match(sql, /NOT EXISTS[\s\S]*ORDER BY a\.created_time DESC/); return { rows: ids.map((id) => ({ meta_ad_id: id })) }; } });
  const looked = [];
  const adCopy = async (id) => { looked.push(id); return { link: links[id] }; };
  assert.deepEqual(await all.linkFromLastAd(db([3, 2, 1]), 'w26gk019', adCopy), { url: links[2], page: 'reaper-carpenter-short-blue' });
  assert.deepEqual(asked, ['W26GK019']);
  assert.deepEqual(looked, [3, 2], 'it stops at the first one');
  assert.equal(await all.linkFromLastAd(db([]), 'W26GK019', adCopy), null);
  assert.equal(await all.linkFromLastAd(db([3]), 'W26GK019', adCopy), null);
});
