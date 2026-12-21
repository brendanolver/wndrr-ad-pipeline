'use strict';
// A creator's Genre and Avatar tags (v3.0.7, WNDRR 21 Dec 2026): several of each, typed on the profile or picked from ones already used.
// Before v3.0.7 the spreadsheet import kept the "UGC Hub" sheet's Genre and Avatar columns in the creator's Notes as "GENRE: value" lines.
// moveFromNotesOnce moves those lines into the tags once, on the first boot of v3.0.7 (WNDRR asked for that, 21 Dec 2026). It only fills
// a creator's Genre or Avatar when it is empty, and every other line of the Notes stays exactly as it was.

const MAX_TAGS = 20;
const MAX_TAG_LENGTH = 40;
const MOVE_KEY = 'ugc-genre-avatar-from-notes-v1';
const FIELDS = { genres: 'Genre', avatars: 'Avatar' };

const tidy = (t) => String(t == null ? '' : t).replace(/\s+/g, ' ').trim();

// A cell of a sheet or an old Notes line: "influencer/content" or "UGC, lifestyle" are several tags.
const splitSheetTags = (text) => String(text == null ? '' : text).split(/[/,;|\n]+/).map(tidy).filter(Boolean);

// The same tag twice (whatever its capitals) is kept once, as first written.
function uniqueTags(list) {
  const seen = new Set();
  const out = [];
  for (const t of list.map(tidy).filter(Boolean)) {
    const k = t.toLowerCase();
    if (!seen.has(k)) { seen.add(k); out.push(t); }
  }
  return out;
}

// Notes → { genres, avatars, notes, moved }. A "Genre: …" or "Avatar: …" line moves only when that field is empty, all its tags fit
// (40 characters each, 20 at most) and it has a value; otherwise the line stays in the Notes. moved names the fields that changed.
const LINE = /^\s*(genres?|avatars?)\s*:\s*(.*)$/i;
function fromNotes(notes, current = {}) {
  const start = { genres: uniqueTags(current.genres || []), avatars: uniqueTags(current.avatars || []) };
  const out = { genres: [...start.genres], avatars: [...start.avatars] };
  const keep = [];
  const moved = new Set();
  for (const line of String(notes == null ? '' : notes).split(/\r?\n/)) {
    const m = LINE.exec(line);
    const field = m && (/^genre/i.test(m[1]) ? 'genres' : 'avatars');
    const tags = m ? splitSheetTags(m[2]) : [];
    const merged = m ? uniqueTags([...out[field], ...tags]) : [];
    if (m && !start[field].length && tags.length && tags.every((t) => t.length <= MAX_TAG_LENGTH) && merged.length <= MAX_TAGS) {
      out[field] = merged;
      moved.add(field);
    } else keep.push(line);
  }
  const left = keep.join('\n').replace(/^\s*\n+|\n+\s*$/g, '');
  return {
    genres: out.genres,
    avatars: out.avatars,
    notes: moved.size ? (left.trim() ? left : null) : (notes == null ? null : notes),
    moved: Object.keys(FIELDS).filter((f) => moved.has(f)),
  };
}

// Once, on the first boot with the genres and avatars columns: every creator's Genre and Avatar lines move out of the Notes, each change in
// the creator's history. One transaction with its marker: if anything fails nothing changes, and the next boot tries again.
async function moveFromNotesOnce(pool) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const mark = await client.query('INSERT INTO app_one_time_changes (change_key) VALUES ($1) ON CONFLICT DO NOTHING RETURNING change_key', [MOVE_KEY]);
    if (!mark.rowCount) { await client.query('ROLLBACK'); return { ran: false, moved: 0 }; }
    const rows = (await client.query("SELECT id, notes, genres, avatars FROM ugc_creators WHERE NULLIF(btrim(notes), '') IS NOT NULL ORDER BY id FOR UPDATE")).rows;
    let n = 0;
    for (const row of rows) {
      const r = fromNotes(row.notes, row);
      if (!r.moved.length) continue;
      await client.query('UPDATE ugc_creators SET genres = $2, avatars = $3, notes = $4, updated_at = now() WHERE id = $1', [row.id, r.genres, r.avatars, r.notes]);
      const names = r.moved.map((f) => FIELDS[f]);
      await client.query('INSERT INTO ugc_events (creator_id, kind, message) VALUES ($1, $2, $3)',
        [row.id, 'notes_moved', `${names.join(' and ')} moved out of Notes into ${names.length > 1 ? 'their own fields' : 'its own field'}.`]);
      n += 1;
    }
    await client.query('COMMIT');
    return { ran: true, moved: n };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { MAX_TAGS, MAX_TAG_LENGTH, MOVE_KEY, FIELDS, tidy, splitSheetTags, uniqueTags, fromNotes, moveFromNotesOnce };
