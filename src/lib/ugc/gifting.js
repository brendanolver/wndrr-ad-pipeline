'use strict';
// UGC gifting: a brief's products to the creator (docs/ugc-module.md), placed the way Tuesday's Ambassador Portal places an ambassador gift
// (wndrrtuesday src/lib/ambassadors/place-gift-order.ts and warehouse/am-order-core.ts).
//
//   preview  reads only: the creator's address, the products, ApparelMagic SKUs, prices, weights and stock in warehouse 1002 (GET), and
//            builds exactly what would be sent to ApparelMagic and Shippit. Nothing is written anywhere. Its fingerprint is what the person reviewed.
//   send     only for that same fingerprint: records the parcel with its pick priority and card, then (each only when its live switch is on)
//            places the ApparelMagic order and the Shippit order. When a switch is off, the parcel is recorded and the page says what to do by hand.
//            With stopAfterAm the Shippit order is left for its own call, so the page can show each step as it happens (v2.7.1); a page that
//            closes in between leaves the parcel ordered without a Shippit order, which the job page offers to finish (that step only).
//
// Placing the ApparelMagic order (placeAmOrder), in Tuesday's order, after 0. a read of the customer record (it must be WNDRR UGC, active and
// Approved): 1. a fresh stock check; 2. ApparelMagic is searched for an order that already
// has this Customer PO under the UGC customer; 3. the parcel is claimed; 4. the one POST; 5. the order is read back and must show the UGC customer,
// warehouse 1002, AUD, the PO, the lines and prices, the 100% discount, a $0 total and Approved; 6. only then the Shippit order, carrying its number.
// Everything before 4 only reads, so a problem there means "nothing was ordered, try again".
//
// A failed or unclear write is never retried on its own: the parcel is marked "needs attention" with what to check first, because an
// order may exist even when the answer didn't arrive. A clear refusal (nothing created) leaves it free to try again.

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

// Today in Melbourne, YYYY-MM-DD: the date in the Customer PO and the order's due date.
const melbourneToday = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Melbourne', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
const getOpts = (amGet) => (amGet ? { get: amGet } : {});
const PRIORITY_PLACEHOLDER = '<URGENT: PICK TODAY, or No rush: chosen when you send>';

async function preview(db, briefId, opts = {}) {
  const amS = opts.amSettings || am.settings();
  const shS = opts.shippitSettings || shippit.settings();
  const lookup = opts.lookup || ((alt) => am.lookupSku(alt));
  const today = opts.today || melbourneToday();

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
    available: null,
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
    // Stock in the warehouse gifts are picked from, as Tuesday shows it while choosing (and checks again just before ordering).
    const known = lines.filter((l) => l.sku_id);
    if (known.length) {
      const stock = await am.checkStock(known, getOpts(opts.amGet));
      lines.forEach((l) => { if (l.sku_id && Object.prototype.hasOwnProperty.call(stock.available, l.sku_id)) l.available = stock.available[l.sku_id]; });
      stock.problems.forEach(amIssue);
    }
  } else {
    warnings.push("ApparelMagic isn't connected here, so SKUs, prices, weights and stock weren't checked.");
  }

  problems.push(...shipToProblems(shipTo, creator.email));
  const weight = parcelWeight(lines);
  (shS.mode === 'live' ? problems : warnings).push(...weight.problems);
  if (weight.estimated.length) warnings.push(`No weight in ApparelMagic for ${weight.estimated.join(', ')}: counted as 500 g each.`);

  const customerPo = await store.nextCustomerPo(db, (seq) => am.customerPoFor(creator.name, today, seq));
  const amPayload = am.buildOrderPayload({
    settings: { ...amS, customerId: amS.customerId || `(${amS.customerName}'s customer number)` },
    customerPo,
    today,
    lines: lines.map((l) => ({ sku_id: l.sku_id || `(${l.sku_alt})`, quantity: l.quantity, price: l.price || '(price)' })),
    notes: am.warehouseNotes(opts.pickPriority, opts.cardMessage) || PRIORITY_PLACEHOLDER,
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
    pick_priorities: am.PICK_PRIORITIES.map((key) => ({ key, label: am.PICK_PRIORITY_LABELS[key] })),
    am_payload: amPayload,
    shippit_payload: shippitPayload,
    fingerprint,
    can_send: problems.length === 0,
    checked_at: new Date().toISOString(),
  };
}

async function send(db, briefId, { fingerprint, userId, pickPriority, cardMessage, stopAfterAm = false, ...opts } = {}) {
  const amS = opts.amSettings || am.settings();
  const shS = opts.shippitSettings || shippit.settings();
  const priority = am.readPickPriority(pickPriority);
  if (pickPriority && !priority) throw new InputError(am.PICK_PRIORITY_REQUIRED);
  if (amS.mode === 'live' && !priority) throw new InputError(am.PICK_PRIORITY_REQUIRED);
  const card = am.normaliseCardMessage(cardMessage);
  if (card && card.length > am.MAX_CARD_NOTE_LENGTH) throw new InputError(`The handwritten card message is too long. Keep it to ${am.MAX_CARD_NOTE_LENGTH.toLocaleString('en-AU')} characters or fewer.`);
  const p = await preview(db, briefId, { ...opts, amSettings: amS, shippitSettings: shS });
  if (!fingerprint || fingerprint !== p.fingerprint) throw new InputError('What would be sent has changed since you reviewed it. Review it again.', 409);
  if (!p.can_send) throw new InputError(`Nothing was sent: ${p.problems.join(' ')}`, 400);

  let shipment;
  try {
    shipment = await store.insertShipment(db, { briefId, customerPo: p.customer_po, shipTo: p.ship_to, lines: p.lines, grams: p.parcel.grams, pickPriority: priority, cardMessage: card, userId });
  } catch (err) {
    if (err && err.code === '23505') throw new InputError('This parcel is already being recorded. Refresh the page.', 409);
    throw err;
  }
  const brief = await store.getBrief(db, briefId);
  const creatorId = brief.creator_id;
  const how = [priority ? am.PICK_PRIORITY_LABELS[priority] : '', card ? 'with a card' : ''].filter(Boolean).join(', ');
  await store.logEvent(db, { briefId, creatorId, kind: 'shipment', message: `Gift parcel ${p.customer_po} recorded (${p.lines.length} product${p.lines.length === 1 ? '' : 's'}, ${(p.parcel.grams / 1000).toFixed(2)} kg${how ? `, ${how}` : ''}).`, userId });

  if (amS.mode !== 'live') {
    const notes = am.warehouseNotes(priority, card);
    await store.logEvent(db, { briefId, creatorId, kind: 'shipment', message: `ApparelMagic orders are off for UGC: raise the order by hand under ${amS.customerName} with Customer PO ${p.customer_po}${notes ? ' and the Notes shown on the parcel' : ''}, then type its number on the parcel.`, userId });
    return { brief: await store.getBrief(db, briefId), shipment_id: shipment.id };
  }
  await placeAmOrder(db, briefId, shipment.id, { userId, amSettings: amS, shippitSettings: shS, fetchImpl: opts.fetchImpl, amGet: opts.amGet, today: opts.today, thenShippit: !stopAfterAm });
  return { brief: await store.getBrief(db, briefId), shipment_id: shipment.id };
}

// The ApparelMagic order for a recorded parcel that doesn't have one yet (status draft), placed the way Tuesday places a gift (see the top of
// this file). Then, if Shippit is live and the order checked out, its Shippit order.
async function placeAmOrder(db, briefId, shipmentId, { userId, amSettings, shippitSettings, fetchImpl, amGet, today, pickPriority, thenShippit = true } = {}) {
  const amS = amSettings || am.settings();
  const reads = getOpts(amGet);
  const s = await store.getShipment(db, briefId, shipmentId);
  if (amS.mode !== 'live') throw new InputError('ApparelMagic orders are not switched on for UGC.', 409);
  if (s.status !== 'draft' || s.am_order_id) throw new InputError('This parcel already has an ApparelMagic order, or needs checking first.', 409);
  const lines = s.lines || [];
  if (!lines.length || lines.some((l) => !l.sku_id || !l.price)) throw new InputError('This parcel was recorded without ApparelMagic SKUs and prices. Record it again.', 409);
  // How soon to pick it: chosen with the send button, or (for a parcel recorded while orders were off) with this button.
  const chosen = am.readPickPriority(pickPriority);
  if (pickPriority && !chosen) throw new InputError(am.PICK_PRIORITY_REQUIRED);
  const priority = chosen || am.readPickPriority(s.pick_priority);
  if (!priority) throw new InputError(am.PICK_PRIORITY_REQUIRED);
  if (chosen && chosen !== s.pick_priority) {
    await db.query('UPDATE ugc_shipments SET pick_priority = $3, updated_at = now() WHERE id = $1 AND brief_id = $2 AND am_order_id IS NULL', [shipmentId, briefId, chosen]);
  }
  const po = s.customer_po;
  const notOrdered = (why) => store.updateShipment(db, briefId, shipmentId, { last_error: `Nothing was ordered: ${why}` }, userId, { event: `ApparelMagic order for ${po} not placed: ${why}` });

  // 0. The customer number really is WNDRR UGC, active and Approved, in ApparelMagic right now.
  const customer = await am.checkOrderCustomer(amS, reads);
  if (!customer.ok) return notOrdered(customer.why);
  // 1. A fresh look at stock in the warehouse it is picked from.
  const stock = await am.checkStock(lines, reads);
  if (!stock.ok) return notOrdered(stock.problems.join(' '));
  // 2. An order that already carries this Customer PO under the UGC customer, whoever raised it.
  const existing = await am.findOrdersByPo(amS.customerId, po, reads);
  if (!existing.ok) return notOrdered(`${existing.why} Try again in a minute.`);
  if (existing.orders.length) {
    const ids = existing.orders.map((o) => o.order_id).join(', ');
    return store.updateShipment(db, briefId, shipmentId,
      { status: 'needs_attention', last_error: `ApparelMagic already has order ${ids} with Customer PO ${po} under ${amS.customerName}, so nothing new was ordered. Check it, then type its number on this parcel.` },
      userId, { event: `ApparelMagic already has an order with Customer PO ${po} (${ids}): nothing new was ordered.` });
  }
  // 3. Claim it, so a double click or a second person can't place a second order.
  const claimed = await store.claimShipment(db, briefId, shipmentId, {
    from: ['draft'],
    message: `Being sent to ApparelMagic. If this message stays, look for Customer PO ${po} in ApparelMagic before doing anything else, and type its number here if it's there.`,
  });
  if (!claimed) throw new InputError('Someone else is placing this order right now. Refresh the page.', 409);

  // 4. The one POST.
  const payload = am.buildOrderPayload({ settings: amS, customerPo: po, today: today || melbourneToday(), lines, notes: am.warehouseNotes(priority, s.card_message) });
  const result = await am.createOrder(amS, payload, { fetchImpl: fetchImpl || fetch });
  if (!result.ok && !result.uncertain) {
    return store.updateShipment(db, briefId, shipmentId, { status: 'draft', last_error: `${result.problem} Nothing was created in ApparelMagic.` }, userId,
      { event: `ApparelMagic refused the order for ${po}: nothing was created.` });
  }
  if (!result.ok) {
    // It may exist. Look the PO up again and say what was found; never retry by itself.
    const again = await am.findOrdersByPo(amS.customerId, po, reads);
    const seen = again.ok && again.orders.length
      ? ` ApparelMagic now shows order ${again.orders.map((o) => o.order_id).join(', ')} with Customer PO ${po}: check it, then type its number here.`
      : again.ok
        ? ` ApparelMagic doesn't show an order with Customer PO ${po} yet. Look again in a few minutes before trying again, and type its number here if it appears.`
        : ` The order may still have been made: look for Customer PO ${po} in ApparelMagic before trying again, and type its number here if it's there.`;
    return store.updateShipment(db, briefId, shipmentId, { status: 'needs_attention', last_error: `${result.problem}${seen}` }, userId,
      { event: `ApparelMagic order for ${po} didn't go through cleanly: it needs checking.` });
  }
  // 5. Read it back: it only counts as ordered when ApparelMagic's own copy is right.
  const back = await am.readBackOrder(result.order_id, reads);
  const check = back.ok ? am.compareCreatedOrder(payload, back.order) : { ok: false, problems: [back.why] };
  if (!check.ok) {
    return store.updateShipment(db, briefId, shipmentId, {
      status: 'needs_attention',
      am_order_id: result.order_id,
      last_error: `ApparelMagic order ${result.order_id} was created, but it couldn't be confirmed as right: ${check.problems.join(' ')} Check it in ApparelMagic before it's picked. The Shippit parcel wasn't made: once the order is right, set this parcel to "ApparelMagic ordered" and create it.`,
    }, userId, { event: `ApparelMagic order ${result.order_id} created for ${po}, but it needs checking before it's picked.` });
  }
  await store.updateShipment(db, briefId, shipmentId, { status: 'am_ordered', am_order_id: result.order_id, last_error: null }, userId,
    { event: `ApparelMagic order ${result.order_id} created for ${po} under ${amS.customerName} (${am.PICK_PRIORITY_LABELS[priority]}), and checked: 100% discount, $0, ${am.REQUIRED_CREDIT_STATUS}.` });
  await db.query('UPDATE ugc_shipments SET ordered_at = COALESCE(ordered_at, now()) WHERE id = $1 AND brief_id = $2', [shipmentId, briefId]);
  // 6. The Shippit order, carrying the ApparelMagic order's number (or, with thenShippit false, the page asks for it next).
  if (!thenShippit) return store.getShipment(db, briefId, shipmentId);
  return createShippitOrder(db, briefId, shipmentId, { userId, shippitSettings, fetchImpl, quietWhenOff: true });
}

// The Shippit order for a parcel that has its ApparelMagic order number (made here or typed in) and no tracking number yet. It lands in
// Shippit's New Orders, where the team confirms it and prints the label, as they do for ambassador gifts.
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
  const ref = shippit.shippitReference(s.am_order_id);
  const payload = shippit.buildOrder({ customer_po: s.customer_po, am_order_id: s.am_order_id, ship_to: s.ship_to, email: creator.email, lines: s.lines }, s.parcel_grams);
  const claimed = await store.claimShipment(db, briefId, shipmentId, {
    from: ['am_ordered', 'draft'], needsAmOrder: true,
    message: `Being sent to Shippit. If this message stays, look for "${ref}" in Shippit before doing anything else, and type its tracking number here if it's there.`,
  });
  if (!claimed) throw new InputError('Someone else is creating this parcel right now. Refresh the page.', 409);
  const result = await shippit.createOrder(shS, payload, { fetchImpl: fetchImpl || fetch });
  if (!result.ok && !result.uncertain) {
    return store.updateShipment(db, briefId, shipmentId, { status: s.status, last_error: result.problem }, userId, { event: `Shippit refused the parcel for ${s.customer_po}: nothing was created.` });
  }
  if (!result.ok) {
    return store.updateShipment(db, briefId, shipmentId,
      { status: 'needs_attention', last_error: `${result.problem} The parcel may still have been created: look for "${ref}" in Shippit before trying again.` }, userId,
      { event: `Shippit parcel for ${s.customer_po} didn't go through cleanly: it needs checking.` });
  }
  return store.updateShipment(db, briefId, shipmentId,
    { status: 'shippit_created', tracking_number: result.tracking_number, tracking_url: result.tracking_url, last_error: null }, userId,
    { event: `Shippit order "${ref}" created for ${s.customer_po} (tracking ${result.tracking_number}). It's in Shippit's New Orders: confirm it there to print the label.` });
}

// Read-only tracking refresh for one parcel. Only what Shippit says is recorded: its state, the first courier scan, the delivery, and its expected
// date when it gives one. If the lookup fails, the tracking already on the parcel stays as it was and the failure is kept beside it, with the
// time of the last good read; the result says so ({ ok: false, problem }), nothing is thrown.
async function refreshTracking(db, briefId, shipmentId, { userId, shippitSettings, fetchImpl } = {}) {
  const shS = shippitSettings || shippit.settings();
  const s = await store.getShipment(db, briefId, shipmentId);
  if (!s.tracking_number) throw new InputError('This parcel has no tracking number yet.', 409);
  const t = await shippit.trackingLookup(shS, s.tracking_number, { fetchImpl: fetchImpl || fetch });
  if (!t.ok) {
    await db.query('UPDATE ugc_shipments SET tracking_error = $3, updated_at = now() WHERE id = $1 AND brief_id = $2', [shipmentId, briefId, String(t.problem).slice(0, 500)]);
    return { ok: false, problem: t.problem, shipment: await store.getShipment(db, briefId, shipmentId) };
  }
  const update = { tracking_state: t.state };
  if (t.tracking_url) update.tracking_url = t.tracking_url;
  if (t.shipped_on && !s.shipped_on) update.shipped_on = t.shipped_on;
  if (t.expected_delivery_on) update.expected_delivery_on = t.expected_delivery_on;
  if (t.delivered) { update.status = 'delivered'; update.delivered_on = t.delivered_on || s.delivered_on || new Date().toISOString().slice(0, 10); }
  else if (t.shipped_on && ['shippit_created', 'am_ordered'].includes(s.status)) update.status = 'in_transit';
  const changed = t.state !== s.tracking_state;
  await store.updateShipment(db, briefId, shipmentId, update, userId, changed ? { event: `Parcel ${s.customer_po}: ${t.label || t.state} (Shippit tracking).` } : {});
  await db.query('UPDATE ugc_shipments SET tracking_checked_at = now(), tracking_error = NULL WHERE id = $1 AND brief_id = $2', [shipmentId, briefId]);
  return { ok: true, shipment: await store.getShipment(db, briefId, shipmentId) };
}

module.exports = { shipToOf, preview, send, placeAmOrder, createShippitOrder, refreshTracking };
