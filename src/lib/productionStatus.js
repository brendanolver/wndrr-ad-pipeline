// v2.6.8 (WNDRR, 15 Dec 2026): a product concept's Filmed, Edited and Uploaded to Meta follow what really happened, instead of being ticked
// by hand: footage in its Dropbox folder = Filmed, ads made by the video maker = Edited, an ad that reached Meta = Uploaded to Meta.
// They are the concept's one asset status (the same one Shooting, Editing, Final Approval and the Board use), so this only ever moves a
// status FORWARD, the same as ticking the box would (routes/creativeAssets.js PATCH /:id/status), with a line in its status history.
// Nothing is ever moved back, and a concept someone has moved further on by hand stays where it is. Still images keep their manual tick;
// v3.1.0: one uploaded and sent to Meta from its own row is Uploaded to Meta by itself too (afterStillDone).
const { STATUSES } = require('./statuses');
const { assertCanEnterFilming } = require('./rules');

// The milestones, as the product page's boxes have always set them (public/app.js DROP_MILESTONES)
const FILMED = 'filming';
const EDITED = 'qc';
const UPLOADED = 'uploaded_live';
const WHY = {
  [FILMED]: 'Automatic: footage found in Dropbox',
  [EDITED]: 'Automatic: ads made by the video maker',
  [UPLOADED]: 'Automatic: ad sent to Meta',
};

const rank = (s) => STATUSES.indexOf(s);
// the status to move to, or null when it's already there or further on
function nextStatus(current, atLeast) {
  if (rank(atLeast) < 0) return null;
  return rank(current) < rank(atLeast) ? atLeast : null;
}

// Moves one concept on to at least `atLeast`. Returns the new status, or null when nothing changed (already there, archived, killed, a still
// image, or a rule that keeps it out of filming: a New Drop style's untested concept stays for a person to decide).
// still: a still image is moved on too (only when the app itself sent it to Meta: v3.1.0).
async function advance(pool, assetId, atLeast, why = WHY[atLeast], { still = false } = {}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const a = (await client.query(
      `SELECT ca.id, ca.status, ca.format, ca.archived_at, ca.concept_dev_status, ca.concept_classification, ca.is_deliberate_trial, s.tier AS style_tier
         FROM creative_assets ca LEFT JOIN styles s ON s.id = ca.style_id WHERE ca.id = $1 FOR UPDATE OF ca`, [assetId]
    )).rows[0];
    const next = a && !a.archived_at && a.concept_dev_status !== 'killed' && (still || a.format !== 'static') ? nextStatus(a.status, atLeast) : null;
    if (!next) { await client.query('ROLLBACK'); return null; }
    if (next === FILMED) {
      try {
        assertCanEnterFilming({ styleTier: a.style_tier, conceptClassification: a.concept_classification, isDeliberateTrial: a.is_deliberate_trial });
      } catch (e) {
        await client.query('ROLLBACK');
        return null;
      }
    }
    await client.query('UPDATE creative_assets SET status = $1, updated_at = now() WHERE id = $2', [next, assetId]);
    await client.query('INSERT INTO status_history (creative_asset_id, from_status, to_status, changed_by) VALUES ($1, $2, $3, $4)', [assetId, a.status, next, why]);
    await client.query('COMMIT');
    return next;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// What each of a drop's product concepts has really reached: footage (asset id -> usable videos), ads made (a finished set with ads nobody
// hid) and ads in Meta. -> [{ asset_id, atLeast }], the furthest milestone for each one.
function targets({ concepts, footage = new Map(), madeIds = new Set(), uploadedIds = new Set() }) {
  return concepts.filter((c) => c.format !== 'static').map((c) => {
    const id = Number(c.id);
    const atLeast = uploadedIds.has(id) ? UPLOADED : madeIds.has(id) ? EDITED : (footage.get(id) || 0) > 0 ? FILMED : null;
    return atLeast && nextStatus(c.status, atLeast) ? { asset_id: id, atLeast } : null;
  }).filter(Boolean);
}

// Brings every product concept on the drop up to what's really happened (after footage is looked at, so ads made or sent before this
// existed count too). footage: asset id -> usable videos. Returns how many moved.
async function reconcileDrop(pool, dropId, footage = new Map()) {
  const concepts = (await pool.query(
    `SELECT ca.id, ca.status, ca.format
       FROM drop_product_plans p
       JOIN drop_product_plan_slots s ON s.plan_id = p.id
       JOIN creative_assets ca ON ca.id = s.fulfilled_by_asset_id
      WHERE p.drop_id = $1 AND ca.archived_at IS NULL AND ca.concept_dev_status <> 'killed'`, [dropId]
  )).rows;
  if (!concepts.length) return 0;
  const jobs = (await pool.query(
    `SELECT (j.brief->'team_concepts'->0->>'creative_asset_id')::int AS asset_id,
            count(v.id) FILTER (WHERE v.hidden_at IS NULL)::int AS shown,
            count(v.id) FILTER (WHERE v.meta_status = 'done')::int AS in_meta
       FROM ai_builder_jobs j LEFT JOIN ai_builder_videos v ON v.job_id = j.id
      WHERE j.drop_id = $1 AND j.runner = 'cloud' AND j.status = 'done' AND j.drop_creative_id IS NULL
        AND j.brief->'team_concepts'->0->>'creative_asset_id' ~ '^[0-9]+$'
      GROUP BY 1`, [dropId]
  )).rows;
  const madeIds = new Set(jobs.filter((j) => j.shown > 0 || j.in_meta > 0).map((j) => j.asset_id));
  const uploadedIds = new Set(jobs.filter((j) => j.in_meta > 0).map((j) => j.asset_id));
  let moved = 0;
  for (const t of targets({ concepts, footage, madeIds, uploadedIds })) {
    try {
      if (await advance(pool, t.asset_id, t.atLeast)) moved += 1;
    } catch (err) {
      console.error(`production status: couldn't move concept ${t.asset_id} on:`, err.message);
    }
  }
  return moved;
}

// A product concept's set of ads finished with ads to watch: it's Edited. (Not a whole-drop ad, a Mac job or a set that made nothing.)
async function afterJobDone(pool, jobId) {
  const r = (await pool.query(
    `SELECT j.drop_creative_id, j.brief->'team_concepts'->0->>'creative_asset_id' AS asset_id,
            (SELECT count(*)::int FROM ai_builder_videos v WHERE v.job_id = j.id AND v.hidden_at IS NULL) AS shown
       FROM ai_builder_jobs j WHERE j.id = $1 AND j.status = 'done' AND j.runner = 'cloud'`, [jobId]
  )).rows[0];
  if (!r || r.drop_creative_id || !/^[0-9]+$/.test(r.asset_id || '') || !r.shown) return null;
  return advance(pool, Number(r.asset_id), EDITED);
}

// One of a product concept's ads reached Meta (Meta made the ad): it's Uploaded to Meta. Live on Meta still comes from Meta's own numbers.
async function afterMetaDone(pool, videoId) {
  const r = (await pool.query(
    `SELECT j.drop_creative_id, j.brief->'team_concepts'->0->>'creative_asset_id' AS asset_id
       FROM ai_builder_videos v JOIN ai_builder_jobs j ON j.id = v.job_id WHERE v.id = $1 AND v.meta_status = 'done'`, [videoId]
  )).rows[0];
  if (!r || r.drop_creative_id || !/^[0-9]+$/.test(r.asset_id || '')) return null;
  return advance(pool, Number(r.asset_id), UPLOADED);
}

// v3.1.0: a still image uploaded on its concept's row reached Meta: that concept is Uploaded to Meta. A product concept moves on like a video
// one; an Overall Drop Creative one gets its Uploaded to Meta tick. A still sent from the Meta Upload page belongs to no concept.
async function afterStillDone(pool, uploadId) {
  const r = (await pool.query(
    `SELECT creative_asset_id, drop_creative_id FROM meta_uploads WHERE id = $1 AND from_concept AND meta_status = 'done'`, [uploadId]
  )).rows[0];
  if (!r) return null;
  if (r.creative_asset_id) return advance(pool, Number(r.creative_asset_id), UPLOADED, 'Automatic: still sent to Meta', { still: true });
  if (r.drop_creative_id) {
    const d = await pool.query(
      `UPDATE drop_creatives SET stage = 'uploaded', updated_at = now() WHERE id = $1 AND format = 'static' AND stage <> 'uploaded' RETURNING id`, [r.drop_creative_id]
    );
    return d.rows.length ? 'uploaded' : null;
  }
  return null;
}

// Never lets a status update get in the way of what called it: a problem is logged instead.
const quietly = (what, fn) => fn().catch((err) => console.error(`production status: ${what}:`, err.message));
const jobDoneLater = (pool, jobId) => quietly(`job ${jobId}`, () => afterJobDone(pool, jobId));
const metaDoneLater = (pool, videoId) => quietly(`video ${videoId}`, () => afterMetaDone(pool, videoId));
const stillDoneLater = (pool, uploadId) => quietly(`still ${uploadId}`, () => afterStillDone(pool, uploadId));

module.exports = { FILMED, EDITED, UPLOADED, WHY, nextStatus, advance, targets, reconcileDrop, afterJobDone, afterMetaDone, afterStillDone, jobDoneLater, metaDoneLater, stillDoneLater };
