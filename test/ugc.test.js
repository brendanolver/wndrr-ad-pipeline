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
// The UGC customer's number is a code constant (amOrders.ORDER_CUSTOMER); tests hand in a made-up one.
const TEST_CUSTOMER = { name: 'WNDRR UGC', customerId: '77' };
const amLive = (extra = {}, customer = TEST_CUSTOMER) => am.settings({ AM_SUBDOMAIN: 'wndrr', AM_TOKEN: 'secret-token', UGC_AM_ORDERS_MODE: 'live', ...extra }, customer);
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
  assert.equal(amLive({ AM_TOKEN: '' }).mode, 'preview');
  assert.equal(amLive().mode, 'live');
  const pub = JSON.stringify(am.publicStatus(amLive()));
  assert.doesNotMatch(pub, /secret-token|wndrr\b/, 'the public status never carries the token or subdomain');
  // Without a customer number in the code, the live switch can't turn orders on, and says why.
  const noCustomer = amLive({}, { name: 'WNDRR UGC', customerId: null });
  assert.equal(noCustomer.mode, 'preview');
  assert.match(am.publicStatus(noCustomer).blockers.join(' '), /WNDRR UGC/);
  assert.equal(amLive({}, am.ORDER_CUSTOMER).mode, 'live', "WNDRR UGC's number is in the code, so the live switch alone turns orders on");
  assert.equal(amLive({}, { name: 'WNDRR UGC', customerId: 'abc' }).mode, 'preview', 'a customer id is digits');
});

test("the order settings are Tuesday's ambassador-gift constants, with the WNDRR UGC customer", () => {
  assert.equal(am.ORDER_CUSTOMER.name, 'WNDRR UGC');
  assert.equal(am.ORDER_CUSTOMER.customerId, '2421', 'WNDRR UGC, created 15 Dec 2026 with the settings of WNDRR AMBASSADORS (2417)');
  assert.equal(am.WAREHOUSE_ID, '1002', 'the warehouse gifts are picked from');
  assert.equal(am.CURRENCY_ID, '1001', 'AUD');
  const s = amLive({ UGC_AM_CUSTOMER_ID: '9', UGC_AM_WAREHOUSE_ID: '1', UGC_AM_CURRENCY_ID: '2', UGC_AM_DUE_DAYS: '30' });
  assert.deepEqual([s.customerId, s.warehouseId, s.currencyId, s.dueInDays], ['77', '1002', '1001', 0], 'no server setting can change who an order is for');
  assert.doesNotMatch(read('src/lib/ugc/amOrders.js'), /env\.UGC_AM_(CUSTOMER|WAREHOUSE|CURRENCY|DUE)/);
});

test("Customer PO, pick priority and card message follow Tuesday's rules", () => {
  assert.equal(am.customerPoFor('  jess   lee ', '2026-12-15'), 'JESS LEE 15/12/26');
  assert.equal(am.customerPoFor('Jess Lee', '2026-12-15', 2), 'JESS LEE 15/12/26 #2');
  const long = am.customerPoFor('Maximiliana Bartholomew-Featherstonehaugh', '2026-12-15', 3);
  assert.ok(long.length <= am.PO_MAX, long);
  assert.match(long, /^MAXIMILIANA .*… 15\/12\/26 #3$/);
  assert.equal(am.warehouseNotes('urgent', null), 'URGENT: PICK TODAY');
  assert.equal(am.warehouseNotes('no_rush', 'Hi Jess,\r\nenjoy!'), 'No rush\n\nCard message:\nHi Jess,\nenjoy!');
  assert.equal(am.warehouseNotes(null, 'Just the card'), 'Just the card');
  assert.equal(am.warehouseNotes('soon', '   '), null, 'an unknown priority and a blank card mean no Notes');
  assert.equal(am.readPickPriority('urgent'), 'urgent');
  assert.equal(am.readPickPriority('URGENT'), null);
});

test("stock is warehouse 1002's, the lower of available-to-sell and on hand less open orders; unknown never counts", async () => {
  const row = (o) => ({ sku_id: '991', warehouse_id: '1002', qty_avail_sell: '5', qty_inventory: '6', qty_open_sales: '2', ...o });
  assert.equal(am.availableFrom([row()], '991'), 4, 'min(5, 6 - 2, 6)');
  assert.equal(am.availableFrom([row({ warehouse_id: '1001' })], '991'), null, 'another warehouse is not stock here');
  assert.equal(am.availableFrom([row({ sku_id: '5' })], '991'), null, 'an ignored filter returns nothing usable');
  assert.equal(am.availableFrom([row({ qty_avail_sell: 'n/a' })], '991'), null);
  assert.equal(am.availableFrom([row({ qty_avail_sell: '-3' })], '991'), 0);
  const asked = [];
  const get = async (endpoint, params) => { asked.push([endpoint, params]); return { status: 200, data: { response: [row({ sku_id: params.sku_id, qty_avail_sell: params.sku_id === '991' ? '3' : '0' })] } }; };
  const ok = await am.checkStock([{ sku_id: '991', product_name: 'Tee', quantity: 1 }, { sku_id: '991', product_name: 'Tee', quantity: 2 }], { get });
  assert.equal(ok.ok, true, 'two lines of 1 and 2 fit 3 in stock');
  assert.deepEqual(asked, [['sku_warehouse', { sku_id: '991', warehouse_id: '1002', 'pagination[page_size]': 10 }]], 'one fresh read per SKU, in 1002');
  const short = await am.checkStock([{ sku_id: '991', product_name: 'Tee', size: 'M', quantity: 4 }, { sku_id: '992', product_name: 'Short', quantity: 1 }], { get });
  assert.equal(short.ok, false);
  assert.match(short.problems.join(' '), /Tee \(M\): only 3 in stock, and the gift needs 4/);
  assert.match(short.problems.join(' '), /Short is out of stock/);
  const down = await am.checkStock([{ sku_id: '991', quantity: 1 }], { get: async () => { throw new Error('token=secret'); } });
  assert.equal(down.ok, false);
  assert.doesNotMatch(down.problems.join(' '), /secret/);
});

test("an existing order is found by its Customer PO across every page of the UGC customer's orders", async () => {
  const pages = {
    first: { response: [...Array(500)].map((_, i) => ({ order_id: String(1000 + i), customer_id: '77', customer_po: `OTHER ${i}` })), meta: { pagination: { last_id: '1499' } } },
    second: { response: [{ order_id: '2001', customer_id: '77', customer_po: 'jess lee 15/12/26' }, { order_id: '2002', customer_id: '88', customer_po: 'JESS LEE 15/12/26' }], meta: { pagination: { last_id: '2002' } } },
  };
  const asked = [];
  const get = async (endpoint, params) => { asked.push([endpoint, params]); return { status: 200, data: params['pagination[last_id]'] ? pages.second : pages.first }; };
  const found = await am.findOrdersByPo('77', 'JESS LEE 15/12/26', { get });
  assert.equal(found.ok, true);
  assert.deepEqual(found.orders.map((o) => o.order_id), ['2001'], "another customer's order never counts");
  assert.equal(asked[0][0], 'customers/77/orders');
  assert.equal(asked[1][1]['pagination[last_id]'], '1499');
  assert.equal((await am.findOrdersByPo('77', 'X', { get: async () => ({ status: 500, data: 'err' }) })).ok, false, 'an error is "not sure", never "none"');
  assert.equal((await am.findOrdersByPo('77', 'X', { get: async () => { throw new Error('x'); } })).ok, false);
});

test('a new order only counts when it reads back as sent, with 100% off, $0 and Approved', async () => {
  const payload = am.buildOrderPayload({ settings: amLive(), customerPo: 'JESS LEE 15/12/26', today: '2026-12-15', lines: [{ sku_id: '991', quantity: 2, price: '89.95' }], notes: 'URGENT: PICK TODAY' });
  const good = { order_id: '7001', ...payload.header, date_due: '12/15/2026', pct_discount: '100.00', amount: '0.00', credit_status: 'Approved', order_items: [{ sku_id: '991', qty: '2.00', unit_price: '89.95', is_taxable: '1', warehouse_id: '1002' }] };
  assert.deepEqual(am.compareCreatedOrder(payload, good), { ok: true, problems: [] });
  const bad = (o) => am.compareCreatedOrder(payload, { ...good, ...o });
  assert.match(bad({ amount: '179.90' }).problems.join(' '), /could invoice/);
  assert.match(bad({ credit_status: 'Hold' }).problems.join(' '), /not "Approved"/);
  assert.match(bad({ customer_id: '2417' }).problems.join(' '), /customer_id came back as "2417"/);
  assert.match(bad({ order_items: [{ ...good.order_items[0], warehouse_id: '1001' }] }).problems.join(' '), /warehouse 1001/);
  assert.match(bad({ order_items: [{ ...good.order_items[0], qty: '1' }] }).problems.join(' '), /lines came back/);
  const noTotal = { ...good }; delete noTotal.amount;
  assert.equal(am.compareCreatedOrder(payload, noTotal).ok, false, 'a field ApparelMagic doesn\'t echo is a difference');
  const get = (status, data) => async () => ({ status, data });
  assert.equal((await am.readBackOrder('7001', { get: get(200, { response: [good] }) })).ok, true);
  assert.equal((await am.readBackOrder('7001', { get: get(200, { response: [] }) })).kind, 'not_found');
  assert.equal((await am.readBackOrder('7001', { get: get(502, 'x') })).kind, 'unreachable');
  assert.equal((await am.readBackOrder('7001', { get: async () => { throw new Error('x'); } })).kind, 'unreachable');
});

test('SKU lookup only trusts rows whose own sku_alt matches, and exactly one SKU', async () => {
  const get = (rows) => async () => ({ status: 200, data: { response: rows } });
  const ok = await am.lookupSku('AB1234567CDM', { get: get([{ sku_alt: 'AB1234567CDM', sku_id: '991', price: '89.95', weight: '0.4' }, { sku_alt: 'OTHER', sku_id: '5' }]) });
  assert.deepEqual(ok, { ok: true, sku_id: '991', price: '89.95', grams: 400 });
  assert.equal((await am.lookupSku('AB1234567CDM', { get: get([{ sku_alt: 'OTHER', sku_id: '5' }]) })).ok, false, 'an ignored filter returns nothing usable');
  assert.equal((await am.lookupSku('X', { get: get([{ sku_alt: 'X', sku_id: '1' }, { sku_alt: 'X', sku_id: '2' }]) })).ok, false, 'two SKUs is ambiguous');
  assert.equal((await am.lookupSku('X', { get: async () => { throw new Error('boom https://wndrr.app.apparelmagic.com?token=secret'); } })).problem.includes('secret'), false);
});

test('the gift order payload: the UGC customer, 1002, AUD, due today, 100% discount, priced lines, Notes, no token', () => {
  const p = am.buildOrderPayload({ settings: amLive(), customerPo: 'JESS LEE 14/12/26', today: '2026-12-14', lines: [{ sku_id: '991', quantity: 2, price: '89.95' }], notes: 'URGENT: PICK TODAY' });
  assert.deepEqual(p.header, { customer_id: '77', warehouse_id: '1002', currency_id: '1001', customer_po: 'JESS LEE 14/12/26', date_due: '2026-12-14', pct_discount: '100', notes: 'URGENT: PICK TODAY' });
  assert.equal(am.buildOrderPayload({ settings: amLive(), customerPo: 'X', today: '2026-12-14', lines: [], notes: null }).header.notes, undefined, 'no Notes when there is nothing to say');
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

test('before an order, the customer number must be WNDRR UGC in ApparelMagic: active and Approved, read-only', async () => {
  const s = amLive();
  const asked = [];
  const answer = (rec, status = 200) => async (endpoint, params) => { asked.push([endpoint, params]); return { status, data: { response: rec ? [rec] : [] } }; };
  const good = { customer_id: '77', customer_name: 'WNDRR UGC', is_active: '1', status: 'Approved', currency_id: '1001' };
  assert.deepEqual(await am.checkOrderCustomer(s, { get: answer(good) }), { ok: true });
  assert.deepEqual(asked[0], ['customers/77', {}], 'one GET of that customer');
  assert.equal((await am.checkOrderCustomer(s, { get: answer({ customer_id: '77', customer_name: 'wndrr ugc ' }) })).ok, true, 'case and spaces, and fields it does not send');
  const why = async (rec, status) => (await am.checkOrderCustomer(s, { get: answer(rec, status) })).why || '';
  assert.match(await why({ ...good, customer_name: 'BOARDWORX' }), /customer 77 is "BOARDWORX", not WNDRR UGC/, 'a wrong number never orders under someone else');
  assert.match(await why({ ...good, customer_name: '' }), /unnamed/);
  assert.match(await why({ ...good, is_active: '0' }), /inactive/);
  assert.match(await why({ ...good, status: '' }), /credit status "none".*Pending.*Approved/);
  assert.match(await why({ ...good, status: 'Pending' }), /"Pending"/);
  assert.match(await why({ ...good, customer_id: '78' }), /didn't return customer 77/, 'only the record for that number counts');
  assert.match(await why(null, 404), /didn't return customer 77 \(404\)/);
  assert.match((await am.checkOrderCustomer(s, { get: async () => { throw new Error('ECONNRESET secret-token'); } })).why, /couldn't be reached/);
  assert.doesNotMatch(JSON.stringify(await am.checkOrderCustomer(s, { get: async () => { throw new Error('secret-token'); } })), /secret-token/);
  assert.match((await am.checkOrderCustomer({ ...s, customerId: '' }, { get: answer(good) })).why, /hasn't been put in/);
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
test('the Claude brief: a suggestion for the ticked sections only, read even inside code fences, trimmed, and never sent an address', async () => {
  const text = '```json\n{"hooks":["one","two"],"script":[{"beat":"Open","line":"Hi"},{"beat":"x"}],"shots":["a"],"dos":["b"],"donts":["c"],"caption_ideas":["d"],"extra":"ignored"}\n```';
  const hooksOnly = ugcBrief.parseSuggestion(text, ['hooks']);
  assert.deepEqual(hooksOnly, { hooks: ['one', 'two'] }, 'only the ticked section comes back');
  const two = ugcBrief.parseSuggestion(text, ['script', 'dos_donts']);
  assert.deepEqual(Object.keys(two).sort(), ['script'], "Claude never rewrites the Do's & don'ts: they are WNDRR's own");
  assert.deepEqual(ugcBrief.draftableOf(['dos_donts']), [], "Do's & don'ts alone give Claude nothing to draft");
  assert.equal(two.script.length, 1, 'a beat with no line or shot is dropped');
  assert.equal(ugcBrief.parseSuggestion('Sorry, I cannot help with that.', ['hooks']), null);
  assert.equal(ugcBrief.parseSuggestion('{"shots":["a"]}', ['hooks']), null, 'nothing for the ticked sections is not a suggestion');
  assert.deepEqual(ugcBrief.normaliseBrief({}).hooks, [], 'an empty brief can be saved');
  assert.equal(ugcBrief.normaliseBrief({ hooks: Array(20).fill('h') }).hooks.length, ugcBrief.LIMITS.hooks);

  let sent;
  const out = await ugcBrief.draftBrief(
    { brief: { title: 'Summer', videos_requested: 2, raw_footage: true, direction: 'Show the pocket', angle: 'product_demo' }, creator: { name: 'Jess Lee', ...SHIP_TO, email: 'jess@example.com' }, products: [{ style_code: 'AB1234567CD', product_name: 'Tee', size: 'M' }], sections: ['hooks', 'script', 'dos_donts'], mention: 'Drop: 18 Dec. $55.', avoid: 'No discount codes.', guidelines: { dos: ['Film in natural light'], donts: ['No competitor logos'] } },
    { call: async (req) => { sent = req; return { text, model: 'claude-test' }; } },
  );
  assert.equal(out.model, 'claude-test');
  assert.deepEqual(out.sections, ['hooks', 'script']);
  assert.deepEqual(Object.keys(out.suggestion).sort(), ['hooks', 'script']);
  const prompt = sent.messages[0].content;
  assert.match(prompt, /Show the pocket/);
  assert.match(prompt, /Drop: 18 Dec\. \$55\./, 'the team\'s "What to include" goes in as facts');
  assert.match(prompt, /No discount codes\./, 'and "Things not to mention" as limits');
  assert.match(prompt, /"hooks"/);
  assert.doesNotMatch(prompt, /"shots"|"caption_ideas"|"dos"/, "unticked sections, and the Do's & don'ts, are not asked for");
  assert.match(prompt, /Film in natural light/, "the brief's Do's & don'ts are rules Claude follows");
  assert.match(prompt, /No competitor logos/);
  assert.match(prompt, /Product demonstration/, 'the creative angle steers the draft');
  assert.match(sent.system, /Never write personal experiences, wear history/, 'never invents what the creator has worn or felt');
  assert.match(prompt, /raw footage/);
  assert.doesNotMatch(JSON.stringify(sent), /Smith St|3065|Fitzroy|jess@example\.com|0400/, 'no address, email or phone goes to Claude');
  const bare = ugcBrief.buildMessages({ brief: { videos_requested: 1 }, creator: {}, products: [], sections: [] });
  assert.deepEqual(bare.sections, ['hooks', 'include'], 'nothing asked for drafts hooks and the points to include');
  assert.deepEqual(ugcBrief.DEFAULT_DRAFT, ['hooks', 'include']);
  assert.deepEqual(ugcBrief.draftableOf(['shots', 'hooks']), ['hooks'], 'Claude never writes shots');
  assert.match(bare.messages[0].content, /mention no prices, dates or offers/);
  assert.doesNotMatch(bare.messages[0].content, /"shots"/);
  assert.match(bare.system, /own voice/, "the creator's own voice: direction, not lines to read");
  assert.match(bare.system, /no shot lists/i);
  const inc = ugcBrief.parseSuggestion('{"hooks":["a"],"include":["Show the fit.","  ","Mention the fabric."]}', ['hooks', 'include']);
  assert.deepEqual(inc, { hooks: ['a'], include: ['Show the fit.', 'Mention the fabric.'] });
  await assert.rejects(() => ugcBrief.draftBrief({ brief: {}, creator: {}, products: [], sections: ['hooks'] }, { call: async () => ({ text: 'nope', model: 'm' }) }), /Couldn't draft the brief\. Your saved text is unchanged\./);
});

test('v3.3.1 Draft with AI: one creative direction, then only the parts that were added; the Creator Guide\'s ground is left out', async () => {
  let sent;
  const answer = { direction: 'Show how you wear it.\n\nKeep it loose.', hooks: ['Not asked for'], scripts: [{ title: '', text: '[Walks in]\nWait for the fit.' }, { title: 'x', text: '' }] };
  const ask = (sections, brief = {}) => ugcBrief.draftBrief({ brief: { videos_requested: 2, hook_variations: 3, audience: 'Everyday shopper', creative_direction: 'It has to be outdoors.', fee: '450', ...brief }, creator: { name: 'Jess Lee', email: 'jess@example.com' }, products: [], sections, guidelines: { dos: ['Film in natural light'], donts: [] } },
    { call: async (req) => { sent = req; return { text: JSON.stringify(answer), model: 'claude-test' }; } });
  const one = await ask(['direction']);
  assert.deepEqual(one.suggestion, { direction: 'Show how you wear it.\n\nKeep it loose.' }, 'nothing that was not asked for');
  const prompt = sent.messages[0].content;
  for (const want of [/Target audience: Everyday shopper/, /It has to be outdoors\./, /3 extra opening hooks/, /Creator Guide, which already covers/]) assert.match(prompt, want);
  assert.doesNotMatch(prompt, /"hooks"|"scripts"|"include"/);
  assert.doesNotMatch(JSON.stringify(sent), /450|jess@example/, 'no fee and no email goes to Claude');
  assert.ok(sent.maxTokens >= 4000, 'room to finish a script');
  const two = await ask(['direction', 'scripts']);
  assert.deepEqual(two.suggestion.scripts, [{ title: '', text: '[Walks in]\nWait for the fit.' }], 'line breaks kept, an empty script dropped');
});

// ---------- static guards ----------
test('only amOrders.createOrder and shippit.createOrder write outside the app, and the ApparelMagic client stays GET-only', () => {
  const dir = path.join(__dirname, '..', 'src', 'lib', 'ugc');
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.js'))) {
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
  assert.match(read('src/routes/ugc.js'), /requireSender\(req\);\n(?:\s+(?:const b = |\/\/|await liveBrief\()[^\n]*\n)*\s+const out = await gifting\.send/, 'sending a gift needs an admin or lead');
  const html = read('public/index.html');
  assert.match(html, /data-tab="ugc"/);
  assert.match(html, /id="tab-ugc"/);
  assert.match(html, /<script src="ugc\.js"><\/script>/);
  assert.match(read('public/app.js'), /if \(name === 'ugc' && typeof ugcLoadPage === 'function'\) ugcLoadPage\(\);/);
});

test('the UGC tables are additive: their own file, run after the main schema, and admins-only to start', () => {
  const sql = read('db/ugc.sql');
  assert.doesNotMatch(sql, /\bTRUNCATE\b|\bDROP\b(?! NOT NULL;)|ALTER TABLE (?!ugc_)/i, 'never drops or alters a table it did not create');
  // The one kind of DROP allowed: making a column of its own optional (a brief's title, a content link), which loses nothing.
  for (const m of sql.match(/^.*\bDROP NOT NULL;.*$/gim) || []) assert.match(m, /^ALTER TABLE ugc_\w+ ALTER COLUMN \w+ DROP NOT NULL;$/, m);
  assert.doesNotMatch(sql, /DELETE FROM/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS ugc_creators/);
  assert.match(sql, /ugc-module-admins-only-v1/);
  const db = read('src/db.js');
  assert.ok(db.indexOf("'ugc.sql'") > db.indexOf('ONE_TIME_CHANGES_SQL);'), 'runs after the one-time changes table exists');
});
