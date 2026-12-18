'use strict';
// Shippit's parcel states in plain words (the same list and wording as Tuesday's ambassador gifts: wndrrtuesday
// src/lib/ambassadors/shipping/shippit-states.ts). Pure, shared by lib/ugc/shippit.js (reading tracking) and lib/ugc/job.js (a job's timeline and flags).

const LABELS = {
  processing: 'Processing in Shippit',
  order_placed: 'In Shippit, waiting for the warehouse',
  despatch_in_progress: 'Being packed',
  ready_for_pickup: 'Label printed, waiting for the courier',
  pickup_failed: 'Pickup failed',
  invalidated: 'Courier booking invalidated',
  cancelled: 'Cancelled in Shippit',
  in_transit: 'In transit',
  untrackable: 'Label only, no tracking',
  with_customs: 'With customs',
  customs_awaiting_paym: 'Customs: duties to pay',
  customs_failed: 'Customs: not cleared',
  customs_on_hold: 'Customs: on hold',
  with_driver: 'Out for delivery',
  delivery_attempted: 'Delivery attempted',
  delivery_failed: 'Delivery failed',
  insufficient_address: 'Address not found',
  awaiting_collection: 'Waiting at a collection point',
  await_collection: 'Waiting at a collection point',
  completed: 'Delivered',
  delivered: 'Delivered',
  partially_completed: 'Partly delivered',
  parcel_completed: 'Delivered',
  lost: 'Lost',
  damaged: 'Damaged',
  returned_to_sender: 'Returned to sender',
  return_requested: 'Return requested',
  awaiting_drop_off: 'Return: awaiting drop-off',
  return_booked: 'Return booked',
  return_booking_failed: 'Return booking failed',
};

// Before the courier has the parcel: none of these is evidence that it has shipped.
const NOT_YET_SHIPPED = new Set(['processing', 'order_placed', 'despatch_in_progress', 'ready_for_pickup', 'pickup_failed', 'invalidated', 'cancelled', 'untrackable']);
// Something is wrong with the parcel and a person should look (Tuesday's "delivery exception" states).
const PROBLEMS = new Set([
  'pickup_failed', 'invalidated', 'cancelled', 'customs_awaiting_paym', 'customs_failed', 'customs_on_hold', 'delivery_attempted', 'delivery_failed',
  'insufficient_address', 'awaiting_collection', 'await_collection', 'lost', 'damaged', 'returned_to_sender', 'return_requested', 'awaiting_drop_off',
  'return_booked', 'return_booking_failed',
]);
const DELIVERED = new Set(['completed', 'delivered', 'parcel_completed']);

const ALIASES = { ready_for_pick_up: 'ready_for_pickup', packing_order: 'despatch_in_progress', booked_for_delivery: 'ready_for_pickup', customs_awaiting_payment: 'customs_awaiting_paym' };

// "Ready For Pick Up", "in-transit" and "IN_TRANSIT" all become the same key.
function normalise(state) {
  const k = String(state || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  return ALIASES[k] || k;
}
const labelOf = (state) => {
  const k = normalise(state);
  return LABELS[k] || (k ? k.replace(/_/g, ' ') : '');
};
const hasShipped = (state) => {
  const k = normalise(state);
  return Boolean(k) && Boolean(LABELS[k]) && !NOT_YET_SHIPPED.has(k);
};
const isProblem = (state) => PROBLEMS.has(normalise(state));
const isDelivered = (state) => DELIVERED.has(normalise(state));
// Whether Shippit's tracking shows the label exists: printed and waiting for the courier, or already with it. The app never makes a label
// itself (the warehouse confirms the order in Shippit and prints it there), so this is the only evidence it has one.
const LABEL_PRINTED = new Set(['ready_for_pickup', 'untrackable']);
const labelPrinted = (state) => LABEL_PRINTED.has(normalise(state)) || hasShipped(state);

module.exports = { LABELS, NOT_YET_SHIPPED, PROBLEMS, normalise, labelOf, hasShipped, isProblem, isDelivered, labelPrinted };
