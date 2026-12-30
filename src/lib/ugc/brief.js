'use strict';
// UGC briefs drafted by Claude (docs/ugc-module.md), through the app's one Claude client (lib/copyAi.js callModel: ANTHROPIC_API_KEY,
// COPY_AI_MODEL). A draft is a SUGGESTION: it is returned to the page, and nothing is saved until a person saves. The page fills an empty part
// straight away and shows a suggestion beside a part that already has text, which only changes when someone chooses to use it.
// v2.9.4: by default Claude drafts a couple of hooks and a few short "What to include" points. A script or caption ideas only when the person
// has added them to the brief. Never a shot list. The team's "Things not to mention" is passed in as a limit; Claude never writes it.
// v3.3.1: the simplified builder asks for 'direction' (the one "Content direction" text) and, only when someone has added them, hooks,
// 'scripts' (one written script) and 'include' (specific notes). The Creator Guide covers the brand and how to film, so Claude leaves those out.
// v3.3.5: a saved audience comes with its whole profile (lib/ugc/audiences.js), which steers the idea, the hooks and the words.
// The model only knows what is passed in: product names and colours, the creative angle, the team's direction and notes, and the brief's WNDRR
// Do's & don'ts. It is told not to invent product details, prices, offers, shipping promises or the creator's personal experiences.
// The Do's & don'ts are WNDRR's own guidelines (saved defaults, edited per brief): Claude follows them but never drafts or rewrites them.

const copyAi = require('../copyAi');
const ugcBriefView = require('../../../public/ugcBrief');

const LIMITS = { hooks: 12, script: 12, shots: 12, dos: 12, donts: 12, caption_ideas: 4, include: 8, scripts: 6 };
const MAX_TEXT = 400;
const MAX_SCRIPT = 12000; // one script, as written text (v3.3.1): long ones run over as many pages of the PDF as they need
// The parts of a brief, and the keys each one holds. 'include' is the brief's "What to include" points (stored as mention_notes, one per line).
const SECTION_KEYS = { hooks: ['hooks'], include: ['include'], script: ['script'], shots: ['shots'], dos_donts: ['dos', 'donts'], captions: ['caption_ideas'], direction: ['direction'], scripts: ['scripts'] };
const SECTIONS = Object.keys(SECTION_KEYS);
// What Claude may draft: hooks, the "What to include" points, and a script or captions when asked. Never shots or the Do's & don'ts.
const DRAFTABLE = ['direction', 'hooks', 'include', 'script', 'scripts', 'captions'];
const DEFAULT_DRAFT = ['hooks', 'include'];

const SYSTEM = [
  'You write short briefs for user-generated content (UGC) creators who film vertical videos for WNDRR, an Australian streetwear brand.',
  'The videos run as paid Meta ads (Instagram Reels and Stories, Facebook), so the first two seconds must stop the scroll.',
  'Write the way a creator talks to camera: casual, first person, Australian English, no marketing buzzwords. Keep every line short and easy to scan.',
  'Use ONLY the facts you are given. Never invent product features, fabrics, fits, prices, discounts, offers, sale dates, shipping promises or claims.',
  'A price, date or offer may only appear if the team already wrote it in "What to include". Never mention anything in "Things not to mention".',
  'Never write personal experiences, wear history or opinions for the creator (no "I\'ve worn this for months"): write lines they can say honestly on first try, or tell them to give their own real opinion.',
  'If a detail is unknown, leave it out or tell the creator to show it rather than describe it.',
  'Leave the creator room to use their own voice: give direction, not lines to read. No long or rigid scripts, no shot lists, no padding.',
  'Answer with one JSON object and nothing else.',
].join(' ');

const SHAPES = {
  direction: '"direction": "what this creator should make, in 2 to 5 short sentences written to them (\\"you\\"): the idea, what to show and the feel. Plain text, no headings, no list, under 80 words"',
  scripts: '"scripts": [{"title": "", "text": "one short script, 4 to 8 lines with a line break between each: what they do in [square brackets], what they say as a normal line"}]',
  hooks: '"hooks": [2 or 3 opening lines, each under 12 words, said or shown in the first 2 seconds]',
  include: '"include": [3 to 5 short dot points for the creator: what to show or do, each under 15 words, e.g. "Show the fit from the front and back."]',
  script: '"script": [{"beat": "a short name for the step, e.g. Open, Try on, Close", "line": "what they do or say, one short sentence"}, exactly 3 steps]',
  captions: '"caption_ideas": [1 or 2 short captions for the post]',
};

// The asked-for parts Claude drafts (never shots or the Do's & don'ts). Empty when none of them was asked for.
const draftableOf = (sections) => (Array.isArray(sections) ? DRAFTABLE.filter((k) => sections.includes(k)) : []);
const pickSections = (sections) => {
  const s = draftableOf(sections);
  return s.length ? s : DEFAULT_DRAFT;
};

function productLine(p) {
  const bits = [p.product_name || p.style_code, p.colour ? `colour ${p.colour}` : null, p.size ? `size ${p.size}` : null].filter(Boolean);
  return `- ${bits.join(', ')} (style ${p.style_code})`;
}

const bulletList = (a) => (Array.isArray(a) ? a.map((t) => String(t == null ? '' : t).trim()).filter(Boolean).map((t) => `- ${t.slice(0, 400)}`).join('\n') : '');

// brief: the brief's fields as they are on the page ({ angle, concept, direction, videos_requested, raw_footage }). guidelines: the brief's own
// Do's & don'ts ({ dos, donts }), passed as rules to follow.
// mention: the brief's "What to include" points as the team has them (the stored mention_notes).
const PROFILE_LABELS = { who_they_are: 'Who they are', what_they_care_about: 'What they care about', what_stops_buying: 'What stops them buying', what_resonates: 'What resonates with them' };
function audienceLines(audience, profile) {
  const name = String(audience || (profile && profile.words) || '').trim().slice(0, 200);
  const about = Object.entries(PROFILE_LABELS).filter(([k]) => profile && String(profile[k] || '').trim()).map(([k, label]) => `- ${label}: ${String(profile[k]).trim().slice(0, 1200)}`);
  if (!name && !about.length) return null;
  if (!about.length) return `Target audience: ${name}.`;
  return [`Target audience: ${name}. About them:`, ...about,
    'Choose the idea, the opening lines and the words for this audience: speak to what they care about and settle what stops them buying, using only the product facts given here. This profile is background for you. Never quote it, name the audience or describe them in the brief.'].join('\n');
}

// profile: the saved audience's profile ({ words, who_they_are, what_they_care_about, what_stops_buying, what_resonates }), or null for a custom one.
function buildMessages({ brief, creator, products, sections, mention, avoid, guidelines, profile }) {
  const want = pickSections(sections);
  const angle = ugcBriefView.angleOf(brief.angle);
  const hookVariations = Number(brief.hook_variations) || 0;
  const deliverables = `${brief.videos_requested || 1} edited video${Number(brief.videos_requested) === 1 ? '' : 's'}${hookVariations ? `, plus ${hookVariations} extra opening hook${hookVariations === 1 ? '' : 's'} for the same video` : ''}${brief.raw_footage ? ', plus the raw footage' : ''}`;
  const dos = bulletList(guidelines && guidelines.dos);
  const donts = bulletList(guidelines && guidelines.donts);
  const creative = String(brief.creative_direction == null ? '' : brief.creative_direction).trim().slice(0, 4000);
  const lines = [
    `Write a UGC brief for ${creator && creator.name ? creator.name : 'the creator'}.`,
    `They hand over: ${deliverables}.`,
    audienceLines(brief.audience, profile),
    creative ? `The creative direction as the team has it so far (build on it, keep every fact, never contradict it):\n${creative}` : null,
    want.includes('direction') ? "The creator also gets WNDRR's Creator Guide, which already covers the brand, the general do's and don'ts, how to film and the file specs. Leave all of that out and write only what is particular to this video." : null,
    angle ? `Creative angle: ${angle.label}. ${angle.guide}` : brief.concept ? `Concept: ${brief.concept}.` : 'Creative angle: the creator\'s honest first impressions and how they wear it.',
    products && products.length ? `Products:\n${products.map(productLine).join('\n')}` : 'Products: none chosen yet. Keep the brief about the brand and the style of video.',
    brief.direction ? `What the team wants, in their words:\n${String(brief.direction).slice(0, 2000)}` : null,
    mention && String(mention).trim()
      ? `What to include, as the team has written it so far (keep every fact in it exactly; never contradict it):\n${String(mention).slice(0, 2000)}`
      : 'What to include: nothing written yet, so mention no prices, dates or offers.',
    avoid && String(avoid).trim() ? `Things not to mention (never say or imply these):\n${String(avoid).slice(0, 2000)}` : null,
    dos ? `WNDRR's dos for this brief (follow them; don't repeat them):\n${dos}` : null,
    donts ? `WNDRR's don'ts for this brief (never break them):\n${donts}` : null,
    '',
    `Write ONLY these parts of the brief. Return JSON with exactly these keys and no others:`,
    `{${want.map((k) => SHAPES[k]).join(',\n ')}}`,
  ];
  return { system: SYSTEM, messages: [{ role: 'user', content: lines.filter((l) => l !== null).join('\n') }], sections: want };
}

const clip = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
const list = (v, n) => (Array.isArray(v) ? v.map(clip).filter(Boolean).slice(0, n) : []);

// A brief in the stored shape. Also used for a brief a person edits on the page. An empty brief is allowed (a draft with only notes, or nothing yet).
function normaliseBrief(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const script = Array.isArray(obj.script)
    ? obj.script
      .filter((b) => b && typeof b === 'object')
      .map((b) => ({ beat: clip(b.beat).slice(0, 40), line: clip(b.line), shot: clip(b.shot) }))
      .filter((b) => b.line || b.shot)
      .slice(0, LIMITS.script)
    : [];
  // v3.3.1: scripts as written text, line breaks kept. `script` above is the older step-by-step form, still stored for briefs that have one.
  const scripts = Array.isArray(obj.scripts)
    ? obj.scripts.filter((x) => x && typeof x === 'object')
      .map((x) => ({ title: clip(x.title).slice(0, 120), text: String(x.text == null ? '' : x.text).replace(/\r\n?/g, '\n').trim().slice(0, MAX_SCRIPT) }))
      .filter((x) => x.text)
      .slice(0, LIMITS.scripts)
    : [];
  return {
    ...(scripts.length ? { scripts } : {}),
    hooks: list(obj.hooks, LIMITS.hooks),
    script,
    shots: list(obj.shots, LIMITS.shots),
    dos: list(obj.dos, LIMITS.dos),
    donts: list(obj.donts, LIMITS.donts),
    caption_ideas: list(obj.caption_ideas, LIMITS.caption_ideas),
  };
}

// The model's answer as a suggestion for the asked sections only ({ hooks: [...], ... }), or null when it isn't one. Tolerates a ```json fence.
function parseSuggestion(text, sections) {
  const raw = String(text || '').replace(/```(?:json)?/gi, '');
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let obj;
  try { obj = JSON.parse(raw.slice(start, end + 1)); } catch (_) { return null; }
  const full = normaliseBrief(obj);
  if (!full) return null;
  full.include = list(obj.include, LIMITS.include);
  full.direction = String(typeof obj.direction === 'string' ? obj.direction : '').replace(/\r\n?/g, '\n').trim().slice(0, 4000);
  full.scripts = full.scripts || [];
  const out = {};
  pickSections(sections).forEach((s) => SECTION_KEYS[s].forEach((k) => { out[k] = full[k]; }));
  return Object.values(out).some((v) => v.length) ? out : null;
}

// Drafts the asked-for parts (hooks and "What to include" when none is named). Throws copyAi.AiError when Claude isn't set up, can't be reached or answers with something that isn't a brief.
async function draftBrief({ brief, creator, products, sections, mention, avoid, guidelines, profile }, { call = copyAi.callModel } = {}) {
  const { system, messages, sections: want } = buildMessages({ brief, creator, products, sections, mention, avoid, guidelines, profile });
  // Room for the thinking current models do before they answer, plus a direction, hooks, a script and notes at once (v3.3.1; was 1500).
  const { text, model } = await call({ system, messages, maxTokens: 6000 });
  const suggestion = parseSuggestion(text, want);
  if (!suggestion) throw new copyAi.AiError('unreadable', "Couldn't draft the brief. Your saved text is unchanged.");
  return { suggestion, sections: want, model };
}

module.exports = { SYSTEM, LIMITS, SECTIONS, SECTION_KEYS, DRAFTABLE, DEFAULT_DRAFT, draftableOf, buildMessages, normaliseBrief, parseSuggestion, draftBrief };
