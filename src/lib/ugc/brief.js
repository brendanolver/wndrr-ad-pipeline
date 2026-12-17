'use strict';
// UGC briefs drafted by Claude (docs/ugc-module.md), through the app's one Claude client (lib/copyAi.js callModel: ANTHROPIC_API_KEY,
// COPY_AI_MODEL). A draft is a SUGGESTION: it is returned to the page, which shows it beside the brief, and nothing is saved until a person
// accepts it and saves. Only the ticked sections are drafted, kept short, and the team's own "Things to mention" / "Things not to mention" are
// passed in as facts and limits; Claude never writes those two notes.
// The model only knows what is passed in: product names and colours, the creative angle, the team's direction and notes, and the brief's WNDRR
// Do's & don'ts. It is told not to invent product details, prices, offers, shipping promises or the creator's personal experiences.
// The Do's & don'ts are WNDRR's own guidelines (saved defaults, edited per brief): Claude follows them but never drafts or rewrites them.

const copyAi = require('../copyAi');
const ugcBriefView = require('../../../public/ugcBrief');

const LIMITS = { hooks: 6, script: 12, shots: 12, dos: 12, donts: 12, caption_ideas: 4 };
const MAX_TEXT = 400;
// The sections a person ticks, and the brief keys each one holds.
const SECTION_KEYS = { hooks: ['hooks'], script: ['script'], shots: ['shots'], dos_donts: ['dos', 'donts'], captions: ['caption_ideas'] };
const SECTIONS = Object.keys(SECTION_KEYS);
// What Claude may draft: every section except the Do's & don'ts.
const DRAFTABLE = SECTIONS.filter((k) => k !== 'dos_donts');

const SYSTEM = [
  'You write short briefs for user-generated content (UGC) creators who film vertical videos for WNDRR, an Australian streetwear brand.',
  'The videos run as paid Meta ads (Instagram Reels and Stories, Facebook), so the first two seconds must stop the scroll.',
  'Write the way a creator talks to camera: casual, first person, Australian English, no marketing buzzwords. Keep every line short and easy to scan.',
  'Use ONLY the facts you are given. Never invent product features, fabrics, fits, prices, discounts, offers, sale dates, shipping promises or claims.',
  'A price, date or offer may only appear if it is in the team\'s "Things to mention". Never mention anything in "Things not to mention".',
  'Never write personal experiences, wear history or opinions for the creator (no "I\'ve worn this for months"): write lines they can say honestly on first try, or tell them to give their own real opinion.',
  'If a detail is unknown, leave it out or tell the creator to show it rather than describe it.',
  'Answer with one JSON object and nothing else.',
].join(' ');

const SHAPES = {
  hooks: '"hooks": [2 or 3 opening lines, each under 12 words, said or shown in the first 2 seconds]',
  script: '"script": [{"beat": "a one-word name, e.g. Open, Try on, Close", "line": "what they do or say, one short sentence"}, exactly 3 beats]',
  shots: '"shots": [3 or 4 essential shots, each a short instruction]',
  captions: '"caption_ideas": [1 or 2 short captions for the post]',
};

// The ticked sections Claude drafts (never the Do's & don'ts). Empty when only the Do's & don'ts are ticked.
const draftableOf = (sections) => (Array.isArray(sections) ? DRAFTABLE.filter((k) => sections.includes(k)) : []);
const pickSections = (sections) => {
  const s = draftableOf(sections);
  return s.length ? s : ['hooks'];
};

function productLine(p) {
  const bits = [p.product_name || p.style_code, p.colour ? `colour ${p.colour}` : null, p.size ? `size ${p.size}` : null].filter(Boolean);
  return `- ${bits.join(', ')} (style ${p.style_code})`;
}

const bulletList = (a) => (Array.isArray(a) ? a.map((t) => String(t == null ? '' : t).trim()).filter(Boolean).map((t) => `- ${t.slice(0, 400)}`).join('\n') : '');

// brief: the brief's fields as they are on the page ({ angle, concept, direction, videos_requested, raw_footage }). guidelines: the brief's own
// Do's & don'ts ({ dos, donts }), passed as rules to follow.
function buildMessages({ brief, creator, products, sections, mention, avoid, guidelines }) {
  const want = pickSections(sections);
  const angle = ugcBriefView.angleOf(brief.angle);
  const deliverables = `${brief.videos_requested || 1} edited video${Number(brief.videos_requested) === 1 ? '' : 's'}${brief.raw_footage ? ', plus the raw footage' : ''}`;
  const dos = bulletList(guidelines && guidelines.dos);
  const donts = bulletList(guidelines && guidelines.donts);
  const lines = [
    `Write a UGC brief for ${creator && creator.name ? creator.name : 'the creator'}.`,
    `They hand over: ${deliverables}.`,
    angle ? `Creative angle: ${angle.label}. ${angle.guide}` : brief.concept ? `Concept: ${brief.concept}.` : 'Creative angle: the creator\'s honest first impressions and how they wear it.',
    products && products.length ? `Products:\n${products.map(productLine).join('\n')}` : 'Products: none chosen yet. Keep the brief about the brand and the style of video.',
    brief.direction ? `What the team wants, in their words:\n${String(brief.direction).slice(0, 2000)}` : null,
    mention && String(mention).trim() ? `Things to mention (facts the creator may use, exactly as written):\n${String(mention).slice(0, 2000)}` : 'Things to mention: nothing supplied, so mention no prices, dates or offers.',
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
  return {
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
  const out = {};
  pickSections(sections).forEach((s) => SECTION_KEYS[s].forEach((k) => { out[k] = full[k]; }));
  return Object.values(out).some((v) => v.length) ? out : null;
}

// Drafts the ticked sections. Throws copyAi.AiError when Claude isn't set up, can't be reached or answers with something that isn't a brief.
async function draftBrief({ brief, creator, products, sections, mention, avoid, guidelines }, { call = copyAi.callModel } = {}) {
  const { system, messages, sections: want } = buildMessages({ brief, creator, products, sections, mention, avoid, guidelines });
  const { text, model } = await call({ system, messages, maxTokens: 1500 });
  const suggestion = parseSuggestion(text, want);
  if (!suggestion) throw new copyAi.AiError('unreadable', "Couldn't draft the brief. Your saved text is unchanged.");
  return { suggestion, sections: want, model };
}

module.exports = { SYSTEM, LIMITS, SECTIONS, SECTION_KEYS, DRAFTABLE, draftableOf, buildMessages, normaliseBrief, parseSuggestion, draftBrief };
