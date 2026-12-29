// v3.1.0: one piece of a big file on its way from the browser to Dropbox (an upload session there: start, append, finish). Shared by Meta
// Upload (routes/metaUpload.js) and the AI Ads Builder's clips (routes/aiUploads.js). Both tables have the same columns for it: size,
// upload_status, upload_session, uploaded_bytes, file_path.
const mu = require('./metaUpload');
const dbx = require('./dropbox');

const TABLES = ['meta_uploads', 'ai_upload_clips'];

// row: { id, size, upload_session, uploaded_bytes }. place(): { client, target }, the Dropbox client and where the file goes (only asked for
// once the piece is the right one). check(): looks at the first piece before it's saved, and throws when it isn't the kind of file it says.
// -> { status, body } to answer the browser with. A piece that isn't the next one gets 409 with where to carry on from.
async function receivePiece({ db, table, row, offset, buffer, place, check = null }) {
  if (!TABLES.includes(table)) throw new Error('Unknown upload table');
  const data = Buffer.isBuffer(buffer) ? buffer : Buffer.alloc(0);
  const piece = mu.checkPiece({ size: row.size, uploaded: row.uploaded_bytes, offset, length: data.length });
  if (!piece.ok) return { status: 409, body: { error: 'That piece came out of order.', code: piece.error, uploaded_bytes: Number(row.uploaded_bytes) } };
  if (piece.first && check) await check(data);

  const { client, target } = await place();
  let session = row.upload_session;
  let saved = null;
  try {
    if (piece.first && piece.last) saved = await client.upload(target, data);
    else if (piece.first) session = await client.uploadStart(data);
    else if (!piece.last) await client.uploadAppend(session, offset, data);
    else saved = await client.uploadFinish(session, offset, target, data);
  } catch (err) {
    // Dropbox lost the upload (it keeps an unfinished one for a few days, or the offsets no longer match): start again from the top.
    if (err instanceof dbx.DropboxError && err.status === 409 && !piece.first) {
      await db.query(`UPDATE ${table} SET uploaded_bytes = 0, upload_session = NULL WHERE id = $1`, [row.id]);
      return { status: 409, body: { error: 'Dropbox lost the upload, so it starts again.', code: 'restart', uploaded_bytes: 0 } };
    }
    throw err;
  }
  const r = saved
    ? await db.query(
      `UPDATE ${table} SET uploaded_bytes = $3, upload_session = NULL, upload_status = 'ready', file_path = $4
        WHERE id = $1 AND uploaded_bytes = $2 RETURNING id`, [row.id, offset, piece.end, saved.path_display || saved.path_lower || target]
    )
    : await db.query(
      `UPDATE ${table} SET uploaded_bytes = $3, upload_session = $4 WHERE id = $1 AND uploaded_bytes = $2 RETURNING id`,
      [row.id, offset, piece.end, session]
    );
  if (!r.rowCount) {
    const now = (await db.query(`SELECT uploaded_bytes FROM ${table} WHERE id = $1`, [row.id])).rows[0];
    return { status: 409, body: { error: 'That piece came out of order.', code: 'out_of_order', uploaded_bytes: now ? Number(now.uploaded_bytes) : 0 } };
  }
  return { status: 200, body: { uploaded_bytes: piece.end, done: Boolean(saved) } };
}

module.exports = { receivePiece };
