// Meta Upload (v2.4.6): the small rules behind the Meta Upload page (src/routes/metaUpload.js).
// A video someone drags in (one the AI didn't make) is saved to Dropbox in pieces, then gets the same Meta template and the
// same paused-draft queue as the AI ads on Upcoming Drops.
const dbx = require('./dropbox');

const VIDEO_EXTENSIONS = ['.mp4', '.mov', '.m4v'];
const MAX_BYTES = 1024 * 1024 * 1024; // 1 GB: Meta's limit for a video it downloads from a link
const CHUNK_BYTES = 8 * 1024 * 1024; // each piece the browser sends (a multiple of 4 MB, as Dropbox likes)
const MAX_THUMB_BYTES = 600 * 1024;
const MAX_FRAMES = 5; // stills sent to read the text on screen (v2.4.7)
const MAX_FRAME_BYTES = 600 * 1024;

const extOf = (name) => {
  const m = /\.[a-z0-9]+$/i.exec(String(name || ''));
  return m ? m[0].toLowerCase() : '';
};

function validVideoName(name) {
  return VIDEO_EXTENSIONS.includes(extOf(name)) && dbx.safeName(name).length > extOf(name).length;
}

// Where an uploaded video is kept: <WNDRR>/AI ADS BUILDER/META UPLOADS/<2026-12>/<file name>.
function uploadPath(base, fileName, date) {
  const month = String(date || '').slice(0, 7) || new Date().toISOString().slice(0, 7);
  return dbx.joinPath(base, 'AI ADS BUILDER', 'META UPLOADS', month, dbx.safeName(fileName));
}

// One piece of an upload: is it the piece the app expects next, and is it the last one?
function checkPiece({ size, uploaded, offset, length }) {
  if (!Number.isSafeInteger(offset) || offset !== Number(uploaded)) return { ok: false, error: 'out_of_order' };
  if (!length) return { ok: false, error: 'empty' };
  if (length > CHUNK_BYTES) return { ok: false, error: 'too_big' };
  const end = offset + length;
  if (end > Number(size)) return { ok: false, error: 'past_end' };
  return { ok: true, end, first: offset === 0, last: end === Number(size) };
}

const isJpeg = (buf) => Buffer.isBuffer(buf) && buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;

// The products to pick from: each drop's styles grouped into products (one per product code), newest drop first.
// rows: { drop_id, drop_label, launch_date, style_code, style_name }; productCodeOf: style code -> product code.
function productList(rows, productCodeOf) {
  const seen = new Map();
  for (const r of rows) {
    const code = productCodeOf(r.style_code);
    if (!code) continue;
    const key = `${r.drop_id}|${code}`;
    if (seen.has(key)) continue;
    seen.set(key, {
      drop_id: r.drop_id,
      product_code: code,
      name: String(r.style_name || code).replace(/\s+/g, ' ').trim(),
      drop: r.drop_label || '',
      launch_date: r.launch_date || null,
    });
  }
  return [...seen.values()];
}

// v2.4.7: the Concept box is a pick list of the team's approved concepts (the same list as Ad Matching). A concept typed before
// that, in any capitals ("Concrete Drop"), is saved with the approved spelling ("CONCRETE DROP"); anything else is kept as it is.
function approvedConcept(list, value) {
  const clean = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  if (!clean) return null;
  const hit = (list || []).find((c) => String(c.name || '').toLowerCase() === clean.toLowerCase());
  return hit ? hit.name : clean;
}

// v2.4.7: reading the words laid over the video (the hook) from a few stills of its first seconds.
// (WNDRR, 10 Dec 2026: "text on screen, can it not read the video and add it in?")
function readTextPrompt(stills) {
  return {
    system: 'You read the words shown on screen in short vertical video ads for WNDRR, an Australian clothing brand. You copy text exactly; you never write your own.',
    text: `${stills === 1 ? 'This is a still' : `These are ${stills} stills, in order,`} from the start of one video ad.

Write out the caption laid over the video (the hook), exactly as it's written: the same words, spelling, capitals, punctuation and emoji. If it's split across the stills, or builds up a few words at a time, give the whole caption once, in reading order.

Leave out: logos and prints on the clothes (the WNDRR logo, graphics, slogans on a tee), phone or app screens, watermarks, usernames, and price tags.

If there is no caption on screen, answer with an empty text.

Answer with JSON only: {"text": "the caption"}`,
  };
}

// What came back, tidied: '' when there's no caption.
function readTextAnswer(raw) {
  let s = String(raw == null ? '' : raw).trim();
  const m = /\{[\s\S]*\}/.exec(s);
  let fromJson = false;
  if (m) {
    try {
      const j = JSON.parse(m[0]);
      s = typeof j.text === 'string' ? j.text : '';
      fromJson = true;
    } catch (e) { /* not JSON: use the words as they are */ }
  }
  s = s.replace(/\s+/g, ' ').trim();
  if (!fromJson && /^["“'].*["”']$/.test(s)) s = s.slice(1, -1).trim();
  if (/^(none|no text|no caption|n\/a|empty)\.?$/i.test(s)) return '';
  return s.slice(0, 300);
}

// A still sent by the browser (a data: URL or plain base64) -> the JPEG, or null.
function frameBuffer(value) {
  const b64 = String(value == null ? '' : value).replace(/^data:image\/jpeg;base64,/, '');
  if (!b64 || b64.length > Math.ceil(MAX_FRAME_BYTES / 3) * 4 + 4) return null;
  const buf = Buffer.from(b64, 'base64');
  return isJpeg(buf) && buf.length <= MAX_FRAME_BYTES ? buf : null;
}

module.exports = {
  VIDEO_EXTENSIONS, MAX_BYTES, CHUNK_BYTES, MAX_THUMB_BYTES, MAX_FRAMES, MAX_FRAME_BYTES,
  validVideoName, uploadPath, checkPiece, isJpeg, productList, approvedConcept, readTextPrompt, readTextAnswer, frameBuffer,
};
