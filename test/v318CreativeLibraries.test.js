// v3.1.8 (WNDRR, 29 Dec 2026: "we now have many creative libraries so we need to be able to select which creative library it goes into").
// Send to Meta has a Creative library pick list in every window. Meta, the database and the page are stood in for: nothing leaves here.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const am = require('../src/lib/aiMeta');
const meta = require('../src/lib/metaWrite');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const ENV = { META_WRITE_TOKEN: 'test-write-token-123', META_AD_ACCOUNT_ID: '233', META_PAGE_ID: undefined, META_INSTAGRAM_USER_ID: undefined, META_URL_TAGS: undefined, META_CREATIVE_LIBRARY_CAMPAIGN_ID: undefined };
async function withEnv(extra, fn) {
  const env = { ...ENV, ...extra };
  const was = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  const put = (o) => Object.entries(o).forEach(([k, v]) => { if (v === undefined) delete process.env[k]; else process.env[k] = v; });
  put(env);
  meta._resetLimit();
  try { return await fn(); } finally { put(was); meta._resetLimit(); }
}

// WNDRR's libraries as they were on 29 Dec 2026, shuffled (Meta doesn't promise an order)
const NAME = { drops: '#000 DROPS - WNDRR Creative Library EE', bundles: '#000 BUNDLES & PROMOTIONS - WNDRR Creative Library EE', ugc: '#000 UGC - WNDRR Creative Library EE', core: '#000 CORE - WNDRR Creative Library EE', old: '#000 - OLD WNDRR Creative Library EE' };
const camp = (id, created, extra = {}) => ({ id, name: NAME[id], status: 'PAUSED', effective_status: 'PAUSED', objective: 'OUTCOME_SALES', created_time: created, ...extra });
const CAMPAIGNS = [camp('drops', '2026-11-02'), camp('core', '2026-12-29T03'), camp('old', '2024-09-05'), camp('ugc', '2026-12-29T02'), camp('bundles', '2026-12-29T01')];
const AD = (page, ig, tags) => ({ created_time: '2026-12-29', creative: { object_story_spec: { page_id: page, instagram_user_id: ig }, url_tags: tags } });

// A stand-in for all of Meta: CORE has one ad with no tracking tags, UGC is empty, BUNDLES & PROMOTIONS has an ad set with no number.
function fakeMeta({ campaigns = CAMPAIGNS } = {}) {
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    const u = new URL(url);
    const method = opts.method || 'GET';
    const p = u.pathname.replace(/^\/v\d+\.\d+/, '');
    const params = Object.fromEntries(method === 'GET' ? u.searchParams : new URLSearchParams(opts.body));
    calls.push({ method, path: p, params });
    const answer = () => {
      if (method === 'POST') return { id: `new_${calls.length}` };
      if (p.endsWith('/campaigns')) return { data: campaigns };
      const sets = {
        drops: [{ id: 'd1', name: '2026-L December #345 Drop 2 Creatives', status: 'PAUSED', effective_status: 'PAUSED', created_time: '2026-12-01' }, { id: 'd2', name: '2027-A January #355 Oz Open Capsule Creatives', status: 'ACTIVE', effective_status: 'ACTIVE', created_time: '2026-12-10' }],
        core: [{ id: 'c1', name: '2026-L December #353 Core Creatives', status: 'PAUSED', effective_status: 'PAUSED', created_time: '2026-12-29' }],
        bundles: [{ id: 'b1', name: 'BUNDLE Halo Sets 20% Off', status: 'ACTIVE', effective_status: 'ACTIVE', created_time: '2026-12-29' }],
        old: [{ id: 'o1', name: '2025 #200 Creatives', effective_status: 'PAUSED', created_time: '2025-01-01' }],
      };
      const ads = { drops: [AD('p1', 'ig1', 'tw_source=x')], core: [AD('p1', 'ig1', '')], old: [AD('oldpage', 'oldig', 'old=1')] };
      const m = /^\/(\w+)\/(adsets|ads)$/.exec(p);
      if (m) return { data: (m[2] === 'ads' ? ads : sets)[m[1]] || [] };
      if (p === '/p1') return { name: 'WNDRR' };
      if (p === '/ig1') return { username: 'wndrr' };
      if (/^\/(d1|d2|c1|b1|o1)$/.test(p)) return { id: p.slice(1), optimization_goal: 'VALUE', billing_event: 'IMPRESSIONS', promoted_object: { pixel_id: 'px' }, targeting: { from: p.slice(1) } };
      if (p === '/pinned') return { id: 'pinned', name: 'A pinned campaign', status: 'ACTIVE', created_time: '2020-01-01' };
      return {};
    };
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => answer() };
  };
  return { calls, fetchImpl };
}

test('the libraries: newest first, the OLD one last, archived ones left out; a pinned one first', async () => {
  await withEnv({}, async () => {
    const m = fakeMeta({ campaigns: [...CAMPAIGNS, camp('gone', '2026-12-30', { effective_status: 'ARCHIVED' })] });
    assert.deepEqual((await meta.creativeLibraries({ fetchImpl: m.fetchImpl })).map((c) => c.id), ['core', 'ugc', 'bundles', 'drops', 'old']);
    assert.equal((await meta.findCreativeLibrary({ fetchImpl: m.fetchImpl })).id, 'core');
    await assert.rejects(meta.creativeLibraries({ fetchImpl: fakeMeta({ campaigns: [] }).fetchImpl }), /Couldn't find a campaign with "Creative Library"/);
  });
  await withEnv({ META_CREATIVE_LIBRARY_CAMPAIGN_ID: 'ugc' }, async () => {
    const list = await meta.creativeLibraries({ fetchImpl: fakeMeta().fetchImpl });
    assert.deepEqual(list.map((c) => c.id), ['ugc', 'core', 'bundles', 'drops', 'old']);
    assert.equal(am.suggestLibrary(list, { drop: true }).id, 'ugc');
  });
  await withEnv({ META_CREATIVE_LIBRARY_CAMPAIGN_ID: 'pinned' }, async () => {
    assert.deepEqual((await meta.creativeLibraries({ fetchImpl: fakeMeta().fetchImpl })).map((c) => c.id), ['pinned', 'core', 'ugc', 'bundles', 'drops', 'old']);
  });
});

test('a drop starts on the DROPS library; anything else is asked, never guessed; one library is just used', () => {
  assert.equal(am.suggestLibrary(CAMPAIGNS, { drop: true }).id, 'drops');
  assert.equal(am.suggestLibrary(CAMPAIGNS), null);
  assert.equal(am.suggestLibrary(CAMPAIGNS.filter((c) => c.id !== 'drops'), { drop: true }), null);
  assert.equal(am.suggestLibrary([{ id: 'x', name: '#000 OLD DROPS - Creative Library' }, { id: 'y', name: 'Creative Library' }], { drop: true }), null);
  assert.equal(am.suggestLibrary([CAMPAIGNS[1]]).id, 'core');
  assert.equal(am.suggestLibrary([]), null);
});

test('a library whose ads don\'t say the Page, Instagram or tracking tags gets them from the other libraries, the OLD one last', () => withEnv({}, async () => {
  const m = fakeMeta();
  const core = await meta.adDefaults('core', { fetchImpl: m.fetchImpl });
  assert.deepEqual([core.page_id, core.instagram_user_id, core.url_tags, core.page_name, core.instagram_username], ['p1', 'ig1', 'tw_source=x', 'WNDRR', 'wndrr'], 'CORE\'s one ad has no tags: they come from DROPS');
  const ugc = await meta.adDefaults('ugc', { fetchImpl: m.fetchImpl });
  assert.deepEqual([ugc.page_id, ugc.instagram_user_id, ugc.url_tags], ['p1', 'ig1', 'tw_source=x']);
  assert.ok(!m.calls.some((c) => c.path === '/old/ads'), 'the OLD one isn\'t asked when the others know');
  const drops = fakeMeta();
  await meta.adDefaults('drops', { fetchImpl: drops.fetchImpl });
  assert.deepEqual(drops.calls.map((c) => c.path), ['/drops/ads', '/p1', '/ig1'], 'one that knows everything asks nobody else');
}));

// ---------- The three windows' server side, with the real Meta code talking to the stand-in ----------
const STILL = (id, extra = {}) => ({ id, file_name: `still ${id}.jpg`, size: 1, uploaded_bytes: 1, upload_status: 'ready', no_product: true, from_concept: false, drop_id: null, product_code: null, concept_name: 'GRAPHIC', hook: 'SAVE 40', meta_status: null, meta_payload: null, ...extra });
async function withRoutes({ uploads = [] }, fn) {
  const express = require('express');
  const { pool } = require('../src/db');
  const vocab = require('../src/lib/metaMatchingVocab');
  const apparelmagic = require('../src/lib/apparelmagic');
  const productPageUrl = require('../src/lib/productPageUrl');
  const m = fakeMeta();
  const queued = [];
  const drop = { id: 7, name: 'DECEMBER DROP 2', launch_date: '2026-12-04' };
  const query = async (sql, vals = []) => {
    const s = String(sql);
    const rows = (list) => ({ rows: list, rowCount: list.length });
    if (/UPDATE (meta_uploads|ai_builder_videos) SET meta_status = 'queued', meta_step = NULL/.test(s)) { queued.push({ table: /UPDATE (\w+)/.exec(s)[1], id: vals[0], payload: JSON.parse(vals[1]), adset: vals[2], adsetName: vals[3] }); return rows([{}]); }
    if (/FROM meta_uploads u/.test(s)) return rows(uploads.filter((u) => vals[0].includes(u.id)));
    if (/meta_sent_at IS NOT NULL/.test(s)) return rows([]);
    if (/FROM ai_builder_videos v/.test(s)) return rows([{ id: 31, concept_name: 'In the Wild', hook: 'those panels', picked: true, meta_status: null, runner: 'cloud', brief: { cloud: { footage_path: '/F' } } }]);
    if (/FROM drops/.test(s)) return rows([drop]);
    if (/FROM styles s LEFT JOIN categories/.test(s)) return rows([{ style_code: 'W26MA002BKG', name: 'STREAM PANEL BOX FIT TEE', category_name: 'Box Fit Tee' }]);
    if (/ad_batches/.test(s)) return rows([{ n: 340 }]);
    return rows([]);
  };
  const swaps = [
    [pool, 'query', query], [vocab, 'listCreators', async () => []], [vocab, 'listConcepts', async () => []],
    [apparelmagic, 'configured', () => false], [productPageUrl, 'resolveProductPageUrl', async () => ({ url: 'https://www.wndrr.com/products/x' })],
    [console, 'log', () => {}],
  ];
  const before = swaps.map(([o, k]) => o[k]);
  swaps.forEach(([o, k, v]) => { o[k] = v; });
  const realFetch = global.fetch;
  global.fetch = (url, opts) => (String(url).startsWith('https://graph.facebook.com/') ? m.fetchImpl(url, opts) : realFetch(url, opts));
  const app = express();
  app.use(express.json());
  app.use('/api/ai-meta', require('../src/routes/aiMeta').router);
  app.use('/api/meta-upload', require('../src/routes/metaUpload').router);
  app.use('/api/concept-stills', require('../src/routes/metaUpload').conceptStills);
  const server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const post = async (p, body) => {
    const r = await realFetch(`http://127.0.0.1:${server.address().port}/api${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  try { await withEnv({}, () => fn(post, { m, queued })); } finally {
    server.close();
    global.fetch = realFetch;
    swaps.forEach(([o, k], i) => { o[k] = before[i]; });
  }
}
const LIST = [NAME.bundles, NAME.core, NAME.drops, NAME.ugc, NAME.old];
const SEND = (id, extra = {}) => ({ video_id: id, name: `#356_26-WK53_29-12_*_*_SAVE_Image_Single_*_GRAPHIC_Home Page ${id}`, creator: '*', product_type: 'TEES', primary_text: 'a', headline: 'b', link: 'https://www.wndrr.com', ...extra });

test('Meta Upload: every library to pick from (OLD last), none picked to start with; picking one gets its ad sets', () => withRoutes({ uploads: [STILL(1)] }, async (post, { m }) => {
  const r = await post('/meta-upload/preview', { video_ids: [1], choose_library: true });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.libraries.map((l) => l.name), LIST);
  assert.equal(r.body.campaign, null, 'nothing is guessed');
  assert.deepEqual([r.body.adsets, r.body.page, r.body.suggested_adset_id], [[], null, null]);
  assert.match(r.body.new_adset_name, /#356 Misc Creatives$/, 'the next number across every library (355 is in DROPS)');
  assert.ok(!m.calls.some((c) => /\/ads$/.test(c.path)), 'no library\'s ads are read before one is picked');

  const core = await post('/meta-upload/library', { campaign_id: 'core' });
  assert.deepEqual([core.body.campaign, core.body.adsets.map((s) => s.id), core.body.settings_from], [{ id: 'core', name: NAME.core, on: false }, ['c1'], null]);
  assert.deepEqual([core.body.page.name, core.body.instagram.username], ['WNDRR', 'wndrr']);
  const ugc = await post('/meta-upload/library', { campaign_id: 'ugc' });
  assert.deepEqual([ugc.body.campaign.name, ugc.body.adsets, ugc.body.settings_from], [NAME.ugc, [], NAME.core], 'an empty one says where a new ad set\'s settings come from');
  const none = await post('/meta-upload/library', {});
  assert.deepEqual([none.status, none.body.error], [400, 'Pick a creative library first.']);
  const gone = await post('/meta-upload/library', { campaign_id: 'something-else' });
  assert.equal(gone.status, 400, 'only a creative library can be picked, never another campaign');
}));

test('Meta Upload: the ads go into the library picked: its own ad set, or a new one made there (an empty library copies another one\'s settings)', () => withRoutes({ uploads: [STILL(1), STILL(2)] }, async (post, { m, queued }) => {
  const made = await post('/meta-upload/send', { campaign_id: 'ugc', adset: { name: '2026-L December #356 Misc Creatives' }, ads: [SEND(1), SEND(2)] });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.deepEqual(made.body.campaign, { id: 'ugc', name: NAME.ugc });
  const post1 = m.calls.filter((c) => c.method === 'POST');
  assert.equal(post1.length, 1);
  assert.equal(post1[0].path, '/act_233/adsets');
  assert.deepEqual([post1[0].params.campaign_id, post1[0].params.status, JSON.parse(post1[0].params.targeting)], ['ugc', 'PAUSED', { from: 'c1' }]);
  assert.deepEqual(queued.map((q) => [q.id, q.payload.campaign_id, q.adset === made.body.adset.id]), [[1, 'ugc', true], [2, 'ugc', true]]);

  queued.length = 0;
  const own = await post('/meta-upload/send', { campaign_id: 'drops', adset: { id: 'd2' }, ads: [SEND(1)] });
  assert.equal(own.status, 200, JSON.stringify(own.body));
  assert.deepEqual([own.body.campaign.id, own.body.adset], ['drops', { id: 'd2', name: '2027-A January #355 Oz Open Capsule Creatives', new: false }]);
  assert.match(queued[0].payload.name, /^#355_/);
  assert.equal(m.calls.filter((c) => c.method === 'POST').length, 1, 'no ad set made for an existing one');
}));

test('nothing goes in without a library, into a campaign that isn\'t one, or into another library\'s ad set', () => withRoutes({ uploads: [STILL(1)] }, async (post, { m, queued }) => {
  const tries = [
    [{ campaign_id: '', adset: { name: 'x #356' } }, /Pick a creative library first/],
    [{ campaign_id: null, adset: { name: 'x #356' } }, /Pick a creative library first/],
    [{ campaign_id: '120211', adset: { name: 'x #356' } }, /isn't in Meta any more/],
    [{ campaign_id: 'core', adset: { id: 'd2' } }, /That ad set isn't in #000 CORE - WNDRR Creative Library EE any more/],
  ];
  for (const [body, why] of tries) {
    const r = await post('/meta-upload/send', { ...body, ads: [SEND(1)] });
    assert.equal(r.status, 400);
    assert.match(r.body.error, why);
  }
  assert.deepEqual([queued.length, m.calls.filter((c) => c.method === 'POST').length], [0, 0]);
}));

test('Upcoming Drops: a product\'s ads and a concept\'s stills start on DROPS with the drop\'s ad set, and can go into another library', () => withRoutes({ uploads: [STILL(5, { from_concept: true, no_product: false, drop_id: 7, product_code: 'W26MA002' })] }, async (post, { queued }) => {
  const who = { drop_id: 7, product_code: 'W26MA002' };
  const ads = await post('/ai-meta/preview', { ...who, video_ids: [31], choose_library: true });
  assert.equal(ads.status, 200, JSON.stringify(ads.body));
  assert.deepEqual([ads.body.campaign.id, ads.body.suggested_adset_id, ads.body.drop_id], ['drops', 'd1', 7]);
  assert.deepEqual(ads.body.libraries.map((l) => l.name), LIST);
  const stills = await post('/concept-stills/preview', { video_ids: [5], choose_library: true });
  assert.equal(stills.status, 200, JSON.stringify(stills.body));
  assert.deepEqual([stills.body.campaign.id, stills.body.suggested_adset_id], ['drops', 'd1']);
  // swapped to CORE, then back: the drop's own ad set is suggested again
  assert.equal((await post('/ai-meta/library', { campaign_id: 'core', drop_id: 7 })).body.suggested_adset_id, null);
  assert.equal((await post('/concept-stills/library', { campaign_id: 'drops', drop_id: 7 })).body.suggested_adset_id, 'd1');
  const sent = await post('/ai-meta/send', { ...who, campaign_id: 'core', adset: { id: 'c1' }, ads: [SEND(31)] });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.deepEqual([queued[0].table, queued[0].payload.campaign_id, queued[0].adset], ['ai_builder_videos', 'core', 'c1']);
}));

// v3.1.9: the live CORE and UGC libraries' ad sets are named "#K - HALO TRACKSHORT" and "#C MARCH 2027 UGC", with no number
test('an ad set with no number in its name: the ads go in, named with the number typed in the window', () => withRoutes({ uploads: [STILL(1)] }, async (post, { m, queued }) => {
  const r = await post('/meta-upload/preview', { video_ids: [1], choose_library: true });
  assert.equal(r.body.next_batch, 356, 'the next free one, filled in for them');
  const go = (batch, adset = { id: 'b1' }) => post('/meta-upload/send', { campaign_id: 'bundles', adset, batch, ads: [SEND(1, { name: '#999_26-WK53_29-12_*_*_SAVE_Image_Single_*_GRAPHIC_Home Page' })] });
  for (const bad of [undefined, null, '', 'abc', 0, -3, 1234567, '35 6']) {
    const no = await go(bad);
    assert.equal(no.status, 400, String(bad));
    assert.match(no.body.error, /"BUNDLE Halo Sets 20% Off" has no #number in its name, so type the batch number/);
  }
  assert.equal(queued.length, 0);
  const sent = await go(356);
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.deepEqual([queued[0].adset, queued[0].payload.campaign_id, queued[0].payload.name], ['b1', 'bundles', '#356_26-WK53_29-12_*_TEES_SAVE_Image_Single_*_GRAPHIC_Home Page']);
  assert.equal(m.calls.filter((c) => c.method === 'POST').length, 0, 'the ad set itself is left as it is');
  // a number in the ad set's name always wins
  await post('/meta-upload/send', { campaign_id: 'drops', adset: { id: 'd2' }, batch: 12, ads: [SEND(1)] });
  assert.match(queued[1].payload.name, /^#355_/);
  // a new ad set can be named the way CORE's are
  const made = await go('#357', { name: '#K - HALO TRACKSHORT' });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.match(queued[2].payload.name, /^#357_/);
  assert.equal(m.calls.find((c) => c.method === 'POST').params.name, '#K - HALO TRACKSHORT');
}));

test('the next free number counts the ads this app has sent, not only the ad sets\' names', () => {
  const src = read('src/routes/aiMeta.js');
  ['ai_builder_videos', 'meta_uploads'].forEach((t) => assert.match(src, new RegExp(`substring\\(meta_payload->>'name' from '\\^#\\(\\[0-9\\]\\{1,5\\}\\)_'\\)::int\\), 0\\) FROM ${t} WHERE meta_payload IS NOT NULL`), t));
});

test('a page opened before v3.1.8 (no pick list) keeps doing what it says: the newest library', () => withRoutes({ uploads: [STILL(1)] }, async (post) => {
  const r = await post('/meta-upload/preview', { video_ids: [1] });
  assert.deepEqual([r.body.campaign.id, r.body.adsets.length], ['core', 1]);
  const sent = await post('/meta-upload/send', { adset: { id: 'c1' }, ads: [SEND(1)] });
  assert.equal(sent.body.campaign.id, 'core');
}));

test('the background sender uses the Page and tags of the library each ad goes into', () => {
  const src = read('src/routes/aiMeta.js');
  assert.match(src, /const defaults = await accountDefaults\(ad\.campaign_id\);/);
  assert.match(src, /return meta\.adDefaults\(campaignId \|\| \(await meta\.findCreativeLibrary\(\)\)\.id\);/, 'an ad queued before v3.1.8 has no library on it');
});

// ---------- The window ----------
function openWindow(answers) {
  const els = {};
  const el = (id) => { els[id] = els[id] || { id, innerHTML: '', textContent: '', disabled: false, hidden: true, addEventListener() {}, querySelectorAll: () => [], classList: { contains: () => false, add() {}, remove() {}, toggle() {} } }; return els[id]; };
  const asked = [];
  const toasts = [];
  const ctx = vm.createContext({
    console, URL, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {},
    document: { getElementById: el, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], hidden: false },
    window: {}, localStorage: { getItem: () => null, setItem() {} }, navigator: {},
    escapeHtml: (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'),
    openModal() {}, closeModal() {}, toast: (t) => toasts.push(t), muLoad() {}, csRefresh() {},
    api: async (p, o) => { const body = JSON.parse(o.body); asked.push({ p, body }); const a = answers[p]; const out = typeof a === 'function' ? await a(body) : a; if (out instanceof Error) throw out; return JSON.parse(JSON.stringify(out)); },
  });
  vm.runInContext(`${read('public/aiBuilder.js')}\nthis.w = { aimState, aimLoad, aimChooseLibrary, aimSend, aimClose, aimChooseAdset, aimTypeBatch, aimTypeNewName };`, ctx);
  const html = () => els['aim-modal-body'].innerHTML;
  return { ...ctx.w, asked, toasts, html, send: () => { ctx.aimRefreshSend(); return el('aim-send').disabled; }, note: () => el('aim-need-note').textContent };
}
const VIEW = (id, extra = {}) => ({ campaign: { id, name: NAME[id], on: false }, adsets: [], suggested_adset_id: null, settings_from: null, page: { id: 'p1', name: 'WNDRR' }, instagram: { id: 'ig1', username: 'wndrr' }, ...extra });
const PREVIEW = (extra = {}) => ({
  libraries: LIST.map((name) => ({ id: Object.keys(NAME).find((k) => NAME[k] === name), name })), drop_id: null, campaign: null, adsets: [], suggested_adset_id: null, page: null, instagram: null, settings_from: null, next_batch: 356,
  new_adset_name: '2026-L December #356 Misc Creatives', items: [{ video_id: 1, is_still: true, name: '#—_a', creator: '*', primary_text: 'Typed', headline: 'h', link: 'https://x' }], ...extra,
});

test('the window: a red "Pick a creative library…" first, and Create stays off until one is picked; the ads keep what was typed', async () => {
  const w = openWindow({
    '/meta-upload/preview': PREVIEW(),
    '/meta-upload/library': (b) => VIEW(b.campaign_id, b.campaign_id === 'ugc' ? { settings_from: NAME.core } : { adsets: [{ id: 'c1', name: '#353 Core', on: false }] }),
    '/meta-upload/send': { queued: 1, campaign: { id: 'ugc', name: NAME.ugc }, adset: { id: 'n', name: '2026-L December #356 Misc Creatives', new: true } },
  });
  await w.aimLoad({ mode: 'upload' }, { video_ids: [1] });
  assert.equal(w.asked[0].body.choose_library, true);
  assert.match(w.html(), /<label class="aim-label need">Creative library\s+<select[^>]*id="aim-library"[^>]*>\s+<option value="" selected disabled>Pick a creative library…<\/option>/);
  assert.match(w.html(), /BUNDLES &amp; PROMOTIONS/);
  assert.doesNotMatch(w.html(), />Ad set\s|New ad set name|switched off in Meta|From the Page/, 'nothing about an ad set or campaign before then');
  assert.equal(w.send(), true);
  assert.match(w.note(), /Pick a creative library first/);
  await w.aimSend();
  assert.equal(w.asked.length, 1, 'nothing is sent');

  w.aimState.items[0].primary_text = 'Typed by hand';
  await w.aimChooseLibrary('ugc');
  assert.deepEqual(w.asked[1], { p: '/meta-upload/library', body: { campaign_id: 'ugc', drop_id: null } });
  assert.match(w.html(), /<label class="aim-label">Creative library/);
  assert.match(w.html(), /<option value="ugc" selected>/);
  assert.match(w.html(), /New ad set name/);
  assert.match(w.html(), /This library has no ad sets yet, so the new one copies its settings[^<]*<b>#000 CORE/);
  assert.match(w.html(), /The campaign <b>#000 UGC - WNDRR Creative Library EE<\/b> is switched off in Meta\. The new ad set goes in <b>switched off<\/b>/);
  assert.match(w.html(), /Typed by hand/);
  assert.equal(w.send(), false);
  assert.equal(w.note(), '');

  await w.aimSend();
  const sent = w.asked[2];
  assert.deepEqual([sent.p, sent.body.campaign_id, sent.body.adset], ['/meta-upload/send', 'ugc', { name: '2026-L December #356 Misc Creatives' }]);
  assert.match(w.toasts[0], /into the new ad set “2026-L December #356 Misc Creatives” in #000 UGC - WNDRR Creative Library EE, switched on/);
});

test('the window: changing library starts the ad set again; a slow answer for one no longer picked is ignored; a failure asks again', async () => {
  let release;
  const slow = new Promise((resolve) => { release = resolve; });
  const w = openWindow({
    '/ai-meta/preview': PREVIEW({ ...VIEW('drops', { adsets: [{ id: 'd1', name: '#345 Drop 2', on: true }], suggested_adset_id: 'd1' }), drop_id: 7 }),
    '/ai-meta/library': async (b) => {
      if (b.campaign_id === 'core') { await slow; return VIEW('core', { adsets: [{ id: 'c1', name: '#353 Core' }] }); }
      if (b.campaign_id === 'bundles') return new Error("Couldn't reach Meta. Try again in a minute.");
      return VIEW(b.campaign_id, b.campaign_id === 'drops' ? { adsets: [{ id: 'd1', name: '#345 Drop 2', on: true }], suggested_adset_id: 'd1' } : {});
    },
  });
  await w.aimLoad({ mode: 'drop' }, { video_ids: [1] });
  assert.deepEqual([w.aimState.library, w.aimState.adset], ['drops', 'd1'], 'a drop starts on DROPS and its own ad set');
  assert.equal(w.send(), false);
  const first = w.aimChooseLibrary('core');
  assert.match(w.html(), /Getting its ad sets from Meta…/);
  assert.equal(w.send(), true, 'nothing can be sent while it loads');
  await w.aimChooseLibrary('ugc');
  release();
  await first;
  assert.deepEqual([w.aimState.library, w.aimState.data.campaign.id, w.aimState.adset, w.aimState.libraryLoading], ['ugc', 'ugc', 'new', false]);
  await w.aimChooseLibrary('drops');
  assert.equal(w.aimState.adset, 'd1');
  await w.aimChooseLibrary('bundles');
  assert.equal(w.aimState.library, '', 'back to picking: never left on a library it knows nothing about');
  assert.match(w.html(), /Couldn't open that creative library: Couldn't reach Meta\. Try again in a minute\. Pick it again to retry\./);
  assert.equal(w.send(), true);
});

test('the window: an ad set with no number shows a Batch number box with the next free one; clearing it stops Create; one with a number hides it', async () => {
  const w = openWindow({
    '/meta-upload/preview': PREVIEW(),
    '/meta-upload/library': (b) => VIEW(b.campaign_id, { adsets: [{ id: 'u1', name: '#C MARCH 2027 UGC', on: false }, { id: 'u2', name: '2027-C March #349 UGC', on: false }] }),
    '/meta-upload/send': { queued: 1, campaign: { id: 'ugc', name: NAME.ugc }, adset: { id: 'u1', name: '#C MARCH 2027 UGC', new: false } },
  });
  const row = () => (/<label class="([^"]*)" id="aim-batch-row" (hidden)?>/.exec(w.html()) || []).slice(1);
  await w.aimLoad({ mode: 'upload' }, { video_ids: [1] });
  assert.deepEqual(row(), [], 'not before a library is picked');
  await w.aimChooseLibrary('ugc');
  assert.deepEqual(row(), ['aim-label', 'hidden'], 'the suggested new name has its own number');
  w.aimChooseAdset('u1');
  assert.deepEqual(row(), ['aim-label', undefined]);
  assert.match(w.html(), /value="356" oninput="aimTypeBatch/);
  assert.match(w.aimState.items[0].name, /^#356_/);
  assert.equal(w.send(), false);
  w.aimTypeBatch('');
  assert.equal(w.send(), true);
  assert.match(w.note(), /Type a batch number first/);
  w.aimTypeBatch('#328');
  assert.match(w.aimState.items[0].name, /^#328_/);
  assert.equal(w.send(), false);
  await w.aimSend();
  assert.deepEqual([w.asked[2].body.adset, w.asked[2].body.batch, w.asked[2].body.ads[0].name], [{ id: 'u1' }, 328, '#328_a']);

  await w.aimLoad({ mode: 'upload' }, { video_ids: [1] });
  await w.aimChooseLibrary('ugc');
  w.aimChooseAdset('u2');
  assert.deepEqual(row(), ['aim-label', 'hidden']);
  assert.match(w.aimState.items[0].name, /^#349_/);
  // a new ad set named like the ones in CORE
  w.aimChooseAdset('new');
  w.aimTypeNewName('#K - NEW SHORT');
  assert.match(w.aimState.items[0].name, /^#356_/);
  assert.equal(w.send(), false);
});
