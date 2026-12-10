const express = require('express');
const { pool } = require('../db');
const { fetchAmData, getRules } = require('../lib/planningData');
const { buildCoverage } = require('../lib/coverage');
const { deriveProductCode } = require('../lib/apparelmagic');
const { insertCreativeAsset } = require('../lib/assets');
const { FORMATS } = require('../lib/statuses');
const { autoAssignee, assignPeople } = require('../lib/dropAssign');
const swaps = require('../lib/conceptSwaps');

const router = express.Router();

// "Products" have no table of their own -- they're a derived grouping of a
// drop's styles by shared 8-char product code (same as coverage.js).
async function getProductStyles(dropId, productCode) {
  const stylesResult = await pool.query('SELECT * FROM styles WHERE drop_id = $1', [dropId]);
  return stylesResult.rows.filter((s) => deriveProductCode(s.style_code) === productCode);
}

// Recomputes the live creative_target for one product the exact same way
// the Drop coverage grid does, so the two always agree. Also returns the
// product's styles -- a Required Concept slot's auto-created asset needs a
// style_id, and the product's first colourway (same fallback used
// elsewhere, e.g. the Plan Creative modal) is the sensible default; the
// team can change it via Edit.
async function computeProductTarget(dropId, productCode) {
  const matching = await getProductStyles(dropId, productCode);
  if (!matching.length) return { found: false, target: null, styles: [] };

  const [rules, am] = await Promise.all([getRules(), fetchAmData()]);
  const coverage = buildCoverage(matching, {
    assetCounts: new Map(),
    amStock: am.amStock,
    amOnOrder: am.amOnOrder,
    amDetails: am.amDetails,
    amSizeRanges: am.amSizeRanges,
    rules,
  });
  return { found: true, target: coverage[0] ? coverage[0].creative_target : null, styles: matching };
}

// v2.3.7 (WNDRR, 7 Dec 2026: "needs to be in the order as per settings"): a product's concepts are listed in the Creative Playbook's
// order (Settings › Creative Playbook › Proven Winners), and follow it when that order changes. A concept takes its Playbook entry's
// place (the entry it came from, or for one added by hand, the entry with the same name); one that isn't in the Playbook goes at the
// bottom, in the order it had. slot_rank is that order, so the # column, "Required Concept #N" and the trim to target all follow it.
// Nothing else about a concept changes. `planIds` null = every plan. Run inside a transaction; returns how many plans were reordered.
const PLAYBOOK_ORDER_SQL = `
  SELECT s.id, s.plan_id, s.slot_rank,
         ROW_NUMBER() OVER (PARTITION BY s.plan_id ORDER BY (r.rank IS NULL), r.rank, s.slot_rank, s.id)::int AS want
    FROM drop_product_plan_slots s
    LEFT JOIN LATERAL (
      SELECT pw.rank FROM proven_winners pw
       WHERE pw.id = COALESCE(s.in_place_of_pw_id, s.proven_winner_id)
          OR (s.proven_winner_id IS NULL AND s.in_place_of_pw_id IS NULL AND lower(btrim(pw.name)) = lower(btrim(s.concept_name)))
       ORDER BY pw.rank LIMIT 1) r ON true
   WHERE ($1::int[] IS NULL OR s.plan_id = ANY($1::int[]))`;
async function orderPlansByPlaybook(client, planIds = null) {
  const rows = (await client.query(PLAYBOOK_ORDER_SQL, [planIds])).rows;
  const moved = new Set(rows.filter((r) => r.slot_rank !== r.want).map((r) => r.plan_id));
  if (!moved.size) return 0;
  const these = rows.filter((r) => moved.has(r.plan_id));
  // slot_rank is UNIQUE per plan: step every slot of those plans aside (to minus its id) first, then put each in its place
  await client.query('UPDATE drop_product_plan_slots SET slot_rank = -id WHERE plan_id = ANY($1::int[])', [[...moved]]);
  await client.query(
    `UPDATE drop_product_plan_slots s SET slot_rank = m.want FROM unnest($1::int[], $2::int[]) AS m(id, want) WHERE s.id = m.id`,
    [these.map((r) => r.id), these.map((r) => r.want)]);
  return moved.size;
}
// The same, in its own transaction (for callers holding the pool, not a client).
async function orderPlansNow(planIds = null) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const n = await orderPlansByPlaybook(client, planIds);
    await client.query('COMMIT');
    return n;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function fetchPlanWithSlots(planId) {
  const planResult = await pool.query('SELECT * FROM drop_product_plans WHERE id = $1', [planId]);
  if (!planResult.rows.length) return null;
  // Display fields for the Production table: where the concept is in the existing pipeline (Shooting schedule, Editing, Final Approval), and the Creative Playbook entry's reference (a Reference
  // Library record the Proven Winner links to: never copied onto the slot). Read-only: nothing here changes how a slot, its asset or its status is created or moved.
  const slotsResult = await pool.query(
    `SELECT s.*, ca.id AS asset_id, ca.concept_name AS asset_concept_name, ca.status AS asset_status,
            ca.concept_classification AS asset_classification, ca.format AS asset_format,
            ca.concept_assignee AS asset_concept_assignee, ca.editing_owner AS asset_editing_owner,
            ca.final_approval_status AS asset_final_approval, ca.editing_started_at AS asset_editing_started_at, ca.editing_submitted_at AS asset_editing_submitted_at,
            sty.style_code AS asset_style_code,
            EXISTS (SELECT 1 FROM ai_builder_jobs j WHERE j.brief->'team_concepts'->0->>'creative_asset_id' = ca.id::text) AS asset_has_ai_ads,
            ss.status AS shoot_status, ss.scheduled_day AS shoot_day, to_char(ss.scheduled_week_start, 'YYYY-MM-DD') AS shoot_week_start,
            pw.reference_id AS reference_id, rl.link AS reference_link, pw.default_format AS reference_format, rl.meta_ad_id AS reference_meta_ad_id,
            EXISTS (SELECT 1 FROM reference_library_images i WHERE i.reference_id = rl.id) AS reference_has_thumb, COALESCE(rl.thumb_version, 0) AS reference_thumb_version
     FROM drop_product_plan_slots s
     LEFT JOIN creative_assets ca ON ca.id = s.fulfilled_by_asset_id
     LEFT JOIN styles sty ON sty.id = ca.style_id
     LEFT JOIN shoot_schedule ss ON ss.creative_asset_id = ca.id
     LEFT JOIN proven_winners pw ON pw.id = s.proven_winner_id
     LEFT JOIN reference_library rl ON rl.id = pw.reference_id
     WHERE s.plan_id = $1 ORDER BY s.slot_rank ASC`,
    [planId]
  );
  return { plan: planResult.rows[0], slots: slotsResult.rows };
}

// The Creative Playbook entry's reference thumbnail, served to Upcoming Drops (which may not have the Reference Library module). Only a reference that a Proven Winner links to can be read here.
router.get('/reference-thumb/:referenceId(\\d+)', async (req, res, next) => {
  try {
    const img = (await pool.query(
      `SELECT i.mime_type, i.data FROM reference_library_images i
        WHERE i.reference_id = $1 AND EXISTS (SELECT 1 FROM proven_winners pw WHERE pw.reference_id = i.reference_id)
        ORDER BY (i.kind = 'cover') DESC LIMIT 1`, [Number(req.params.referenceId)])).rows[0];
    if (!img) return res.status(404).json({ error: 'No preview' });
    res.set({ 'Content-Type': img.mime_type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=86400', 'Content-Security-Policy': "default-src 'none'; sandbox" });
    res.send(img.data);
  } catch (err) { next(err); }
});

router.get('/', async (req, res, next) => {
  try {
    const dropId = Number(req.query.drop_id);
    const productCode = req.query.product_code;
    if (!dropId || !productCode) return res.status(400).json({ error: 'drop_id and product_code are required' });

    const { found, target } = await computeProductTarget(dropId, productCode);
    if (!found) return res.status(404).json({ error: 'Product not found in this drop' });

    const planRow = await pool.query(
      'SELECT id FROM drop_product_plans WHERE drop_id = $1 AND product_code = $2',
      [dropId, productCode]
    );
    if (!planRow.rows.length) {
      return res.json({ plan: null, slots: [], target, shortfall: target });
    }
    const { plan, slots } = await fetchPlanWithSlots(planRow.rows[0].id);
    const shortfall = target != null ? Math.max(0, target - slots.length) : null;
    res.json({ plan, slots, target, shortfall });
  } catch (err) {
    next(err);
  }
});

// Server-authoritative generate-or-top-up. Idempotent: safe to call on every
// product view. Only ever APPENDS new slots (from currently-active Proven
// Winners not already used on this plan) up to the live target -- existing
// slots are never edited, reordered, or removed, so a later playbook edit
// (rename/reorder/deactivate/delete) can never rewrite committed work.
//
// Each new Proven slot's Creative Asset is created immediately, using the
// concept name/format/classification already decided in Settings -- there
// is nothing left for the team to fill in to bring the concept into the
// pipeline, so there's no separate "create" step. It starts against the
// product's first colourway; the team can change that (and add target
// date/owner) via Edit.
//
// Extracted so Concept Development (conceptDevelopment.js) can call this
// exact same logic server-side -- a Drop product's "already assigned"
// concepts must exist by the time Concept Dev is opened, even if nobody
// has visited that product's page in Planning yet.
// v2.1.6 (WNDRR, 5 Dec 2026: "if the total units is 1-100, only the best 4 concepts show"): a product on an Upcoming Drop that has MORE concepts than its
// Required Concepts by Stock band now asks for (its stock went down, or the bands were changed) loses its lowest-ranked Creative Playbook concepts that
// nobody has started, so it shows the best N. Never removed: a concept someone added by hand, one that's filmed / edited / uploaded or otherwise in
// production, one with hooks or other work written on it, one booked on a shoot day, or one with AI ads. Its creative asset is ARCHIVED through the
// concept lifecycle (logged and restorable, nothing deleted), then the slot goes and the rest are renumbered; the same order the Playbook refresh uses.
const TRIM_REASON = 'Upcoming Drop needs fewer concepts for its stock (Required Concepts by Stock)';
async function trimToTarget(dropId, planId, target) {
  const extra = (await pool.query(
    `SELECT s.id AS slot_id, s.fulfilled_by_asset_id AS asset_id
       FROM drop_product_plan_slots s
       JOIN drop_product_plans p ON p.id = s.plan_id
       JOIN drops d ON d.id = p.drop_id
       LEFT JOIN creative_assets ca ON ca.id = s.fulfilled_by_asset_id
      WHERE s.plan_id = $1 AND s.source = 'proven'
        AND (d.launch_date IS NULL OR d.launch_date >= (now() AT TIME ZONE 'Australia/Sydney')::date)
        AND (ca.id IS NULL OR (
              ca.archived_at IS NULL AND ca.status = ANY($2::text[])
          AND COALESCE(ca.hook_variations, '[]'::jsonb) = '[]'::jsonb AND COALESCE(ca.hook, '') = '' AND COALESCE(ca.script_notes, '') = ''
          AND ca.editing_started_at IS NULL AND ca.editing_submitted_at IS NULL AND ca.final_approved_at IS NULL AND ca.ad_setup_approved_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM shoot_schedule ss WHERE ss.creative_asset_id = ca.id AND ss.status <> 'unscheduled')
          AND NOT EXISTS (SELECT 1 FROM final_edits fe WHERE fe.creative_asset_id = ca.id)
          AND NOT EXISTS (SELECT 1 FROM ad_setups au WHERE au.creative_asset_id = ca.id)
          AND NOT EXISTS (SELECT 1 FROM ai_builder_jobs j WHERE j.brief->'team_concepts'->0->>'creative_asset_id' = ca.id::text)))
      ORDER BY s.slot_rank DESC
      LIMIT GREATEST(0, (SELECT count(*) FROM drop_product_plan_slots WHERE plan_id = $1) - $3)`,
    [planId, PRE_PRODUCTION_STATUSES, target])).rows;
  if (!extra.length) return 0;
  const lifecycle = require('../lib/conceptLifecycle');
  const { renumberPlan } = require('../lib/playbookRefresh');
  for (const s of extra) {
    // archive first (idempotent), then remove the slot: if anything fails in between, the next top-up finishes the job
    if (s.asset_id) await lifecycle.applyAction(s.asset_id, 'archive', null, { reason: TRIM_REASON });
    await pool.query('DELETE FROM drop_product_plan_slots WHERE id = $1', [s.slot_id]);
  }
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
  return extra.length;
}

// v2.4.8: the product's type, as the Meta ad name has it ("SHORTS", "BOX FIT TEES"): the stock system's category, else the app's.
async function productTypeOf(dropId, productCode) {
  try {
    const { productInfo } = require('./aiMeta');
    return swaps.cleanType((await productInfo(dropId, productCode)).productType) || null;
  } catch (e) {
    return null;
  }
}

// v2.4.8: this product's swaps (Settings › Creative Playbook): Map of Playbook concept id -> the concept that takes its place.
// The product's type is only looked up when there are swaps at all.
async function swapRulesFor(dropId, productCode) {
  const all = (await pool.query('SELECT proven_winner_id, product_type, swap_to_id FROM proven_winner_swaps')).rows;
  if (!all.length) return new Map();
  const type = await productTypeOf(dropId, productCode);
  return new Map(all.filter((r) => type && r.product_type === type).map((r) => [r.proven_winner_id, r.swap_to_id]));
}

async function generateOrTopUpPlan(dropId, productCode) {
  const { found, target, styles } = await computeProductTarget(dropId, productCode);
  if (!found) return { notFound: true };
  if (target == null) {
    return { plan: null, slots: [], target: null, shortfall: null, reason: 'stock_unavailable' };
  }
  const rules = await swapRulesFor(dropId, productCode); // v2.4.8: looked up before the transaction (it may ask the stock system)
  const existingPlan = (await pool.query('SELECT id FROM drop_product_plans WHERE drop_id = $1 AND product_code = $2', [dropId, productCode])).rows[0];
  if (existingPlan) {
    await orderPlansNow([existingPlan.id]); // v2.3.7: in the Playbook's order first, so a trim takes the lowest-ranked
    await trimToTarget(dropId, existingPlan.id, target);
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const upserted = await client.query(
      `INSERT INTO drop_product_plans (drop_id, product_code, last_known_target)
       VALUES ($1, $2, $3)
       ON CONFLICT (drop_id, product_code)
       DO UPDATE SET last_known_target = EXCLUDED.last_known_target, updated_at = now()
       RETURNING id`,
      [dropId, productCode, target]
    );
    const planId = upserted.rows[0].id;

    const existingSlots = await client.query(
      `SELECT slot_rank, proven_winner_id, in_place_of_pw_id FROM drop_product_plan_slots WHERE plan_id = $1`,
      [planId]
    );
    const existingCount = existingSlots.rows.length;
    // v2.4.8: a concept that was swapped out counts as used, so it's never added back
    const usedPwIds = existingSlots.rows.flatMap((r) => [r.proven_winner_id, r.in_place_of_pw_id]).filter((id) => id != null);

    if (existingCount < target) {
      const need = target - existingCount;
      const all = (await client.query(
        'SELECT id, name, active, default_format, default_classification FROM proven_winners ORDER BY rank ASC'
      )).rows;
      // v2.4.8: the active Playbook concepts in order, with this product type's swaps (Settings › Creative Playbook)
      const picks = swaps.pickConcepts({ candidates: all.filter((p) => p.active), byId: new Map(all.map((p) => [p.id, p])), rules, used: usedPwIds, need });
      let nextRank = existingCount + 1;
      for (const { pw, inPlaceOf } of picks) {
        const slotResult = await client.query(
          `INSERT INTO drop_product_plan_slots
            (plan_id, slot_rank, source, concept_name, proven_winner_id, default_format, default_classification, in_place_of_pw_id, swapped_from)
           VALUES ($1, $2, 'proven', $3, $4, $5, $6, $7, $8) RETURNING id`,
          [planId, nextRank, pw.name, pw.id, pw.default_format, pw.default_classification, inPlaceOf ? inPlaceOf.id : null, inPlaceOf ? inPlaceOf.name : null]
        );
        const asset = await insertCreativeAsset(client, {
          style_id: styles[0].id,
          concept_name: pw.name,
          concept_classification: pw.default_classification,
          format: pw.default_format,
        });
        await client.query(`UPDATE drop_product_plan_slots SET fulfilled_by_asset_id = $1 WHERE id = $2`, [
          asset.id,
          slotResult.rows[0].id,
        ]);
        await applyPlaybookAssignee(client, pw.id, { slotId: slotResult.rows[0].id });
        await applyDropAssignmentDefaults(client, asset.id);
        nextRank += 1;
      }
    }
    await orderPlansByPlaybook(client, [planId]); // v2.3.7: the Creative Playbook's order

    await client.query('COMMIT');

    const { plan, slots } = await fetchPlanWithSlots(planId);
    return { plan, slots, target, shortfall: Math.max(0, target - slots.length) };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Connects an already-existing Drop Required Concept asset (a Proven or
// manually-added slot's fulfilled_by_asset_id) to the SAME canonical
// production architecture Core/High Stock/Promotion concepts already use --
// a shoot_plan_items row (so Shooting has a Filming person/product context
// to key off) plus a shoot_schedule row (Shooting's only gateway) -- without
// ever routing through Concept Development or Tuesday Review. See the
// Drop -> Shooting -> Editing brief: proven concepts are already
// tested/understood, so there's no "who's developing this" phase to
// preserve for this source; assigning a filming person on the Required
// Concept row IS the production go-ahead.
//
// Deliberately never touches concept_dev_status -- that field drives
// Concept Dev/Tuesday Review's own review-approved counting (see
// coreProducts.js's weekly_planned, which counts new_experimental assets
// with concept_dev_status='approved') and setting it here would silently
// inflate that unrelated counter for manually-added ('new_experimental')
// Required Concept slots. shoot_schedule's existence is a free-standing
// gateway into Shooting on its own -- nothing requires concept_dev_status
// to grant it -- so this only ever touches shoot_plan_items/shoot_schedule.
//
// Idempotent and safe to call on every "Assigned To" save: if this asset
// already has a shoot_plan_item, only that item's creator is updated (never
// a duplicate item); if it doesn't, exactly one is created and linked; the
// shoot_schedule insert is an ON CONFLICT (creative_asset_id) DO NOTHING,
// the same pattern conceptDevelopment.js's Tuesday Review approval and
// shooting.js's backfillApprovedConcepts already use.
async function ensureDropProductionLinkage(client, { assetId, styleId, styleCode, shootPlanItemId, filmingPerson }) {
  let itemId = shootPlanItemId;

  if (itemId) {
    // Only ever update a shoot_plan_item THIS function itself would have
    // created (source = 'drop') -- an asset that already has a Core/High
    // Stock/Promotion shoot_plan_item (from the normal weekly Shoot Plan
    // handoff) keeps that item's real Filming field untouched; concept
    // assignment here is never allowed to silently overwrite it.
    const itemResult = await client.query('SELECT source FROM shoot_plan_items WHERE id = $1', [itemId]);
    if (itemResult.rows[0] && itemResult.rows[0].source === 'drop') {
      await client.query('UPDATE shoot_plan_items SET creator = $1 WHERE id = $2', [filmingPerson, itemId]);
    } else {
      itemId = null;
    }
  }

  if (!itemId) {
    const productCode = deriveProductCode(styleCode);
    const am = await fetchAmData();
    const details = am.amDetails ? am.amDetails.get(styleCode) : null;
    const itemResult = await client.query(
      `INSERT INTO shoot_plan_items (product_code, product_name, stock_status, creator, source, image_url, week_start, asset_id, auto_linked)
       VALUES ($1, $2, 'needs_to_be_brought_in', $3, 'drop', $4, date_trunc('week', now())::date, $5, true) RETURNING id`,
      [productCode, details ? details.productName : null, filmingPerson, details ? details.imageUrl : null, assetId]
    );
    itemId = itemResult.rows[0].id;
    await client.query('UPDATE creative_assets SET shoot_plan_item_id = $1 WHERE id = $2', [itemId, assetId]);
    await client.query(
      `INSERT INTO shoot_plan_item_styles (shoot_plan_item_id, style_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [itemId, styleId]
    );
  }

  await client.query(
    `INSERT INTO shoot_schedule (creative_asset_id, status, original_week_start, scheduled_week_start)
     SELECT $1, 'unscheduled', COALESCE(week_start, date_trunc('week', now())::date), COALESCE(week_start, date_trunc('week', now())::date)
     FROM shoot_plan_items WHERE id = $2
     ON CONFLICT (creative_asset_id) DO NOTHING`,
    [assetId, itemId]
  );
}

// The Creative Playbook entry's "Default assigned to" flows to its Drop concepts (Settings > Creative Playbook is where it is set). It only ever fills a concept that has NO one assigned, or one that was itself
// filled from the Playbook (assignee_from_playbook) so a later change of the Playbook person follows it. A hand-picked Assigned To is never replaced, and only concepts not yet in production (before Filming) are
// touched. v2.1.6: choosing the person no longer queues the concept for Shooting (Upcoming Drops is tracked on its own page).
// Clearing the Playbook person changes nothing. `slotId` limits it to one just-created concept.
const PRE_PRODUCTION_STATUSES = ['not_started', 'awaiting_proven_concept', 'awaiting_concept_development', 'concept_script'];
async function applyPlaybookAssignee(client, provenWinnerId, { slotId = null } = {}) {
  const pw = (await client.query('SELECT default_assignee FROM proven_winners WHERE id = $1', [provenWinnerId])).rows[0];
  const person = pw && pw.default_assignee;
  if (!person) return 0;
  const rows = (await client.query(
    `SELECT s.id AS slot_id, s.assignee_from_playbook, ca.id AS asset_id, ca.concept_assignee, ca.style_id, ca.shoot_plan_item_id, st.style_code, st.drop_id
       FROM drop_product_plan_slots s
       JOIN creative_assets ca ON ca.id = s.fulfilled_by_asset_id
       LEFT JOIN styles st ON st.id = ca.style_id
      WHERE s.proven_winner_id = $1 AND ($2::int IS NULL OR s.id = $2)
        AND ca.archived_at IS NULL AND ca.concept_dev_status <> 'killed' AND ca.status = ANY($3::text[])
        AND (ca.concept_assignee IS NULL OR (s.assignee_from_playbook AND ca.concept_assignee <> $4))
      FOR UPDATE OF ca`, [provenWinnerId, slotId, PRE_PRODUCTION_STATUSES, person])).rows;
  for (const r of rows) {
    await client.query('UPDATE creative_assets SET concept_assignee = $1, updated_at = now() WHERE id = $2', [person, r.asset_id]);
    await client.query('UPDATE drop_product_plan_slots SET assignee_from_playbook = true WHERE id = $1', [r.slot_id]);
  }
  return rows.length;
}

// Default people for a NEW Required Concept. Only fills what is empty on a concept that was just created, so a manual choice (or the Creative Playbook's
// own default person, applied just before this) is never replaced and existing concepts are never touched.
// v2.1.6: Assigned To follows WNDRR's rule (lib/dropAssign.js: a still image, Concrete Drop, Unboxing or UGC -> Shez, anything else -> Mark), and it no longer queues the
// concept for Shooting. The Editing default (Settings > Shoot Prep) still applies when one is set.
async function applyDropAssignmentDefaults(client, assetId) {
  const s = (await client.query('SELECT drop_default_editor FROM planning_settings WHERE id = 1')).rows[0] || {};
  const people = await assignPeople(client); // v2.1.7: the two people come from Settings › Upcoming Drops
  const cur = (await client.query(
    'SELECT concept_assignee, editing_owner, concept_name, format FROM creative_assets WHERE id = $1 FOR UPDATE', [assetId])).rows[0];
  if (!cur) return false;
  const nextAssignee = cur.concept_assignee || autoAssignee(cur, people);
  const nextEditor = cur.editing_owner || s.drop_default_editor || null;
  if (nextAssignee === cur.concept_assignee && nextEditor === cur.editing_owner) return false;
  await client.query('UPDATE creative_assets SET concept_assignee = $1, editing_owner = $2, updated_at = now() WHERE id = $3', [nextAssignee, nextEditor, assetId]);
  return true;
}

router.post('/', async (req, res, next) => {
  try {
    const { drop_id, product_code } = req.body || {};
    if (!drop_id || !product_code) return res.status(400).json({ error: 'drop_id and product_code are required' });

    const result = await generateOrTopUpPlan(drop_id, product_code);
    if (result.notFound) return res.status(404).json({ error: 'Product not found in this drop' });
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

// A manually-added New/Test concept has no Proven Winner to default from,
// so this is the one place the team still picks a Format -- classification
// is fixed to 'new_experimental' since that's definitionally what a New/
// Test slot is. Its asset is created immediately too, same as a Proven
// slot, so every Required Concept row behaves the same way from here on.
router.post('/:id/slots', async (req, res, next) => {
  const client = await pool.connect();
  try {
    const { concept_name, description, format = 'video', shoot_plan_item_id } = req.body || {};
    if (!concept_name || !concept_name.trim()) return res.status(400).json({ error: 'concept_name is required' });
    if (!FORMATS.includes(format)) return res.status(400).json({ error: `format must be one of: ${FORMATS.join(', ')}` });

    const planResult = await client.query('SELECT * FROM drop_product_plans WHERE id = $1', [req.params.id]);
    if (!planResult.rows.length) return res.status(404).json({ error: 'Plan not found' });
    const plan = planResult.rows[0];

    const styles = await getProductStyles(plan.drop_id, plan.product_code);
    if (!styles.length) return res.status(404).json({ error: 'Product not found in this drop' });

    const maxRank = await client.query(
      'SELECT COALESCE(MAX(slot_rank), 0) AS max_rank FROM drop_product_plan_slots WHERE plan_id = $1',
      [req.params.id]
    );
    const nextRank = maxRank.rows[0].max_rank + 1;

    await client.query('BEGIN');
    const slotResult = await client.query(
      `INSERT INTO drop_product_plan_slots
        (plan_id, slot_rank, source, concept_name, description, default_format, default_classification)
       VALUES ($1, $2, 'new', $3, $4, $5, 'new_experimental') RETURNING id`,
      [req.params.id, nextRank, concept_name.trim(), description || null, format]
    );
    const asset = await insertCreativeAsset(client, {
      style_id: styles[0].id,
      concept_name: concept_name.trim(),
      concept_classification: 'new_experimental',
      format,
    });
    await client.query(`UPDATE drop_product_plan_slots SET fulfilled_by_asset_id = $1 WHERE id = $2`, [
      asset.id,
      slotResult.rows[0].id,
    ]);
    // Links this concept back to the Shoot Plan handoff it was created
    // from, same as every Core/High Stock/Promotion concept already does
    // (see shootPlan.js) -- optional because Planning's own product page
    // also calls this route directly, with no shoot_plan_item in play.
    // Without this link, a Drop concept has no reliable way to carry its
    // product/week context into Shooting once approved.
    if (shoot_plan_item_id) {
      await client.query('UPDATE creative_assets SET shoot_plan_item_id = $1 WHERE id = $2', [
        shoot_plan_item_id,
        asset.id,
      ]);
    }
    await applyDropAssignmentDefaults(client, asset.id);
    await orderPlansByPlaybook(client, [plan.id]); // v2.3.7: a Playbook concept's name takes its place; anything else stays at the bottom
    await client.query('COMMIT');

    const data = await fetchPlanWithSlots(req.params.id);
    res.status(201).json(data);
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
});

// Removing a concept from a drop. Only a manually added (New/Test) concept can go; the Creative Playbook's concepts are fixed. A manual concept has its own production record, so it is ARCHIVED through the
// same lifecycle every other stage uses (it leaves every active queue and count, its history stays and it can be restored; nothing is deleted), and then it leaves the drop. A concept that has been published
// to Meta, or whose ad setup is matched to a live Meta ad, is protected by that lifecycle and stays.
router.delete('/:id/slots/:slotId', async (req, res, next) => {
  try {
    const slot = await pool.query(
      'SELECT * FROM drop_product_plan_slots WHERE id = $1 AND plan_id = $2',
      [req.params.slotId, req.params.id]
    );
    if (!slot.rows.length) return res.status(404).json({ error: 'Slot not found' });
    const row = slot.rows[0];
    if (row.source !== 'new') {
      return res.status(409).json({ error: 'Concepts from the Creative Playbook are fixed and cannot be removed here; only a manually added concept can.' });
    }
    if (row.fulfilled_by_asset_id) {
      const lifecycle = require('../lib/conceptLifecycle');
      const info = await lifecycle.describe(row.fulfilled_by_asset_id, req.user);
      if (info && info.protected) return res.status(409).json({ error: `${info.protected_reason} It stays on this drop.` });
      // archive first (idempotent), then drop the slot: if anything fails in between, trying again finishes the job instead of leaving a live orphan
      await lifecycle.applyAction(row.fulfilled_by_asset_id, 'archive', req.user, { reason: 'Removed from an Upcoming Drop' });
    }

    await pool.query('DELETE FROM drop_product_plan_slots WHERE id = $1', [req.params.slotId]);
    const data = await fetchPlanWithSlots(req.params.id);
    res.json(data);
  } catch (err) {
    if (err && Number.isInteger(err.status) && err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: err.message }); // a LifecycleError carries its own status
    next(err);
  }
});

// Link an EXISTING creative asset (e.g. one already made from the ordinary
// Kanban board before this product had a plan) to an open slot, without
// creating a new asset.
router.patch('/:id/slots/:slotId/fulfill', async (req, res, next) => {
  const client = await pool.connect();
  try {
    const { asset_id } = req.body || {};
    if (!asset_id) return res.status(400).json({ error: 'asset_id is required' });

    await client.query('BEGIN');
    const slot = await client.query(
      'SELECT * FROM drop_product_plan_slots WHERE id = $1 AND plan_id = $2 FOR UPDATE',
      [req.params.slotId, req.params.id]
    );
    if (!slot.rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Slot not found' });
    }
    if (slot.rows[0].fulfilled_by_asset_id) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Slot is already fulfilled' });
    }

    const planResult = await client.query('SELECT * FROM drop_product_plans WHERE id = $1', [req.params.id]);
    if (!planResult.rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Plan not found' });
    }
    const { drop_id: dropId, product_code: productCode } = planResult.rows[0];

    const asset = await client.query(
      `SELECT ca.id, s.style_code FROM creative_assets ca JOIN styles s ON s.id = ca.style_id
       WHERE ca.id = $1 AND s.drop_id = $2`,
      [asset_id, dropId]
    );
    if (!asset.rows.length || deriveProductCode(asset.rows[0].style_code) !== productCode) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'asset_id does not belong to a style in this product' });
    }

    await client.query('UPDATE drop_product_plan_slots SET fulfilled_by_asset_id = $1 WHERE id = $2', [
      asset_id,
      req.params.slotId,
    ]);
    await client.query('COMMIT');

    const data = await fetchPlanWithSlots(req.params.id);
    res.json(data);
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
});

router.delete('/:id/slots/:slotId/fulfill', async (req, res, next) => {
  try {
    const result = await pool.query(
      `UPDATE drop_product_plan_slots SET fulfilled_by_asset_id = NULL WHERE id = $1 AND plan_id = $2 RETURNING id`,
      [req.params.slotId, req.params.id]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Slot not found' });
    const data = await fetchPlanWithSlots(req.params.id);
    res.json(data);
  } catch (err) {
    next(err);
  }
});

// ── v2.4.8: Swap a concept ──────────────────────────────────────────────────
// (WNDRR, 10 Dec 2026: "we want to add the option to sub a concept out, and you can pick a differ concept from out list or you can
// create a new one".) The concept changes in place: the same row, number and production record (its shoot day, who's on it, the
// Dropbox folder follows the new name at the next folder run). Allowed until it has been filmed; never once editing, an ad or AI
// ads have been made from it.
const SLOT_FOR_SWAP = `
  SELECT s.*, ca.id AS asset_id, ca.status AS asset_status, ca.archived_at AS asset_archived_at, ca.concept_assignee AS asset_assignee,
         ca.concept_name AS asset_concept_name, ca.format AS asset_format, ss.status AS shoot_status,
         (ca.editing_started_at IS NOT NULL OR ca.editing_submitted_at IS NOT NULL OR ca.final_approved_at IS NOT NULL OR ca.ad_setup_approved_at IS NOT NULL
          OR EXISTS (SELECT 1 FROM final_edits fe WHERE fe.creative_asset_id = ca.id)
          OR EXISTS (SELECT 1 FROM ad_setups au WHERE au.creative_asset_id = ca.id)) AS asset_edited,
         EXISTS (SELECT 1 FROM ai_builder_jobs j WHERE j.brief->'team_concepts'->0->>'creative_asset_id' = ca.id::text) AS asset_has_ai_ads
    FROM drop_product_plan_slots s
    LEFT JOIN creative_assets ca ON ca.id = s.fulfilled_by_asset_id
    LEFT JOIN shoot_schedule ss ON ss.creative_asset_id = ca.id
   WHERE s.id = $1 AND s.plan_id = $2
   FOR UPDATE OF s`;

const PW_COLUMNS = 'id, name, default_format, default_classification';

// Changes the slot (locked, from SLOT_FOR_SWAP) and its concept to the target: { pw } a Playbook concept, or { name, format } a new one.
// Who it's assigned to follows the new concept only when the person was filled in automatically and it isn't on the shoot schedule yet.
async function applySwap(client, slot, target) {
  const f = swaps.swapFields(slot, target);
  await client.query(
    `UPDATE drop_product_plan_slots SET concept_name = $2, source = $3, proven_winner_id = $4, default_format = $5, default_classification = $6,
            in_place_of_pw_id = $7, swapped_from = $8, assignee_from_playbook = false WHERE id = $1`,
    [slot.id, f.concept_name, f.source, f.proven_winner_id, f.default_format, f.default_classification, f.in_place_of_pw_id, f.swapped_from]);
  if (slot.asset_id) {
    const people = await assignPeople(client);
    const automatic = !slot.asset_assignee || slot.assignee_from_playbook
      || slot.asset_assignee === autoAssignee({ concept_name: slot.asset_concept_name, format: slot.asset_format }, people);
    const reassign = automatic && PRE_PRODUCTION_STATUSES.includes(slot.asset_status) && (!slot.shoot_status || slot.shoot_status === 'unscheduled');
    await client.query(
      `UPDATE creative_assets SET concept_name = $2, format = $3, concept_classification = $4${reassign ? ', concept_assignee = NULL' : ''}, updated_at = now() WHERE id = $1`,
      [slot.asset_id, f.concept_name, f.default_format, f.default_classification]);
    if (reassign) {
      if (f.proven_winner_id) await applyPlaybookAssignee(client, f.proven_winner_id, { slotId: slot.id });
      await applyDropAssignmentDefaults(client, slot.asset_id);
    }
  }
  await orderPlansByPlaybook(client, [slot.plan_id]);
  return f;
}

// Another concept on the same product with that name (or that Playbook concept): a product never gets the same concept twice.
async function alreadyOnProduct(client, slot, name, pwId) {
  return (await client.query(
    `SELECT concept_name FROM drop_product_plan_slots
      WHERE plan_id = $1 AND id <> $2 AND (lower(btrim(concept_name)) = lower(btrim($3)) OR ($4::int IS NOT NULL AND proven_winner_id = $4))
      LIMIT 1`, [slot.plan_id, slot.id, name, pwId || null])).rows[0] || null;
}

// The Playbook concepts to swap to (Upcoming Drops can't always open Settings' own list): every one, Inactive ones too.
router.get('/playbook', async (req, res, next) => {
  try {
    const rows = (await pool.query(`SELECT id, name, default_format, active FROM proven_winners ORDER BY rank ASC`)).rows;
    res.json({ concepts: rows });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/slots/:slotId/swap', async (req, res, next) => {
  const client = await pool.connect();
  let open = false;
  const stop = async (status, error) => {
    if (open) { await client.query('ROLLBACK'); open = false; }
    return res.status(status).json({ error });
  };
  try {
    const body = req.body || {};
    const pwId = Number.isInteger(Number(body.proven_winner_id)) && Number(body.proven_winner_id) > 0 ? Number(body.proven_winner_id) : null;
    const typed = String(body.concept_name || '').replace(/\s+/g, ' ').trim().slice(0, 255);
    const format = body.format || 'video';
    if (!pwId && !typed) return stop(400, 'Pick a concept from the list, or type a new one.');
    if (!pwId && !FORMATS.includes(format)) return stop(400, `format must be one of: ${FORMATS.join(', ')}`);

    await client.query('BEGIN');
    open = true;
    const slot = (await client.query(SLOT_FOR_SWAP, [req.params.slotId, req.params.id])).rows[0];
    if (!slot) return stop(404, 'That concept isn\'t on this product any more.');
    const why = swaps.whyNotSwap(slot, PRE_PRODUCTION_STATUSES);
    if (why) return stop(409, why);

    let target;
    if (pwId) {
      const pw = (await client.query(`SELECT ${PW_COLUMNS} FROM proven_winners WHERE id = $1`, [pwId])).rows[0];
      if (!pw) return stop(404, 'That concept isn\'t in the Creative Playbook any more.');
      target = { pw };
    } else {
      // a typed name that is a Playbook concept (any capitals) is that concept, with its defaults
      const pw = (await client.query(`SELECT ${PW_COLUMNS} FROM proven_winners WHERE lower(btrim(name)) = lower($1) ORDER BY rank LIMIT 1`, [typed])).rows[0];
      target = pw ? { pw } : { name: typed, format };
    }
    const newName = target.pw ? target.pw.name : target.name;
    if (newName.toLowerCase() === String(slot.concept_name).toLowerCase()) return stop(400, `It's already ${slot.concept_name}.`);
    const dup = await alreadyOnProduct(client, slot, newName, target.pw && target.pw.id);
    if (dup) return stop(409, `${dup.concept_name} is already on this product. Pick another.`);

    await applySwap(client, slot, target);
    await client.query('COMMIT');
    open = false;
    res.json(await fetchPlanWithSlots(req.params.id));
  } catch (err) {
    if (open) await client.query('ROLLBACK').catch(() => {});
    next(err);
  } finally {
    client.release();
  }
});

// A new swap rule (Settings › Creative Playbook) also changes that concept on products of the type, on drops that haven't launched,
// where nothing at all has been done on it yet (the same test trimToTarget uses: not on the shoot schedule, no hook or script, no
// editing). Anything further along is left for the team to swap by hand. -> { swapped, left } (left: still has it, already started
// or the replacement is already there).
async function applySwapRuleToUpcoming(rule) {
  const rows = (await pool.query(
    `SELECT s.id AS slot_id, s.plan_id, p.drop_id, p.product_code,
            (ca.id IS NULL OR (
               ca.archived_at IS NULL AND ca.status = ANY($2::text[])
           AND COALESCE(ca.hook_variations, '[]'::jsonb) = '[]'::jsonb AND COALESCE(ca.hook, '') = '' AND COALESCE(ca.script_notes, '') = ''
           AND ca.editing_started_at IS NULL AND ca.editing_submitted_at IS NULL AND ca.final_approved_at IS NULL AND ca.ad_setup_approved_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM shoot_schedule ss WHERE ss.creative_asset_id = ca.id AND ss.status <> 'unscheduled')
           AND NOT EXISTS (SELECT 1 FROM final_edits fe WHERE fe.creative_asset_id = ca.id)
           AND NOT EXISTS (SELECT 1 FROM ad_setups au WHERE au.creative_asset_id = ca.id)
           AND NOT EXISTS (SELECT 1 FROM ai_builder_jobs j WHERE j.brief->'team_concepts'->0->>'creative_asset_id' = ca.id::text))) AS untouched
       FROM drop_product_plan_slots s
       JOIN drop_product_plans p ON p.id = s.plan_id
       JOIN drops d ON d.id = p.drop_id
       LEFT JOIN creative_assets ca ON ca.id = s.fulfilled_by_asset_id
      WHERE s.proven_winner_id = $1
        AND (d.launch_date IS NULL OR d.launch_date >= (now() AT TIME ZONE 'Australia/Sydney')::date)
      ORDER BY s.plan_id`, [rule.proven_winner_id, PRE_PRODUCTION_STATUSES])).rows;
  const types = new Map();
  let swapped = 0;
  let left = 0;
  const to = (await pool.query(`SELECT ${PW_COLUMNS} FROM proven_winners WHERE id = $1`, [rule.swap_to_id])).rows[0];
  if (!to) return { swapped, left };
  for (const r of rows) {
    const key = `${r.drop_id}|${r.product_code}`;
    if (!types.has(key)) types.set(key, await productTypeOf(r.drop_id, r.product_code));
    if (types.get(key) !== rule.product_type) continue;
    if (!r.untouched) { left += 1; continue; }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const slot = (await client.query(SLOT_FOR_SWAP, [r.slot_id, r.plan_id])).rows[0];
      if (!slot || slot.proven_winner_id !== rule.proven_winner_id || swaps.whyNotSwap(slot, PRE_PRODUCTION_STATUSES)
          || await alreadyOnProduct(client, slot, to.name, to.id)) {
        await client.query('ROLLBACK');
        left += 1;
        continue;
      }
      await applySwap(client, slot, { pw: to });
      await client.query('COMMIT');
      swapped += 1;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }
  return { swapped, left };
}

module.exports = { router, generateOrTopUpPlan, ensureDropProductionLinkage, applyDropAssignmentDefaults, applyPlaybookAssignee, trimToTarget, orderPlansByPlaybook, orderPlansNow, PLAYBOOK_ORDER_SQL, applySwapRuleToUpcoming, SLOT_FOR_SWAP };
