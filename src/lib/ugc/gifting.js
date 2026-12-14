'use strict';
// UGC gifting: a brief's products to the creator (docs/ugc-module.md).
//
//   preview  reads only: the creator's address, the products, ApparelMagic SKUs, prices and weights (GET), and builds exactly what
//            would be sent to ApparelMagic and Shippit. Nothing is written anywhere. Its fingerprint is what the person reviewed.
//   send     only for that same fingerprint: records the parcel, then (each only when its live switch is on) creates the ApparelMagic order
//            and the Shippit order. When a switch is off, the parcel is recorded and the page says what to do by hand.
//
// A failed or unclear write is never retried on its own: the parcel is marked "needs attention" with what to check first, because an
// order may exist even when the answer didn't arrive.

const crypto = require('crypto');
const store = require('./store');
const am = require('./amOrders');
const shippit = require('./shippit');
const { shipToProblems, parcelWeight, parcelSizeFor, auStateCode } = require('./address');

const { InputError } = store;
const trim = (v) => (v == null ? '' : String(v).trim());

function shipToOf(creator) {
  return {
    name: trim(creator.name),
    phone: trim(creator.phone) || null,
    address_line1: trim(creator.address_line1),
    address_line2: trim(creator.address_line2) || null,
    suburb: trim(creator.suburb),
    state: auStateCode(creator.state) || trim(creator.state),
    postcode: trim(creator.postcode),
    country: trim(creator.country) || 'Australia',
  };
}

const fingerprintOf = (x) => crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 32);

async function preview(db, briefId, opts = {}) {
  const amS = opts.amSettings || am.settings();
  const shS = opts.shippitSettings || shippit.settings();
  const lookup = opts.lookup || ((alt) => am.lookupSku(alt));
  const today = opts.today || new Date().toISOString().slice(0, 10);

  const brief = await store.getBrief(db, briefId);
  if (brief.status === 'cancelled') throw new InputError('This brief is cancelled.', 409);
  const creator = await store.getCreator(db, brief.creator_id);
  const shipTo = shipToOf(creator);
  const problems = [];
  const warnings = [];

  if (!brief.products.length) problems.push('Add the products to gift first.');
  const lines = brief.products.map((p) => ({
    product_name: p.product_name || p.style_code,
    style_code: p.style_code,
    colour: p.colour || null,
    size: p.size || null,
    quantity: p.quantity,
    sku_alt: am.skuAlt(p.style_code, p.size),
    sku_id: null,
    price: null,
    grams: null,
  }));
  lines.filter((l) => !l.size).forEach((l) => warnings.push(`${l.product_name} has no size: it is looked up as a one-size product (${l.sku_alt}).`));

  // A check only blocks the step it matters to: SKUs and prices when ApparelMagic orders are live, the weight when Shippit is.
  // When a person raises them by hand, the same findings show as warnings and the parcel can still be recorded.
  const amIssue = (msg) => (amS.mode === 'live' ? problems : warnings).push(msg);
  if (amS.canRead) {
    const found = new Map();
    for (const alt of [...new Set(lines.map((l) => l.sku_alt))]) found.set(alt, await lookup(alt));
    lines.forEach((l) => {
      const f = found.get(l.sku_alt);
      if (!f || !f.ok) { amIssue(f ? f.problem : `${l.sku_alt} couldn't be checked.`); return; }
      l.sku_id = f.sku_id;
      l.price = f.price;
      l.grams = f.grams;
      if (!f.price) amIssue(`${l.product_name} (${l.sku_alt}) has no price in ApparelMagic, so its gift order can't be priced like a PROMO order.`);
    });
  } else {
    warnings.push("ApparelMagic isn't connected here, so SKUs, prices and weights weren't checked.");
  }

  problems.push(...shipToProblems(shipTo, creator.email));
  const weight = parcelWeight(lines);
  (shS.mode === 'live' ? problems : warnings).push(...weight.problems);
  if (weight.estimated.length) warnings.push(`No weight in ApparelMagic for ${weight.estimated.join(', ')}: counted as 500 g each.`);

  const customerPo = await store.nextCustomerPo(db, briefId);
  const amPayload = am.buildOrderPayload({
    settings: { ...amS, customerId: amS.customerId || '(UGC_AM_CUSTOMER_ID)', warehouseId: amS.warehouseId || '(UGC_AM_WAREHOUSE_ID)', currencyId: amS.currencyId || '(UGC_AM_CURRENCY_ID)' },
    customerPo,
    today,
    lines: lines.map((l) => ({ sku_id: l.sku_id || `(${l.sku_alt})`, quantity: l.quantity, price: l.price || '(price)' })),
    notes: `UGC gift for ${creator.name}: ${brief.title}`,
  });
  const shippitPayload = parcelSizeFor(weight.grams) && !shipToProblems(shipTo, creator.email).length
    ? shippit.buildOrder({ customer_po: customerPo, am_order_id: '<ApparelMagic order number>', ship_to: shipTo, email: creator.email, lines }, weight.grams)
    : null;

  const fingerprint = fingerprintOf({ customerPo, shipTo, email: trim(creator.email), lines: lines.map((l) => [l.sku_alt, l.quantity, l.sku_id, l.price]) });
  return {
    brief_id: briefId,
    customer_po: customerPo,
    ship_to: shipTo,
    email: creator.email || null,
    lines,
    parcel: { grams: weight.grams, satchel: (parcelSizeFor(weight.grams) || {}).name || null, estimated: weight.estimated },
    // grams can be 0 (no products) or over 5 kg (no satchel); the page shows both as they are.
    problems: [...new Set(problems)],
    warnings,
    modes: { apparelmagic: am.publicStatus(amS), shippit: shippit.publicStatus(shS) },
    am_payload: amPayload,
    shippit_payload: shippitPayload,
    fingerprint,
    can_send: problems.length === 0,
  };
}

async function send(db, briefId, { fingerprint, userId, ...opts } = {}) {
  const amS = opts.amSettings || am.settings();
  const shS = opts.shippitSettings || shippit.settings();
  const p = await preview(db, briefId, { ...opts, amSettings: amS, shippitSettings: shS });
  if (!fingerprint || fingerprint !== p.fingerprint) throw new InputError('What would be sent has changed since you reviewed it. Review it again.', 409);
  if (!p.can_send) throw new InputError(`Nothing was sent: ${p.problems.join(' ')}`, 400);

  let shipment;
  try {
    shipment = await store.insertShipment(db, { briefId, customerPo: p.customer_po, shipTo: p.ship_to, lines: p.lines, grams: p.parcel.grams, userId });
  } catch (err) {
    if (err && err.code === '23505') throw new InputError('This parcel is already being recorded. Refresh the page.', 409);
    throw err;
  }
  const brief = await store.getBrief(db, briefId);
  const creatorId = brief.creator_id;
  await store.logEvent(db, { briefId, creatorId, kind: 'shipment', message: `Gift parcel ${p.customer_po} recorded (${p.lines.length} product${p.lines.length === 1 ? '' : 's'}, ${(p.parcel.grams / 1000).toFixed(2)} kg).`, userId });

  if (amS.mode !== 'live') {
    await store.logEvent(db, { briefId, creatorId, kind: 'shipment', message: `ApparelMagic orders are off for UGC: raise the order by hand with Customer PO ${p.customer_po}, then type its number on the parcel.`, userId });
    return { brief: await store.getBrief(db, briefId), shipment_id: shipment.id };
  }
  await placeAmOrder(db, briefId, shipment.id, { userId, amSettings: amS, shippitSettings: shS, fetchImpl: opts.fetchImpl, preview: p });
  return { brief: await store.getBrief(db, briefId), shipment_id: shipment.id };
}

// The ApparelMagic order for a recorded parcel that doesn't have one yet (status draft). Then, if Shippit is live, its label order.
async function placeAmOrder(db, briefId, shipmentId, { userId, amSettings, shippitSettings, fetchImpl, today } = {}) {
  const amS = amSettings || am.settings();
  const s = await store.getShipment(db, briefId, shipmentId);
  if (amS.mode !== 'live') throw new InputError('ApparelMagic orders are not switched on for UGC.', 409);
  if (s.status !== 'draft' || s.am_order_id) throw new InputError('This parcel already has an ApparelMagic order, or needs checking first.', 409);
  const lines = s.lines || [];
  if (lines.some((l) => !l.sku_id || !l.price)) throw new InputError('This parcel was recorded without ApparelMagic SKUs and prices. Record it again.', 409);
  const brief = await store.getBrief(db, briefId);
  const payload = am.buildOrderPayload({
    settings: amS, customerPo: s.customer_po, today: today || new Date().toISOString().slice(0, 10), lines,
    notes: `UGC gift for ${s.ship_to && s.ship_to.name}: ${brief.title}`,
  });
  const result = await am.createOrder(amS, payload, { fetchImpl: fetchImpl || fetch });
  if (!result.ok) {
    const why = result.uncertain
      ? `${result.problem} The order may still have been made: look for Customer PO ${s.customer_po} in ApparelMagic before trying again, and type its number here if it's there.`
      : `${result.problem} Nothing was created in ApparelMagic.`;
    await store.updateShipment(db, briefId, shipmentId, { status: 'needs_attention', last_error: why }, userId, { event: `ApparelMagic order for ${s.customer_po} didn't go through.` });
    return store.getShipment(db, briefId, shipmentId);
  }
  await store.updateShipment(db, briefId, shipmentId, { status: 'am_ordered', am_order_id: result.order_id, last_error: null }, userId,
    { event: `ApparelMagic order ${result.order_id} created for ${s.customer_po}.` });
  return createShippitOrder(db, briefId, shipmentId, { userId, shippitSettings, fetchImpl, quietWhenOff: true });
}

// The Shippit order for a parcel that has its ApparelMagic order number (made here or typed in) and no tracking number yet.
async function createShippitOrder(db, briefId, shipmentId, { userId, shippitSettings, fetchImpl, quietWhenOff = false } = {}) {
  const shS = shippitSettings || shippit.settings();
  const s = await store.getShipment(db, briefId, shipmentId);
  if (shS.mode !== 'live') {
    if (quietWhenOff) {
      const brief = await store.getBrief(db, briefId);
      await store.logEvent(db, { briefId, creatorId: brief.creator_id, kind: 'shipment', message: `Shippit is off for UGC: create the parcel in Shippit by hand (order "${shippit.shippitReference(s.am_order_id)}"), then type the tracking number here.`, userId });
      return s;
    }
    throw new InputError('Shippit is not switched on for UGC.', 409);
  }
  if (!s.am_order_id) throw new InputError('Type the ApparelMagic order number first: it goes on the label.', 409);
  if (s.tracking_number) throw new InputError('This parcel already has a tracking number.', 409);
  if (!['am_ordered', 'draft'].includes(s.status)) throw new InputError('This parcel needs checking before a label is made.', 409);
  const brief = await store.getBrief(db, briefId);
  const creator = await store.getCreator(db, brief.creator_id);
  const problems = shipToProblems(s.ship_to, creator.email);
  if (!parcelSizeFor(s.parcel_grams)) problems.push('This parcel is over 5 kg (or has no weight), so it is packed and booked by hand.');
  if (problems.length) throw new InputError(problems.join(' '), 400);
  const payload = shippit.buildOrder({ customer_po: s.customer_po, am_order_id: s.am_order_id, ship_to: s.ship_to, email: creator.email, lines: s.lines }, s.parcel_grams);
  const result = await shippit.createOrder(shS, payload, { fetchImpl: fetchImpl || fetch });
  if (!result.ok) {
    const why = result.uncertain
      ? `${result.problem} The parcel may still have been created: look for "${shippit.shippitReference(s.am_order_id)}" in Shippit before trying again.`
      : result.problem;
    await store.updateShipment(db, briefId, shipmentId, { status: 'needs_attention', last_error: why }, userId, { event: `Shippit parcel for ${s.customer_po} didn't go through.` });
    return store.getShipment(db, briefId, shipmentId);
  }
  return store.updateShipment(db, briefId, shipmentId,
    { status: 'shippit_created', tracking_number: result.tracking_number, tracking_url: result.tracking_url, last_error: null }, userId,
    { event: `Shippit parcel created for ${s.customer_po} (tracking ${result.tracking_number}). Confirm it in Shippit to print the label.` });
}

// Read-only tracking refresh for one parcel.
async function refreshTracking(db, briefId, shipmentId, { userId, shippitSettings, fetchImpl } = {}) {
  const shS = shippitSettings || shippit.settings();
  const s = await store.getShipment(db, briefId, shipmentId);
  if (!s.tracking_number) throw new InputError('This parcel has no tracking number yet.', 409);
  const t = await shippit.trackingLookup(shS, s.tracking_number, { fetchImpl: fetchImpl || fetch });
  if (!t.ok) throw new InputError(t.problem, 502);
  const update = { tracking_state: t.state };
  if (t.tracking_url) update.tracking_url = t.tracking_url;
  if (t.delivered) { update.status = 'delivered'; update.delivered_on = t.delivered_on || new Date().toISOString().slice(0, 10); }
  else if (['in_transit', 'with_driver', 'ready_for_pickup'].includes(t.state) && ['shippit_created', 'am_ordered'].includes(s.status)) update.status = 'in_transit';
  return store.updateShipment(db, briefId, shipmentId, update, userId);
}

module.exports = { shipToOf, preview, send, placeAmOrder, createShippitOrder, refreshTracking };
