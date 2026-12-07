// v2.0.7: the cloud ads maker. Dropbox helpers, finding raw footage, where files go, the cloud token, and wiring.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const dbx = require('../src/lib/dropbox');
const cloud = require('../src/lib/aiCloud');
const ab = require('../src/lib/aiBuilder');
const { shootsInWeek } = require('../src/routes/aiCloud');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('Dropbox PKCE: the challenge is the SHA-256 of the verifier, and the link asks for offline access', () => {
  const { verifier, challenge } = dbx.pkcePair();
  assert.match(verifier, /^[A-Za-z0-9_-]{43,128}$/);
  assert.equal(challenge, crypto.createHash('sha256').update(verifier).digest('base64url'));
  const url = new URL(dbx.authorizeUrl('abc123def', challenge));
  assert.equal(url.origin, 'https://www.dropbox.com');
  assert.equal(url.searchParams.get('token_access_type'), 'offline');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(dbx.validAppKey('k3y9x2abcd'), true);
  ['', 'short', 'has space key', 'a/b/c/d/e/f', null].forEach((bad) => assert.equal(dbx.validAppKey(bad), false, String(bad)));
});

test('Dropbox paths: header JSON is ASCII, names are one plain folder, nothing escapes the WNDRR folder', () => {
  assert.equal(dbx.headerJson({ path: '/Café ✓' }), '{"path":"/Caf\\u00e9 \\u2713"}');
  assert.equal(dbx.safeName('  ../RUG / DROP: "v2"  '), 'RUG DROP v2');
  assert.equal(dbx.joinPath('/A/B/', 'C D', '/E'), '/A/B/C D/E');
  assert.equal(dbx.isInside('/WNDRR/AI ADS BUILDER/3. MUSIC/x.mp3', '/wndrr'), true);
  assert.equal(dbx.isInside('/WNDRR', '/WNDRR'), true);
  assert.equal(dbx.isInside('/WNDRR/../Other', '/WNDRR'), false);
  assert.equal(dbx.isInside('/WNDRR2/x', '/WNDRR'), false);
  assert.equal(dbx.isInside('WNDRR/x', '/WNDRR'), false);
});

test('the refresh token is sealed, and a changed SESSION_SECRET just means connecting again', () => {
  const before = process.env.SESSION_SECRET;
  process.env.SESSION_SECRET = 'test-secret-one';
  const sealed = dbx.seal('refresh-token-value');
  assert.doesNotMatch(sealed, /refresh-token-value/);
  assert.equal(dbx.unseal(sealed), 'refresh-token-value');
  process.env.SESSION_SECRET = 'test-secret-two';
  assert.equal(dbx.unseal(sealed), null);
  assert.equal(dbx.unseal('garbage'), null);
  if (before === undefined) delete process.env.SESSION_SECRET; else process.env.SESSION_SECRET = before;
});

test('week folders and concept types', () => {
  assert.deepEqual(cloud.weekOf('2026 WK48'), { key: 202648, label: '2026 WK48' });
  assert.deepEqual(cloud.weekOf('2027 wk 3 extra'), { key: 202703, label: '2027 WK03' });
  assert.equal(cloud.weekOf('HAT GWP'), null);
  assert.equal(cloud.formatHint('Rug Drop'), 'rug drop');
  assert.equal(cloud.formatHint('Concrete Flatlay'), 'flat lay');
  assert.equal(cloud.formatHint('Concrete Drop'), 'flat lay');
  assert.equal(cloud.formatHint('In the Wild'), 'itw');
  assert.equal(cloud.formatHint('Styling'), 'styled');
  assert.equal(cloud.formatHint('Something New'), null);
  assert.equal(cloud.conceptScore('ITW', 'In the Wild'), 1);
  assert.equal(cloud.conceptScore('flat lay', 'Concrete Flatlay'), 1);
  assert.equal(cloud.conceptScore('mirror styled video', 'Styling'), 1);
  assert.equal(cloud.conceptScore('rug drop', 'Concrete Drop'), 0.5);
});

test('product words forgive typos and joined words, but not a different product', () => {
  assert.equal(cloud.productMatch('racng club base fit tee', 'RACING CLUB BASE FIT TEE').score, 1);
  assert.equal(cloud.productMatch('theme panel boxfit tee', 'THEME PANEL BOX FIT TEE').score, 1);
  assert.equal(cloud.productMatch('side pocket tee', 'SIDE POCKET HEAVY WEIGHT TEE').score, 1);
  const other = cloud.productMatch('theme panel boxfit tee', 'STREAM PANEL BOX FIT TEE');
  assert.equal(other.first, false, 'THEME is not STREAM');
});

// Folder names copied from the real RAW FOOTAGE folder.
const WEEK49 = { key: 202649, label: '2026 WK49' };
const WEEK48 = { key: 202648, label: '2026 WK48' };
const shoots = [
  { path: '/W/RAW/2026 WK49/DECEMBER INJ 2/rug drop - stream panel box fit tee', name: 'rug drop - stream panel box fit tee', week: WEEK49, parent: 'DECEMBER INJ 2' },
  { path: '/W/RAW/2026 WK49/DECEMBER INJ 2/mirror styled video - shodo stripe base fit tee', name: 'mirror styled video - shodo stripe base fit tee', week: WEEK49, parent: 'DECEMBER INJ 2' },
  { path: '/W/RAW/2026 WK49/HALO TRACKSHORTS/ITW - CAMO', name: 'ITW - CAMO', week: WEEK49, parent: 'HALO TRACKSHORTS' },
  { path: '/W/RAW/2026 WK48/ITW - stream panel box fit tee', name: 'ITW - stream panel box fit tee', week: WEEK48 },
  { path: '/W/RAW/2026 WK48/ITW - theme panel boxfit tee', name: 'ITW - theme panel boxfit tee', week: WEEK48 },
  { path: '/W/RAW/2026 WK48/rug drop - chop chop box fit tee', name: 'rug drop - chop chop box fit tee', week: WEEK48 },
];

test('each concept finds its own shoot for the product', () => {
  const pick = (product, concept) => cloud.rankFootage(shoots, product, concept).suggested;
  assert.equal(pick('STREAM PANEL BOX FIT TEE', 'Rug Drop'), shoots[0].path);
  assert.equal(pick('STREAM PANEL BOX FIT TEE', 'In the Wild'), shoots[3].path);
  assert.equal(pick('STREAM PANEL BOX FIT TEE', 'Styling'), null, 'no styled shoot for this product: no guess');
  assert.equal(pick('SHODO STRIPE BASE FIT TEE', 'Styling'), shoots[1].path);
  assert.equal(pick('HALO TRACKSHORTS CAMO', 'In the Wild'), shoots[2].path, 'the product can be named by the folder above');
  assert.equal(pick('RAIDER HEAVYWEIGHT TEE', 'Rug Drop'), null);
  const ranked = cloud.rankFootage(shoots, 'STREAM PANEL BOX FIT TEE', 'In the Wild').folders;
  assert.equal(ranked.find((f) => f.name === 'ITW - theme panel boxfit tee').product_match, false);
  assert.equal(ranked[0].label, shoots[3].name);
});

test('a week folder: shoots with videos, a drop folder holds shoots one level down, empty folders are skipped', () => {
  const week = { path_display: '/R/2026 WK49' };
  const folder = (p) => ({ '.tag': 'folder', name: p.split('/').pop(), path_display: p });
  const file = (p) => ({ '.tag': 'file', name: p.split('/').pop(), path_display: p });
  const entries = [
    folder('/R/2026 WK49/DECEMBER INJ 2'),
    folder('/R/2026 WK49/DECEMBER INJ 2/rug drop - side pocket tee'),
    file('/R/2026 WK49/DECEMBER INJ 2/rug drop - side pocket tee/IMG_1.MOV'),
    file('/R/2026 WK49/DECEMBER INJ 2/rug drop - side pocket tee/IMG_2.mov'),
    folder('/R/2026 WK49/DECEMBER INJ 2/empty shoot'),
    folder('/R/2026 WK49/ITW - CAMO'),
    folder('/R/2026 WK49/ITW - CAMO/A CAM'),
    file('/R/2026 WK49/ITW - CAMO/A CAM/clip.mp4'),
    file('/R/2026 WK49/ITW - CAMO/notes.txt'),
  ];
  const out = shootsInWeek(week, WEEK49, entries);
  assert.deepEqual(out.map((s) => [s.label, s.videos, s.parent]), [
    ['2026 WK49 › DECEMBER INJ 2 › rug drop - side pocket tee', 2, 'DECEMBER INJ 2'],
    ['2026 WK49 › ITW - CAMO', 1, null],
  ]);
});

test('where songs and finished ads go in Dropbox', () => {
  const base = '/KOH Industries/WNDRR';
  assert.equal(cloud.outputRoot(base, 'Stream Panel Box Fit Tee', 'Rug Drop'), '/KOH Industries/WNDRR/AI ADS BUILDER/2. ADS OUT/STREAM PANEL BOX FIT TEE/RUG DROP');
  assert.equal(cloud.musicPath(base, 'my song.mp3', new Date('2026-12-03T10:00:00Z')), '/KOH Industries/WNDRR/AI ADS BUILDER/3. MUSIC/2026-12-03 my song.mp3');
  assert.equal(cloud.paths(base).examples, '/KOH Industries/WNDRR/AI ADS BUILDER/EXAMPLES');
  ['song.mp3', 'Track.M4A', 'tiktok.mp4'].forEach((ok) => assert.equal(cloud.validMusicName(ok), true, ok));
  ['song', 'notes.txt', '.mp3', ''].forEach((bad) => assert.equal(cloud.validMusicName(bad), false, bad));
});

test('each drop gets Drop › Style › Concept folders in FOOTAGE IN and ADS OUT, and the ads land in the drop folder', () => {
  const base = '/KOH Industries/WNDRR';
  const f = cloud.conceptFolders(base, 'December Drop 2', 'Stream Panel Box Fit Tee', 'Rug Drop');
  assert.equal(f.footage, '/KOH Industries/WNDRR/AI ADS BUILDER/1. FOOTAGE IN/DECEMBER DROP 2/STREAM PANEL BOX FIT TEE/RUG DROP');
  assert.equal(f.out, '/KOH Industries/WNDRR/AI ADS BUILDER/2. ADS OUT/DECEMBER DROP 2/STREAM PANEL BOX FIT TEE/RUG DROP');
  assert.equal(cloud.outputRoot(base, 'Stream Panel Box Fit Tee', 'Rug Drop', 'December Drop 2'), f.out);
  assert.equal(cloud.shortLabel(base, f.footage), '1. FOOTAGE IN › DECEMBER DROP 2 › STREAM PANEL BOX FIT TEE › RUG DROP');
  // a slash in a name can't make an extra level
  assert.equal(cloud.conceptFolders(base, 'Drop 1/2', 'Tee', 'ITW').footage.split('/').length, f.footage.split('/').length);
  const list = cloud.dropFolderPaths(base, 'December Drop 2', [
    { name: 'Stream Panel Box Fit Tee', concepts: ['Rug Drop', 'In the Wild', 'rug drop'] },
    { name: 'Chop Chop Box Fit Tee', concepts: ['Rug Drop'] },
  ]);
  assert.equal(list.length, 6, 'three concept folders x two roots, the repeated "rug drop" once');
  assert.ok(list.includes(f.footage) && list.includes(f.out));
  assert.ok(list.every((p) => p.includes('/DECEMBER DROP 2/')));
  assert.ok(cloud.SONG_FILE.test('team pick.m4a') && cloud.SONG_FILE.test('x.MP3') && !cloud.SONG_FILE.test('clip.mov'));
});

test('an unnamed drop gets the name the page shows ("December Drop 2"); since v2.2.5 the folder follows the drop\'s name', () => {
  const { computeDropDisplayNames } = require('../src/routes/drops');
  const names = computeDropDisplayNames([
    { id: 7, name: null, launch_date: '2026-12-05' },
    { id: 9, name: null, launch_date: '2026-12-19' },
    { id: 8, name: 'Holiday Capsule', launch_date: '2026-12-10' },
  ]);
  assert.equal(names.get(9), 'December Drop 2');
  assert.equal(names.has(8), false, 'a named drop keeps its own name');
  const route = fs.readFileSync(path.join(__dirname, '../src/routes/aiCloud.js'), 'utf8');
  const fn = route.slice(route.indexOf('async function dropName('), route.indexOf('async function productNames('));
  assert.match(fn, /return require\('\.\.\/lib\/dropFolders'\)\.folderFor\(dropId\);/);
  const lib = fs.readFileSync(path.join(__dirname, '../src/lib/dropFolders.js'), 'utf8');
  assert.match(lib, /computeDropDisplayNames\(all\)/, 'an unnamed drop uses the shown name, never "UNNAMED"');
  assert.match(lib, /dropbox_folder IS NULL/, 'the first time, the shown name');
  assert.match(lib, /d\.upcoming && d\.dropbox_folder && folderKey\(d\.dropbox_folder\) !== folderKey\(d\.wanted\)/, 'an upcoming drop follows its name; a launched one keeps its folder');
  assert.match(fs.readFileSync(path.join(__dirname, '../db/schema.sql'), 'utf8'), /ALTER TABLE drops ADD COLUMN IF NOT EXISTS dropbox_folder VARCHAR\(255\);/);
});

test('the local test Dropbox makes folders, and only counts the new ones', async () => {
  const root = fs.mkdtempSync(path.join(require('os').tmpdir(), 'aic-'));
  const box = new dbx.LocalDropbox(root);
  assert.deepEqual(await box.createFolders(['/WNDRR/A/B/C', '/WNDRR/A/D']), { created: 2 });
  assert.deepEqual(await box.createFolders(['/WNDRR/A/B/C', '/WNDRR/A/E']), { created: 1 });
  assert.ok(fs.statSync(path.join(root, 'WNDRR/A/B/C')).isDirectory());
  fs.rmSync(root, { recursive: true, force: true });
});

test('the cloud video maker gets in only with a long VIDEO_WORKER_TOKEN', () => {
  const secret = 'x'.repeat(40);
  assert.equal(ab.isCloudToken(secret, secret), true);
  assert.equal(ab.isCloudToken('wrong', secret), false);
  assert.equal(ab.isCloudToken('', ''), false);
  assert.equal(ab.isCloudToken('short', 'short'), false, 'a short setting never lets anything in');
  assert.equal(ab.isCloudToken('anything', undefined), false);
});

test('wiring: routes, schema, Mac and cloud jobs kept apart, nothing talks to Meta', () => {
  const server = read('src/server.js');
  assert.match(server, /app\.use\('\/api\/ai-cloud', requireAuth, requireAnyModuleAccess\(\.\.\.AI_ADS_MODULES\), require\('\.\/routes\/aiCloud'\)\.router\);/); // v2.3.9
  const routes = read('src/routes/aiCloud.js');
  routes.split('\n').filter((l) => /^router\.\w+\(/.test(l)).forEach((l) => assert.match(l, /route\(async \(req/, l));
  assert.doesNotMatch(routes, /graph\.facebook\.com|metaAds|META_ACCESS_TOKEN/);
  const schema = read('db/schema.sql');
  assert.match(schema, /ALTER TABLE ai_builder_machines ADD COLUMN IF NOT EXISTS kind VARCHAR\(10\) NOT NULL DEFAULT 'mac';/);
  assert.match(schema, /ALTER TABLE ai_builder_jobs ADD COLUMN IF NOT EXISTS runner VARCHAR\(10\) NOT NULL DEFAULT 'mac';/);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS dropbox_connection \(/);
  const builder = read('src/routes/aiBuilder.js');
  assert.match(builder, /WHERE status = 'queued' AND runner = \$1/, 'each machine kind takes only its own jobs');
  assert.match(builder, /WHERE revoked_at IS NULL AND kind = 'mac' ORDER BY created_at DESC LIMIT 1/, 'the Mac pill never shows the cloud maker');
  assert.match(builder, /if \(req\.machine\.kind !== 'cloud'\) return res\.status\(403\)/, 'only the cloud maker gets Dropbox tokens');
  assert.match(read('src/lib/dropboxStore.js'), /never the refresh token/);
});
