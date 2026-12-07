// v2.3.7: Settings › Creative Playbook › Overall Drop Creative (/api/drop-creative-concepts). The concepts a drop with 2+ products gets,
// in the order every drop's Overall Drop Creative table is listed in. What a change does to drops: lib/dropConcepts.js.
const express = require('express');
const { pool } = require('../db');
const dk = require('../lib/dropConcepts');

const router = express.Router();

// One change in one transaction; a 4xx error answers with its own plain message.
function inTransaction(handler) {
  return async (req, res, next) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const out = await handler(client, req, res);
      await client.query('COMMIT');
      if (out !== undefined) res.status(out.status || 200).json(out.body);
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: err.message });
      next(err);
    } finally {
      client.release();
    }
  };
}
const notFound = () => Object.assign(new Error("That concept isn't there any more."), { status: 404 });
const list = async (db) => (await db.query('SELECT * FROM drop_creative_concepts ORDER BY rank, id')).rows;

router.get('/', async (req, res, next) => {
  try { res.json(await list(pool)); } catch (err) { next(err); }
});

router.post('/', inTransaction(async (client, req) => {
  const f = await dk.cleanConcept(client, req.body, { creating: true });
  const ids = (await client.query('SELECT id FROM drop_creative_concepts ORDER BY rank, id')).rows.map((r) => r.id);
  const row = (await client.query(
    'INSERT INTO drop_creative_concepts (name, format, example, rank) VALUES ($1, $2, $3, $4) RETURNING id',
    [f.name, f.format, f.example || null, ids.length + 1])).rows[0];
  let pos = Number.parseInt(req.body && req.body.position, 10);
  if (!Number.isInteger(pos) || pos < 1 || pos > ids.length + 1) pos = ids.length + 1;
  ids.splice(pos - 1, 0, row.id);
  await dk.rewriteRanks(client, ids);
  const added = await dk.addToUpcomingDrops(client, row.id, req.user && req.user.id);
  const concept = (await client.query('SELECT * FROM drop_creative_concepts WHERE id = $1', [row.id])).rows[0];
  return { status: 201, body: { concept, added_to_drops: added } };
}));

// Registered before PUT /:id so "/reorder" isn't read as an id.
router.put('/reorder', inTransaction(async (client, req) => {
  const ordered = Array.isArray(req.body && req.body.ordered_ids) ? req.body.ordered_ids.map(Number) : [];
  const current = (await client.query('SELECT id FROM drop_creative_concepts')).rows.map((r) => r.id);
  const same = ordered.length === current.length && new Set(ordered).size === ordered.length && current.every((id) => ordered.includes(id));
  if (!same) throw Object.assign(new Error('The list changed while you were moving it. Refresh the page and try again.'), { status: 400 });
  await dk.rewriteRanks(client, ordered);
  return { body: await list(client) };
}));

router.put('/:id', inTransaction(async (client, req) => {
  const id = Number.parseInt(req.params.id, 10);
  const cur = Number.isInteger(id) ? (await client.query('SELECT * FROM drop_creative_concepts WHERE id = $1 FOR UPDATE', [id])).rows[0] : null;
  if (!cur) throw notFound();
  // the example as it was saved isn't checked again (an ad the team named may not be in the app's Meta data yet), only a new one
  const body = { ...(req.body || {}) };
  if ('example' in body && dk.sameExample(body.example, cur.example)) delete body.example;
  const f = await dk.cleanConcept(client, body);
  const keys = Object.keys(f);
  if (keys.length) {
    await client.query(
      `UPDATE drop_creative_concepts SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`,
      [cur.id, ...keys.map((k) => f[k])]);
  }
  const out = { added_to_drops: 0, removed_from_drops: 0, examples_updated: 0 };
  if ('example' in f && (f.example || null) !== (cur.example || null)) {
    out.examples_updated = await dk.followExample(client, cur.id, await dk.exampleFor(client, cur.example), await dk.exampleFor(client, f.example));
  }
  if ('active' in f && f.active !== cur.active) {
    if (f.active) out.added_to_drops = await dk.addToUpcomingDrops(client, cur.id, req.user && req.user.id);
    else out.removed_from_drops = await dk.removeUntouched(client, cur.id);
  }
  const concept = (await client.query('SELECT * FROM drop_creative_concepts WHERE id = $1', [cur.id])).rows[0];
  return { body: { concept, ...out } };
}));

router.delete('/:id', inTransaction(async (client, req) => {
  const id = Number.parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || !(await client.query('SELECT 1 FROM drop_creative_concepts WHERE id = $1 FOR UPDATE', [id])).rows.length) throw notFound();
  const removed = await dk.removeUntouched(client, id); // rows with work on them stay, unlinked (they go to the bottom of their drop's list)
  await client.query('DELETE FROM drop_creative_concepts WHERE id = $1', [id]);
  await dk.rewriteRanks(client, (await client.query('SELECT id FROM drop_creative_concepts ORDER BY rank, id')).rows.map((r) => r.id));
  return { body: { removed_from_drops: removed } };
}));

module.exports = router;
