// v3.1.1 (WNDRR, 29 Dec 2026: "i keep asking it to change the song and it wont"): every song an ad has had, across all its versions, for a note that
// asks for another one. The video maker never goes back to any of them (its scripts/songs.mjs).
// jobId: the set the note is about. Follows it back through Make again with changes, Song & hook and Edit & Regenerate to the first one made.
const { cleanSongSource } = require('./aiCloud');

const MAX_SONGS_HAD = 60;

async function songsHad(db, jobId) {
  const rows = (await db.query(
    `WITH RECURSIVE versions AS (
       SELECT id, brief->'cloud' AS cloud FROM ai_builder_jobs WHERE id = $1
       UNION
       SELECT j.id, j.brief->'cloud' FROM ai_builder_jobs j JOIN versions v
         ON j.id < v.id AND j.id::text = COALESCE(v.cloud->'feedback'->>'from_job_id', v.cloud->'regen_of'->>'from_job_id', v.cloud->'remake'->>'from_job_id')
     )
     SELECT a.recipe->'song' AS song FROM ai_builder_videos a JOIN versions v ON v.id = a.job_id
      WHERE jsonb_typeof(a.recipe->'song') = 'object' ORDER BY a.id DESC`, [jobId])).rows;
  const seen = new Set();
  const out = [];
  rows.forEach((r) => {
    const song = cleanSongSource(r.song);
    const key = song && (song.library || String(song.dropbox || song.reference).toLowerCase());
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push(song);
  });
  return out.slice(0, MAX_SONGS_HAD);
}

module.exports = { songsHad };
