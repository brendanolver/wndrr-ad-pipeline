// v2.4.8: swapping a Creative Playbook concept on a product (src/routes/dropProductPlans.js, Settings › Creative Playbook).
// (WNDRR, 10 Dec 2026: some of the automatic concepts don't suit a product, eg a shirt or shorts; "for shorts … we will never do a
// rug drop, instead a faceless try on, for shirts again will never do it, usually do a styling GRWM".)
//
// Two ways in:
//   * a rule, per product type: on SHORTS, Rug Drop -> Faceless Try On. A product of that type gets the replacement in the place
//     the Playbook concept would have had; the Playbook concept is never added to it.
//   * the Swap button on one product's concept: another Playbook concept, or a new one typed in.
const { PRODUCT_TYPES } = require('./aiMeta');

const cleanType = (t) => String(t == null ? '' : t).replace(/_/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase().slice(0, 60);
const validType = (t) => PRODUCT_TYPES.includes(cleanType(t));

// The concepts a product's plan gets, in the Playbook's order, with the rules applied.
//   candidates  the active Playbook concepts, best (rank 1) first: { id, name, ... }
//   byId        every Playbook concept, active or not (a replacement can be Inactive, so it's only ever used as a swap)
//   rules       Map: Playbook concept id -> replacement id, for this product's type
//   used        ids already on the product: its concepts, and the ones they were swapped in for
//   need        how many to add
// -> [{ pw, inPlaceOf }] where inPlaceOf is the Playbook concept it replaced (null when it wasn't swapped).
// A concept whose replacement is already on the product is left out, and the next concept on the list takes its turn.
function pickConcepts({ candidates, byId, rules, used, need }) {
  const taken = new Set(used || []);
  const out = [];
  for (const c of candidates || []) {
    if (out.length >= need) break;
    if (taken.has(c.id)) continue;
    taken.add(c.id);
    const toId = rules && rules.get(c.id);
    if (toId == null) { out.push({ pw: c, inPlaceOf: null }); continue; }
    const to = byId && byId.get(toId);
    if (!to || taken.has(to.id)) continue;
    taken.add(to.id);
    out.push({ pw: to, inPlaceOf: c });
  }
  return out;
}

// What a slot changes to when it's swapped. slot: { concept_name, proven_winner_id, in_place_of_pw_id, swapped_from };
// target: { pw } (a Playbook concept) or { name, format } (a new one). It keeps the place of the Playbook concept it first had,
// and remembers that concept's name ("instead of Rug Drop"). Swapping back to that concept clears both.
function swapFields(slot, target) {
  const original = slot.in_place_of_pw_id || slot.proven_winner_id || null;
  const originalName = slot.swapped_from || slot.concept_name || null;
  const pw = target.pw || null;
  const back = Boolean(pw && original && pw.id === original);
  return {
    concept_name: pw ? pw.name : target.name,
    source: pw ? 'proven' : 'new',
    proven_winner_id: pw ? pw.id : null,
    default_format: pw ? pw.default_format : target.format,
    default_classification: pw ? pw.default_classification : 'new_experimental',
    in_place_of_pw_id: back ? null : original,
    swapped_from: back ? null : originalName,
  };
}

// Why a concept can't be swapped (null = it can). It can until it has been filmed, and never once editing, an ad or AI ads have been
// made from it. slot: the asset_* and shoot_status columns of SLOT_FOR_SWAP (routes/dropProductPlans.js).
function whyNotSwap(slot, preProductionStatuses) {
  if (!slot.asset_id) return null;
  if (slot.asset_archived_at) return 'That concept has been archived, so it can\'t be swapped.';
  if (slot.shoot_status === 'shot') return 'It has already been filmed, so it stays.';
  if (slot.asset_has_ai_ads) return 'AI ads have already been made for it, so it stays.';
  const status = slot.asset_status;
  if (slot.asset_edited || !(preProductionStatuses.includes(status) || status === 'filming')) return 'It\'s already in editing or further along, so it stays.';
  return null;
}

module.exports = { PRODUCT_TYPES, cleanType, validType, pickConcepts, swapFields, whyNotSwap };
