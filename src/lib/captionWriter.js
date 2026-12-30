// v3.2.9: the ad text of the check window, written by AI (WNDRR, 30 Dec 2026: "THE AI CAPTION BUILDER NEEDS SOME WORK TOO, FEEL LIKE IT ISNT READING
// SHEZ'S REFERENCE SHEET WELL ENOUGH, OR THE COPY IN THE LIVE ADS WE HAVE").
//
// Before: every ad started on one fixed layout (text on screen, "The X is available now in …", the website), and "Write new text" showed the AI six captions
// from the sheet with their details blanked out. Now one request writes the caption of every ad of a product (so they differ from each other), and it is shown
//   * captions of the same kind of product from the reference sheet, with the wording left in (only old prices, discounts and dates are blanked), and
//   * the captions of WNDRR's best-selling Meta ads of that kind, with how many sales each made (lib/liveCaptions.js).
// What it may SAY is still only what is known: the name, the colours in stock, the features on the product's own page, a bundle's current offer, the ad's own
// text on screen. Every caption is checked against that (lib/copyClaims.js); one that says more is written again, and after that the fixed layout is kept.

const { findUnsupportedClaims, RULES } = require('./copyClaims');
const { normalizeUnicode, plain, similarity } = require('./copyText');
const copyAi = require('./copyAi');

const SITE_LINE = 'www.wndrr.com';
const MAX_CHARS = 700;
const MAX_ADS_A_REQUEST = 8;

// ── kinds of product ───────────────────────────────────────────────────────────────────────────────────────────────
const KINDS = [
  ['shorts', /\b(?:track)?shorts?\b|\bjorts?\b|\bbathers\b/i],
  ['pants', /\btrack ?pants?\b|\bpants?\b|\bjeans?\b|\btrousers?\b/i],
  ['sweats', /\bsweats?\b|\bhood(?:y|ies?|s)?\b|\bhoodies?\b|\bcrews?\b|\b1\/4 zip\b|\btracksuits?\b|\bknit\b/i],
  ['tops', /\bpolos?\b|\bshirts?\b|\bmuscle\b|\btanks?\b|\bsinglets?\b|\bjersey top\b/i],
  ['tees', /\btees?\b|\bt-shirts?\b/i],
  ['outerwear', /\bjackets?\b|\bpuffers?\b|\bvests?\b|\bcoats?\b/i],
  ['accessories', /\bcaps?\b|\bbeanies?\b|\bbags?\b|\bsocks?\b|\btowels?\b/i],
];
function kindOf(...texts) {
  for (const t of texts) { const s = normalizeUnicode(t); const hit = s && KINDS.find(([, re]) => re.test(s)); if (hit) return hit[0]; }
  return null;
}

// ── the examples ───────────────────────────────────────────────────────────────────────────────────────────────────
// Not a pattern for a product ad: sales, giveaways, hiring, a creator's own words.
const OTHER_JOB = /black friday|boxing day|cyber|sitewide|afterpay day|\b\d+% off\b|giveaway|\bwin\b.*\$|free (?:shipping|gift|stxr)|express shipping|hiring|apply now|comment "|#\w|@\w/i;
const BUNDLE = /\bbundles?\b|\b\d\s*for\s*(?:a?\$|\d)|\bbuy \d\b|\bpick (?:any )?\d\b|\bin a \d pack\b/i;
// "SUMMER DEL. 1.2 | The Fiend Box Fit Tee 🔥": how the team captions a drop's stills
const DROP_LINE = /^[A-Z0-9 &.'-]{6,40}\|\s*the /i;
const OLD = new Set(['discount', 'price', 'deadline', 'shipping', 'stock']);
const PLACE = { discount: '[the offer]', price: '[the price]', deadline: '[a date]', shipping: '[shipping]', stock: '[stock]' };
function hideOld(text) {
  let t = normalizeUnicode(text);
  for (const r of RULES) if (OLD.has(r.code)) t = t.replace(r.re, PLACE[r.code]);
  return t.trim();
}
const opener = (t) => plain(String(t || '').split('\n').find((l) => l.trim()) || '');

// Picks at most `limit`, best first, never two that read the same.
function varied(list, limit) {
  const out = [];
  for (const e of list) {
    if (out.length >= limit) break;
    if (out.some((o) => opener(o.body) === opener(e.body) || similarity(o.body, e.body) > 0.6)) continue;
    out.push(e);
  }
  return out;
}

// sheet: the library's examples (lib/copyLibrary.js loadExamples). live: [{ body, name, purchases }] (lib/liveCaptions.js).
function pickExamples({ sheet = [], live = [], kind, bundle = false, name = '' }) {
  const own = plain(name);
  const about = (e) => `${e.subject || ''} ${e.label || ''}`;
  const usable = (sheet || []).filter((e) => e.body && !e.excluded && e.family !== 'sales' && e.family !== 'pinterest' && !['recruitment', 'testimonial'].includes(e.kind));
  const rank = (e) => {
    let s = ((e.year || 2024) - 2024) * 2;
    if (kind && kindOf(e.subject, e.body) === kind) s += 6;
    if (own && plain(about(e)).includes(own)) s += 3;
    return s;
  };
  const isBundle = (e) => e.family === 'bundles';
  const pool = usable.filter((e) => (bundle ? isBundle(e) : !isBundle(e) && !OTHER_JOB.test(normalizeUnicode(e.body))));
  const sorted = pool.map((e) => ({ ...e, _s: rank(e) })).sort((a, b) => b._s - a._s);
  const drops = sorted.filter((e) => DROP_LINE.test(normalizeUnicode(e.body)));
  const others = sorted.filter((e) => !DROP_LINE.test(normalizeUnicode(e.body)));
  const fromSheet = [...varied(others, bundle ? 16 : 20), ...(bundle ? [] : varied(drops, 1))];

  const adOk = (a) => {
    const t = normalizeUnicode(a.body);
    if (OTHER_JOB.test(t)) return false;
    return bundle ? BUNDLE.test(t) : !BUNDLE.test(t);
  };
  const ads = (live || []).filter((a) => a.body && adOk(a)).sort((a, b) => (b.purchases || 0) - (a.purchases || 0));
  const same = varied(ads.filter((a) => !kind || kindOf(a.name, a.body) === kind), bundle ? 8 : 14);
  const rest = varied(ads.filter((a) => !same.includes(a) && !DROP_LINE.test(normalizeUnicode(a.body))), 24).filter((a) => !same.some((s) => opener(s.body) === opener(a.body)));
  // the opening lines on their own, best first, this kind of product's before the others'; not the ones that claim something ("sold out last time")
  const claims = RULES.filter((r) => ['popularity', 'stock', 'discount', 'price', 'offer_terms', 'count'].includes(r.code));
  const seen = new Set();
  const openers = [...ads.filter((a) => kind && kindOf(a.name, a.body) === kind), ...ads].map((a) => ({ line: normalizeUnicode(a.body).split('\n')[0].trim(), purchases: a.purchases || 0 }))
    .filter((o) => { const k = opener(o.line); if (!k || seen.has(k) || o.line.length > 90 || / \| /.test(o.line) || claims.some((r) => o.line.match(r.re))) return false; seen.add(k); return true; }).slice(0, 40);
  return { openers, sheet: fromSheet, live: [...same, ...rest.slice(0, Math.max(0, (bundle ? 8 : 24) - same.length))] };
}

// ── what may be said ───────────────────────────────────────────────────────────────────────────────────────────────
// The bullet points every colour of the product has on its own page: not its colours, measurements, models or washing.
const NOT_A_FEATURE = /\d\s?cm\b|\bwears?\b|\bwearing\b|\btall\b|\bmachine wash\b|\bcomposition\b|\bmodel\b/i;
function featuresFrom(colours) {
  const lists = (colours || []).map((c) => String(c.about || '')
    .replace(/<br\s*\/?>|<\/p>|<\/li>/gi, '\n').replace(/<li[^>]*>/gi, '- ').replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"')
    .split('\n').map((l) => l.trim()).filter((l) => /^[-•–]/.test(l)).map((l) => l.replace(/^[-•–]\s*/, '').replace(/\s+/g, ' ').trim())
    .filter((l) => l.length > 3 && l.length < 90 && !NOT_A_FEATURE.test(l))).filter((l) => l.length);
  if (!lists.length) return [];
  const names = (colours || []).map((c) => plain(c.colour)).filter(Boolean);
  const words = new Set(names.flatMap((n) => n.split(' ')));
  return lists[0].filter((f) => lists.every((l) => l.some((x) => plain(x) === plain(f)))) // true of every colour
    .filter((f) => !plain(f).split(' ').some((w) => words.has(w))).slice(0, 8);
}

const listOf = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);

// The words WNDRR settled on for a bundle's one deal line (30 Dec 2026): "SHORTS DONE RIGHT 🔥 / Buy 3 selected shorts, save 20%. / www.wndrr.com"
const small = (what) => String(what || '').toLowerCase().replace(/\breg\b/, 'regular').replace(/\bsoho\b/, 'Soho').replace(/\bhalo\b/, 'Halo');
const dealLine = (b) => (!b || !b.off ? '' : b.count ? `Buy ${b.count} selected ${small(b.what)}, save ${b.off}%.` : `Save ${b.off}% on ${small(b.what)}.`);

// subject: { name, colours: ['blue', …] (in stock), features: […], isNew } or { bundle: lib/bundles.js bundleOf }
function factLines(s) {
  if (s.bundle) {
    return [`Bundle: ${s.bundle.name} BUNDLE`, dealLine(s.bundle) ? `The deal line, added under your headline by the app: ${dealLine(s.bundle)}` : 'Its offer is not known, so don\'t mention one.'];
  }
  const colours = s.colours || [];
  return [
    `Product: ${s.name}`,
    colours.length ? `Available now in ${listOf(colours)} (${colours.length} colourway${colours.length === 1 ? '' : 's'})` : 'Colours: not known, so don\'t name or count any',
    ...(s.features || []).length ? [`Features (from its own page):\n${s.features.map((f) => `  - ${f}`).join('\n')}`] : ['Features: not known, so don\'t name any'],
    ...(s.isNew ? ["It's a new release"] : ["It isn't a new release: never call it new or just dropped"]),
  ];
}
// Everything the check lets through: the facts, said each way a caption says them, and the ad's own text on screen.
const IN_WORDS = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
function supported(s, ad) {
  const colours = (s.colours || []).map((c) => c.toLowerCase());
  const b = s.bundle;
  return [
    // the facts themselves, never the instructions in factLines ("never call it … just dropped" would let "just dropped" through)
    s.name, ...(s.features || []), b && `${b.name} BUNDLE`, dealLine(b), 'available now', 'www.wndrr.com', ad && ad.hook,
    'introducing', // the sheet's own way in to a product, new or not ("Introducing the Halo Trackshort")
    ...colours.flatMap((c) => [`in ${c}`, `available in ${c}`, `now in ${c}`, `comes in ${c}`]),
    ...(colours.length ? [colours.length, IN_WORDS[colours.length]].filter(Boolean).flatMap((n) => [`${n} colourway`, `${n} colourways`, `${n} colours`, `${n} different colourways`, `${n} different colours`]) : []),
    ...(b ? [`bundle deal bundle and save bundle & save any ${b.count} buy ${b.count} ${b.count} ${b.what} save ${b.off}% ${b.off}% off mix and match any styles different styles every style`] : []),
    ...(b && b.count ? [b.count, IN_WORDS[b.count]].filter(Boolean).flatMap((n) => ['styles', 'colours', 'colourways', 'fits'].map((w) => `${n} ${w}`)) : []),
  ].filter(Boolean).join('\n');
}

// What copyClaims.js doesn't look for, and an ad for one product can't know. newOnly: fine for a new release.
const ALSO = [
  { re: /\b(?:just|freshly|newly|recently) (?:dropped|landed|released|launched|arrived)\b|\bdropping (?:now|soon)\b|\b(?:our|the) (?:newest|latest)\b|\bnew \w+ alert\b|\bfresh out\b/gi, why: 'calls it new', newOnly: true },
  { re: /\bhalf[- ]price\b|\blast chance\b|\bends (?:soon|tonight|today|tomorrow|midnight)\b|\bbargain\b|\bcheapest\b/gi, why: 'is sale talk' },
  { re: /\b(?:rated|\d(?:\.\d)?[- ]?stars?)\b|\breviews?\b|\baward\b/gi, why: 'claims ratings or reviews' },
  { re: /\b(?:made|designed|sewn) in\b|\b(?:sustainabl[ey]|eco[- ]?friendly|organic|recycled|ethical(?:ly)?|vegan)\b/gi, why: 'claims how or where it was made' },
];

const COLOUR_WORDS = /\b(?:black|white|grey|charcoal|navy|blue|green|red|brown|cream|ecru|sand|olive|khaki|pink|purple|yellow|orange|camo|burgundy|maroon|oyster|indigo|teal|lemon|lilac)\b/gi;

// → the reasons a caption can't be used ([] = fine)
function problemsWith(text, { subject, ad, seen = [], openers = new Set() }) {
  const out = [];
  const ok = supported(subject, ad);
  const t = normalizeUnicode(text);
  for (const c of findUnsupportedClaims(t, { text: ok, isPromotion: false, newnessAllowed: !!subject.isNew })) out.push(`it says "${c.match}" (${c.label}), which isn't in the facts`);
  const okWords = plain(ok);
  for (const { re, why, newOnly } of ALSO) {
    if (newOnly && subject.isNew) continue;
    for (const m of new Set((t.match(re) || []).map((x) => x.toLowerCase()))) if (!okWords.includes(plain(m))) out.push(`it says "${m}", which ${why}: not in the facts`);
  }
  for (const w of new Set((t.match(COLOUR_WORDS) || []).map((x) => x.toLowerCase()))) if (!okWords.includes(w)) out.push(`it names the colour "${w}", which isn't one of this product's`);
  if (/\[[^\]]*\]/.test(t)) out.push('it has a square-bracket gap in it');
  if (/#\w|@\w/.test(t)) out.push('it has a hashtag or a tag');
  if (t.length > MAX_CHARS) out.push('it is too long');
  const want = subject.bundle ? null : plain(subject.name);
  if (want && !plain(t).includes(want.replace(/s$/, ''))) out.push(`it doesn't say the product's full name, ${subject.name}`);
  if (subject.bundle && subject.bundle.off && !new RegExp(`\\b${subject.bundle.off}\\s?%`).test(t)) out.push('it leaves out the offer');
  const first = opener(t);
  if (first && first !== plain(ad && ad.hook) && openers.has(first)) out.push('its opening line is already on another WNDRR ad');
  if (seen.some((x) => plain(x) === plain(t) || (opener(x) === first && first))) out.push('its opening line has been used already');
  return out;
}

// **bold** → the bold lettering the sheet uses (𝐇𝐚𝐥𝐨); anything else marked up is plain
const BOLD = (c) => {
  const n = c.codePointAt(0);
  if (n >= 65 && n <= 90) return String.fromCodePoint(0x1D400 + n - 65);
  if (n >= 97 && n <= 122) return String.fromCodePoint(0x1D41A + n - 97);
  if (n >= 48 && n <= 57) return String.fromCodePoint(0x1D7CE + n - 48);
  return c;
};
function finish(text, bundle = null) {
  let t = String(text || '').replace(/\r/g, '').replace(/\*\*([^*\n]+)\*\*/g, (_, w) => [...w].map(BOLD).join('')).replace(/\*\*/g, '')
    .replace(/\s*—\s*/g, ' - ').split('\n').map((l) => l.replace(/[ \t]+$/g, '')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  t = t.replace(/\n*(?:https?:\/\/)?(?:www\.)?wndrr\.com(?:\.au)?\/?\s*$/i, '').trim();
  if (bundle && t) t = [t.split('\n').find((l) => l.trim()).trim(), dealLine(bundle)].filter(Boolean).join('\n\n'); // the headline is the AI's, the deal is ours
  return t ? `${t}\n\n${SITE_LINE}` : '';
}

// ── the request ────────────────────────────────────────────────────────────────────────────────────────────────────
const SYSTEM = `You write the captions (Meta primary text) for WNDRR, a streetwear label from Melbourne. You are shown real WNDRR captions: some from the reference sheet kept by the person who writes them, some from the ads that sold the most. Write the next ones so they'd sit in that list without anyone noticing.

THE VOICE
A mate who knows the clothes are good and isn't trying too hard about it. Sure of itself, dry, a bit cheeky, happy to laugh at itself. Australian English. Short words, short lines. Lines the team loves, for the voice only:
"We've officially lost the plot." / "Should've stayed full price tbh..." / "How is this still a thing?" / "You were probably going to cop something anyway..." / "Don't overthink it. You already know what to do."
It never sounds like a shop. A line any brand could run ("elevate your wardrobe", "summer essentials", "made for comfort", "level up your fit", "your new go-to") is a failure, even though a few old captions have them.

THE OPENING LINE
This is the whole job. Study OPENING LINES THAT SOLD. They are 4 to 10 words, nearly all name the thing (jorts, tee, trackshort, hoodie), and say one idea straight: a brag, a jab at the ordinary version, a call-out to one kind of person, a POV, a quick question. That's the level. It is a line, not a joke with a set-up: if a mate has to think about it, or it wouldn't make sense without seeing the ad, it's too clever. No little stories, no food or animals, no made-up scenes, no far-fetched comparisons. When it's between funny and straight, go straight: "Jorts done properly" sold, a gag about someone's nan wouldn't.
Think of ten for each ad, throw away the ones that are bland and the ones that are trying to be a comedian, and keep the best.
The text on screen is the ad's idea. Open on that same idea, in a line of your own that's stronger or adds something. Only when it's already as good as the lines that sold and you can't beat it, open with it word for word. A fragment or a label with an emoji stuck on the end is a failure. If there's no text on screen, start from the product.
Never describe how the ad was filmed (the rug, the concrete, the wall, the model).

THE REST
Blank line between parts. www.wndrr.com is always the last line, alone.
Each ad says which layout to use:
- SHORT: the opening line. Then "The Halo Trackshort is available now in black and oyster." Then the website.
- FEATURES: the opening line. Then "Introducing the **Halo Trackshort** 🔥" or "The perfect jorts feature:" or similar. Then two or three ✔️ or - lines, copied from the facts in a few plain words. Then the colours. Then the website.
- PUNCHLINE: the opening line. Then the product and its colours. Then one more short line that lands the joke or tells them to get it, like "Cop yours now (and maybe one for your missus too) 👇🏼" or "Don't overthink it 👇🏼". Then the website.
- BUNDLE: only a headline, in **double stars** and capitals, a plain confident brag about the products and not the discount, up to 5 words and one emoji, like "**GRAPHIC TEES DONE RIGHT** 🔥" or "**GRAPHIC TEES > BASIC TEES**". Then the website. The app puts the deal line between them, so never write it.
One or two emoji in a caption, picked for the line rather than always 🔥. **Double stars** make bold lettering: only for a product's name after "Introducing the", and a bundle's headline.

WHAT YOU MAY SAY
Only the FACTS, plus opinion and humour. Never a price, discount, date, stock level, shipping, popularity ("best-selling", "sells out", "everyone wants"), or a fabric, fit or feature that isn't in the facts. The example captions are about other products in other months, so nothing they claim is true here.
Say the product's full name once, exactly as given, and only its own colours.
Every caption in a set opens differently, and not with the same trick twice ("POV:", a question, "This is your sign"). Never reuse an opening line from the examples: same level, new words.

Answer with JSON only: {"captions":[{"ad":1,"texts":["…"]}]}. Line breaks inside a text are \\n.`;

// So one product's ads aren't all laid out alike: mostly short, as the best sellers are. Settled by the ad's id, so writing it again keeps its layout.
const LAYOUTS = ['SHORT', 'FEATURES', 'PUNCHLINE'];
const layoutFor = (ad, subject) => { const l = LAYOUTS[(Number(ad.id) || 0) % LAYOUTS.length]; return l === 'FEATURES' && !(subject.features || []).length ? 'SHORT' : l; };

const PARTS_NOTE = (n) => (n > 1 ? `${n} different captions, best first` : '1 caption');

function buildRequest({ ads, subject, examples, each, previous = [], problems = [] }) {
  const show = (e, i, tail = '') => `${i + 1}.${tail}\n${hideOld(e.body)}`;
  const sheet = examples.sheet.map((e, i) => show(e, i)).join('\n\n');
  const live = examples.live.map((a, i) => show(a, i, a.purchases ? ` (${a.purchases} sales)` : '')).join('\n\n');
  const list = ads.map((a, i) => [`Ad ${i + 1}: ${a.still ? 'a still image' : 'a video'}. Layout: ${subject.bundle ? 'BUNDLE' : each > 2 ? 'a different one for each caption' : layoutFor(a, subject)}`,
    a.hook ? `Text on screen: "${a.hook}"` : 'No text on screen.'].join('\n')).join('\n\n');
  const lines = examples.openers.map((o) => `- ${o.line} (${o.purchases})`).join('\n');
  const content = [
    `OPENING LINES THAT SOLD (sales each ad made):\n${lines || '(none)'}`,
    `CAPTIONS FROM THE REFERENCE SHEET:\n${sheet || '(none)'}`,
    `CAPTIONS OF THE BEST-SELLING ADS:\n${live || '(none)'}`,
    `FACTS (all you may claim):\n${factLines(subject).join('\n')}`,
    `THE ADS:\n${list}`,
    previous.length ? `Already shown and not wanted, so write something clearly different:\n${previous.map((t) => `- ${t.replace(/\n+/g, ' / ')}`).join('\n')}` : '',
    problems.length ? `Your last answer couldn't be used for these reasons. Write those again without them:\n${problems.map((p) => `- ${p}`).join('\n')}` : '',
    `Write ${PARTS_NOTE(each)} for ${ads.length === 1 ? 'the ad' : `each of the ${ads.length} ads`}.`,
  ].filter(Boolean).join('\n\n');
  return { system: SYSTEM, messages: [{ role: 'user', content }] };
}

function parse(text) {
  const s = String(text || ''); const a = s.indexOf('{'); const b = s.lastIndexOf('}');
  if (a < 0 || b < a) return [];
  try {
    const j = JSON.parse(s.slice(a, b + 1));
    return (Array.isArray(j.captions) ? j.captions : []).map((c) => ({ ad: Number(c && c.ad), texts: (Array.isArray(c && c.texts) ? c.texts : [c && c.text]).filter((t) => typeof t === 'string' && t.trim()) }));
  } catch (e) { return []; }
}

// ads: [{ id, hook, concept, still }] of ONE product or bundle. → Map id → [captions] (an ad nothing usable was written for isn't in it)
// want: captions per ad. previous: texts already shown (Write new text).
async function write({ ads, subject, sheet, live, want = 1, previous = [], call = copyAi.callModel }) {
  const kind = subject.bundle ? kindOf(subject.bundle.what) : kindOf(subject.name);
  const examples = pickExamples({ sheet, live, kind, bundle: !!subject.bundle, name: subject.name });
  const openers = new Set([...(sheet || []), ...(live || [])].map((e) => opener(e.body)).filter(Boolean));
  const kept = new Map();
  for (let i = 0; i < ads.length; i += MAX_ADS_A_REQUEST) {
    const part = ads.slice(i, i + MAX_ADS_A_REQUEST);
    let problems = [];
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const need = part.filter((a) => (kept.get(a.id) || []).length < want);
      if (!need.length) break;
      const each = want; // one that says too much is asked for again, on its own
      const shown = [...previous, ...[...kept.values()].flat()];
      let out;
      try { out = await call(buildRequest({ ads: need, subject, examples, each, previous: shown.slice(-12), problems })); } catch (e) {
        if (!kept.size) throw e; // what was written already is used
        break;
      }
      problems = [];
      for (const c of parse(out.text)) {
        const ad = need[c.ad - 1];
        if (!ad) continue;
        for (const raw of c.texts) {
          const mine = kept.get(ad.id) || [];
          if (mine.length >= want) break;
          const text = finish(raw, subject.bundle);
          if (!text) continue;
          const bad = problemsWith(text, { subject, ad, openers, seen: [...previous, ...[...kept.values()].flat()] });
          if (bad.length) { problems.push(`"${text.split('\n')[0]}": ${bad.join('; ')}`); continue; }
          kept.set(ad.id, [...mine, text]);
        }
      }
      if (problems.length && process.env.CAPTION_DEBUG) console.error(problems.join('\n')); // local checks only
      if (!problems.length) problems = ['The answer was not the JSON asked for, or missed an ad.'];
    }
  }
  return kept;
}

module.exports = { write, dealLine, layoutFor, kindOf, pickExamples, hideOld, featuresFrom, factLines, problemsWith, finish, parse, buildRequest, opener, SYSTEM, SITE_LINE, MAX_ADS_A_REQUEST, OTHER_JOB };
