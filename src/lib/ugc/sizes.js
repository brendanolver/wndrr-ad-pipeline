'use strict';
// Which of a creator's saved sizes fits a product, the way Tuesday's Ambassador Portal suggests an ambassador's usual size
// (wndrrtuesday src/lib/ambassadors/sizes/size-groups.ts and usual-sizes.ts). Pure: no database, no ApparelMagic.
//
// A creator has three saved sizes: top_size (tees, shirts, hoodies, jackets), bottom_alpha_size (S/M/L bottoms) and bottom_waist_size (28, 30, 32...).
// What a product is comes from the format of its sizes first (waist numbers are always a waist size), then the words in its name, then its
// category. A size is only ever matched exactly ("L" is "Large" and "2XL" is "XXL", but "M" never stands in for "L"), and nothing is suggested
// for one-size products, accessories, or anything the rules can't place.

const trim = (v) => (v == null ? '' : String(v).trim());
const squash = (v) => trim(v).toUpperCase().replace(/\s+/g, ' ');

const LETTER = {
  XXS: 'XXS', '2XS': 'XXS', XS: 'XS', 'X-SMALL': 'XS', XSMALL: 'XS', 'EXTRA SMALL': 'XS', S: 'S', SM: 'S', SMALL: 'S', M: 'M', MED: 'M', MEDIUM: 'M',
  L: 'L', LG: 'L', LARGE: 'L', XL: 'XL', 'X-LARGE': 'XL', XLARGE: 'XL', 'EXTRA LARGE': 'XL', XXL: 'XXL', '2XL': 'XXL', 'XX-LARGE': 'XXL',
  XXXL: 'XXXL', '3XL': 'XXXL', XXXXL: '4XL', '4XL': '4XL', '5XL': '5XL',
};
const ONE_SIZE = new Set(['OS', 'O/S', 'ONE SIZE', 'ONESIZE', 'ONE-SIZE', 'OSFA', 'FREE SIZE']);
const WAIST = /^W?\s?(\d{2})(?:\.5)?(?:\s?[RSL])?$/;

function systemOf(size) {
  const s = squash(size);
  if (!s) return 'other';
  if (ONE_SIZE.has(s)) return 'one_size';
  if (LETTER[s]) return 'letter';
  const w = WAIST.exec(s);
  if (w && Number(w[1]) >= 24 && Number(w[1]) <= 48) return 'waist';
  return 'other';
}

// One spelling per size, for comparing: "Large" = "L", "2XL" = "XXL", "W32" = "32".
function canonicalSize(size) {
  const s = squash(size);
  if (!s) return '';
  if (LETTER[s]) return LETTER[s];
  if (ONE_SIZE.has(s)) return 'OS';
  const w = WAIST.exec(s);
  if (w && systemOf(s) === 'waist') return w[1];
  return s;
}

// The size on offer that IS this size, however each is written, or null. Never a near miss.
function matchSize(wanted, offered) {
  const key = canonicalSize(wanted);
  if (!key) return null;
  return (offered || []).find((o) => canonicalSize(o) === key) || null;
}

function systemOfSizes(sizes) {
  const counts = new Map();
  (sizes || []).forEach((s) => { const k = systemOf(s); counts.set(k, (counts.get(k) || 0) + 1); });
  const ranked = [...counts.entries()].filter(([k]) => k !== 'one_size' && k !== 'other').sort((a, b) => b[1] - a[1]);
  if (ranked.length) return ranked[0][0];
  if (counts.has('one_size')) return 'one_size';
  return 'other';
}

const NO_SIZE = /\b(accessor(y|ies)|caps?|beanies?|hats?|bucket hat|bags?|totes?|socks?|stickers?|gwp|gift card|towels?|keyrings?|key ?chains?|bottles?|umbrellas?|wallets?|belts?|sunglasses|lanyards?|patch(es)?|posters?|candles?|mugs?)\b/;
const BOTTOM = /\b(pants?|trackpants?|track ?pants?|trackies|sweatpants?|shorts?|boardshorts?|boardies|jeans?|joggers?|trousers?|chinos?|cargo pants?|cargos|leggings?|skirts?|bottoms?)\b/;
const HOODIE = /\b(hood(ie|y|ies|ed)?s?|sweat ?shirts?|sweats|crews?|crew ?necks?|fleeces?|pull ?overs?|quarter ?zips?|1\/4 ?zips?|half ?zips?)\b/;
const TOP = /\b(tees?|t-shirts?|tshirts?|shirts?|over ?shirts?|polos?|singlets?|tanks?|tank tops?|tops?|jerseys?|knits?|knitwear|cardigans?|jackets?|coats?|vests?|gilets?|puffers?|spray ?jackets?|windbreakers?|long ?sleeves?|longsleeves?|l\/s|s\/s|crops?|outerwear|blazers?)\b/;
const words = (v) => trim(v).toLowerCase().replace(/short[- ]sleeves?|long[- ]sleeves?/g, 'sleeve').replace(/_+/g, ' ');
// Order matters: "Sweat Short" is a bottom, "Track Jacket" a top, "Hooded Jacket" a hoodie.
function kindOf(text) {
  const t = words(text);
  if (!t) return null;
  if (BOTTOM.test(t)) return 'bottom';
  if (HOODIE.test(t)) return 'hoodie';
  if (TOP.test(t)) return 'top';
  if (NO_SIZE.test(t)) return 'none';
  return null;
}

// Which saved size a product uses: 'top' | 'bottom' | 'waist', or null when none applies.
function sizeGroupOf({ name, category, sizes }) {
  const system = systemOfSizes(sizes);
  if (system === 'one_size') return null;
  const fromName = kindOf(name);
  const fromCategory = kindOf(category);
  if (fromCategory === 'none' || (fromName === 'none' && fromCategory === null)) return null;
  const kind = fromName && fromName !== 'none' ? fromName : fromCategory;
  if (system === 'waist') return kind === null || kind === 'bottom' ? 'waist' : null;
  if (system !== 'letter') return null;
  if (kind === 'bottom') return 'bottom';
  if (kind === 'hoodie' || kind === 'top') return 'top';
  return null;
}

const GROUP_FIELD = { top: 'top_size', bottom: 'bottom_alpha_size', waist: 'bottom_waist_size' };
const GROUP_LABEL = { top: 'top', bottom: 'bottom', waist: 'waist' };

// The creator's usual size for a product: { group, label, saved, size }.
//   saved: what is on their profile for that group ('' when nothing is saved); size: the product's own spelling of it, or null when the product
//   isn't made in it. group null = no saved size applies (one size, an accessory, or a product the rules can't place).
function usualSizeFor(product, creator) {
  const group = sizeGroupOf(product || {});
  if (!group) return { group: null, label: null, saved: '', size: null };
  const saved = trim(creator && creator[GROUP_FIELD[group]]);
  return { group, label: GROUP_LABEL[group], saved, size: saved ? matchSize(saved, product.sizes) : null };
}

module.exports = { canonicalSize, matchSize, systemOf, systemOfSizes, sizeGroupOf, usualSizeFor, GROUP_FIELD };
