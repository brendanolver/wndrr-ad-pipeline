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
  assert.match(r.system, /Lowercase, casual, like a friend talking\. Under 45 characters\. At most one emoji\./);
  assert.match(r.system, /Never mention prices, discounts, stock levels or delivery/);
  assert.match(r.system, /Answer with the hook line only/);
  const msg = r.messages[0].content;
  assert.equal(r.messages[0].role, 'user');
  for (const part of ['PRODUCT: Members Box Fit Tee', 'CONCEPT: POV iPhone', 'ANGLE: the back print reveal', 'WHAT THE VIDEO SHOWS: phone POV', '- this back print goes crazy', 'IN THE BOX NOW (write a different one): fit check ✅']) assert.ok(msg.includes(part), part);
  assert.equal((msg.match(/white or black/g) || []).length, 1, 'a used hook listed once');
  assert.ok(r.maxTokens >= 2000, 'room for thinking as well as the line');
  assert.equal(ec.parseHook('1. "this back print goes crazy 😮‍💨"\nor another'), 'this back print goes crazy 😮‍💨');
  assert.equal(ec.parseHook('\n\nHook: “front: simple. back: loud.”'), 'front: simple. back: loud.');
  assert.equal(ec.parseHook('- pov: you found the one'), 'pov: you found the one');
  assert.equal(ec.parseHook(''), '');
  assert.equal(ec.parseHook('x'.repeat(300)).length, 150);
});

// ---------- What the window chose, checked ----------
test('choices are checked: a folder song must be the concept\'s own, an upload in 3. MUSIC, a library song in the library; else 400', () => {
  const ctx = { folderSongs: [`${FOLDER}/track.mp3`, `${FOLDER}/b.m4a`], musicRoot: MUSIC, isInside };
  assert.deepEqual(ec.readChoice(undefined, ctx), { hook: '', musicPaths: [`${FOLDER}/track.mp3`, `${FOLDER}/b.m4a`], songSource: null, song: 'auto' }, 'nothing chosen: as before');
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

// ---------- The window ----------
const ctx = vm.createContext({ document: { addEventListener() {}, getElementById: () => null, querySelectorAll: () => [] }, console });
vm.runInContext(`
const STATUSES = ['not_started', 'awaiting_proven_concept', 'awaiting_concept_development', 'concept_script', 'filming', 'editing', 'qc', 'uploaded_live'];
const AIB_PLUS_SVG = '<plus>';
const AIB_CHECK_SVG = '<check>';
const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const aibAgo = () => '2 min ago';
const aibpState = { key: '1|W27TE002', data: null, open: new Set() };
const state = { currentDropId: 1, currentProduct: { product_code: 'W27TE002' } };
function aicJobsFor() { return []; }
${read('public', 'production.js')}
this.api = { prodMake, prodMakeAutoLabel, prodMakeLineHtml, prodMakeChoices, prodMakeSplit, prodMakeHookHint, prodMakePlayable, prodMakeSrc };
`, ctx);
const ui = ctx.api;
const concept = (over = {}) => ({
  asset_id: 5, concept_name: 'POV iPhone', status: 'ready', clips: 6, ads: 0, hooks: ['white or black? 👀', 'fit check ✅'], used_hooks: [],
  suggested_hook: 'white or black? 👀', all_hooks_used: false, folder_songs: [], template: null, format: 'flat lay', format_label: 'Flat Lay',
  songs: ec.songsFor('flat lay', [6]), ...over,
});
const line = (over = {}) => ({ hook: 'white or black? 👀', from: 'next', song: { kind: 'auto' }, writing: false, ...over });

test('Automatic says what it will use: the folder song, the example ad\'s song (cuts timed to it), else an example\'s or a proven one', () => {
  assert.equal(ui.prodMakeAutoLabel(concept({ folder_songs: [{ path: `${FOLDER}/track.mp3`, name: 'track.mp3' }], template: { name: 'POV iPhone' } })), 'Automatic: track.mp3 (in the footage folder)');
  assert.equal(ui.prodMakeAutoLabel(concept({ template: { name: 'POV iPhone' } })), "Automatic: the example ad's song (cuts timed to it)");
  assert.equal(ui.prodMakeAutoLabel(concept()), "Automatic: an example ad's song, else a proven Flat Lay song");
});

test('a line: the text pre-filled with ✨ Write one and the Concept Dev hooks; the song menu grouped; ▶ Play; a warning for an example-ad edit', () => {
  const html = ui.prodMakeLineHtml(concept({ used_hooks: ['fit check ✅'], ads: 2 }), line(), true);
  assert.match(html, /value="white or black\? 👀"/);
  assert.match(html, /maxlength="150"/);
  assert.match(html, /✨ Write one/);
  assert.match(html, /The next Concept Dev hook not used yet \(1 of 2\)/);
  assert.match(html, /class="cpd-mk-chip used"[^>]*>fit check ✅</, 'a used hook is marked');
  assert.match(html, /new versions; the 2 ads made already stay/);
  assert.match(html, /<optgroup label="Proven for Flat Lay \(most used first\)"><option value="library:2">Song 2 · 143 bpm/);
  assert.match(html, /<option value="library:6">Song 6[^<]*· used for this concept before</);
  assert.match(html, /<optgroup label="Other songs from past ads">/);
  assert.match(html, /<option value="upload">Upload a song…<\/option>/);
  assert.match(html, /Same song for all/);
  assert.doesNotMatch(ui.prodMakeLineHtml(concept(), line(), false), /Same song for all/, 'only with more than one concept');
  assert.match(html, /cpd-mk-play"[^>]*disabled/, 'Automatic with no folder song: nothing to play yet');
  assert.doesNotMatch(html, /⚠/);
  assert.doesNotMatch(ui.prodMakeLineHtml(concept({ template: { name: 'POV iPhone' } }), line(), true), /⚠/, 'Automatic with no folder song: the example ad\'s own song');
  const tpl = concept({ template: { name: 'POV iPhone' }, folder_songs: [{ path: `${FOLDER}/track.mp3`, name: 'track.mp3' }] });
  assert.match(ui.prodMakeLineHtml(tpl, line(), true), /⚠/, 'Automatic uses the folder song first, so it warns too');
  const changed = ui.prodMakeLineHtml(tpl, line({ song: { kind: 'library', id: 2 } }), true);
  assert.match(changed, /⚠ POV iPhone is edited like its example ad, and the cuts are timed to that ad's song\. This song may not line up as well\./);
  assert.match(changed, /<option value="library:2" selected>/);
  assert.match(changed, /<optgroup label="In the footage folder"><option value="folder:[^"]*track\.mp3">track\.mp3/);
  assert.match(ui.prodMakeLineHtml(tpl, line({ song: { kind: 'upload' } }), true), /⬆ Choose a song/);
});

test('hints: all Concept Dev hooks used, none at all, used before, written by Claude, too long', () => {
  assert.match(ui.prodMakeHookHint(concept({ all_hooks_used: true }), line({ hook: '' })), /All 2 Concept Dev hooks have been used\. Type one or press ✨ Write one\./);
  assert.match(ui.prodMakeHookHint(concept({ hooks: [] }), line({ hook: '' })), /Left empty, the video maker writes one\./);
  assert.match(ui.prodMakeHookHint(concept({ used_hooks: ['fit check ✅'] }), line({ hook: 'Fit check ✅', from: 'dev' })), /Used on this concept's ads before/);
  assert.match(ui.prodMakeHookHint(concept(), line({ hook: 'pov: you found the one', from: 'claude' })), /^Written by Claude\.$/);
  assert.match(ui.prodMakeHookHint(concept(), line({ hook: 'x'.repeat(46), from: '' })), /Long: under 45 characters reads best/);
});

test('what\'s sent: each concept\'s text and song (only kind, path or id); concepts being made or with no footage are skipped', () => {
  ui.prodMake.lines.clear();
  ui.prodMake.lines.set(5, line({ hook: '  white  or black? ' }));
  ui.prodMake.lines.set(6, line({ song: { kind: 'library', id: 2 } }));
  ui.prodMake.lines.set(7, line({ song: { kind: 'upload', path: `${MUSIC}/a.mp3`, name: 'a.mp3', url: 'blob:x' } }));
  ui.prodMake.lines.set(8, line({ song: { kind: 'folder', path: `${FOLDER}/track.mp3` } }));
  assert.deepEqual(JSON.parse(JSON.stringify(ui.prodMakeChoices())), {
    5: { hook: 'white or black?', song: { kind: 'auto' } },
    6: { hook: 'white or black? 👀', song: { kind: 'library', id: 2 } },
    7: { hook: 'white or black? 👀', song: { kind: 'upload', path: `${MUSIC}/a.mp3` } },
    8: { hook: 'white or black? 👀', song: { kind: 'folder', path: `${FOLDER}/track.mp3` } },
  });
  const split = ui.prodMakeSplit({ concepts: [concept(), concept({ asset_id: 6, status: 'busy' }), concept({ asset_id: 7, clips: 0 })] });
  assert.deepEqual([split.go.map((c) => c.asset_id), split.skip.map((c) => c.asset_id)].map((x) => [...x]), [[5], [6, 7]]);
  assert.equal(ui.prodMakeSrc(concept(), { kind: 'library', id: 2 }), '/api/ai-cloud/library-song/2');
  assert.equal(ui.prodMakeSrc(concept(), { kind: 'folder', path: `${FOLDER}/a b.mp3` }), `/api/ai-cloud/song-preview?path=${encodeURIComponent(`${FOLDER}/a b.mp3`)}`);
  assert.equal(ui.prodMakeSrc(concept(), { kind: 'auto' }), null);
  assert.equal(ui.prodMakePlayable(concept(), { kind: 'upload' }), false, 'not until it\'s chosen');
});

test('page: Make Edits opens the window (no more confirm box); it sends the choices; Escape closes it', () => {
  const js = read('public', 'production.js');
  const make = js.slice(js.indexOf('async function prodMakeEdits()'), js.indexOf('function prodMakeClose()'));
  assert.doesNotMatch(make, /confirm\(/);
  assert.match(make, /openModal\('cpd-make-modal'\)/);
  assert.match(make, /api\(`\/ai-cloud\/make-plan\?\$\{q\}`\)/);
  assert.match(js, /asset_ids: go\.map\(\(c\) => c\.asset_id\), choices: prodMakeChoices\(\)/);
  assert.match(js, /if \(prodMake\.open && !prodMake\.sending\) prodMakeClose\(\);/);
  const html = read('public', 'index.html');
  assert.match(html, /<div id="cpd-make-modal" class="modal-backdrop">/);
  assert.match(html, /<div class="modal-body" id="cpd-make-body"><\/div>/);
  assert.match(read('public', 'production.css'), /\.modal\.cpd-make-modal\{width:640px;/);
});
