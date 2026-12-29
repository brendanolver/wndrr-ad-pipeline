// v2.2.1 (WNDRR, 6 Dec 2026): "only need to create 5 option if we have put in no music or hook line. if the user has then only need to
// produce one video", and no chevron inside Generated Ads' "N ads" (the one before the concept name opens the ads).
// v2.5.0 (WNDRR, 10 Dec 2026): "we only need 1 ad made always": 1 ad, with or without a song or hook line (Song & hook adds them after).
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const cloud = require('../src/lib/aiCloud');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const aib = read('public', 'aiBuilder.js');
const dc = read('public', 'dropCreatives.js');
const aiCloudRoute = read('src', 'routes', 'aiCloud.js');
const dcRoute = read('src', 'routes', 'dropCreatives.js');

const ctx = {};
vm.createContext(ctx);
vm.runInContext(`${aib.slice(aib.indexOf('function aicAdCount('), aib.indexOf('function aicBesideSongs('))}\nthis.api = { aicAdCount, aicCountText, aicGenerateLabel };`, ctx);

test('the rule (v2.5.0): always 1 ad, with or without a song or a hook line (server)', () => {
  assert.strictEqual(cloud.videosFor({ musicPaths: [], hook: '' }), 1);
  assert.strictEqual(cloud.videosFor({ musicPaths: ['/WNDRR/AI ADS BUILDER/3. MUSIC/a.mp3'], hook: '' }), 1);
  assert.strictEqual(cloud.videosFor({ musicPaths: [], hook: 'pov: you found the perfect tee' }), 1);
  assert.strictEqual(cloud.videosFor({ musicPaths: ['a', 'b'], hook: 'x' }), 1);
  assert.strictEqual(cloud.videosFor({ musicPaths: [], hook: '   \n ' }), 1);
  assert.strictEqual(cloud.videosFor(), 1);
  assert.strictEqual(cloud.cleanHook('  pov:\n  you   found it  '), 'pov: you found it');
  assert.strictEqual(cloud.cleanHook('x'.repeat(400)).length, cloud.MAX_HOOK);
});

test('the typed hook goes first in the concept hooks, word for word, without a repeat', () => {
  const t = { hooks: ['one', 'POV: Two', 'three'] };
  cloud.withHook(t, ' pov: two ');
  assert.deepStrictEqual(t.hooks, ['pov: two', 'one', 'three']);
  const none = { hooks: ['a'] };
  cloud.withHook(none, '');
  assert.deepStrictEqual(none.hooks, ['a']);
  assert.deepStrictEqual(cloud.withHook({ hooks: [] }, 'new').hooks, ['new']);
});

test('both Make ads routes send the video maker 1 and the hook (songs beside the footage count)', () => {
  // v2.4.1: each route's job is made by a shared function (Make my ads uses it too, asking for 1)
  assert.match(aiCloudRoute, /hook: cloud\.cleanHook\(b\.hook\)/);
  assert.match(dcRoute, /const hook = cloud\.cleanHook\(typedHook\);/);
  for (const src of [aiCloudRoute, dcRoute]) {
    assert.match(src, /cloud\.withHook\(brief\.team_concepts\[0\], hook\);/);
    assert.match(src, /videos \|\| cloud\.videosFor\(\{ musicPaths, hook \}\)/);
    assert.match(src, /hook: hook \|\| null,/);
    assert.ok(!/videos: 5,/.test(src));
  }
  // the songs found beside the footage are added to musicPaths before the count
  assert.ok(aiCloudRoute.indexOf('beside.forEach((p)') < aiCloudRoute.lastIndexOf('const job = await createProductJob({'));
  assert.ok(dcRoute.indexOf("entries.filter((e) => cloud.SONG_FILE.test(e.name))") < dcRoute.indexOf('videos: videos || cloud.videosFor('));
  assert.match(aiCloudRoute, /cloud: \{\n\s+\.\.\.earlier,\n\s+\.\.\.\(musicPath \? \{ music_paths: \[musicPath\] \} : songSource \? \{ song_source: songSource \} : \{\}\),\n\s+\.\.\.\(newHook \? \{ hook: newHook \} : \{\}\),\n\s+videos: cloud\.videosFor\(\),[^\n]*\n\s+feedback:/, 'Edit & regenerate keeps the hook and makes 1');
});

test('the window says what the 1 ad is made with', () => {
  const { aicAdCount, aicCountText, aicGenerateLabel } = ctx.api;
  assert.strictEqual(aicAdCount({ songs: 0, hook: '' }), 1);
  assert.strictEqual(aicAdCount({ songs: 1, hook: '' }), 1);
  assert.strictEqual(aicAdCount({ songs: 0, hook: 'hi' }), 1);
  assert.strictEqual(aicCountText({ songs: 0, hook: '' }), 'Makes 1 edit. The AI picks the song and hook line, and you can add yours after.');
  assert.strictEqual(aicCountText({ songs: 0, hook: '   ' }), 'Makes 1 edit. The AI picks the song and hook line, and you can add yours after.');
  assert.strictEqual(aicCountText({ songs: 1, hook: '' }), 'Makes 1 edit with your song.');
  assert.strictEqual(aicCountText({ songs: 2, hook: '' }), 'Makes 1 edit with your first song.');
  assert.strictEqual(aicCountText({ songs: 0, hook: 'pov' }), 'Makes 1 edit with your hook line.');
  assert.strictEqual(aicCountText({ songs: 1, hook: 'pov' }), 'Makes 1 edit with your song and hook line.');
  assert.strictEqual(aicGenerateLabel({ songs: 0, hook: '' }), 'Generate edit');
  assert.strictEqual(aicGenerateLabel({ songs: 0, hook: 'x' }), 'Generate edit');
  assert.ok(!/5 to pick from|Generate 5 ads|Make 5 ads/.test(aib + dc), 'nothing says 5 any more');
  // a product concept's window
  assert.match(aib, /<input type="text" id="aic-hook" class="aic-hook" maxlength="150" value="\$\{aibAttr\(m\.hook\)\}"[^>]*oninput="aicHookTyped\(this\.value\)">/);
  assert.match(aib, /hook: document\.getElementById\('aic-hook'\)\.value,/);
  assert.match(aib, /<div class="aic-count" id="aic-count">\$\{aicCountText\(count\)\}<\/div>/);
  assert.match(aib, /onclick="aicGenerate\(\)">\$\{aicGenerateLabel\(count\)\}<\/button>/);
  assert.ok(!aib.includes('Generate 5 ads</button>') && !aib.includes('All 5 ads use this song'));
  assert.match(aib, /return m\.songs\.filter\(\(s\) => !s\.error\)\.length \+ aicBesideSongs\(m\)\.length;/, 'songs in the concept folder count');
  // Overall Drop Creative's window
  assert.match(dc, /<input type="text" id="dc-make-hook" class="dc-input" maxlength="150" value="\$\{dcAttr\(m\.hook\)\}"[^>]*oninput="dcHookTyped\(this\.value\)">/);
  assert.match(dc, /JSON\.stringify\(\{ music_paths: m\.songs\.filter\(\(s\) => s\.path\)\.map\(\(s\) => s\.path\), hook, notes \}\)/);
  assert.match(dc, /id="dc-make-go" onclick="dcMakeAds\(\)" \$\{canStart \? '' : 'disabled'\}>Make ad<\/button>/);
  assert.match(dc, /const inFolder = m\.footage && m\.footage\.songs \? m\.footage\.songs\.length : 0;/);
  assert.match(dc, /oninput="dcState\.make\.notes = this\.value">\$\{escapeHtml\(m\.notes\)\}<\/textarea>/, 'what was typed stays when a song finishes uploading');
});
