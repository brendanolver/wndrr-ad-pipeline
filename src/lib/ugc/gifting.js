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
    product_id: p.id,
    image_url: p.image_url || null,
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
    stock_status: 'unchecked',
    stock_message: null,
  }));
  lines.filter((l) => !l.size).forEach((l) => warnings.push(`${l.product_name} has no size: it is looked up as a one-size product (${l.sku_alt}).`));

  // A check only blocks the step it matters to: SKUs and prices when ApparelMagic orders are live, the weight when Shippit is.
  // When a person raises them by hand, the same findings show as warnings and the parcel can still be recorded.
  const amIssue = (msg) => (amS.mode === 'live' ? problems : warnings).push(msg);
  if (amS.canRead) {
    const found = new Map();
    for (const alt of [...new Set(lines.map((l) => l.sku_alt))]) found.set(alt, await lookup(alt));
    const label = (l) => `${l.product_name}${l.size ? ` (${l.size})` : ''}`;
    lines.forEach((l) => {
      const f = found.get(l.sku_alt);
      if (!f || !f.ok) {
        l.stock_status = f && /isn't in ApparelMagic/.test(f.problem || '') ? 'not_found' : 'unknown';
        l.stock_message = l.stock_status === 'not_found' ? `${label(l)} isn't in ApparelMagic (${l.sku_alt}): choose another size or product.` : `Unable to check stock for ${label(l)}. ${f ? f.problem : ''}`.trim();
        return;
      }
      l.sku_id = f.sku_id;
      l.price = f.price;
      l.grams = f.grams;
      if (!f.price) amIssue(`${l.product_name} (${l.sku_alt}) has no price in ApparelMagic, so its gift order can't be priced like a PROMO order.`);
    });
    // Available stock in the warehouse gifts are picked from, read fresh, as Tuesday checks it while choosing and again just before ordering.
    // Lines of the same SKU count together. Unknown stock blocks the line like none: it is never sent unchecked.
    const known = lines.filter((l) => l.sku_id);
    if (known.length) {
      const stock = await am.checkStock(known, getOpts(opts.amGet));
      const want = new Map();
      known.forEach((l) => want.set(l.sku_id, (want.get(l.sku_id) || 0) + (Number(l.quantity) || 0)));
      known.forEach((l) => {
        const has = Object.prototype.hasOwnProperty.call(stock.available, l.sku_id);
        const n = has ? stock.available[l.sku_id] : null;
        l.available = n;
        if (n === null) {
          l.stock_status = 'unknown';
          l.stock_message = stock.unreachable && !has ? `Unable to check stock for ${label(l)}: ApparelMagic couldn't be asked just now.` : `Unable to check stock for ${label(l)}: ApparelMagic has no stock figure for it in warehouse ${am.WAREHOUSE_ID}.`;
        } else if (n <= 0) { l.stock_status = 'out_of_stock'; l.stock_message = `${label(l)} is out of stock.`; }
        else if (n < want.get(l.sku_id)) { l.stock_status = 'insufficient'; l.stock_message = `${label(l)}: only ${n} available, and the gift has ${want.get(l.sku_id)}.`; }
        else { l.stock_status = 'ok'; l.stock_message = null; }
      });
    }
    lines.filter((l) => l.stock_status !== 'ok' && l.stock_message).forEach((l) => problems.push(l.stock_message));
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
  const kg = (weight.grams / 1000).toFixed(2);
  const satchel = (parcelSizeFor(weight.grams) || {}).name || null;
  return {
    brief_id: briefId,
    stock_ok: lines.every((l) => l.stock_status === 'ok'),
    customer_po: customerPo,
    ship_to: shipTo,
    email: creator.email || null,
    lines,
    parcel: {
      grams: weight.grams, satchel, estimated: weight.estimated,
      // One short line for the page: the weight and the satchel, kept apart from anything that blocks the gift.
      note: weight.grams ? `${kg} kg${satchel ? ` · ${satchel}` : weight.grams > 5000 ? ' · over 5 kg, packed and booked by hand' : ''}${weight.estimated.length ? ' · weight partly estimated' : ''}` : null,
    },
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

// The page's key for one Send gift press (a random id it makes when the gift check opens). null when missing or malformed.
const cleanSendKey = (v) => (/^[A-Za-z0-9_-]{8,64}$/.test(trim(v)) ? trim(v) : null);

// The parcel one Send gift press made, if it made one: how the page finds out what happened after a timeout or a refresh, instead of sending again.
async function findAttempt(db, briefId, sendKey) {
  const key = cleanSendKey(sendKey);
  if (!key) return null;
  const row = (await db.query('SELECT id FROM ugc_shipments WHERE brief_id = $1 AND send_key = $2', [briefId, key])).rows[0];
  return row ? store.getShipment(db, briefId, row.id) : null;
}

async function send(db, briefId, { fingerprint, userId, pickPriority, cardMessage, stopAfterAm = false, sendKey, ...opts } = {}) {
  const amS = opts.amSettings || am.settings();
  const shS = opts.shippitSettings || shippit.settings();
  // The same press again (a double click, a retry after a timeout, a refresh that resent it): the parcel it already made, never a second one.
  const again = await findAttempt(db, briefId, sendKey);
  if (again) return { brief: await store.getBrief(db, briefId), shipment_id: again.id, replayed: true };
  // One gift per brief: a second parcel needs its own brief.
  const sent = (await db.query("SELECT customer_po FROM ugc_shipments WHERE brief_id = $1 AND status <> 'cancelled' LIMIT 1", [briefId])).rows[0];
  if (sent) throw new InputError(`An order for this brief already exists (parcel ${sent.customer_po}), so nothing new was sent. A second parcel needs its own brief.`, 409);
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
    shipment = await store.insertShipment(db, { briefId, customerPo: p.customer_po, shipTo: p.ship_to, lines: p.lines.map(({ stock_message: _m, stock_status: _s, ...l }) => l), grams: p.parcel.grams, pickPriority: priority, cardMessage: card, userId, sendKey: cleanSendKey(sendKey) });
  } catch (err) {
    if (err && err.code === '23505') {
      const raced = await findAttempt(db, briefId, sendKey);
      if (raced) return { brief: await store.getBrief(db, briefId), shipment_id: raced.id, replayed: true };
      throw new InputError('This gift is already being sent. Refresh the page.', 409);
    }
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
      last_error: `ApparelMagic order ${result.order_id} was created, but it couldn't be confirmed as right: ${check.problems.join(' ')} Check it in ApparelMagic before it's picked. The Shippit parcel wasn't made: once the order is right in ApparelMagic, press Check order on this parcel, then create the Shippit order.`,
    }, userId, { event: `ApparelMagic order ${result.order_id} created for ${po}, but it needs checking before it's picked.` });
  }
  await store.updateShipment(db, briefId, shipmentId, { status: 'am_ordered', am_order_id: result.order_id, last_error: null }, userId,
    { event: `ApparelMagic order ${result.order_id} created for ${po} under ${amS.customerName} (${am.PICK_PRIORITY_LABELS[priority]}), and checked: 100% discount, $0, ${am.REQUIRED_CREDIT_STATUS}.` });
  await db.query('UPDATE ugc_shipments SET ordered_at = COALESCE(ordered_at, now()), am_order_confirmed_at = now(), am_order_date = COALESCE($3::date, (now() AT TIME ZONE \'Australia/Melbourne\')::date) WHERE id = $1 AND brief_id = $2',
    [shipmentId, briefId, amDay(back.order.date)]);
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
  if (!s.am_order_confirmed_at) throw new InputError(`ApparelMagic hasn't confirmed order ${s.am_order_id} yet. Check the order first: the Shippit order is only made for an order ApparelMagic has.`, 409);
  if (s.tracking_number) throw new InputError('This parcel already has a tracking number.', 409);
  if (!['am_ordered', 'draft'].includes(s.status)) throw new InputError('This parcel needs checking before a Shippit order is made.', 409);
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
    { event: `Shippit order "${ref}" created for ${s.customer_po} (tracking ${result.tracking_number}). It's in Shippit's New Orders, where the warehouse confirms it and prints the label.` });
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

// ---------- confirming an order, and what a person can do after an unclear answer ----------
// ApparelMagic writes an order's date as MM/DD/YYYY (as date_due reads back) or YYYY-MM-DD. null when it is neither.
function amDay(v) {
  const t = trim(v);
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(t);
  return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : null;
}

// An ApparelMagic order number for a parcel, checked against ApparelMagic itself (read-only): the order must exist and be WNDRR UGC's.
// Confirmed: the parcel is Ordered, with ApparelMagic's date for it. ApparelMagic unreachable: the number is kept and the parcel shows
// "Checking order" until a check passes. No such order, or another customer's: refused, and nothing changes.
// Returns { state: 'confirmed' | 'unchecked' }.
async function verifyAmOrder(db, briefId, shipmentId, orderId, { userId, amSettings, amGet } = {}) {
  const amS = amSettings || am.settings();
  const s = await store.getShipment(db, briefId, shipmentId);
  const oid = trim(orderId);
  if (!/^\d{1,40}$/.test(oid)) throw new InputError('The ApparelMagic order number is digits only.');
  if (s.status === 'cancelled') throw new InputError('This parcel is cancelled.', 409);
  if (s.am_order_confirmed_at && trim(s.am_order_id) !== oid) throw new InputError(`ApparelMagic already confirmed order ${s.am_order_id} for this parcel, so it can't be swapped here.`, 409);
  const other = (await db.query('SELECT customer_po FROM ugc_shipments WHERE am_order_id = $1 AND id <> $2', [oid, shipmentId])).rows[0];
  if (other) throw new InputError(`ApparelMagic order ${oid} is already on parcel ${other.customer_po}.`, 409);
  const keep = async (why) => {
    await db.query(`UPDATE ugc_shipments SET am_order_id = $3, last_error = $4, updated_at = now() WHERE id = $1 AND brief_id = $2`, [shipmentId, briefId, oid, why]);
    const brief = await store.getBrief(db, briefId);
    await store.logEvent(db, { briefId, creatorId: brief.creator_id, kind: 'shipment', message: `ApparelMagic order ${oid} typed on parcel ${s.customer_po}, not checked yet.`, userId });
    return { state: 'unchecked' };
  };
  if (!amS.canRead) return keep(`ApparelMagic isn't connected here, so order ${oid} couldn't be checked. It shows as "Checking order" until it is.`);
  const back = await am.readBackOrder(oid, getOpts(amGet));
  if (!back.ok && back.kind === 'not_found') throw new InputError(`ApparelMagic has no order ${oid}. Check the number.`);
  if (!back.ok) return keep(`Couldn't check order ${oid} in ApparelMagic just now. Check again in a minute.`);
  const o = back.order;
  const customer = trim(o.customer_id);
  if (customer && customer !== trim(amS.customerId)) throw new InputError(`ApparelMagic order ${oid} is under customer ${customer}, not ${amS.customerName} (${amS.customerId}). Check the number.`);
  if (!customer) return keep(`ApparelMagic's copy of order ${oid} doesn't say whose it is, so it couldn't be confirmed. Check it in ApparelMagic.`);
  const day = amDay(o.date);
  const poNote = trim(o.customer_po).toUpperCase() !== trim(s.customer_po).toUpperCase() ? ` Its Customer PO is "${trim(o.customer_po) || 'empty'}", not ${s.customer_po}.` : '';
  // Old values on the right-hand side: a parcel that was waiting on its ApparelMagic order becomes Ordered (or In Shippit, with a tracking number).
  await db.query(
    `UPDATE ugc_shipments SET am_order_id = $3, am_order_confirmed_at = now(), am_order_date = $4::date, ordered_at = COALESCE(ordered_at, now()),
            status = CASE WHEN status = 'draft' OR (status = 'needs_attention' AND am_order_confirmed_at IS NULL)
                          THEN CASE WHEN tracking_number IS NOT NULL THEN 'shippit_created' ELSE 'am_ordered' END ELSE status END,
            last_error = NULL, po_checked_none_at = NULL, updated_at = now()
      WHERE id = $1 AND brief_id = $2`, [shipmentId, briefId, oid, day]);
  const brief = await store.getBrief(db, briefId);
  await store.logEvent(db, { briefId, creatorId: brief.creator_id, kind: 'shipment', message: `ApparelMagic order ${oid} confirmed for parcel ${s.customer_po}: it exists under ${amS.customerName}${day ? `, dated ${day}` : ''}.${poNote}`, userId });
  await store.advanceStatus(db, briefId, 'gifting', userId);
  return { state: 'confirmed' };
}

// "Check again" for a parcel whose ApparelMagic order isn't confirmed: its typed number is checked, or ApparelMagic is searched for its Customer PO.
// One order found: confirmed and attached. None (cleanly): noted, so a person can free the parcel to order again. Read-only in ApparelMagic.
// Returns { state: 'confirmed' | 'unchecked' | 'several' | 'none' | 'unreachable' }.
async function checkOrder(db, briefId, shipmentId, { userId, amSettings, amGet } = {}) {
  const amS = amSettings || am.settings();
  const s = await store.getShipment(db, briefId, shipmentId);
  if (s.am_order_confirmed_at) return { state: 'confirmed' };
  if (s.am_order_id) return verifyAmOrder(db, briefId, shipmentId, s.am_order_id, { userId, amSettings: amS, amGet });
  if (!amS.canRead) throw new InputError("ApparelMagic isn't connected here, so it can't be searched.", 409);
  const found = await am.findOrdersByPo(amS.customerId, s.customer_po, getOpts(amGet));
  if (!found.ok) {
    await db.query('UPDATE ugc_shipments SET last_error = $3 WHERE id = $1 AND brief_id = $2', [shipmentId, briefId, `Couldn't look for Customer PO ${s.customer_po} just now: ${found.why} Try again in a minute.`]);
    return { state: 'unreachable' };
  }
  if (found.orders.length === 1) return verifyAmOrder(db, briefId, shipmentId, found.orders[0].order_id, { userId, amSettings: amS, amGet });
  if (found.orders.length > 1) {
    await db.query("UPDATE ugc_shipments SET status = 'needs_attention', last_error = $3, updated_at = now() WHERE id = $1 AND brief_id = $2",
      [shipmentId, briefId, `ApparelMagic has ${found.orders.length} orders with Customer PO ${s.customer_po} (${found.orders.map((o) => o.order_id).join(', ')}). Check which one is this gift's, then type its number here.`]);
    return { state: 'several' };
  }
  // None. updated_at is left as it is: it marks when the order was last being sent, which freeing the parcel is measured from.
  if (s.status === 'needs_attention') {
    await db.query('UPDATE ugc_shipments SET po_checked_none_at = now(), last_error = $3 WHERE id = $1 AND brief_id = $2',
      [shipmentId, briefId, `ApparelMagic has no order with Customer PO ${s.customer_po}. If nothing was ordered, you can place the order again.`]);
  }
  return { state: 'none' };
}

// After an unclear ApparelMagic answer: frees the parcel to be ordered again, only when a search a minute or more after the attempt found no
// order with its Customer PO, in the last 15 minutes (the attempt's own call times out after 30 seconds). A person presses it; it is logged.
async function releaseParcel(db, briefId, shipmentId, { userId } = {}) {
  const s = await store.getShipment(db, briefId, shipmentId);
  const r = await db.query(
    `UPDATE ugc_shipments SET status = 'draft', last_error = NULL, po_checked_none_at = NULL, updated_at = now()
      WHERE id = $1 AND brief_id = $2 AND status = 'needs_attention' AND am_order_id IS NULL AND tracking_number IS NULL
        AND po_checked_none_at IS NOT NULL AND po_checked_none_at > now() - interval '15 minutes' AND po_checked_none_at >= updated_at + interval '60 seconds'`,
    [shipmentId, briefId]);
  if (!r.rowCount) throw new InputError('Check ApparelMagic again first: the parcel can be ordered again only after a fresh search finds no order with its Customer PO.', 409);
  const brief = await store.getBrief(db, briefId);
  await store.logEvent(db, { briefId, creatorId: brief.creator_id, kind: 'shipment', message: `ApparelMagic has no order with Customer PO ${s.customer_po}, so parcel ${s.customer_po} was freed to be ordered again.`, userId });
  return store.getShipment(db, briefId, shipmentId);
}

// After an unclear Shippit answer (Shippit can't be searched by reference): a person looked in Shippit and the order isn't there, so the Shippit
// step may run again. Only for a confirmed ApparelMagic order with no tracking number, at least two minutes after the attempt.
async function releaseShipping(db, briefId, shipmentId, { userId } = {}) {
  const s = await store.getShipment(db, briefId, shipmentId);
  const r = await db.query(
    `UPDATE ugc_shipments SET status = 'am_ordered', last_error = NULL, updated_at = now()
      WHERE id = $1 AND brief_id = $2 AND status = 'needs_attention' AND am_order_confirmed_at IS NOT NULL AND tracking_number IS NULL
        AND updated_at < now() - interval '2 minutes'`,
    [shipmentId, briefId]);
  if (!r.rowCount) throw new InputError('Wait a couple of minutes after the last attempt, and look in Shippit first.', 409);
  const brief = await store.getBrief(db, briefId);
  await store.logEvent(db, { briefId, creatorId: brief.creator_id, kind: 'shipment', message: `"${shippit.shippitReference(s.am_order_id)}" isn't in Shippit, so the Shippit order for ${s.customer_po} can be made again.`, userId });
  return store.getShipment(db, briefId, shipmentId);
}

// "Record by hand": what a person knows about a parcel, as evidence. The status follows the evidence and is never picked from a list:
// a confirmed ApparelMagic order is Ordered, a tracking number on it is In Shippit, a dispatch date is Shipped, a delivery date is Delivered.
// An order number is checked against ApparelMagic first (verifyAmOrder). Dates can't be in the future.
const HAND_FIELDS = ['tracking_number', 'tracking_url', 'shipped_on', 'expected_delivery_on', 'delivered_on'];
async function recordByHand(db, briefId, shipmentId, input, { userId, amSettings, amGet, today = melbourneToday() } = {}) {
  const body = input || {};
  let s = await store.getShipment(db, briefId, shipmentId);
  if (Object.prototype.hasOwnProperty.call(body, 'am_order_id')) {
    const want = trim(body.am_order_id);
    if (want !== trim(s.am_order_id)) {
      if (!want) {
        if (s.am_order_confirmed_at) throw new InputError(`ApparelMagic confirmed order ${s.am_order_id} for this parcel, so it stays. Cancel the parcel instead if it's wrong.`, 409);
        await db.query('UPDATE ugc_shipments SET am_order_id = NULL, last_error = NULL, updated_at = now() WHERE id = $1 AND brief_id = $2', [shipmentId, briefId]);
      } else {
        await verifyAmOrder(db, briefId, shipmentId, want, { userId, amSettings, amGet });
      }
      s = await store.getShipment(db, briefId, shipmentId);
    }
  }
  const data = {};
  HAND_FIELDS.forEach((k) => { if (Object.prototype.hasOwnProperty.call(body, k)) data[k] = body[k]; });
  ['shipped_on', 'delivered_on'].forEach((k) => {
    if (trim(data[k]) && trim(data[k]).slice(0, 10) > today) throw new InputError(`${k === 'shipped_on' ? 'The dispatch date' : 'The delivery date'} can't be in the future.`);
  });
  const next = { ...s, ...Object.fromEntries(Object.entries(data).map(([k, v]) => [k, trim(v) || null])) };
  const uncancel = body.cancelled === false || body.cancelled === 'false';
  let status;
  if (body.cancelled === true || body.cancelled === 'true' || (s.status === 'cancelled' && !uncancel)) status = 'cancelled';
  else if (next.delivered_on) status = 'delivered';
  else if (next.shipped_on) status = 'in_transit';
  else if (s.status === 'needs_attention' && (!s.am_order_confirmed_at || !next.tracking_number)) status = 'needs_attention';
  else if (s.am_order_confirmed_at) status = next.tracking_number ? 'shippit_created' : 'am_ordered';
  else status = 'draft';
  return store.updateShipment(db, briefId, shipmentId, { ...data, status }, userId);
}

module.exports = { shipToOf, preview, send, findAttempt, placeAmOrder, createShippitOrder, refreshTracking, verifyAmOrder, checkOrder, releaseParcel, releaseShipping, recordByHand, amDay, cleanSendKey };
