// One-time Creative Playbook refresh (v1.9.8, approved by WNDRR on 1 Dec 2026).
//
// Replaces the eight placeholder Creative Playbook concepts with the five that WNDRR's own Meta results support (#081 TOM and #028 MOF,
// Nov 2025 - Nov 2026), ranked, each with its best-performing Meta ad as the reference link. Then, on Upcoming Drops only, it takes out
// the Playbook concepts that nobody has touched yet, so the product page tops itself up from the new Playbook the next time it is opened
// (loadProductPlan -> POST /drop-product-plans -> generateOrTopUpPlan, the app's existing top-up).
//
// What it never does:
//   * delete a Playbook entry: the old ones are DEACTIVATED and stay in Settings (restorable);
//   * touch a concept that anyone has started: assigned, booked, filmed, edited, approved, written up (hook, script, notes, references,
//     target date) or archived/killed. Those stay exactly where they are, with their names;
//   * touch a drop that has already launched, or a manually added (New/Test) concept;
//   * delete a creative asset: untouched ones are ARCHIVED through the concept lifecycle (logged, restorable), then their slot is removed,
//     the same order the "remove concept" route uses.
//
// Runs once: a row in app_one_time_changes records it, so a later Settings edit is never undone by a redeploy. Every step is idempotent,
// so if a start-up is interrupted part-way the next start-up finishes the job. An advisory lock stops two instances running it at once.

const CHANGE_KEY = 'creative-playbook-evidence-refresh-2026-12';
const LOCK_KEY = 815001; // pg advisory lock id for this change only
const ARCHIVE_REASON = 'Creative Playbook refresh (v1.9.8): replaced by the evidence-backed Playbook before anyone started it';
const ADDED_BY = 'Creative Playbook refresh (v1.9.8)';

// In rank order. `reuse` lists existing Playbook names (case-insensitive) whose row becomes this concept, so drop concepts already linked
// to that row pick up the new name's reference straight away. Reference = the concept's best ad in #081/#028 (most purchases at the
// lowest CPA relative to its campaign's average).
const PLAYBOOK = [
  { name: 'In the Wild', format: 'video', reuse: ['in the wild', 'itw'],
    link: 'https://www.instagram.com/p/Ddptp4tg5xL/', note: 'Genesis Heavy Weight Tee, #081: 68 purchases at $45.56' },
  { name: 'Concrete Flatlay', format: 'static', reuse: ['concrete flatlay', 'concrete flat lay', 'flatlay photo', 'flat lay photo'],
    link: 'https://www.instagram.com/p/DaMrmv_AtRS/', note: 'International Hood Sweat, #028: 102 purchases at $22.44' },
  { name: 'Concrete Drop', format: 'video', reuse: ['concrete drop', 'flaylay video', 'flatlay video', 'flat lay video'],
    link: 'https://www.instagram.com/p/DXyO6c6APKd/', note: 'Havok Rugby, #028: 78 purchases at $24.13' },
  { name: 'Rug Drop', format: 'video', reuse: ['rug drop'],
    link: 'https://www.instagram.com/p/DW2368NAB2h/', note: 'Mantra Box Fit Tee, #028: 288 purchases at $24.15' },
  { name: 'Styling', format: 'video', reuse: ['styling'],
    link: 'https://www.instagram.com/p/DW25rSFgBmU/', note: 'Mantra Box Fit Tee, #028: 315 purchases at $25.72' },
];

const key = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();

// Playbook step: one transaction. Returns { kept, added, deactivated } (names).
async function refreshPlaybook(client) {
  const rows = (await client.query('SELECT id, name, rank, active, reference_id FROM proven_winners ORDER BY rank ASC, id ASC')).rows;
  const used = new Set();
  const out = { kept: [], added: [], deactivated: [] };
  const targetIds = [];
  for (const c of PLAYBOOK) {
    // exact new name first, then the listed old names in order
    let row = rows.find((r) => !used.has(r.id) && key(r.name) === key(c.name));
    if (!row) for (const old of c.reuse) { row = rows.find((r) => !used.has(r.id) && key(r.name) === old); if (row) break; }
    let id;
    if (row) {
      id = row.id;
      await client.query(
        `UPDATE proven_winners SET name = $1, default_format = $2, default_classification = 'tested_proven', active = true, updated_at = now() WHERE id = $3`,
        [c.name, c.format, id]);
      out.kept.push(row.name === c.name ? c.name : `${row.name} -> ${c.name}`);
    } else {
      id = (await client.query(
        `INSERT INTO proven_winners (name, rank, active, default_format, default_classification) VALUES ($1, 0, true, $2, 'tested_proven') RETURNING id`,
        [c.name, c.format])).rows[0].id;
      out.added.push(c.name);
    }
    used.add(id);
    targetIds.push(id);
    // reference: a NEW Reference Library record (an existing one someone made is left alone), unless the entry already points at this link
    const cur = (await client.query(
      'SELECT rl.link FROM proven_winners pw LEFT JOIN reference_library rl ON rl.id = pw.reference_id WHERE pw.id = $1', [id])).rows[0];
    if (!cur || cur.link !== c.link) {
      const refId = (await client.query(
        `INSERT INTO reference_library (link, comment, idea_type, added_by) VALUES ($1, $2, 'bau', $3) RETURNING id`,
        [c.link, `${c.name} (Creative Playbook reference): ${c.note}`, ADDED_BY])).rows[0].id;
      await client.query('UPDATE proven_winners SET reference_id = $1, updated_at = now() WHERE id = $2', [refId, id]);
    }
  }
  const others = rows.filter((r) => !used.has(r.id));
  for (const r of others) {
    if (r.active) {
      await client.query('UPDATE proven_winners SET active = false, updated_at = now() WHERE id = $1', [r.id]);
      out.deactivated.push(r.name);
    }
  }
  // ranks: the five first in the agreed order, then everything else in its previous order (same 1..N rewrite the Settings reorder does)
  const order = [...targetIds, ...others.map((r) => r.id)];
  for (let i = 0; i < order.length; i += 1) {
    await client.query('UPDATE proven_winners SET rank = $1 WHERE id = $2', [i + 1, order[i]]);
  }
  return out;
}

// Playbook slots on Upcoming Drops (launch today or later, Sydney time) whose concept nobody has touched. Strict on purpose: any sign of
// work keeps the slot. A slot whose asset is missing altogether is also stale (nothing to lose).
const UNTOUCHED_SLOTS_SQL = `
  SELECT s.id AS slot_id, s.plan_id, s.fulfilled_by_asset_id AS asset_id, s.concept_name
    FROM drop_product_plan_slots s
    JOIN drop_product_plans p ON p.id = s.plan_id
    JOIN drops d ON d.id = p.drop_id
    LEFT JOIN creative_assets ca ON ca.id = s.fulfilled_by_asset_id
    LEFT JOIN planning_settings ps ON ps.id = 1
   WHERE s.source = 'proven'
     AND d.launch_date >= (now() AT TIME ZONE 'Australia/Sydney')::date
     AND (s.fulfilled_by_asset_id IS NULL OR (
           ca.status = 'not_started' AND ca.archived_at IS NULL AND ca.concept_dev_status = 'not_started'
       AND ca.concept_assignee IS NULL AND ca.strategy_owner IS NULL AND ca.filming_owner IS NULL AND ca.qc_owner IS NULL
       AND (ca.editing_owner IS NULL OR ca.editing_owner = ps.drop_default_editor)
       AND ca.target_date IS NULL AND ca.shoot_plan_item_id IS NULL
       AND COALESCE(ca.angle, '') = '' AND COALESCE(ca.hook, '') = '' AND COALESCE(ca.execution, '') = '' AND COALESCE(ca.script_notes, '') = ''
       AND COALESCE(ca.reference_note, '') = '' AND COALESCE(ca.talent_requirement, '') = '' AND COALESCE(ca.location, '') = ''
       AND COALESCE(ca.props_notes, '') = '' AND COALESCE(ca.headline, '') = '' AND COALESCE(ca.supporting_copy, '') = ''
       AND COALESCE(cardinality(ca.reference_links), 0) = 0
       AND COALESCE(ca.reference_items, '[]'::jsonb) = '[]'::jsonb AND COALESCE(ca.hook_variations, '[]'::jsonb) = '[]'::jsonb
       AND COALESCE(ca.shots, '[]'::jsonb) = '[]'::jsonb
       AND ca.editing_started_at IS NULL AND ca.editing_submitted_at IS NULL AND ca.submitted_for_review_at IS NULL AND ca.reviewed_at IS NULL
       AND ca.final_approval_status = 'pending' AND ca.final_approved_at IS NULL AND ca.ad_setup_approved_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM shoot_schedule ss WHERE ss.creative_asset_id = ca.id)
       AND NOT EXISTS (SELECT 1 FROM final_edits fe WHERE fe.creative_asset_id = ca.id)
       AND NOT EXISTS (SELECT 1 FROM ad_setups au WHERE au.creative_asset_id = ca.id)
     ))
   ORDER BY s.plan_id, s.slot_rank`;

// Renumber a plan's remaining slots 1..N in their existing order (slot_rank is UNIQUE per plan, so go through negatives first).
async function renumberPlan(client, planId) {
  await client.query('UPDATE drop_product_plan_slots SET slot_rank = -slot_rank WHERE plan_id = $1 AND slot_rank > 0', [planId]);
  await client.query(
    `UPDATE drop_product_plan_slots s SET slot_rank = r.rn
       FROM (SELECT id, ROW_NUMBER() OVER (ORDER BY slot_rank DESC, id) AS rn FROM drop_product_plan_slots WHERE plan_id = $1) r
      WHERE s.id = r.id`, [planId]);
}

async function refreshUpcomingPlans(pool, lifecycle) {
  const stale = (await pool.query(UNTOUCHED_SLOTS_SQL)).rows;
  const plans = new Set();
  for (const s of stale) {
    // archive first (idempotent), then remove the slot: if anything fails in between, the next start-up finishes the job
    if (s.asset_id) await lifecycle.applyAction(s.asset_id, 'archive', null, { reason: ARCHIVE_REASON });
    await pool.query('DELETE FROM drop_product_plan_slots WHERE id = $1', [s.slot_id]);
    plans.add(s.plan_id);
  }
  for (const planId of plans) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await renumberPlan(client, planId);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }
  return { removed: stale.length, plans: plans.size };
}

// Entry point (called once at start-up, after the migrations). Returns a summary; { already: true } when it has run before.
async function applyPlaybookRefresh(pool, { lifecycle = require('./conceptLifecycle') } = {}) {
  const lockClient = await pool.connect();
  try {
    await lockClient.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
    const done = await lockClient.query('SELECT 1 FROM app_one_time_changes WHERE change_key = $1', [CHANGE_KEY]);
    if (done.rows.length) return { already: true };

    await lockClient.query('BEGIN');
    let playbook;
    try {
      playbook = await refreshPlaybook(lockClient);
      await lockClient.query('COMMIT');
    } catch (err) {
      await lockClient.query('ROLLBACK').catch(() => {});
      throw err;
    }
    const plans = await refreshUpcomingPlans(pool, lifecycle);
    await lockClient.query('INSERT INTO app_one_time_changes (change_key) VALUES ($1) ON CONFLICT (change_key) DO NOTHING', [CHANGE_KEY]);
    return { already: false, playbook, plans };
  } finally {
    await lockClient.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => {});
    lockClient.release();
  }
}

module.exports = { CHANGE_KEY, PLAYBOOK, UNTOUCHED_SLOTS_SQL, applyPlaybookRefresh, refreshPlaybook, refreshUpcomingPlans, renumberPlan };
