// v2.1.6 (WNDRR, 5 Dec 2026): Upcoming Drops pipeline updates. Pure helpers and wiring; no database or Dropbox needed.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { autoAssignee, autoAssigneeSql } = require('../src/lib/dropAssign');
const cloud = require('../src/lib/aiCloud');
const refresh = require('../src/lib/playbookRefresh');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const app = read('public', 'app.js');
const aib = read('public', 'aiBuilder.js');
const dcPage = read('public', 'dropCreatives.js');
const html = read('public', 'index.html');
const css = read('public', 'styles.css');
const plans = read('src', 'routes', 'dropProductPlans.js');

test('1. Assigned To: a still image or Concrete Drop is Shez, anything else Mark', () => {
  assert.strictEqual(autoAssignee({ concept_name: 'Concrete Flatlay', format: 'static' }), 'Shez');
  assert.strictEqual(autoAssignee({ concept_name: 'Range Layout', format: 'static' }), 'Shez');
  assert.strictEqual(autoAssignee({ concept_name: 'Concrete Drop', format: 'video' }), 'Shez');
  assert.strictEqual(autoAssignee({ concept_name: '  concrete   DROP ', format: 'video' }), 'Shez', 'any spacing or case');
  assert.strictEqual(autoAssignee({ concept_name: 'Concrete Zoom', format: 'video' }), 'Shez', 'v3.0.2: its second format too');
  for (const name of ['In the Wild', 'Rug Drop', 'Styling', 'POV iPhone', 'Ecom BTS']) assert.strictEqual(autoAssignee({ concept_name: name, format: 'video' }), 'Mark', name);
  const sql = autoAssigneeSql('ca.concept_name', 'ca.format');
  assert.match(sql, /CASE WHEN ca\.format = 'static' OR lower\(btrim\(regexp_replace\(ca\.concept_name, '\\s\+', ' ', 'g'\)\)\) = ANY\(ARRAY\['concrete drop', 'concrete zoom'\]\) OR ca\.concept_name ~\* '\\m\(unbox\|unboxing\|ugc\)\\M' THEN 'Shez' ELSE 'Mark' END/, 'v2.3.1: Unboxing / UGC too');
});

test('1. used for new product concepts, Overall Drop Creative and, once, the ones nobody had', () => {
  assert.match(plans, /const nextAssignee = cur\.concept_assignee \|\| autoAssignee\(cur, people\);/, 'a person already there (hand pick or Playbook default) stays');
  assert.match(plans, /applyPlaybookAssignee\(client, pw\.id, \{ slotId: slotResult\.rows\[0\]\.id \}\);\s*await applyDropAssignmentDefaults/, 'the Playbook person first, then the rule');
  const dcRoute = read('src', 'routes', 'dropCreatives.js');
  assert.match(dcRoute, /'assignee' in f \? f\.assignee : autoAssignee\(\{ concept_name: f\.concept_name, format: f\.format \|\| 'video' \}, people\)/);
  // v2.3.7: the concepts come from Settings (lib/dropConcepts.js addToDrop), still assigned by the rule
  assert.match(read('src', 'lib', 'dropConcepts.js'), /concepts\.map\(\(k\) => autoAssignee\(\{ concept_name: k\.name, format: k\.format \}, people\)\)/, 'placeholders start assigned');
  assert.match(dcRoute, /dk\.addToDrop\(pool, dropId, await dk\.missingFor\(pool, dropId\), userId\)/);
  assert.match(read('src', 'server.js'), /refresh\.applyDropUpdatesDec5\(pool\)/);
  const fn = read('src', 'lib', 'playbookRefresh.js');
  assert.match(fn, /ca\.concept_assignee IS NULL AND ca\.archived_at IS NULL/);
  assert.match(fn, /COALESCE\(pw\.default_assignee, \$\{autoAssigneeSql\('ca\.concept_name', 'ca\.format'\)\}\)/);
  assert.match(fn, /c\.assignee IS NULL/);
});

test('1. assigning no longer queues a drop concept for Shooting / Editing, and drop cards are left out of both lists', () => {
  assert.ok(!read('src', 'routes', 'creativeAssets.js').includes('ensureDropProductionLinkage'));
  const pb = plans.slice(plans.indexOf('async function applyPlaybookAssignee('), plans.indexOf("router.post('/', "));
  assert.ok(!pb.includes('ensureDropProductionLinkage('), 'neither the Playbook person nor the defaults queue it');
  for (const file of ['shooting.js', 'editing.js']) {
    const src = read('src', 'routes', file);
    assert.match(src, /const NOT_FROM_DROPS = `NOT EXISTS \(SELECT 1 FROM shoot_plan_items dspi WHERE dspi\.id = ca\.shoot_plan_item_id AND dspi\.source = 'drop'\)`;/, file);
    assert.strictEqual((src.match(/AND \$\{NOT_FROM_DROPS\}/g) || []).length, 2, `${file}: the week list and the history`);
    assert.ok(!/DELETE FROM shoot_schedule/.test(src), 'nothing deleted, just unlisted');
  }
});

test('2-4. no Action column or bin, Plan Creative lines up with the table, rows and forms lined up', () => {
  const head = html.slice(html.indexOf('id="product-plan-slots-header"'), html.indexOf('id="product-plan-slots"'));
  // v2.2.0: WNDRR asked for an Action column again, holding only + Make ads (no menu, no bin). v2.6.8: Generated Ads and Action are one Ads
  // column (Make Ads, Queued, Editing, View Ads (X) with +, Retry)
  assert.ok(head.includes('<span class="dpv-c-ads">Edits</span>') && !head.includes('dpv-c-make') && !head.includes('dpv-c-act'));
  const dcHead = dcPage.slice(dcPage.indexOf('dpv-row dpv-row-head'), dcPage.indexOf('dpv-row dpv-row-head') + 600);
  assert.ok(!dcHead.includes('dpv-c-act') && !dcPage.includes('dcDelete') && !dcPage.includes('DC_BIN'), 'Overall Drop Creative: no Action column, no bin');
  const prodHead = html.slice(html.indexOf('<div class="dpv-prod-head">'), html.indexOf('id="product-plan-slots-header"'));
  assert.ok(prodHead.includes('id="product-view-plan-btn"'), 'Plan Creative sits in the Creative Production header');
  assert.ok(!html.slice(html.indexOf('class="dpv-head-side"'), html.indexOf('class="dpv-prod-head"')).includes('product-view-plan-btn'));
  assert.match(css, /\.dpv-row\{display:grid;grid-template-columns:34px minmax\(200px,2fr\) minmax\(170px,1fr\) 190px 170px 72px 72px 92px;/, 'eight columns now');
  assert.match(css, /\.dpv-list \.dpv-row\{min-height:68px;/);
  assert.match(css, /\.wpc-field\{grid-template-columns:minmax\(220px,1fr\) 110px 200px;\}/, 'Settings number boxes in one column');
  assert.match(css, /\.add-concept-panel-fields input,\.add-concept-panel-fields select\{height:36px;/);
  assert.ok((html.match(/<span class="acp-label">/g) || []).length >= 3 && (dcPage.match(/<span class="acp-label">/g) || []).length >= 3, 'labels on one line');
});

test('5. a product shows the best N concepts for its stock: extras nobody started are taken off, and two more Playbook concepts', () => {
  const trim = plans.slice(plans.indexOf('async function trimToTarget('), plans.indexOf('async function generateOrTopUpPlan('));
  assert.match(trim, /s\.source = 'proven'/, 'never a hand-added concept');
  assert.match(trim, /d\.launch_date >= \(now\(\) AT TIME ZONE 'Australia\/Sydney'\)::date/, 'upcoming drops only');
  assert.match(trim, /ORDER BY s\.slot_rank DESC/, 'lowest-ranked first');
  assert.match(trim, /ca\.status = ANY\(\$2::text\[\]\)/);
  assert.match(trim, /NOT EXISTS \(SELECT 1 FROM ai_builder_jobs j WHERE j\.brief->'team_concepts'->0->>'creative_asset_id' = ca\.id::text\)/, 'never one with AI ads');
  assert.ok(trim.indexOf("'archive'") < trim.indexOf('DELETE FROM drop_product_plan_slots'), 'archived first (restorable), then the slot');
  assert.match(plans, /if \(existingPlan\) \{\s+await orderPlansNow\(\[existingPlan\.id\]\);[^\n]*\n\s+await trimToTarget\(dropId, existingPlan\.id, target\);/, 'v2.3.7: in the Playbook order first, so the lowest-ranked go');
  assert.match(app, /data\.shortfall > 0 \|\| data\.slots\.length > data\.target/, 'the page asks for it when there are too many');
  assert.deepStrictEqual(refresh.NEW_CONCEPTS.map((c) => [c.name, c.format]), [['POV iPhone', 'video'], ['Ecom BTS', 'video']]);
  assert.ok(refresh.NEW_CONCEPTS[0].reuse.includes('pov from iphone'), 'the old POV entry is brought back, not doubled');
});

test('6. not happy with the ads? the feedback goes to the AI with the last hooks, and earlier notes are kept', () => {
  assert.strictEqual(cloud.cleanFeedback('  faster   cuts \n please '), 'faster cuts please');
  assert.strictEqual(cloud.cleanFeedback('x'.repeat(5000)).length, cloud.MAX_FEEDBACK);
  const notes = cloud.feedbackNotes('Show the back print more', ['POV: your new tee', 'those sleeves'], 'Use the stairwell shots');
  assert.match(notes, /^FEEDBACK ON THE LAST ADS \(their hooks were "POV: your new tee", "those sleeves"\): Show the back print more\n/);
  assert.match(notes, /Keep everything it does not mention\./);
  assert.match(notes, /Earlier notes: Use the stairwell shots$/);
  assert.ok(cloud.feedbackNotes('a', [], 'y'.repeat(5000)).length <= 2000, 'within the notes cap');
  const route = read('src', 'routes', 'aiCloud.js');
  const redo = route.slice(route.indexOf("router.post('/redo'"), route.indexOf('// ---------- Connecting Dropbox'));
  assert.match(redo, /Say what to change first\./);
  // v2.5.0: the checks are shared with Song & hook (makeAgainProblem)
  const again = route.slice(route.indexOf('async function makeAgainProblem('), route.indexOf("router.post('/redo'"));
  assert.match(redo, /const problem = await makeAgainProblem\(prev\);/);
  assert.match(again, /still image, so there are no videos to make/);
  assert.match(again, /already being made/);
  // v2.4.1: the same footage and songs (and zoom), plus the lessons as they are now (v2.5.0: and 1 ad)
  assert.match(redo, /cloud: \{\n\s+\.\.\.earlier,\n[^]*?videos: cloud\.videosFor\(\),[^\n]*\n\s+feedback: \{\n\s+text: feedback,\n\s+from_job_id: prev\.id,/, 'same footage and songs');
  assert.match(aib, /api\('\/ai-cloud\/redo'/);
  assert.match(aib, /Edit &amp; regenerate/); // v2.1.9: beside the ads
});

test('6. the ads sit in a dropdown under each concept (product and Overall Drop Creative)', () => {
  assert.match(app, /<div class="dpv-ads" data-asset-id="\$\{s\.asset_id\}" hidden><\/div>/);
  assert.match(aib, /function aicFillPanels\(\)/);
  assert.match(aib, /toggle: `aicToggleAds\(\$\{id\}\)`/);
  assert.match(aib, /panel\.contains\(document\.activeElement\) && aicTyping\(document\.activeElement\)\) return;/, 'never redrawn under someone typing'); // v2.5.6: typing only, a Pick tick doesn't hold it back
  assert.match(dcPage, /aicRunsHtml\(jobs, \{ earlierOpen: dcState\.showEarlier\.has\(c\.id\), toggleEarlier: `dcToggleEarlier\(\$\{c\.id\}\)` \}\)/);
  assert.ok(!aib.includes('function aicJobHtml'), 'the old list of runs under the table is gone');
});

test('7. every upcoming drop gets its Dropbox folders ahead of time (products, their video concepts, and WHOLE DROP)', () => {
  const lib = read('src', 'lib', 'dropFolders.js');
  assert.match(lib, /await generateOrTopUpPlan\(dropId, code\)/, 'a product nobody opened still gets its folders');
  assert.match(lib, /await dropCreativeRoutes\.addPlaceholders\(dropId, null\)/);
  assert.match(lib, /cloud\.dropFolderPaths\(base, drop,/);
  assert.match(lib, /dc\.folders\(base, drop, c\.concept_name, cloud\.FOLDERS\)/);
  assert.match(lib, /format = 'video'/);
  assert.ok(!/delete/i.test(lib.replace(/\/\/.*$/gm, '')), 'never deletes (v2.2.5: it moves a drop\'s folders when the drop\'s name changes, see dropFolderNames.test.js)');
  assert.match(read('src', 'server.js'), /require\('\.\/lib\/dropFolders'\)\.startScheduler\(\);/);
});

test('8. Send to Meta: many picks at once, Pick all on a batch (v2.1.9: in the Creative Production strip and beside the ads, no black bar)', () => {
  assert.doesNotMatch(css, /\.aim-dock\{position:sticky/);
  assert.match(aib, /Send \$\{sendable\} picked ad\$\{sendable === 1 \? '' : 's'\} to Meta/);
  assert.match(aib, /function aibPickAll\(jobId\)/);
  assert.match(aib, /Pick all \$\{canPick\.length\}/);
  assert.match(aib, /function aimUnpickAll\(\)/);
});
