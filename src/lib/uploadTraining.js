// v3.1.1: everything the team has taught the AI on Upcoming Drops, for the ads made on the AI Ads Builder page (WNDRR, 29 Dec 2026: "all the
// training we did in the upcoming drops, needs to be the same as the AI ads builder ... has that come through to the AI ads builder section?").
//
// With an edit style picked, those ads already had its edit template and the lessons. What didn't come through, because there's no drop or product
// behind an upload to look it up from:
//   - the product's type, so a tee was edited like the hoodie example instead of the tee one (concept_template_examples)
//   - the font the team edits that style in, the zoomed-in rule for Concrete, the hooks of the best-selling past ads
// And with "Let the AI pick" none of it did: no style, so no template, no example ad, only the lessons for every ad.
//
// trainingFor gives the lot for a style. "Let the AI pick" sends the video maker the list of styles (styleChoices); once it has looked at the clips
// it asks for the training of the one they were filmed for (POST /api/ai-builder/machine/jobs/:id/style -> pickedFor), and the ad is made, and made
// again later, as if that style had been picked on the page.
const apparelmagic = require('./apparelmagic');
const aiLessons = require('./aiLessons');
const conceptTemplates = require('./conceptTemplates');
const cu = require('./clipUploads');
const hookFonts = require('./hookFonts');
const provenHooks = require('./provenHooks');
const zoomedDrops = require('./zoomedDrops');
const { cleanType } = require('./conceptSwaps');

const CATALOGUE_WAIT_MS = 4000;
const oneLine = (s, n = 400) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);

// ---------- What kind of product it is, from the name typed ----------
// The team's Product Types (lib/aiMeta.js PRODUCT_TYPES) by the words they go by. The last one in the name decides ("HOODED WORK JACKET" is outerwear).
const WORDS = [
  ['BOX FIT TEES', /\bBOX(?:Y)?\s*FIT\b(?=.*\b(?:TEES?|T\s?SHIRTS?)\b)/],
  ['HEAVY WEIGHT TEES', /\bHEAVY\s*WEIGHT\b(?=.*\b(?:TEES?|T\s?SHIRTS?)\b)/],
  ['BASE FIT TEES', /\bBASE\s*FIT\b(?=.*\b(?:TEES?|T\s?SHIRTS?)\b)/],
  ['CUSTOM FIT TEES', /\bCUSTOM\s*FIT\b(?=.*\b(?:TEES?|T\s?SHIRTS?)\b)/],
  ['VINTAGE FIT TEES', /\bVINTAGE\b(?=.*\b(?:TEES?|T\s?SHIRTS?)\b)/],
  ['CLUB TEES', /\bCLUB\s*TEES?\b/],
];
const GARMENTS = [
  ['REGULAR FIT TEES', /\b(?:TEES?|T\s?SHIRTS?)\b/],
  ['L/S TOPS', /\b(?:L\s?S|LONG\s*SLEEVED?)(?:\s+(?:TOPS?|TEES?|T\s?SHIRTS?))?\b/],
  ['MUSCLE TOPS', /\b(?:MUSCLES?(?:\s+(?:TOPS?|TEES?))?|TANKS?|SINGLETS?)\b/],
  ['SPORTS JERSEYS', /\bJERSEYS?\b/],
  ['SHORTS', /\b(?:\w*SHORTS?|BOARDIES)\b/],
  ['TRACKPANTS', /\b(?:TRACK\s*PANTS?|TRACKIES?|JOGGERS?|SWEAT\s*PANTS?)\b/],
  ['PANTS', /\b(?:PANTS?|JEANS?|DENIM|CARGOS?|CHINOS?|TROUSERS?)\b/],
  ['OUTERWEAR', /\b(?:JACKETS?|COATS?|PUFFERS?|VESTS?|GILETS?|WINDBREAKERS?|ANORAKS?|BOMBERS?|PARKAS?|SHACKETS?|OVERSHIRTS?|OUTERWEAR)\b/],
  ['SWEATS', /\b(?:HOOD(?:IE|Y)?S?|CREW\s*NECKS?|CREWS?|SWEATS?|SWEATERS?|SWEATSHIRTS?|JUMPERS?|ZIP\s*UPS?|(?:QUARTER|1\s*4)\s*ZIPS?|KNITS?|FLEECES?)\b/],
  ['SHIRTS', /\b(?:SHIRTS?|POLOS?|BUTTON\s*UPS?)\b/],
  ['ACCESSORIES', /\b(?:CAPS?|HATS?|BEANIES?|SOCKS?|BAGS?|TOTES?|BELTS?|WALLETS?|SLIDES?)\b/],
];
function typeFromWords(name) {
  const s = ` ${String(name || '').toUpperCase().replace(/SHORT[\s-]*SLEEVED?S?/g, ' ').replace(/[^A-Z0-9]+/g, ' ')} `;
  let best = null;
  GARMENTS.forEach(([type, re]) => {
    for (const m of s.matchAll(new RegExp(re.source, 'g'))) {
      const end = m.index + m[0].trimEnd().length;
      if (!best || end > best.end || (end === best.end && m[0].length > best.length)) best = { type, end, length: m[0].length };
    }
  });
  if (!best) return null;
  if (best.type !== 'REGULAR FIT TEES') return best.type;
  return (WORDS.find(([, re]) => re.test(s)) || [best.type])[0]; // which kind of tee, when the name says
}

const nameWords = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim().split(' ').filter(Boolean).map((w) => (w.length > 3 ? w.replace(/S$/, '') : w));
// The stock system's type for the product with this name: the very same name first, else the products whose name has every word typed, when they
// all agree. catalogue: Map(style code -> { productName, category })
function typeFromStock(name, catalogue) {
  const typed = nameWords(name);
  if (!catalogue || !typed.length) return null;
  const same = new Set();
  const wider = new Set();
  for (const d of catalogue.values()) {
    if (!d || !d.category || !d.productName) continue;
    const words = nameWords(d.productName);
    if (words.join(' ') === typed.join(' ')) same.add(d.category);
    else if (typed.every((w) => words.includes(w))) wider.add(d.category);
  }
  if (same.size) return same.size === 1 ? cleanType([...same][0]) || null : null;
  return wider.size === 1 ? cleanType([...wider][0]) || null : null;
}

async function typeOf(name, { stock = apparelmagic, waitMs = CATALOGUE_WAIT_MS } = {}) {
  let catalogue = null;
  if (stock.configured()) {
    try {
      catalogue = await Promise.race([stock.getStyleCatalogue(), new Promise((resolve) => setTimeout(() => resolve(null), waitMs).unref())]);
    } catch (e) {
      // the words in the name, instead
    }
  }
  return typeFromStock(name, catalogue) || typeFromWords(name);
}

// ---------- What an ad of one style gets (spread into brief.cloud), the same as createProductJob gives a product's ad ----------
// templateFor: routes/aiCloud.js's own. hook: the hook typed on the page, if any.
async function trainingFor(db, { style, productName, hook = '', videos = 1, templateFor, stock }) {
  if (style === cu.MIXED) { // v3.3.0: no edit template: the lessons, and the product's type for the words of its best sellers (lib/freshAd.js)
    const [lessons, productType] = await Promise.all([aiLessons.loadFor(db, style), typeOf(productName, stock ? { stock } : {})]);
    return { lessons, ...(productType ? { product_type: productType } : {}) };
  }
  const productType = await typeOf(productName, stock ? { stock } : {});
  const names = { conceptName: style, playbookName: style };
  const [lessons, template, example, proven] = await Promise.all([
    aiLessons.loadFor(db, style),
    templateFor({ concept_name: style, playbook_concept: style, product_name: productName }, null, productType),
    conceptTemplates.exampleTextOf(db, { ...names, productType }).catch(() => null),
    hook ? null : provenHooks.forConcept(db, names).catch(() => null),
  ]);
  const font = hookFonts.defaultFor(example);
  const zoom = zoomedDrops.zoomFor({ conceptName: style, category: productType, productName, videos });
  return {
    lessons,
    playbook_concept: style,
    ...template,
    ...(productType ? { product_type: productType } : {}),
    text_font: font.id,
    text_weight: font.weight,
    ...(zoom ? { zoom } : {}),
    ...(proven && proven.hooks && proven.hooks.length ? { proven_hooks: { label: proven.label, hooks: proven.hooks.map(({ hook: text, sales }) => ({ hook: text, sales })) } } : {}),
  };
}

// ---------- "Let the AI pick" ----------
// The styles the video maker chooses from: the concepts with their edit template on, each with how it's filmed or how its example ad goes. Concrete
// Drop and Concrete Zoom are one choice here: which of the two the clips are is worked out right after, as on Upcoming Drops.
const MAX_SHOTS = 14;
async function styleChoices(db, productName) {
  const names = (await db.query('SELECT concept_name FROM concept_templates WHERE is_on ORDER BY lower(concept_name)')).rows.map((r) => oneLine(r.concept_name, 100)).filter(Boolean);
  const productType = typeFromWords(productName);
  const isZoom = (n) => n.toLowerCase() === conceptTemplates.ZOOM_NAME.toLowerCase();
  const isDrop = (n) => zoomedDrops.ZOOM_CONCEPT.test(n) && !isZoom(n);
  const both = names.some(isZoom) && names.some(isDrop);
  const { FILMED, ZOOM_NAME } = conceptTemplates;
  const [filmedDrop, filmedZoom] = [FILMED['Concrete Drop'], FILMED[ZOOM_NAME]];
  const out = [];
  for (const name of names) {
    if (both && isZoom(name)) continue;
    const filmed = isZoom(name) ? filmedZoom : isDrop(name) ? (both ? `one of two ways. Either ${filmedDrop}. Or ${filmedZoom}` : filmedDrop) : '';
    const study = filmed ? null : await conceptTemplates.studyOf(db, { conceptName: name, playbookName: name, productType }).catch(() => null);
    out.push({
      name,
      ...(filmed ? { filmed } : {}),
      ...(study && study.summary ? { summary: study.summary } : {}),
      ...(study ? { shots: study.shots.slice(0, MAX_SHOTS).map((x) => oneLine(x.shows, 160)).filter(Boolean) } : {}),
    });
  }
  return out;
}

// The video maker has looked at the clips of a "Let the AI pick" ad: its brief with the style it picked (null: none of them fits) and everything that
// comes with it. Asked twice (the answer got lost on the way), it gives the same brief again.
async function pickedFor(db, job, { style, why = '', base, templateFor, stock }) {
  const cloud = job.brief && job.brief.cloud;
  if (!cloud || !cloud.upload_set) return null;
  if (!cloud.style_choices) return cloud.ai_picked && (cloud.ai_picked.style || null) === (style || null) ? job.brief : null;
  if (style && !cloud.style_choices.some((c) => c.name === style)) return null;
  const { style_choices: _choices, ...asked } = cloud;
  const picked = { ai_picked: { style: style || null, why: oneLine(why, 240) } };
  if (!style) return { ...job.brief, cloud: { ...asked, ...picked } };
  return cu.withStyle({ ...job.brief, cloud: { ...asked, ...picked } }, {
    base, style, training: await trainingFor(db, { style, productName: cloud.product_name, hook: cloud.hook, videos: cloud.videos, templateFor, stock }),
  });
}

module.exports = { typeFromWords, typeFromStock, typeOf, trainingFor, styleChoices, pickedFor };
