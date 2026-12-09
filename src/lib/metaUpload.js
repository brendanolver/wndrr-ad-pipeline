// Meta Upload (v2.4.6): the small rules behind the Meta Upload page (src/routes/metaUpload.js).
// A video someone drags in (one the AI didn't make) is saved to Dropbox in pieces, then gets the same Meta template and the
// same paused-draft queue as the AI ads on Upcoming Drops.
const dbx = require('./dropbox');

const VIDEO_EXTENSIONS = ['.mp4', '.mov', '.m4v'];
const MAX_BYTES = 1024 * 1024 * 1024; // 1 GB: Meta's limit for a video it downloads from a link
const CHUNK_BYTES = 8 * 1024 * 1024; // each piece the browser sends (a multiple of 4 MB, as Dropbox likes)
const MAX_THUMB_BYTES = 600 * 1024;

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

module.exports = { VIDEO_EXTENSIONS, MAX_BYTES, CHUNK_BYTES, MAX_THUMB_BYTES, validVideoName, uploadPath, checkPiece, isJpeg, productList };
