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

// ── v1.9.9 follow-up: new Rug Drop / Styling references, Meta ad covers for the tiles, kept concepts renamed ──
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const refOf = async (name) => (await q(
  `SELECT rl.* FROM proven_winners pw JOIN reference_library rl ON rl.id = pw.reference_id WHERE lower(pw.name) = lower($1) AND pw.active`, [name]))[0];
const fx2 = {};

test('v1.9.9 setup: production as v1.9.8 left it (Mantra links, Instagram-blocked tiles, a kept "Flatlay Photo" slot)', { skip }, async () => {
  const sup = refresh.SUPERSEDED_LINKS;
  await q("UPDATE reference_library SET link = $1, meta_ad_id = NULL, meta_creative_id = NULL WHERE id = (SELECT reference_id FROM proven_winners WHERE name = 'Rug Drop')", [sup['Rug Drop'][0]]);
  await q("UPDATE reference_library SET link = $1, meta_ad_id = NULL, meta_creative_id = NULL WHERE id = (SELECT reference_id FROM proven_winners WHERE name = 'Styling')", [sup.Styling[0]]);
  await q(`UPDATE reference_library SET meta_ad_id = NULL, meta_creative_id = NULL, preview_status = 'none', preview_checked_at = now()
            WHERE id IN (SELECT reference_id FROM proven_winners WHERE name IN ('Concrete Flatlay', 'Concrete Drop', 'In The Wild (street)'))`);
  const styleB = (await q("SELECT id FROM styles WHERE style_code = 'PTB001BLK'"))[0].id;
  const add = async (planId, rank, pwId, slotName, assetName, extra) => {
    const assetId = await makeAsset(styleB, assetName, 'video', extra);
    await q(`INSERT INTO drop_product_plan_slots (plan_id, slot_rank, source, concept_name, proven_winner_id, fulfilled_by_asset_id, default_format, default_classification)
             VALUES ($1, $2, 'proven', $3, $4, $5, 'video', 'tested_proven')`, [planId, rank, slotName, pwId, assetId]);
    return assetId;
  };
  fx2.started = await add(fx.planB, 6, fx.idOf['Flatlay Photo'], 'Flatlay Photo', 'Flatlay Photo', { status: 'concept_script' });
  fx2.notStarted = await add(fx.planB, 7, fx.idOf['Flatlay Photo'], 'Flatlay Photo', 'Flatlay Photo', { hook: 'Kept because of this hook' });
  fx2.custom = await add(fx.planB, 8, fx.idOf['Flaylay Video'], 'Flaylay Video', 'Custom asset name', { hook: 'x' });
  fx2.results = await Promise.all([refresh.applyPlaybookReferenceUpdate(pool), refresh.applyPlaybookReferenceUpdate(pool)]);
  assert.equal(fx2.results.filter((r) => !r.already).length, 1);
});

test('v1.9.9 references: Rug Drop -> Doomsday and Styling -> Motif + Reaper; the others get their Meta ad; a renamed entry is left alone', { skip }, async () => {
  const applied = fx2.results.find((r) => !r.already);
  assert.deepEqual(applied.references.replaced, ['Rug Drop', 'Styling']);
  assert.deepEqual(applied.references.linked, ['Concrete Flatlay', 'Concrete Drop']);
  assert.equal(applied.references.skipped.length, 1);
  assert.match(applied.references.skipped[0], /^In the Wild/);
  const byName = Object.fromEntries(refresh.PLAYBOOK.map((c) => [c.name, c]));
  for (const name of ['Rug Drop', 'Styling', 'Concrete Flatlay', 'Concrete Drop']) {
    const r = await refOf(name);
    assert.equal(r.link, byName[name].link, name);
    assert.equal(r.meta_ad_id, byName[name].metaAdId, name);
    assert.equal(r.meta_creative_id, byName[name].metaCreativeId, name);
    assert.equal(r.preview_status, null, `${name} is queued for a new picture`);
  }
  assert.match((await refOf('Rug Drop')).link, /Ddz4Y7vA1xZ/);
  assert.match((await refOf('Styling')).link, /DXdr2D7ACkZ/);
  const itw = await refOf('In The Wild (street)');
  assert.equal(itw.meta_ad_id, null, 'an entry renamed in Settings is not touched');
  // the Mantra references are not deleted, only no longer linked
  assert.equal((await q('SELECT COUNT(*)::int AS n FROM reference_library WHERE link = ANY($1::text[])', [[...refresh.SUPERSEDED_LINKS['Rug Drop'], ...refresh.SUPERSEDED_LINKS.Styling]]))[0].n, 2);
});

test('v1.9.9 names: kept concepts on Upcoming Drops show the Playbook name; format follows only if not started; a custom asset name and launched drops are kept', { skip }, async () => {
  const asset = async (id) => (await q('SELECT concept_name, format FROM creative_assets WHERE id = $1', [id]))[0];
  const slot = async (id) => (await q('SELECT concept_name, default_format FROM drop_product_plan_slots WHERE fulfilled_by_asset_id = $1', [id]))[0];
  assert.deepEqual(await slot(fx2.started), { concept_name: 'Concrete Flatlay', default_format: 'video' });
  assert.deepEqual(await asset(fx2.started), { concept_name: 'Concrete Flatlay', format: 'video' });
  assert.deepEqual(await slot(fx2.notStarted), { concept_name: 'Concrete Flatlay', default_format: 'static' });
  assert.deepEqual(await asset(fx2.notStarted), { concept_name: 'Concrete Flatlay', format: 'static' });
  assert.equal((await slot(fx2.custom)).concept_name, 'Concrete Drop');
  assert.equal((await asset(fx2.custom)).concept_name, 'Custom asset name');
  const past = await slotsOf(fx.planC);
  assert.equal(past[0].concept_name, 'Flatlay Photo', 'a launched drop keeps its history');
  assert.deepEqual(await refresh.applyPlaybookReferenceUpdate(pool), { already: true });
});

test('preview tile: a reference that is a Meta ad stores that ad\'s cover (falls back to meta_ads for the creative)', { skip }, async () => {
  const preview = require('../src/lib/referencePreview');
  const rug = await refOf('Rug Drop');
  const asked = [];
  const deps = { metaCover: async (cid) => { asked.push(cid); return 'https://scontent.example.test/cover.jpg'; }, get: async () => ({ status: 200, headers: {}, body: PNG }) };
  const source = await preview.storeAuto(pool, rug.id, rug.link, deps);
  assert.equal(source, 'meta_ad');
  assert.deepEqual(asked, ['1346060350738570']);
  const img = (await q("SELECT mime_type FROM reference_library_images WHERE reference_id = $1 AND kind = 'auto'", [rug.id]))[0];
  assert.equal(img.mime_type, 'image/png');
  const after = (await q('SELECT preview_status, preview_source FROM reference_library WHERE id = $1', [rug.id]))[0];
  assert.deepEqual(after, { preview_status: 'ok', preview_source: 'meta_ad' });
  // only the ad id known: the creative comes from the synced meta_ads row
  await q("INSERT INTO meta_ads (meta_ad_id, meta_creative_id, ad_name) VALUES ('999000111', '777000222', 'test ad') ON CONFLICT DO NOTHING");
  const refId = (await q("INSERT INTO reference_library (link, comment, idea_type, added_by, meta_ad_id) VALUES ('https://www.instagram.com/p/test/', 't', 'bau', 't', '999000111') RETURNING id"))[0].id;
  asked.length = 0;
  assert.ok(await preview.metaAdCover(pool, refId, deps));
  assert.deepEqual(asked, ['777000222']);
  // no Meta ad at all: the ordinary page preview is used, unchanged
  const plain = (await q("INSERT INTO reference_library (link, comment, idea_type, added_by) VALUES ('https://example.test/page', 't', 'bau', 't') RETURNING id"))[0].id;
  assert.equal(await preview.metaAdCover(pool, plain, deps), null);
});

test('largeCoverForCreative: one read-only Meta read, then the cache; nothing when automatic Meta refresh is off', { skip }, async () => {
  const thumbs = require('../src/lib/metaCreativeThumbs');
  let calls = 0;
  const deps = { db: pool, configured: () => true, autoEnabled: () => true,
    metaGetByIds: async (ids) => { calls += 1; return { [ids[0]]: { id: ids[0], object_type: 'VIDEO', video_id: '1', thumbnail_url: 'https://scontent.xx.fbcdn.net/v/t45.1600-4/large.jpg' } }; } };
  assert.equal(await thumbs.largeCoverForCreative('555000111', {}, deps), 'https://scontent.xx.fbcdn.net/v/t45.1600-4/large.jpg');
  assert.equal(await thumbs.largeCoverForCreative('555000111', {}, deps), 'https://scontent.xx.fbcdn.net/v/t45.1600-4/large.jpg');
  assert.equal(calls, 1, 'second answer comes from the cache');
  assert.equal(await thumbs.largeCoverForCreative('555000999', {}, { ...deps, autoEnabled: () => false }), null);
  assert.equal(calls, 1, 'no Meta read while automatic refresh is off');
});
