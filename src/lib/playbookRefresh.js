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
// v1.9.9: Rug Drop and Styling use a non-Mantra example (WNDRR's call: the Mantra launch was an outlier), and every reference carries its Meta ad + creative so its tile can show the ad's cover.
const PLAYBOOK = [
  { name: 'In the Wild', format: 'video', reuse: ['in the wild', 'itw'], metaAdId: '120254048908770754', metaCreativeId: '943856858777314',
    link: 'https://www.instagram.com/p/Ddptp4tg5xL/', note: 'Genesis Heavy Weight Tee, #081: 68 purchases at $45.56' },
  { name: 'Concrete Flatlay', format: 'static', reuse: ['concrete flatlay', 'concrete flat lay', 'flatlay photo', 'flat lay photo'], metaAdId: '120251648056130754', metaCreativeId: '1472153184663221',
    link: 'https://www.instagram.com/p/DaMrmv_AtRS/', note: 'International Hood Sweat, #028: 102 purchases at $22.44' },
  { name: 'Concrete Drop', format: 'video', reuse: ['concrete drop', 'flaylay video', 'flatlay video', 'flat lay video'], metaAdId: '120251219502580754', metaCreativeId: '998642876054126',
    link: 'https://www.instagram.com/p/DXyO6c6APKd/', note: 'Havok Rugby, #028: 78 purchases at $24.13' },
  { name: 'Rug Drop', format: 'video', reuse: ['rug drop'], metaAdId: '120254048908760754', metaCreativeId: '1346060350738570',
    link: 'https://www.instagram.com/p/Ddz4Y7vA1xZ/', note: 'Doomsday Box Fit Tee, #081: 26 purchases at $60.20' },
  { name: 'Styling', format: 'video', reuse: ['styling'], metaAdId: '120247792433590754', metaCreativeId: '1192553766179241',
    link: 'https://www.instagram.com/p/DXdr2D7ACkZ/', note: 'Motif + Reaper Layered L/S Tees, #028: 56 purchases at $32.61' },
];
// The links v1.9.8 set (Mantra) -- a reference still holding one of these was set by that release, not by a person, so v1.9.9 may replace it.
const SUPERSEDED_LINKS = { 'Rug Drop': ['https://www.instagram.com/p/DW2368NAB2h/'], Styling: ['https://www.instagram.com/p/DW25rSFgBmU/'] };
const CHANGE_KEY_2 = 'creative-playbook-references-2026-12b';

const key = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();

// A NEW Reference Library record for a Playbook concept (an existing one a person made is never edited). preview_status stays NULL so the preview backfill picks it up.
async function insertReference(db, c, addedBy = ADDED_BY) {
  return (await db.query(
    `INSERT INTO reference_library (link, comment, idea_type, added_by, meta_ad_id, meta_creative_id) VALUES ($1, $2, 'bau', $3, $4, $5) RETURNING id`,
    [c.link, `${c.name} (Creative Playbook reference): ${c.note}`, addedBy, c.metaAdId || null, c.metaCreativeId || null])).rows[0].id;
}

// Run `fn` once per database: advisory lock + app_one_time_changes marker (the marker is written only after `fn` finishes, so an interrupted run is finished by the next start-up).
async function runOnce(pool, changeKey, lockKey, fn) {
  const lockClient = await pool.connect();
  try {
    await lockClient.query('SELECT pg_advisory_lock($1)', [lockKey]);
    const done = await lockClient.query('SELECT 1 FROM app_one_time_changes WHERE change_key = $1', [changeKey]);
    if (done.rows.length) return { already: true };
    const result = await fn(lockClient);
    await lockClient.query('INSERT INTO app_one_time_changes (change_key) VALUES ($1) ON CONFLICT (change_key) DO NOTHING', [changeKey]);
    return { already: false, ...result };
  } finally {
    await lockClient.query('SELECT pg_advisory_unlock($1)', [lockKey]).catch(() => {});
    lockClient.release();
  }
}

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
      const refId = await insertReference(client, c);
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

async function inTransaction(client, fn) {
  await client.query('BEGIN');
  try {
    const out = await fn();
    await client.query('COMMIT');
    return out;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  }
}

// Entry point (called once at start-up, after the migrations). Returns a summary; { already: true } when it has run before.
async function applyPlaybookRefresh(pool, { lifecycle = require('./conceptLifecycle') } = {}) {
  return runOnce(pool, CHANGE_KEY, LOCK_KEY, async (client) => {
    const playbook = await inTransaction(client, () => refreshPlaybook(client));
    const plans = await refreshUpcomingPlans(pool, lifecycle);
    return { playbook, plans };
  });
}

// ── v1.9.9 follow-up (approved by WNDRR on 2 Dec 2026) ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
// 1. References: Rug Drop -> Doomsday, Styling -> Motif + Reaper; every Playbook reference gets its Meta ad + creative so its tile shows the ad's cover. A reference is only REPLACED
//    when it still holds the link v1.9.8 set (or none); one a person has changed since is left alone. An entry renamed in Settings is skipped.
// 2. Names: a Playbook concept KEPT on an Upcoming Drop by v1.9.8 (because someone had started it) still showed the old placeholder name ("Flatlay Photo"). It now shows the Playbook
//    name; the asset's name follows only where it was still the old name. Its format follows the Playbook only if nobody has started it. Launched drops and published concepts keep theirs.
const ADDED_BY_2 = 'Creative Playbook references (v1.9.9)';
const LOCK_KEY_2 = 815002;

async function updateReferences(client) {
  const out = { replaced: [], linked: [], skipped: [] };
  for (const c of PLAYBOOK) {
    const pw = (await client.query(
      `SELECT pw.id, pw.reference_id, rl.link
         FROM proven_winners pw LEFT JOIN reference_library rl ON rl.id = pw.reference_id
        WHERE pw.active AND lower(btrim(pw.name)) = $1 ORDER BY pw.rank LIMIT 1`, [key(c.name)])).rows[0];
    if (!pw) { out.skipped.push(`${c.name}: not in the active Playbook under that name`); continue; }
    if (pw.reference_id && pw.link === c.link) {
      // the same ad: attach its Meta ad + creative; with no picture yet, the preview backfill tries again (now with the ad's own cover)
      await client.query(
        `UPDATE reference_library SET meta_ad_id = $1, meta_creative_id = $2, updated_at = now(),
                preview_status = CASE WHEN EXISTS (SELECT 1 FROM reference_library_images i WHERE i.reference_id = reference_library.id) THEN preview_status ELSE NULL END
          WHERE id = $3`, [c.metaAdId, c.metaCreativeId, pw.reference_id]);
      out.linked.push(c.name);
    } else if (!pw.reference_id || !pw.link || (SUPERSEDED_LINKS[c.name] || []).includes(pw.link)) {
      const refId = await insertReference(client, c, ADDED_BY_2);
      await client.query('UPDATE proven_winners SET reference_id = $1, updated_at = now() WHERE id = $2', [refId, pw.id]);
      out.replaced.push(c.name);
    } else {
      out.skipped.push(`${c.name}: its reference was changed in Settings, left as it is`);
    }
  }
  return out;
}

async function renameKeptSlots(client) {
  const rows = (await client.query(
    `SELECT s.id AS slot_id, s.concept_name AS old_name, pw.name AS new_name, pw.default_format, ca.id AS asset_id, ca.status
       FROM drop_product_plan_slots s
       JOIN proven_winners pw ON pw.id = s.proven_winner_id AND pw.active
       JOIN drop_product_plans p ON p.id = s.plan_id
       JOIN drops d ON d.id = p.drop_id
       LEFT JOIN creative_assets ca ON ca.id = s.fulfilled_by_asset_id
      WHERE s.source = 'proven' AND d.launch_date >= (now() AT TIME ZONE 'Australia/Sydney')::date
        AND s.concept_name IS DISTINCT FROM pw.name AND lower(btrim(pw.name)) = ANY($1::text[])
        AND (ca.id IS NULL OR (ca.archived_at IS NULL AND ca.status <> 'uploaded_live'))`,
    [PLAYBOOK.map((c) => key(c.name))])).rows;
  for (const r of rows) {
    const fmt = !r.asset_id || r.status === 'not_started' ? r.default_format : null;
    await client.query('UPDATE drop_product_plan_slots SET concept_name = $1, default_format = COALESCE($2, default_format) WHERE id = $3', [r.new_name, fmt, r.slot_id]);
    if (r.asset_id) {
      await client.query(
        `UPDATE creative_assets SET concept_name = CASE WHEN concept_name = $1 THEN $2 ELSE concept_name END, format = COALESCE($3, format), updated_at = now() WHERE id = $4`,
        [r.old_name, r.new_name, fmt, r.asset_id]);
    }
  }
  return { renamed: rows.map((r) => `${r.old_name} -> ${r.new_name}`) };
}

async function applyPlaybookReferenceUpdate(pool) {
  return runOnce(pool, CHANGE_KEY_2, LOCK_KEY_2, (client) => inTransaction(client, async () => ({
    references: await updateReferences(client),
    names: await renameKeptSlots(client),
  })));
}

// ── v2.1.6 (WNDRR, 5 Dec 2026) ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// 1. Two more Creative Playbook concepts after the current ones, so bigger products can fill their Required Concepts: POV iPhone, then Ecom BTS (both video). An old
//    entry for the same idea ("POV from iPhone" from the first Playbook, "Ecom Shoot BTS") is brought back and renamed instead of adding a second one; one that's
//    already active is left alone. Products top themselves up from these the next time their plan is made.
// 2. Upcoming Drops concepts that have nobody in Assigned To get WNDRR's rule (lib/dropAssign.js: a still image, Concrete Drop, Unboxing or UGC -> Shez, anything else -> Mark), or
//    the Playbook entry's own "Default assigned to" when it has one. Product concepts and Overall Drop Creative alike. Anyone already assigned stays.
const CHANGE_KEY_3 = 'drop-playbook-additions-and-assignees-2026-12-05';
const LOCK_KEY_3 = 815003;
const NEW_CONCEPTS = [
  { name: 'POV iPhone', format: 'video', reuse: ['pov iphone', 'pov from iphone', 'pov from an iphone', 'pov from the iphone'] },
  { name: 'Ecom BTS', format: 'video', reuse: ['ecom bts', 'ecom shoot bts', 'ecom shoot behind the scenes', 'ecom behind the scenes'] },
];

async function addPlaybookConcepts(client) {
  const out = { added: [], restored: [], already: [] };
  const newIds = [];
  for (const c of NEW_CONCEPTS) {
    const rows = (await client.query('SELECT id, name, active FROM proven_winners ORDER BY rank ASC, id ASC')).rows;
    const row = rows.find((r) => key(r.name) === key(c.name)) || rows.find((r) => c.reuse.includes(key(r.name)));
    if (row && row.active) { out.already.push(row.name); continue; }
    if (row) {
      await client.query(
        `UPDATE proven_winners SET name = $1, default_format = $2, default_classification = 'tested_proven', active = true, updated_at = now() WHERE id = $3`,
        [c.name, c.format, row.id]);
      out.restored.push(row.name === c.name ? c.name : `${row.name} -> ${c.name}`);
      newIds.push(row.id);
    } else {
      newIds.push((await client.query(
        `INSERT INTO proven_winners (name, rank, active, default_format, default_classification) VALUES ($1, 0, true, $2, 'tested_proven') RETURNING id`,
        [c.name, c.format])).rows[0].id);
      out.added.push(c.name);
    }
  }
  if (newIds.length) {
    // ranks: the active concepts first in their current order, then the new ones in this order, then the inactive ones (the same 1..N rewrite the Settings reorder does)
    const rows = (await client.query('SELECT id, active FROM proven_winners ORDER BY rank ASC, id ASC')).rows;
    const order = [
      ...rows.filter((r) => r.active && !newIds.includes(r.id)).map((r) => r.id),
      ...newIds,
      ...rows.filter((r) => !r.active && !newIds.includes(r.id)).map((r) => r.id),
    ];
    for (let i = 0; i < order.length; i += 1) await client.query('UPDATE proven_winners SET rank = $1 WHERE id = $2', [i + 1, order[i]]);
  }
  return out;
}

async function assignUnassignedDropConcepts(client) {
  const { autoAssigneeSql } = require('./dropAssign');
  const products = await client.query(
    `UPDATE creative_assets ca SET concept_assignee = COALESCE(pw.default_assignee, ${autoAssigneeSql('ca.concept_name', 'ca.format')}), updated_at = now()
       FROM drop_product_plan_slots s
       JOIN drop_product_plans p ON p.id = s.plan_id
       JOIN drops d ON d.id = p.drop_id
       LEFT JOIN proven_winners pw ON pw.id = s.proven_winner_id
      WHERE s.fulfilled_by_asset_id = ca.id AND ca.concept_assignee IS NULL AND ca.archived_at IS NULL
        AND (d.launch_date IS NULL OR d.launch_date >= (now() AT TIME ZONE 'Australia/Sydney')::date)`);
  const whole = await client.query(
    `UPDATE drop_creatives c SET assignee = ${autoAssigneeSql('c.concept_name', 'c.format')}, updated_at = now()
       FROM drops d
      WHERE d.id = c.drop_id AND c.assignee IS NULL
        AND (d.launch_date IS NULL OR d.launch_date >= (now() AT TIME ZONE 'Australia/Sydney')::date)`);
  return { product_concepts: products.rowCount, overall_drop_creative: whole.rowCount };
}

async function applyDropUpdatesDec5(pool) {
  return runOnce(pool, CHANGE_KEY_3, LOCK_KEY_3, (client) => inTransaction(client, async () => ({
    playbook: await addPlaybookConcepts(client),
    assigned: await assignUnassignedDropConcepts(client),
  })));
}

// ---------- v2.1.7 (WNDRR, 5 Dec 2026): AI Ads Builder becomes its own page, for Lucy, Max and Brendan only ----------
// "can you hide ai ads builder from everyone but Lucy, Max & Brendan, have it in the settings as a page you can turn on/off".
// Once: everyone else gets the page turned off (Settings › Users can turn it back on for anyone).
const CHANGE_KEY_4 = 'ai-builder-own-page-2026-12-05';
const LOCK_KEY_4 = 815004;
const AI_BUILDER_PEOPLE = ['lucy', 'max', 'brendan'];

async function restrictAiBuilder(client) {
  const off = await client.query(
    `INSERT INTO user_module_restrictions (user_id, module_key)
     SELECT u.id, 'ai-builder' FROM users u
      WHERE lower(split_part(btrim(u.name), ' ', 1)) <> ALL($1::text[])
     ON CONFLICT DO NOTHING
     RETURNING user_id`, [AI_BUILDER_PEOPLE]);
  const kept = await client.query(
    `SELECT u.name FROM users u
      WHERE NOT EXISTS (SELECT 1 FROM user_module_restrictions r WHERE r.user_id = u.id AND r.module_key = 'ai-builder')
      ORDER BY u.name`);
  return { turned_off_for: off.rowCount, has_it: kept.rows.map((r) => r.name) };
}

async function applyAiBuilderAccess(pool) {
  return runOnce(pool, CHANGE_KEY_4, LOCK_KEY_4, (client) => inTransaction(client, () => restrictAiBuilder(client)));
}

// v2.3.1 (WNDRR, 7 Dec 2026): Unboxing and UGC concepts are the stills person's (Shez) now, not the video person's (Mark): lib/dropAssign.js.
// Once, on upcoming drops: product concepts and Overall Drop Creative with Unboxing or UGC in the name that are with the video person move to
// the stills person, and a Creative Playbook entry like that whose "Default assigned to" is the video person changes too, so new ones follow.
// Anyone else picked by hand stays; past drops stay as they were.
const CHANGE_KEY_5 = 'drop-assign-unboxing-ugc-to-stills-2026-12-07';
const LOCK_KEY_5 = 815009;

async function moveUnboxingUgcToStills(client) {
  const { shezWordsSql, assignPeople } = require('./dropAssign');
  const people = await assignPeople(client);
  const out = { from: people.video, to: people.stills, product_concepts: 0, overall_drop_creative: 0, playbook: [] };
  if (key(people.video) === key(people.stills)) return out;
  const upcoming = `(d.launch_date IS NULL OR d.launch_date >= (now() AT TIME ZONE 'Australia/Sydney')::date)`;
  out.playbook = (await client.query(
    `UPDATE proven_winners SET default_assignee = $1, updated_at = now()
      WHERE ${shezWordsSql('name')} AND lower(btrim(default_assignee)) = lower(btrim($2)) RETURNING name`,
    [people.stills, people.video])).rows.map((r) => r.name);
  out.product_concepts = (await client.query(
    `UPDATE creative_assets ca SET concept_assignee = $1, updated_at = now()
       FROM drop_product_plan_slots s
       JOIN drop_product_plans p ON p.id = s.plan_id
       JOIN drops d ON d.id = p.drop_id
      WHERE s.fulfilled_by_asset_id = ca.id AND ca.archived_at IS NULL AND ${shezWordsSql('ca.concept_name')}
        AND lower(btrim(ca.concept_assignee)) = lower(btrim($2)) AND ${upcoming}`,
    [people.stills, people.video])).rowCount;
  out.overall_drop_creative = (await client.query(
    `UPDATE drop_creatives c SET assignee = $1, updated_at = now()
       FROM drops d
      WHERE d.id = c.drop_id AND ${shezWordsSql('c.concept_name')}
        AND lower(btrim(c.assignee)) = lower(btrim($2)) AND ${upcoming}`,
    [people.stills, people.video])).rowCount;
  return out;
}

async function applyUnboxingUgcToStills(pool) {
  return runOnce(pool, CHANGE_KEY_5, LOCK_KEY_5, (client) => inTransaction(client, () => moveUnboxingUgcToStills(client)));
}

module.exports = {
  runOnce, inTransaction, // v2.4.1: lib/myAds.js uses them for its one-time fill
  CHANGE_KEY_4, AI_BUILDER_PEOPLE, applyAiBuilderAccess, restrictAiBuilder,
  CHANGE_KEY_5, applyUnboxingUgcToStills, moveUnboxingUgcToStills,
  CHANGE_KEY, CHANGE_KEY_2, CHANGE_KEY_3, PLAYBOOK, SUPERSEDED_LINKS, UNTOUCHED_SLOTS_SQL, NEW_CONCEPTS,
  applyPlaybookRefresh, applyPlaybookReferenceUpdate, refreshPlaybook, refreshUpcomingPlans, renumberPlan, updateReferences, renameKeptSlots,
  applyDropUpdatesDec5, addPlaybookConcepts, assignUnassignedDropConcepts,
};
