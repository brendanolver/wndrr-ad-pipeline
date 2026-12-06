// Overall drop creative (v2.1.4): the pure helpers and the page wiring. No database or Dropbox needed.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const dc = require('../src/lib/dropCreatives');
const cloud = require('../src/lib/aiCloud');

test('cleanFields keeps only the fields sent, and refuses bad values in plain words', () => {
  assert.deepStrictEqual(dc.cleanFields({ stage: 'filmed' }), { stage: 'filmed' });
  const f = dc.cleanFields({ concept_name: '  Rug   drop  ', assignee: '', reference_link: '  https://www.instagram.com/reel/abc/  ', ignored: 'x' });
  assert.deepStrictEqual(f, { concept_name: 'Rug drop', assignee: null, reference_link: 'https://www.instagram.com/reel/abc/', reference_meta_ad_id: null }, 'v2.2.3: a link replaces a Meta ad');
  assert.deepStrictEqual(dc.cleanFields({ reference_link: '' }), { reference_link: null, reference_meta_ad_id: null }, 'an empty link clears it');
  assert.deepStrictEqual(dc.cleanFields({ reference_link: ' #345_26-WK48  RANGE LAYOUT ' }), { reference_ad: '#345_26-WK48 RANGE LAYOUT' }, 'v2.2.3: anything else is a Meta ad\'s name, looked up by the route');
  assert.strictEqual(dc.cleanFields({ assignee: 'Shez' }).assignee, 'Shez');
  assert.throws(() => dc.cleanFields({ concept_name: '   ' }), (e) => e.status === 400);
  assert.throws(() => dc.cleanFields({ reference_link: 'instagram.com/reel/abc' }), (e) => e.status === 400 && /https/.test(e.message));
  assert.throws(() => dc.cleanFields({ reference_link: 'javascript:alert(1)' }), (e) => e.status === 400);
  assert.throws(() => dc.cleanFields({ stage: 'live' }), (e) => e.status === 400);
  assert.throws(() => dc.cleanFields({ assignee: 'Bob' }), (e) => e.status === 400);
});

test('stages run in the same order as the Filmed, Edited and Uploaded to Meta boxes', () => {
  assert.deepStrictEqual(dc.STAGES, ['planned', 'filmed', 'edited', 'uploaded']);
});

test('Dropbox folders: <DROP>/WHOLE DROP/<CONCEPT> under 1. FOOTAGE IN and 2. ADS OUT', () => {
  const f = dc.folders('/KOH/WNDRR', 'December Drop 2', 'Rug drop (all styles)', cloud.FOLDERS);
  assert.strictEqual(f.footage, '/KOH/WNDRR/AI ADS BUILDER/1. FOOTAGE IN/DECEMBER DROP 2/WHOLE DROP/RUG DROP (ALL STYLES)');
  assert.strictEqual(f.out, '/KOH/WNDRR/AI ADS BUILDER/2. ADS OUT/DECEMBER DROP 2/WHOLE DROP/RUG DROP (ALL STYLES)');
  assert.ok(!dc.folders('/W', 'D', 'a/b', cloud.FOLDERS).footage.endsWith('/a/b'), 'a slash in a name never makes a sub folder');
});

test('the video maker brief: a team concept with no creative_asset_id and no hooks of its own', () => {
  const t = dc.teamConcept({ concept_name: 'Rug drop (all styles)' }, 'December Drop 2');
  assert.deepStrictEqual(t, { id: null, concept_name: 'Rug drop (all styles)', product_name: 'December Drop 2 (whole drop)', angle: null, execution: null, hook_variations: [] });
  const brief = require('../src/lib/aiBuilder').buildBrief({ concepts: [t], allowNewIdeas: false });
  assert.strictEqual(brief.team_concepts[0].creative_asset_id, null);
  assert.strictEqual(brief.team_concepts[0].concept_name, 'Rug drop (all styles)');
});

test('schema: its own table, additive only, and jobs can point at one', () => {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8');
  const block = sql.slice(sql.indexOf('CREATE TABLE IF NOT EXISTS drop_creatives'), sql.indexOf('CREATE INDEX IF NOT EXISTS idx_ai_builder_jobs_drop_creative'));
  assert.match(block, /drop_id INTEGER NOT NULL REFERENCES drops\(id\) ON DELETE CASCADE/);
  assert.match(block, /stage IN \('planned', 'filmed', 'edited', 'uploaded'\)/);
  assert.match(block, /reference_link TEXT/);
  assert.match(sql, /ALTER TABLE ai_builder_jobs ADD COLUMN IF NOT EXISTS drop_creative_id INTEGER REFERENCES drop_creatives\(id\) ON DELETE SET NULL/);
  assert.ok(sql.indexOf('CREATE TABLE IF NOT EXISTS users') < sql.indexOf('CREATE TABLE IF NOT EXISTS drop_creatives'), 'users exists before the table that references it');
  assert.ok(!/DROP TABLE|DELETE FROM|TRUNCATE/i.test(block), 'nothing destructive');
});

test('page wiring: the table sits under the product cards with the product page\'s columns, and the server mounts the routes', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.ok(html.indexOf('id="dc-section"') > html.indexOf('id="coverage-grid"'), 'under the product cards');
  assert.ok(html.indexOf('id="dc-section"') < html.indexOf('id="planning-product-view"'), 'still on the drop page');
  ['id="dc-make-modal"', '<script src="dropCreatives.js"></script>', 'href="dropCreatives.css"'].forEach((s) => assert.ok(html.includes(s), s));
  assert.ok(html.indexOf('src="aiBuilder.js"') < html.indexOf('src="dropCreatives.js"'), 'the video tiles it reuses load first');
  const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  assert.match(app, /loadDropCreatives\(dropId\)/);
  const server = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
  assert.match(server, /app\.use\('\/api\/drop-creatives', requireAuth, requireModuleAccess\('drops'\)/);
  const page = fs.readFileSync(path.join(__dirname, '..', 'public', 'dropCreatives.js'), 'utf8');
  ['Overall Drop Creative', 'Concept', 'Reference', 'AI Ads', 'Assigned To', 'Filmed', 'Edited', 'Uploaded to Meta', 'Action', '+ Add New Concept', 'dpv-row dpv-row-head', '✨ Make ads']
    .forEach((s) => assert.ok(page.includes(s), s));
  const route = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'dropCreatives.js'), 'utf8');
  assert.ok(!/creative_assets/.test(route.replace(/^\/\/.*$/gm, '')), 'never reads or writes product creative_assets');
  assert.match(route, /needsEditing\(req\)/);
});

test('v2.1.5: upcoming drops start with the team\'s placeholder concepts, once, and never past drops', () => {
  assert.deepStrictEqual(dc.PLACEHOLDERS.map((p) => p.concept_name), [
    'Range Layout', 'Unboxing', 'Roll Bar Talkthrough', 'Rug Drop', 'Green Screen (Replying to Comments)', 'Ladder Flatlay', 'Buying For Target (Son, Boyfriend etc.)',
  ]);
  assert.deepStrictEqual(dc.PLACEHOLDERS.filter((p) => p.format === 'static').map((p) => p.concept_name), ['Range Layout'], 'Range Layout is a still image');
  dc.PLACEHOLDERS.forEach(({ example, ...p }) => assert.deepStrictEqual(dc.cleanFields(p), p, 'each is a valid concept'));
  const sql = fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8');
  assert.match(sql, /ALTER TABLE drops ADD COLUMN IF NOT EXISTS overall_creative_seeded BOOLEAN NOT NULL DEFAULT false/);
  assert.match(sql, /ALTER TABLE drop_creatives ADD COLUMN IF NOT EXISTS format VARCHAR\(10\) NOT NULL DEFAULT 'video' CHECK \(format IN \('video', 'static'\)\)/);
  const route = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'dropCreatives.js'), 'utf8');
  assert.match(route, /WHERE id = \$1 AND overall_creative_seeded = false/, 'claims the drop first, so it only happens once');
  assert.match(route, /launch_date >= \(now\(\) AT TIME ZONE 'Australia\/Sydney'\)::date/, 'only upcoming drops');
  assert.ok(route.indexOf('await addPlaceholders(dropId') < route.indexOf('SELECT c.*, m.ad_name AS reference_ad_name FROM drop_creatives c'), 'added before the list is read');
  assert.match(route, /still image, so there are no videos to make/, 'no AI ads for a still image');
});

test('v2.1.5: Video or Static, and a still image only gets the Uploaded to Meta box (here and on product pages)', () => {
  assert.strictEqual(dc.cleanFields({ format: 'static' }).format, 'static');
  assert.throws(() => dc.cleanFields({ format: 'gif' }), (e) => e.status === 400);
  const page = fs.readFileSync(path.join(__dirname, '..', 'public', 'dropCreatives.js'), 'utf8');
  assert.match(page, /dcIsStatic\(c\) \? DC_MILESTONES\.filter\(\(m\) => m\.key === 'uploaded'\)/);
  assert.match(page, /<option value="static">Static<\/option>/);
  const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  assert.match(app, /dropSlotIsStatic\(s\) \? DROP_MILESTONES\.filter\(\(m\) => m\.key === 'uploaded'\)/);
  assert.match(app, /if \(!shown\.includes\(m\)\) return '<span class="dpv-c-ms"><\/span>'/, 'an empty cell keeps the columns lined up');
});
