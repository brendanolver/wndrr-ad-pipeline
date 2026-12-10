const express = require('express');
const { pool } = require('../db');
const { FORMATS, CONCEPT_CLASSIFICATIONS, CONCEPT_ASSIGNEES } = require('../lib/statuses');
const preview = require('../lib/referencePreview');
const exampleAds = require('../lib/exampleAds');
const { applyPlaybookAssignee, orderPlansByPlaybook, applySwapRuleToUpcoming } = require('./dropProductPlans');
const swaps = require('../lib/conceptSwaps');

const router = express.Router();

function validateDefaults(body, res) {
  if (body.default_format && !FORMATS.includes(body.default_format)) {
    res.status(400).json({ error: `default_format must be one of: ${FORMATS.join(', ')}` });
    return false;
  }
  if (body.default_classification && !CONCEPT_CLASSIFICATIONS.includes(body.default_classification)) {
    res.status(400).json({ error: `default_classification must be one of: ${CONCEPT_CLASSIFICATIONS.join(', ')}` });
    return false;
  }
  if (body.default_assignee && !CONCEPT_ASSIGNEES.includes(body.default_assignee)) {
    res.status(400).json({ error: `default_assignee must be one of: ${CONCEPT_ASSIGNEES.join(', ')}, or blank` });
    return false;
  }
  // v2.2.3: the example is a link or a Meta ad's name (looked up when it's saved)
  if (body.reference_link && exampleAds.isLink(body.reference_link) && !preview.publicUrl(String(body.reference_link).trim())) {
    res.status(400).json({ error: 'Enter a full web link (https://...) to the example, or the Meta ad\'s name' });
    return false;
  }
  return true;
}

// The Playbook entry's example (v2.2.3: a link or a Meta ad's name) is saved by lib/exampleAds.savePlaybookExample: ONE Reference Library
// record the entry links to, so every Upcoming Drop concept from this entry shows it.
// A typed name that isn't one of WNDRR's Meta ads -> 400 with a plain message (before anything is written).
async function exampleFrom(body, res) {
  try { return { ok: true, ex: await exampleAds.resolveExample(pool, body.reference_link) }; } catch (err) {
    if (err.status === 400) { res.status(400).json({ error: err.message }); return { ok: false }; }
    throw err;
  }
}

const FULL_QUERY = `SELECT pw.*, rl.link AS reference_link, rl.meta_ad_id AS reference_meta_ad_id,
  (SELECT m.ad_name FROM meta_ads m WHERE m.meta_ad_id = rl.meta_ad_id) AS reference_ad_name
  FROM proven_winners pw LEFT JOIN reference_library rl ON rl.id = pw.reference_id`;

// Rank is a plain integer column; every order-changing mutation rewrites
// the full list's ranks (1..N) inside a transaction rather than juggling
// unique-constraint swaps -- this is also what makes "auto-renumber after
// reorder" literally true.
async function rewriteRanks(client, orderedIds) {
  for (let i = 0; i < orderedIds.length; i += 1) {
    await client.query('UPDATE proven_winners SET rank = $1, updated_at = now() WHERE id = $2', [i + 1, orderedIds[i]]);
  }
}

router.get('/', async (req, res, next) => {
  try {
    const result = await pool.query(`${FULL_QUERY} ORDER BY pw.rank ASC`);
    res.json(result.rows);
  } catch (err) {
    next(err);
  }
});

router.post('/', async (req, res, next) => {
  const client = await pool.connect();
  try {
    const { name, description, position, default_format, default_classification, default_assignee, reference_link } = req.body || {};
    if (!name || !name.trim()) return res.status(400).json({ error: 'name is required' });
    if (!validateDefaults(req.body || {}, res)) return;
    const example = reference_link ? await exampleFrom(req.body, res) : { ok: true, ex: null };
    if (!example.ok) return;

    await client.query('BEGIN');
    const existing = await client.query('SELECT id FROM proven_winners ORDER BY rank ASC');
    const existingIds = existing.rows.map((r) => r.id);

    const inserted = await client.query(
      `INSERT INTO proven_winners (name, description, rank, default_format, default_classification, default_assignee)
       VALUES ($1, $2, $3, COALESCE($4, 'video'), COALESCE($5, 'tested_proven'), $6) RETURNING id`,
      [name.trim(), description || null, existingIds.length + 1, default_format || null, default_classification || null, default_assignee || null]
    );
    const newId = inserted.rows[0].id;

    let pos = Number.isInteger(position) ? position : Number.parseInt(position, 10);
    if (!Number.isInteger(pos) || pos < 1) pos = existingIds.length + 1;
    pos = Math.min(pos, existingIds.length + 1);
    existingIds.splice(pos - 1, 0, newId);

    await rewriteRanks(client, existingIds);
    await orderPlansByPlaybook(client); // v2.3.7: every product's concepts follow the Playbook's order
    const fetchRef = example.ex ? await exampleAds.savePlaybookExample(client, newId, example.ex, req.user) : null;
    await client.query('COMMIT');
    if (fetchRef) await preview.requestPreview(pool, fetchRef.id, fetchRef.link).catch(() => {}); // the picture is fetched in the background after the save

    const full = await pool.query(`${FULL_QUERY} WHERE pw.id = $1`, [newId]);
    res.status(201).json(full.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
});

// Registered before PUT /:id so "/reorder" isn't shadowed as an :id param
// (same convention drops.js follows for GET /suggestions vs GET /:id).
router.put('/reorder', async (req, res, next) => {
  const client = await pool.connect();
  try {
    const { ordered_ids } = req.body || {};
    if (!Array.isArray(ordered_ids) || !ordered_ids.length) {
      return res.status(400).json({ error: 'ordered_ids is required' });
    }

    const current = await pool.query('SELECT id FROM proven_winners');
    const currentSet = new Set(current.rows.map((r) => r.id));
    const requestedSet = new Set(ordered_ids.map(Number));
    const sameSize = currentSet.size === requestedSet.size;
    const sameMembers = sameSize && [...currentSet].every((id) => requestedSet.has(id));
    if (!sameMembers) {
      return res.status(400).json({ error: 'ordered_ids must contain exactly the current set of Proven Winner ids' });
    }

    await client.query('BEGIN');
    await rewriteRanks(client, ordered_ids.map(Number));
    await orderPlansByPlaybook(client); // v2.3.7: every product's concepts follow the new order
    await client.query('COMMIT');

    const result = await pool.query('SELECT * FROM proven_winners ORDER BY rank ASC');
    res.json(result.rows);
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
});

router.put('/:id', async (req, res, next) => {
  const client = await pool.connect();
  try {
    const { name, description, default_format, default_classification } = req.body || {};
    const body = req.body || {};
    if (name != null && !name.trim()) return res.status(400).json({ error: 'name cannot be blank' });
    if (!validateDefaults(body, res)) return;
    // reference_link / default_assignee: absent = leave as is; blank = clear
    const hasAssignee = Object.prototype.hasOwnProperty.call(body, 'default_assignee');
    const hasReference = Object.prototype.hasOwnProperty.call(body, 'reference_link');
    const example = hasReference ? await exampleFrom(body, res) : { ok: true, ex: null };
    if (!example.ok) return;

    await client.query('BEGIN');
    const result = await client.query(
      `UPDATE proven_winners SET
         name = COALESCE($1, name), description = $2,
         default_format = COALESCE($3, default_format), default_classification = COALESCE($4, default_classification),
         default_assignee = CASE WHEN $6 THEN $7 ELSE default_assignee END,
         updated_at = now()
       WHERE id = $5 RETURNING id`,
      [name ? name.trim() : null, description || null, default_format || null, default_classification || null, req.params.id, hasAssignee, body.default_assignee || null]
    );
    if (result.rows.length === 0) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Proven Winner not found' }); }
    const fetchRef = hasReference ? await exampleAds.savePlaybookExample(client, req.params.id, example.ex, req.user) : null;
    // the Playbook person flows to this concept on every drop (unassigned ones, and ones previously filled from here); saving the entry again is safe and re-applies it
    const applied = await applyPlaybookAssignee(client, Number(req.params.id));
    if (name) await orderPlansByPlaybook(client); // v2.3.7: a concept added by hand under the new name takes this entry's place
    await client.query('COMMIT');
    if (fetchRef) await preview.requestPreview(pool, fetchRef.id, fetchRef.link).catch(() => {});

    const full = await pool.query(`${FULL_QUERY} WHERE pw.id = $1`, [req.params.id]);
    res.json({ ...full.rows[0], assignee_applied: applied });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    next(err);
  } finally { client.release(); }
});

router.patch('/:id/active', async (req, res, next) => {
  try {
    const { active } = req.body || {};
    if (typeof active !== 'boolean') return res.status(400).json({ error: 'active must be a boolean' });

    const result = await pool.query(
      `UPDATE proven_winners SET active = $1, updated_at = now() WHERE id = $2 RETURNING *`,
      [active, req.params.id]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Proven Winner not found' });
    res.json(result.rows[0]);
  } catch (err) {
    next(err);
  }
});

// ── v2.4.8: swaps per product type ─────────────────────────────────────────
// (WNDRR, 10 Dec 2026: "for shorts … we will never do a rug drop, instead a faceless try on, for shirts again will never do it,
// usually do a styling GRWM".) A product of that type gets the other concept in this one's place (lib/conceptSwaps.js).
const SWAPS_QUERY = `SELECT w.id, w.proven_winner_id, w.product_type, w.swap_to_id, t.name AS swap_to_name
  FROM proven_winner_swaps w JOIN proven_winners t ON t.id = w.swap_to_id`;

router.get('/swaps', async (req, res, next) => {
  try {
    const rows = (await pool.query(`${SWAPS_QUERY} ORDER BY w.proven_winner_id, w.product_type`)).rows;
    res.json({ swaps: rows, product_types: swaps.PRODUCT_TYPES });
  } catch (err) {
    next(err);
  }
});

// Adds (or changes) one, then does the same on drops that haven't launched where nothing has been done on that concept yet.
router.post('/:id/swaps', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const type = swaps.cleanType(req.body && req.body.product_type);
    const toId = Number(req.body && req.body.swap_to_id);
    if (!swaps.validType(type)) return res.status(400).json({ error: 'Pick a product type from the list.' });
    if (!Number.isInteger(toId) || toId <= 0) return res.status(400).json({ error: 'Pick the concept to use instead.' });
    if (toId === id) return res.status(400).json({ error: 'Pick a different concept to use instead.' });
    const found = (await pool.query('SELECT id FROM proven_winners WHERE id = ANY($1::int[])', [[id, toId]])).rows;
    if (found.length < 2) return res.status(404).json({ error: 'That concept isn\'t in the Creative Playbook any more.' });
    const rule = (await pool.query(
      `INSERT INTO proven_winner_swaps (proven_winner_id, product_type, swap_to_id) VALUES ($1, $2, $3)
       ON CONFLICT (proven_winner_id, product_type) DO UPDATE SET swap_to_id = EXCLUDED.swap_to_id
       RETURNING id, proven_winner_id, product_type, swap_to_id`, [id, type, toId])).rows[0];
    const applied = await applySwapRuleToUpcoming(rule);
    const swap = (await pool.query(`${SWAPS_QUERY} WHERE w.id = $1`, [rule.id])).rows[0];
    res.status(201).json({ swap, ...applied });
  } catch (err) {
    next(err);
  }
});

// Removing one only stops it for products from now on; concepts it already swapped stay as they are.
router.delete('/swaps/:swapId', async (req, res, next) => {
  try {
    const r = await pool.query('DELETE FROM proven_winner_swaps WHERE id = $1', [Number(req.params.swapId) || 0]);
    if (!r.rowCount) return res.status(404).json({ error: 'That swap has already been removed.' });
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', async (req, res, next) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const deleted = await client.query('DELETE FROM proven_winners WHERE id = $1 RETURNING id', [req.params.id]);
    if (deleted.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Proven Winner not found' });
    }
    const remaining = await client.query('SELECT id FROM proven_winners ORDER BY rank ASC');
    await rewriteRanks(client, remaining.rows.map((r) => r.id));
    await orderPlansByPlaybook(client); // v2.3.7: its concepts on drops aren't in the Playbook any more, so they go to the bottom
    await client.query('COMMIT');
    res.status(204).end();
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
});

module.exports = router;
