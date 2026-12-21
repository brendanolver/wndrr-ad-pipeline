'use strict';
// v3.0.7 (WNDRR, 21 Dec 2026): a creator's Genre and Avatar, several tags of each, typed on the profile (Enter or a comma adds one) or picked
// from ones already used. The spreadsheet import fills them from Genre and Avatar columns ("influencer/content" is two tags) instead of the
// Notes, and lines like "GENRE: UGC" already in Notes move into them once, on the first boot (WNDRR chose that). The database test is in
// ugcDb.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const tags = require('../src/lib/ugc/creatorTags');
const store = require('../src/lib/ugc/store');
const creatorImport = require('../src/lib/ugc/creatorImport');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const ugc = read('public', 'ugc.js');
const css = read('public', 'ugc.css');

test('a sheet cell or old notes line splits into tags; the same tag twice is kept once, as first written', () => {
  assert.deepEqual(tags.splitSheetTags('influencer/content'), ['influencer', 'content']);
  assert.deepEqual(tags.splitSheetTags(' UGC, lifestyle ; DJ | Fitness '), ['UGC', 'lifestyle', 'DJ', 'Fitness']);
  assert.deepEqual(tags.splitSheetTags(''), []);
  assert.deepEqual(tags.uniqueTags(['UGC', 'ugc', ' Lifestyle  blog ', '', 'UGC']), ['UGC', 'Lifestyle blog']);
});

test('moving notes: GENRE and AVATAR lines become tags, every other line stays as it was', () => {
  const r = tags.fromNotes('GENRE: influencer/content\nAVATAR: DJ\nCOMMENTS: $550/Reel', { genres: [], avatars: [] });
  assert.deepEqual(r.genres, ['influencer', 'content']);
  assert.deepEqual(r.avatars, ['DJ']);
  assert.equal(r.notes, 'COMMENTS: $550/Reel');
  assert.deepEqual(r.moved, ['genres', 'avatars']);
  const only = tags.fromNotes('GENRE: UGC\nAVATAR: DJ');
  assert.equal(only.notes, null, 'nothing left: Notes empty');
  const kept = tags.fromNotes('Loves linen\nGenre: UGC\n\nDate Sent: 3 Dec', { genres: [] });
  assert.equal(kept.notes, 'Loves linen\n\nDate Sent: 3 Dec');
});

test("moving notes never overwrites: a creator who already has a Genre keeps the line; an empty or too-long value stays too", () => {
  const has = tags.fromNotes('GENRE: UGC\nAVATAR: DJ', { genres: ['Fitness'], avatars: [] });
  assert.deepEqual(has.genres, ['Fitness']);
  assert.deepEqual(has.avatars, ['DJ']);
  assert.equal(has.notes, 'GENRE: UGC');
  assert.deepEqual(has.moved, ['avatars']);
  const empty = tags.fromNotes('GENRE:\nAVATAR: ' + 'x'.repeat(41));
  assert.deepEqual(empty.moved, []);
  assert.equal(empty.notes, 'GENRE:\nAVATAR: ' + 'x'.repeat(41), 'unchanged, word for word');
  assert.equal(tags.fromNotes(null).notes, null);
  const two = tags.fromNotes('GENRE: UGC\nGENRE: ugc/Lifestyle');
  assert.deepEqual(two.genres, ['UGC', 'Lifestyle'], 'two lines of one field join, without repeats');
});

test('saving: tags come as a list or one per line, are tidied and deduped; too long or too many is refused; empty clears', () => {
  assert.deepEqual(store.validateCreator({ name: 'A', genres: 'UGC\n influencer \nugc', avatars: ['DJ'] }).genres, ['UGC', 'influencer']);
  assert.deepEqual(store.validateCreator({ name: 'A', genres: '' }).genres, []);
  assert.deepEqual(store.validateCreator({ name: 'A', avatars: null }).avatars, []);
  assert.throws(() => store.validateCreator({ name: 'A', genres: 'x'.repeat(41) }), /Genre: .* too long \(40 characters at most\)/);
  assert.throws(() => store.validateCreator({ name: 'A', avatars: Array.from({ length: 21 }, (_, i) => `a${i}`) }), /Avatar: 20 at most/);
  assert.equal(store.validateCreator({ name: 'A' }).genres, undefined, 'left out, left alone');
});

test('the import reads Genre and Avatar columns into the tags; Comments and the rest stay in Notes', () => {
  const cols = creatorImport.mapColumns(['Name', 'Email', 'Handle', 'GENRE', 'AVATAR', 'COMMENTS', 'Date Sent']);
  assert.deepEqual(cols.map((c) => c.field), ['name', 'email', 'instagram_handle', 'genres', 'avatars', null, null]);
  const { input } = creatorImport.rowToCreator(['Robin Test', 'robin@example.com', 'robintest', 'influencer/content', 'DJ', 'Great energy', '3 Dec'], cols, { defaultStatus: 'active' });
  assert.deepEqual(input.genres, ['influencer', 'content']);
  assert.deepEqual(input.avatars, ['DJ']);
  assert.equal(input.notes, 'COMMENTS: Great energy\nDate Sent: 3 Dec');
  assert.deepEqual(store.validateCreator(input).genres, ['influencer', 'content']);
});

test('the profile: Genre (two columns) and Avatar after the socials, as tag boxes with suggestions, a hidden list and Enter that adds', () => {
  const form = ugc.slice(ugc.indexOf('<form data-form="creator"'), ugc.indexOf('</form>', ugc.indexOf('<form data-form="creator"')));
  assert.match(form, /TikTok<input[\s\S]*?\$\{tagField\('genres', \(c && c\.genres\) \|\| \[\], 'ugc-span2'\)\}\s*\$\{tagField\('avatars', \(c && c\.avatars\) \|\| \[\]\)\}\s*<label class="ux-field">UGC video rate/);
  assert.match(ugc, /<input type="hidden" name="\$\{field\}" value="\$\{esc\(tags\.join\('\\n'\)\)\}">/);
  assert.match(ugc, /list="ugc-\$\{field\}-list" placeholder="\$\{f\.placeholder\}" maxlength="40"/);
  assert.match(ugc, /if \(e\.key === 'Enter' \|\| e\.key === ','\) \{ e\.preventDefault\(\); addTypedTags\(wrap\); return; \}/);
  assert.match(ugc, /if \(form\.dataset\.form === 'creator'\) form\.querySelectorAll\('\[data-tags\]'\)\.forEach\(addTypedTags\);\s*const data = formData\(form\);/, 'typed but not yet added is kept on Save');
  assert.match(ugc, /el\.addEventListener\('keydown', onTagKey\);/);
  assert.match(ugc, /S\.tagOptions = await call\('\/creator-tags'\)/);
  assert.match(ugc, /\(c\.genres \|\| \[\]\)\.length \? `<div class="ugc-muted">\$\{esc\(c\.genres\.join\(' · '\)\)\}<\/div>` : ''/, 'the creators list shows genres');
  assert.match(ugc, /have\.forEach\(\(el, t\) => \{ if \(!tags\.includes\(t\)\) el\.remove\(\); \}\);/, 'only changed tags are redrawn, so a clicked × survives the blur that adds typed text');
  assert.match(ugc, /if \(t\.value\.includes\(','\)\) \{/, 'a comma typed or pasted adds what is before it');
  assert.match(css, /\.ugc-tags\{display:flex;flex-wrap:wrap;/);
  assert.match(css, /\.ugc-tags:focus-within\{/);
});

test('the one-time move runs once at boot, guarded by its marker, and a failure never stops the app starting', () => {
  const dbSrc = read('src', 'db.js');
  assert.match(dbSrc, /try \{\s*const r = await require\('\.\/lib\/ugc\/creatorTags'\)\.moveFromNotesOnce\(pool\);[\s\S]*?\} catch \(err\) \{\s*console\.error/);
  assert.equal(tags.MOVE_KEY, 'ugc-genre-avatar-from-notes-v1');
  const sql = read('db', 'ugc.sql');
  assert.match(sql, /ALTER TABLE ugc_creators ADD COLUMN IF NOT EXISTS genres TEXT\[\] NOT NULL DEFAULT '\{\}';/);
  assert.match(sql, /ALTER TABLE ugc_creators ADD COLUMN IF NOT EXISTS avatars TEXT\[\] NOT NULL DEFAULT '\{\}';/);
});
