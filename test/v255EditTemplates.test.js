// v2.5.5 (WNDRR, 10 Dec 2026): "the reference video that we provide is not being followed when editing for us ... 'POV iPhone' is always
// going to be edited the same so I want this process to be straightforward and automated". Edit templates: a concept with its template on is
// edited like its Creative Playbook example, shot for shot (the video maker studies the example once; lib/conceptTemplates.js).
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const templates = require('../src/lib/conceptTemplates');
const cloud = require('../src/lib/aiCloud');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

const TEMPLATE = {
  version: 1, key: 'meta:120248302700850754', name: '#285 FIT CHECK', seconds: 10.7, summary: 'One take with jump cuts.',
  text: { words: 'Hot Coffee & Quarter Zip Season', style: 'tall', size: 'normal', until_shot: 2 },
  shots: [
    { n: 1, start: 0, seconds: 1.33, shows: 'phone set down, stepping back', footage: 'the very start of the take', same_take: false, text: true },
    { n: 2, start: 1.33, seconds: 1.3, shows: 'adjusting the collar', footage: 'facing the camera', same_take: true, text: true },
    { n: 3, start: 2.63, seconds: 8.07, shows: 'pose, turn, walk up to the phone', footage: 'the rest of the take', same_take: true, text: false },
  ],
};

// a stand-in database: the concept's row, its Playbook example
const fakeDb = ({ row, example }) => ({
  query: async (sql) => {
    if (/FROM concept_templates WHERE concept_key/.test(sql)) return { rows: row ? [row] : [] };
    if (/FROM proven_winners pw JOIN reference_library/.test(sql)) return { rows: example ? [example] : [] };
    throw new Error(`unexpected query: ${sql.slice(0, 60)}`);
  },
});
const EXAMPLE = { meta_ad_id: '120248302700850754', meta_creative_id: '1844937156183415', link: 'https://adsmanager…', ad_name: '#285_26-WK20_14-05_INSTITUTE 1/4 ZIP' };
// Meta: the creative plays a Page video (no file for the ad account) and the account's own copy (a file, tall)
const meta = (calls = []) => async (p, params) => {
  calls.push(p);
  if (p === '/1844937156183415') return { status: 200, data: { object_story_spec: { video_data: { video_id: '1285177799909853' } }, asset_feed_spec: { videos: [{ video_id: '1033133292581231' }] } } };
  if (p === '/1285177799909853') return { status: 400, data: { error: { message: 'no permission' } } };
  if (p === '/1033133292581231') return { status: 200, data: { source: 'https://video.fbcdn.net/x.mp4', length: 10.5, format: [{ width: 1080, height: 1920 }] } };
  return { status: 404, data: {} };
};

test('POV iPhone is on from the start (one row, only ever added once)', () => {
  const schema = read('db', 'schema.sql');
  assert.match(schema, /CREATE TABLE IF NOT EXISTS concept_templates/);
  assert.match(schema, /INSERT INTO concept_templates \(concept_key, concept_name, is_on\) VALUES \('pov iphone', 'POV iPhone', true\) ON CONFLICT \(concept_key\) DO NOTHING/);
});

test("a job of a concept with its template on carries the example's video from Meta, and the template once it's studied", async () => {
  const calls = [];
  const first = await templates.forJob(fakeDb({ row: { concept_name: 'POV iPhone', is_on: true, template: null, team_notes: '' }, example: EXAMPLE }), 'POV iPhone', { get: meta(calls) });
  assert.deepEqual(first, { reference: { key: 'meta:120248302700850754', name: EXAMPLE.ad_name, url: 'https://video.fbcdn.net/x.mp4' } }, 'not studied yet: the video maker studies it');
  assert.ok(calls.includes('/1033133292581231'), "the ad account's own copy of the video is asked for");
  const later = await templates.forJob(fakeDb({ row: { concept_name: 'POV iPhone', is_on: true, template: TEMPLATE, source_key: 'meta:120248302700850754', team_notes: ' make the last shot shorter ' }, example: EXAMPLE }), 'POV iPhone', { get: meta() });
  assert.deepEqual(later.template, TEMPLATE);
  assert.equal(later.template_notes, 'make the last shot shorter', "the team's corrections go with it");
  assert.ok(later.reference.url, 'the video too, so the video maker can take stills of it again');
});

test('a new example is studied again; off, or no example, or Meta not answering', async () => {
  const changed = await templates.forJob(fakeDb({ row: { concept_name: 'POV iPhone', is_on: true, template: TEMPLATE, source_key: 'meta:1', team_notes: '' }, example: EXAMPLE }), 'POV iPhone', { get: meta() });
  assert.equal(changed.template, undefined, 'studied from an older example: left out');
  assert.equal(changed.reference.key, 'meta:120248302700850754');
  assert.deepEqual(await templates.forJob(fakeDb({ row: { concept_name: 'POV iPhone', is_on: false } }), 'POV iPhone'), {}, 'off: nothing');
  assert.deepEqual(await templates.forJob(fakeDb({ row: null }), 'Rug Drop'), {}, 'no template: nothing');
  const link = await templates.forJob(fakeDb({ row: { concept_name: 'POV iPhone', is_on: true }, example: { ...EXAMPLE, meta_ad_id: null } }), 'POV iPhone');
  assert.match(link.template_problem, /is a link, not one of WNDRR's Meta ads/);
  const down = await templates.forJob(fakeDb({ row: { concept_name: 'POV iPhone', is_on: true, template: TEMPLATE, source_key: TEMPLATE.key }, example: EXAMPLE }), 'POV iPhone',
    { get: async () => { throw new Error('socket hang up'); } });
  assert.deepEqual(down.template, TEMPLATE, "Meta not answering: the saved template is still followed");
  assert.equal(down.reference, undefined);
  const nothing = await templates.forJob(fakeDb({ row: { concept_name: 'POV iPhone', is_on: true }, example: EXAMPLE }), 'POV iPhone', { get: async () => ({ status: 500, data: {} }) });
  assert.match(nothing.template_problem, /couldn't be fetched from Meta/, 'AI NOTES says why it was planned the usual way');
});

test('only a real template from the video maker is kept', () => {
  assert.deepEqual(templates.cleanTemplate(TEMPLATE), TEMPLATE);
  assert.equal(templates.cleanTemplate({ ...TEMPLATE, version: 2 }), null);
  assert.equal(templates.cleanTemplate({ ...TEMPLATE, key: 'https://x' }), null);
  assert.equal(templates.cleanTemplate({ ...TEMPLATE, shots: [] }), null);
  assert.equal(templates.cleanTemplate({ ...TEMPLATE, shots: [{ seconds: 0 }] }), null);
  const t = templates.cleanTemplate({ ...TEMPLATE, text: { until_shot: 9, style: 'neon' }, shots: TEMPLATE.shots.map((s) => ({ ...s, shows: `${s.shows}\n  x` })) });
  assert.equal(t.text.until_shot, 3, 'text on for at most every shot');
  assert.equal(t.text.style, 'classic');
  assert.equal(t.shots[0].shows, 'phone set down, stepping back x');
  assert.equal(t.shots[0].same_take, false, 'the first shot never carries on a take');
});

test("a template ad's recipe keeps where each shot starts, so Song & hook and a Redo keep the very same moments", () => {
  const r = cloud.cleanRecipe({ shots: [1, 2, 4], lengths: [1.33, 1.3, 8.07], starts: [0, 1.734, 0.2], song: { reference: 'meta:120248302700850754', name: 'song from #285' } });
  assert.deepEqual(r.starts, [0, 1.73, 0.2]);
  assert.deepEqual(r.song, { reference: 'meta:120248302700850754', name: 'song from #285' }, "the reference ad's own song");
  assert.equal(cloud.cleanRecipe({ shots: [1, 2], starts: [0, 1] }).starts, undefined, 'starts only with lengths');
  assert.equal(cloud.cleanRecipe({ shots: [1, 2], lengths: [1, 1], starts: [0] }).starts, undefined);
  assert.equal(cloud.cleanSongSource({ reference: 'https://evil' }), null);
  assert.equal(cloud.cleanEngine({ settings: 'format: pov iphone\ntakes: 1-5 / 6-9', footage_key: 'abcdef0123456789' }).settings, 'format: pov iphone\ntakes: 1-5 / 6-9', 'the takes line is kept');
});

test('Redo and Song & hook get the template as it is now; whole drop ads never do', () => {
  const routes = read('src', 'routes', 'aiCloud.js');
  assert.match(routes, /\.\.\.\(await templateFor\(\{ concept_name: concept\.concept_name, playbook_concept: playbookConcept(, product_name: productName)? \}(, null, typeOf(, null, format)?)?\)\)/); // v3.0.2: + its name // v2.5.7: + its Playbook concept; v2.5.9: + its product type
  assert.equal((routes.match(/\.\.\.\(await templateFor\(prev\.brief\.cloud, assetOf\(prev\)(, typeOfJob\(prev\))?(, formatOfJob\(prev\))?\)\)/g) || []).length, 3); // v3.0.2: + the format it was made as // v2.6.8: + Retry
  assert.match(routes, /!c\.whole_drop\n\s+\? (\{ \.\.\.NO_FORMATS, \.\.\.\(await )?conceptTemplates\.forConcept|if \(!\(c && c\.concept_name && !c\.whole_drop\)\) return \{\};\n[^\n]*\n\s+const found = await conceptTemplates\.forConcept/); // v3.0.2: format fields reset first; v3.0.3: the same, as a block
  assert.equal((routes.match(/template: _t, reference: _r, template_notes: _n, template_problem: _p/g) || []).length, 3, "an old job's template isn't carried over"); // v2.6.8: + Retry
});

test('the video maker saves what it studied; Settings shows it', () => {
  const builder = read('src', 'routes', 'aiBuilder.js');
  assert.match(builder, /machineRouter\.post\('\/templates'/);
  assert.match(builder, /Only the cloud video maker makes edit templates/);
  assert.match(read('src', 'server.js'), /app\.use\('\/api\/concept-templates', requireAuth, requireModuleAccess\('planning'\)/);
  assert.match(read('public', 'index.html'), /<h2>Edit templates<\/h2>/);
  assert.match(read('public', 'app.js'), /refreshConceptTemplates\(\); }/);
});

test('version 2.5.5 and its docs', () => {
  assert.ok(require('../package.json').version >= '2.5.5');
  assert.ok(require('../version-history.json').entries.some((e) => e.version === '2.5.5'));
  assert.match(read('docs', 'ai-ads-builder.md'), /## Edit templates \(v2\.5\.5\)/);
});
