// v2.7.4 (WNDRR, 15 Dec 2026: "Should it pop up with each concept and you add a text or can generate one and then add music?").
// Make Edits opens a window: one line per ticked concept with its text on screen (the next unused Concept Dev hook, typed, or ✨ written by
// Claude) and its song (Automatic, a footage-folder song, a library song, or one uploaded), checked by the server before anything is queued.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const ec = require('../src/lib/editChoices');
const { isInside } = require('../src/lib/dropbox');

const FOLDER = '/WNDRR/AI ADS BUILDER/1. FOOTAGE IN/JANUARY DROP 1/MEMBERS BOX FIT TEE/POV IPHONE';
const MUSIC = '/WNDRR/AI ADS BUILDER/3. MUSIC';

// ---------- The song library ----------
test('library: the video maker\'s 47 songs, every file there, most-used for the concept\'s type first, used ones marked', () => {
  const lib = ec.library();
  assert.equal(lib.length, 47);
  lib.forEach((s) => assert.ok(fs.existsSync(ec.libraryFile(s.id)), `song ${s.id}'s file`));
  const flat = ec.songsFor('flat lay', [6]);
  assert.equal(flat.length, 47, 'every song, the type\'s own first');
  assert.equal(flat[0].id, 2, 'song 2 is in 7 flat lay ads');
  assert.ok(flat.findIndex((s) => s.for_format === 0) > 0 && flat.slice(flat.findIndex((s) => s.for_format === 0)).every((s) => s.for_format === 0));
  assert.equal(flat.find((s) => s.id === 6).used_before, true);
  assert.equal(flat.find((s) => s.id === 2).used_before, false);
  assert.match(flat[0].label, /^Song 2 · 143 bpm · 10s · used in 7 ads \(7 Flat Lay\)$/);
  assert.equal(ec.libraryFile(999), null);
  assert.equal(ec.libraryFile('../../package.json'), null);
});

// ---------- The text ----------
test('next hook: the first Concept Dev hook not on an ad yet (case, spaces and a full stop don\'t matter); none left: empty and all used', () => {
  const hooks = ['white or black? 👀', 'POV: it\'s graphic tee szn', 'front: simple. back: loud. 🔊'];
  assert.deepEqual(ec.nextHook(hooks, []), { hook: hooks[0], index: 0, all_used: false, used: [] });
  const n = ec.nextHook(hooks, ['White  or black? 👀.']);
  assert.equal(n.hook, hooks[1]);
  assert.deepEqual(n.used, [hooks[0]]);
  const all = ec.nextHook(hooks, hooks.map((h) => h.toUpperCase()));
  assert.equal(all.hook, '');
  assert.equal(all.all_used, true);
  assert.deepEqual(ec.nextHook([], ['x']), { hook: '', index: -1, all_used: false, used: [] }, 'no Concept Dev hooks is not "all used"');
});

test('✨ Write one: the video maker\'s hook rules, the concept, its hooks, the ones used already; the answer is one clean line', () => {
  const r = ec.hookRequest({
    productName: 'Members Box Fit Tee', concept: { concept_name: 'POV iPhone', angle: 'the back print reveal', execution: 'phone POV, tee dropped on concrete' },
    teamHooks: ['this back print goes crazy 😮‍💨'], usedHooks: ['white or black? 👀', 'white or black? 👀'], current: 'fit check ✅',
  });
  assert.match(r.system, /Under 45 characters\. At most one emoji\. Casual, like a friend talking\./); // v2.7.7: the casing follows the best seller
  assert.match(r.system, /Never mention prices, discounts or delivery/);
  assert.match(r.system, /Answer with the hook line only/);
  const msg = r.messages[0].content;
  assert.equal(r.messages[0].role, 'user');
  for (const part of ['PRODUCT: Members Box Fit Tee', "CONCEPT (the team's name for the edit style; never put it in the hook): POV iPhone", 'ANGLE: the back print reveal', 'WHAT THE VIDEO SHOWS: phone POV', '- this back print goes crazy', 'IN THE BOX NOW (write a different one): fit check ✅']) assert.ok(msg.includes(part), part);
  assert.equal((msg.match(/white or black/g) || []).length, 1, 'a used hook listed once');
  assert.ok(r.maxTokens >= 2000, 'room for thinking as well as the line');
  // v2.7.7: the last line (Claude sometimes thinks out loud first and gives the hook last)
  assert.equal(ec.parseHook('A question fits the opening shot best.\n1. "this back print goes crazy 😮‍💨"'), 'this back print goes crazy 😮‍💨');
  assert.equal(ec.parseHook('\n\nHook: “front: simple. back: loud.”'), 'front: simple. back: loud.');
  assert.equal(ec.parseHook('- pov: you found the one'), 'pov: you found the one');
  assert.equal(ec.parseHook(''), '');
  assert.equal(ec.parseHook('x'.repeat(300)).length, 150);
});

// ---------- What the window chose, checked ----------
test('choices are checked: a folder song must be the concept\'s own, an upload in 3. MUSIC, a library song in the library; else 400', () => {
  const ctx = { folderSongs: [`${FOLDER}/track.mp3`, `${FOLDER}/b.m4a`], musicRoot: MUSIC, isInside };
  assert.deepEqual(ec.readChoice(undefined, ctx), { hook: '', variations: 1, musicPaths: [`${FOLDER}/track.mp3`, `${FOLDER}/b.m4a`], songSource: null, song: 'auto', font: null, look: { color: null, size: null } }, 'nothing chosen: as before (v2.7.8, v2.7.9: no font, colour or size, the video maker\'s own look)');
  assert.deepEqual(ec.readChoice({ hook: '  white   or black? ', song: { kind: 'auto' } }, ctx).hook, 'white or black?');
  assert.deepEqual(ec.readChoice({ song: { kind: 'folder', path: `${FOLDER}/B.M4A` } }, ctx).musicPaths, [`${FOLDER}/b.m4a`], 'just that one');
  assert.deepEqual(ec.readChoice({ song: { kind: 'upload', path: `${MUSIC}/2026-12-15 song.mp3` } }, ctx).musicPaths, [`${MUSIC}/2026-12-15 song.mp3`]);
  const lib = ec.readChoice({ song: { kind: 'library', id: '5' } }, ctx);
  assert.deepEqual(lib.musicPaths, [], 'no folder songs, or the video maker would use them first');
  assert.deepEqual(lib.songSource, { library: 5 });
  const no = (choice, why) => assert.throws(() => ec.readChoice(choice, ctx), (e) => e.status === 400 && why.test(e.message));
  no({ song: { kind: 'folder', path: '/WNDRR/AI ADS BUILDER/1. FOOTAGE IN/OTHER/x.mp3' } }, /isn't in the concept's footage folder/);
  no({ song: { kind: 'upload', path: '/Somewhere else/x.mp3' } }, /Upload the song again/);
  no({ song: { kind: 'upload', path: `${MUSIC}/../secret.mp3` } }, /Upload the song again/);
  no({ song: { kind: 'upload', path: `${MUSIC}/notes.txt` } }, /Upload the song again/);
  no({ song: { kind: 'upload' } }, /Upload the song again/);
  no({ song: { kind: 'library', id: 999 } }, /isn't there any more/);
  no({ song: { kind: 'spotify' } }, /Pick a song/);
});

// ---------- The routes ----------
test('routes: the window\'s plan, Write one, ▶ library and folder songs; Make Edits checks every choice before queueing any', () => {
  const routes = read('src', 'routes', 'aiCloud.js');
  const make = routes.slice(routes.indexOf("router.post('/product-make'"), routes.indexOf('// ---------- v2.7.4: the Make Edits window'));
  assert.ok(make.indexOf('editChoices.readChoice(') > 0 && make.indexOf('editChoices.readChoice(') < make.indexOf('createProductJob({'), 'checked first');
  assert.match(make, /if \(problems\.length\) return res\.status\(400\)/, 'a bad choice queues nothing');
  assert.match(make, /musicPaths: choice\.musicPaths, songSource: choice\.songSource, hook: choice\.hook/);
  const job = routes.slice(routes.indexOf('async function createProductJob('), routes.indexOf('async function insertUnlessBusy('));
  assert.match(job, /\.\.\.\(songSource \? \{ song_source: songSource \} : \{\}\)/, 'a library song goes as the song the video maker already reads');
  assert.match(job, /cloud\.withHook\(brief\.team_concepts\[0\], hook\)/, 'the text goes first, word for word');
  const plan = routes.slice(routes.indexOf("router.get('/make-plan'"), routes.indexOf("router.post('/write-hook'"));
  for (const key of ['suggested_hook', 'all_hooks_used', 'used_hooks', 'folder_songs', 'template', 'songs: editChoices.songsFor(format, u.library)']) assert.ok(plan.includes(key), key);
  assert.match(plan, /withFootage\(dropId, mine\)/, 'the songs in the folder now');
  const write = routes.slice(routes.indexOf("router.post('/write-hook'"), routes.indexOf("router.get('/library-song/:id'"));
  assert.match(write, /copyAi\.callModel\(editChoices\.hookRequest\(/, 'the app\'s own Claude connection');
  assert.match(write, /err instanceof copyAi\.AiError\) return res\.status/);
  const preview = routes.slice(routes.indexOf("router.get('/song-preview'"), routes.indexOf("router.post('/retry'"));
  assert.match(preview, /!dbx\.isInside\(p, base\) \|\| !cloud\.validMusicName/, 'only songs in the app\'s Dropbox folder');
  const used = routes.slice(routes.indexOf('async function usedOf('), routes.indexOf("router.get('/make-plan'"));
  assert.match(used, /v\.recipe->'song'->>'library'/);
  assert.match(used, /j\.brief->'cloud'->>'hook'/);
  assert.ok(!/DELETE|UPDATE /.test(used + plan + write + preview), 'only looks');
  assert.match(read('src', 'lib', 'conceptTemplates.js'), /async function templateOn\(db, \{ conceptName, assetId = null \}\)/);
  assert.match(read('src', 'server.js'), /app\.use\('\/api\/ai-cloud', requireAuth,/, 'signed in to listen too');
});

// The window itself (v2.7.5's cards, Bulk settings and Variations) is tested in v275MakeEditsCards.test.js.
