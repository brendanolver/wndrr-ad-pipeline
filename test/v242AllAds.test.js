// v2.4.2 (WNDRR, 9 Dec 2026: "myself and max can also see the make ads button ... it will just make ads for any of the drop that has footage"):
// Make all ads = every video concept on the drop with footage in FOOTAGE IN, whoever it's assigned to (users.makes_all_ads).
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const my = require('../src/lib/myAds');
const cloud = require('../src/lib/aiCloud');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const fakeDb = (row) => ({ query: async () => ({ rows: row ? [row] : [] }) });

test('who the button is for: Make all ads wins over an Assigned To name; nothing set = nothing', async () => {
  assert.deepEqual(await my.whoOf(fakeDb({ assignee_name: 'Shez', makes_all_ads: false }), 1), { assignee: 'Shez', all: false });
  assert.deepEqual(await my.whoOf(fakeDb({ assignee_name: null, makes_all_ads: true }), 1), { assignee: null, all: true });
  assert.deepEqual(await my.whoOf(fakeDb(null), 1), { assignee: null, all: false });
  assert.equal(await my.assigneeOf(fakeDb({ assignee_name: 'Mark', makes_all_ads: true }), 1), 'Mark');
});

test('one listing of the drop folder gives each concept its own videos and songs (any depth, any capitals)', () => {
  const root = '/WNDRR/AI ADS BUILDER/1. FOOTAGE IN/DECEMBER DROP 1';
  const e = (p, tag = 'file') => ({ '.tag': tag, name: p.split('/').pop(), path_display: `${root}/${p}`, path_lower: `${root}/${p}`.toLowerCase() });
  const entries = [
    e('STREAM PANEL BOX FIT TEE', 'folder'), e('STREAM PANEL BOX FIT TEE/CONCRETE DROP', 'folder'),
    e('STREAM PANEL BOX FIT TEE/CONCRETE DROP/take 1.mov'), e('STREAM PANEL BOX FIT TEE/CONCRETE DROP/day 2/take 2.MP4'),
    e('STREAM PANEL BOX FIT TEE/CONCRETE DROP/song.mp3'), e('STREAM PANEL BOX FIT TEE/CONCRETE DROP/.DS_Store'),
    e('STREAM PANEL BOX FIT TEE/CONCRETE DROP 2/other.mov'), // a folder whose name only starts the same isn't this one
    e('WHOLE DROP/UNBOXING/unbox.mov'),
  ];
  const files = { videoFile: cloud.VIDEO_FILE, songFile: cloud.SONG_FILE };
  const f = my.footageIn(entries, `${root}/Stream Panel Box Fit Tee/CONCRETE DROP`, files);
  assert.equal(f.videos, 2);
  assert.deepEqual(f.songs.map((s) => s.name), ['song.mp3']);
  assert.equal(my.footageIn(entries, `${root}/WHOLE DROP/UNBOXING/`, files).videos, 1);
  assert.equal(my.footageIn(entries, `${root}/RACING CLUB BASE FIT TEE/CONCRETE DROP`, files).videos, 0);
  assert.equal(my.footageIn([], `${root}/X`, files).videos, 0);
});

test('switched on once for Lucy and Max (by first name), with its own lock', () => {
  assert.deepEqual(my.ALL_ADS_FIRST_NAMES, ['lucy', 'max']);
  assert.equal(my.ALL_ADS_CHANGE_KEY, 'make-all-ads-2026-12-09');
  assert.equal(my.ALL_ADS_LOCK_KEY, 815012);
  assert.notEqual(my.ALL_ADS_LOCK_KEY, my.LOCK_KEY);
  assert.match(read('src/server.js'), /require\('\.\/lib\/myAds'\)\.turnOnAllAds\(pool\)/);
});

test('Make all ads: the column, the Users setting, the routes and the button', () => {
  assert.match(read('db/schema.sql'), /ALTER TABLE users ADD COLUMN IF NOT EXISTS makes_all_ads BOOLEAN NOT NULL DEFAULT false;/);
  const users = read('src/routes/users.js');
  assert.match(users, /assignee_name, makes_all_ads FROM users WHERE active = true/);
  assert.match(users, /typeof makesAllAds !== 'boolean'/);
  assert.match(users, /UPDATE users SET makes_all_ads = \$1/);
  const route = read('src/routes/aiCloud.js');
  assert.match(route, /\$2::text IS NULL OR/);
  assert.match(route, /assignee == null \|\|/);
  assert.match(route, /myConcepts\(dropId, who\.all \? null : who\.assignee\)/);
  assert.match(route, /client\.listFolder\(root, \{ recursive: true \}\)/);
  const html = read('public/index.html');
  assert.match(html, /id="user-access-all-ads"/);
  const app = read('public/app.js');
  assert.match(app, /makes_all_ads: makesAllAds/);
  assert.match(app, /· all ads/);
  const dc = read('public/dropCreatives.js');
  assert.match(dc, /btn\.textContent = r\.all \? 'Make all ads' : 'Make my ads'/);
  assert.match(dc, /class="mine-empty"/);
});

test('Edit User: a refused save answers 400 without releasing the database connection twice (that stopped the app)', () => {
  const users = read('src/routes/users.js');
  const handler = users.slice(users.indexOf("router.patch('/:id/access'"), users.indexOf('// Admin-settable password reset'));
  assert.equal((handler.match(/client\.release\(\)/g) || []).length, 1);
  assert.match(handler, /finally \{\n\s+client\.release\(\);/);
});
