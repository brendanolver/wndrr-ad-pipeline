// v2.2.5 (WNDRR, 7 Dec 2026: "in the ADS IN folder, i fixed up the folder names … can you match ADS OUT to it"): an upcoming drop's
// Dropbox folders follow the name Upcoming Drops shows. The app moves them when the name changes, unless someone already renamed
// them by hand, and points the drop's AI ads jobs at the new place. Tested on a folder on disk (the app's local Dropbox stand-in).
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const dbx = require('../src/lib/dropbox');
const df = require('../src/lib/dropFolders');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const BASE = '/WNDRR';
const IN = '/WNDRR/AI ADS BUILDER/1. FOOTAGE IN';
const OUT = '/WNDRR/AI ADS BUILDER/2. ADS OUT';

// A Dropbox folder on disk with these files ('…/' = an empty folder).
function disk(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dropnames-'));
  files.forEach((f) => {
    const full = path.join(root, f);
    if (f.endsWith('/')) fs.mkdirSync(full, { recursive: true });
    else { fs.mkdirSync(path.dirname(full), { recursive: true }); fs.writeFileSync(full, 'x'); }
  });
  const client = new dbx.LocalDropbox(root);
  const has = (p) => fs.existsSync(client.local(p));
  return { root, client, has };
}

// A stand-in database for the queries the folder step makes.
function fakeDb(drops, jobs = []) {
  return {
    drops, jobs,
    async query(sql, params = []) {
      if (/FROM drops ORDER BY id/.test(sql)) return { rows: drops.map((d) => ({ ...d })) };
      if (/^UPDATE drops SET dropbox_folder/.test(sql)) {
        const d = drops.find((x) => x.id === params[0] && x.dropbox_folder === params[2]);
        if (d) d.dropbox_folder = params[1];
        return { rows: [], rowCount: d ? 1 : 0 };
      }
      if (/FROM ai_builder_jobs WHERE drop_id/.test(sql)) {
        return { rows: jobs.filter((j) => j.drop_id === params[0] && j.runner === 'cloud').map((j) => ({ id: j.id, brief: JSON.parse(JSON.stringify(j.brief)) })) };
      }
      if (/^UPDATE ai_builder_jobs SET brief/.test(sql)) {
        jobs.find((j) => j.id === params[0]).brief = JSON.parse(params[1]);
        return { rows: [] };
      }
      throw new Error(`unexpected SQL: ${sql}`);
    },
  };
}

const drop = (id, name, launch, folder, upcoming = true) => ({ id, name, launch_date: new Date(`${launch}T00:00:00Z`), dropbox_folder: folder, upcoming });
const products = { 1: ['Credit Work Jacket', 'Steezy Box Fit Tee'], 2: ['Crossborder Heavy Weight Tee'], 3: ['Halo Trackshort'] };
const productsOf = async (id) => products[id] || [];
const job = (id, dropId, dropFolder, product) => ({
  id, drop_id: dropId, runner: 'cloud',
  brief: { cloud: {
    footage_path: `${IN}/${dropFolder}/${product}/ROLL BAR TALKTHROUGH`,
    music_paths: [`${IN}/${dropFolder}/${product}/ROLL BAR TALKTHROUGH/song.mp3`],
    output_root: `${OUT}/${dropFolder}/${product}/ROLL BAR TALKTHROUGH`,
    examples_root: '/WNDRR/AI ADS BUILDER/EXAMPLES',
  } },
});

test('which renames are due: named and renumbered upcoming drops; launched drops keep their folder; a clash is left alone', () => {
  const due = df.renamesDue([
    { id: 1, upcoming: true, dropbox_folder: 'February Drop 2', wanted: 'February Drop 1' },
    { id: 2, upcoming: true, dropbox_folder: 'FEBRUARY DROP 3', wanted: 'february drop 3' }, // same name, any case: nothing to do
    { id: 3, upcoming: false, dropbox_folder: 'November Drop 1', wanted: 'November Drop 2' }, // launched
    { id: 4, upcoming: true, dropbox_folder: null, wanted: 'March Drop 1' }, // no folder yet
    { id: 5, upcoming: true, dropbox_folder: 'March Drop 2', wanted: 'November Drop 1' }, // taken by a launched drop
  ]);
  assert.deepStrictEqual(due.map((d) => [d.id, d.clash]), [[1, false], [5, true]]);
});

test('moves that can go ahead: a chain of shifting names and a swap move, a folder that stays blocks the ones behind it', () => {
  const m = (id, from, to) => ({ id, from, to, mine: true });
  const chain = [m(1, '/a/FEB 2', '/a/FEB 1'), m(2, '/a/FEB 3', '/a/FEB 2')];
  assert.deepStrictEqual(df.feasibleMoves(chain, new Set(['/a/feb 2', '/a/feb 3'])).map((x) => x.id), [1, 2]);
  const swap = [m(1, '/a/X', '/a/Y'), m(2, '/a/Y', '/a/X')];
  assert.deepStrictEqual(df.feasibleMoves(swap, new Set(['/a/x', '/a/y'])).map((x) => x.id), [1, 2]);
  // FEB 1 is a folder that stays (a deleted drop's): drop 1 can't move, so FEB 2 doesn't empty and drop 2 can't either
  assert.deepStrictEqual(df.feasibleMoves(chain, new Set(['/a/feb 1', '/a/feb 2', '/a/feb 3'])).map((x) => x.id), []);
  assert.deepStrictEqual(df.feasibleMoves([{ ...m(1, '/a/A', '/a/B'), mine: false }], new Set()).map((x) => x.id), []);
});

test('nobody touched the folders: both drops shift down a number, footage and ads move with them, jobs follow', async () => {
  const d = disk([
    'WNDRR/AI ADS BUILDER/1. FOOTAGE IN/FEBRUARY DROP 2/CREDIT WORK JACKET/ROLL BAR TALKTHROUGH/take1.mov',
    'WNDRR/AI ADS BUILDER/1. FOOTAGE IN/FEBRUARY DROP 2/CREDIT WORK JACKET/ROLL BAR TALKTHROUGH/song.mp3',
    'WNDRR/AI ADS BUILDER/1. FOOTAGE IN/FEBRUARY DROP 2/STEEZY BOX FIT TEE/',
    'WNDRR/AI ADS BUILDER/1. FOOTAGE IN/FEBRUARY DROP 3/CROSSBORDER HEAVY WEIGHT TEE/RUG DROP/take9.mov',
    'WNDRR/AI ADS BUILDER/2. ADS OUT/FEBRUARY DROP 2/CREDIT WORK JACKET/ROLL BAR TALKTHROUGH/ad1.mp4',
    'WNDRR/AI ADS BUILDER/2. ADS OUT/FEBRUARY DROP 3/CROSSBORDER HEAVY WEIGHT TEE/',
  ]);
  // the drop that was February Drop 1 was deleted, so Credit is now February Drop 1 and Crossborder February Drop 2
  const db = fakeDb(
    [drop(1, null, '2027-02-05', 'February Drop 2'), drop(2, null, '2027-02-20', 'February Drop 3')],
    [job(10, 1, 'FEBRUARY DROP 2', 'CREDIT WORK JACKET')]
  );
  const report = await df.followNames({ db, client: d.client, base: BASE, productsOf });
  assert.deepStrictEqual(report.map((r) => [r.from, r.to, r.footage, r.ads]), [
    ['February Drop 2', 'February Drop 1', 'moved', 'moved'],
    ['February Drop 3', 'February Drop 2', 'moved', 'moved'],
  ]);
  assert.deepStrictEqual(db.drops.map((x) => x.dropbox_folder), ['February Drop 1', 'February Drop 2']);
  assert.ok(d.has(`${IN}/FEBRUARY DROP 1/CREDIT WORK JACKET/ROLL BAR TALKTHROUGH/take1.mov`));
  assert.ok(d.has(`${IN}/FEBRUARY DROP 2/CROSSBORDER HEAVY WEIGHT TEE/RUG DROP/take9.mov`));
  assert.ok(d.has(`${OUT}/FEBRUARY DROP 1/CREDIT WORK JACKET/ROLL BAR TALKTHROUGH/ad1.mp4`));
  assert.ok(!d.has(`${IN}/FEBRUARY DROP 3`) && !d.has(`${OUT}/FEBRUARY DROP 3`));
  assert.deepStrictEqual(fs.readdirSync(path.join(d.root, 'WNDRR/AI ADS BUILDER/1. FOOTAGE IN')).sort(), ['FEBRUARY DROP 1', 'FEBRUARY DROP 2']); // no step-aside folder left
  const c = db.jobs[0].brief.cloud;
  assert.strictEqual(c.footage_path, `${IN}/FEBRUARY DROP 1/CREDIT WORK JACKET/ROLL BAR TALKTHROUGH`);
  assert.strictEqual(c.output_root, `${OUT}/FEBRUARY DROP 1/CREDIT WORK JACKET/ROLL BAR TALKTHROUGH`);
  assert.deepStrictEqual(c.music_paths, [`${IN}/FEBRUARY DROP 1/CREDIT WORK JACKET/ROLL BAR TALKTHROUGH/song.mp3`]);
  assert.strictEqual(c.examples_root, '/WNDRR/AI ADS BUILDER/EXAMPLES');
  assert.strictEqual(report[0].jobs, 1);
  // again: nothing left to do
  assert.deepStrictEqual(await df.followNames({ db, client: d.client, base: BASE, productsOf }), []);
});

test("footage folders renamed by hand (WNDRR's 7 Dec tidy-up), the app's own copies left in the old names: footage stays, ADS OUT follows", async () => {
  const d = disk([
    // what the team renamed: Credit's folder is now FEBRUARY DROP 1, Crossborder's is now FEBRUARY DROP 2
    'WNDRR/AI ADS BUILDER/1. FOOTAGE IN/FEBRUARY DROP 1/CREDIT WORK JACKET/ROLL BAR TALKTHROUGH/take1.mov',
    'WNDRR/AI ADS BUILDER/1. FOOTAGE IN/FEBRUARY DROP 1/STEEZY BOX FIT TEE/',
    'WNDRR/AI ADS BUILDER/1. FOOTAGE IN/FEBRUARY DROP 2/CROSSBORDER HEAVY WEIGHT TEE/',
    // the empty folders the old app made again under the old names before it knew
    'WNDRR/AI ADS BUILDER/1. FOOTAGE IN/FEBRUARY DROP 2/CREDIT WORK JACKET/ROLL BAR TALKTHROUGH/',
    'WNDRR/AI ADS BUILDER/1. FOOTAGE IN/FEBRUARY DROP 2/STEEZY BOX FIT TEE/',
    'WNDRR/AI ADS BUILDER/1. FOOTAGE IN/FEBRUARY DROP 3/CROSSBORDER HEAVY WEIGHT TEE/',
    // ADS OUT still has the old names
    'WNDRR/AI ADS BUILDER/2. ADS OUT/FEBRUARY DROP 2/CREDIT WORK JACKET/ROLL BAR TALKTHROUGH/ad1.mp4',
    'WNDRR/AI ADS BUILDER/2. ADS OUT/FEBRUARY DROP 3/CROSSBORDER HEAVY WEIGHT TEE/',
  ]);
  const db = fakeDb(
    [drop(1, null, '2027-02-05', 'February Drop 2'), drop(2, null, '2027-02-20', 'February Drop 3')],
    [job(10, 1, 'FEBRUARY DROP 2', 'CREDIT WORK JACKET')]
  );
  const report = await df.followNames({ db, client: d.client, base: BASE, productsOf });
  assert.deepStrictEqual(report.map((r) => [r.to, r.footage, r.ads]), [
    ['February Drop 1', 'already there', 'moved'],
    ['February Drop 2', 'already there', 'moved'],
  ]);
  assert.ok(d.has(`${IN}/FEBRUARY DROP 1/CREDIT WORK JACKET/ROLL BAR TALKTHROUGH/take1.mov`), 'the footage was not moved');
  assert.ok(d.has(`${IN}/FEBRUARY DROP 2/CROSSBORDER HEAVY WEIGHT TEE`));
  assert.ok(d.has(`${OUT}/FEBRUARY DROP 1/CREDIT WORK JACKET/ROLL BAR TALKTHROUGH/ad1.mp4`));
  assert.ok(d.has(`${OUT}/FEBRUARY DROP 2/CROSSBORDER HEAVY WEIGHT TEE`));
  const c = db.jobs[0].brief.cloud;
  assert.strictEqual(c.footage_path, `${IN}/FEBRUARY DROP 1/CREDIT WORK JACKET/ROLL BAR TALKTHROUGH`, 'the job finds the renamed footage');
  assert.strictEqual(c.output_root, `${OUT}/FEBRUARY DROP 1/CREDIT WORK JACKET/ROLL BAR TALKTHROUGH`);
});

test('a folder with the new name that stays blocks the move: ADS OUT is left (and its jobs still point there), the footage folder moves', async () => {
  const d = disk([
    'WNDRR/AI ADS BUILDER/1. FOOTAGE IN/FEBRUARY DROP 2/CREDIT WORK JACKET/ROLL BAR TALKTHROUGH/take1.mov',
    'WNDRR/AI ADS BUILDER/2. ADS OUT/FEBRUARY DROP 1/HALO TRACKSHORT/', // a deleted drop's, stays
    'WNDRR/AI ADS BUILDER/2. ADS OUT/FEBRUARY DROP 2/CREDIT WORK JACKET/ROLL BAR TALKTHROUGH/ad1.mp4',
  ]);
  const db = fakeDb([drop(1, null, '2027-02-05', 'February Drop 2')], [job(10, 1, 'FEBRUARY DROP 2', 'CREDIT WORK JACKET')]);
  const [r] = await df.followNames({ db, client: d.client, base: BASE, productsOf });
  assert.strictEqual(r.footage, 'moved');
  assert.match(r.ads, /^left/);
  assert.strictEqual(db.drops[0].dropbox_folder, 'February Drop 1');
  assert.ok(d.has(`${OUT}/FEBRUARY DROP 2/CREDIT WORK JACKET/ROLL BAR TALKTHROUGH/ad1.mp4`));
  assert.ok(d.has(`${OUT}/FEBRUARY DROP 1/HALO TRACKSHORT`));
  const c = db.jobs[0].brief.cloud;
  assert.strictEqual(c.footage_path, `${IN}/FEBRUARY DROP 1/CREDIT WORK JACKET/ROLL BAR TALKTHROUGH`);
  assert.strictEqual(c.output_root, `${OUT}/FEBRUARY DROP 2/CREDIT WORK JACKET/ROLL BAR TALKTHROUGH`, 'made ads still play and send');
});

test('a drop that is given a name (December Drop 2 -> December Injection Drop 2) takes it; a launched drop keeps its folder', async () => {
  const d = disk([
    'WNDRR/AI ADS BUILDER/1. FOOTAGE IN/DECEMBER DROP 2/STREAM PANEL BOX FIT TEE/IN THE WILD/take.mov',
    'WNDRR/AI ADS BUILDER/2. ADS OUT/DECEMBER DROP 2/STREAM PANEL BOX FIT TEE/IN THE WILD/ad.mp4',
    'WNDRR/AI ADS BUILDER/1. FOOTAGE IN/NOVEMBER DROP 1/X/',
  ]);
  const db = fakeDb([
    drop(24, 'December Injection Drop 2', '2026-12-08', 'December Drop 2'),
    drop(20, 'Black Friday', '2026-11-20', 'November Drop 1', false),
  ]);
  const report = await df.followNames({ db, client: d.client, base: BASE, productsOf: async () => ['Stream Panel Box Fit Tee'] });
  assert.deepStrictEqual(report.map((r) => [r.id, r.footage, r.ads]), [[24, 'moved', 'moved']]);
  assert.ok(d.has(`${IN}/DECEMBER INJECTION DROP 2/STREAM PANEL BOX FIT TEE/IN THE WILD/take.mov`));
  assert.ok(d.has(`${OUT}/DECEMBER INJECTION DROP 2/STREAM PANEL BOX FIT TEE/IN THE WILD/ad.mp4`));
  assert.deepStrictEqual(db.drops.map((x) => x.dropbox_folder), ['December Injection Drop 2', 'November Drop 1']);
});

test('the app asks for the folder name in one place, and brings names up to date before making folders', () => {
  assert.match(read('src/routes/aiCloud.js'), /async function dropName\(dropId\) \{\s+return require\('\.\.\/lib\/dropFolders'\)\.folderFor\(dropId\);/);
  assert.match(read('src/routes/dropCreatives.js'), /async function dropFolderName\(drop\) \{\s+return require\('\.\.\/lib\/dropFolders'\)\.folderFor\(drop\.id\);/);
  const src = read('src/lib/dropFolders.js');
  assert.ok(src.indexOf('await followDropNames();') < src.indexOf('for (const dropId of await upcomingDrops())'));
  assert.ok(!/files\/delete/.test(read('src/lib/dropbox.js')), 'nothing is deleted');
});

test('a drop with one product gets no WHOLE DROP folders ahead of time (the team took them out on 7 Dec)', () => {
  const src = read('src/lib/dropFolders.js');
  assert.match(src, /if \(codes\.length > 1\) \{\s+const whole = /);
  assert.match(src, /const codes = await productCodes\(dropId\);/);
});
