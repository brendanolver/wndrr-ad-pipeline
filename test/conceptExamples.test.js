// v2.1.8 (WNDRR, 5 Dec 2026): "▶ Examples (N)" in the Reference column plays a concept's example ads from Dropbox
// AI ADS BUILDER/EXAMPLES/<CONCEPT>. The folder must be the one the cloud video maker picks. No database or Dropbox needed.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const ex = require('../src/lib/conceptExamples');
const { formatHint } = require('../src/lib/aiCloud');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

// The team's EXAMPLES folders on 5 Dec 2026, in Dropbox's order.
const FOLDERS = ['BUYING FOR TARGET (SON, BOYFRIEND ETC.)', 'CONCRETE DROP', 'CONCRETE OUTFIT LAYOUT', 'ECOM BTS', 'FACELESS TRY ON',
  'GREEN SCREEN (REPLYING TO COMMENTS)', 'GREENSCREEN (TALKING)', 'IN THE WILD', 'LADDER FLATLAY', 'PHONE POV', 'ROLL BAR TALKTHROUGH',
  'ROLLBAR FLATLAY', 'RUG DROP', 'STYLING', 'UNBOXING'];
const pick = (concept) => ex.folderFor(FOLDERS, concept, formatHint(concept));

test('each concept finds the same EXAMPLES folder the video maker uses', () => {
  assert.strictEqual(pick('In the Wild'), 'IN THE WILD');
  assert.strictEqual(pick('Concrete Drop'), 'CONCRETE DROP');
  assert.strictEqual(pick('Rug Drop'), 'RUG DROP');
  assert.strictEqual(pick('Styling'), 'STYLING');
  assert.strictEqual(pick('POV iPhone'), 'PHONE POV');
  assert.strictEqual(pick('Ecom BTS'), 'ECOM BTS');
  assert.strictEqual(pick('Unboxing'), 'UNBOXING');
  assert.strictEqual(pick('Roll Bar Talkthrough'), 'ROLL BAR TALKTHROUGH');
  assert.strictEqual(pick('Green Screen (Replying to Comments)'), 'GREEN SCREEN (REPLYING TO COMMENTS)');
  assert.strictEqual(pick('Ladder Flatlay'), 'LADDER FLATLAY');
  assert.strictEqual(pick('Buying For Target (Son, Boyfriend etc.)'), 'BUYING FOR TARGET (SON, BOYFRIEND ETC.)');
  assert.strictEqual(pick('Faceless Try On'), 'FACELESS TRY ON');
  assert.strictEqual(pick('Range Layout'), null, 'a still image concept with no folder');
});

test('matching works like the video maker: shared words over the longer name, half or more, format hint a little less, first folder wins a tie', () => {
  assert.strictEqual(ex.overlap('ITW', 'In the Wild'), 1, 'ITW and In the Wild are the same word');
  assert.strictEqual(ex.overlap('FLAT LAY', 'flatlay'), 1);
  assert.strictEqual(ex.overlap('MIRROR STYLED', 'Styling'), 0.5);
  assert.strictEqual(ex.folderFor(['ROLLBAR FLATLAY', 'LADDER FLATLAY'], 'Flatlay Thing'), 'ROLLBAR FLATLAY', 'a tie goes to the first folder Dropbox lists');
  assert.strictEqual(ex.folderFor(['ONE TWO THREE'], 'One Zebra Yak'), null, 'one word in three is not enough');
  assert.strictEqual(ex.folderFor(['FLAT LAY'], 'Concrete Drop', 'flat lay'), 'FLAT LAY', 'the format hint counts too');
});

test('the listing is grouped by concept folder: videos only, not too big, newest first, nothing from the EXAMPLES folder itself', () => {
  const root = '/WNDRR/AI ADS BUILDER/EXAMPLES';
  const f = (name) => ({ '.tag': 'folder', name, path_display: `${root}/${name}`, path_lower: `${root}/${name}`.toLowerCase() });
  const file = (p, size, modified) => ({ '.tag': 'file', name: p.split('/').pop(), path_display: `${root}/${p}`, path_lower: `${root}/${p}`.toLowerCase(), size, client_modified: modified });
  const g = ex.groupListing([
    { '.tag': 'file', name: 'READ ME.txt', path_display: `${root}/READ ME.txt`, path_lower: `${root}/read me.txt`, size: 10 },
    f('UNBOXING'), f('RUG DROP'),
    file('UNBOXING/old.mov', 100, '2026-01-01T00:00:00Z'),
    file('UNBOXING/new.mp4', 100, '2026-12-05T00:00:00Z'),
    file('UNBOXING/WHERE THESE CAME FROM.txt', 100, '2026-12-05T00:00:00Z'),
    file('UNBOXING/huge.mov', 500 * 1024 ** 2, '2026-12-06T00:00:00Z'),
    file('RUG DROP/sub/deep.mov', 100, '2026-06-01T00:00:00Z'),
    { '.tag': 'folder', name: 'sub', path_display: `${root}/RUG DROP/sub`, path_lower: `${root}/rug drop/sub` },
  ], '/wndrr/ai ads builder/examples');
  assert.deepStrictEqual(g.folders, ['UNBOXING', 'RUG DROP']);
  assert.deepStrictEqual(g.videos.UNBOXING.map((v) => v.name), ['new.mp4', 'old.mov'], 'newest first; no text files or videos over 400 MB');
  assert.deepStrictEqual(g.videos['RUG DROP'].map((v) => v.name), ['deep.mov'], 'videos in a folder inside count, like the video maker');
});

test('the server: behind the Upcoming Drops page, read only, and it only plays videos inside EXAMPLES', () => {
  assert.match(read('src', 'server.js'), /app\.use\('\/api\/concept-examples', requireAuth, requireModuleAccess\('drops'\), require\('\.\/routes\/conceptExamples'\)\)/);
  const route = read('src', 'routes', 'conceptExamples.js');
  assert.match(route, /if \(!dbx\.isInside\(p, cloud\.paths\(base\)\.examples\) \|\| !ex\.isVideo\(p\.split\('\/'\)\.pop\(\)\)\)/);
  assert.match(route, /if \(err\.code === 'dropbox_not_connected'\) return res\.json\(\{ connected: false, concepts: \{\} \}\);/, 'no Dropbox: the tables still show');
  assert.match(route, /if \(!local\) return res\.status\(404\)/, 'the test-folder file route never works with real Dropbox');
  assert.doesNotMatch(route, /router\.(post|patch|put|delete)\(/, 'nothing is changed');
  assert.match(read('src', 'lib', 'dropbox.js'), /async playLink\(p\) \{\n    return this\.temporaryLink\(p\);/);
});

test('the page: ▶ Examples (N) in the Reference column of a product and of Overall Drop Creative, and a window that plays them', () => {
  const app = read('public', 'app.js');
  assert.match(app, /<span class="dpv-c-ref"><span class="cx-ref">\$\{dropReferenceHtml\(s\)\}\$\{typeof cxSlotHtml === 'function' \? cxSlotHtml\(s\.concept_name, dropSlotIsStatic\(s\)\) : ''\}<\/span><\/span>/);
  assert.match(app, /if \(typeof cxFill === 'function'\) cxFill\(list\);/);
  const dc = read('public', 'dropCreatives.js');
  assert.match(dc, /cxSlotHtml\(c\.concept_name, dcIsStatic\(c\)\)/);
  assert.match(dc, /if \(typeof cxFill === 'function'\) cxFill\(root\);/);
  const html = read('public', 'index.html');
  assert.match(html, /<script src="conceptExamples\.js"><\/script>/);
  assert.match(html, /<div id="cx-modal" class="modal-backdrop"/);
  const cx = read('public', 'conceptExamples.js');
  assert.match(cx, /if \(isStatic \|\| !conceptName\) return '';/, 'no button on a still image');
  assert.match(cx, /Examples \(\$\{found\.count\}\)/);
  assert.match(cx, /api\(`\/concept-examples\/play\?path=\$\{encodeURIComponent\(v\.path\)\}`\)/);
});
