// v3.0.6 (WNDRR, 21 Dec 2026, Sheridan opening Send to Meta 4 minutes after sending an ad: "There have been too many calls from this
// ad account. Please wait a bit and try again."). The WNDRR Creative App is on Meta's development access tier for ads, with a small
// hourly limit per ad account. When it's used up the app makes no more calls until Meta says it's back, says when to try again,
// and the background sender waits and carries on by itself. The lookups Send to Meta makes are kept for a while; video progress is
// checked every 10 seconds. Meta is stood in for: nothing here reaches Meta, Dropbox or a database.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');
const meta = require('../src/lib/metaWrite');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const ENV = { META_WRITE_TOKEN: 'test-write-token-123', META_AD_ACCOUNT_ID: '2336887073101033', META_PAGE_ID: '111', META_INSTAGRAM_USER_ID: '222', META_URL_TAGS: 'utm_source=meta', META_CREATIVE_LIBRARY_CAMPAIGN_ID: undefined };
async function withMeta(fn) {
  const before = {};
  Object.keys(ENV).forEach((k) => { before[k] = process.env[k]; if (ENV[k] === undefined) delete process.env[k]; else process.env[k] = ENV[k]; });
  meta._resetLimit();
  try { return await fn(); } finally {
    meta._resetLimit();
    Object.keys(ENV).forEach((k) => { if (before[k] === undefined) delete process.env[k]; else process.env[k] = before[k]; });
  }
}
const usageHeader = (o) => JSON.stringify({ 2336887073101033: [{ type: 'ads_management', call_count: 1, total_cputime: 1, total_time: 1, estimated_time_to_regain_access: 0, ads_api_access_tier: 'development_access', ...o }] });
// A stand-in Meta: answer(method, path) -> { body, headers }
function fakeMeta(answer) {
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    const u = new URL(url);
    const method = opts.method || 'GET';
    const p = u.pathname.replace(/^\/v\d+\.\d+/, '');
    calls.push({ method, path: p });
    const { body, headers = {} } = await answer(method, p, calls);
    const status = body && body.error ? (body.error.code === 4 ? 403 : 400) : 200;
    const h = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
    return { ok: status === 200, status, headers: { get: (n) => h.get(n.toLowerCase()) || null }, json: async () => body };
  };
  return { calls, fetchImpl };
}
const TOO_MANY = { error: { message: 'User request limit reached', code: 17, error_subcode: 2446079, error_user_msg: 'There have been too many calls from this ad-account. Wait a bit and try again.' } };

test('Meta\'s usage header is read: the most used of calls, CPU time and time, the wait and the access tier', () => {
  const h = new Map([['x-business-use-case-usage', usageHeader({ call_count: 40, total_cputime: 97, total_time: 60, estimated_time_to_regain_access: 7 })]]);
  assert.deepEqual(meta.readUsage({ get: (n) => h.get(n) || null }), { usedPct: 97, waitMinutes: 7, tier: 'development_access', retryAfterSeconds: null, calls: 40, cpu: 97, time: 60 });
  const none = { usedPct: null, waitMinutes: 0, tier: null, retryAfterSeconds: null, calls: null, cpu: null, time: null };
  assert.deepEqual(meta.readUsage(null), none);
  assert.deepEqual(meta.readUsage({ get: () => 'not json' }), none);
});

test('used up: a plain message with the wait, and no more calls to Meta until it\'s back', () => withMeta(async () => {
  const fake = fakeMeta(() => ({ body: TOO_MANY, headers: { 'x-business-use-case-usage': usageHeader({ call_count: 100, estimated_time_to_regain_access: 12 }) } }));
  const err = await meta._call('GET', '/act_1/campaigns', {}, { fetchImpl: fake.fetchImpl }).catch((e) => e);
  assert.ok(err instanceof meta.MetaWriteError);
  assert.equal(err.rateLimited, true);
  assert.equal(err.status, 429);
  assert.equal(err.code, 'meta_rate_limited');
  assert.equal(err.waitMinutes, 12);
  assert.equal(err.message, "Meta's limit for this ad account is used up for now, so nothing was sent. Try again in about 12 minutes.");
  assert.equal(fake.calls.length, 1);
  assert.ok(meta.waitMs() > 11 * 60000 && meta.waitMs() <= 12 * 60000);

  // the next call doesn't reach Meta (each refused call makes the wait longer)
  const again = await meta._call('GET', '/act_1/adsets', {}, { fetchImpl: fake.fetchImpl }).catch((e) => e);
  assert.equal(again.rateLimited, true);
  assert.match(again.message, /Try again in about 12 minutes\.$/);
  assert.equal(fake.calls.length, 1, 'not asked again');
}));

test('no wait in the answer: 5 minutes; other limit codes count too; other errors are as before', () => withMeta(async () => {
  for (const error of [{ code: 17, message: 'User request limit reached' }, { code: 80004, message: 'too many calls' }, { code: 4, message: 'Application request limit reached' }, { code: 1, error_subcode: 2446079, message: 'x' }]) {
    meta._resetLimit();
    const fake = fakeMeta(() => ({ body: { error } }));
    const err = await meta._call('GET', '/act_1/campaigns', {}, { fetchImpl: fake.fetchImpl }).catch((e) => e);
    assert.equal(err.rateLimited, true, JSON.stringify(error));
    assert.match(err.message, /Try again in about 5 minutes\.$/);
  }
  meta._resetLimit();
  const other = fakeMeta(() => ({ body: { error: { code: 100, message: 'Invalid parameter' } } }));
  const err = await meta._call('GET', '/act_1/campaigns', {}, { fetchImpl: other.fetchImpl }).catch((e) => e);
  assert.equal(err.rateLimited, false);
  assert.equal(err.message, 'Invalid parameter');
  assert.equal(meta.waitMs(), 0);
  // retry-after in seconds
  meta._resetLimit();
  const ra = fakeMeta(() => ({ body: TOO_MANY, headers: { 'Retry-After': '125' } }));
  assert.equal((await meta._call('GET', '/x', {}, { fetchImpl: ra.fetchImpl }).catch((e) => e)).waitMinutes, 3);
}));

test('nearly used up and Meta already gives a wait: the app waits before it\'s refused; a normal answer changes nothing', () => withMeta(async () => {
  const ok = fakeMeta(() => ({ body: { id: '1' }, headers: { 'x-business-use-case-usage': usageHeader({ call_count: 40 }) } }));
  await meta._call('GET', '/act_1', {}, { fetchImpl: ok.fetchImpl });
  assert.equal(meta.waitMs(), 0);
  assert.equal(meta.limitState().usedPct, 40);
  assert.equal(meta.limitState().tier, 'development_access');
  const nearly = fakeMeta(() => ({ body: { id: '1' }, headers: { 'x-business-use-case-usage': usageHeader({ total_cputime: 96, estimated_time_to_regain_access: 3 }) } }));
  assert.deepEqual(await meta._call('GET', '/act_1', {}, { fetchImpl: nearly.fetchImpl }), { id: '1' });
  assert.ok(meta.waitMs() > 2 * 60000);
}));

test('Send to Meta\'s lookups are kept for a while; a new ad or ad set clears the ad sets and batch numbers', () => withMeta(async () => {
  const realFetch = global.fetch;
  const fake = fakeMeta((method, p) => {
    if (method === 'POST') return { body: { id: 'new_1' } };
    if (p.endsWith('/campaigns')) return { body: { data: [{ id: 'c1', name: '#000 Creative Library v3', created_time: '2026-01-01', effective_status: 'ACTIVE' }] } };
    if (p === '/c1/adsets') return { body: { data: [{ id: 's1', name: '#350 Drop 2', created_time: '2026-12-01', effective_status: 'ACTIVE' }] } };
    if (p === '/c1/ads') return { body: { data: [] } };
    return { body: { name: 'WNDRR', username: 'wndrr' } };
  });
  global.fetch = fake.fetchImpl;
  try {
    const camp = await meta.findCreativeLibrary();
    assert.equal(camp.id, 'c1');
    await meta.findCreativeLibrary();
    await meta.adSets('c1');
    await meta.adSets('c1');
    await meta.usedBatchNumbers();
    await meta.usedBatchNumbers();
    await meta.adDefaults('c1');
    await meta.adDefaults('c1');
    await meta.productAd('c1', 'Motor Lodge Box Fit Tee');
    await meta.productAd('c1', 'MOTOR LODGE  BOX FIT TEE');
    const count = (pp) => fake.calls.filter((c) => c.method === 'GET' && c.path === pp).length;
    assert.equal(count('/act_2336887073101033/campaigns'), 1, 'one list of the libraries, for the pick list and the batch numbers (v3.1.8)');
    assert.equal(count('/c1/adsets'), 2, 'the ad sets once, and once for the batch numbers');
    assert.equal(count('/c1/ads'), 1, 'the product\'s newest ad once (the Page and Instagram come from the settings here)');
    // a new ad: the ad sets and batch numbers are asked for again; the campaign and the product's ad aren't
    await meta.createAd('s1', 'cr1', 'An ad');
    await meta.adSets('c1');
    await meta.usedBatchNumbers();
    await meta.findCreativeLibrary();
    await meta.productAd('c1', 'Motor Lodge Box Fit Tee');
    assert.equal(count('/c1/adsets'), 4);
    assert.equal(count('/act_2336887073101033/campaigns'), 1);
    assert.equal(count('/c1/ads'), 1);
    // a stand-in passed in (fetchImpl) is never kept
    const other = fakeMeta(() => ({ body: { data: [] } }));
    await meta.adSets('c1', { fetchImpl: other.fetchImpl });
    await meta.adSets('c1', { fetchImpl: other.fetchImpl });
    assert.equal(other.calls.length, 2);
  } finally {
    global.fetch = realFetch;
  }
}));

test('video progress is checked every 10 seconds (was 5)', () => {
  assert.match(read('src/lib/metaWrite.js'), /async function waitForVideo\(videoId, \{ timeoutMs = 15 \* 60 \* 1000, everyMs = 10000,/);
});

test('the background sender waits for the limit and carries on by itself; nothing is marked failed', () => {
  const route = read('src/routes/aiMeta.js');
  assert.match(route, /if \(err && err\.rateLimited\) \{[^]*?UPDATE \$\{table\} SET meta_status = 'queued', meta_step = 'waiting', meta_error = \$2 WHERE id = \$1[^]*?carries on by itself at about \$\{at\}\.`\]\);\n\s+return true;\n\s+\}/);
  // the rate limit is handled before an ad is marked failed
  assert.ok(route.indexOf('if (err && err.rateLimited)') < route.indexOf("SET meta_status = 'failed', meta_error = $2"));
  assert.match(route, /const wait = meta\.waitMs\(\);\n\s+if \(wait > 0\) \{[^]*?if \(left\) kickLater\(wait\);\n\s+break;/);
  assert.match(route, /laterTimer = setTimeout\(\(\) => \{ laterTimer = null; kick\(\); \}, ms \+ 15 \* 1000\);/);
  assert.match(route, /SET meta_status = 'working', meta_step = 'upload', meta_error = NULL/);
});

test('a waiting ad says so: Waiting for Meta… on the dashboard and View Edits, Waiting for Meta\'s limit in Send to Meta', () => {
  assert.match(read('public/aiBuilder.js'), /v\.meta_status === 'queued' && v\.meta_step === 'waiting'\) return `<span class="aib-chip wait aim-chip" title="\$\{aibAttr\(v\.meta_error \|\| ''\)\}">Waiting for Meta's limit<\/span>`/);
  assert.match(read('public/adsWorkspace.js'), /awSending\(v\) && v\.meta_step === 'waiting'\) status = `<span class="aw-chip wait"[^`]*>Waiting for Meta…<\/span>`/);
  const ctx = vm.createContext({ document: { addEventListener() {}, getElementById: () => null, querySelectorAll: () => [] }, console });
  vm.runInContext(`const escapeHtml = (s) => String(s);
const aibpState = { key: '1|TEE', data: { jobs: [] } };
const state = { currentDropId: 1, currentProduct: { product_code: 'TEE' } };
${read('public/production.js')}
this.prodMetaHtml = prodMetaHtml;`, ctx);
  const row = (step) => ({ id: 2, s: { asset_id: 2, concept_name: 'In the Wild' }, inMeta: [], picked: [], metaFailed: [], metaTotal: 1, uploadedByHand: false, ads: 1,
    sending: [{ id: 9, meta_status: 'queued', meta_step: step, meta_error: step === 'waiting' ? "Meta's limit for this ad account is used up for now. This ad carries on by itself at about 2:15 pm." : null }] });
  const waiting = ctx.prodMetaHtml(row('waiting'));
  assert.match(waiting, /title="Meta&#39;s limit for this ad account is used up for now\. This ad carries on by itself at about 2:15 pm\."|title="Meta's limit/);
  assert.match(waiting, />Waiting for Meta…<\/span><small class="cpd-sub">1 ad · carries on by itself<\/small>$/);
  assert.match(ctx.prodMetaHtml(row(null)), />Uploading…<\/span><small class="cpd-sub">1 ad<\/small>$/);
});

// Measured on live, 21 Dec 2026: opening Send to Meta and sending one ad used about 35–38% of the hour's limit (CPU time and time;
// the number of calls was 1%). The heaviest parts were every ad set's full settings and every old campaign's ad set names.
test('the ad set list is light; the settings a new ad set copies are read for that one ad set only', () => withMeta(async () => {
  const fake = fakeMeta((method, p) => {
    if (method === 'POST') return { body: { id: 'as_new' } };
    if (p === '/c1/adsets') return { body: { data: [{ id: 's9', name: '#350 Drop 2', created_time: '2026-12-01', effective_status: 'ACTIVE', ads: { summary: { total_count: 12 } } }] }, headers: { 'x-business-use-case-usage': usageHeader({ call_count: 1, total_cputime: 12, total_time: 10 }) } };
    if (p === '/s9') return { body: { id: 's9', optimization_goal: 'VALUE', billing_event: 'IMPRESSIONS', promoted_object: { pixel_id: 'px' }, targeting: { geo_locations: { countries: ['AU'] } }, attribution_spec: [{ event_type: 'CLICK_THROUGH', window_days: 7 }] } };
    return { body: {} };
  });
  const realFetch = global.fetch;
  const lines = [];
  const realLog = console.log;
  global.fetch = fake.fetchImpl;
  console.log = (m) => lines.push(String(m));
  try {
    const sets = await meta.adSets('c1');
    assert.equal(sets[0].ad_count, 12);
    assert.equal(sets[0].targeting, undefined);
  } finally {
    global.fetch = realFetch;
    console.log = realLog;
  }
  const listCall = fake.calls[0];
  assert.equal(listCall.path, '/c1/adsets');
  // a stand-in passed in, so the fields can be read
  const seen = [];
  const answer = fakeMeta((method, p) => {
    seen.push({ method, p });
    if (method === 'POST') return { body: { id: 'as_new' } };
    return { body: { id: 's9', optimization_goal: 'VALUE', billing_event: 'IMPRESSIONS', promoted_object: { pixel_id: 'px' }, targeting: { geo_locations: { countries: ['AU'] } } } };
  });
  const id = await meta.createAdSet('c1', '2027-A January #351 Drop 1 Creatives', { id: 's9', name: '#350 Drop 2', ad_count: 12 }, { fetchImpl: answer.fetchImpl });
  assert.equal(id, 'as_new');
  assert.deepEqual(seen.map((c) => `${c.method} ${c.p}`), ['GET /s9', 'POST /act_2336887073101033/adsets'], 'the settings first, then the new ad set');
  // a template that already has its settings isn't read again (as before)
  const direct = fakeMeta(() => ({ body: { id: 'as_2' } }));
  await meta.createAdSet('c1', 'x #352', { id: 's9', targeting: { geo_locations: { countries: ['AU'] } }, optimization_goal: 'VALUE' }, { fetchImpl: direct.fetchImpl });
  assert.equal(direct.calls.length, 1);

  const src = read('src/lib/metaWrite.js');
  assert.match(src, /fields: 'id,name,status,effective_status,created_time,ads\.limit\(0\)\.summary\(true\)',\n\s+limit: 200,/);
  assert.match(src, /const AD_SET_SETTINGS = 'optimization_goal,billing_event,promoted_object,targeting,destination_type,attribution_spec';/);
  assert.deepEqual(lines, ['meta-write: GET /c1/adsets · limit used: calls 1% · CPU 12% · time 10%'], 'one line per call, with the limit used');
}));

test('batch numbers: every library in use is read again after a new ad set (v3.1.8); one with OLD in its name is kept a day', () => withMeta(async () => {
  const fake = fakeMeta((method, p) => {
    if (method === 'POST') return { body: { id: 'x' } };
    if (p.endsWith('/campaigns')) return { body: { data: [{ id: 'old', name: '#000 - OLD WNDRR Creative Library EE', created_time: '2025-01-01' }, { id: 'ugc', name: '#000 UGC - WNDRR Creative Library EE', created_time: '2026-05-01' }, { id: 'new', name: '#000 DROPS - WNDRR Creative Library EE', created_time: '2026-06-01' }] } };
    if (p === '/old/adsets') return { body: { data: [{ name: '2025 #200 Drop' }] } };
    if (p === '/new/adsets') return { body: { data: [{ name: '2026 #350 Drop' }] } };
    if (p === '/ugc/adsets') return { body: { data: [{ name: '2026 #349 UGC' }] } };
    return { body: {} };
  });
  const realFetch = global.fetch;
  const realLog = console.log;
  global.fetch = fake.fetchImpl;
  console.log = () => {};
  try {
    assert.deepEqual((await meta.usedBatchNumbers()).sort(), [200, 349, 350]);
    await meta.createAdSet('new', 'y #351', { id: 's', targeting: {} }); // a write clears the newest campaign's names
    assert.deepEqual((await meta.usedBatchNumbers()).sort(), [200, 349, 350]);
  } finally {
    global.fetch = realFetch;
    console.log = realLog;
  }
  const count = (p) => fake.calls.filter((c) => c.method === 'GET' && c.path === p).length;
  assert.equal(count('/new/adsets'), 2, 'read again after the new ad set');
  assert.equal(count('/ugc/adsets'), 2, 'so is every other library in use: the numbers run across all of them');
  assert.equal(count('/old/adsets'), 1, 'kept');
}));
