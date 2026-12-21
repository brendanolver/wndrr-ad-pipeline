// v2.8.2 (WNDRR, 15 Dec 2026): "can we work on styling. Now this is a bit different has there are sometimes a few different versions but would
// still be good to have a template". They chose the "Hanger, then wear it" version (their Creative Playbook example, #296 Motif + Reaper
// Layered L/S Tees, and both best sellers) and that it's worked out from the footage: Styling's edit template is only copied when the footage
// was filmed like it (only_when_fits, sent as brief.cloud.template_when_fits; the video maker checks the clips first).
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const { forJob } = require('../src/lib/conceptTemplates');

const MOTIF = '120247792433590754';

const schemaBlock = () => {
  const schema = read('db', 'schema.sql');
  const from = schema.indexOf('-- v2.8.2 (WNDRR, 15 Dec 2026: "can we work on styling.');
  const next = schema.slice(from + 10).search(/\n-- v[23]\./) + from + 10; // v3.0.2: the next release's block
  return { from, block: schema.slice(from, next > 0 ? next : undefined) };
};

test('Styling is switched on once, used only when the footage fits', () => {
  const { from, block } = schemaBlock();
  assert.ok(from > 0 && block.length > 100 && block.length < 2000);
  assert.match(block, /ALTER TABLE concept_templates ADD COLUMN IF NOT EXISTS only_when_fits BOOLEAN NOT NULL DEFAULT false;/);
  assert.match(block, /INSERT INTO concept_templates \(concept_key, concept_name, is_on, only_when_fits\)/);
  assert.match(block, /btrim\(name\), true, true FROM proven_winners/);
  assert.match(block, /WHERE lower\(btrim\(name\)\) = 'styling'/);
  assert.match(block, /ON CONFLICT \(concept_key\) DO NOTHING;/, 'added once: turned off in Settings it stays off');
  assert.doesNotMatch(block, /DELETE FROM|DROP (TABLE|COLUMN)|TRUNCATE|UPDATE /);
  // the column is added before the insert that uses it
  assert.ok(block.indexOf('ADD COLUMN IF NOT EXISTS only_when_fits') < block.indexOf('INSERT INTO concept_templates'));
});

const dbFor = (row) => ({
  query: async (sql) => {
    if (/FROM concept_templates WHERE concept_key/.test(sql)) return { rows: [row] };
    if (/FROM concept_template_examples/.test(sql)) return { rows: [] };
    if (/FROM proven_winners pw JOIN reference_library/.test(sql)) return { rows: [{ meta_ad_id: MOTIF, meta_creative_id: '1', link: '', ad_name: '#296_MOTIF + REAPER LAYERED L/S TEES_STYLING' }] };
    throw new Error(`unexpected query: ${sql.slice(0, 80)}`);
  },
});
const meta = { get: async (p) => (/^\/1$/.test(p) ? { status: 200, data: { video_id: '9' } } : { status: 200, data: { source: 'https://video.example/motif.mp4', height: 1280, width: 720 } }) };

test('a Styling job says its template is only used when the footage fits', async () => {
  const row = { id: 30, concept_name: 'Styling', is_on: true, only_when_fits: true, team_notes: '', template: null, source_key: null };
  const out = await forJob(dbFor(row), 'Styling', meta);
  assert.equal(out.template_when_fits, true);
  assert.equal(out.reference.key, `meta:${MOTIF}`);
  assert.equal(out.reference.url, 'https://video.example/motif.mp4');
});

test('other templates are copied every time, as before', async () => {
  const row = { id: 1, concept_name: 'POV iPhone', is_on: true, only_when_fits: false, team_notes: '', template: null, source_key: null };
  const out = await forJob(dbFor(row), 'POV iPhone', meta);
  assert.equal('template_when_fits' in out, false);
  const off = await forJob(dbFor({ ...row, concept_name: 'Styling', only_when_fits: true, is_on: false }), 'Styling', meta);
  assert.deepEqual(off, {}, 'turned off: nothing is sent');
});

test('the flag is looked up again like the rest of the template (never copied from an earlier brief) and kept from the browser', () => {
  const src = read('src', 'routes', 'aiCloud.js');
  assert.match(src, /const BRIEF_FOR_VIDEO_MAKER = \[[^\]]*'template_when_fits'/);
  assert.equal((src.match(/template_problem: _p, template_when_fits: _w, /g) || []).length, 3);
  assert.match(read('src', 'lib', 'regenerate.js'), /template_problem: _p, template_when_fits: _w,/);
  const lib = read('src', 'lib', 'conceptTemplates.js');
  assert.match(lib, /if \(row\.only_when_fits\) out\.template_when_fits = true;/);
  assert.match(lib, /t\.backup_for, t\.only_when_fits, u\.name AS updated_by/);
});

test('Settings says the template is only used when the footage fits', () => {
  const src = read('public', 'app.js');
  assert.match(src, /\$\{t\.only_when_fits \? `<p class="hint ctp-fits">Used only when the footage was filmed like the example/);
});

test('version 2.8.2 and its docs', () => {
  assert.ok(require('../package.json').version >= '2.8.2');
  const entry = require('../version-history.json').entries.find((e) => e.version === '2.8.2');
  assert.ok(entry && /Styling/.test(entry.title));
  assert.match(read('docs', 'ai-ads-builder.md'), /## Styling edit template \(v2\.8\.2, worker/);
});
