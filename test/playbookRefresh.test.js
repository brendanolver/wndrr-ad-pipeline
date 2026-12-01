// Database test for the one-time Creative Playbook refresh (v1.9.8, lib/playbookRefresh.js).
// Needs a throwaway, EMPTY Postgres database: PLAYBOOK_REFRESH_DB_URL=postgres://user:pass@localhost:5432/scratch npm test
// Without it the suite is skipped (it never touches any other database). The app's own migrations build the schema first.
const test = require('node:test');
const assert = require('node:assert/strict');

const DB_URL = process.env.PLAYBOOK_REFRESH_DB_URL;
const skip = DB_URL ? false : 'set PLAYBOOK_REFRESH_DB_URL to an empty scratch Postgres database to run this suite';

let pool;
let refresh;

async function q(sql, params) { return (await pool.query(sql, params)).rows; }

async function makeAsset(styleId, name, format, extra = {}) {
  const cols = ['style_id', 'concept_name', 'format', 'concept_classification', ...Object.keys(extra)];
  const vals = [styleId, name, format, 'tested_proven', ...Object.values(extra)];
  const ph = vals.map((_, i) => `$${i + 1}`).join(', ');
  return (await q(`INSERT INTO creative_assets (${cols.join(', ')}) VALUES (${ph}) RETURNING id`, vals))[0].id;
}

// A plan with one Playbook slot per active Proven Winner (as generateOrTopUpPlan would make it), with optional per-concept asset edits.
async function makePlan(dropId, productCode, styleId, touched = {}) {
  const planId = (await q('INSERT INTO drop_product_plans (drop_id, product_code, last_known_target) VALUES ($1, $2, 8) RETURNING id', [dropId, productCode]))[0].id;
  const pws = await q('SELECT id, name, default_format FROM proven_winners WHERE active ORDER BY rank');
  let rank = 1;
  for (const pw of pws) {
    const assetId = await makeAsset(styleId, pw.name, pw.default_format, touched[pw.name] || {});
    await q(`INSERT INTO drop_product_plan_slots (plan_id, slot_rank, source, concept_name, proven_winner_id, fulfilled_by_asset_id, default_format, default_classification)
             VALUES ($1, $2, 'proven', $3, $4, $5, $6, 'tested_proven')`, [planId, rank, pw.name, pw.id, assetId, pw.default_format]);
    rank += 1;
  }
  return planId;
}

const slotsOf = (planId) => q(
  `SELECT s.slot_rank, s.source, s.concept_name, ca.archived_at FROM drop_product_plan_slots s LEFT JOIN creative_assets ca ON ca.id = s.fulfilled_by_asset_id
    WHERE s.plan_id = $1 ORDER BY s.slot_rank`, [planId]);

let fx = {};

test.before(async () => {
  if (skip) return;
  process.env.DATABASE_URL = DB_URL;
  const db = require('../src/db');
  pool = db.pool;
  await db.runMigrations();
  refresh = require('../src/lib/playbookRefresh');
  // production's list has the "Flaylay Video" typo and the seeded eight; reproduce that
  await q("UPDATE proven_winners SET name = 'Flaylay Video' WHERE name = 'Flatlay Video'");
  const before = await q('SELECT id, name FROM proven_winners ORDER BY rank');
  fx.idOf = Object.fromEntries(before.map((r) => [r.name, r.id]));
  fx.upcoming = (await q("INSERT INTO drops (name, launch_date) VALUES ('Upcoming test drop', (now() AT TIME ZONE 'Australia/Sydney')::date + 14) RETURNING id"))[0].id;
  fx.past = (await q("INSERT INTO drops (name, launch_date) VALUES ('Past test drop', (now() AT TIME ZONE 'Australia/Sydney')::date - 30) RETURNING id"))[0].id;
  const style = async (code) => (await q("INSERT INTO styles (style_code, name, tier) VALUES ($1, $1, 'new_drop') RETURNING id", [code]))[0].id;
  // A: untouched (like the screenshot) + a manually added New/Test concept
  fx.planA = await makePlan(fx.upcoming, 'PTA001', await style('PTA001BLK'));
  const manualAsset = await makeAsset((await q("SELECT id FROM styles WHERE style_code = 'PTA001BLK'"))[0].id, 'My Test Idea', 'video');
  await q(`INSERT INTO drop_product_plan_slots (plan_id, slot_rank, source, concept_name, fulfilled_by_asset_id) VALUES ($1, 9, 'new', 'My Test Idea', $2)`, [fx.planA, manualAsset]);
  // B: some concepts already worked on
  fx.planB = await makePlan(fx.upcoming, 'PTB001', await style('PTB001BLK'), {
    'POV from iPhone': { concept_assignee: 'Mark' },
    'Try on/Flatlay Video': { status: 'filming' },
    'Ecom Photo': { hook: 'Written hook' },
    'Green Screen Video': { archived_at: new Date() },
    'Rug Try On': { target_date: '2027-01-10' },
  });
  // C: a drop that has already launched
  fx.planC = await makePlan(fx.past, 'PTC001', await style('PTC001BLK'));
  // two runs at once: exactly one applies
  fx.results = await Promise.all([refresh.applyPlaybookRefresh(pool), refresh.applyPlaybookRefresh(pool)]);
});

test.after(async () => { if (pool) await pool.end(); });

test('runs exactly once even when two start-ups race', { skip }, () => {
  const applied = fx.results.filter((r) => !r.already);
  assert.equal(applied.length, 1);
  assert.equal(fx.results.filter((r) => r.already).length, 1);
});

test('Playbook: the five concepts, ranked, with formats and reference links; old rows reused or deactivated, never deleted', { skip }, async () => {
  const active = await q(`SELECT pw.id, pw.name, pw.rank, pw.default_format, pw.default_classification, rl.link
                            FROM proven_winners pw LEFT JOIN reference_library rl ON rl.id = pw.reference_id WHERE pw.active ORDER BY pw.rank`);
  assert.deepEqual(active.map((r) => [r.rank, r.name, r.default_format]), [
    [1, 'In the Wild', 'video'], [2, 'Concrete Flatlay', 'static'], [3, 'Concrete Drop', 'video'], [4, 'Rug Drop', 'video'], [5, 'Styling', 'video']]);
  assert.ok(active.every((r) => r.default_classification === 'tested_proven'));
  assert.deepEqual(active.map((r) => r.link), refresh.PLAYBOOK.map((c) => c.link));
  // Flatlay Photo became Concrete Flatlay and Flaylay Video became Concrete Drop (same rows, so existing links follow)
  assert.equal(active[1].id, fx.idOf['Flatlay Photo']);
  assert.equal(active[2].id, fx.idOf['Flaylay Video']);
  const inactive = await q('SELECT name, rank FROM proven_winners WHERE NOT active ORDER BY rank');
  assert.deepEqual(inactive.map((r) => r.name), ['POV from iPhone', 'Try on/Flatlay Video', 'Ecom Photo', 'Green Screen Video', 'Product Close Up', 'Rug Try On']);
  assert.deepEqual(inactive.map((r) => r.rank), [6, 7, 8, 9, 10, 11]);
  assert.equal((await q('SELECT COUNT(*)::int AS n FROM proven_winners'))[0].n, 11);
  const refs = await q("SELECT preview_status FROM reference_library WHERE added_by LIKE 'Creative Playbook refresh%'");
  assert.equal(refs.length, 5);
  assert.ok(refs.every((r) => r.preview_status === null), 'new references are left for the preview backfill');
});

test('untouched upcoming product: every Playbook concept is archived and removed; the manual concept stays and moves to rank 1', { skip }, async () => {
  const slots = await slotsOf(fx.planA);
  assert.deepEqual(slots.map((s) => [s.slot_rank, s.source, s.concept_name]), [[1, 'new', 'My Test Idea']]);
  const archived = await q("SELECT COUNT(*)::int AS n FROM creative_assets WHERE archive_reason LIKE 'Creative Playbook refresh%' AND style_id = (SELECT id FROM styles WHERE style_code = 'PTA001BLK')");
  assert.equal(archived[0].n, 8);
  const logged = await q("SELECT COUNT(*)::int AS n FROM concept_lifecycle_log WHERE action = 'archive' AND reason LIKE 'Creative Playbook refresh%'");
  assert.ok(logged[0].n >= 8);
});

test('partly worked product: anything assigned, filming, written up, archived or dated stays, renumbered in order', { skip }, async () => {
  const slots = await slotsOf(fx.planB);
  assert.deepEqual(slots.map((s) => [s.slot_rank, s.concept_name]), [
    [1, 'POV from iPhone'], [2, 'Try on/Flatlay Video'], [3, 'Ecom Photo'], [4, 'Green Screen Video'], [5, 'Rug Try On']]);
});

test('a drop that has already launched is not touched', { skip }, async () => {
  const slots = await slotsOf(fx.planC);
  assert.equal(slots.length, 8);
  assert.ok(slots.every((s) => s.archived_at === null));
  assert.equal(slots[0].concept_name, 'Flatlay Photo', 'its history keeps the old names');
});

test("the product page's top-up would now add the five in rank order (same query as generateOrTopUpPlan)", { skip }, async () => {
  const used = (await q('SELECT proven_winner_id FROM drop_product_plan_slots WHERE plan_id = $1 AND proven_winner_id IS NOT NULL', [fx.planA])).map((r) => r.proven_winner_id);
  const next = await q('SELECT name FROM proven_winners WHERE active AND NOT (id = ANY($1::int[])) ORDER BY rank ASC LIMIT $2', [used, 7]);
  assert.deepEqual(next.map((r) => r.name), ['In the Wild', 'Concrete Flatlay', 'Concrete Drop', 'Rug Drop', 'Styling']);
});

test('a later Settings change is never undone by another start-up', { skip }, async () => {
  await q("UPDATE proven_winners SET active = true WHERE name = 'Ecom Photo'");
  await q("UPDATE proven_winners SET name = 'In The Wild (street)' WHERE name = 'In the Wild'");
  const again = await refresh.applyPlaybookRefresh(pool);
  assert.deepEqual(again, { already: true });
  assert.equal((await q("SELECT active FROM proven_winners WHERE name = 'Ecom Photo'"))[0].active, true);
  assert.equal((await q("SELECT COUNT(*)::int AS n FROM proven_winners WHERE name = 'In The Wild (street)'"))[0].n, 1);
});
