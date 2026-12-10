// v2.3.7 (WNDRR, 7 Dec 2026): concepts follow the Settings order (Proven Winners for a product's concepts, the new Overall Drop Creative
// list for the whole drop's), the Overall Drop Creative list lives in Settings, and a drop with one product has no Overall Drop Creative.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const dk = require('../src/lib/dropConcepts');
const dc = require('../src/lib/dropCreatives');
const { summarize } = require('../src/routes/drops');
const plans = require('../src/routes/dropProductPlans');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const product = (target, covered) => ({ creative_target: target, current_coverage: covered, status: covered >= target ? 'green' : 'red', styles: [{}, {}] });

// A pretend database: answers each query in turn from `answers` (by matching text), and keeps every query it was sent.
function fakeDb(answers = []) {
  const sent = [];
  return {
    sent,
    async query(sql, params) {
      sent.push({ sql: String(sql).replace(/\s+/g, ' ').trim(), params });
      const a = answers.find((x) => x.match.test(sql));
      return a ? (typeof a.rows === 'function' ? a.rows(params) : { rows: a.rows || [], rowCount: a.rowCount != null ? a.rowCount : (a.rows || []).length }) : { rows: [], rowCount: 0 };
    },
  };
}

test('one product: no Overall Drop Creative, unless work on one has started; 2+ products: always', () => {
  assert.strictEqual(dk.shown(1, 0), false, 'Reaper Panel Trackshort: one product, nothing started');
  assert.strictEqual(dk.shown(0, 0), false);
  assert.strictEqual(dk.shown(1, 1), true, 'something filmed / ticked / with ads stays');
  assert.strictEqual(dk.shown(2, 0), true);
  assert.strictEqual(dk.shown(4, 0), true);
});

test('Reaper Panel Trackshort (one product, 10 needed, 7 untouched overall concepts) reads 0 / 10, not 0 / 17', () => {
  const s = summarize([product(10, 0)], { total: 7, uploaded: 0, started: 0 });
  assert.deepStrictEqual([s.totalCovered, s.totalTarget, s.wholeTotal], [0, 10, 0]);
  const started = summarize([product(10, 0)], { total: 7, uploaded: 1, started: 1 });
  assert.deepStrictEqual([started.totalCovered, started.totalTarget], [1, 17], 'once work has started it counts again');
  const two = summarize([product(6, 0), product(4, 0)], { total: 7, uploaded: 0, started: 0 });
  assert.strictEqual(two.totalTarget, 17, 'two products: as before');
  const counts = read('src', 'routes', 'drops.js');
  assert.match(counts, /count\(\*\) FILTER \(WHERE \$\{dropConcepts\.startedSql\('c'\)\}\)::int AS started/);
});

test('work has started = a box ticked, or AI ads asked for', () => {
  assert.strictEqual(dk.startedSql('c'), "(c.stage <> 'planned' OR EXISTS (SELECT 1 FROM ai_builder_jobs j WHERE j.drop_creative_id = c.id))");
});

test('a product\'s concepts are listed in the Creative Playbook order; ones not in it go at the bottom', async () => {
  assert.match(plans.PLAYBOOK_ORDER_SQL, /ROW_NUMBER\(\) OVER \(PARTITION BY s\.plan_id ORDER BY \(r\.rank IS NULL\), r\.rank, s\.slot_rank, s\.id\)/);
  assert.match(plans.PLAYBOOK_ORDER_SQL, /WHERE pw\.id = COALESCE\(s\.in_place_of_pw_id, s\.proven_winner_id\)\s+OR \(s\.proven_winner_id IS NULL AND s\.in_place_of_pw_id IS NULL AND lower\(btrim\(pw\.name\)\) = lower\(btrim\(s\.concept_name\)\)\)/, 'its own entry (or the one it was swapped in for), or for a hand-added one the entry with its name');
  // plan 1 is already in order: nothing written. Plan 2 isn't: its slots step aside, then each goes to its place.
  const db = fakeDb([{ match: /ROW_NUMBER\(\) OVER/, rows: [
    { id: 11, plan_id: 1, slot_rank: 1, want: 1 }, { id: 12, plan_id: 1, slot_rank: 2, want: 2 },
    { id: 21, plan_id: 2, slot_rank: 1, want: 3 }, { id: 22, plan_id: 2, slot_rank: 2, want: 1 }, { id: 23, plan_id: 2, slot_rank: 3, want: 2 },
  ] }]);
  assert.strictEqual(await plans.orderPlansByPlaybook(db), 1);
  assert.strictEqual(db.sent.length, 3);
  assert.deepStrictEqual(db.sent[0].params, [null], 'every plan');
  assert.match(db.sent[1].sql, /SET slot_rank = -id WHERE plan_id = ANY/);
  assert.deepStrictEqual(db.sent[1].params, [[2]]);
  assert.deepStrictEqual(db.sent[2].params, [[21, 22, 23], [3, 1, 2]]);
  const calm = fakeDb([{ match: /ROW_NUMBER\(\) OVER/, rows: [{ id: 11, plan_id: 1, slot_rank: 1, want: 1 }] }]);
  assert.strictEqual(await plans.orderPlansByPlaybook(calm, [1]), 0);
  assert.strictEqual(calm.sent.length, 1, 'in order already: nothing written');
});

test('the order follows Settings: a product page, a hand-added concept, and every Proven Winners change', () => {
  const route = read('src', 'routes', 'dropProductPlans.js');
  assert.match(route, /await orderPlansByPlaybook\(client, \[planId\]\); \/\/ v2\.3\.7/, 'each time a product page tops up');
  assert.match(route, /await orderPlansByPlaybook\(client, \[plan\.id\]\); \/\/ v2\.3\.7/, 'after + Add');
  const pw = read('src', 'routes', 'provenWinners.js');
  assert.strictEqual((pw.match(/await orderPlansByPlaybook\(client\);/g) || []).length, 4, 'add, reorder, rename, delete');
  assert.match(pw, /if \(name\) await orderPlansByPlaybook\(client\);/, 'and a rename');
});

test('Overall Drop Creative: the Settings list starts as the team\'s 7, in their order, once', async () => {
  const db = fakeDb([{ match: /UPDATE drop_creatives c SET concept_id/, rows: [], rowCount: 12 }]);
  const pool = { connect: async () => ({ ...db, release() {} }) };
  const r = await dk.seedOnce(pool);
  assert.deepStrictEqual(r, { already: false, added: 7, linked: 12 });
  const inserts = db.sent.filter((q) => /INSERT INTO drop_creative_concepts/.test(q.sql));
  assert.deepStrictEqual(inserts.map((q) => [q.params[0], q.params[1], q.params[3]]), dc.PLACEHOLDERS.map((p, i) => [p.concept_name, p.format, i + 1]));
  assert.strictEqual(inserts[0].params[2], dc.PLACEHOLDERS[0].example, 'with the team\'s examples');
  assert.ok(db.sent.some((q) => /INSERT INTO app_one_time_changes/.test(q.sql) && q.params[0] === dk.SEED_KEY));
  const done = fakeDb([{ match: /FROM app_one_time_changes/, rows: [{ '?column?': 1 }] }]);
  assert.deepStrictEqual(await dk.seedOnce({ connect: async () => ({ ...done, release() {} }) }), { already: true });
  assert.ok(!done.sent.some((q) => /INSERT INTO drop_creative_concepts/.test(q.sql)), 'never again');
  const has = fakeDb([{ match: /SELECT 1 FROM drop_creative_concepts LIMIT 1/, rows: [{}] }]);
  assert.strictEqual((await dk.seedOnce({ connect: async () => ({ ...has, release() {} }) })).added, 0, 'a list that already has concepts is left alone');
  assert.match(read('src', 'server.js'), /require\('\.\/lib\/dropConcepts'\)\.seedOnce\(pool\)/);
});

test('Overall Drop Creative in Settings: what can be saved', async () => {
  const db = fakeDb();
  assert.deepStrictEqual(await dk.cleanConcept(db, { name: '  Rug   Drop ' }, { creating: true }), { name: 'Rug Drop', format: 'video' });
  assert.deepStrictEqual(await dk.cleanConcept(db, { name: 'Range Layout', format: 'static', example: 'https://www.instagram.com/p/abc/' }, { creating: true }),
    { name: 'Range Layout', format: 'static', example: 'https://www.instagram.com/p/abc/' });
  assert.deepStrictEqual(await dk.cleanConcept(db, { example: '' }), { example: null });
  assert.deepStrictEqual(await dk.cleanConcept(db, { active: false }), { active: false });
  for (const bad of [{ name: '  ' }, { format: 'gif' }, { active: 'no' }, { example: 'instagram.com/reel/x' }]) {
    await assert.rejects(dk.cleanConcept(db, bad), (e) => e.status === 400, JSON.stringify(bad));
  }
  await assert.rejects(dk.cleanConcept(db, {}, { creating: true }), (e) => e.status === 400 && /name/.test(e.message));
  assert.strictEqual(dk.sameExample(' #331 rug  drop ', '#331 rug drop'), true, 'the saved example isn\'t checked again on Save');
  assert.strictEqual(dk.sameExample('', null), true);
  assert.strictEqual(dk.sameExample('#332', '#331'), false);
  assert.match(read('src', 'routes', 'dropCreativeConcepts.js'), /if \('example' in body && dk\.sameExample\(body\.example, cur\.example\)\) delete body\.example;/);
  const named = fakeDb([{ match: /FROM meta_ads/, rows: [] }]);
  await assert.rejects(dk.cleanConcept(named, { example: '#999 not an ad' }), (e) => e.status === 400 && /no Meta ad called/.test(e.message));
});

test('a drop\'s Overall Drop Creative is listed in the Settings order; one-product drops get none and show none', () => {
  const route = read('src', 'routes', 'dropCreatives.js');
  assert.match(route, /LEFT JOIN drop_creative_concepts k ON k\.id = c\.concept_id\s+WHERE c\.drop_id = \$1 ORDER BY \(k\.rank IS NULL\), k\.rank, c\.sort_order, c\.id/);
  const add = route.slice(route.indexOf('async function addPlaceholders('), route.indexOf('async function resolveAdExample('));
  assert.ok(add.indexOf('productCodes(dropId)).length < 2) return;') < add.indexOf('overall_creative_seeded = true'), 'a one-product drop isn\'t marked, so a second product brings them');
  assert.match(route, /const shown = dk\.shown\(/);
  assert.match(route, /const creatives = shown \? all : \[\];/);
  assert.match(route, /\(SELECT id FROM drop_creative_concepts WHERE lower\(btrim\(name\)\) = lower\(btrim\(\$2\)\) ORDER BY rank, id LIMIT 1\)/, '+ Add New Concept with a Settings name takes its place');
  const page = read('public', 'dropCreatives.js');
  assert.match(page, /root\.style\.display = d\.shown === false \? 'none' : '';/);
  const sql = read('db', 'schema.sql');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS drop_creative_concepts \(/);
  assert.match(sql, /ALTER TABLE drop_creatives ADD COLUMN IF NOT EXISTS concept_id INTEGER REFERENCES drop_creative_concepts\(id\) ON DELETE SET NULL;/);
});

test('Settings changes reach upcoming drops only, and never take away work', async () => {
  const lib = read('src', 'lib', 'dropConcepts.js');
  assert.match(lib, /WHERE d\.id = c\.drop_id AND \$\{UPCOMING\} AND c\.concept_id = \$1 AND NOT \$\{startedSql\('c'\)\}/, 'Inactive / Delete: only untouched rows on upcoming drops');
  assert.match(lib, /WHERE d\.overall_creative_seeded AND \$\{UPCOMING\}/, 'Add / Active again: upcoming drops that already have their list');
  const db = fakeDb([
    { match: /FROM drop_creative_concepts WHERE id = \$1 AND active/, rows: [{ id: 5, name: 'Ladder Climb', format: 'video', example: null }] },
    { match: /SELECT d\.id FROM drops d/, rows: [{ id: 3 }, { id: 4 }] },
    { match: /drop_assignees|planning_settings/, rows: [] },
  ]);
  assert.strictEqual(await dk.addToUpcomingDrops(db, 5, 9), 2);
  const inserts = db.sent.filter((q) => /INSERT INTO drop_creatives/.test(q.sql));
  assert.deepStrictEqual(inserts.map((q) => q.params[0]), [3, 4]);
  assert.deepStrictEqual(inserts[0].params[7], [5], 'linked to the Settings concept');
  const routes = read('src', 'routes', 'dropCreativeConcepts.js');
  assert.match(routes, /if \(f\.active\) out\.added_to_drops = await dk\.addToUpcomingDrops/);
  assert.match(routes, /else out\.removed_from_drops = await dk\.removeUntouched\(client, cur\.id\);/);
  assert.match(read('src', 'server.js'), /app\.use\('\/api\/drop-creative-concepts', requireAuth, requireModuleAccess\('planning'\), require\('\.\/routes\/dropCreativeConcepts'\)\);/);
});

test('the Settings page: the list, its order and its Edit window', () => {
  const html = read('public', 'index.html');
  assert.ok(html.indexOf('id="pw-add-btn"') < html.indexOf('<h2>Overall Drop Creative</h2>'), 'under Proven Winners');
  assert.match(html, /<div id="odc-list" class="pw-list"><\/div>/);
  assert.match(html, /<div id="odc-modal" class="modal-backdrop">/);
  const app = read('public', 'app.js');
  assert.match(app, /apiAllowedOr\('\/drop-creative-concepts', \[\]\)/);
  assert.match(app, /api\('\/drop-creative-concepts\/reorder', \{ method: 'PUT'/);
  assert.match(app, /renderProvenWinners, renderDropConceptsSettings,/);
});
