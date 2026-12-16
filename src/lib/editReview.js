// v2.8.6 (WNDRR, 16 Dec 2026, "Creative Production – Introduce Review Status"): which edits the team still has to look at.
// Every edit the video maker makes starts unreviewed (ai_builder_videos.reviewed = false). It stays that way until someone on the team
// marks it reviewed, picks it, or hides it; opening, playing or reading about it changes nothing. The status is the team's, not one
// person's. Unpicking keeps it reviewed, and Meta uploads never change it (review and upload are separate).
//
// Edits made before this all came in as reviewed (db/schema.sql). WNDRR: "Default older batches to reviewed and mark the latest unpicked and
// unuploaded batch as unreviewed", using picks and uploads as evidence the team has seen a set. So, once (unreviewLatestOnce): for each
// concept on each product, its newest finished set (the one View Edits opens on as Latest Edits) is unreviewed again, unless an edit in it
// was picked or sent to Meta. Edits of a set still being made are new, so they're unreviewed too. Hidden edits stay reviewed.

const CHANGE_KEY = 'edit-review-latest-2026-12-16';
const LOCK_KEY = 815013;

const busy = (status) => status === 'queued' || status === 'working';

// rows: one per edit of the product concepts' cloud sets, with its set:
//   { id, job_id, job_status, job_created_at, drop_id, product_code, asset_id, hidden, picked, meta_status }
// Returns the ids of the edits to unreview. Sets are compared newest first, as the product page lists them (created_at, then id).
function latestToUnreview(rows) {
  const concepts = new Map(); // `${drop}|${product}|${asset}` -> Map(job_id -> { status, created, edits })
  for (const r of rows || []) {
    if (!r || !r.asset_id || !r.drop_id || !r.product_code) continue;
    const key = `${r.drop_id}|${r.product_code}|${r.asset_id}`;
    if (!concepts.has(key)) concepts.set(key, new Map());
    const jobs = concepts.get(key);
    if (!jobs.has(r.job_id)) jobs.set(r.job_id, { id: r.job_id, status: r.job_status, created: new Date(r.job_created_at).getTime() || 0, edits: [] });
    jobs.get(r.job_id).edits.push(r);
  }
  const out = [];
  for (const jobs of concepts.values()) {
    const sets = [...jobs.values()].sort((a, b) => b.created - a.created || b.id - a.id);
    // a set still being made: its edits are new
    sets.filter((s) => busy(s.status)).forEach((s) => s.edits.filter((e) => !e.hidden).forEach((e) => out.push(e.id)));
    const latest = sets.find((s) => !busy(s.status) && s.edits.some((e) => !e.hidden));
    if (!latest) continue;
    const seen = latest.edits.some((e) => e.picked || e.meta_status);
    if (!seen) latest.edits.filter((e) => !e.hidden).forEach((e) => out.push(e.id));
  }
  return out;
}

async function unreviewLatestOnce(pool) {
  const { runOnce, inTransaction } = require('./playbookRefresh');
  return runOnce(pool, CHANGE_KEY, LOCK_KEY, (client) => inTransaction(client, async () => {
    const rows = (await client.query(
      `SELECT v.id, v.job_id, j.status AS job_status, j.created_at AS job_created_at, j.drop_id, j.product_code,
              NULLIF(j.brief->'team_concepts'->0->>'creative_asset_id', '')::int AS asset_id,
              (v.hidden_at IS NOT NULL) AS hidden, v.picked, v.meta_status
         FROM ai_builder_videos v JOIN ai_builder_jobs j ON j.id = v.job_id
        WHERE j.runner = 'cloud' AND j.drop_id IS NOT NULL AND j.product_code IS NOT NULL
          AND (j.brief->'team_concepts'->0->>'creative_asset_id') ~ '^[0-9]+$'`
    )).rows;
    const ids = latestToUnreview(rows);
    // only edits nobody has reviewed by hand since the column came in
    const r = ids.length
      ? await client.query('UPDATE ai_builder_videos SET reviewed = false WHERE id = ANY($1::int[]) AND reviewed_at IS NULL AND NOT picked RETURNING id', [ids])
      : { rowCount: 0 };
    return { unreviewed: r.rowCount, of: rows.length };
  }));
}

module.exports = { latestToUnreview, unreviewLatestOnce, CHANGE_KEY, LOCK_KEY };
