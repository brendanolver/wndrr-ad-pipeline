// v2.5.0 (WNDRR, 10 Dec 2026): "we only need 1 ad made always, if there is no song and hook initially added, lets also have a spot where
// you can add it in after the video is made". Song & hook beside the ad makes it again with the song and/or hook line, keeping its clips.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const cloud = require('../src/lib/aiCloud');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const aib = read('public', 'aiBuilder.js');
const css = read('public', 'aiBuilder.css');
const route = read('src', 'routes', 'aiCloud.js');
const machine = read('src', 'routes', 'aiBuilder.js');
const schema = read('db', 'schema.sql');

test('a recipe from the video maker is kept only in its known shape', () => {
  const r = cloud.cleanRecipe({ shots: [3, 1, 7], song: { library: 12 }, text_style: 'bold', pace: 'fast', text_until: 'first shot', extra: 'x' });
  // v2.5.1: text_size too (null when normal)
  assert.deepStrictEqual(r, { shots: [3, 1, 7], song: { library: 12 }, text_style: 'bold', pace: 'fast', text_until: 'first shot', text_size: null, lengths: null });
  assert.deepStrictEqual(cloud.cleanRecipe({ shots: [1, 2], song: { dropbox: '/WNDRR/AI ADS BUILDER/3. MUSIC/a.mp3', name: 'a' }, text_style: 'huge', pace: null, text_until: 'readable' }),
    { shots: [1, 2], song: { dropbox: '/WNDRR/AI ADS BUILDER/3. MUSIC/a.mp3', name: 'a' }, text_style: null, pace: null, text_until: null, text_size: null, lengths: null });
  // v2.5.1: the text can stay on until the end of shot N, and be bigger
  const big = cloud.cleanRecipe({ shots: [1, 2, 3], text_until: 'shot 2', text_size: 'large' });
  assert.deepStrictEqual([big.text_until, big.text_size], ['shot 2', 'large']);
  assert.deepStrictEqual([cloud.cleanRecipe({ shots: [1], text_until: 'shot 99', text_size: 'huge' }).text_until, cloud.cleanRecipe({ shots: [1], text_size: 'huge' }).text_size], [null, null]);
  assert.strictEqual(cloud.cleanRecipe(null), null);
  assert.strictEqual(cloud.cleanRecipe({ shots: [] }), null, 'no clips');
  assert.strictEqual(cloud.cleanRecipe({ shots: [1, 'x'] }), null, 'a clip that is not a number');
  assert.strictEqual(cloud.cleanRecipe({ shots: [1, 2], song: { dropbox: 'not/a/path' } }).song, null, 'a song path must be a Dropbox path');
  assert.strictEqual(cloud.cleanRecipe({ shots: [1], song: { dropbox: '/a\nb' } }).song, null);
});

test('engine settings keep only the settings lines, and need a format and the footage key', () => {
  const settings = '# a comment\nformat: rug drop\nsizes: 9x16\nsongs: a.m4a\nhook clips: 1, 2\nproduct clips: 3, 4\ndrop: yes\nlanding clips: 5\nhook: pov\nshots: 1, 2';
  const e = cloud.cleanEngine({ settings, footage_key: 'a'.repeat(32) });
  assert.strictEqual(e.settings, 'format: rug drop\nsizes: 9x16\nhook clips: 1, 2\nproduct clips: 3, 4\ndrop: yes\nlanding clips: 5');
  assert.strictEqual(cloud.cleanEngine({ settings: 'sizes: 9x16', footage_key: 'a'.repeat(32) }), null, 'no format');
  assert.strictEqual(cloud.cleanEngine({ settings, footage_key: 'bad key!' }), null);
  assert.strictEqual(cloud.cleanEngine(null), null);
  const keep = cloud.keepFrom({ shots: [1, 3], song: { library: 4 }, pace: 'steady' }, { settings, footage_key: 'b'.repeat(32) });
  assert.deepStrictEqual(keep.shots, [1, 3]);
  assert.strictEqual(keep.footage_key, 'b'.repeat(32));
  assert.match(keep.settings, /^format: rug drop/);
  assert.strictEqual(cloud.keepFrom(null, { settings, footage_key: 'b'.repeat(32) }), null, 'an ad made before v2.5.0');
  assert.strictEqual(cloud.keepFrom({ shots: [1] }, null), null, 'a run made before v2.5.0');
  // v2.5.1: the video maker's new settings stay with a remake
  const more = 'format: rug drop\ndrop end: landing\nzoom: 10%\nzoom clips: 9, 10\nzoom pattern: every other\nclip windows: 9 = 2.5-4.5\nshort clips: 3, 4\nshort length: 0.4';
  assert.strictEqual(cloud.cleanEngine({ settings: more, footage_key: 'c'.repeat(32) }).settings, more);
});

test('each ad keeps its recipe, and the page knows which have one', () => {
  assert.match(schema, /ALTER TABLE ai_builder_videos ADD COLUMN IF NOT EXISTS recipe JSONB;/);
  assert.match(machine, /video_number, hook, song, seconds, size, preview, thumb, recipe, reviewed\)/); // v2.8.6: and it starts unreviewed
  assert.match(machine, /recipe = COALESCE\(EXCLUDED\.recipe, ai_builder_videos\.recipe\)/);
  assert.match(machine, /cleanRecipe\(b\.recipe\) \? JSON\.stringify\(cleanRecipe\(b\.recipe\)\) : null\]/);
  assert.match(machine, /\(v\.recipe IS NOT NULL\) AS has_recipe/);
});

test('POST /remake makes 1 ad again with the song or hook line, with the same checks as Make again with changes', () => {
  // v2.8.1: up to Generate New Version (the View Ads workspace), which comes next and learns from editing instructions
  const body = route.slice(route.indexOf("router.post('/remake'"), route.indexOf("router.post('/regenerate'"));
  assert.ok(body.length > 100);
  assert.match(body, /if \(!musicPath && !newHook\) return res\.status\(400\)/, 'something new is needed');
  assert.match(body, /dbx\.isInside\(musicPath, cloud\.paths\(base\)\.music\)/, 'only a song uploaded to the music folder');
  assert.match(body, /const problem = await makeAgainProblem\(prev\);/);
  assert.match(body, /const keep = cloud\.keepFrom\(v\.recipe, prev\.result && prev\.result\.engine\);/);
  assert.match(body, /videos: 1,/);
  assert.match(body, /\.\.\.\(keep \? \{ keep \} : \{\}\),/);
  assert.match(body, /const \{ feedback, keep: _oldKeep, remake: _oldRemake, before: _oldBefore, history: _oldHistory, template: _t, reference: _r, template_notes: _n, template_problem: _p, template_when_fits: _w, \.\.\.earlier \} = prev\.brief\.cloud;/, 'not the feedback (or the Redo context, v2.5.4, or the old edit template, v2.5.5) of the run it came from');
  assert.ok(!/learnFrom\(/.test(body), 'nothing for the AI to learn from');
  // Make again with changes uses the same checks, and plans a Song & hook ad afresh (with its song)
  const redo = route.slice(route.indexOf("router.post('/redo'"), route.indexOf("router.post('/remake'"));
  assert.match(redo, /const problem = await makeAgainProblem\(prev\);/);
  assert.match(redo, /const \{ keep, remake: _remake, before: _before, template: _t, reference: _r, template_notes: _n, template_problem: _p, template_when_fits: _w, \.\.\.earlier \} = prev\.brief\.cloud;/);
  assert.match(redo, /song_source: songSource/);
});

test('the Song & hook card sits beside the newest ads, on product pages and Overall Drop Creative', () => {
  assert.match(aib, /aicFeedbackHtml\(lastDone, together\) \+ aicSongHookHtml\(lastDone, together\)/);
  assert.match(aib, /<div class="aic-card-title">Song &amp; hook<\/div>/);
  assert.match(aib, /api\('\/ai-cloud\/remake', \{ method: 'POST'/);
  assert.match(aib, /fetch\(`\/api\/ai-cloud\/music\?file_name=\$\{encodeURIComponent\(file\.name\)\}`/);
  assert.match(aib, /video\.has_recipe\s*\? 'It\\'s made again with the same clips/);
  assert.match(aib, /panel\.contains\(document\.activeElement\) && aicTyping\(document\.activeElement\)\) return;/, 'typing a hook line is not redrawn away'); // v2.5.6: a text box (the hook line is one), not a Pick tick
  assert.match(aib, /function aicRemadeLine\(job\)/);
  assert.match(css, /\.aic-sh \.aic-sh-field\{/);
});
