'use strict';
// UGC briefs written by Claude (docs/ugc-module.md), through the app's one Claude client (lib/copyAi.js callModel: ANTHROPIC_API_KEY,
// COPY_AI_MODEL). A brief is a starting point the team edits, never sent to a creator without a person reading it.
// The model only knows what is passed in: product names and colours from ApparelMagic, the concept, and the team's direction. It is told not
// to invent product features, prices, discounts or claims, the same rule the AI Copy Assistant follows.

const copyAi = require('../copyAi');

const LIMITS = { hooks: 6, script: 12, shots: 12, dos: 8, donts: 8, caption_ideas: 4 };
const MAX_TEXT = 400;

const SYSTEM = [
  'You write briefs for user-generated content (UGC) creators who film short vertical videos for WNDRR, an Australian streetwear brand.',
  'The videos run as paid Meta ads (Instagram Reels and Stories, Facebook), so the first two seconds must stop the scroll.',
  'Write the way a creator talks to camera: casual, first person, Australian English, no marketing buzzwords.',
  'Use ONLY the facts you are given. Never invent product features, fabrics, fits, prices, discounts, offers, shipping promises or claims.',
  'If a detail is unknown, leave it out or tell the creator to show it rather than describe it.',
  'Answer with one JSON object and nothing else.',
].join(' ');

function productLine(p) {
  const bits = [p.product_name || p.style_code, p.colour ? `colour ${p.colour}` : null, p.size ? `size ${p.size}` : null].filter(Boolean);
  return `- ${bits.join(', ')} (style ${p.style_code})`;
}

function buildMessages({ brief, creator, products }) {
  const lines = [
    `Write a UGC brief for ${creator && creator.name ? creator.name : 'the creator'}.`,
    `Videos wanted: ${brief.videos_requested || 1}.`,
    brief.concept ? `Concept: ${brief.concept}.` : 'Concept: the creator\'s honest first impressions and how they wear it.',
    products && products.length ? `Products:\n${products.map(productLine).join('\n')}` : 'Products: none chosen yet. Keep the brief about the brand and the style of video.',
    brief.direction ? `What the team wants, in their words:\n${String(brief.direction).slice(0, 2000)}` : null,
    '',
    'Return JSON with exactly these keys:',
    '{"hooks": [5 opening lines, each under 12 words, spoken or on-screen in the first 2 seconds],',
    ' "script": [{"beat": "Hook|Show|Detail|Styling|Close", "line": "what they say", "shot": "what we see"}, 4 to 8 beats, 20 to 40 seconds in total],',
    ' "shots": [specific shots to capture, as short instructions],',
    ' "dos": [practical filming dos: light, framing, sound], "donts": [things to avoid],',
    ' "caption_ideas": [2 or 3 short captions for the post]}',
  ];
  return { system: SYSTEM, messages: [{ role: 'user', content: lines.filter((l) => l !== null).join('\n') }] };
}

const clip = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
const list = (v, n) => (Array.isArray(v) ? v.map(clip).filter(Boolean).slice(0, n) : []);

// The model's answer as a clean brief, or null when it isn't one. Tolerates a ```json fence and text around the object.
function parseBrief(text) {
  const raw = String(text || '').replace(/```(?:json)?/gi, '');
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let obj;
  try { obj = JSON.parse(raw.slice(start, end + 1)); } catch (_) { return null; }
  return normaliseBrief(obj);
}

// Also used for a brief a person edits on the page, so both are stored in the same shape.
function normaliseBrief(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const script = Array.isArray(obj.script)
    ? obj.script
      .filter((b) => b && typeof b === 'object')
      .map((b) => ({ beat: clip(b.beat).slice(0, 40), line: clip(b.line), shot: clip(b.shot) }))
      .filter((b) => b.line || b.shot)
      .slice(0, LIMITS.script)
    : [];
  const brief = {
    hooks: list(obj.hooks, LIMITS.hooks),
    script,
    shots: list(obj.shots, LIMITS.shots),
    dos: list(obj.dos, LIMITS.dos),
    donts: list(obj.donts, LIMITS.donts),
    caption_ideas: list(obj.caption_ideas, LIMITS.caption_ideas),
  };
  return brief.hooks.length || brief.script.length || brief.shots.length ? brief : null;
}

async function writeBrief({ brief, creator, products }, { call = copyAi.callModel } = {}) {
  const { system, messages } = buildMessages({ brief, creator, products });
  const { text, model } = await call({ system, messages, maxTokens: 3000 });
  const parsed = parseBrief(text);
  if (!parsed) {
    const err = new copyAi.AiError('unreadable', "Claude's answer wasn't a brief this page can read. Try again.");
    throw err;
  }
  return { brief: parsed, model };
}

module.exports = { SYSTEM, LIMITS, buildMessages, parseBrief, normaliseBrief, writeBrief };
