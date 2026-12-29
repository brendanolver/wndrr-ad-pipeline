// v3.1.0: one piece of a big file on its way from the browser to Dropbox (an upload session there: start, append, finish). Shared by Meta
// Upload (routes/metaUpload.js) and the AI Ads Builder's clips (routes/aiUploads.js). Both tables have the same columns for it: size,
// upload_status, upload_session, uploaded_bytes, file_path.
const mu = require('./metaUpload');
const dbx = require('./dropbox');

const TABLES = ['meta_uploads', 'ai_upload_clips'];

// row: { id, size, upload_session, uploaded_bytes }. place(): { client, target }, the Dropbox client and where the file goes (only asked for
// once the piece is the right one). check(): looks at the first piece before it's saved, and throws when it isn't the kind of file it says.
// -> { status, body } to answer the browser with. A piece that isn't the next one gets 409 with where to carry on from.
//
// v3.1.4: the browser sends a piece again when it hears nothing for a while, and the first one may still be on its way to Dropbox. So a file's
// pieces are taken one at a time, each looking at where the file has got to by then.
const turns = new Map(); // "table:id" -> its last piece
async function receivePiece(ask) {
  if (!TABLES.includes(ask.table)) throw new Error('Unknown upload table');
  const key = `${ask.table}:${ask.row.id}`;
  const mine = (turns.get(key) || Promise.resolve()).catch(() => {}).then(() => takePiece(ask));
  turns.set(key, mine);
  try {
    return await mine;
  } finally {
    if (turns.get(key) === mine) turns.delete(key);
  }
}

async function takePiece({ db, table, row: asked, offset, buffer, place, check = null }) {
  const latest = (await db.query(`SELECT uploaded_bytes, upload_session, upload_status FROM ${table} WHERE id = $1`, [asked.id])).rows[0];
  const row = { ...asked, ...latest };
  if (row.upload_status && row.upload_status !== 'uploading') return { status: 200, body: { uploaded_bytes: Number(row.uploaded_bytes), done: true } };
  const data = Buffer.isBuffer(buffer) ? buffer : Buffer.alloc(0);
  const piece = mu.checkPiece({ size: row.size, uploaded: row.uploaded_bytes, offset, length: data.length });
  if (!piece.ok) return { status: 409, body: { error: 'That piece came out of order.', code: piece.error, uploaded_bytes: Number(row.uploaded_bytes) } };
  if (piece.first && check) await check(data);

  const { client, target } = await place();
  let session = row.upload_session;
  let saved = null;
  let end = piece.end;
  try {
    if (piece.first && piece.last) saved = await client.upload(target, data);
    else if (piece.first) session = await client.uploadStart(data);
    else if (!piece.last) await client.uploadAppend(session, offset, data);
    else saved = await client.uploadFinish(session, offset, target, data);
  } catch (err) {
    // Dropbox has more of it than we wrote down (the app restarted, or its answer was lost, just as a piece got there): carry on from there
    const has = err instanceof dbx.DropboxError ? err.correctOffset : null;
    const more = has > offset && has <= Number(row.size) && !piece.first;
    if (more && has < Number(row.size)) {
      await db.query(`UPDATE ${table} SET uploaded_bytes = $3 WHERE id = $1 AND uploaded_bytes = $2 RETURNING id`, [row.id, offset, has]);
      return { status: 409, body: { error: 'That piece is there already.', code: 'out_of_order', uploaded_bytes: has } };
    }
    // Dropbox lost the upload (it keeps an unfinished one for a few days, or the offsets no longer match): start again from the top.
    if (more) { // all of it is there, and only saving it was left (Dropbox was busy)
      saved = await client.uploadFinish(session, has, target, Buffer.alloc(0));
      end = has;
    } else if (err instanceof dbx.DropboxError && err.status === 409 && !piece.first) {
      await db.query(`UPDATE ${table} SET uploaded_bytes = 0, upload_session = NULL WHERE id = $1`, [row.id]);
      return { status: 409, body: { error: 'Dropbox lost the upload, so it starts again.', code: 'restart', uploaded_bytes: 0 } };
    } else throw err;
  }
  const r = saved
    ? await db.query(
      `UPDATE ${table} SET uploaded_bytes = $3, upload_session = NULL, upload_status = 'ready', file_path = $4
        WHERE id = $1 AND uploaded_bytes = $2 RETURNING id`, [row.id, offset, end, saved.path_display || saved.path_lower || target]
    )
    : await db.query(
      `UPDATE ${table} SET uploaded_bytes = $3, upload_session = $4 WHERE id = $1 AND uploaded_bytes = $2 RETURNING id`,
      [row.id, offset, piece.end, session]
    );
  if (!r.rowCount) {
    const now = (await db.query(`SELECT uploaded_bytes FROM ${table} WHERE id = $1`, [row.id])).rows[0];
    return { status: 409, body: { error: 'That piece came out of order.', code: 'out_of_order', uploaded_bytes: now ? Number(now.uploaded_bytes) : 0 } };
  }
  return { status: 200, body: { uploaded_bytes: end, done: Boolean(saved) } };
}

module.exports = { receivePiece };
