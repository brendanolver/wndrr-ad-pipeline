// UGC module (docs/ugc-module.md): the pure parts, plus the gates around the two external writes. No database, no network.
// apparelmagic.js loads db.js (for its cache), which wants a URL; nothing here connects.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
//   npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const address = require('../src/lib/ugc/address');
const am = require('../src/lib/ugc/amOrders');
const shippit = require('../src/lib/ugc/shippit');
const ugcBrief = require('../src/lib/ugc/brief');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const SHIP_TO = { name: 'Jess Lee', address_line1: '12 Smith St', address_line2: 'Unit 4', suburb: 'Fitzroy', state: 'Victoria', postcode: '3065', country: 'Australia', phone: '0400 000 000' };

// A fake fetch that records every call and answers with the given status and body.
function fakeFetch(status, body) {
  const calls = [];
  const fn = async (url, opts) => {
    calls.push({ url, opts });
    return { status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) };
  };
  fn.calls = calls;
  return fn;
}
const amLive = (extra = {}) => am.settings({ AM_SUBDOMAIN: 'wndrr', AM_TOKEN: 'secret-token', UGC_AM_CUSTOMER_ID: '77', UGC_AM_WAREHOUSE_ID: '2', UGC_AM_CURRENCY_ID: '1', UGC_AM_ORDERS_MODE: 'live', ...extra });
const shLive = (extra = {}) => shippit.settings({ SHIPPIT_API_KEY: 'shippit-key', SHIPPIT_ENVIRONMENT: 'staging', UGC_SHIPPIT_MODE: 'live', ...extra });

// ---------- address and parcel ----------
test('Australian addresses: state names become codes, and the postcode must belong to the state', () => {
  assert.equal(address.auStateCode('Victoria'), 'VIC');
  assert.equal(address.auStateCode('nsw'), 'NSW');
  assert.deepEqual(address.shipToProblems(SHIP_TO, 'jess@example.com'), []);
  assert.ok(address.shipToProblems({ ...SHIP_TO, postcode: '2000' }, 'jess@example.com').length, 'a NSW postcode in VIC is refused');
  assert.ok(address.shipToProblems({ ...SHIP_TO, postcode: '306' }, 'jess@example.com').length, 'three digits is not a postcode');
  assert.ok(address.shipToProblems({ ...SHIP_TO, country: 'New Zealand' }, 'jess@example.com').length, 'overseas is refused');
  assert.ok(address.shipToProblems({ ...SHIP_TO, suburb: '' }, 'jess@example.com').length);
  assert.ok(address.shipToProblems(SHIP_TO, '').some((p) => /email/.test(p)), 'Shippit needs an email');
});

test('parcel weight: ApparelMagic weights in kg, 500 g each when missing, over 5 kg is by hand', () => {
  assert.equal(address.gramsFromAmWeight('0.35'), 350);
  const w = address.parcelWeight([{ grams: 350, quantity: 2, sku_alt: 'A' }, { grams: null, quantity: 1, product_name: 'Tee', sku_alt: 'B' }]);
  assert.equal(w.ok, true);
  assert.equal(w.grams, 1200);
  assert.equal(w.estimated.length, 1);
  assert.equal(address.parcelSizeFor(1200).name, 'Satchel 2kg');
  const heavy = address.parcelWeight([{ grams: 600, quantity: 10, sku_alt: 'C' }]);
  assert.equal(heavy.ok, false);
  assert.equal(address.parcelSizeFor(heavy.grams), null);
});

// ---------- ApparelMagic ----------
test('ApparelMagic orders stay off unless every setting is there AND the live switch is on', () => {
  assert.equal(am.settings({}).mode, 'preview');
  assert.equal(amLive({ UGC_AM_ORDERS_MODE: '' }).mode, 'preview');
  assert.equal(amLive({ UGC_AM_CUSTOMER_ID: '' }).mode, 'preview');
  assert.equal(amLive({ AM_TOKEN: '' }).mode, 'preview');
  assert.equal(amLive().mode, 'live');
  const pub = JSON.stringify(am.publicStatus(amLive()));
  assert.doesNotMatch(pub, /secret-token|wndrr/, 'the public status never carries the token or subdomain');
  assert.ok(am.publicStatus(amLive({ UGC_AM_CUSTOMER_ID: '' })).blockers.length, 'a half-set live switch says why it is off');
});

test('SKU lookup only trusts rows whose own sku_alt matches, and exactly one SKU', async () => {
  const get = (rows) => async () => ({ status: 200, data: { response: rows } });
  const ok = await am.lookupSku('AB1234567CDM', { get: get([{ sku_alt: 'AB1234567CDM', sku_id: '991', price: '89.95', weight: '0.4' }, { sku_alt: 'OTHER', sku_id: '5' }]) });
  assert.deepEqual(ok, { ok: true, sku_id: '991', price: '89.95', grams: 400 });
  assert.equal((await am.lookupSku('AB1234567CDM', { get: get([{ sku_alt: 'OTHER', sku_id: '5' }]) })).ok, false, 'an ignored filter returns nothing usable');
  assert.equal((await am.lookupSku('X', { get: get([{ sku_alt: 'X', sku_id: '1' }, { sku_alt: 'X', sku_id: '2' }]) })).ok, false, 'two SKUs is ambiguous');
  assert.equal((await am.lookupSku('X', { get: async () => { throw new Error('boom https://wndrr.app.apparelmagic.com?token=secret'); } })).problem.includes('secret'), false);
});

test('the gift order payload: 100% discount, customer PO, due date, priced lines, no token', () => {
  const p = am.buildOrderPayload({ settings: amLive(), customerPo: 'UGC-4-1', today: '2026-12-14', lines: [{ sku_id: '991', quantity: 2, price: '89.95' }], notes: 'UGC gift' });
  assert.deepEqual(p.header, { customer_id: '77', warehouse_id: '2', currency_id: '1', customer_po: 'UGC-4-1', date_due: '2026-12-21', pct_discount: '100', notes: 'UGC gift' });
  assert.deepEqual(p.items, [{ sku_id: '991', qty: '2', unit_price: '89.95', is_taxable: '1' }]);
  assert.doesNotMatch(JSON.stringify(p), /secret-token/);
});

test('createOrder refuses to call out unless live, and never follows a redirect', async () => {
  const f = fakeFetch(200, { response: [{ order_id: '12345' }] });
  const off = await am.createOrder(am.settings({}), { header: {}, items: [] }, { fetchImpl: f });
  assert.equal(off.ok, false);
  assert.equal(f.calls.length, 0, 'no request at all when the switch is off');

  const done = await am.createOrder(amLive(), { header: {}, items: [] }, { fetchImpl: f });
  assert.deepEqual(done, { ok: true, order_id: '12345' });
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].url, `https://wndrr.app.apparelmagic.com/${am.CREATE_ORDER_PATH}`);
  assert.equal(f.calls[0].opts.method, 'POST');
  assert.equal(f.calls[0].opts.redirect, 'manual');
  assert.equal(JSON.parse(f.calls[0].opts.body).token, 'secret-token', 'the token travels in the body only');
});

test('an unclear ApparelMagic answer is "uncertain" (never retried); a clear refusal is not', async () => {
  assert.equal((await am.createOrder(amLive(), {}, { fetchImpl: fakeFetch(200, { response: [] }) })).uncertain, true);
  assert.equal((await am.createOrder(amLive(), {}, { fetchImpl: fakeFetch(502, 'Bad gateway') })).uncertain, true);
  assert.equal((await am.createOrder(amLive(), {}, { fetchImpl: async () => { throw new Error('socket hang up'); } })).uncertain, true);
  assert.equal((await am.createOrder(amLive(), {}, { fetchImpl: fakeFetch(302, '') })).uncertain, false);
  assert.equal((await am.createOrder(amLive(), {}, { fetchImpl: fakeFetch(400, { error: 'bad sku' }) })).uncertain, false);
  const failed = await am.createOrder(amLive(), {}, { fetchImpl: async () => { throw new Error('https://wndrr.app.apparelmagic.com secret-token'); } });
  assert.doesNotMatch(failed.problem, /secret|apparelmagic\.com/, 'a network error never echoes the URL or token');
});

// ---------- Shippit ----------
test('Shippit stays off unless key, environment AND the live switch are all set; a missing environment is never production', () => {
  assert.equal(shippit.settings({ SHIPPIT_API_KEY: 'k', UGC_SHIPPIT_MODE: 'live' }).mode, 'preview');
  assert.equal(shLive({ UGC_SHIPPIT_MODE: '' }).mode, 'preview');
  assert.equal(shLive().mode, 'live');
  assert.equal(shLive({ UGC_SHIPPIT_MODE: '' }).canTrack, true, 'tracking (a read) needs only the key and environment');
  assert.doesNotMatch(JSON.stringify(shippit.publicStatus(shLive())), /shippit-key/);
});

test('the Shippit order: Express, validated, a prefixed invoice (never a bare number), AU only, metres and kg', () => {
  const { order } = shippit.buildOrder({ customer_po: 'UGC-4-1', am_order_id: '12345', ship_to: SHIP_TO, email: 'jess@example.com', lines: [{ product_name: 'Tee', sku_alt: 'AB1234567CDM', quantity: 2 }] }, 800);
  assert.equal(order.courier_type, 'express');
  assert.equal(order.validate, true);
  assert.equal(order.retailer_invoice, 'WNDRR UGC 12345');
  assert.doesNotMatch(order.retailer_invoice, /^\d+$/);
  assert.equal(order.retailer_reference, 'UGC-4-1');
  assert.doesNotMatch(order.retailer_reference, /^AMB-/, "never Tuesday's ambassador prefix");
  assert.equal(order.delivery_state, 'VIC');
  assert.equal(order.delivery_country_code, 'AU');
  assert.equal(order.delivery_address, '12 Smith St, Unit 4');
  assert.deepEqual(order.parcel_attributes, [{ qty: 1, length: 0.35, width: 0.28, depth: 0.04, weight: 0.8 }]);
  assert.deepEqual(order.user_attributes, { email: 'jess@example.com', first_name: 'Jess', last_name: 'Lee' });
  assert.equal(order.receiver_contact_number, '0400 000 000');
  assert.throws(() => shippit.buildOrder({ ship_to: SHIP_TO, lines: [] }, 6000), 'no satchel over 5 kg');
});

test('Shippit createOrder: nothing sent unless live; staging URL; tracking number read from the answer', async () => {
  const f = fakeFetch(200, { response: { tracking_number: 'PPabc123', tracking_url: 'https://app.shippit.com/tracking/PPabc123' } });
  assert.equal((await shippit.createOrder(shLive({ UGC_SHIPPIT_MODE: '' }), {}, { fetchImpl: f })).ok, false);
  assert.equal(f.calls.length, 0);
  const done = await shippit.createOrder(shLive(), { order: {} }, { fetchImpl: f });
  assert.deepEqual(done, { ok: true, tracking_number: 'PPabc123', tracking_url: 'https://app.shippit.com/tracking/PPabc123' });
  assert.equal(f.calls[0].url, 'https://app.staging.shippit.com/api/3/orders');
  assert.equal(f.calls[0].opts.method, 'POST');
  assert.equal(f.calls[0].opts.redirect, 'manual');
  assert.equal(f.calls[0].opts.headers.Authorization, 'Bearer shippit-key');
  assert.equal((await shippit.createOrder(shLive(), {}, { fetchImpl: fakeFetch(422, { error: 'invalid suburb' }) })).uncertain, false);
  assert.equal((await shippit.createOrder(shLive(), {}, { fetchImpl: fakeFetch(200, { response: {} }) })).uncertain, true);
  assert.equal((await shippit.createOrder(shLive(), {}, { fetchImpl: async () => { throw new Error('reset'); } })).uncertain, true);
});

test('Shippit tracking: the newest event wins, and "completed" means delivered', () => {
  const t = shippit.parseTracking({ response: { track: [
    { status: 'in_transit', date: '2026-12-10T09:00:00+11:00' },
    { status: 'completed', date: '2026-12-12T14:00:00+11:00' },
    { status: 'with_driver', date: '2026-12-12T08:00:00+11:00' },
  ] } });
  assert.equal(t.state, 'completed');
  assert.equal(t.delivered, true);
  assert.equal(t.delivered_on, '2026-12-12');
  assert.equal(shippit.parseTracking({ response: { track: [] } }).ok, false);
  assert.equal(shippit.cleanTrackingNumber('../../orders'), null);
});

test('tracking lookups are GETs to the escaped tracking number only', async () => {
  const f = fakeFetch(200, { response: { track: [{ status: 'in_transit', date: '2026-12-10' }] } });
  const t = await shippit.trackingLookup(shLive(), 'PPabc123', { fetchImpl: f });
  assert.equal(t.ok, true);
  assert.equal(f.calls[0].opts.method, 'GET');
  assert.equal(f.calls[0].url, 'https://app.staging.shippit.com/api/3/orders/PPabc123/tracking');
  assert.equal((await shippit.trackingLookup(shLive(), 'bad/../x', { fetchImpl: f })).ok, false);
  assert.equal(f.calls.length, 1);
});

// ---------- Claude brief ----------
test('the Claude brief: JSON is read even inside code fences, trimmed to limits, and never sent an address', async () => {
  const text = '```json\n{"hooks":["one","two"],"script":[{"beat":"Hook","line":"Hi","shot":"Close up"},{"beat":"x"}],"shots":["a"],"dos":["b"],"donts":["c"],"caption_ideas":["d"],"extra":"ignored"}\n```';
  const b = ugcBrief.parseBrief(text);
  assert.deepEqual(b.hooks, ['one', 'two']);
  assert.equal(b.script.length, 1, 'a beat with no line or shot is dropped');
  assert.equal(b.extra, undefined);
  assert.equal(ugcBrief.parseBrief('Sorry, I cannot help with that.'), null);
  assert.equal(ugcBrief.normaliseBrief({ hooks: [], script: [], shots: [] }), null);
  assert.equal(ugcBrief.normaliseBrief({ hooks: Array(20).fill('h') }).hooks.length, ugcBrief.LIMITS.hooks);

  let sent;
  const out = await ugcBrief.writeBrief(
    { brief: { title: 'Summer', videos_requested: 2, direction: 'Show the pocket' }, creator: { name: 'Jess Lee', ...SHIP_TO, email: 'jess@example.com' }, products: [{ style_code: 'AB1234567CD', product_name: 'Tee', size: 'M' }] },
    { call: async (req) => { sent = req; return { text, model: 'claude-test' }; } },
  );
  assert.equal(out.model, 'claude-test');
  const prompt = JSON.stringify(sent);
  assert.match(prompt, /Show the pocket/);
  assert.doesNotMatch(prompt, /Smith St|3065|Fitzroy|jess@example\.com|0400/, 'no address, email or phone goes to Claude');
  await assert.rejects(() => ugcBrief.writeBrief({ brief: {}, creator: {}, products: [] }, { call: async () => ({ text: 'nope', model: 'm' }) }), /brief/);
});

// ---------- static guards ----------
test('only amOrders.createOrder and shippit.createOrder write outside the app, and the ApparelMagic client stays GET-only', () => {
  const dir = path.join(__dirname, '..', 'src', 'lib', 'ugc');
  for (const f of fs.readdirSync(dir)) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    const posts = (src.match(/method:\s*['"](POST|PUT|PATCH|DELETE)['"]/g) || []).length;
    if (f === 'amOrders.js') assert.equal(posts, 1, f);
    else assert.equal(posts, 0, `${f} has no write verbs of its own`);
    assert.doesNotMatch(src, /https?\.request|axios|node-fetch/, f);
  }
  const sh = read('src/lib/ugc/shippit.js');
  assert.equal((sh.match(/call\(s, 'POST'/g) || []).length, 1, 'one Shippit POST');
  assert.doesNotMatch(sh, /['"`]\/(labels?|book|cancel)/, 'no label, booking or cancel calls');
  assert.doesNotMatch(read('src/lib/ugc/gifting.js'), /\bfetch\(/, 'gifting only reaches out through the two audited modules');
  assert.doesNotMatch(read('src/routes/ugc.js'), /\bfetch\(|metaWrite|metaAds/, 'the UGC routes never call Meta or fetch directly');
});

test('UGC is wired in like the other modules, behind its own permission', () => {
  assert.ok(require('../src/lib/permissions').ALL_MODULE_KEYS.includes('ugc'));
  assert.match(read('src/server.js'), /app\.use\('\/api\/ugc', requireAuth, requireModuleAccess\('ugc'\), require\('\.\/routes\/ugc'\)\)/);
  assert.match(read('src/routes/ugc.js'), /requireSender\(req\);\n\s+const out = await gifting\.send/, 'sending a gift needs an admin or lead');
  const html = read('public/index.html');
  assert.match(html, /data-tab="ugc"/);
  assert.match(html, /id="tab-ugc"/);
  assert.match(html, /<script src="ugc\.js"><\/script>/);
  assert.match(read('public/app.js'), /if \(name === 'ugc' && typeof ugcLoadPage === 'function'\) ugcLoadPage\(\);/);
});

test('the UGC tables are additive: their own file, run after the main schema, and admins-only to start', () => {
  const sql = read('db/ugc.sql');
  assert.doesNotMatch(sql, /\b(DROP|TRUNCATE)\b|ALTER TABLE (?!ugc_)/i, 'never drops or alters a table it did not create');
  assert.doesNotMatch(sql, /DELETE FROM/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS ugc_creators/);
  assert.match(sql, /ugc-module-admins-only-v1/);
  const db = read('src/db.js');
  assert.ok(db.indexOf("'ugc.sql'") > db.indexOf('ONE_TIME_CHANGES_SQL);'), 'runs after the one-time changes table exists');
});
