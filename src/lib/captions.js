// v3.2.9: the captions written by lib/captionWriter.js, for the check window of Meta Upload and of a product's AI ads. The window opens at once with the fixed
// layout in each box; then it asks for the captions, a product at a time, and puts each in unless someone has typed there. A caption is kept with its ad, so
// opening the window again shows the same one (and costs nothing), until what it was written from changes or three days pass (stock and offers move on).
const crypto = require('crypto');
const writer = require('./captionWriter');
const library = require('./copyLibrary');
const liveCaptions = require('./liveCaptions');
const copyAi = require('./copyAi');

const VERSION = 1; // a change to how captions are written: the kept ones are written again
const KEEP_MS = 3 * 24 * 60 * 60 * 1000;
const TABLES = ['meta_uploads', 'ai_builder_videos'];
const NOTE = 'Written by AI from the caption sheet, your best-selling ads and the product\'s page. Change anything.';
const NOTE_BUNDLE = 'Written by AI, with the bundle\'s deal from the website. Change anything.';

// The voice needs Claude's better writer; where the key can't use it, the app's usual one writes.
const MODEL = () => process.env.CAPTION_AI_MODEL || 'claude-opus-5-6';
const CANT_USE = ['model_not_found', 'bad_request', 'auth_failed'];
async function callWriter(request, call = copyAi.callModel) {
  try {
    return await call({ ...request, env: { ...process.env, COPY_AI_MODEL: MODEL(), COPY_AI_EFFORT: 'medium' } });
  } catch (e) {
    if (!CANT_USE.includes(e.code)) throw e;
    return call(request);
  }
}

// what: the product code or the bundle's id
const keyOf = ({ what, hook, still }) => crypto.createHash('sha1').update(JSON.stringify([VERSION, what, String(hook || '').trim(), !!still])).digest('hex').slice(0, 16);
const table = (t) => { if (!TABLES.includes(t)) throw new Error('unknown table'); return t; };

// videos: [{ id, hook, still }] → Map id → the caption kept for it, if it still fits
async function kept(db, t, what, videos, now = Date.now()) {
  if (!videos.length) return new Map();
  const rows = (await db.query(`SELECT id, ai_caption FROM ${table(t)} WHERE id = ANY($1::int[]) AND ai_caption IS NOT NULL`, [videos.map((v) => v.id)])).rows;
  const byId = new Map(rows.map((r) => [r.id, r.ai_caption]));
  return new Map(videos.flatMap((v) => {
    const c = byId.get(v.id);
    return c && c.text && c.key === keyOf({ what, ...v }) && now - new Date(c.at).getTime() < KEEP_MS ? [[v.id, c.text]] : [];
  }));
}

async function references(db) {
  const [{ examples }, live] = await Promise.all([library.loadExamples(db), liveCaptions.load(db).catch(() => [])]);
  if (!(examples || []).length && !live.length) {
    throw Object.assign(new Error('The WNDRR copy library has not been loaded yet. An admin loads it in Settings > Copy Library.'), { status: 409, code: 'library_unavailable' });
  }
  return { sheet: examples || [], live };
}

// The first caption of each ad of one product or bundle. → [{ id, text }] (text null: nothing usable was written, so its box stays as it is)
async function first(db, t, { what, subject, videos, call }) {
  const have = await kept(db, t, what, videos);
  const need = videos.filter((v) => !have.has(v.id));
  if (need.length) {
    const refs = await references(db);
    // the latest ads (this product's first), so a new one doesn't open the same way as any of them
    const others = (await db.query(
      `SELECT c.text FROM (${TABLES.map((x) => `SELECT ai_caption->>'text' AS text, ai_caption->>'at' AS at, ai_caption->>'what' = $1 AS same FROM ${x} WHERE ai_caption IS NOT NULL AND NOT (id = ANY($2::int[]) AND '${x}' = $3)`).join(' UNION ALL ')}) c ORDER BY c.same DESC, c.at DESC LIMIT 12`,
      [what, need.map((v) => v.id), t])).rows.map((r) => r.text).filter(Boolean);
    const wrote = await writer.write({ ads: need, subject, ...refs, want: 1, previous: [...have.values(), ...others], call: (r) => callWriter(r, call) });
    for (const v of need) {
      const text = (wrote.get(v.id) || [])[0];
      if (!text) continue;
      have.set(v.id, text);
      await db.query(`UPDATE ${table(t)} SET ai_caption = $2::jsonb WHERE id = $1`, [v.id, JSON.stringify({ key: keyOf({ what, ...v }), what, text, at: new Date().toISOString() })]);
    }
  }
  return videos.map((v) => ({ id: v.id, text: have.get(v.id) || null }));
}

// Three more for one ad ("Write new text"), unlike the ones already shown.
async function options(db, { subject, video, previous = [], call }) {
  const refs = await references(db);
  const seen = (Array.isArray(previous) ? previous : []).map((x) => String(x || '').trim().slice(0, 2200)).filter(Boolean).slice(-9);
  const wrote = await writer.write({ ads: [video], subject, ...refs, want: 3, previous: seen, call: (r) => callWriter(r, call) });
  const texts = wrote.get(video.id) || [];
  if (!texts.length) throw new copyAi.AiError('rejected', 'The AI wrote nothing that keeps to what we know about it. Try again, or write it yourself.');
  return texts;
}

module.exports = { first, options, kept, keyOf, callWriter, NOTE, NOTE_BUNDLE, VERSION };
