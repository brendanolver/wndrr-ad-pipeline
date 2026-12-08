// v2.4.1: zoomed-in Concrete Drops (WNDRR, 9 Dec 2026). Shez sometimes films a concrete drop "zoomed in": the drops, then close-ups of the
// details (logo, waistband, pockets, a hand showing them), then the pieces together. How often, by product type (the team's own numbers):
//   bottoms and sets: every time · outerwear: 3 in 5 · hoodies: 1 in 5 · tees (and other tops): 1 in 5
// 5 videos -> exactly that many of the 5; 1 video -> zoomed in with that chance. The app decides when the ads are asked for (brief.cloud.zoom);
// the video maker makes those videos from the close-up clips, and makes normal ones if the footage has no close-ups. Pure, unit tested.

const ZOOM_CONCEPT = /\bconcrete\b/i; // "Concrete Drop" (the Concrete Flatlay still image has no videos)
const OUT_OF = 5;
const SHARE = { bottoms: 5, outerwear: 3, hoodies: 1, tees: 1 }; // of every 5

const BOTTOMS = /\b(?:\w*SHORTS?|\w*PANTS?|TRACKIES?|JOGGERS?|CARGOS?|JEANS?|DENIM|BOTTOMS?|SKIRTS?|SKORTS?|SETS?|MATCHING)\b/;
const OUTERWEAR = /\b(?:JACKETS?|COATS?|PUFFERS?|VESTS?|GILETS?|WINDBREAKERS?|SPRAY|ANORAKS?|BOMBERS?|PARKAS?|SHACKETS?|OVERSHIRTS?|OUTERWEAR)\b/;
const TEES = /\b(?:TEES?|T-?SHIRTS?|SHIRTS?|POLOS?|TANKS?|SINGLETS?|MUSCLE|TOPS?|JERSEYS?)\b/;
const HOODIES = /\b(?:HOOD(?:IE|Y)?S?|HOODED|CREW\s*NECKS?|CREWS?|SWEATS?|SWEATSHIRTS?|JUMPERS?|ZIP\s*UPS?|QUARTER\s*ZIPS?|KNITS?|FLEECES?)\b/;

// "BOX FIT TEES" / "HALO TRACKSHORT" / "PUFFER JACKET" -> 'tees' / 'bottoms' / 'outerwear'; null when it says nothing.
// The LAST garment word decides ("TOP DOG HOODIE" is a hoodie, "TRACK JACKET" a jacket, "HOODIE SET" a set).
const GROUPS = [['bottoms', BOTTOMS], ['outerwear', OUTERWEAR], ['tees', TEES], ['hoodies', HOODIES]];
function groupOf(text) {
  const s = ` ${String(text || '').toUpperCase().replace(/SHORT[\s-]*SLEEVED?S?/g, ' ').replace(/[^A-Z0-9-]+/g, ' ')} `;
  let best = null;
  GROUPS.forEach(([group, re]) => {
    const all = new RegExp(re.source, 'g');
    let m;
    while ((m = all.exec(s))) {
      const end = m.index + m[0].length;
      if (!best || end > best.end) best = { group, end };
    }
  });
  return best ? best.group : null;
}

// The stock system's category first ("SHORTS"), then the app's own category, then the product's name. Unknown counts as a top (1 in 5).
function productGroup({ category, appCategory, productName } = {}) {
  return groupOf(category) || groupOf(appCategory) || groupOf(productName) || 'tees';
}

// How many of this job's videos are zoomed in. null when the rule isn't for this concept.
function zoomFor({ conceptName, category, appCategory, productName, videos = OUT_OF, random = Math.random } = {}) {
  if (!ZOOM_CONCEPT.test(String(conceptName || ''))) return null;
  const group = productGroup({ category, appCategory, productName });
  const share = SHARE[group];
  const n = Math.max(1, Math.min(OUT_OF, Math.round(Number(videos) || OUT_OF)));
  const exact = (n * share) / OUT_OF;
  const whole = Math.floor(exact);
  const zoomed = whole + (random() < exact - whole ? 1 : 0);
  return { group, zoomed, videos: n, share: `${share} in ${OUT_OF}` };
}

module.exports = { ZOOM_CONCEPT, SHARE, OUT_OF, groupOf, productGroup, zoomFor };
