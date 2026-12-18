'use strict';
// UGC gift orders in ApparelMagic (docs/ugc-module.md), made exactly the way Tuesday's Ambassador Portal makes an ambassador gift
// (wndrrtuesday src/lib/ambassadors/warehouse/: order-profiles.ts, apparel-magic-order-mapper.ts, am-order-core.ts, apparel-magic-orders.ts).
//
// This file holds the ONE ApparelMagic write the UGC module can make: createOrder, a POST to the sales-order endpoint in Tuesday's shape
// ({ header, items }, every value a string). Everything else here only reads, through lib/apparelmagic.js, which stays GET-only
// (test/noWritesGuard.test.js): the SKU lookup, the one-warehouse stock check, the look for an order that already has this Customer PO,
// and the read-back of a new order.
//
// Who an order is raised against is fixed in code, as Tuesday fixes WNDRR AMBASSADORS (2417): no server setting can change it.
// Nothing is written unless UGC_AM_ORDERS_MODE=live, ApparelMagic is connected AND ORDER_CUSTOMER has its customer id (settings().mode).
// Otherwise the module is in 'preview': the page shows exactly what would be sent, and the order is raised by hand.
// The token goes into the request and nowhere else: never into a message, a log line, the database or an answer to the browser.

const apparelmagic = require('../apparelmagic');
const { gramsFromAmWeight } = require('./address');

// The ApparelMagic customer UGC gifts are raised under, as Tuesday's ambassador gifts are raised under WNDRR AMBASSADORS (2417) and shoot
// clothing under WNDRR SHOOT STOCK (2418). WNDRR UGC was created on 15 Dec 2026 with 2417's settings, read back from ApparelMagic's customer
// screen: AUD (1001), division 1001, 100% discount, credit status Approved, active, AR 1100 and credits 2200 (House), no default warehouse,
// terms or price group. 2421 is both its customer_id and its account number. checkOrderCustomer reads the record again before every order.
const ORDER_CUSTOMER = Object.freeze({ name: 'WNDRR UGC', customerId: '2421' });
// Tuesday's constants for gifts (AM_AMBASSADOR_ORDER_CONFIG): warehouse 1002 ("Shopify Online Store"), the one gifts are picked from, every
// WNDRR PROMO order is raised against and stock is checked in; currency 1001 (AUD); due the day it is ordered.
const WAREHOUSE_ID = '1002';
const CURRENCY_ID = '1001';
const DUE_IN_DAYS = 0;
// What a gift order must read back as (Tuesday's readBackExpectations): ApparelMagic's credit status, and a $0 total.
const REQUIRED_CREDIT_STATUS = 'Approved';

const SUBDOMAIN_RE = /^[a-z0-9][a-z0-9-]*$/i;
const CREATE_ORDER_PATH = 'api/orders/'; // the trailing slash matters: without it ApparelMagic answers 301 (Demand Planning v2.2.63)
const TIMEOUT_MS = 30000;
const trim = (v) => (v == null ? '' : String(v).trim());

function settings(env = process.env, customer = ORDER_CUSTOMER) {
  const subdomain = trim(env.AM_SUBDOMAIN).replace(/\.app\.apparelmagic\.com\/?$/, '');
  const token = trim(env.AM_TOKEN);
  const customerId = trim(customer && customer.customerId);
  const canRead = Boolean(subdomain && token && SUBDOMAIN_RE.test(subdomain));
  const blockers = [];
  if (!canRead) blockers.push('ApparelMagic is not connected (AM_SUBDOMAIN / AM_TOKEN).');
  if (!/^\d+$/.test(customerId)) blockers.push(`The ApparelMagic customer number for ${customer.name} hasn't been put in yet, so orders can't be raised against it.`);
  const requestedLive = env.UGC_AM_ORDERS_MODE === 'live';
  return {
    mode: requestedLive && blockers.length === 0 ? 'live' : 'preview',
    requestedLive, canRead, blockers, subdomain, token,
    customerName: customer.name, customerId, warehouseId: WAREHOUSE_ID, currencyId: CURRENCY_ID, dueInDays: DUE_IN_DAYS,
  };
}

// What the browser may see about the settings: never the token or the subdomain.
function publicStatus(s) {
  return { mode: s.mode, requested_live: s.requestedLive, can_read: s.canRead, customer: s.customerName, blockers: s.requestedLive ? s.blockers : [] };
}

// ---------- Customer PO, pick priority and card message: Tuesday's rules ----------

// Tuesday's Customer PO (v6.1.9, "the customer PO should be the ambassador's name"): the name in capitals and the date, "JESS LEE 15/12/26",
// with " #2" and up for a second order for the same person that day. ugc_shipments.customer_po holds 40 characters, so a long name is cut short.
const PO_MAX = 40;
function poDate(isoDay) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trim(isoDay));
  return m ? `${m[3]}/${m[2]}/${m[1].slice(2)}` : trim(isoDay);
}
function customerPoFor(name, isoDay, sequence = 1) {
  const tail = ` ${poDate(isoDay)}${sequence > 1 ? ` #${sequence}` : ''}`;
  let who = trim(name).replace(/\s+/g, ' ').toUpperCase() || 'UGC';
  const room = PO_MAX - tail.length;
  if (who.length > room) who = `${who.slice(0, Math.max(1, room - 1)).trimEnd()}…`;
  return `${who}${tail}`;
}

// How soon the warehouse picks it (Tuesday v6.7.2): the first line of the order's Notes. Chosen with the send button, and required for a live order.
const PICK_PRIORITIES = ['urgent', 'no_rush'];
const PICK_PRIORITY_LABELS = { urgent: 'Urgent: pick today', no_rush: 'No rush' };
const PICK_PRIORITY_NOTE_LINE = { urgent: 'URGENT: PICK TODAY', no_rush: 'No rush' };
const PICK_PRIORITY_REQUIRED = 'Choose whether the warehouse should pick it today (Urgent) or whenever they can (No rush).';
const readPickPriority = (v) => (PICK_PRIORITIES.includes(v) ? v : null);

// The handwritten card (Tuesday v6.2.0/v6.2.1): only the text as typed, under "Card message:" in the Notes. null = no card.
const MAX_CARD_NOTE_LENGTH = 1000;
function normaliseCardMessage(v) {
  if (v == null) return null;
  const message = String(v).replace(/\r\n|[\r\v\f\u0085\u2028\u2029]/g, '\n').replace(/[\u0000-\u0008\u000e-\u001f\u007f]/g, '');
  return message.trim() === '' ? null : message;
}
// Tuesday's warehouseNotesText: the priority line, then the card message under its heading.
function warehouseNotes(priority, cardMessage) {
  const card = normaliseCardMessage(cardMessage);
  const p = readPickPriority(priority);
  if (!p) return card;
  const line = PICK_PRIORITY_NOTE_LINE[p];
  return card ? `${line}\n\nCard message:\n${card}` : line;
}

// ---------- reads (GET only, through lib/apparelmagic.js) ----------

// WNDRR SKUs are the 11-character style code followed by the size, held in ApparelMagic as the inventory row's sku_alt.
const skuAlt = (styleCode, size) => `${trim(styleCode).toUpperCase()}${trim(size).toUpperCase()}`.replace(/\s+/g, '');

// One read-only GET (inventory?sku_alt=...), the filter the WMS and Tuesday rely on. ApparelMagic can silently ignore a filter, so a row only
// counts if its OWN sku_alt is the one asked for, and exactly one distinct sku_id must match.
async function lookupSku(alt, { get = apparelmagic.rawRequest } = {}) {
  let res;
  try {
    res = await get('inventory', { sku_alt: alt, 'pagination[page_size]': 10 });
  } catch (e) {
    return { ok: false, problem: `ApparelMagic couldn't be asked about ${alt} just now.` };
  }
  const rows = res && res.status === 200 && res.data && Array.isArray(res.data.response) ? res.data.response : null;
  if (!rows) return { ok: false, problem: `ApparelMagic couldn't be asked about ${alt} just now.` };
  const mine = rows.filter((r) => r && trim(r.sku_alt).toUpperCase() === alt);
  const ids = [...new Set(mine.map((r) => trim(r.sku_id)).filter(Boolean))];
  if (ids.length === 0) return { ok: false, problem: `${alt} isn't in ApparelMagic. Check the style code and size.` };
  if (ids.length > 1) return { ok: false, problem: `${alt} matches more than one ApparelMagic SKU, so it can't be ordered automatically.` };
  const row = mine.find((r) => trim(r.sku_id) === ids[0]);
  const price = trim(row.price);
  return { ok: true, sku_id: ids[0], price: /^\d+(\.\d+)?$/.test(price) && Number(price) > 0 ? price : null, grams: gramsFromAmWeight(row.weight) };
}

const num = (v) => (trim(v) !== '' && Number.isFinite(Number(trim(v))) ? Number(trim(v)) : null);

// Tuesday's stock figure for one SKU in warehouse 1002 (apparel-magic-adapter.ts): the LOWER of qty_avail_sell and qty_inventory - qty_open_sales,
// never above what is on the shelf and never below 0. Pure. null = unknown, which never counts as stock.
function availableFrom(rows, skuId) {
  const mine = (rows || []).filter((r) => r && trim(r.warehouse_id) === WAREHOUSE_ID && trim(r.sku_id) === trim(skuId));
  if (!mine.length) return null;
  let avail = 0; let onHand = 0; let open = 0;
  for (const r of mine) {
    const a = num(r.qty_avail_sell); const h = num(r.qty_inventory); const o = num(r.qty_open_sales);
    if (a === null || h === null || o === null) return null;
    avail += a; onHand += h; open += o;
  }
  return Math.max(0, Math.floor(Math.min(avail, onHand - open, onHand)));
}

// A FRESH look at stock for every line (never a cached copy), in the warehouse it is picked from, as Tuesday does just before an order is
// created: sku_warehouse?sku_id=&warehouse_id=1002. Lines for the same SKU count together. Unknown stock stops the order, like none.
// lines: [{ sku_id, sku_alt, product_name, quantity }]. Returns { ok, problems, available: { sku_id: n|null } }.
// One SKU's stock in warehouse 1002, read fresh: { ok: true, available: n | null } (null = ApparelMagic has no figure for it there, which never
// counts as stock), or { ok: false } when ApparelMagic couldn't be asked. Read-only.
async function readAvailable(skuId, { get = apparelmagic.rawRequest } = {}) {
  let res;
  try {
    res = await get('sku_warehouse', { sku_id: trim(skuId), warehouse_id: WAREHOUSE_ID, 'pagination[page_size]': 10 });
  } catch (_) {
    return { ok: false };
  }
  const rows = res && res.status === 200 && res.data && Array.isArray(res.data.response) ? res.data.response : null;
  if (!rows) return { ok: false };
  return { ok: true, available: availableFrom(rows, skuId) };
}

async function checkStock(lines, { get = apparelmagic.rawRequest } = {}) {
  const want = new Map();
  for (const l of lines) {
    const id = trim(l.sku_id);
    if (!id) return { ok: false, problems: [`${l.product_name || l.sku_alt} has no ApparelMagic SKU, so its stock can't be checked.`], available: {} };
    const w = want.get(id) || { qty: 0, label: `${l.product_name || l.sku_alt}${l.size ? ` (${l.size})` : ''}` };
    w.qty += Number(l.quantity) || 0;
    want.set(id, w);
  }
  const problems = [];
  const available = {};
  for (const [id, w] of want) {
    const read = await readAvailable(id, { get });
    if (!read.ok) return { ok: false, unreachable: true, problems: ["ApparelMagic couldn't be asked for stock just now. Nothing was ordered: try again in a minute."], available };
    const n = read.available;
    available[id] = n;
    if (n === null) problems.push(`${w.label}: ApparelMagic has no stock figure for it in warehouse ${WAREHOUSE_ID}, so it can't be ordered.`);
    else if (n === 0) problems.push(`${w.label} is out of stock.`);
    else if (n < w.qty) problems.push(`${w.label}: only ${n} in stock, and the gift needs ${w.qty}.`);
  }
  return { ok: problems.length === 0, problems, available };
}

// Every order of the UGC customer whose Customer PO is this one (Tuesday's findOrdersByPo). Asked BEFORE an order is created, so a gift that
// already has one (whoever raised it) is never ordered twice, and again after an unclear answer, so a person is told the order number if it
// did arrive. The customer's orders are read page by page and matched here, because ApparelMagic can silently ignore a filter.
const PO_PAGE_SIZE = 500;
const PO_MAX_PAGES = 40;
async function findOrdersByPo(customerId, customerPo, { get = apparelmagic.rawRequest } = {}) {
  const want = trim(customerPo).toUpperCase();
  const found = [];
  let lastId = null;
  for (let page = 0; page < PO_MAX_PAGES; page++) {
    const params = { 'pagination[page_size]': PO_PAGE_SIZE };
    if (lastId) params['pagination[last_id]'] = lastId;
    let res;
    try {
      res = await get(`customers/${encodeURIComponent(customerId)}/orders`, params);
    } catch (_) {
      return { ok: false, why: "ApparelMagic couldn't be reached to look for an existing order." };
    }
    const body = res && res.data && typeof res.data === 'object' ? res.data : null;
    if (!res || res.status !== 200 || !body || !Array.isArray(body.response)) return { ok: false, why: `ApparelMagic answered ${res ? res.status : 'nothing'} when asked for existing orders.` };
    for (const r of body.response) {
      if (!r || typeof r !== 'object') continue;
      // Only this customer's own orders count, even if the endpoint ever returned someone else's.
      if (trim(r.customer_id) && trim(r.customer_id) !== trim(customerId)) continue;
      if (trim(r.customer_po).toUpperCase() === want && trim(r.order_id)) found.push({ order_id: trim(r.order_id), customer_po: trim(r.customer_po), date: trim(r.date) || null });
    }
    const meta = body.meta && body.meta.pagination ? body.meta.pagination : null;
    const nextId = meta && trim(meta.last_id) ? trim(meta.last_id) : null;
    if (body.response.length < PO_PAGE_SIZE || !nextId || nextId === lastId) return { ok: true, orders: found };
    lastId = nextId;
  }
  return { ok: false, why: "ApparelMagic's order list for the UGC customer couldn't be read to the end, so it isn't certain an order doesn't already exist." };
}

// Before every order, ApparelMagic's own record for ORDER_CUSTOMER's number: it must be WNDRR UGC, not marked inactive, and credit status
// Approved (an order under a customer with no status comes out Pending: Tuesday's #185664). So a wrong number can never put a gift on someone
// else's account. Read-only. A field ApparelMagic doesn't send is not held against it, except the name, which must be there and match.
const isOff = (v) => v === false || /^(0|false|no|n|inactive)$/i.test(trim(v));
async function checkOrderCustomer(s, { get = apparelmagic.rawRequest } = {}) {
  const id = trim(s && s.customerId);
  const want = trim(s && s.customerName);
  if (!/^\d+$/.test(id)) return { ok: false, why: `The ApparelMagic customer number for ${want} hasn't been put in yet.` };
  let res;
  try {
    res = await get(`customers/${id}`, {});
  } catch (_) {
    return { ok: false, why: `ApparelMagic couldn't be reached to check customer ${id}.` };
  }
  const body = res && res.data && typeof res.data === 'object' ? res.data : null;
  const rows = body && Array.isArray(body.response) ? body.response.filter((r) => r && typeof r === 'object') : [];
  const c = rows.find((r) => trim(r.customer_id) === id);
  if (!res || res.status !== 200 || !c) return { ok: false, why: `ApparelMagic didn't return customer ${id} (${res ? res.status : 'no answer'}).` };
  const name = trim(c.customer_name || c.company_name);
  if (name.toUpperCase() !== want.toUpperCase()) return { ok: false, why: `ApparelMagic customer ${id} is "${name || 'unnamed'}", not ${want}.` };
  if ('is_active' in c && isOff(c.is_active)) return { ok: false, why: `${want} (${id}) is marked inactive in ApparelMagic.` };
  if ('status' in c && trim(c.status) !== REQUIRED_CREDIT_STATUS) {
    return { ok: false, why: `${want} (${id}) has credit status "${trim(c.status) || 'none'}" in ApparelMagic, so its orders would come out Pending. Set it to ${REQUIRED_CREDIT_STATUS}.` };
  }
  return { ok: true };
}

// The order as ApparelMagic holds it, right after it said it created it. 'not_found' (a clean answer with no such order) and 'unreachable'
// are never confused: only the first says anything about whether an order exists.
async function readBackOrder(orderId, { get = apparelmagic.rawRequest } = {}) {
  if (!/^\d+$/.test(trim(orderId))) return { ok: false, kind: 'not_found', why: `ApparelMagic's order number "${orderId}" isn't a number.` };
  let res;
  try {
    res = await get(`orders/${trim(orderId)}`, {});
  } catch (_) {
    return { ok: false, kind: 'unreachable', why: `ApparelMagic couldn't be reached to read order ${orderId} back.` };
  }
  const body = res && res.data && typeof res.data === 'object' ? res.data : null;
  const rows = body && Array.isArray(body.response) ? body.response.filter((r) => r && typeof r === 'object') : [];
  const order = rows.find((r) => trim(r.order_id) === trim(orderId));
  if (res && res.status === 200 && order) return { ok: true, order };
  const cleanNo = (res && res.status === 200 && body && Array.isArray(body.response)) || (res && res.status === 404);
  return { ok: false, kind: cleanNo ? 'not_found' : 'unreachable', why: `ApparelMagic didn't return order ${orderId} when it was read back (${res ? res.status : 'no answer'}).` };
}

const sameNumber = (a, b) => (num(a) !== null && num(b) !== null ? num(a) === num(b) : trim(a) === trim(b));
const sameText = (a, b) => trim(a).replace(/\r\n?/g, '\n').split('\n').map((l) => l.trimEnd()).join('\n') === trim(b).replace(/\r\n?/g, '\n').split('\n').map((l) => l.trimEnd()).join('\n');

// Tuesday's compareCreatedOrder with its readBackExpectations: every header field that was sent, every line's SKU and quantity (as a set),
// price and tax setting, the lines' warehouse, a $0 total and the Approved status. A field ApparelMagic doesn't echo counts as a difference.
// Pure. Returns { ok, problems }.
function compareCreatedOrder(payload, order) {
  const problems = [];
  for (const [field, sent] of Object.entries(payload.header)) {
    if (!(field in order)) problems.push(`ApparelMagic's copy of the order has no ${field} field.`);
    else if (field === 'date_due') {
      const [y, m, d] = sent.split('-');
      if (trim(order.date_due) !== `${m}/${d}/${y}` && trim(order.date_due) !== sent) problems.push(`The due date came back as ${trim(order.date_due) || 'empty'}, not ${sent}.`);
    } else if (/discount/i.test(field)) {
      if (!sameNumber(order[field], sent)) problems.push(`The discount came back as ${trim(order[field]) || 'empty'}, not ${sent}.`);
    } else if (!sameText(order[field], sent)) {
      problems.push(field === 'customer_po' || field.endsWith('_id') ? `${field} came back as "${trim(order[field])}", not "${sent}".` : `The ${field} text came back different from what was sent.`);
    }
  }
  const lines = Array.isArray(order.order_items) ? order.order_items.filter((l) => l && typeof l === 'object') : [];
  const sentLines = payload.items.map((i) => `${trim(i.sku_id)}×${Number(i.qty)}`).sort();
  const gotLines = lines.map((l) => `${trim(l.sku_id)}×${Number(trim(l.qty))}`).sort();
  if (JSON.stringify(sentLines) !== JSON.stringify(gotLines)) problems.push(`The lines came back as ${gotLines.join(', ') || 'none'}, not ${sentLines.join(', ')}.`);
  for (const item of payload.items) {
    const got = lines.find((l) => trim(l.sku_id) === trim(item.sku_id));
    if (!got) continue;
    if (!('unit_price' in got)) problems.push(`ApparelMagic's copy of line ${item.sku_id} has no unit_price field.`);
    else if (!sameNumber(got.unit_price, item.unit_price)) problems.push(`The price on line ${item.sku_id} came back as ${trim(got.unit_price) || 'empty'}, not ${item.unit_price}.`);
    if (!('is_taxable' in got)) problems.push(`ApparelMagic's copy of line ${item.sku_id} has no is_taxable field.`);
    else if (!sameNumber(got.is_taxable, item.is_taxable)) problems.push(`The tax setting on line ${item.sku_id} came back as ${trim(got.is_taxable) || 'empty'}, not ${item.is_taxable}.`);
  }
  const wh = payload.header.warehouse_id;
  const other = lines.filter((l) => trim(l.warehouse_id) && trim(l.warehouse_id) !== wh);
  if (wh && other.length) problems.push(`${other.length} line(s) were booked to warehouse ${[...new Set(other.map((l) => trim(l.warehouse_id)))].join(', ')}, not ${wh}.`);
  if (!('amount' in order)) problems.push("ApparelMagic's copy of the order has no total, so it can't be confirmed as $0.");
  else if (trim(order.amount) === '' || !sameNumber(order.amount, 0)) problems.push(`The order total came back as ${trim(order.amount) || 'empty'}, not 0: it could invoice.`);
  if (!('credit_status' in order)) problems.push(`ApparelMagic's copy of the order has no credit status, so it can't be confirmed as ${REQUIRED_CREDIT_STATUS}.`);
  else if (trim(order.credit_status).toLowerCase() !== REQUIRED_CREDIT_STATUS.toLowerCase()) problems.push(`The order's status came back as "${trim(order.credit_status) || 'empty'}", not "${REQUIRED_CREDIT_STATUS}": ApparelMagic may hold it back from being picked.`);
  return { ok: problems.length === 0, problems };
}

// ---------- the order ----------

function addDaysIso(isoDay, days) {
  const d = new Date(`${isoDay}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// lines: [{ sku_id, quantity, price }]. Pure: the request body without the token and time (createOrder adds those). Tuesday's buildAmPayload
// with PROMO_PRICING: each line at the SKU's own price, taxable, and a 100% order discount on the header; the Notes only when there is text.
function buildOrderPayload({ settings: s, customerPo, today, lines, notes }) {
  const header = {
    customer_id: s.customerId,
    warehouse_id: s.warehouseId,
    currency_id: s.currencyId,
    customer_po: customerPo,
    date_due: addDaysIso(today, s.dueInDays),
    pct_discount: '100',
  };
  const note = trim(notes) ? String(notes) : '';
  if (note) header.notes = note;
  return {
    header,
    items: lines.map((l) => ({ sku_id: String(l.sku_id), qty: String(l.quantity), unit_price: String(l.price), is_taxable: '1' })),
  };
}

// The new order's number in ApparelMagic's answer: response[0].order_id (strict, as Tuesday reads gifts).
function createdOrderId(body) {
  const rec = body && Array.isArray(body.response) ? body.response[0] : null;
  const id = rec && rec.order_id != null ? trim(rec.order_id) : '';
  return /^\d+$/.test(id) ? id : null;
}

// THE ApparelMagic write. Refuses unless settings say live. Never follows a redirect (a POST must not quietly become a GET).
// Returns { ok: true, order_id } or { ok: false, uncertain, problem }: `uncertain` means the order MAY exist (timeout, network, unclear
// answer), so the caller must not retry automatically.
async function createOrder(s, payload, { fetchImpl = fetch } = {}) {
  if (!s || s.mode !== 'live') return { ok: false, uncertain: false, problem: 'ApparelMagic orders are not switched on for UGC.' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let res;
  let text = '';
  try {
    res = await fetchImpl(`https://${s.subdomain}.app.apparelmagic.com/${CREATE_ORDER_PATH}`, {
      method: 'POST',
      redirect: 'manual',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'WNDRR-Ad-Pipeline/1.0' },
      body: JSON.stringify({ ...payload, token: s.token, time: Math.floor(Date.now() / 1000) }),
    });
    text = await res.text();
  } catch (e) {
    // Never e.message: a failed fetch can describe its URL.
    const timedOut = e && (e.name === 'AbortError' || e.name === 'TimeoutError');
    return { ok: false, uncertain: true, problem: timedOut ? 'ApparelMagic took too long to answer.' : "ApparelMagic couldn't be reached." };
  } finally {
    clearTimeout(timer);
  }
  if (res.status >= 300 && res.status < 400) return { ok: false, uncertain: false, problem: `ApparelMagic answered with a redirect (${res.status}); nothing was created.` };
  if (res.status === 401 || res.status === 403) return { ok: false, uncertain: false, problem: 'ApparelMagic refused the token.' };
  let body = null;
  try { body = JSON.parse(text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')); } catch (_) { body = null; }
  if (res.status >= 200 && res.status < 300) {
    const id = createdOrderId(body);
    if (id) return { ok: true, order_id: id };
    return { ok: false, uncertain: true, problem: "ApparelMagic's answer didn't include an order number." };
  }
  return { ok: false, uncertain: res.status >= 500, problem: `ApparelMagic refused the order (${res.status}).` };
}

module.exports = {
  settings, publicStatus, skuAlt, lookupSku, checkStock, readAvailable, availableFrom, checkOrderCustomer, findOrdersByPo, readBackOrder, compareCreatedOrder,
  buildOrderPayload, createdOrderId, createOrder, addDaysIso,
  customerPoFor, poDate, warehouseNotes, normaliseCardMessage, readPickPriority,
  PICK_PRIORITIES, PICK_PRIORITY_LABELS, PICK_PRIORITY_REQUIRED, MAX_CARD_NOTE_LENGTH,
  ORDER_CUSTOMER, WAREHOUSE_ID, CURRENCY_ID, REQUIRED_CREDIT_STATUS, CREATE_ORDER_PATH, PO_MAX,
};
