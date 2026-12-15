// v2.7.5 (WNDRR, 15 Dec 2026, from their mockup): the Make Edits window redone. Bulk settings at the top (one song for every concept,
// Generate all hooks), a two-part card per concept (example ad, Proven/New, clips, ads made, Footage ready | on-screen hook, music with ▶,
// Variations), and a footer that stays in view with the number of edits. Variations (1 to 5, always 1 to start) is how many videos the
// concept's set makes, each with its own hook. "Use example ad song (timed cuts)" sends no song, so the video maker uses the example ad's own.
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
const checks = { folderSongs: [`${FOLDER}/track.mp3`], musicRoot: MUSIC, isInside };

// ---------- The server ----------
test('variations: 1 when not given, else a whole number from 1 to 5; anything else is refused', () => {
  assert.equal(ec.MAX_VARIATIONS, 5, 'the video maker makes up to 5 videos in a set');
  assert.equal(ec.readChoice({ song: { kind: 'example' } }, checks).variations, 1);
  assert.equal(ec.readChoice({ song: { kind: 'example' }, variations: 3 }, checks).variations, 3);
  assert.equal(ec.readChoice({ song: { kind: 'example' }, variations: 5 }, checks).variations, 5);
  for (const v of [0, 6, 2.5, -1, 'lots']) {
    assert.throws(() => ec.readChoice({ song: { kind: 'example' }, variations: v }, checks), (e) => e.status === 400 && /Pick 1 to 5 variations/.test(e.message), String(v));
  }
});

test('Use example ad song: no song is sent (not even a footage-folder one), so the video maker uses the example ad\'s own', () => {
  assert.deepEqual(ec.readChoice({ hook: 'fit check ✅', song: { kind: 'example' }, variations: 2 }, checks), { hook: 'fit check ✅', variations: 2, musicPaths: [], songSource: null, song: 'example', font: null, look: { color: null, size: null } });
  assert.deepEqual(ec.readChoice({ song: { kind: 'auto' } }, checks).musicPaths, [`${FOLDER}/track.mp3`], 'v2.7.4\'s Automatic still takes the folder song first');
});

test('a set\'s hooks: the one entered, then Concept Dev hooks not on an ad yet; left blank, none, so the video maker writes them', () => {
  const team = ['Test hook 1', 'this back print goes crazy 😮‍💨', 'white or black? 👀'];
  assert.deepEqual(ec.setHooks(team, 'white or black? 👀', ['test hook 1.']), ['white or black? 👀', 'this back print goes crazy 😮‍💨'], 'extra variations skip the used one');
  assert.deepEqual(ec.setHooks(team, 'my own hook', []), ['my own hook', ...team]);
  assert.deepEqual(ec.setHooks(team, 'Test hook 1', ['Test hook 1']), team, 'a used hook entered on purpose is still the first');
  assert.deepEqual(ec.setHooks(team, '   ', []), [], 'blank: auto-generate');
});

test('Make Edits: Variations is each set\'s number of videos, with the window\'s hooks; one set per concept, under a lock', () => {
  const routes = read('src', 'routes', 'aiCloud.js');
  const make = routes.slice(routes.indexOf("router.post('/product-make'"), routes.indexOf('// ---------- v2.7.4: the Make Edits window'));
  assert.match(make, /const videos = fromWindow \? choice\.variations : myAds\.VIDEOS_EACH;/);
  assert.match(make, /videos, usedHooks: fromWindow \? used\.get\(String\(it\.concept\.id\)\)\.hooks : null/);
  assert.match(make, /made\.push\(\{ \.\.\.row, status: 'queued', job_id: job\.id, videos \}\)/, 'the toast counts the edits');
  assert.ok(make.indexOf('if (problems.length) return res.status(400)') < make.indexOf('createProductJob({'), 'a bad variations number queues nothing');
  const job = routes.slice(routes.indexOf('async function createProductJob('), routes.indexOf('async function insertUnlessBusy('));
  assert.match(job, /if \(usedHooks\) brief\.team_concepts\[0\]\.hooks = editChoices\.setHooks\(brief\.team_concepts\[0\]\.hooks, hook, usedHooks\);/);
  assert.ok(job.indexOf('editChoices.setHooks(') < job.indexOf('cloud.withHook('));
  assert.match(job, /const count = videos \|\| cloud\.videosFor\(/);
  assert.match(job, /videos: count,/);
  assert.match(job, /return insertUnlessBusy\(\{ dropId, productCode, assetId: concept\.id \}/, 'a second press finds the set queued already');
  assert.match(routes, /max_variations: editChoices\.MAX_VARIATIONS/);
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
function dropReferenceHtml(s) { return '<example ' + s.reference_link + '>'; }
${read('public', 'production.js')}
this.api = { prodMake, prodMakeCardHtml, prodMakeBulkHtml, prodMakeHookFlags, prodMakeFootHtml, prodMakeBulkOptions, prodMakeDefaultSong, prodMakeSongFrom, prodMakeSongValue,
  prodMakeSongTip, prodMakeChoices, prodMakeSplit, prodMakeSrc, prodMakePlayable, prodMakeEditCount, prodMakeNames };
`, ctx);
const ui = ctx.api;
const concept = (over = {}) => ({
  asset_id: 5, concept_name: 'Rug Drop', status: 'ready', clips: 10, row_clips: 9, ads: 2, hooks: ['white or black? 👀', 'fit check ✅'], used_hooks: ['fit check ✅'],
  suggested_hook: 'white or black? 👀', all_hooks_used: false, folder_songs: [], template: null, format: 'rug drop', format_label: 'Rug Drop',
  songs: ec.songsFor('rug drop', []), slot: { source: 'proven', reference_link: 'https://example.com/ad' }, ...over,
});
const line = (over = {}) => ({ hook: 'white or black? 👀', from: 'next', song: { kind: 'example' }, variations: 1, writing: false, ...over });
const html = (c = concept(), l = line()) => ui.prodMakeCardHtml(c, l);

test('a card: example ad, Proven, clips found (as the table counts), ads made, Footage ready | hook, Generate, music, ▶, Variations', () => {
  const h = html();
  assert.match(h, /<example https:\/\/example\.com\/ad>/, 'the example ad, played as in the table');
  assert.match(h, /<b title="Rug Drop">Rug Drop<\/b><span class="cpd-mk-src proven">Proven<\/span>/);
  assert.match(h, /9 clips found/);
  assert.match(h, /2 existing ads/);
  assert.match(h, /Footage ready/);
  assert.match(h, /<label for="cpd-mk-hook-5">On-screen hook<\/label>/);
  assert.match(h, /placeholder="Enter a hook or leave blank to auto-generate"[^>]*>white or black\? 👀<\/textarea>/, 'v2.7.8: a box that takes line breaks');
  assert.match(h, /maxlength="150"/);
  assert.match(h, /class="cpd-mk-list-btn"[^>]*title="Pick one of this concept's Concept Dev hooks"/);
  assert.match(h, /Generate<\/button>/);
  assert.match(h, /<option value="example" selected>Use example ad song \(timed cuts\)<\/option>/);
  assert.match(h, /cpd-mk-play"[^>]*disabled title="The video maker adds this song when it makes the edit"/, 'nothing to play: the video maker adds it');
  assert.match(h, /<select id="cpd-mk-var-5" class="cpd-mk-var"[^>]*><option value="1" selected>1<\/option><option value="2">2<\/option><option value="3">3<\/option><option value="4">4<\/option><option value="5">5<\/option><\/select>/);
  assert.doesNotMatch(h, /Same song for all|Text on screen|The next Concept Dev hook not used yet/, 'no repeated buttons or explanations under each box');
  const other = html(concept({ ads: 0, hooks: [], slot: { source: 'new' } }), line({ hook: '' }));
  assert.match(other, /No ads yet/);
  assert.match(other, /<span class="cpd-mk-src">New<\/span>/);
  assert.match(other, /class="cpd-mk-nothumb" title="No example ad yet"/);
  assert.doesNotMatch(other, /cpd-mk-list-btn/, 'no Concept Dev hooks: no list');
  assert.match(html(concept(), line({ variations: 3 })), /<option value="3" selected>3<\/option>/);
});

test('the Concept Dev hooks list: each hook, used ones marked; picking one is a choice of the person\'s own', () => {
  ui.prodMake.menu = 5;
  const h = html();
  ui.prodMake.menu = null;
  assert.match(h, /<div class="cpd-mk-menu" role="listbox"/);
  assert.match(h, /onclick="prodMakeUseHook\(5, 0\)"><span>white or black\? 👀<\/span><\/button>/);
  assert.match(h, /onclick="prodMakeUseHook\(5, 1\)"><span>fit check ✅<\/span><span class="cpd-mk-flag warn">Used before<\/span>/);
  assert.doesNotMatch(html(), /cpd-mk-menu"/, 'closed until ▾ is pressed');
  const js = read('public', 'production.js');
  assert.match(js.slice(js.indexOf('function prodMakeUseHook('), js.indexOf('async function prodMakeWriteOne(')), /line\.from = 'dev';/);
});

test('music: their own song first (v2.7.6), then the example ad song, folder songs, proven songs for the type, others; a warning when a template won\'t get its song', () => {
  const h = html(concept({ folder_songs: [{ path: `${FOLDER}/track.mp3`, name: 'track.mp3' }] }), line({ song: { kind: 'library', id: 4 } }));
  assert.match(h, /<select id="cpd-mk-song-5"[^>]*><option value="upload">Upload your own song<\/option><option value="example">Use example ad song \(timed cuts\)<\/option><optgroup label="In the footage folder"><option value="folder:[^"]*track\.mp3">track\.mp3<\/option><\/optgroup><optgroup label="Proven for Rug Drop \(most used first\)">/);
  assert.match(h, /<optgroup label="Other songs from past ads">/);
  assert.doesNotMatch(h, /optgroup label="Your own"/, 'not at the bottom any more');
  assert.match(h, /<option value="library:4" selected>/);
  assert.match(h, /class="cpd-mk-play"[^>]*title="Listen"/);
  assert.doesNotMatch(h, /Cuts may not match/, 'not an edit template');
  const tpl = concept({ template: { name: 'Rug Drop' } });
  assert.doesNotMatch(html(tpl, line()), /Cuts may not match/, 'its own example ad song');
  assert.match(html(tpl, line({ song: { kind: 'library', id: 4 } })), /<span class="cpd-mk-flag warn" title="Rug Drop is edited like its example ad, and the cuts are timed to that ad's song\. Another song may not line up as well\.">⚠ Cuts may not match<\/span>/);
  assert.equal(ui.prodMakeSongTip(tpl, { kind: 'example' }), "The example ad's own song. The cuts are timed to it.");
  assert.equal(ui.prodMakeSongTip(concept(), { kind: 'example' }), "A song from this concept's example ads, else a proven Rug Drop song. The cuts are timed to its beat.");
  const up = html(concept(), line({ song: { kind: 'upload', name: 'mine.mp3', path: `${MUSIC}/mine.mp3`, url: 'blob:x' } }));
  assert.match(up, /<option value="upload" selected>Your song: mine\.mp3<\/option>/);
  assert.match(up, /✓ mine\.mp3<\/span><label class="cpd-mk-link">Change<input id="cpd-mk-file-5" type="file"/);
  assert.match(html(tpl, line({ song: { kind: 'upload', name: 'mine.mp3', path: `${MUSIC}/mine.mp3`, url: 'blob:x' } })), /Cuts may not match/, 'their own song on a template');
  // no file yet: a button and a drop area, and the example ad's song meanwhile (so no template warning, and nothing to play)
  const none = html(tpl, line({ song: { kind: 'upload' } }));
  assert.match(none, /<div class="cpd-mk-upl cpd-mk-drop"><label class="btn cpd-mk-upbtn"><svg class="ic" aria-hidden="true"><use href="#i-music"><\/use><\/svg>Choose song file<input id="cpd-mk-file-5" type="file"[^>]*><\/label><span class="cpd-mk-upnote">or drop it here · until then, the example ad's song<\/span><\/div>/);
  assert.doesNotMatch(none, /Cuts may not match/);
  assert.match(none, /class="cpd-mk-play"[^>]*disabled title="Add a song file to listen to it"/);
  assert.match(none, /title="Choose or drop a song file\. Until you add one, the example ad's song is used\."/);
  assert.match(html(concept(), line({ song: { kind: 'upload', name: 'big.wav', error: 'big.wav is over 60 MB.' } })), /cpd-mk-drop[\s\S]*<span class="cpd-mk-err" title="big\.wav is over 60 MB\.">big\.wav is over 60 MB\.<\/span>/, 'a failed upload: try again, the example song meanwhile');
  assert.match(html(concept(), line({ song: { kind: 'upload', name: 'mine.mp3', uploading: true } })), /Uploading mine\.mp3…/);
  assert.match(html(concept(), line()), /<div class="cpd-mk-card" data-asset="5" ondragover="prodMakeDragOver\(event\)" ondragleave="prodMakeDragLeave\(event\)" ondrop="prodMakeDrop\(event, 5\)">/, 'the card takes a dropped song file');
});

test('a song file dropped on a card is uploaded as its song; Bulk settings takes one too; a stray drop never leaves the page', () => {
  const js = read('public', 'production.js');
  const drop = js.slice(js.indexOf('function prodMakeDrop('), js.indexOf('function prodMakeNoDrop('));
  assert.match(drop, /if \(!file \|\| prodMake\.sending \|\| \(id && !prodMake\.lines\.get\(id\)\)\) return;\n  prodMakeUpload\(id, file\);/);
  assert.match(js, /const prodMakeHasFile = \(e\) => Array\.from\(\(e\.dataTransfer && e\.dataTransfer\.types\) \|\| \[\]\)\.includes\('Files'\);/, 'only files: typing and text drags are left alone');
  assert.match(js, /function prodMakeNoDrop\(e\) \{\n  if \(prodMakeHasFile\(e\)\) e\.preventDefault\(\);/);
  assert.match(read('public', 'index.html'), /class="modal cpd-make-modal"[^>]*ondragover="prodMakeNoDrop\(event\)" ondrop="prodMakeNoDrop\(event\)"/);
  ui.prodMake.plan = { concepts: [concept()] };
  ui.prodMake.bulk = { kind: 'upload' };
  assert.match(ui.prodMakeBulkHtml(), /<div class="cpd-mk-bulk-music" ondragover="prodMakeDragOver\(event\)" ondragleave="prodMakeDragLeave\(event\)" ondrop="prodMakeDrop\(event, 0\)">[\s\S]*Choose song file<input id="cpd-mk-file-0"/);
});

test('to start: a song in the footage folder (put there for it, as before), else "Upload your own song" (v2.7.6); menu values round-trip', () => {
  assert.deepEqual({ ...ui.prodMakeDefaultSong(concept()) }, { kind: 'upload' });
  assert.deepEqual({ ...ui.prodMakeDefaultSong(concept({ folder_songs: [{ path: `${FOLDER}/a.mp3`, name: 'a.mp3' }, { path: `${FOLDER}/b.mp3`, name: 'b.mp3' }] })) }, { kind: 'folder', path: `${FOLDER}/a.mp3` });
  for (const v of ['example', 'library:7', `folder:${FOLDER}/a.mp3`]) assert.equal(ui.prodMakeSongValue(ui.prodMakeSongFrom(v)), v);
  const uploaded = { kind: 'upload', path: `${MUSIC}/x.mp3`, name: 'x.mp3' };
  assert.equal(ui.prodMakeSongFrom('upload', uploaded), uploaded, 'choosing Upload again keeps the one uploaded');
  assert.deepEqual({ ...ui.prodMakeSongFrom('upload', { kind: 'example' }) }, { kind: 'upload' });
  assert.equal(ui.prodMakeSrc(concept(), { kind: 'example' }), null);
  assert.equal(ui.prodMakePlayable(concept(), { kind: 'example' }), false);
  assert.equal(ui.prodMakeSrc(concept(), { kind: 'folder', path: `${FOLDER}/a b.mp3` }), `/api/ai-cloud/song-preview?path=${encodeURIComponent(`${FOLDER}/a b.mp3`)}`);
  assert.equal(ui.prodMakeSrc(concept(), { kind: 'library', id: 2 }), '/api/ai-cloud/library-song/2');
});

test('hook flags: used on an ad already, too long, being written; nothing for a fresh hook or a blank one', () => {
  assert.match(ui.prodMakeHookFlags(concept(), line({ hook: 'Fit  check ✅' })), /Used before/);
  assert.match(ui.prodMakeHookFlags(concept(), line({ hook: 'x'.repeat(46) })), /title="Under 45 characters reads best on screen">Long</);
  assert.equal(ui.prodMakeHookFlags(concept(), line({ hook: 'pov: you found the one' })), '');
  assert.equal(ui.prodMakeHookFlags(concept(), line({ hook: '' })), '');
  assert.match(ui.prodMakeHookFlags(concept(), line({ writing: true })), /Writing…/);
});

test('Bulk settings\' music: their own song first (v2.7.6), the example ad song, then every library song most used first', () => {
  ui.prodMake.plan = { concepts: [concept()] };
  ui.prodMake.bulk = { kind: 'library', id: 2 };
  const opts = ui.prodMakeBulkOptions();
  assert.match(opts, /^<option value="upload">Upload your own song<\/option><option value="example">Use example ad song \(timed cuts\)<\/option><optgroup label="Songs from past ads \(most used first\)"><option value="library:1">Song 1 · 119 bpm · 19s · used in 8 ads/);
  assert.match(opts, /<option value="library:2" selected>/);
  ui.prodMake.bulk = { kind: 'upload', name: 'ours.mp3', path: `${MUSIC}/ours.mp3` };
  assert.match(ui.prodMakeBulkOptions(), /^<option value="upload" selected>Your song: ours\.mp3<\/option>/);
  ui.prodMake.bulk = { kind: 'upload' };
});

test('the footer: the edits add up the variations, "Make N Edits", off while a hook is written or a song uploads', () => {
  const a = concept({ asset_id: 1 });
  const b = concept({ asset_id: 2 });
  const c = concept({ asset_id: 3 });
  ui.prodMake.lines.clear();
  [a, b, c].forEach((x) => ui.prodMake.lines.set(x.asset_id, line()));
  assert.equal(ui.prodMakeEditCount([a, b, c]), 3, 'Rug Drop 1 + Concrete Drop 1 + In the Wild 1');
  let f = ui.prodMakeFootHtml([a, b, c]);
  assert.match(f, /Existing ads will be retained\. Edits will run in the background and you can leave this page\./);
  assert.match(f, /<b>3 new edits<\/b><span>Across 3 concepts<\/span>/);
  assert.match(f, /id="cpd-mk-go" onclick="prodMakeGo\(\)">[\s\S]*Make 3 Edits<\/button>/);
  ui.prodMake.lines.get(1).variations = 3;
  f = ui.prodMakeFootHtml([a, b, c]);
  assert.match(f, /Make 5 Edits/, 'Rug Drop up to 3: five');
  assert.match(f, /5 new edits/);
  assert.match(ui.prodMakeFootHtml([a]), /<b>3 new edits<\/b><span>Across 1 concept<\/span>/);
  ui.prodMake.lines.get(1).variations = 1;
  assert.match(ui.prodMakeFootHtml([a]), /Make 1 Edit<\/button>/);
  ui.prodMake.lines.get(2).writing = true;
  assert.match(ui.prodMakeFootHtml([a, b]), /id="cpd-mk-go" onclick="prodMakeGo\(\)" disabled title="Waiting for a hook or a song upload to finish"/);
  ui.prodMake.lines.get(2).writing = false;
  ui.prodMake.lines.get(2).song = { kind: 'upload', uploading: true };
  assert.match(ui.prodMakeFootHtml([a, b]), /cpd-mk-go[^>]*disabled/);
  ui.prodMake.lines.get(2).song = { kind: 'upload' };
  assert.doesNotMatch(ui.prodMakeFootHtml([a, b]), /cpd-mk-go[^>]*disabled/, 'no song file yet: the example ad\'s song, nothing to wait for');
  assert.match(ui.prodMakeFootHtml([]), /cpd-mk-go[^>]*disabled/);
  assert.doesNotMatch(ui.prodMakeFootHtml([]), /new edit/);
});

test('what\'s sent: each concept\'s hook, song (only kind, path or id) and variations', () => {
  ui.prodMake.lines.clear();
  ui.prodMake.lines.set(5, line({ hook: '  white  or black? ', variations: 3 }));
  ui.prodMake.lines.set(6, line({ song: { kind: 'library', id: 2 } }));
  ui.prodMake.lines.set(7, line({ hook: '', song: { kind: 'upload', path: `${MUSIC}/a.mp3`, name: 'a.mp3', url: 'blob:x' } }));
  ui.prodMake.lines.set(8, line({ song: { kind: 'folder', path: `${FOLDER}/track.mp3` } }));
  ui.prodMake.lines.set(9, line({ song: { kind: 'upload' } }));
  ui.prodMake.lines.set(10, line({ song: { kind: 'upload', name: 'big.wav', error: 'too big' } }));
  const look = { color: '#FFFFFF', size: 'normal' }; // v2.7.9: White, M when the line has none
  assert.deepEqual(JSON.parse(JSON.stringify(ui.prodMakeChoices())), {
    5: { hook: 'white or black?', song: { kind: 'example' }, variations: 3, ...look },
    6: { hook: 'white or black? 👀', song: { kind: 'library', id: 2 }, variations: 1, ...look },
    7: { hook: '', song: { kind: 'upload', path: `${MUSIC}/a.mp3` }, variations: 1, ...look },
    8: { hook: 'white or black? 👀', song: { kind: 'folder', path: `${FOLDER}/track.mp3` }, variations: 1, ...look },
    9: { hook: 'white or black? 👀', song: { kind: 'example' }, variations: 1, ...look },
    10: { hook: 'white or black? 👀', song: { kind: 'example' }, variations: 1, ...look },
  });
  ui.prodMake.lines.clear();
  const split = ui.prodMakeSplit({ concepts: [concept(), concept({ asset_id: 6, status: 'busy' }), concept({ asset_id: 7, clips: 0 })] });
  assert.deepEqual([split.go.map((x) => x.asset_id), split.skip.map((x) => x.asset_id)].map((x) => [...x]), [[5], [6, 7]]);
  assert.equal(ui.prodMakeNames(['Rug Drop', 'Concrete Drop', 'In the Wild']), 'Rug Drop, Concrete Drop and In the Wild');
});

test('page: the window\'s parts; Variations back to 1 each time; Generate all asks before replacing a hook someone entered', () => {
  const js = read('public', 'production.js');
  const open = js.slice(js.indexOf('async function prodMakeEdits()'), js.indexOf('function prodMakeClose()'));
  assert.match(open, /variations: 1, writing: false/);
  assert.match(open, /bulk: \{ kind: 'upload' \}/, 'Bulk settings start fresh too, on their own song');
  assert.match(open, /song: prodMakeDefaultSong\(c\)/);
  const all = js.slice(js.indexOf('async function prodMakeWriteAll()'), js.indexOf('function prodMakePick('));
  assert.match(all, /l\.from === 'typed' \|\| l\.from === 'dev'/, 'typed or picked: the person\'s own');
  assert.match(all, /confirmDialog\(`You entered the hook for \$\{prodMakeNames\(own\.map\(\(c\) => c\.concept_name\)\)\}\. Replace \$\{it\} with a generated one too\?`, \{ okLabel: `Replace \$\{it\}`, cancelLabel: `Keep \$\{it\}` \}\)/);
  assert.match(all, /if \(!replace\) targets = targets\.filter\(\(c\) => !own\.includes\(c\)\);/);
  assert.match(all, /\n  await next\(\);\n/, 'v2.7.6: one at a time, each seeing the hooks just written');
  assert.doesNotMatch(all, /Promise\.all/);
  const apply = js.slice(js.indexOf('function prodMakeApplyAll()'), js.indexOf('function prodMakeUpload('));
  assert.match(apply, /: \{ kind: 'example' \}/, 'the example ad song is each concept\'s own');
  const go = js.slice(js.indexOf('async function prodMakeGo()'), js.indexOf('// Retry: the one set'));
  assert.match(go, /if \(!go\.length \|\| prodMake\.sending \|\| prodState\.making\) return;/, 'one press');
  assert.match(go, /\$\{prodPlural\(edits, 'edit'\)\} queued for \$\{prodPlural\(out\.made\.length, 'concept'\)\}\./);
  assert.match(js, /\['confirm-modal', 'ex-modal', 'ad-preview-modal'\]\.some/, 'Escape closes a window on top first');
  const page = read('public', 'index.html');
  for (const id of ['cpd-make-count', 'cpd-make-product', 'cpd-make-bulk', 'cpd-make-body', 'cpd-make-foot']) assert.ok(page.includes(`id="${id}"`), id);
  assert.match(page, /class="modal cpd-make-modal" role="dialog" aria-modal="true" aria-labelledby="cpd-make-title" onclick="prodMakeOutside\(event\)"/);
  const css = read('public', 'production.css');
  assert.match(css, /#cpd-make-modal\.modal-backdrop\{z-index:99;\}/, 'under the example ad and question windows it opens');
  assert.match(css, /\.modal\.cpd-make-modal\{width:1160px;/, 'v2.7.8: wider for the preview column');
  assert.match(css, /\.cpd-mk-body\{flex:1;min-height:0;overflow-y:auto;/, 'the cards scroll');
  assert.match(css, /\.cpd-mk-footer\{flex:none;/, 'the footer stays');
  assert.match(css, /\.cpd-make-modal \.btn\.cpd-mk-go\{background:var\(--accent\);/, 'purple');
  const app = read('public', 'app.js');
  assert.match(app, /cancelBtn\.textContent = \(opts && opts\.cancelLabel\) \|\| 'Cancel';/);
  assert.match(app, /const cleanup = \(result\) => \{\n {6}cancelBtn\.textContent = 'Cancel';/, 'back to Cancel for everyone else');
});
