// Database test for the UGC module (db/ugc.sql, lib/ugc/store.js, lib/ugc/gifting.js).
// Needs a throwaway Postgres database: UGC_TEST_DB_URL=postgres://localhost:5432/wndrr_pipeline_ugc_test npm test
// Without it the suite is skipped (it never touches any other database). The app's own migrations build the schema first.
// ApparelMagic and Shippit are fakes here: no request leaves the machine.
const test = require('node:test');
const assert = require('node:assert/strict');

const DB_URL = process.env.UGC_TEST_DB_URL;
const skip = DB_URL ? false : 'set UGC_TEST_DB_URL to a scratch Postgres database to run this suite';

let pool;
let store;
let gifting;
let am;
let shippit;
let creatorImport;
const fx = {};

async function q(sql, params) { return (await pool.query(sql, params)).rows; }

function fakeFetch(status, body) {
  const calls = [];
  const fn = async (url, opts) => { calls.push({ url, opts }); return { status, text: async () => JSON.stringify(body) }; };
  fn.calls = calls;
  return fn;
}
const AM_LIVE = { AM_SUBDOMAIN: 'wndrr', AM_TOKEN: 't', UGC_AM_ORDERS_MODE: 'live' };
const TEST_CUSTOMER = { name: 'WNDRR UGC', customerId: '77' }; // the real number is a code constant (amOrders.ORDER_CUSTOMER)
const TODAY = '2026-12-15';
const PO = (seq = 1) => `JESS LEE 15/12/26${seq > 1 ? ` #${seq}` : ''}`;

// A fake ApparelMagic for the reads (the customer record, stock, orders by PO, read-back). `orders` maps an order id to what ApparelMagic holds; byPo lists
// orders already raised by hand. Every read is recorded.
function fakeAm({ stock = '10', byPo = [], orders = {}, customer = { customer_id: '77', customer_name: 'WNDRR UGC', is_active: '1', status: 'Approved' } } = {}) {
  const reads = [];
  const get = async (endpoint, params) => {
    reads.push(endpoint);
    if (endpoint === 'customers/77') return { status: 200, data: { response: [customer] } };
    if (endpoint === 'sku_warehouse') return { status: 200, data: { response: [{ sku_id: params.sku_id, warehouse_id: '1002', qty_avail_sell: stock, qty_inventory: stock, qty_open_sales: '0' }] } };
    if (endpoint === 'customers/77/orders') return { status: 200, data: { response: byPo, meta: { pagination: { last_id: null } } } };
    const m = /^orders\/(\d+)$/.exec(endpoint);
    if (m) return { status: 200, data: { response: orders[m[1]] ? [orders[m[1]]] : [] } };
    throw new Error(`unexpected read ${endpoint}`);
  };
  get.reads = reads;
  return get;
}
// What ApparelMagic would hold for the order just POSTed: the header and lines as sent, 100% off, $0, Approved.
function heldAs(orderId, body, extra = {}) {
  const [y, m, d] = body.header.date_due.split('-');
  return { order_id: orderId, ...body.header, date_due: `${m}/${d}/${y}`, amount: '0.00', credit_status: 'Approved',
    order_items: body.items.map((i) => ({ ...i, warehouse_id: '1002' })), ...extra };
}
const SH_LIVE = { SHIPPIT_API_KEY: 'k', SHIPPIT_ENVIRONMENT: 'staging', UGC_SHIPPIT_MODE: 'live' };
const lookup = async (alt) => ({ ok: true, sku_id: `9${alt.length}`, price: '79.95', grams: 450 });

test.before(async () => {
  if (skip) return;
  process.env.DATABASE_URL = DB_URL;
  const db = require('../src/db');
  pool = db.pool;
  await db.runMigrations();
  // Users only seed when APP_PASSWORD is set, so make an admin and a member, then replay the one-time admins-only step as a
  // first deploy (with staff already there) would run it. Then run the migrations again: every boot does, so they must be idempotent.
  await pool.query(`INSERT INTO users (name, email, password_hash, role) VALUES
    ('UGC Test Admin', 'ugc-admin@test.invalid', 'x', 'admin'), ('UGC Test Member', 'ugc-member@test.invalid', 'x', 'member')
    ON CONFLICT DO NOTHING`);
  await pool.query("DELETE FROM app_one_time_changes WHERE change_key = 'ugc-module-admins-only-v1'");
  await db.runMigrations();
  await db.runMigrations();
  store = require('../src/lib/ugc/store');
  gifting = require('../src/lib/ugc/gifting');
  am = require('../src/lib/ugc/amOrders');
  shippit = require('../src/lib/ugc/shippit');
  creatorImport = require('../src/lib/ugc/creatorImport');
  // a clean slate on reruns (this database is a throwaway one)
  for (const t of ['ugc_events', 'ugc_content', 'ugc_shipments', 'ugc_brief_emails', 'ugc_guides', 'ugc_mailboxes', 'ugc_brief_products', 'ugc_briefs', 'ugc_creators']) await q(`DELETE FROM ${t}`);
  // the performance test's made-up Meta rows are dated relative to today, so a
  // rerun on another day would add to yesterday's instead of replacing them
  await q("DELETE FROM meta_ad_insights_daily WHERE meta_ad_id IN ('120210000000001', '120210000000002', '120210000000003')");
  fx.admin = (await q("SELECT id FROM users WHERE email = 'ugc-admin@test.invalid'"))[0].id;
});

test.after(async () => { if (pool) await pool.end(); });

test('migrations: the UGC tables exist (with the tracker\'s stage history and targets, and the Creator Guide), and the module starts admins-only', { skip }, async () => {
  const tables = (await q("SELECT table_name FROM information_schema.tables WHERE table_name LIKE 'ugc\\_%' ORDER BY 1")).map((r) => r.table_name);
  assert.deepEqual(tables, ['ugc_brief_defaults', 'ugc_brief_emails', 'ugc_brief_products', 'ugc_briefs', 'ugc_content', 'ugc_creators', 'ugc_events', 'ugc_guides', 'ugc_mailboxes', 'ugc_shipments', 'ugc_stage_history', 'ugc_targets', 'ugc_tracker_settings']);
  const d = await store.getDefaults(pool);
  assert.ok(d.dos.length && d.donts.length && d.brand_notes, 'the WNDRR defaults are seeded once');
  assert.ok(![...d.dos, ...d.donts, d.brand_notes].some((t) => /trybe|usage rights|whitelist/i.test(t)), 'no submission process or usage-rights wording');
  const open = await q(`SELECT u.role FROM users u WHERE NOT EXISTS (SELECT 1 FROM user_module_restrictions r WHERE r.user_id = u.id AND r.module_key = 'ugc')`);
  assert.ok(open.length >= 1);
  assert.ok(open.every((u) => u.role === 'admin'), 'only admins can open UGC after the first boot');
  assert.equal((await q("SELECT COUNT(*)::int AS n FROM app_one_time_changes WHERE change_key = 'ugc-module-admins-only-v1'"))[0].n, 1);
  assert.equal((await q("SELECT COUNT(*)::int AS n FROM user_module_restrictions r JOIN users u ON u.id = r.user_id WHERE u.email = 'ugc-member@test.invalid' AND r.module_key = 'ugc'"))[0].n, 1);
});

test('creators: validated, unique email, and archived rather than deleted once they have work', { skip }, async () => {
  const c = await store.createCreator(pool, { name: '  Jess Lee ', email: 'Jess@Example.com', instagram_handle: '@jessfilms', rate_per_video: '$250', state: 'VIC', postcode: '3065', suburb: 'Fitzroy', address_line1: '12 Smith St', status: 'active', bogus: 'ignored' }, fx.admin);
  assert.equal(c.name, 'Jess Lee');
  assert.equal(c.instagram_handle, 'jessfilms');
  assert.equal(Number(c.rate_per_video), 250);
  assert.equal(c.reel_rate, null, 'every rate is optional');
  assert.equal(c.bogus, undefined);
  const rated = await store.updateCreator(pool, c.id, { reel_rate: '$500', rate_notes: '  3 videos for $800 ' }, fx.admin);
  assert.deepEqual([Number(rated.rate_per_video), Number(rated.reel_rate), rated.rate_notes], [250, 500, '3 videos for $800']);
  await assert.rejects(() => store.updateCreator(pool, c.id, { reel_rate: '-5' }), (e) => e.status === 400 && /Reel \/ post rate/.test(e.message));
  const cleared = await store.updateCreator(pool, c.id, { reel_rate: '', rate_notes: '' }, fx.admin);
  assert.deepEqual([cleared.reel_rate, cleared.rate_notes, Number(cleared.rate_per_video)], [null, null, 250]);
  fx.creator = c;
  await assert.rejects(() => store.createCreator(pool, { name: 'Copy', email: 'jess@example.com ' }), (e) => e.status === 409);
  await assert.rejects(() => store.createCreator(pool, { name: '' }), (e) => e.status === 400);
  await assert.rejects(() => store.createCreator(pool, { name: 'X', email: 'not-an-email' }), (e) => e.status === 400);
  await assert.rejects(() => store.updateCreator(pool, c.id, { status: 'famous' }), (e) => e.status === 400);
  const spare = await store.createCreator(pool, { name: 'Spare' });
  await store.deleteCreator(pool, spare.id);
  assert.equal((await q('SELECT 1 FROM ugc_creators WHERE id = $1', [spare.id])).length, 0);
});

test('briefs: the fee comes from the creator rate, and statuses move forward on their own', { skip }, async () => {
  const b = await store.createBrief(pool, { creator_id: fx.creator.id, title: 'Summer try-on', videos_requested: 2, concept: 'UGC Try On' }, fx.admin);
  assert.equal(Number(b.fee), 500, '2 videos × $250');
  // The builder shows the suggested fee; a fee box someone cleared means "not agreed yet", never the rate and never $0.
  const blank = await store.createBrief(pool, { creator_id: fx.creator.id, title: 'Blank fee', fee: '' }, fx.admin);
  assert.equal(blank.fee, null, 'a cleared fee stays not set');
  assert.equal(blank.payment_status, 'unpaid');
  await store.updateBrief(pool, blank.id, { status: 'cancelled' }, fx.admin);
  assert.equal(b.status, 'draft');
  fx.brief = b;
  await assert.rejects(() => store.deleteCreator(pool, fx.creator.id), (e) => e.status === 409);
  await store.updateBrief(pool, b.id, { status: 'filming' }, fx.admin);
  assert.equal(await store.advanceStatus(pool, b.id, 'gifting'), false, 'never moved backwards automatically');
  await store.updateBrief(pool, b.id, { status: 'draft' }, fx.admin);
  const products = await store.addProduct(pool, b.id, { style_code: 'ab12345 67cd', product_name: 'Boxy Tee', size: 'M', quantity: 2 }, fx.admin);
  assert.equal(products.products[0].style_code, 'AB1234567CD');
  await assert.rejects(() => store.addProduct(pool, b.id, { style_code: 'X', quantity: 50 }), (e) => e.status === 400);
  const saved = await store.saveBriefText(pool, b.id, { brief: { hooks: ['Hi'], script: [], shots: [], dos: [], donts: [], caption_ideas: [] }, model: 'claude-test' }, fx.admin);
  assert.equal(saved.brief_model, 'claude-test');
  assert.ok(saved.events.some((e) => e.kind === 'brief_written'));
});

test('gifting by hand: the preview writes nothing; sending records the parcel and calls nobody', { skip }, async () => {
  const before = (await q('SELECT COUNT(*)::int AS n FROM ugc_shipments'))[0].n;
  const off = { amSettings: am.settings({ AM_SUBDOMAIN: 'wndrr', AM_TOKEN: 't' }, TEST_CUSTOMER), shippitSettings: shippit.settings({}), lookup, amGet: fakeAm(), today: TODAY };
  await store.updateCreator(pool, fx.creator.id, { email: '' });
  const p = await gifting.preview(pool, fx.brief.id, off);
  assert.equal((await q('SELECT COUNT(*)::int AS n FROM ugc_shipments'))[0].n, before, 'preview never writes');
  assert.equal(p.can_send, false);
  assert.ok(p.problems.some((x) => /email/i.test(x)), 'no email, no parcel');
  await store.updateCreator(pool, fx.creator.id, { email: 'jess@example.com' });
  const ok = await gifting.preview(pool, fx.brief.id, off);
  assert.deepEqual(ok.problems, []);
  assert.equal(ok.customer_po, PO(1), "Tuesday's PO: the name and the date");
  assert.ok(ok.lines.every((l) => l.available === 10), 'stock in 1002 is shown');
  assert.equal(ok.parcel.grams, 900);
  assert.equal(ok.ship_to.state, 'VIC');
  await assert.rejects(() => gifting.send(pool, fx.brief.id, { ...off, fingerprint: 'stale' }), (e) => e.status === 409);
  const f = fakeFetch(500, {});
  await assert.rejects(() => gifting.send(pool, fx.brief.id, { ...off, fingerprint: ok.fingerprint, pickPriority: 'today' }), (e) => e.status === 400, 'only urgent or no_rush');
  const out = await gifting.send(pool, fx.brief.id, { ...off, fingerprint: ok.fingerprint, userId: fx.admin, fetchImpl: f, pickPriority: 'no_rush', cardMessage: 'Thanks Jess!' });
  assert.equal(f.calls.length, 0, 'nothing leaves the app when the switches are off');
  const s = out.brief.shipments[0];
  assert.equal(s.status, 'draft');
  assert.equal(s.customer_po, PO(1));
  assert.equal(s.pick_priority, 'no_rush');
  assert.equal(s.card_message, 'Thanks Jess!');
  assert.ok(out.brief.events.some((e) => /raise the order by hand under WNDRR UGC/.test(e.message)));
  assert.equal((await gifting.preview(pool, fx.brief.id, off)).customer_po, PO(2), 'a second parcel that day gets #2');
  // recorded by hand: the AM order number, then tracking, then delivered moves the brief to filming
  await store.updateShipment(pool, fx.brief.id, s.id, { am_order_id: '5511', status: 'am_ordered' }, fx.admin);
  assert.equal((await store.getBrief(pool, fx.brief.id)).status, 'gifting');
  await assert.rejects(() => store.updateShipment(pool, fx.brief.id, s.id, { am_order_id: 'AMB-1' }), (e) => e.status === 400);
  await store.updateShipment(pool, fx.brief.id, s.id, { status: 'delivered', delivered_on: '2026-12-12' }, fx.admin);
  assert.equal((await store.getBrief(pool, fx.brief.id)).status, 'filming');
});

test('gifting live (fakes): stock, PO search, order, read-back, then Shippit; an unclear answer is parked, never retried', { skip }, async () => {
  const b = await store.createBrief(pool, { creator_id: fx.creator.id, title: 'Live gift' }, fx.admin);
  await store.addProduct(pool, b.id, { style_code: 'AB1234567CD', product_name: 'Boxy Tee', size: 'L', quantity: 1 });
  const amS = am.settings(AM_LIVE, TEST_CUSTOMER);
  const orders = {};
  const amGet = fakeAm({ orders });
  const live = { amSettings: amS, shippitSettings: shippit.settings(SH_LIVE), lookup, amGet, today: TODAY };
  const p = await gifting.preview(pool, b.id, live);
  assert.deepEqual(p.problems, []);
  assert.equal(p.am_payload.header.pct_discount, '100');
  assert.equal(p.am_payload.header.warehouse_id, '1002');
  await assert.rejects(() => gifting.send(pool, b.id, { ...live, fingerprint: p.fingerprint }), (e) => e.status === 400 && /Urgent/.test(e.message), 'a live order needs a pick priority');
  const posts = [];
  const f = async (url, opts) => {
    const body = JSON.parse(opts.body);
    posts.push({ url, body });
    if (url.includes('apparelmagic')) { orders['7001'] = heldAs('7001', body); return { status: 200, text: async () => JSON.stringify({ response: [{ order_id: '7001' }] }) }; }
    assert.match(body.order.retailer_invoice, /^WNDRR UGC 7001$/);
    assert.equal(body.order.retailer_reference, p.customer_po);
    return { status: 200, text: async () => JSON.stringify({ response: { tracking_number: 'PPX123', tracking_url: 'https://app.shippit.com/tracking/PPX123' } }) };
  };
  const out = await gifting.send(pool, b.id, { ...live, fingerprint: p.fingerprint, userId: fx.admin, fetchImpl: f, pickPriority: 'urgent', cardMessage: 'Hi Jess' });
  assert.equal(posts.length, 2);
  assert.equal(posts[0].body.header.customer_id, '77');
  assert.equal(posts[0].body.header.customer_po, p.customer_po);
  assert.equal(posts[0].body.header.date_due, TODAY, 'due the day it is ordered');
  assert.equal(posts[0].body.header.notes, 'URGENT: PICK TODAY\n\nCard message:\nHi Jess');
  assert.deepEqual(amGet.reads.slice(-4), ['customers/77', 'sku_warehouse', 'customers/77/orders', 'orders/7001'], 'the customer, fresh stock, then the PO search, then the read-back');
  const s = out.brief.shipments[0];
  assert.equal(s.am_order_id, '7001');
  assert.equal(s.tracking_number, 'PPX123');
  assert.equal(s.status, 'shippit_created');
  assert.equal(out.brief.status, 'gifting');
  assert.ok(out.brief.events.some((e) => /checked: 100% discount, \$0, Approved/.test(e.message)));
  await assert.rejects(() => gifting.placeAmOrder(pool, b.id, s.id, { amSettings: amS, amGet, fetchImpl: f }), (e) => e.status === 409, 'no second order');

  // An unclear answer: parked, and the PO is looked up again to say what ApparelMagic shows.
  const b2 = await store.createBrief(pool, { creator_id: fx.creator.id, title: 'Timeout gift' }, fx.admin);
  await store.addProduct(pool, b2.id, { style_code: 'AB1234567CD', size: 'S', quantity: 1 });
  const p2 = await gifting.preview(pool, b2.id, live);
  const timeout = async () => { const e = new Error('timeout'); e.name = 'AbortError'; throw e; };
  const out2 = await gifting.send(pool, b2.id, { ...live, fingerprint: p2.fingerprint, userId: fx.admin, fetchImpl: timeout, pickPriority: 'no_rush' });
  const s2 = out2.brief.shipments[0];
  assert.equal(s2.status, 'needs_attention');
  assert.match(s2.last_error, new RegExp(`Customer PO ${p2.customer_po.replace(/[/#]/g, '.')}`), 'says what to look for before trying again');
  assert.match(s2.last_error, /doesn't show an order/);
  await assert.rejects(() => gifting.placeAmOrder(pool, b2.id, s2.id, { amSettings: amS, amGet, fetchImpl: f }), (e) => e.status === 409, 'a parked parcel needs a person');
});

test("gifting live (fakes): Tuesday's guards stop an order before it is sent, and a wrong read-back holds the parcel", { skip }, async () => {
  const amS = am.settings(AM_LIVE, TEST_CUSTOMER);
  const shS = shippit.settings(SH_LIVE);
  const newGift = async (title) => {
    const b = await store.createBrief(pool, { creator_id: fx.creator.id, title }, fx.admin);
    await store.addProduct(pool, b.id, { style_code: 'AB1234567CD', product_name: 'Boxy Tee', size: 'M', quantity: 2 });
    return b;
  };
  const recordByHandThenPlace = async (b, amGet, fetchImpl) => {
    // recorded while orders were "off", then placed with the button, as a parcel from before the switch would be
    const off = { amSettings: am.settings({ AM_SUBDOMAIN: 'wndrr', AM_TOKEN: 't' }, TEST_CUSTOMER), shippitSettings: shS, lookup, amGet: fakeAm(), today: TODAY };
    const p = await gifting.preview(pool, b.id, off);
    const rec = await gifting.send(pool, b.id, { ...off, fingerprint: p.fingerprint, userId: fx.admin });
    const sid = rec.shipment_id;
    await assert.rejects(() => gifting.placeAmOrder(pool, b.id, sid, { amSettings: amS, shippitSettings: shS, amGet, fetchImpl, today: TODAY }), (e) => e.status === 400, 'a pick priority is needed');
    await gifting.placeAmOrder(pool, b.id, sid, { amSettings: amS, shippitSettings: shS, amGet, fetchImpl, today: TODAY, pickPriority: 'urgent', userId: fx.admin });
    return store.getShipment(pool, b.id, sid);
  };
  const countingFetch = (handler) => { const f = async (url, opts) => { f.calls.push(url); return handler(url, JSON.parse(opts.body)); }; f.calls = []; return f; };

  // 1. Not enough stock: nothing is sent, and the parcel can be tried again.
  const short = countingFetch(() => { throw new Error('must not be called'); });
  const s1 = await recordByHandThenPlace(await newGift('Short stock'), fakeAm({ stock: '1' }), short);
  assert.equal(short.calls.length, 0);
  assert.equal(s1.status, 'draft');
  assert.match(s1.last_error, /^Nothing was ordered: .*only 1 in stock, and the gift needs 2/);
  assert.equal(s1.pick_priority, 'urgent', 'the choice is kept on the parcel');

  // 1b. The customer number doesn't read back as WNDRR UGC (or isn't Approved): nothing is sent, not even a stock check.
  const wrongCustomer = countingFetch(() => { throw new Error('must not be called'); });
  const notUgc = fakeAm({ customer: { customer_id: '77', customer_name: 'BOARDWORX', status: 'Approved' } });
  const s1b = await recordByHandThenPlace(await newGift('Wrong customer'), notUgc, wrongCustomer);
  assert.equal(wrongCustomer.calls.length, 0);
  assert.equal(s1b.status, 'draft');
  assert.match(s1b.last_error, /^Nothing was ordered: ApparelMagic customer 77 is "BOARDWORX", not WNDRR UGC/);
  assert.ok(!notUgc.reads.includes('sku_warehouse'), 'it stops at the customer check');
  const pending = countingFetch(() => { throw new Error('must not be called'); });
  const s1c = await recordByHandThenPlace(await newGift('Pending customer'), fakeAm({ customer: { customer_id: '77', customer_name: 'WNDRR UGC', status: '' } }), pending);
  assert.equal(pending.calls.length, 0);
  assert.match(s1c.last_error, /credit status "none"/);

  // 2. ApparelMagic already has an order with this PO (raised by hand): nothing new is ordered.
  const dup = countingFetch(() => { throw new Error('must not be called'); });
  const b2 = await newGift('Already ordered');
  const off2 = { amSettings: am.settings({ AM_SUBDOMAIN: 'wndrr', AM_TOKEN: 't' }, TEST_CUSTOMER), shippitSettings: shS, lookup, amGet: fakeAm(), today: TODAY };
  const rec2 = await gifting.send(pool, b2.id, { ...off2, fingerprint: (await gifting.preview(pool, b2.id, off2)).fingerprint, userId: fx.admin, pickPriority: 'urgent' });
  const po2 = (await store.getShipment(pool, b2.id, rec2.shipment_id)).customer_po;
  const others = fakeAm({ byPo: [{ order_id: '6099', customer_id: '88', customer_po: po2 }] });
  const handRaised = fakeAm({ byPo: [{ order_id: '6100', customer_id: '77', customer_po: po2.toLowerCase() }] });
  await gifting.placeAmOrder(pool, b2.id, rec2.shipment_id, { amSettings: amS, shippitSettings: shS, amGet: handRaised, fetchImpl: dup, today: TODAY, userId: fx.admin });
  const s2 = await store.getShipment(pool, b2.id, rec2.shipment_id);
  assert.equal(dup.calls.length, 0);
  assert.equal(s2.status, 'needs_attention');
  assert.match(s2.last_error, /already has order 6100/);
  assert.equal((await am.findOrdersByPo('77', po2, { get: others })).orders.length, 0, "another customer's order with the same PO doesn't count");

  // 3. A clear refusal: nothing was created, so the parcel is free to try again.
  const refuse = countingFetch(() => ({ status: 400, text: async () => '{"error":"bad sku"}' }));
  const s3 = await recordByHandThenPlace(await newGift('Refused'), fakeAm(), refuse);
  assert.equal(refuse.calls.length, 1);
  assert.equal(s3.status, 'draft');
  assert.match(s3.last_error, /Nothing was created in ApparelMagic/);

  // 4. Created, but the read-back shows a total: held for a person, and no Shippit order.
  const orders = {};
  const madeWrong = countingFetch((url, body) => {
    if (!url.includes('apparelmagic')) throw new Error('Shippit must not be called');
    orders['7100'] = heldAs('7100', body, { amount: '179.90' });
    return { status: 200, text: async () => JSON.stringify({ response: [{ order_id: '7100' }] }) };
  });
  const s4 = await recordByHandThenPlace(await newGift('Wrong total'), fakeAm({ orders }), madeWrong);
  assert.equal(madeWrong.calls.length, 1);
  assert.equal(s4.status, 'needs_attention');
  assert.equal(s4.am_order_id, '7100', 'the order exists, so its number is kept');
  assert.match(s4.last_error, /could invoice/);
  assert.equal(s4.tracking_number, null);

  // 5. Two clicks at once: one order.
  const orders5 = {};
  const slow = countingFetch(async (url, body) => {
    if (!url.includes('apparelmagic')) return { status: 200, text: async () => JSON.stringify({ response: { tracking_number: 'PPX900' } }) };
    await new Promise((r) => setTimeout(r, 50));
    orders5['7200'] = heldAs('7200', body);
    return { status: 200, text: async () => JSON.stringify({ response: [{ order_id: '7200' }] }) };
  });
  const b5 = await newGift('Double click');
  const off5 = { amSettings: am.settings({ AM_SUBDOMAIN: 'wndrr', AM_TOKEN: 't' }, TEST_CUSTOMER), shippitSettings: shS, lookup, amGet: fakeAm(), today: TODAY };
  const rec5 = await gifting.send(pool, b5.id, { ...off5, fingerprint: (await gifting.preview(pool, b5.id, off5)).fingerprint, userId: fx.admin, pickPriority: 'no_rush' });
  const place = () => gifting.placeAmOrder(pool, b5.id, rec5.shipment_id, { amSettings: amS, shippitSettings: shS, amGet: fakeAm({ orders: orders5 }), fetchImpl: slow, today: TODAY, userId: fx.admin });
  const results = await Promise.allSettled([place(), place()]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(results.find((r) => r.status === 'rejected').reason.status, 409);
  assert.equal(slow.calls.filter((u) => u.includes('apparelmagic')).length, 1, 'one ApparelMagic order');
  assert.equal((await store.getShipment(pool, b5.id, rec5.shipment_id)).status, 'shippit_created');
});

test('content: approving moves the brief on; a change request needs feedback; a Meta ad ID must be the number', { skip }, async () => {
  const b = await store.addContent(pool, fx.brief.id, { url: 'https://www.dropbox.com/s/abc/video1.mp4', title: 'Video 1' }, fx.admin);
  assert.equal(b.status, 'content_received');
  const id = b.content[0].id;
  await assert.rejects(() => store.addContent(pool, fx.brief.id, { url: 'javascript:alert(1)' }), (e) => e.status === 400);
  await assert.rejects(() => store.reviewContent(pool, fx.brief.id, id, { status: 'changes_requested' }), (e) => e.status === 400);
  await assert.rejects(() => store.reviewContent(pool, fx.brief.id, id, { meta_ad_id: 'abc' }), (e) => e.status === 400);
  const approved = await store.reviewContent(pool, fx.brief.id, id, { status: 'approved', meta_ad_id: '120210000000001' }, fx.admin);
  assert.equal(approved.status, 'approved');
  assert.equal(approved.content[0].reviewed_by_user_id, fx.admin);
  const onMeta = await store.reviewContent(pool, fx.brief.id, id, { status: 'sent_to_meta' }, fx.admin);
  assert.equal(onMeta.status, 'approved', 'one video on Meta does not complete the job (v2.7.1)');
});

test('performance reads only stored Meta data: Ad Matching creator name, plus ad IDs typed on content', { skip }, async () => {
  await q("INSERT INTO meta_ads (meta_ad_id) VALUES ('120210000000001'), ('120210000000002'), ('120210000000003') ON CONFLICT DO NOTHING");
  await q("INSERT INTO meta_ad_classifications (meta_ad_id, creator_name) VALUES ('120210000000002', '  jess   LEE '), ('120210000000003', 'Someone Else') ON CONFLICT (meta_ad_id) DO UPDATE SET creator_name = EXCLUDED.creator_name");
  await q(`INSERT INTO meta_ad_insights_daily (meta_ad_id, insight_date, spend, purchases, purchase_value, impressions) VALUES
    ('120210000000001', CURRENT_DATE - 3, 100, 2, 300, 1000),
    ('120210000000002', CURRENT_DATE - 5, 50, 1, 100, 500),
    ('120210000000002', CURRENT_DATE - 200, 999, 9, 9999, 1),
    ('120210000000003', CURRENT_DATE - 1, 70, 7, 700, 700)
    ON CONFLICT (meta_ad_id, insight_date) DO NOTHING`);
  const perf = await store.creatorPerformance(pool, fx.creator.id, 90);
  assert.equal(perf.ads, 2);
  assert.equal(perf.spend, 150);
  assert.equal(perf.purchases, 3);
  assert.equal(perf.roas, 2.67);
  assert.equal(perf.cpa, 50);
  const sum = await store.summary(pool);
  assert.ok(sum.active_creators >= 1);
  assert.ok(sum.parcels_need_attention >= 1);
});

test('importing creators from a spreadsheet: the preview adds no one, then only new people are added, once', { skip }, async () => {
  const sheet = [
    'NAME,HANDLE,EMAIL,MOBILE,ADDRESS,TOP SIZE,BOTTOM SIZE,COMMENTS',
    'Jess Lee,jessfilms,jess@example.com,,"12 Smith St, Fitzroy VIC 3065",M,32,',
    'Kim Demo,kimdemo,kim@example.com,412000111,"3 Demo Street, Footscray VIC 3011",small,"M, 30",$400/Reel',
    'Kim Again,kimdemo,kim.other@example.com,,,,,',
    'Lee Sample,,not-an-email,,,,,',
    'Pat Test,pattest,pat@example.com,,"7 Demo Place, Epping VIC",L,,',
  ].join('\n');
  const count = async () => (await q('SELECT COUNT(*)::int AS n FROM ugc_creators'))[0].n;
  const before = await count();
  const plan = await creatorImport.preview(pool, sheet, { defaultStatus: 'active' });
  assert.equal(await count(), before, 'a preview adds no one');
  assert.deepEqual(plan.rows.map((r) => r.action), ['skip', 'add', 'skip', 'error', 'add']);
  assert.match(plan.rows[0].reason, /^Already here: Jess Lee has the same email\.$/);
  assert.match(plan.rows[2].reason, /^Same person as row 3 \(the same Instagram\)\.$/);
  assert.match(plan.rows[3].reason, /email address doesn't look right/);
  assert.deepEqual(plan.counts, { add: 2, skip: 2, error: 1 });

  await assert.rejects(() => creatorImport.importCreators(pool, sheet, { defaultStatus: 'active', expectAdd: 3, userId: fx.admin }), (e) => e.status === 409);
  assert.equal(await count(), before, 'an out-of-date preview adds no one');

  const res = await creatorImport.importCreators(pool, sheet, { defaultStatus: 'active', expectAdd: 2, userId: fx.admin });
  assert.equal(res.added.length, 2);
  assert.equal(await count(), before + 2);
  const kim = await store.getCreator(pool, res.added[0]);
  assert.deepEqual(
    [kim.name, kim.instagram_handle, kim.phone, kim.address_line1, kim.suburb, kim.state, kim.postcode, kim.top_size, kim.bottom_alpha_size, kim.bottom_waist_size, kim.rate_per_video, Number(kim.reel_rate), kim.status, kim.created_by_user_id],
    ['Kim Demo', 'kimdemo', '0412000111', '3 Demo Street', 'Footscray', 'VIC', '3011', 'S', 'M', '30', null, 400, 'active', fx.admin]);
  assert.equal(kim.notes, 'COMMENTS: $400/Reel');
  const [event] = await store.creatorEvents(pool, kim.id);
  assert.equal(event.message, 'Kim Demo added as a UGC creator (imported from a spreadsheet).');

  const again = await creatorImport.importCreators(pool, sheet, { defaultStatus: 'active', userId: fx.admin });
  assert.equal(again.added.length, 0, 'importing the same sheet again adds no one');
  assert.deepEqual(again.counts, { add: 0, skip: 4, error: 1 });
  const jess = await store.getCreator(pool, fx.creator.id);
  assert.equal(jess.top_size, fx.creator.top_size, 'a creator already here is never changed by an import');
});

test('a sheet read through the Google account (rows, not CSV) previews the same way', { skip }, async () => {
  const plan = await creatorImport.preview(pool, [['Potential creators'], ['Name', 'Email', 'Instagram Handle'], ['Kim Demo', 'KIM@example.com', ''], ['New Face', 'new.face@example.com', '@newface']], { defaultStatus: 'prospect' });
  assert.equal(plan.heading_line, 2);
  assert.deepEqual(plan.rows.map((r) => [r.line, r.action]), [[3, 'skip'], [4, 'add']]);
  assert.equal(plan.rows[1].creator.status, 'prospect');
  assert.equal(plan.rows[1].creator.instagram_handle, 'newface');
});

// ---------- v2.7.1: jobs ----------
test("jobs: a new brief starts with hooks and Do's & don'ts; unticked sections keep their text; an empty brief is never sent; chases are recorded", { skip }, async () => {
  const j = await store.createBrief(pool, { creator_id: fx.creator.id, title: 'Hooks job', fee: '0', videos_requested: 2, raw_footage: true }, fx.admin);
  assert.deepEqual(j.brief_sections, ['hooks', 'dos_donts']);
  assert.equal(j.guidelines_source, 'defaults');
  assert.ok(j.brief.dos.length, 'the WNDRR Do\'s & don\'ts are copied in');
  assert.equal(j.payment_status, 'not_applicable', 'a $0 job is gift only');
  assert.equal(j.owner_id, fx.admin, 'the person who made it owns it');
  assert.equal(j.raw_footage, true);
  await assert.rejects(() => store.markBriefSent(pool, j.id, fx.admin), (e) => e.status === 409, "the standard Do's & don'ts alone aren't a brief to send");

  const saved = await store.saveBriefText(pool, j.id, {
    brief: { hooks: ['One tee, two ways.'], script: [{ beat: 'Open', line: 'Show the tee.' }], shots: ['Front and back'] },
    sections: ['hooks'], mention_notes: ' Drop: 18 Dec. ', avoid_notes: '',
  }, fx.admin);
  assert.deepEqual(saved.brief_sections, ['hooks']);
  assert.equal(saved.brief.script[0].line, 'Show the tee.', 'unticked sections stay saved');
  assert.equal(saved.mention_notes, 'Drop: 18 Dec.');
  assert.equal(saved.avoid_notes, null);
  await assert.rejects(() => store.saveBriefText(pool, j.id, { brief: {}, sections: ['hooks', 'essay'] }, fx.admin), (e) => e.status === 400);

  const notesOnly = await store.createBrief(pool, { creator_id: fx.creator.id, title: 'Notes only' }, fx.admin);
  await store.saveBriefText(pool, notesOnly.id, { brief: {}, sections: [], mention_notes: 'Drop: 18 Dec.' }, fx.admin);
  assert.ok((await store.markBriefSent(pool, notesOnly.id, fx.admin)).brief_sent_at, 'the notes alone are a brief');
  await store.saveBriefText(pool, notesOnly.id, { brief: { hooks: ['Hi'] }, sections: [], mention_notes: '' }, fx.admin);
  await assert.rejects(() => store.markBriefSent(pool, notesOnly.id, fx.admin), (e) => e.status === 409, 'text that is not shared is not a brief to send');

  const sent = await store.markBriefSent(pool, j.id, fx.admin);
  assert.ok(sent.brief_sent_at);
  assert.equal(sent.status, 'briefed');
  assert.ok(sent.events.some((e) => /sent/i.test(e.message)));

  const chased = await store.recordChase(pool, j.id, { about: 'content' }, fx.admin);
  assert.ok(chased.last_chased_at);
  assert.equal(chased.last_chased_by_name, 'UGC Test Admin');
  await assert.rejects(() => store.recordChase(pool, j.id, { about: 'weather' }, fx.admin), (e) => e.status === 400);
  await assert.rejects(() => store.updateBrief(pool, j.id, { owner_user_id: 999999 }, fx.admin), (e) => e.status === 400, 'an owner must be a person here');
  fx.job = j;
});

test('jobs: content per deliverable with versions and checks; the list and the job page agree on the state', { skip }, async () => {
  const j = fx.job;
  await store.updateBrief(pool, j.id, { due_date: '2026-12-12' }, fx.admin);
  await assert.rejects(() => store.addContent(pool, j.id, { url: 'https://example.com/a.mp4', deliverable: 'video-9' }, fx.admin), (e) => e.status === 400);
  let b = await store.addContent(pool, j.id, { url: 'https://example.com/v1.mp4', deliverable: 'video-1' }, fx.admin);
  const first = b.content.find((x) => x.deliverable === 'video-1');
  await assert.rejects(() => store.reviewContent(pool, j.id, first.id, { status: 'rejected' }, fx.admin), (e) => e.status === 400, 'a rejection needs a reason');
  b = await store.reviewContent(pool, j.id, first.id, { status: 'changes_requested', feedback: 'Brighter light please' }, fx.admin);
  b = await store.addContent(pool, j.id, { url: 'https://example.com/v1b.mp4', deliverable: 'video-1' }, fx.admin);
  assert.ok(b.events.some((e) => /version 2/.test(e.message)));
  const v1 = b.state.content.items.find((i) => i.key === 'video-1');
  assert.equal(v1.versions, 2);
  assert.equal(v1.current.url, 'https://example.com/v1b.mp4');

  b = await store.reviewContent(pool, j.id, v1.current.id, { link_problem: true }, fx.admin);
  assert.ok(b.state.flags.some((f) => f.key === 'link_problem'));
  b = await store.reviewContent(pool, j.id, v1.current.id, { url: 'https://example.com/v1c.mp4' }, fx.admin);
  assert.equal(b.state.content.link_problems, 0, 'a new link clears the problem');

  const page = await store.getBrief(pool, j.id, { today: TODAY });
  const row = (await store.listJobs(pool, { today: TODAY })).find((x) => x.id === j.id);
  assert.deepEqual(row.state.filters, page.state.filters);
  assert.deepEqual(row.state.flags, page.state.flags);
  assert.equal(row.state.next_action.key, page.state.next_action.key);
  assert.equal(page.state.filters.needs_chasing, true, 'due 12 Dec with pieces missing');
  assert.equal(row.brief, undefined, 'the list leaves the brief text out');

  await store.updateBrief(pool, j.id, { status: 'live' }, fx.admin);
  assert.equal((await store.listJobs(pool, { includeClosed: false, today: TODAY })).some((x) => x.id === j.id), false, 'completed jobs only with Show completed');
  await store.updateBrief(pool, j.id, { status: 'content_received' }, fx.admin);
});

test('jobs: an approved video links to its Meta Upload row once, and shows Meta\'s own status', { skip }, async () => {
  const j = fx.job;
  let b = await store.getBrief(pool, j.id, { today: TODAY });
  const v1 = b.state.content.items.find((i) => i.key === 'video-1').current;
  const [mu] = await q("INSERT INTO meta_uploads (file_name, size, upload_status, uploaded_bytes) VALUES ('ugc-test-1.mp4', 10, 'ready', 10) RETURNING id");
  const [mu2] = await q("INSERT INTO meta_uploads (file_name, size, upload_status, uploaded_bytes) VALUES ('ugc-test-2.mp4', 10, 'ready', 10) RETURNING id");
  await assert.rejects(() => store.linkMetaUpload(pool, j.id, v1.id, mu.id, fx.admin), (e) => e.status === 409, 'approve it first');
  await store.reviewContent(pool, j.id, v1.id, { status: 'approved' }, fx.admin);
  b = await store.linkMetaUpload(pool, j.id, v1.id, mu.id, fx.admin);
  assert.equal(b.state.content.items.find((i) => i.key === 'video-1').meta.state, 'waiting');
  const other = await store.addContent(pool, j.id, { url: 'https://example.com/v2.mp4', deliverable: 'video-2' }, fx.admin);
  const v2 = other.content.find((x) => x.deliverable === 'video-2');
  await store.reviewContent(pool, j.id, v2.id, { status: 'approved' }, fx.admin);
  await assert.rejects(() => store.linkMetaUpload(pool, j.id, v2.id, mu.id, fx.admin), (e) => e.status === 409, 'one upload, one video');
  await assert.rejects(() => store.linkMetaUpload(pool, j.id, v1.id, 999999, fx.admin), (e) => e.status === 404 || e.status === 400);
  await q("UPDATE meta_uploads SET meta_status = 'done', meta_ad_id = '120210000000777' WHERE id = $1", [mu.id]);
  await assert.rejects(() => store.linkMetaUpload(pool, j.id, v1.id, mu2.id, fx.admin), (e) => e.status === 409, 'never re-linked once it is in Meta');
  b = await store.getBrief(pool, j.id, { today: TODAY });
  const meta = b.state.content.items.find((i) => i.key === 'video-1').meta;
  assert.deepEqual([meta.state, meta.ad_id], ['uploaded', '120210000000777']);
  assert.notEqual(b.status, 'live', 'one video on Meta does not complete the job');
});

// ---------- the brief builder ----------
test('builder: no title needed; the defaults are copied in, and defaults and briefs never change each other', { skip }, async () => {
  const saved = await store.getDefaults(pool);
  const before = (await q('SELECT COUNT(*)::int AS n FROM ugc_shipments'))[0].n;
  const fetches = [];
  const realFetch = global.fetch;
  global.fetch = async (...a) => { fetches.push(a); throw new Error('no network in this test'); };
  try {
    const b = await store.createBrief(pool, { creator_id: fx.creator.id, videos_requested: 1 }, fx.admin);
    assert.equal(b.title, null, 'no title is needed');
    assert.match(b.label, /^Jess Lee · [A-Z][a-z]{2} \d{4}( \(\d+\))?$/, 'named after the creator and the month');
    assert.equal(b.is_draft, true);
    assert.equal(b.state.next_action.key, 'finish_brief');
    assert.deepEqual(b.brief.dos, saved.dos);
    assert.deepEqual(b.brief.donts, saved.donts);
    assert.equal(b.brand_notes, saved.brand_notes, 'brand notes are copied, but not shared until ticked');
    assert.equal(b.include_brand_notes, false);
    assert.equal(b.due_date, null, 'no due date is invented');

    // Editing this brief's guidelines leaves the defaults alone.
    const edited = await store.saveBuilder(pool, b.id, { brief: { ...b.brief, dos: ['Only for this brief'] }, guidelines_source: 'edited' }, fx.admin);
    assert.equal(edited.guidelines_source, 'edited');
    assert.deepEqual(edited.brief.dos, ['Only for this brief']);
    assert.deepEqual((await store.getDefaults(pool)).dos, saved.dos);

    // New defaults reach the next brief only.
    const other = await store.createBrief(pool, { creator_id: fx.creator.id }, fx.admin);
    const nd = await store.saveDefaults(pool, { dos: ['New default do'], donts: saved.donts, brand_notes: saved.brand_notes, reference_links: [{ url: 'https://example.com/ref', label: 'Example' }] }, fx.admin);
    assert.equal(nd.updated_by_name, 'UGC Test Admin');
    assert.deepEqual((await store.getBrief(pool, other.id)).brief.dos, saved.dos, 'a brief made already keeps its own copy');
    assert.deepEqual((await store.getBrief(pool, b.id)).brief.dos, ['Only for this brief']);
    const next = await store.createBrief(pool, { creator_id: fx.creator.id }, fx.admin);
    assert.deepEqual(next.brief.dos, ['New default do']);
    assert.deepEqual(next.reference_links, [{ url: 'https://example.com/ref', label: 'Example' }]);
    assert.equal(next.include_references, false);
    await assert.rejects(() => store.saveDefaults(pool, { dos: [], donts: [], reference_links: [{ url: 'not a link' }] }, fx.admin), (e) => e.status === 400 && e.field === 'reference_links');

    // Whatever the builder sends on the first save is kept as it is.
    const own = await store.createBrief(pool, { creator_id: fx.creator.id, brief: { hooks: ['Mine'], dos: ['Mine too'] }, sections: ['hooks'], fee: '' }, fx.admin);
    assert.equal(own.guidelines_source, null);
    assert.deepEqual(own.brief.dos, ['Mine too']);
    assert.deepEqual(own.brief_sections, ['hooks']);
    assert.equal(own.fee, null, 'a cleared fee is not agreed yet, never $0');
    for (const x of [b, other, next, own]) await store.updateBrief(pool, x.id, { status: 'cancelled' }, fx.admin);
  } finally {
    global.fetch = realFetch;
    await store.saveDefaults(pool, saved, fx.admin);
  }
  assert.equal(fetches.length, 0, 'saving calls nobody');
  assert.equal((await q('SELECT COUNT(*)::int AS n FROM ugc_shipments'))[0].n, before, 'saving never makes a parcel');
});

test('builder: one save holds the angle, sections, notes and products; products lock once the gift is sent; Claude drafts are flagged when products change', { skip }, async () => {
  const b = await store.createBrief(pool, { creator_id: fx.creator.id, videos_requested: 1, products: [{ style_code: 'AB1234567CD', product_name: 'Boxy Tee', size: 'M', quantity: 1 }] }, fx.admin);
  assert.equal(b.products.length, 1);
  assert.ok(b.events.some((e) => /created with 1 product/.test(e.message)));
  const pid = b.products[0].id;

  let s = await store.saveBuilder(pool, b.id, {
    angle: 'styling', direction: 'Two ways to wear it.', due_date: '2026-12-30', fee: '300', raw_footage: false,
    sections: ['hooks', 'captions'], brief: { hooks: ['One tee, two looks.'], caption_ideas: ['Which one?'], dos: b.brief.dos, donts: b.brief.donts },
    mention_notes: '280gsm cotton.', include_brand_notes: true,
    products: [{ id: pid, style_code: 'AB1234567CD', size: 'L', quantity: 2 }, { style_code: 'CD7654321AB', product_name: 'Wide Pant', size: '32', quantity: 1 }],
    model: 'claude-test',
  }, fx.admin);
  assert.equal(s.angle, 'styling');
  assert.equal(s.concept, 'STYLING', 'the styling angle is also the STYLING concept');
  assert.deepEqual(s.brief_sections, ['hooks', 'captions']);
  assert.deepEqual(s.brief.dos, b.brief.dos, "Do's & don'ts switched off keep their text");
  assert.equal(Number(s.fee), 300);
  assert.equal(s.raw_footage, false);
  assert.deepEqual(s.products.map((p) => [p.style_code, p.size, p.quantity]), [['AB1234567CD', 'L', 2], ['CD7654321AB', '32', 1]]);
  assert.equal(s.products_changed_at, null, 'products saved with the draft are what it was drafted from');
  assert.ok(s.brief_generated_at);
  const model = store.creatorBriefModel(s);
  const text = require('../public/ugcBrief').toText(model);
  assert.match(text, /One tee, two looks\./);
  assert.match(text, /\nCaption ideas\n/);
  assert.match(text, /\nSpecific notes\n- 280gsm cotton\./, 'Specific notes are the saved mention_notes');
  assert.doesNotMatch(text, /\nDo's & don'ts\n/, "Do's & don'ts are switched off");
  assert.doesNotMatch(text, /Two ways to wear it|\$300|300/, 'the AI instructions and the fee stay internal');
  assert.doesNotMatch(text, /raw footage/, 'no raw footage asked for on this one');
  assert.doesNotMatch(text, /\nBrand notes\n/, 'brand notes are the Creator Guide\'s now (v3.3.1)');

  s = await store.saveBuilder(pool, b.id, { products: [{ id: pid, style_code: 'AB1234567CD', size: 'XL', quantity: 2 }] }, fx.admin);
  assert.ok(s.products_changed_at, 'products changed after a Claude draft: flagged for checking');
  assert.equal(s.brief.hooks[0], 'One tee, two looks.', 'the brief itself is never rewritten');
  s = await store.saveBuilder(pool, b.id, { products_checked: true }, fx.admin);
  assert.equal(s.products_changed_at, null);

  await assert.rejects(() => store.saveBuilder(pool, b.id, { fee: 'abc' }, fx.admin), (e) => e.status === 400 && e.field === 'fee');
  await assert.rejects(() => store.saveBuilder(pool, b.id, { angle: 'nope' }, fx.admin), (e) => e.status === 400 && e.field === 'angle');

  const spare = await store.createCreator(pool, { name: 'Sam Spare' });
  const moved = await store.saveBuilder(pool, b.id, { creator_id: spare.id }, fx.admin);
  assert.equal(moved.creator_id, spare.id, 'the creator can change before anything has happened');
  await store.saveBuilder(pool, b.id, { creator_id: fx.creator.id }, fx.admin);

  await q("INSERT INTO ugc_shipments (brief_id, status, customer_po, ship_to, lines) VALUES ($1, 'draft', 'TEST PO', '{}', '[]')", [b.id]);
  await assert.rejects(() => store.saveBuilder(pool, b.id, { products: [] }, fx.admin), (e) => e.status === 409 && e.field === 'products');
  await assert.rejects(() => store.saveBuilder(pool, b.id, { creator_id: spare.id }, fx.admin), (e) => e.status === 409 && e.field === 'creator_id');
  s = await store.saveBuilder(pool, b.id, { mention_notes: 'Still editable.', products: s.products.map((p) => ({ id: p.id, style_code: p.style_code, size: p.size, quantity: p.quantity })) }, fx.admin);
  assert.equal(s.mention_notes, 'Still editable.', 'the words stay editable after the gift, and an unchanged product list is fine');
  fx.builderJob = s;
});

test('a new brief asks for raw footage; editing a creator without the filming field keeps their filming link', { skip }, async () => {
  const b = await store.createBrief(pool, { creator_id: fx.creator.id }, fx.admin);
  assert.equal(b.raw_footage, true, 'raw footage is always asked for on a new brief');
  const text = require('../public/ugcBrief').toText({ ...store.creatorBriefModel({ ...b, brief: { hooks: ['Hi'] }, brief_sections: ['hooks'] }) });
  assert.match(text, /\nDeliverables\n- 1 edited vertical video\n- Original raw footage$/);
  assert.equal((await q('SELECT column_default FROM information_schema.columns WHERE table_name = $1 AND column_name = $2', ['ugc_briefs', 'raw_footage']))[0].column_default, 'true');
  const filmer = (await q("INSERT INTO content_creators (name) VALUES ('Test Filmer UGC') ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING id"))[0].id;
  const c = await store.createCreator(pool, { name: 'Linked Sample', content_creator_id: filmer }, fx.admin);
  const edited = await store.updateCreator(pool, c.id, { name: 'Linked Sample', rate_per_video: '100' }, fx.admin);
  assert.equal(edited.content_creator_id, filmer, 'the creator form no longer has the field, and saving it keeps the stored link');
  await store.updateBrief(pool, b.id, { status: 'cancelled' }, fx.admin);
  await q('DELETE FROM ugc_creators WHERE id = $1', [c.id]);
  await q("DELETE FROM content_creators WHERE name = 'Test Filmer UGC'");
});

test('delete brief: hidden from lists, searches and counts with everything kept; nothing new happens on it; restore puts it back', { skip }, async () => {
  const b = await store.createBrief(pool, { creator_id: fx.creator.id, title: 'Delete me (test)' }, fx.admin);
  await store.saveBuilder(pool, b.id, { brief: { hooks: ['Kept hook'] }, sections: ['hooks'], mention_notes: 'Kept point.' }, fx.admin);
  await q("INSERT INTO ugc_shipments (brief_id, status, customer_po, ship_to, lines, am_order_id) VALUES ($1, 'am_ordered', 'TEST PO DEL', '{}', '[]', 'TEST-AM-1')", [b.id]);
  const shipmentsBefore = (await q('SELECT COUNT(*)::int AS n FROM ugc_shipments'))[0].n;
  const before = await store.summary(pool);
  assert.deepEqual(await store.linkedRecords(pool, b.id), { orders: 1, parcels: 1, meta_uploads: 0 });

  const d = await store.deleteBrief(pool, b.id, fx.admin);
  assert.ok(d.deleted_at);
  assert.ok(!(await store.listJobs(pool, { includeClosed: true, today: TODAY })).some((j) => j.id === b.id), 'gone from the overview, closed ones included');
  assert.ok((await store.listJobs(pool, { deleted: true, includeClosed: true, today: TODAY })).some((j) => j.id === b.id), 'listed under Deleted briefs');
  const after = await store.summary(pool);
  assert.equal(after.deleted_briefs, before.deleted_briefs + 1);
  const kept = await store.getBrief(pool, b.id);
  assert.equal(kept.brief.hooks[0], 'Kept hook', 'everything is kept');
  assert.equal(kept.mention_notes, 'Kept point.');
  assert.equal((await q('SELECT COUNT(*)::int AS n FROM ugc_shipments'))[0].n, shipmentsBefore, 'its parcel and order references stay');
  assert.ok(kept.events.some((e) => /deleted/i.test(e.message)));
  await assert.rejects(() => store.saveBuilder(pool, b.id, { mention_notes: 'x' }, fx.admin), (e) => e.status === 409);
  await assert.rejects(() => store.markBriefSent(pool, b.id, fx.admin), (e) => e.status === 409);
  const again = await store.deleteBrief(pool, b.id, fx.admin);
  assert.equal(String(again.deleted_at), String(d.deleted_at), 'deleting twice (a double click) changes nothing');
  assert.equal(again.events.filter((e) => /deleted/i.test(e.message)).length, 1);

  const r = await store.restoreBrief(pool, b.id, fx.admin);
  assert.equal(r.deleted_at, null);
  assert.ok((await store.listJobs(pool, { includeClosed: true, today: TODAY })).some((j) => j.id === b.id), 'back in the overview');
  assert.equal((await store.summary(pool)).deleted_briefs, before.deleted_briefs);
  assert.ok(r.events.some((e) => /restored/i.test(e.message)));
  await store.updateBrief(pool, b.id, { status: 'cancelled' }, fx.admin);
});

test('one folder link: each video and the raw footage are received and reviewed on their own; saving the folder approves nothing', { skip }, async () => {
  const j = fx.builderJob;
  await assert.rejects(() => store.addContent(pool, j.id, { deliverable: 'video-1', from_folder: true }, fx.admin), (e) => e.status === 400, 'no folder yet');
  await assert.rejects(() => store.updateBrief(pool, j.id, { content_folder_url: 'drive folder' }, fx.admin), (e) => e.status === 400);
  let b = await store.updateBrief(pool, j.id, { content_folder_url: 'https://drive.google.com/drive/folders/test-folder' }, fx.admin);
  assert.equal(b.state.content.received, 0, 'saving the folder marks nothing received');
  b = await store.updateBrief(pool, j.id, { raw_footage: true }, fx.admin);
  b = await store.addContent(pool, j.id, { deliverable: 'video-1', from_folder: true, kind: 'video' }, fx.admin);
  b = await store.addContent(pool, j.id, { deliverable: 'raw', from_folder: true, kind: 'video' }, fx.admin);
  const items = Object.fromEntries(b.state.content.items.map((i) => [i.key, i]));
  assert.equal(items['video-1'].current.url, null);
  assert.equal(items.raw.current.url, null);
  assert.deepEqual([items['video-1'].current.status, items.raw.current.status], ['received', 'received']);
  b = await store.reviewContent(pool, j.id, items['video-1'].current.id, { status: 'approved' }, fx.admin);
  const after = Object.fromEntries(b.state.content.items.map((i) => [i.key, i]));
  assert.equal(after['video-1'].current.status, 'approved');
  assert.equal(after.raw.current.status, 'received', 'approving one leaves the other to be reviewed');
  assert.equal(b.state.next_action.key === 'upload_meta' || b.state.next_action.key === 'review', true);
  b = await store.reviewContent(pool, j.id, after.raw.current.id, { status: 'changes_requested', feedback: 'Longer clips please' }, fx.admin);
  assert.ok(b.events.some((e) => /folder/i.test(e.message)), 'the folder change is in the history');
  await store.updateBrief(pool, j.id, { status: 'cancelled' }, fx.admin);
});

test('gifting (fakes): with stop_after_am the Shippit order is its own step; a failed tracking read keeps the last good one', { skip }, async () => {
  const b = await store.createBrief(pool, { creator_id: fx.creator.id, title: 'Two-step gift' }, fx.admin);
  await store.addProduct(pool, b.id, { style_code: 'AB1234567CD', product_name: 'Boxy Tee', size: 'M', quantity: 1 });
  const orders = {};
  const shS = shippit.settings(SH_LIVE);
  const live = { amSettings: am.settings(AM_LIVE, TEST_CUSTOMER), shippitSettings: shS, lookup, amGet: fakeAm({ orders }), today: TODAY };
  const p = await gifting.preview(pool, b.id, live);
  const posts = [];
  const f = async (url, opts) => {
    const body = JSON.parse(opts.body);
    posts.push(url);
    if (url.includes('apparelmagic')) { orders['7101'] = heldAs('7101', body); return { status: 200, text: async () => JSON.stringify({ response: [{ order_id: '7101' }] }) }; }
    return { status: 200, text: async () => JSON.stringify({ response: { tracking_number: 'PPTWO1', tracking_url: 'https://app.shippit.com/tracking/PPTWO1' } }) };
  };
  const out = await gifting.send(pool, b.id, { ...live, fingerprint: p.fingerprint, userId: fx.admin, fetchImpl: f, pickPriority: 'no_rush', stopAfterAm: true });
  let s = out.brief.shipments.find((x) => x.id === out.shipment_id);
  assert.equal(posts.length, 1, 'only the ApparelMagic order so far');
  assert.equal(s.status, 'am_ordered');
  assert.ok(s.ordered_at, 'the order time is the confirmed order, not the record');
  assert.ok(out.brief.state.flags.some((x) => x.key === 'no_shippit'));
  await gifting.createShippitOrder(pool, b.id, s.id, { userId: fx.admin, shippitSettings: shS, fetchImpl: f });
  s = await store.getShipment(pool, b.id, s.id);
  assert.equal(posts.length, 2);
  assert.equal(s.tracking_number, 'PPTWO1');
  assert.equal(s.status, 'shippit_created');

  const track = (events, status = 200) => async () => ({ status, text: async () => JSON.stringify({ response: { track: events } }) });
  let r = await gifting.refreshTracking(pool, b.id, s.id, { shippitSettings: shS, fetchImpl: track([{ status: 'ready_for_pickup', date: '2026-12-15T00:00:00Z' }, { status: 'in_transit', date: '2026-12-16T00:00:00Z' }]) });
  assert.equal(r.ok, true);
  assert.equal(r.shipment.status, 'in_transit');
  assert.equal(r.shipment.shipped_on, '2026-12-16');
  assert.equal(r.shipment.expected_delivery_on, null, "Shippit's lookup has no expected date, so none is made up");
  assert.ok(r.shipment.tracking_checked_at);
  const checkedAt = r.shipment.tracking_checked_at;
  r = await gifting.refreshTracking(pool, b.id, s.id, { shippitSettings: shS, fetchImpl: track([], 503) });
  assert.equal(r.ok, false);
  assert.match(r.problem, /couldn't look that parcel up/);
  assert.equal(r.shipment.tracking_state, 'in_transit', 'the last good read stays');
  assert.equal(r.shipment.shipped_on, '2026-12-16');
  assert.equal(new Date(r.shipment.tracking_checked_at).getTime(), new Date(checkedAt).getTime());
  assert.ok(r.shipment.tracking_error);
  r = await gifting.refreshTracking(pool, b.id, s.id, { shippitSettings: shS, fetchImpl: track([{ status: 'in_transit', date: '2026-12-16T00:00:00Z' }, { status: 'completed', date: '2026-12-18T02:00:00Z' }]) });
  assert.equal(r.shipment.status, 'delivered');
  assert.equal(r.shipment.delivered_on, '2026-12-18');
  assert.equal(r.shipment.tracking_error, null);
});

// ---------- v2.9.5: one press, one parcel; typed order numbers are checked; a recorded parcel is never "ordered" ----------

const jobState = () => require('../src/lib/ugc/job');
async function recordedGift(title, sendKey) {
  const off = { amSettings: am.settings({ AM_SUBDOMAIN: 'wndrr', AM_TOKEN: 't' }, TEST_CUSTOMER), shippitSettings: shippit.settings({}), lookup, amGet: fakeAm(), today: TODAY };
  const b = await store.createBrief(pool, { creator_id: fx.creator.id, title }, fx.admin);
  await store.addProduct(pool, b.id, { style_code: 'AB1234567CD', product_name: 'Boxy Tee', size: 'M', quantity: 1 });
  const p = await gifting.preview(pool, b.id, off);
  const f = fakeFetch(500, {});
  const out = await gifting.send(pool, b.id, { ...off, fingerprint: p.fingerprint, userId: fx.admin, fetchImpl: f, pickPriority: 'no_rush', sendKey });
  assert.equal(f.calls.length, 0);
  return { b, s: out.brief.shipments[0], off, p, out };
}

test('gift guards: the same press twice makes one parcel, a brief has one gift, and its products then stay put', { skip }, async () => {
  const b0 = await store.createBrief(pool, { creator_id: fx.creator.id, title: 'Merge test' }, fx.admin);
  await store.addProduct(pool, b0.id, { style_code: 'AB1234567CD', size: 'm', quantity: 4 });
  const merged = await store.addProduct(pool, b0.id, { style_code: 'AB1234567CD', size: 'M', quantity: 3 });
  assert.deepEqual(merged.products.map((x) => Number(x.quantity)), [7], 'the same SKU again adds to its line');
  await assert.rejects(() => store.addProduct(pool, b0.id, { style_code: 'AB1234567CD', size: 'M', quantity: 4 }), (e) => e.status === 400 && /ten of one product/.test(e.message));

  const { b, s, off, p } = await recordedGift('Guard gift', 'guard-key-0001');
  const again = await gifting.send(pool, b.id, { ...off, fingerprint: p.fingerprint, userId: fx.admin, pickPriority: 'no_rush', sendKey: 'guard-key-0001' });
  assert.equal(again.replayed, true);
  assert.equal(again.shipment_id, s.id);
  assert.equal((await gifting.findAttempt(pool, b.id, 'guard-key-0001')).id, s.id, 'a timed-out page can ask what its press did');
  assert.equal(await gifting.findAttempt(pool, b.id, 'not a key!'), null);
  await assert.rejects(() => gifting.send(pool, b.id, { ...off, fingerprint: p.fingerprint, userId: fx.admin, pickPriority: 'no_rush', sendKey: 'guard-key-0002' }), (e) => e.status === 409 && /already exists \(parcel .*nothing new was sent/.test(e.message));
  assert.equal((await q("SELECT COUNT(*)::int AS n FROM ugc_shipments WHERE brief_id = $1", [b.id]))[0].n, 1);
  await assert.rejects(() => store.addProduct(pool, b.id, { style_code: 'AB1234567CD', size: 'L' }), (e) => e.status === 409 && e.message === 'A parcel is recorded for this brief, so its products can no longer be edited here.', 'recorded only: never said to be with the warehouse');
  const pid = (await store.getBrief(pool, b.id)).products[0].id;
  await assert.rejects(() => store.updateProduct(pool, b.id, pid, { quantity: 2 }), (e) => e.status === 409);
  await assert.rejects(() => store.removeProduct(pool, b.id, pid), (e) => e.status === 409);

  const sh = jobState().shippingState([await store.getShipment(pool, b.id, s.id)], TODAY);
  assert.equal(sh.ordered, false, 'recorded here, not ordered anywhere');
});

test('typed order numbers: checked in ApparelMagic first; an unreadable one shows Checking order, never Ordered', { skip }, async () => {
  const { b, s } = await recordedGift('Typed order gift', 'typed-key-0001');
  const amS = am.settings({ AM_SUBDOMAIN: 'wndrr', AM_TOKEN: 't' }, TEST_CUSTOMER);
  const orders = {
    8100: { order_id: '8100', customer_id: '77', customer_po: s.customer_po, date: '12/15/2026' },
    8200: { order_id: '8200', customer_id: '99', customer_po: 'SOMEONE ELSE', date: '12/01/2026' },
  };
  const amGet = fakeAm({ orders });
  const opts = { userId: fx.admin, amSettings: amS, amGet, today: TODAY };
  await assert.rejects(() => gifting.recordByHand(pool, b.id, s.id, { am_order_id: '8300' }, opts), (e) => e.status === 400 && /has no order 8300/.test(e.message));
  await assert.rejects(() => gifting.recordByHand(pool, b.id, s.id, { am_order_id: '8200' }, opts), (e) => e.status === 400 && /under customer 99/.test(e.message));
  assert.equal((await store.getShipment(pool, b.id, s.id)).am_order_id, null, 'a refused number changes nothing');

  const down = async (endpoint, params) => { if (/^orders\//.test(endpoint)) throw new Error('offline'); return amGet(endpoint, params); };
  let r = await gifting.recordByHand(pool, b.id, s.id, { am_order_id: '8100' }, { ...opts, amGet: down });
  assert.equal(r.am_order_id, '8100');
  assert.equal(r.am_order_confirmed_at, null);
  assert.equal(r.status, 'draft');
  assert.match(r.last_error, /Couldn't check order 8100/);
  let sh = jobState().shippingState([r], TODAY);
  assert.equal(sh.ordered, false, 'a number nobody could check is not an order');
  assert.equal(sh.checking, true);

  assert.equal((await gifting.checkOrder(pool, b.id, s.id, opts)).state, 'confirmed');
  r = await store.getShipment(pool, b.id, s.id);
  assert.equal(r.status, 'am_ordered');
  assert.ok(r.am_order_confirmed_at);
  assert.equal(r.am_order_date, '2026-12-15', "ApparelMagic's own date for the order");
  sh = jobState().shippingState([r], TODAY);
  assert.equal(sh.ordered, true);
  assert.equal(sh.all_shipped, false, 'ordered is not shipped');
  assert.equal(sh.ordered_on, '2026-12-15');
  await assert.rejects(() => gifting.recordByHand(pool, b.id, s.id, { am_order_id: '' }, opts), (e) => e.status === 409, 'a confirmed order stays');

  const other = await recordedGift('Second typed gift', 'typed-key-0002');
  await assert.rejects(() => gifting.recordByHand(pool, other.b.id, other.s.id, { am_order_id: '8100' }, opts), (e) => e.status === 409 && /already on parcel/.test(e.message));

  await assert.rejects(() => gifting.recordByHand(pool, b.id, s.id, { shipped_on: '2026-12-16' }, opts), (e) => e.status === 400 && /future/.test(e.message));
  r = await gifting.recordByHand(pool, b.id, s.id, { shipped_on: TODAY }, opts);
  assert.equal(r.status, 'in_transit');
  r = await gifting.recordByHand(pool, b.id, s.id, { cancelled: true }, opts);
  assert.equal(r.status, 'cancelled');
  r = await gifting.recordByHand(pool, b.id, s.id, { cancelled: false }, opts);
  assert.equal(r.status, 'in_transit', 'undoing a cancel goes back to what the dates say');
});

test('check order: found by Customer PO, several flagged, none frees the parcel only after a fresh search', { skip }, async () => {
  const amS = am.settings({ AM_SUBDOMAIN: 'wndrr', AM_TOKEN: 't' }, TEST_CUSTOMER);
  const opts = (amGet) => ({ userId: fx.admin, amSettings: amS, amGet });
  const parked = async (title, key) => {
    const g = await recordedGift(title, key);
    await q("UPDATE ugc_shipments SET status = 'needs_attention', updated_at = now() - interval '5 minutes' WHERE id = $1", [g.s.id]);
    return g;
  };

  const a = await parked('Unclear gift', 'check-key-0001');
  await assert.rejects(() => gifting.releaseParcel(pool, a.b.id, a.s.id, { userId: fx.admin }), (e) => e.status === 409, 'not before ApparelMagic is searched');
  assert.equal((await gifting.checkOrder(pool, a.b.id, a.s.id, opts(fakeAm({ byPo: [] })))).state, 'none');
  const freed = await gifting.releaseParcel(pool, a.b.id, a.s.id, { userId: fx.admin });
  assert.equal(freed.status, 'draft');

  const two = await parked('Doubled gift', 'check-key-0002');
  const byPo = [{ order_id: '8501', customer_po: two.s.customer_po }, { order_id: '8502', customer_po: two.s.customer_po }];
  assert.equal((await gifting.checkOrder(pool, two.b.id, two.s.id, opts(fakeAm({ byPo })))).state, 'several');
  assert.match((await store.getShipment(pool, two.b.id, two.s.id)).last_error, /8501, 8502/);

  const one = await parked('Found gift', 'check-key-0003');
  const orders = { 8600: { order_id: '8600', customer_id: '77', customer_po: one.s.customer_po, date: '2026-12-15' } };
  assert.equal((await gifting.checkOrder(pool, one.b.id, one.s.id, opts(fakeAm({ byPo: [{ order_id: '8600', customer_po: one.s.customer_po }], orders })))).state, 'confirmed');
  const s = await store.getShipment(pool, one.b.id, one.s.id);
  assert.deepEqual([s.status, s.am_order_id], ['am_ordered', '8600']);

  // Ordered, but Shippit's answer was lost: shipping only can be tried again, after a pause.
  await q("UPDATE ugc_shipments SET status = 'needs_attention', updated_at = now() WHERE id = $1", [one.s.id]);
  await assert.rejects(() => gifting.releaseShipping(pool, one.b.id, one.s.id, { userId: fx.admin }), (e) => e.status === 409);
  await q("UPDATE ugc_shipments SET updated_at = now() - interval '3 minutes' WHERE id = $1", [one.s.id]);
  assert.equal((await gifting.releaseShipping(pool, one.b.id, one.s.id, { userId: fx.admin })).status, 'am_ordered');
});

test('email: two staff, two mailboxes: each connects, signs, sends and gets replies as themselves, and neither can use the other\'s', { skip }, async () => {
  const crypto = require('crypto');
  const briefEmail = require('../src/lib/ugc/briefEmail');
  const guides = require('../src/lib/ugc/guide');
  const { makeGuide } = require('./_ugcGuide');
  const { normaliseBrief } = require('../src/lib/ugc/brief');
  const PASS = { 'ugc-admin@test.invalid': 'first-password', 'ugc-member@test.invalid': 'second-password' };
  const sends = []; const copies = [];
  const mail = {
    verify: async (o) => { if (o.pass !== PASS[o.user]) { const e = new Error('no'); e.code = 'auth'; throw e; } return true; },
    send: async (o) => { sends.push(o); return { outcome: 'accepted', reply: '250 OK' }; },
    saveToSent: async (o) => { copies.push(o); return { saved: true, folder: 'Sent' }; },
  };
  const env = { SESSION_SECRET: 'a test secret, not a real one', UGC_MAIL_DOMAINS: 'test.invalid' };
  const svc = briefEmail.create({ mail, env });
  const key = briefEmail.secretKey(env);
  const one = { ...(await q("SELECT id, email FROM users WHERE email = 'ugc-admin@test.invalid'"))[0], name: 'Lucy Example' };
  const two = { ...(await q("SELECT id, email FROM users WHERE email = 'ugc-member@test.invalid'"))[0], name: 'Sheridan Example' };
  const c = await store.createCreator(pool, { name: 'Two Senders', email: 'two.senders@example.com' }, fx.admin);
  const brief = async (hook) => {
    const b = await store.createBrief(pool, { creator_id: c.id, title: hook }, fx.admin);
    await store.saveBriefText(pool, b.id, { brief: normaliseBrief({ hooks: [hook] }), sections: ['hooks'] }, fx.admin);
    return b;
  };
  await guides.add(pool, { pdf: await makeGuide(), fileName: 'Guide.pdf', userId: one.id });
  const b1 = await brief('First hook'); const b2 = await brief('Second hook');
  const press = (p, k) => ({ to: p.to, subject: p.subject, intro: p.intro, fingerprint: p.attachment.fingerprint, pdf_sha256: p.attachment.sha256, send_key: k });

  // The first person connects. The second still has to connect their own: the composer says so, for their own address, and nothing sends.
  await svc.connect(pool, one, PASS[one.email]);
  const p2 = await svc.prepare(pool, b2.id, two);
  assert.deepEqual([p2.mailbox.email, p2.mailbox.connected, p2.mailbox.can_connect], [two.email, false, true]);
  await assert.rejects(() => svc.send(pool, b2.id, two, press(p2, 'two-staff-key-000001')), (e) => e.status === 409 && e.field === 'mailbox');
  // Someone else's mailbox password doesn't connect this person: it is always checked as their own address.
  await assert.rejects(() => svc.connect(pool, two, PASS[one.email]), (e) => e.status === 400);
  assert.equal(sends.length, 0);
  await svc.connect(pool, two, PASS[two.email]);
  // What the browser gets about a mailbox never carries the password, sealed or not.
  for (const u of [one, two]) { const s = JSON.stringify(await svc.status(pool, u)); assert.ok(!/secret|password|v2:/.test(s) && !s.includes(PASS[u.email]), s); }

  // Each draft signs off as the person signed in; each email goes from, and replies to, their own address, through their own sign-in.
  const pa = await svc.prepare(pool, b1.id, one); const pb = await svc.prepare(pool, b2.id, two);
  assert.match(pa.intro, /Thanks,\nLucy\nWNDRR$/);
  assert.match(pb.intro, /Thanks,\nShez\nWNDRR$/);
  // Both at once: neither press picks up the other's sign-in.
  const [ra, rb] = await Promise.all([svc.send(pool, b1.id, one, press(pa, 'two-staff-key-000002')), svc.send(pool, b2.id, two, press(pb, 'two-staff-key-000003'))]);
  assert.deepEqual([ra.email.from_email, rb.email.from_email], [one.email, two.email]);
  for (const u of [one, two]) {
    const s = sends.find((x) => x.user === u.email); const k = copies.find((x) => x.user === u.email);
    assert.deepEqual([s.pass, s.from, k.pass], [PASS[u.email], u.email, PASS[u.email]]);
    assert.ok(s.message.startsWith(`From: "${u.name}" <${u.email}>\r\nReply-To: <${u.email}>\r\n`), s.message.slice(0, 120));
  }
  const by = await q('SELECT brief_id, sent_by_user_id FROM ugc_brief_emails WHERE brief_id = ANY($1) ORDER BY brief_id', [[b1.id, b2.id]]);
  assert.deepEqual(by.map((r) => r.sent_by_user_id), [one.id, two.id]);

  // On the server: a stored password put on somebody else's row can't be opened there, and nothing is sent with it.
  const held = (await q('SELECT secret FROM ugc_mailboxes WHERE user_id = $1', [two.id]))[0].secret;
  await q('UPDATE ugc_mailboxes SET secret = (SELECT secret FROM ugc_mailboxes WHERE user_id = $1) WHERE user_id = $2', [one.id, two.id]);
  const b3 = await brief('Third hook'); const pc = await svc.prepare(pool, b3.id, two); const count = sends.length;
  await assert.rejects(() => svc.send(pool, b3.id, two, press(pc, 'two-staff-key-000004')), (e) => e.status === 409 && e.field === 'mailbox');
  assert.equal(sends.length, count);
  await q('UPDATE ugc_mailboxes SET secret = $2, last_error = NULL WHERE user_id = $1', [two.id, held]);
  // Their sign-in address changed: the old connection no longer counts, so they connect again.
  assert.equal((await svc.status(pool, { ...two, email: 'new-address@test.invalid' })).connected, false);
  // A connection made before v3.3.5 still works, and is sealed to its owner on first use.
  const iv = crypto.randomBytes(12); const ci = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([ci.update(PASS[one.email], 'utf8'), ci.final()]);
  await q('UPDATE ugc_mailboxes SET secret = $2 WHERE user_id = $1', [one.id, `v1:${Buffer.concat([iv, ci.getAuthTag(), enc]).toString('base64')}`]);
  const pd = await svc.prepare(pool, b3.id, one);
  assert.equal((await svc.send(pool, b3.id, one, press(pd, 'two-staff-key-000005'))).email.status, 'accepted');
  assert.equal(sends[sends.length - 1].pass, PASS[one.email]);
  assert.match((await q('SELECT secret FROM ugc_mailboxes WHERE user_id = $1', [one.id]))[0].secret, /^v2:/);

  // Disconnecting one leaves the other's alone.
  await svc.disconnect(pool, one);
  assert.deepEqual([(await svc.status(pool, one)).connected, (await svc.status(pool, two)).connected], [false, true]);
  await svc.disconnect(pool, two);
  for (const t of ['ugc_brief_emails', 'ugc_guides']) await q(`DELETE FROM ${t}`);
});

test('email brief: from the person\'s own mailbox, only on Send email, with the exact PDF kept; never twice, and never marked sent on a failure', { skip }, async () => {
  const crypto = require('crypto');
  const briefEmail = require('../src/lib/ugc/briefEmail');
  const guides = require('../src/lib/ugc/guide');
  const { makeGuide, readPdf } = require('./_ugcGuide');
  const { normaliseBrief } = require('../src/lib/ugc/brief');
  const sends = [];
  const verifies = [];
  let next = 'accepted';
  const mail = {
    verify: async (o) => { verifies.push(o); if (o.pass !== 'right-password') { const e = new Error('no'); e.code = 'auth'; throw e; } return true; },
    send: async (o) => {
      sends.push(o);
      if (next === 'accepted') return { outcome: 'accepted', reply: '250 2.0.0 OK queued as ABC' };
      if (next === 'unsure') return { outcome: 'unsure', error: 'The mail server stopped answering. The whole message had been handed over, so it may have been sent.' };
      return { outcome: 'failed', error: 'The mail server refused the recipient address (550 No such user).', code: 'recipient' };
    },
    saveToSent: async () => ({ saved: true, folder: 'Sent Items' }),
  };
  const env = { SESSION_SECRET: 'a test secret, not a real one', UGC_MAIL_DOMAINS: 'test.invalid' };
  const svc = briefEmail.create({ mail, env });
  const admin = (await q('SELECT id, name, email FROM users WHERE id = $1', [fx.admin]))[0];
  const member = (await q("SELECT id, name, email FROM users WHERE email = 'ugc-member@test.invalid'"))[0];
  const c = await store.createCreator(pool, { name: 'Mail Test', email: 'mail.test@example.com', address_line1: '12 Hidden St', suburb: 'Fitzroy', state: 'VIC', postcode: '3065' }, fx.admin);
  const b = await store.createBrief(pool, { creator_id: c.id, title: 'Email test', fee: 250 }, fx.admin);
  const text = (hook) => store.saveBriefText(pool, b.id, { brief: normaliseBrief({ hooks: [hook] }), sections: ['hooks'], mention_notes: 'Point one', avoid_notes: '' }, fx.admin);
  await text('A hook');

  // No Creator Guide stored: nothing can be put together or sent, and the message says what to do.
  assert.equal((await q('SELECT COUNT(*)::int AS n FROM ugc_guides'))[0].n, 0);
  await assert.rejects(() => svc.prepare(pool, b.id, admin), (e) => e.status === 409 && e.field === 'guide' && /An admin can add it/.test(e.message));
  await guides.add(pool, { pdf: await makeGuide(), fileName: 'Guide.pdf', userId: admin.id });

  // Opening the composer sends and marks nothing.
  const prep = await svc.prepare(pool, b.id, admin);
  assert.deepEqual([prep.to, prep.subject, prep.mailbox.connected, prep.sendable], ['mail.test@example.com', 'WNDRR | Your Creative Brief', false, true]);
  assert.match(prep.intro, /^Hi Mail,/);
  assert.deepEqual([prep.attachment.name, prep.attachment.guide_version, prep.attachment.pages], ['WNDRR Creative Brief - Mail Test.pdf', 1, 6], 'one PDF: the four guide pages with their two in it');
  assert.equal((await store.getBrief(pool, b.id)).brief_sent_at, null);
  const body = (p, extra = {}) => ({ to: p.to, subject: p.subject, intro: p.intro, fingerprint: p.attachment.fingerprint, pdf_sha256: p.attachment.sha256, ...extra });

  // No mailbox connected: nothing is sent.
  await assert.rejects(() => svc.send(pool, b.id, admin, body(prep, { send_key: 'email-key-000000001' })), (e) => e.status === 409 && e.field === 'mailbox');
  // Connect email: a wrong password isn't kept; the right one is checked as the person's own address, then kept sealed.
  await assert.rejects(() => svc.connect(pool, admin, 'wrong-password'), (e) => e.status === 400 && /didn't accept that password/.test(e.message));
  assert.equal((await q('SELECT COUNT(*)::int AS n FROM ugc_mailboxes'))[0].n, 0);
  await assert.rejects(() => svc.connect(pool, { ...admin, email: 'someone@gmail.com' }, 'x'), (e) => e.status === 400, 'a mailbox on another server is never sent this server');
  assert.equal((await svc.connect(pool, admin, 'right-password')).connected, true);
  assert.equal(verifies[verifies.length - 1].user, admin.email);
  const row = (await q('SELECT * FROM ugc_mailboxes WHERE user_id = $1', [admin.id]))[0];
  assert.ok(!row.secret.includes('right-password'));
  assert.equal(briefEmail.open(row.secret, briefEmail.secretKey(env), admin), 'right-password');
  // Someone else signed in can't send through it: their own mailbox isn't connected.
  await assert.rejects(() => svc.send(pool, b.id, member, body(prep, { send_key: 'email-key-000000002' })), (e) => e.field === 'mailbox');
  // One real address only.
  await assert.rejects(() => svc.send(pool, b.id, admin, body(prep, { to: 'not an email', send_key: 'email-key-000000003' })), (e) => e.status === 400 && e.field === 'to');
  await assert.rejects(() => svc.send(pool, b.id, admin, body(prep, { to: 'a@b.com, c@d.com', send_key: 'email-key-000000004' })), (e) => e.field === 'to');
  assert.equal(sends.length, 0);

  // The brief changed after the preview: nothing is sent, and the refreshed attachment comes back to review.
  await text('A better hook');
  const changed = await svc.send(pool, b.id, admin, body(prep, { send_key: 'email-key-000000005' }));
  assert.equal(changed.changed, true);
  assert.notEqual(changed.attachment.fingerprint, prep.attachment.fingerprint);
  assert.equal(sends.length, 0);
  const prep2 = await svc.prepare(pool, b.id, admin);

  // A failed send is kept as failed, and the brief isn't marked sent.
  next = 'failed';
  const f = await svc.send(pool, b.id, admin, body(prep2, { send_key: 'email-key-000000006' }));
  assert.equal(f.email.status, 'failed');
  assert.match(f.email.error, /refused the recipient/);
  assert.equal(f.brief.brief_sent_at, null);
  // An unsure send: not marked sent, and nothing else is sent until someone has checked.
  next = 'unsure';
  const u = await svc.send(pool, b.id, admin, body(prep2, { send_key: 'email-key-000000007' }));
  assert.equal(u.email.status, 'unsure');
  assert.equal(u.brief.brief_sent_at, null);
  next = 'accepted';
  const count = sends.length;
  await assert.rejects(() => svc.send(pool, b.id, admin, body(prep2, { send_key: 'email-key-000000008' })), (e) => e.status === 409 && /isn't confirmed yet/.test(e.message));
  assert.equal(sends.length, count, 'blocked before anything went');
  assert.equal((await svc.prepare(pool, b.id, admin)).open.status, 'unsure');
  const r = await svc.resolve(pool, b.id, u.email.id, member, false);
  assert.deepEqual([r.email.status, r.brief.brief_sent_at], ['not_sent', null]);

  // Accepted: sent from the person's own address and mailbox, marked sent, and kept with the PDF that was previewed.
  const ok = await svc.send(pool, b.id, admin, body(prep2, { send_key: 'email-key-000000009' }));
  assert.equal(ok.email.status, 'accepted');
  assert.ok(ok.brief.brief_sent_at);
  assert.equal(ok.brief.brief_sent_by_name, admin.name);
  const sent = sends[sends.length - 1];
  assert.deepEqual([sent.user, sent.pass, sent.from, sent.to], [admin.email, 'right-password', admin.email, 'mail.test@example.com']);
  assert.match(sent.message, new RegExp(`^From: "${admin.name}" <${admin.email.replace('.', '\\.')}>`));
  assert.match(sent.message, /Content-Type: application\/pdf; name="WNDRR Creative Brief - Mail Test.pdf"/);
  assert.equal((sent.message.match(/Content-Disposition: attachment/g) || []).length, 1, 'one attachment');
  const rec = (await q('SELECT * FROM ugc_brief_emails WHERE id = $1', [ok.email.id]))[0];
  assert.equal(rec.pdf_sha256, prep2.attachment.sha256, 'the PDF that went is the one previewed');
  assert.equal(crypto.createHash('sha256').update(rec.pdf).digest('hex'), rec.pdf_sha256);
  assert.ok(sent.message.replace(/\r\n/g, '').includes(rec.pdf.toString('base64')), 'and it is the attachment');
  assert.deepEqual([rec.from_email, rec.to_email, rec.sent_by_user_id, rec.saved_to_sent], [admin.email, 'mail.test@example.com', admin.id, true]);
  assert.ok(rec.brief_snapshot.blocks.some((bl) => bl.key === 'hooks' && bl.items[0] === 'A better hook'), 'the saved brief it was made from');
  assert.equal(rec.brief_snapshot.doc.hooks[0], 'A better hook');
  assert.deepEqual([rec.guide_version, rec.pdf_pages], [1, 6], 'and which guide went with it');
  // What the PDF says: the brief, and nothing private.
  const words = (await readPdf(rec.pdf)).map((x) => x.text).join(' ');
  assert.ok(words.includes('A better hook') && words.includes('Point one'));
  assert.ok(!/250|\$|Hidden|Fitzroy|3065/.test(words), 'no fee or address');
  // The same press again: the same record, nothing sent twice.
  const again = await svc.send(pool, b.id, admin, body(prep2, { send_key: 'email-key-000000009' }));
  assert.equal(again.email.id, ok.email.id);
  assert.equal(sends.length, count + 1);
  // The brief's history: who, to whom and when, without the PDF itself; "accepted", never "delivered".
  const j = await store.getBrief(pool, b.id);
  assert.deepEqual(j.emails.map((e) => e.status), ['accepted', 'not_sent', 'failed']);
  assert.ok(j.emails.every((e) => e.pdf === undefined && e.pdf_sha256));
  assert.equal(j.creator_email, 'mail.test@example.com');
  const ev = j.events.find((e) => e.kind === 'brief_emailed');
  assert.match(ev.message, /^Brief emailed to mail\.test@example\.com from ugc-admin@test\.invalid, with the PDF \(Creator Guide version 1\)\. The mail server accepted it \(delivery isn't confirmed\)\.$/);
  assert.equal((await svc.sentPdf(pool, b.id, ok.email.id)).pdf.equals(rec.pdf), true);
  assert.equal(j.status, 'briefed', 'the tracker\'s Brief sent stage; nothing says the creator accepted');
  // The email as it went, from the brief and from the creator's history.
  const seen = await svc.sentEmail(pool, b.id, ok.email.id);
  assert.deepEqual([seen.to_email, seen.subject, seen.intro, seen.guide_version, seen.creator_name], ['mail.test@example.com', 'WNDRR | Your Creative Brief', prep2.intro, 1, 'Mail Test']);
  assert.equal(seen.pdf, undefined);
  await assert.rejects(() => svc.sentEmail(pool, b.id + 1000, ok.email.id), (e) => e.status === 404, 'only from its own brief');
  const history = await store.creatorEmails(pool, c.id);
  assert.deepEqual(history.map((e) => [e.id, e.brief_id, e.status]), [[ok.email.id, b.id, 'accepted']], 'what was sent, not the attempts that failed');

  // A new guide: a composer left open has to be checked again, and what was sent keeps the PDF and version it went with.
  const prep3 = await svc.prepare(pool, b.id, admin);
  await guides.add(pool, { pdf: await makeGuide({ pages: 6, words: 'New guide page' }), fileName: 'Guide 2.pdf', note: 'Six pages', userId: admin.id });
  const stale = await svc.send(pool, b.id, admin, body(prep3, { send_key: 'email-key-000000010' }));
  assert.equal(stale.changed, true);
  assert.deepEqual([stale.attachment.guide_version, stale.attachment.pages], [2, 8]);
  assert.equal(sends.length, count + 1, 'nothing went');
  assert.equal((await svc.sentPdf(pool, b.id, ok.email.id)).pdf.equals(rec.pdf), true);
  assert.equal((await svc.sentEmail(pool, b.id, ok.email.id)).guide_version, 1);
  // Disconnect removes the stored password.
  assert.equal((await svc.disconnect(pool, admin)).connected, false);
  assert.equal((await q('SELECT COUNT(*)::int AS n FROM ugc_mailboxes'))[0].n, 0);
  // A brief first sent before v3.3.1, emailed again: it goes in the new form, and from then on the page reads the same as the PDF it went with.
  next = 'accepted';
  await svc.connect(pool, admin, 'right-password');
  const old = await store.createBrief(pool, { creator_id: c.id, title: 'Sent the old way' }, fx.admin);
  await q("UPDATE ugc_briefs SET brief_format = NULL, brief_sent_at = now() - interval '9 days', brief = $2, brief_sections = '[\"hooks\",\"dos_donts\"]' WHERE id = $1", [old.id, JSON.stringify(normaliseBrief({ hooks: ['Old hook'], dos: ['Old do'] }))]);
  const oldPrep = await svc.prepare(pool, old.id, admin);
  const oldText = (await readPdf((await svc.previewPdf(pool, old.id)).pdf)).map((x) => x.text).join(' ');
  assert.ok(oldText.includes('Old hook') && !oldText.includes('Old do'), "the general do's and don'ts are the guide's now");
  assert.equal((await store.getBrief(pool, old.id)).brief_format, null, 'looking changes nothing');
  await svc.send(pool, old.id, admin, { to: oldPrep.to, subject: oldPrep.subject, intro: oldPrep.intro, fingerprint: oldPrep.attachment.fingerprint, pdf_sha256: oldPrep.attachment.sha256, send_key: 'email-key-000000099' });
  const resent = await store.getBrief(pool, old.id);
  assert.equal(resent.brief_format, 2);
  assert.doesNotMatch(require('../public/ugcBrief').toText(store.creatorBriefModel(resent)), /Old do/);
  await svc.disconnect(pool, admin);
  await q('DELETE FROM ugc_briefs WHERE id = $1', [old.id]);
});

test('Creator Guide: every version is kept, the newest is used, the same file twice and anything that isn\'t a guide are refused', { skip }, async () => {
  const guides = require('../src/lib/ugc/guide');
  const { makeGuide, readPdf } = require('./_ugcGuide');
  const start = await guides.versions(pool);
  const file = await makeGuide({ pages: 5, words: 'Version test' });
  const list = await guides.add(pool, { pdf: file, fileName: 'Autumn / Guide "v3"', note: '  New photos ', userId: fx.admin });
  assert.equal(list.length, start.length + 1);
  assert.deepEqual([list[0].version, list[0].file_name, list[0].pages, list[0].numbered_pages, list[0].note, list[0].uploaded_by_name], [(start[0] ? start[0].version : 0) + 1, 'Autumn Guide v3.pdf', 5, 5, 'New photos', 'UGC Test Admin']);
  assert.ok(list.every((g) => g.pdf === undefined), 'the list doesn\'t carry the files');
  assert.ok((await guides.current(pool)).pdf.equals(file), 'stored exactly as it was uploaded');
  await assert.rejects(() => guides.add(pool, { pdf: file, fileName: 'again.pdf', userId: fx.admin }), (e) => e.status === 409 && /same file as version/.test(e.message));
  await assert.rejects(() => guides.add(pool, { pdf: Buffer.from('x'.repeat(500)), fileName: 'x.pdf' }), (e) => e.status === 400 && e.field === 'file');
  await assert.rejects(() => guides.add(pool, { pdf: null }), (e) => e.status === 400);
  await assert.rejects(async () => guides.add(pool, { pdf: await makeGuide({ portrait: true }) }), (e) => /landscape/.test(e.message));
  assert.equal((await guides.versions(pool)).length, list.length, 'a refused file changes nothing');
  if (start.length) assert.equal((await guides.byVersion(pool, start[0].version)).sha256, start[0].sha256, 'the one before is still there');
  await assert.rejects(() => guides.byVersion(pool, 9999), (e) => e.status === 404);
  const sample = await guides.sample(pool);
  assert.match((await readPdf(sample.pdf))[0].text, /PREPARED FOR SAMPLE CREATOR/);
});

test('Creator Guide and sent briefs over the web: anyone with the module can read and download, only an admin can replace', { skip }, async () => {
  const express = require('express');
  const { makeGuide } = require('./_ugcGuide');
  const users = Object.fromEntries((await q("SELECT id, name, email, role FROM users WHERE email IN ('ugc-admin@test.invalid', 'ugc-member@test.invalid')")).map((u) => [u.role, u]));
  const app = express();
  app.use((req, res, next) => { req.user = users[req.get('x-test-user')]; next(); });
  app.use('/api/ugc/guide', express.raw({ type: 'application/pdf', limit: '20mb' }));
  app.use(express.json());
  app.use('/api/ugc', require('../src/routes/ugc'));
  const srv = await new Promise((r) => { const x = app.listen(0, '127.0.0.1', () => r(x)); });
  const call = (who, url, opts = {}) => fetch(`http://127.0.0.1:${srv.address().port}/api/ugc${url}`, { ...opts, headers: { 'x-test-user': who, ...(opts.headers || {}) } });
  try {
    const file = await makeGuide({ pages: 3, words: 'Web test' });
    const up = (who, body, type = 'application/pdf') => call(who, '/guide', { method: 'POST', body, headers: { 'Content-Type': type, 'X-File-Name': encodeURIComponent('Guide – web.pdf'), 'X-Guide-Note': encodeURIComponent('Café shoot') } });
    const before = (await (await call('member', '/guide')).json());
    assert.equal(before.can_replace, false);
    const no = await up('member', file);
    assert.equal(no.status, 403);
    assert.match((await no.json()).error, /Only an admin/);
    assert.equal((await (await call('member', '/guide')).json()).versions.length, before.versions.length);
    const bad = await up('admin', 'words', 'text/plain');
    assert.equal(bad.status, 400);
    const ok = await up('admin', file);
    assert.equal(ok.status, 201);
    const { versions, can_replace: can } = await ok.json();
    assert.deepEqual([can, versions[0].file_name, versions[0].note, versions[0].pages], [true, 'Guide web.pdf', 'Café shoot', 3]);
    const view = await call('member', '/guide/pdf');
    assert.deepEqual([view.status, view.headers.get('content-type'), view.headers.get('content-disposition')], [200, 'application/pdf', 'inline; filename="Guide web.pdf"']);
    assert.ok(Buffer.from(await view.arrayBuffer()).equals(file), 'the very file that was uploaded');
    assert.match((await call('member', `/guide/pdf?version=${versions[0].version}&download=1`)).headers.get('content-disposition'), /^attachment; /);
    assert.equal((await call('member', '/guide/pdf?version=9999')).status, 404);
    assert.equal((await call('member', '/guide/sample')).status, 200);
    // a sent email and its PDF, and the creator's history
    const e = (await q("SELECT e.id, e.brief_id, e.pdf_sha256, b.creator_id FROM ugc_brief_emails e JOIN ugc_briefs b ON b.id = e.brief_id WHERE e.status = 'accepted' LIMIT 1"))[0];
    assert.equal((await (await call('member', `/briefs/${e.brief_id}/emails/${e.id}`)).json()).email.status, 'accepted');
    const pdf = await call('member', `/briefs/${e.brief_id}/emails/${e.id}/pdf?download=1`);
    assert.equal(pdf.headers.get('content-disposition'), 'attachment; filename="WNDRR Creative Brief - Mail Test.pdf"');
    assert.equal(require('crypto').createHash('sha256').update(Buffer.from(await pdf.arrayBuffer())).digest('hex'), e.pdf_sha256);
    assert.deepEqual((await (await call('member', `/creators/${e.creator_id}`)).json()).emails.map((x) => x.id), [e.id]);
  } finally { await new Promise((r) => srv.close(r)); }
});

test('inspiration videos: an admin sets them, only for the guide in use; every PDF made from it carries them, and a newer guide keeps them for the same pictures', { skip }, async () => {
  const express = require('express');
  const guides = require('../src/lib/ugc/guide');
  const { guideWithStills, readPdf } = require('./_ugcGuide');
  const users = Object.fromEntries((await q("SELECT id, name, email, role FROM users WHERE email IN ('ugc-admin@test.invalid', 'ugc-member@test.invalid')")).map((u) => [u.role, u]));
  const app = express();
  app.use((req, res, next) => { req.user = users[req.get('x-test-user')]; next(); });
  app.use(express.json());
  app.use('/api/ugc', require('../src/routes/ugc'));
  const srv = await new Promise((r) => { const x = app.listen(0, '127.0.0.1', () => r(x)); });
  const call = (who, url, opts = {}) => fetch(`http://127.0.0.1:${srv.address().port}/api/ugc${url}`, { ...opts, headers: { 'x-test-user': who, 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  const put = (who, v, videos) => call(who, `/guide/${v}/videos`, { method: 'PUT', body: JSON.stringify({ videos }) });
  const linksIn = async (r) => (await readPdf(Buffer.from(await r.arrayBuffer()))).reduce((n, p) => n + p.links.length, 0);
  try {
    const file = await guideWithStills();
    const v = (await guides.add(pool, { pdf: file, fileName: 'Stills.pdf', userId: fx.admin }))[0].version;
    const { videos } = await (await call('member', `/guide/${v}/videos`)).json();
    assert.deepEqual(videos.map((x) => x.url), [null, null]);
    const pic = await call('member', `/guide/${v}/stills/${videos[0].image}`);
    assert.deepEqual([pic.status, pic.headers.get('content-type')], [200, 'image/jpeg']);
    assert.equal((await call('member', `/guide/${v}/stills/nope`)).status, 404);
    assert.ok(Buffer.from(await (await call('member', '/guide/pdf')).arrayBuffer()).equals(file), 'no links: the file as it was uploaded');

    const url = 'https://www.example.com/video/1';
    const want = [{ image: videos[0].image, url }, { image: videos[1].image, url: '' }];
    assert.equal((await put('member', v, want)).status, 403);
    const meta = await put('admin', v, [want[0], { image: videos[1].image, url: 'https://adsmanager.facebook.com/adsmanager/manage/ads?act=1' }]);
    assert.deepEqual([meta.status, (await meta.json()).field], [400, 'video_2']);
    assert.deepEqual((await guides.videos(pool, v)).map((x) => x.url), [null, null], 'nothing is saved when one link is refused');
    assert.equal((await put('admin', v, [{ image: 'f'.repeat(40), url }])).status, 409);
    const saved = await put('admin', v, want);
    assert.deepEqual((await saved.json()).videos.map((x) => x.url), [url, null]);
    assert.equal(await linksIn(await call('member', '/guide/pdf?download=1')), 2, 'the guide on its own');
    assert.equal(await linksIn(await call('member', '/guide/sample')), 2, 'a guide with a creator\'s pages in it');
    assert.ok((await guides.current(pool)).pdf.equals(file), 'the stored file never changes');

    // a newer guide with one of the two pictures: that one keeps its video
    const next = (await guides.add(pool, { pdf: await guideWithStills({ marks: ['one', 'new'], words: 'Newer page' }), fileName: 'Stills 2.pdf', userId: fx.admin }))[0].version;
    assert.deepEqual((await guides.videos(pool, next)).map((x) => x.url), [url, null]);
    assert.equal((await put('admin', v, want)).status, 409, 'an older version stays as it was sent');
  } finally { await new Promise((r) => srv.close(r)); }
});

test('awaiting stock: planned with none, checked again until it is in, said once, and never ordered', { skip }, async () => {
  const awaiting = require('../src/lib/ugc/awaiting');
  const stock = require('../src/lib/ugc/stock');
  await q('UPDATE ugc_brief_products SET stock_checked_at = now()'); // only this test's brief is looked at
  const c = await store.createCreator(pool, { name: 'Pat Planner', address_line1: '1 Test St', suburb: 'Testville', state: 'VIC', postcode: '3000', top_size: 'M' }, fx.admin);
  let b = await store.createBrief(pool, { creator_id: c.id, title: 'Upcoming', products: [{ style_code: 'W27TE900BLK', product_name: 'Sample Drop Tee', colour: 'Black', size: 'M', quantity: 2 }, { style_code: 'W27TE901WHT', product_name: 'Sample In Tee', size: 'M', quantity: 1 }] }, fx.admin);
  b = await store.saveBuilder(pool, b.id, { creative_direction: 'Show the fit.' }, fx.admin);
  const levels = { W27TE900BLKM: 0, W27TE901WHTM: 9 };
  const asked = [];
  const get = async (endpoint, params) => {
    asked.push(endpoint);
    if (endpoint === 'inventory') return { status: 200, data: { response: params.sku_alt in levels ? [{ sku_id: `id-${params.sku_alt}`, sku_alt: params.sku_alt, price: '50', weight: '0.3' }] : [] } };
    if (endpoint === 'sku_warehouse') { const n = String(levels[params.sku_id.slice(3)]); return { status: 200, data: { response: [{ sku_id: params.sku_id, warehouse_id: '1002', qty_avail_sell: n, qty_inventory: n, qty_open_sales: '0' }] } }; }
    throw new Error(`unexpected ${endpoint}`);
  };
  const marks = async () => (await store.getBrief(pool, b.id)).products.map((p) => [Boolean(p.awaiting_since), Boolean(p.stock_ready_at)]);
  const inList = async () => (await store.listJobs(pool)).find((j) => j.id === b.id).state;
  stock.clearCache();
  assert.deepEqual(await awaiting.recheck(pool, { get, canRead: true }), { briefs: 1, arrived: 0 });
  assert.deepEqual(await marks(), [[true, false], [false, false]]);
  const waiting = await store.getBrief(pool, b.id);
  assert.deepEqual([waiting.state.stock.state, waiting.state.next_action.key], ['awaiting', 'await_stock'], 'the brief says so, and doesn\'t offer the warehouse');
  assert.ok(waiting.state.flags.some((f) => f.label === 'Awaiting stock' && f.tone === 'amber'));
  assert.equal((await inList()).next_action.key, 'await_stock', 'the list agrees with the brief');
  assert.match(require('../public/ugcBrief').toText(store.creatorBriefModel(waiting)), /Sample Drop Tee/, 'the creator\'s brief has it');
  assert.doesNotMatch(require('../public/ugcBrief').toText(store.creatorBriefModel(waiting)), /awaiting|stock/i, 'and says nothing of stock');

  // the warehouse check still refuses it, even with ordering switched on: nothing is posted anywhere
  const live = { amSettings: am.settings(AM_LIVE, TEST_CUSTOMER), shippitSettings: shippit.settings(SH_LIVE), lookup, amGet: fakeAm({ stock: '0' }), today: TODAY };
  const p = await gifting.preview(pool, b.id, live);
  assert.ok(p.problems.some((x) => /Sample Drop Tee \(M\) is out of stock/.test(x)), p.problems.join(' | '));
  const posted = [];
  await assert.rejects(() => gifting.send(pool, b.id, { ...live, fingerprint: p.fingerprint, userId: fx.admin, pickPriority: 'no_rush', fetchImpl: async (url) => { posted.push(url); throw new Error('must not be called'); } }), (e) => /out of stock/.test(e.message));
  assert.deepEqual(posted, []);

  // one of the two wanted isn't enough; ApparelMagic being down changes nothing
  levels.W27TE900BLKM = 1;
  assert.equal((await awaiting.recheck(pool, { get, canRead: true })).arrived, 0);
  await awaiting.recheck(pool, { get: async () => { throw new Error('down'); }, canRead: true });
  assert.deepEqual(await marks(), [[true, false], [false, false]]);
  levels.W27TE900BLKM = 5;
  assert.equal((await awaiting.recheck(pool, { get, canRead: true })).arrived, 1);
  assert.equal((await awaiting.recheck(pool, { get, canRead: true })).arrived, 0, 'said once');
  const ready = await store.getBrief(pool, b.id);
  assert.deepEqual([ready.state.stock.state, ready.state.next_action.key], ['ready', 'send_gift']);
  assert.ok(ready.state.flags.some((f) => f.label === 'Stock ready to order'));
  assert.deepEqual(ready.events.filter((e) => e.kind === 'stock_ready').map((e) => e.message), ['Stock is in for Sample Drop Tee, Black, size M. It is ready to order.']);
  assert.equal(ready.shipments.length, 0, 'nothing was ordered');
  assert.ok(asked.every((e) => ['inventory', 'sku_warehouse'].includes(e)));

  // another size starts again, and the same size twice becomes one line
  const [tee, other] = ready.products;
  await store.updateProduct(pool, b.id, tee.id, { size: 'L' });
  assert.deepEqual((await marks())[0], [false, false]);
  await store.addProduct(pool, b.id, { style_code: 'W27TE900BLK', product_name: 'Sample Drop Tee', size: 'S', quantity: 1 }, fx.admin);
  const extra = (await store.getBrief(pool, b.id)).products.find((p) => p.size === 'S');
  const merged = await store.updateProduct(pool, b.id, extra.id, { size: 'L' });
  assert.deepEqual(merged.products.map((p) => [p.style_code, p.size, p.quantity]), [['W27TE900BLK', 'L', 3], [other.style_code, 'M', 1]]);
  // the size changed while ApparelMagic was being asked: the old size's answer marks nothing
  const line = merged.products[0];
  levels.W27TE900BLKL = 0;
  levels.W27TE900BLKM = 0;
  stock.clearCache();
  await awaiting.check(pool, b.id, { canRead: true, get: async (...a) => { await store.updateProduct(pool, b.id, line.id, { size: 'M' }); return get(...a); } });
  assert.deepEqual((await marks())[0], [false, false]);
  // fewer pieces than before is not stock arriving
  levels.W27TE900BLKM = 2;
  stock.clearCache();
  await awaiting.check(pool, b.id, { get, canRead: true });
  assert.deepEqual((await marks())[0], [true, false], 'three wanted, two there');
  await store.updateProduct(pool, b.id, line.id, { quantity: 2 });
  assert.deepEqual([(await awaiting.recheck(pool, { get, canRead: true })).arrived, (await marks())[0]], [0, [false, false]]);
  assert.equal((await store.getBrief(pool, b.id)).events.filter((e) => e.kind === 'stock_ready').length, 1);
  // no ApparelMagic here: nothing is asked and nothing is claimed
  assert.deepEqual(await awaiting.recheck(pool, { get, canRead: false }), { briefs: 0, arrived: 0 });
});

test('who we are targeting: Concept Dev\'s own audiences; a brief keeps its words when one is renamed, switched off or deleted', { skip }, async () => {
  const audiences = require('../src/lib/ugc/audiences');
  const name = 'Zed — Test Weekend Buyer';
  await q("DELETE FROM customer_avatars WHERE name IN ($1, 'parents shopping for their son')", [name]);
  const before = (await q('SELECT count(*)::int AS n FROM customer_avatars'))[0].n;
  const first = await audiences.list(pool);
  assert.equal(first.suggestions.length, 6);
  assert.equal((await q('SELECT count(*)::int AS n FROM customer_avatars'))[0].n, before, 'suggestions are never written to the library by looking');
  const a = (await q('INSERT INTO customer_avatars (name, who_they_are, what_resonates, sort_order, enabled) VALUES ($1, $2, $3, 99, true) RETURNING id', [name, 'Made-up people.', 'Made-up things.']))[0].id;
  try {
    const mine = (await audiences.list(pool)).saved.find((x) => x.id === a);
    assert.equal(mine.words, 'Test Weekend Buyer');
    const b = await store.createBrief(pool, { creator_id: fx.creator.id, audience: mine.words, avatar_id: a }, fx.admin);
    assert.deepEqual([b.audience, b.avatar_id], ['Test Weekend Buyer', a]);
    assert.equal((await audiences.resolve(pool, { avatarId: a, audience: 'anything' })).who_they_are, 'Made-up people.');
    assert.equal((await audiences.resolve(pool, { audience: 'test weekend buyer' })).id, a, 'the same words find the saved one');
    assert.equal(await audiences.resolve(pool, { audience: 'Skaters over forty' }), null);
    assert.ok((await audiences.resolve(pool, { audience: 'Parents shopping for their son' })).what_resonates, 'a suggestion brings its profile before it is saved');
    await q('UPDATE customer_avatars SET enabled = false WHERE id = $1', [a]);
    assert.ok(!(await audiences.list(pool)).saved.some((x) => x.id === a));
    assert.ok((await audiences.list(pool, { keep: a })).saved.some((x) => x.id === a), 'the brief using it still shows it');
    await q("INSERT INTO customer_avatars (name, enabled) VALUES ('parents shopping for their son', false)");
    assert.equal((await audiences.list(pool)).suggestions.length, 5, 'one saved under the same name isn\'t suggested again');
    await q('DELETE FROM customer_avatars WHERE id = $1', [a]);
    const kept = await store.getBrief(pool, b.id);
    assert.deepEqual([kept.audience, kept.avatar_id], ['Test Weekend Buyer', null]);
    const again = await store.saveBuilder(pool, b.id, { audience: 'Test Weekend Buyer', avatar_id: a }, fx.admin);
    assert.equal(again.avatar_id, null, 'saving from a page opened before still works');
  } finally { await q("DELETE FROM customer_avatars WHERE name IN ($1, 'parents shopping for their son')", [name]); }
});

test('v3.3.1 brief fields: saved, shown to the creator, kept within limits; a brief sent before keeps its old reading until it goes in the new form', { skip }, async () => {
  const B = require('../public/ugcBrief');
  const b = await store.createBrief(pool, { creator_id: fx.creator.id, videos_requested: 2, hook_variations: 3, clean_edit: true, audience: ' Everyday  shopper ', creative_direction: 'Show the fit.\n\nKeep it loose.', extra_deliverables: 'Three stills', brief_format: 2, fee: '450', brief: { hooks: [], scripts: [{ title: 'Main', text: 'Say hi.' }, { title: '', text: ' ' }] }, brief_sections: ['hooks'] }, fx.admin);
  assert.deepEqual([b.hook_variations, b.clean_edit, b.creative_direction, b.extra_deliverables, b.brief_format], [3, true, 'Show the fit.\n\nKeep it loose.', 'Three stills', 2]);
  assert.equal(b.brief.scripts.length, 1, 'an empty script isn\'t kept');
  const text = B.toText(store.creatorBriefModel(b));
  for (const want of ['Show the fit.', 'Keep it loose.', '3 additional hook variations', 'Clean edits without captions', 'Three stills', 'Say hi.']) assert.ok(text.includes(want), want);
  assert.doesNotMatch(text, /450|\$/);
  const s = await store.saveBuilder(pool, b.id, { creative_direction: 'New words', hook_variations: 0, clean_edit: false, extra_deliverables: '', brief_format: 2 }, fx.admin);
  assert.deepEqual([s.creative_direction, s.hook_variations, s.clean_edit, s.extra_deliverables || null], ['New words', 0, false, null]);
  await assert.rejects(() => store.saveBuilder(pool, b.id, { hook_variations: 99 }, fx.admin), (e) => e.status === 400 && e.field === 'hook_variations');
  await assert.rejects(() => store.saveBuilder(pool, b.id, { creative_direction: 'x'.repeat(8001) }, fx.admin), (e) => e.status === 400 && e.field === 'creative_direction');
  assert.ok((await store.listJobs(pool, { creatorId: fx.creator.id })).every((j) => j.creative_direction === undefined), 'the list stays light');

  // Sent before v3.3.1: read as it was sent.
  await q("UPDATE ugc_briefs SET brief_format = NULL, brief_sent_at = now(), brief = $2, brief_sections = '[\"hooks\",\"dos_donts\"]' WHERE id = $1", [b.id, JSON.stringify({ hooks: ['Old hook'], dos: ['Old do'], donts: [] })]);
  assert.match(B.toText(store.creatorBriefModel(await store.getBrief(pool, b.id))), /Do's & don'ts[\s\S]*Old do/);
  await store.saveBuilder(pool, b.id, { creative_direction: 'Newer words', brief_format: 2 }, fx.admin);
  const now = await store.getBrief(pool, b.id);
  assert.doesNotMatch(B.toText(store.creatorBriefModel(now)), /Old do/);
  assert.deepEqual(now.brief.dos, ['Old do'], 'the old wording is still stored');
});

test('v3.0.7 country: a New Zealand creator saves without a state and their address counts; gifts outside Australia stay by hand', { skip }, async () => {
  const nz = await store.createCreator(pool, { name: 'Kiri Test', email: 'kiri@example.com', address_line1: '4 Example Rise', suburb: 'Queenstown', postcode: '9300', country: 'NZ' }, fx.admin);
  assert.equal(nz.country, 'New Zealand', '"NZ" is saved as New Zealand');
  assert.equal(nz.state, null, 'no state needed in New Zealand');
  const au = await store.createCreator(pool, { name: 'Sam Test', email: 'sam-country@example.com', address_line1: '1 Test St', suburb: 'Fitzroy', postcode: '3065' }, fx.admin);
  assert.equal(au.country, 'Australia', 'blank is Australia');
  const nzBrief = await store.createBrief(pool, { creator_id: nz.id, videos_requested: 1, products: [{ style_code: 'AB1234567CD', product_name: 'Boxy Tee', size: 'M', quantity: 1 }] }, fx.admin);
  const auBrief = await store.createBrief(pool, { creator_id: au.id, videos_requested: 1 }, fx.admin);
  assert.equal((await store.getBrief(pool, nzBrief.id)).address_ok, true, 'street, town and postcode are enough outside Australia');
  assert.equal((await store.getBrief(pool, auBrief.id)).address_ok, false, 'in Australia the state is still needed');
  const listed = await store.listJobs(pool, { creatorId: nz.id });
  assert.equal(listed[0].address_ok, true);
  await store.updateCreator(pool, au.id, { state: 'VIC' }, fx.admin);
  assert.equal((await store.getBrief(pool, auBrief.id)).address_ok, true);
  // Back to Australia with no state: missing again. A region typed for New Zealand is kept as written.
  const back = await store.updateCreator(pool, nz.id, { country: 'Australia', state: '' }, fx.admin);
  assert.equal(back.country, 'Australia');
  assert.equal((await store.getBrief(pool, nzBrief.id)).address_ok, false);
  const otago = await store.updateCreator(pool, nz.id, { country: 'New Zealand', state: 'Otago' }, fx.admin);
  assert.deepEqual([otago.country, otago.state], ['New Zealand', 'Otago']);
  // The gift rule is unchanged: the preview reads only, and says a parcel outside Australia is sent by hand.
  const before = (await q('SELECT COUNT(*)::int AS n FROM ugc_shipments'))[0].n;
  const off = { amSettings: am.settings({ AM_SUBDOMAIN: 'wndrr', AM_TOKEN: 't' }, TEST_CUSTOMER), shippitSettings: shippit.settings({}), lookup, amGet: fakeAm(), today: TODAY };
  const p = await gifting.preview(pool, nzBrief.id, off);
  assert.equal(p.can_send, false);
  assert.ok(p.problems.some((x) => /New Zealand\. Only Australian addresses are sent automatically/.test(x)), p.problems.join(' | '));
  assert.equal(p.ship_to.country, 'New Zealand');
  assert.equal((await q('SELECT COUNT(*)::int AS n FROM ugc_shipments'))[0].n, before, 'nothing recorded');
  await assert.rejects(() => store.updateCreator(pool, nz.id, { country: 'x'.repeat(61) }, fx.admin), (e) => e.status === 400);
});

test('v3.0.7 genre and avatar: tags save and clear, suggestions list the most used first, and Notes lines move once', { skip }, async () => {
  const a = await store.createCreator(pool, { name: 'Tag Test One', email: 'tag1@example.com', genres: 'UGC\nLifestyle', avatars: 'DJ' }, fx.admin);
  assert.deepEqual([a.genres, a.avatars], [['UGC', 'Lifestyle'], ['DJ']]);
  const b = await store.createCreator(pool, { name: 'Tag Test Two', email: 'tag2@example.com', genres: ['ugc'] }, fx.admin);
  assert.deepEqual(b.genres, ['ugc']);
  const opts = await store.creatorTagOptions(pool);
  const uses = Object.fromEntries((await q('SELECT lower(t) AS k, COUNT(*)::int AS n FROM ugc_creators, unnest(genres) AS t GROUP BY 1')).map((r) => [r.k, r.n]));
  const counts = opts.genres.map((g) => uses[g.toLowerCase()]);
  assert.deepEqual(counts, [...counts].sort((x, y) => y - x), 'most used first');
  assert.equal(opts.genres.filter((g) => g.toLowerCase() === 'ugc').length, 1, '"UGC" and "ugc" are one suggestion');
  assert.ok(opts.genres.includes('Lifestyle'));
  assert.ok(opts.avatars.includes('DJ'));
  const cleared = await store.updateCreator(pool, a.id, { genres: '' }, fx.admin);
  assert.deepEqual([cleared.genres, cleared.avatars], [[], ['DJ']], 'clearing Genre leaves Avatar');
  const untouched = await store.updateCreator(pool, a.id, { phone: '0400 000 001' }, fx.admin);
  assert.deepEqual(untouched.avatars, ['DJ'], 'a save without the field leaves it alone');

  // Creators as the import left them before v3.0.7, with their Genre and Avatar in Notes.
  const [old1] = await q("INSERT INTO ugc_creators (name, email, notes) VALUES ('Notes Test One', 'notes1@example.com', E'GENRE: influencer/content\\nAVATAR: DJ\\nCOMMENTS: $550/Reel') RETURNING id");
  const [old2] = await q("INSERT INTO ugc_creators (name, email, notes, genres) VALUES ('Notes Test Two', 'notes2@example.com', E'GENRE: UGC\\nAVATAR: Runner', '{Fitness}') RETURNING id");
  const [old3] = await q("INSERT INTO ugc_creators (name, email, notes) VALUES ('Notes Test Three', 'notes3@example.com', 'Lovely to work with') RETURNING id");
  await q("DELETE FROM app_one_time_changes WHERE change_key = 'ugc-genre-avatar-from-notes-v1'");
  const creatorTags = require('../src/lib/ugc/creatorTags');
  const run = await creatorTags.moveFromNotesOnce(pool);
  assert.deepEqual(run, { ran: true, moved: 2 });
  const one = await store.getCreator(pool, old1.id);
  assert.deepEqual([one.genres, one.avatars, one.notes], [['influencer', 'content'], ['DJ'], 'COMMENTS: $550/Reel']);
  const two = await store.getCreator(pool, old2.id);
  assert.deepEqual([two.genres, two.avatars, two.notes], [['Fitness'], ['Runner'], 'GENRE: UGC'], 'a Genre already there is never replaced');
  assert.equal((await store.getCreator(pool, old3.id)).notes, 'Lovely to work with');
  const ev = await q('SELECT creator_id, kind, message FROM ugc_events WHERE kind = $1 ORDER BY creator_id', ['notes_moved']);
  assert.deepEqual(ev.map((e) => [e.creator_id, e.message]), [
    [old1.id, 'Genre and Avatar moved out of Notes into their own fields.'],
    [old2.id, 'Avatar moved out of Notes into its own field.'],
  ]);
  // Once only: a later boot finds the marker and changes nothing, even if Notes get such a line again.
  await q("UPDATE ugc_creators SET notes = 'GENRE: Comedy' WHERE id = $1", [old3.id]);
  assert.deepEqual(await creatorTags.moveFromNotesOnce(pool), { ran: false, moved: 0 });
  assert.equal((await store.getCreator(pool, old3.id)).notes, 'GENRE: Comedy');
  await require('../src/db').runMigrations();
  assert.equal((await store.getCreator(pool, old3.id)).notes, 'GENRE: Comedy', 'migrations rerun: still once');
});
