'use strict';
// UGC gifting: Australian delivery only, like Tuesday's ambassador gifts (Brendan, 2026-11-02). Pure: no network, no database.
// Ported from Tuesday (brendanolver/wndrrtuesday src/lib/ambassadors/shipping/au-address.ts and shippit-order-mapper.ts), where these rules
// were checked against WNDRR's real Shippit and ApparelMagic data. The state and postcode checks are a plausibility check, not address
// validation: Shippit does the real check (`validate: true`). Messages never repeat the street, suburb or postcode.

const AU_STATES = ['NSW', 'VIC', 'QLD', 'SA', 'WA', 'TAS', 'NT', 'ACT'];

const STATE_NAMES = {
  'new south wales': 'NSW',
  victoria: 'VIC',
  queensland: 'QLD',
  'south australia': 'SA',
  'western australia': 'WA',
  tasmania: 'TAS',
  'northern territory': 'NT',
  'australian capital territory': 'ACT',
};

// Australia Post's postcode ranges by state. A border town whose postcode belongs to the state next door is refused and sent by hand.
const POSTCODE_RANGES = {
  NSW: [[1000, 2599], [2619, 2899], [2921, 2999]],
  ACT: [[200, 299], [2600, 2618], [2900, 2920]],
  VIC: [[3000, 3999], [8000, 8999]],
  QLD: [[4000, 4999], [9000, 9999]],
  SA: [[5000, 5999]],
  WA: [[6000, 6999]],
  TAS: [[7000, 7999]],
  NT: [[800, 999]],
};

const trim = (v) => (v == null ? '' : String(v).trim());
const isAustralia = (country) => /^(australia|au|aus)$/i.test(trim(country));

// The country a creator lives in, as it's saved (v3.0.7): "AU" or "Aus" is Australia, "NZ" or "Aotearoa" is New Zealand, blank is Australia
// (the column's default). Any other country is kept as written. Only Australian addresses are gifted automatically (auDeliveryProblems).
const COUNTRY_NAMES = {
  au: 'Australia', aus: 'Australia', australia: 'Australia',
  nz: 'New Zealand', nzl: 'New Zealand', 'new zealand': 'New Zealand', aotearoa: 'New Zealand', 'aotearoa new zealand': 'New Zealand',
};
function countryName(country) {
  const t = trim(country).replace(/\s+/g, ' ');
  if (!t) return 'Australia';
  return COUNTRY_NAMES[t.toLowerCase()] || t;
}

function auStateCode(state) {
  const t = trim(state).replace(/\.$/, '');
  const code = t.toUpperCase();
  if (AU_STATES.includes(code)) return code;
  return STATE_NAMES[t.toLowerCase()] || null;
}

// Why this address can't go through an automated step. Empty means it can.
function auDeliveryProblems(address) {
  const a = address || {};
  if (!isAustralia(a.country)) {
    return [`This parcel goes to ${trim(a.country) || 'an address with no country'}. Only Australian addresses are sent automatically: send this one by hand.`];
  }
  const problems = [];
  const state = auStateCode(a.state);
  if (!state) problems.push(`The delivery state isn't an Australian state (${AU_STATES.join(', ')}).`);
  const postcode = trim(a.postcode);
  if (!/^[0-9]{4}$/.test(postcode)) {
    problems.push("The delivery postcode isn't four digits.");
  } else if (state) {
    const n = Number(postcode);
    if (!POSTCODE_RANGES[state].some(([lo, hi]) => n >= lo && n <= hi)) problems.push(`The postcode isn't one of ${state}'s.`);
  }
  return problems;
}

// What else stops a parcel: a name, a street and suburb, and an email (Shippit needs one; its tracking emails go there).
function shipToProblems(shipTo, email) {
  const s = shipTo || {};
  const problems = [...auDeliveryProblems(s)];
  if (!trim(s.name)) problems.push("There's no recipient name.");
  if (!trim(s.address_line1) || !trim(s.suburb)) problems.push('The delivery address is incomplete.');
  if (!trim(email)) problems.push("The creator has no email address. Shippit needs one, and it's where the tracking emails go.");
  return problems;
}

// Satchel sizes WNDRR's online orders go in (Tuesday's OBSERVED_PARCEL_TIERS). Over 5 kg is packed by hand.
const PARCEL_SIZES = [
  { upToGrams: 500, name: 'Satchel 500g (A5)', cm: { length: 32.5, width: 20.5, depth: 3 } },
  { upToGrams: 1000, name: 'Satchel 1kg (A4)', cm: { length: 35, width: 28, depth: 4 } },
  { upToGrams: 2000, name: 'Satchel 2kg', cm: { length: 52, width: 38, depth: 4 } },
  { upToGrams: 3000, name: 'Satchel 3kg (A3)', cm: { length: 41, width: 32.5, depth: 9 } },
  { upToGrams: 5000, name: 'Satchel 5kg (A2)', cm: { length: 58, width: 43, depth: 8 } },
];
const MAX_AUTOMATIC_PARCEL_GRAMS = 5000;
// A product with no weight in ApparelMagic counts as 500 g a unit (Brendan, 2026-12-10, Tuesday v6.8.3), and the page says which ones.
const DEFAULT_PRODUCT_WEIGHT_GRAMS = 500;

const parcelSizeFor = (grams) => (grams > 0 ? PARCEL_SIZES.find((s) => grams <= s.upToGrams) || null : null);

// ApparelMagic's inventory `weight` is kilograms with no unit (Tuesday's am-weights.ts). 0 or blank is no weight.
function gramsFromAmWeight(value) {
  const text = trim(value);
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  const grams = Math.round(Number(text) * 1000);
  return grams > 0 ? grams : null;
}

// lines: [{ product_name, sku_alt, quantity, grams (null = unknown) }]. Returns { ok, grams, estimated[], problems[] }.
function parcelWeight(lines) {
  let grams = 0;
  const estimated = [];
  for (const l of lines) {
    const qty = Number(l.quantity) || 0;
    if (l.grams && l.grams > 0) grams += l.grams * qty;
    else {
      grams += DEFAULT_PRODUCT_WEIGHT_GRAMS * qty;
      estimated.push(`${l.product_name || l.sku_alt} (${l.sku_alt})`);
    }
  }
  if (grams > MAX_AUTOMATIC_PARCEL_GRAMS) {
    return { ok: false, grams, estimated, problems: [`This gift weighs ${(grams / 1000).toFixed(2)} kg. Parcels over 5 kg are packed by hand: raise the order and the parcel yourself.`] };
  }
  return { ok: true, grams, estimated, problems: [] };
}

module.exports = {
  AU_STATES, POSTCODE_RANGES, isAustralia, countryName, auStateCode, auDeliveryProblems, shipToProblems,
  PARCEL_SIZES, MAX_AUTOMATIC_PARCEL_GRAMS, DEFAULT_PRODUCT_WEIGHT_GRAMS, parcelSizeFor, gramsFromAmWeight, parcelWeight,
};
