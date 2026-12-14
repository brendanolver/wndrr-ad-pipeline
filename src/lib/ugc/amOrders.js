'use strict';
// UGC gift orders in ApparelMagic (docs/ugc-module.md).
//
// This file holds the ONE ApparelMagic write the UGC module can make: createOrder, a POST to the sales-order endpoint in the shape Tuesday's
// ambassador gifts and Demand Planning's "Push to Apparel Magic" use ({ header, items }, every value a string). It is kept apart from
// lib/apparelmagic.js on purpose: that client stays GET-only (test/noWritesGuard.test.js), and so does every read here (lookupSku uses it).
//
// Nothing is written unless UGC_AM_ORDERS_MODE=live AND the customer, warehouse and currency are set (settings().mode === 'live').
// Otherwise the module is in 'preview': the page shows exactly what would be sent, and the order is raised by hand.
// Pricing follows WNDRR PROMO's gifted orders (Tuesday's PROMO_PRICING): each line at the SKU's own price, taxable, with a 100% order discount.
// The token goes into the request body and nowhere else: never into a message, a log line, the database or an answer to the browser.

const apparelmagic = require('../apparelmagic');
const { gramsFromAmWeight } = require('./address');

const SUBDOMAIN_RE = /^[a-z0-9][a-z0-9-]*$/i;
const CREATE_ORDER_PATH = 'api/orders/'; // the trailing slash matters: without it ApparelMagic answers 301 (Demand Planning v2.2.63)
const TIMEOUT_MS = 30000;
const trim = (v) => (v == null ? '' : String(v).trim());

function settings(env = process.env) {
  const subdomain = trim(env.AM_SUBDOMAIN).replace(/\.app\.apparelmagic\.com\/?$/, '');
  const token = trim(env.AM_TOKEN);
  const customerId = trim(env.UGC_AM_CUSTOMER_ID);
  const warehouseId = trim(env.UGC_AM_WAREHOUSE_ID);
  const currencyId = trim(env.UGC_AM_CURRENCY_ID);
  const dueInDays = Number(env.UGC_AM_DUE_DAYS) > 0 ? Math.min(Number(env.UGC_AM_DUE_DAYS), 90) : 7;
  const canRead = Boolean(subdomain && token && SUBDOMAIN_RE.test(subdomain));
  const blockers = [];
  if (!canRead) blockers.push('ApparelMagic is not connected (AM_SUBDOMAIN / AM_TOKEN).');
  if (!/^\d+$/.test(customerId)) blockers.push('UGC_AM_CUSTOMER_ID is not set: the ApparelMagic customer UGC gifts are raised under.');
  if (!/^\d+$/.test(warehouseId)) blockers.push('UGC_AM_WAREHOUSE_ID is not set: the warehouse gifts are picked from.');
  if (!/^\d+$/.test(currencyId)) blockers.push('UGC_AM_CURRENCY_ID is not set.');
  const requestedLive = env.UGC_AM_ORDERS_MODE === 'live';
  return {
    mode: requestedLive && blockers.length === 0 ? 'live' : 'preview',
    requestedLive, canRead, blockers, subdomain, token, customerId, warehouseId, currencyId, dueInDays,
  };
}

// What the browser may see about the settings: never the token or the subdomain.
function publicStatus(s) {
  return { mode: s.mode, requested_live: s.requestedLive, can_read: s.canRead, blockers: s.requestedLive ? s.blockers : [] };
}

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

function addDaysIso(isoDay, days) {
  const d = new Date(`${isoDay}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// lines: [{ sku_id, quantity, price }]. Pure: the request body without the token and time (createOrder adds those).
function buildOrderPayload({ settings: s, customerPo, today, lines, notes }) {
  const header = {
    customer_id: s.customerId,
    warehouse_id: s.warehouseId,
    currency_id: s.currencyId,
    customer_po: customerPo,
    date_due: addDaysIso(today, s.dueInDays),
    pct_discount: '100',
  };
  const note = trim(notes).slice(0, 300);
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

module.exports = { settings, publicStatus, skuAlt, lookupSku, buildOrderPayload, createdOrderId, createOrder, addDaysIso, CREATE_ORDER_PATH };
