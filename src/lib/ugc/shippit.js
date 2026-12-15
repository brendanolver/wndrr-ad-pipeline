'use strict';
// UGC gift parcels in Shippit (docs/ugc-module.md). Australian domestic Express only, like Tuesday's ambassador gifts.
//
// The ONE Shippit write here is createOrder: a POST to /orders. Nothing in this file can request a label, book a courier, or update or
// cancel an order. Requesting a label is Shippit's "Confirm order" step, so it is left to a person in Shippit.
// It is unreachable unless UGC_SHIPPIT_MODE=live, SHIPPIT_API_KEY is set, and SHIPPIT_ENVIRONMENT says which account
// ('staging' or 'production'). A missing setting can never mean production. The tracking lookup is a GET and needs the key and environment only.
// Field names follow Shippit's developer docs as Tuesday verified them (wndrrtuesday src/lib/ambassadors/shipping/shippit-spec.ts).
// The key goes into the request header only. The payload (an address) is sent to Shippit and never logged or put in a message.

const { auStateCode, parcelSizeFor } = require('./address');
const tracking = require('./tracking');

const BASES = { production: 'https://app.shippit.com/api/3', staging: 'https://app.staging.shippit.com/api/3' };
const SERVICE = 'express'; // Brendan, 2026-12-09 for ambassadors: "all ... need to be shipped via express post". UGC follows.
// Printed on the label and packing slip. Never a bare number: the WMS reads a bare number as a Shopify order.
const ORDER_PREFIX = 'WNDRR UGC';
const TIMEOUT_MS = 30000;
const trim = (v) => (v == null ? '' : String(v).trim());

function settings(env = process.env) {
  const key = trim(env.SHIPPIT_API_KEY);
  const environment = env.SHIPPIT_ENVIRONMENT === 'staging' || env.SHIPPIT_ENVIRONMENT === 'production' ? env.SHIPPIT_ENVIRONMENT : null;
  const blockers = [];
  if (!key) blockers.push('SHIPPIT_API_KEY is not set.');
  if (!environment) blockers.push("SHIPPIT_ENVIRONMENT must say 'staging' or 'production'.");
  const requestedLive = env.UGC_SHIPPIT_MODE === 'live';
  return {
    mode: requestedLive && blockers.length === 0 ? 'live' : 'preview',
    requestedLive, canTrack: blockers.length === 0, blockers, key, environment,
  };
}

function publicStatus(s) {
  return { mode: s.mode, requested_live: s.requestedLive, can_track: s.canTrack, environment: s.environment, blockers: s.requestedLive ? s.blockers : [] };
}

const shippitReference = (amOrderId) => `${ORDER_PREFIX} ${trim(amOrderId)}`;

// Pure. shipment: { customer_po, am_order_id, ship_to, email, lines: [{ product_name, sku_alt, quantity }] }, grams: the parcel weight.
function buildOrder(shipment, grams) {
  const size = parcelSizeFor(grams);
  if (!size) throw new Error('No satchel for this weight; parcelWeight should have stopped it.');
  const r = shipment.ship_to;
  const [firstName, ...rest] = trim(r.name).split(/\s+/);
  const order = {
    courier_type: SERVICE,
    validate: true, // Shippit refuses, and doesn't save, an order whose suburb and postcode don't go together
    retailer_invoice: shippitReference(shipment.am_order_id),
    retailer_reference: shipment.customer_po,
    receiver_name: trim(r.name),
    delivery_address: [r.address_line1, r.address_line2].map(trim).filter(Boolean).join(', '), // Shippit has no second address line
    delivery_suburb: trim(r.suburb),
    delivery_state: auStateCode(r.state),
    delivery_postcode: trim(r.postcode),
    delivery_country_code: 'AU',
    parcel_attributes: [{ qty: 1, length: size.cm.length / 100, width: size.cm.width / 100, depth: size.cm.depth / 100, weight: Math.round(grams) / 1000 }],
    product_attributes: shipment.lines.map((l) => ({ title: l.product_name || l.sku_alt, sku: l.sku_alt, quantity: Number(l.quantity) })),
    user_attributes: { email: trim(shipment.email), first_name: firstName, ...(rest.length ? { last_name: rest.join(' ') } : {}) },
  };
  if (trim(r.phone)) order.receiver_contact_number = trim(r.phone);
  return { order };
}

const cleanTrackingNumber = (v) => (typeof v === 'string' && /^[A-Za-z0-9_-]{4,60}$/.test(v.trim()) ? v.trim() : null);
function webLink(v) {
  try {
    const u = new URL(trim(v));
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch (_) {
    return null;
  }
}

async function call(s, method, path, body, fetchImpl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(`${BASES[s.environment]}${path}`, {
      method,
      redirect: 'manual',
      signal: controller.signal,
      headers: { Authorization: `Bearer ${s.key}`, 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'WNDRR-Ad-Pipeline/1.0' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (_) { json = null; }
    return { status: res.status, json };
  } finally {
    clearTimeout(timer);
  }
}

// THE Shippit write. Returns { ok: true, tracking_number, tracking_url } or { ok: false, uncertain, problem }.
async function createOrder(s, payload, { fetchImpl = fetch } = {}) {
  if (!s || s.mode !== 'live') return { ok: false, uncertain: false, problem: 'Shippit is not switched on for UGC.' };
  let res;
  try {
    res = await call(s, 'POST', '/orders', payload, fetchImpl);
  } catch (e) {
    const timedOut = e && (e.name === 'AbortError' || e.name === 'TimeoutError');
    return { ok: false, uncertain: true, problem: timedOut ? 'Shippit took too long to answer.' : "Shippit couldn't be reached." };
  }
  if (res.status === 401 || res.status === 403) return { ok: false, uncertain: false, problem: 'Shippit refused the API key.' };
  const answer = res.status >= 200 && res.status < 300 && res.json && res.json.response ? res.json.response : null;
  const trackingNumber = answer ? cleanTrackingNumber(answer.tracking_number) : null;
  if (trackingNumber) return { ok: true, tracking_number: trackingNumber, tracking_url: webLink(answer.tracking_url) };
  if (res.status === 422 || res.status === 400) return { ok: false, uncertain: false, problem: `Shippit refused the parcel (${res.status}). Check the address in Shippit's terms (suburb and postcode must match).` };
  return { ok: false, uncertain: res.status >= 500 || (res.status >= 200 && res.status < 300), problem: `Shippit's answer had no tracking number (${res.status}).` };
}

// Read-only: GET /orders/{tracking_number}/tracking. The latest entry of `track` is the current state (there is no state field).
async function trackingLookup(s, trackingNumber, { fetchImpl = fetch } = {}) {
  const tn = cleanTrackingNumber(trackingNumber);
  if (!tn) return { ok: false, problem: "That isn't a Shippit tracking number." };
  if (!s || !s.canTrack) return { ok: false, problem: 'Shippit is not connected (SHIPPIT_API_KEY, SHIPPIT_ENVIRONMENT).' };
  let res;
  try {
    res = await call(s, 'GET', `/orders/${encodeURIComponent(tn)}/tracking`, null, fetchImpl);
  } catch (_) {
    return { ok: false, problem: "Shippit couldn't be reached." };
  }
  if (res.status !== 200 || !res.json) return { ok: false, problem: `Shippit couldn't look that parcel up (${res.status}).` };
  return parseTracking(res.json);
}

// Pure. The newest event by time (with no times, the last one listed) is the parcel's state. shipped_on is the day of the first event that shows the
// courier had it (never a "label printed" or "packing" state); expected_delivery_on is Shippit's own expected date, only when the answer has one.
const dayOfEvent = (at, raw) => (Number.isFinite(at) ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Melbourne', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(at))
  : (/^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : null));
function parseTracking(body) {
  const data = body && body.response && typeof body.response === 'object' ? body.response : body;
  if (!data || data.success === false) return { ok: false, problem: 'Shippit said the lookup failed.' };
  if (!Array.isArray(data.track) || data.track.length === 0) return { ok: false, problem: 'Shippit has no tracking history for this parcel yet.' };
  const events = data.track
    .map((t, i) => {
      const rawDate = trim(t && (t.date || t.timestamp));
      const at = Date.parse(rawDate);
      return { state: tracking.normalise(trim(t && t.status)).slice(0, 60), at, day: dayOfEvent(at, rawDate), i };
    })
    .filter((e) => e.state);
  if (!events.length) return { ok: false, problem: 'Shippit has no tracking history for this parcel yet.' };
  const timed = events.filter((e) => Number.isFinite(e.at));
  const latest = timed.length ? timed.reduce((a, b) => (b.at >= a.at ? b : a)) : events[events.length - 1];
  const delivered = tracking.isDelivered(latest.state);
  const scans = events.filter((e) => tracking.hasShipped(e.state) && e.day).map((e) => e.day).sort();
  const expected = /^\d{4}-\d{2}-\d{2}/.test(trim(data.expected_delivery_date)) ? trim(data.expected_delivery_date).slice(0, 10) : null;
  return {
    ok: true,
    state: latest.state,
    label: tracking.labelOf(latest.state),
    delivered,
    delivered_on: delivered ? latest.day : null,
    shipped_on: scans[0] || null,
    expected_delivery_on: expected,
    tracking_url: webLink(data.tracking_url),
  };
}

module.exports = { settings, publicStatus, shippitReference, buildOrder, createOrder, trackingLookup, parseTracking, cleanTrackingNumber, BASES, ORDER_PREFIX };
