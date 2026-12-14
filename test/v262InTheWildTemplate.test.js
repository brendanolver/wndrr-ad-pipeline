// v2.6.2 (WNDRR, 14 Dec 2026): "ok can we work on in the wild now". In the Wild gets an edit template like POV iPhone, Concrete Drop and
// Rug Drop. Meta's file server won't give out its example's video (#321 Genesis answers 500), so a template can keep the team's own copy
// of the example in Dropbox, used only while the example is still that ad.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const { forJob } = require('../src/lib/conceptTemplates');

const GENESIS = '120254048908770754';
const COPY = '/Brendan Olver/KOH Industries/WNDRR/META ADS/2026/10. OCTOBER/DEL. 2/VIDEOS/genesis tee - ITW.mov';

// a stand-in database: the In the Wild template row, no per-product-type examples, and its Playbook example
const fakeDb = (row, exampleAdId = GENESIS) => ({
  query: async (sql) => {
    if (/FROM concept_templates WHERE concept_key/.test(sql)) return { rows: [row] };
    if (/FROM concept_template_examples/.test(sql)) return { rows: [] };
    if (/FROM proven_winners pw JOIN reference_library/.test(sql)) {
      return { rows: [{ meta_ad_id: exampleAdId, meta_creative_id: '943856858777314', link: '', ad_name: '#321_GENESIS_IN THE WILD' }] };
    }
    throw new Error(`unexpected query: ${sql.slice(0, 80)}`);
  },
});
const row = (extra = {}) => ({ id: 12, concept_name: 'In the Wild', is_on: true, team_notes: '', template: null, source_key: null, ...extra });

test("with a copy of the example in Dropbox, the job gets that and Meta isn't asked", async () => {
  let asked = 0;
  const get = async () => { asked += 1; throw new Error('Meta should not be asked'); };
  const out = await forJob(fakeDb(row({ backup_video: COPY, backup_for: `meta:${GENESIS}` })), 'In the Wild', { get });
  assert.equal(asked, 0);
  assert.deepEqual(out.reference, { key: `meta:${GENESIS}`, name: '#321_GENESIS_IN THE WILD', dropbox: COPY });
  assert.equal(out.template_problem, undefined);
});

test("the template studied from the example still goes with it when the video comes from the copy", async () => {
  const template = { version: 1, key: `meta:${GENESIS}`, shots: [] };
  const out = await forJob(fakeDb(row({ backup_video: COPY, backup_for: `meta:${GENESIS}`, template, source_key: `meta:${GENESIS}` })), 'In the Wild', {});
  assert.equal(out.template, template);
  assert.equal(out.reference.dropbox, COPY);
});

test('a new example is never studied from the old copy: Meta is asked for the new one', async () => {
  const calls = [];
  const get = async (p) => {
    calls.push(p);
    if (p === '/999') return { status: 200, data: { video_id: '555' } };
    if (p === '/555') return { status: 200, data: { source: 'https://video.example/new.mp4', length: 12, format: [{ width: 1080, height: 1920 }] } };
    return { status: 404, data: {} };
  };
  const db = fakeDb(row({ backup_video: COPY, backup_for: `meta:${GENESIS}` }), '120254999999999999');
  db.query = ((q) => async (sql, params) => {
    const r = await q(sql, params);
    if (/FROM proven_winners/.test(sql)) r.rows[0].meta_creative_id = '999';
    return r;
  })(db.query);
  const out = await forJob(db, 'In the Wild', { get });
  assert.ok(calls.length > 0);
  assert.equal(out.reference.key, 'meta:120254999999999999');
  assert.equal(out.reference.url, 'https://video.example/new.mp4');
  assert.equal(out.reference.dropbox, undefined);
});

test("a copy that isn't a video path is ignored", async () => {
  const get = async () => ({ status: 500, data: {} });
  const out = await forJob(fakeDb(row({ backup_video: 'genesis.txt', backup_for: `meta:${GENESIS}` })), 'In the Wild', { get, timeoutMs: 200 });
  assert.equal(out.reference, undefined);
  assert.match(out.template_problem, /couldn't be fetched from Meta/);
});

test('In the Wild is switched on once with its Dropbox copy; turned off stays off, a changed copy stays changed', () => {
  const schema = read('db', 'schema.sql');
  const from = schema.indexOf('-- v2.6.2 (WNDRR, 14 Dec 2026: "ok can we work on in the wild now")');
  const next = schema.indexOf('\n-- v2.6.', from + 10);
  const block = schema.slice(from, next > 0 ? next : undefined);
  assert.ok(from > 0 && block.length > 100 && block.length < 2000, 'the v2.6.2 block');
  assert.match(block, /ALTER TABLE concept_templates ADD COLUMN IF NOT EXISTS backup_video TEXT;/);
  assert.match(block, /ALTER TABLE concept_templates ADD COLUMN IF NOT EXISTS backup_for TEXT;/);
  assert.match(block, /WHERE lower\(btrim\(name\)\) = 'in the wild'/);
  assert.match(block, /ON CONFLICT \(concept_key\) DO NOTHING;/);
  assert.ok(block.includes(`'${COPY}'`));
  assert.ok(block.includes(`backup_for = 'meta:${GENESIS}'`));
  assert.match(block, /WHERE concept_key = 'in the wild' AND backup_video IS NULL;/);
  assert.doesNotMatch(block, /DELETE FROM|DROP (TABLE|COLUMN)|TRUNCATE|is_on = /);
});

test('Settings says when the example comes from the Dropbox copy', () => {
  assert.match(read('public', 'app.js'), /t\.backup \? `<p class="hint ctp-backup">Meta won't give the app this example's video/);
});

test('version 2.6.2 and its docs', () => {
  assert.ok(require('../package.json').version >= '2.6.2');
  const entry = require('../version-history.json').entries.find((e) => e.version === '2.6.2');
  assert.ok(entry && /In the Wild/.test(entry.title));
  assert.match(read('docs', 'ai-ads-builder.md'), /## In the Wild edit template \(v2\.6\.2, worker 5fa9e2d\)/);
});
