// v2.1.7 (WNDRR, 5 Dec 2026): the second round of Upcoming Drops notes. Pure helpers and wiring; no database needed.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { autoAssignee } = require('../src/lib/dropAssign');
const { ALL_MODULE_KEYS } = require('../src/lib/permissions');
const refresh = require('../src/lib/playbookRefresh');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const app = read('public', 'app.js');
const aib = read('public', 'aiBuilder.js');
const dcPage = read('public', 'dropCreatives.js');
const html = read('public', 'index.html');
const css = read('public', 'styles.css');
const schema = read('db', 'schema.sql');
const server = read('src', 'server.js');

test('an arrow before the concept name opens its AI ads (product page and Overall Drop Creative); the name works too', () => {
  assert.match(app, /<button type="button" class="dpv-caret off" data-asset-id="\$\{s\.asset_id \|\| ''\}" tabindex="-1" aria-hidden="true">\$\{DPV_CHEVRON\}<\/button>\$\{s\.swapped_from \? `<span class="dpv-name-wrap"><span class="dpv-name"[^`]*` : `<span class="dpv-name"/); // v2.4.8: a swapped-in concept shows what it replaced under its name
  assert.match(aib, /function aicSetCaret\(row, toggle, open\)/);
  assert.match(aib, /aicSetCaret\(row, lastWithVideos \? `aicToggleAds\(\$\{id\}\)` : null, open\);/, 'only a concept with ads gets one');
  assert.match(aib, /caret\.classList\.toggle\('open', !!open\);/, 'v2.1.9: the chevron turns down when open');
  assert.match(dcPage, /const hasAds = !!dcState\.data\.can_make_ads && !dcIsStatic\(c\) && jobs\.some/);
  assert.match(dcPage, /class="dpv-caret\$\{open \? ' open' : ''\}" onclick="dcToggleAds\(\$\{c\.id\}\)"/); // v2.1.9: the chevron turns when open
  assert.match(css, /\.dpv-caret\.off\{visibility:hidden;pointer-events:none;\}/, 'the space is kept so names line up');
});

test('✕ hides an ad (unpicks it, never one in Meta), Bring back undoes it, and hidden ads are left out of counts and sends', () => {
  assert.match(schema, /ALTER TABLE ai_builder_videos ADD COLUMN IF NOT EXISTS hidden_at TIMESTAMPTZ;/);
  const route = read('src', 'routes', 'aiBuilder.js');
  assert.match(route, /v\.meta_done_at, v\.hidden_at,\n\s+\(v\.recipe IS NOT NULL\) AS has_recipe(`;|, v\.created_at,)/); // v2.5.0: has_recipe (v2.8.1: then the workspace's columns)
  assert.match(route, /if \(req\.body && 'hidden' in req\.body\)/);
  assert.match(route, /WHERE id = \$1 AND \(NOT \$2 OR meta_status IS NULL OR meta_status = 'failed'\)/, 'an ad in Meta (or on its way) stays');
  assert.match(route, /picked = CASE WHEN \$2 THEN false ELSE picked END/);
  assert.match(read('src', 'routes', 'aiMeta.js'), /AND j\.product_code = \$2 AND v\.hidden_at IS NULL/);
  assert.match(aib, /const aibShown = \(job\) => \(\(job && job\.videos\) \|\| \[\]\)\.filter\(\(v\) => !v\.hidden_at\);/);
  assert.match(aib, /onclick="aibHide\(\$\{v\.id\}, true\)" title="Hide this ad \(it stays in Dropbox\)"/);
  assert.match(aib, /hidden · Bring back/);
  assert.match(aib, /const hideBtn = aimInMetaOrSending\(v\) \? '' :/);
  assert.match(aib, /const made = all\.filter\(\(v\) => !v\.hidden_at\)\.length;/);
  assert.match(dcPage, /aibShown\(withVideos\)\.length/);
});

test('a product short of concepts gets "Concept needed" rows to fill in (v2.1.9: quiet, an amber mark, not red)', () => {
  assert.match(app, /\}\)\.join\(''\) \+ dropNeededRowsHtml\(data\);/);
  const fn = app.slice(app.indexOf('function dropNeededRowsHtml('), app.indexOf('async function addNewConceptSlot('));
  assert.match(fn, /Math\.max\(0, Number\(data\.shortfall\) \|\| 0\)/);
  assert.match(fn, /Concept needed/);
  assert.match(fn, /api\(`\/drop-product-plans\/\$\{currentProductPlan\.plan\.id\}\/slots`/, 'adds a concept for this product, like + Add New Concept');
  assert.match(css, /\.dpv-list \.dpv-row\.dpv-row-needed\{background:#fff;\}/);
  assert.match(fn, /dpv-needed-mark/);
});

test('AI Ads Builder is its own page in Settings › Users; on for Lucy, Max and Brendan only (v2.3.9: the sidebar page only)', () => {
  assert.ok(ALL_MODULE_KEYS.includes('ai-builder'));
  // v2.3.9: AI ads on Upcoming Drops come with Upcoming Drops; the AI switch only hides the sidebar page
  for (const route of ['ai-builder', 'ai-cloud', 'ai-meta']) assert.match(server, new RegExp(`app\\.use\\('/api/${route}', requireAuth, requireAnyModuleAccess\\(\\.\\.\\.AI_ADS_MODULES\\)`), route);
  assert.deepStrictEqual(require('../src/lib/permissions').AI_ADS_MODULES, ['ai-builder', 'drops']);
  assert.match(read('src', 'routes', 'dropCreatives.js'), /const canMakeAds = await canUseAiAds\(req\.user\.id\);/);
  assert.match(read('src', 'routes', 'dropCreatives.js'), /if \(!\(await canUseAiAds\(req\.user\.id\)\)\) throw/);
  assert.deepStrictEqual(refresh.AI_BUILDER_PEOPLE, ['lucy', 'max', 'brendan']);
  const fn = read('src', 'lib', 'playbookRefresh.js');
  assert.match(fn, /WHERE lower\(split_part\(btrim\(u\.name\), ' ', 1\)\) <> ALL\(\$1::text\[\]\)/);
  assert.match(fn, /ON CONFLICT DO NOTHING/);
  assert.match(server, /refresh\.applyAiBuilderAccess\(pool\)/);
  assert.match(app, /document\.body\.classList\.toggle\('no-ai-ads', restricted\.has\('ai-builder'\) && restricted\.has\('drops'\)\);/);
  assert.match(app, /'ai-builder': 'AI Ads Builder page \(AI ads on Upcoming Drops come with Upcoming Drops\)'/);
  assert.match(app, /btn\.style\.display = restricted\.has\(btn\.dataset\.tab\) \? 'none' : '';/); // the sidebar entry still follows the AI switch
  assert.match(css, /body\.no-ai-ads \.dpv-c-ai,body\.no-ai-ads \.dpv-c-gen,body\.no-ai-ads \.dpv-c-make,body\.no-ai-ads #aibp-section,body\.no-ai-ads #aim-dock/);
  assert.match(aib, /\['ai-builder', 'drops'\]\.every\(\(k\) => \(state\.restrictedModules \|\| \[\]\)\.includes\(k\)\)\) \{ section\.hidden = true; return; \}/);
  const seeds = read('src', 'db.js');
  for (const name of ['Steve', 'Sheridan', 'Mark', 'Tllestio']) assert.match(seeds, new RegExp(`name: '${name}'.*'ai-builder'`), `${name} starts without it`);
});

test('the two automatic Assigned To people are chosen in Settings (Shez and Mark to start)', () => {
  assert.strictEqual(autoAssignee({ concept_name: 'Concrete Drop', format: 'video' }, { stills: 'Til', video: 'Steve' }), 'Til');
  assert.strictEqual(autoAssignee({ concept_name: 'Range Layout', format: 'static' }, { stills: 'Til', video: 'Steve' }), 'Til');
  assert.strictEqual(autoAssignee({ concept_name: 'In the Wild', format: 'video' }, { stills: 'Til', video: 'Steve' }), 'Steve');
  assert.strictEqual(autoAssignee({ concept_name: 'In the Wild', format: 'video' }), 'Mark', 'nobody chosen: Mark');
  assert.strictEqual(autoAssignee({ concept_name: 'Concrete Drop', format: 'video' }, {}), 'Shez', 'nobody chosen: Shez');
  assert.match(schema, /ADD COLUMN IF NOT EXISTS drop_assign_stills VARCHAR\(60\) DEFAULT 'Shez';/);
  assert.match(schema, /ADD COLUMN IF NOT EXISTS drop_assign_video VARCHAR\(60\) DEFAULT 'Mark';/);
  assert.match(read('src', 'routes', 'planningSettings.js'), /\['drop_default_assignee', 'drop_default_editor', 'drop_assign_stills', 'drop_assign_video'\]/);
  assert.match(html, /<select id="drop-assign-stills"><\/select>/);
  assert.match(app, /drop_assign_stills: document\.getElementById\('drop-assign-stills'\)\.value \|\| null,/);
});
