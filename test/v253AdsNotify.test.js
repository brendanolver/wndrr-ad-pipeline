// v2.5.3 (WNDRR, 10 Dec 2026): "would be good if we could get it to send a notification onto the screen so the user can go do
// something else on their laptop and they get notified when its done". public/adsNotify.js + GET /api/ai-cloud/my-jobs.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const notify = require('../public/adsNotify.js');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

const job = (id, status, more = {}) => ({ id, status, concept_name: 'Rug Drop', product_name: 'CHANNEL PANEL BOX FIT TEE', drop_id: 25, product_code: 'W27AA001', videos: 0, ...more });

test('told only about ads it saw being made: made or failed, once; cancelled or long gone is dropped quietly', () => {
  const watching = new Map([[25, true], [26, true], [27, true], [28, true], [29, true]]);
  const jobs = [
    job(25, 'done', { videos: 1 }),
    job(26, 'failed', { error: 'There are no videos in that footage folder.' }),
    job(27, 'cancelled'),
    job(28, 'working'),
    job(30, 'queued'), // started since: watched from now on
    job(31, 'done', { videos: 1 }), // never seen being made here: not told
  ]; // 29: finished over 2 hours ago (not in the list): dropped
  const { next, finished } = notify.diff(watching, jobs);
  assert.deepEqual(finished.map((j) => j.id), [25, 26]);
  assert.deepEqual([...next.keys()].sort(), [28, 30]);
  // another tab already told them about 25
  assert.deepEqual(notify.diff(watching, jobs, new Set([25])).finished.map((j) => j.id), [26]);
  // nothing being made, nothing watched: nothing to say
  assert.deepEqual(notify.diff(new Map(), [job(40, 'done')]).finished, []);
});

test("the words: what was made and for which product, a link to it, and why it couldn't be made", () => {
  assert.deepEqual(notify.messageOf([job(25, 'done', { videos: 1 })]),
    { title: 'Your ad is ready', body: 'Rug Drop for CHANNEL PANEL BOX FIT TEE · 1 ad', link: '#drops/25/product/W27AA001' });
  assert.equal(notify.messageOf([job(25, 'done', { videos: 5 })]).title, 'Your ads are ready');
  assert.deepEqual(notify.messageOf([job(26, 'failed', { error: 'There are no videos in that footage folder.' })]),
    { title: "Ads couldn't be made", body: 'Rug Drop for CHANNEL PANEL BOX FIT TEE: There are no videos in that footage folder.', link: '#drops/25/product/W27AA001' });
  const both = notify.messageOf([job(25, 'done'), job(27, 'done', { concept_name: 'Concrete Drop', product_name: 'MIDNIGHT MEET BOX FIT TEE', product_code: 'W27AA002' }), job(26, 'failed')]);
  assert.equal(both.title, "2 sets of ads ready, 1 couldn't be made");
  assert.equal(both.body, 'Rug Drop for CHANNEL PANEL BOX FIT TEE\nConcrete Drop for MIDNIGHT MEET BOX FIT TEE\nRug Drop for CHANNEL PANEL BOX FIT TEE');
  assert.equal(both.link, '', 'more than one product: no single page to open');
  // Overall Drop Creative (no product): the drop
  assert.equal(notify.messageOf([job(41, 'done', { product_code: null, product_name: null, folder_name: 'JANUARY DROP 1', concept_name: 'Range Layout' })]).link, '#drops/25');
});

test('every way of starting ads is watched, and every Make button asks to show notifications', () => {
  for (const p of ['/ai-cloud/jobs', '/ai-cloud/redo', '/ai-cloud/remake', '/ai-cloud/mine', '/drop-creatives/12/make-ads', '/ai-builder/jobs']) assert.ok(notify.STARTS.test(p), p);
  for (const p of ['/ai-builder/jobs/4/cancel', '/ai-cloud/music', '/ai-cloud/folders', '/ai-cloud/mine?drop_id=4&footage=1x']) assert.ok(!notify.STARTS.test(p) || p.startsWith('/ai-cloud/mine?'), p);
  for (const label of ['+ Make ads', 'Make ads', 'Make again', 'Make again with these changes', 'Make it with these', 'Make my ads', 'Make 3 ads', 'Make ad', 'Make all ads'])
    assert.ok(notify.MAKE_BUTTON.test(label), label);
  for (const label of ['Send to Meta', 'Remake folder', 'Mark resolved']) assert.ok(!notify.MAKE_BUTTON.test(label), label);
  // the browser's own permission prompt, from a click; only POSTs count; the app starts and forgets it
  const src = read('public/adsNotify.js');
  assert.match(src, /document\.addEventListener\('click', \(e\) => \{[^]*?MAKE_BUTTON\.test\(button\.textContent\.trim\(\)\)\) ask\(\);/);
  assert.match(src, /String\(opts\.method \|\| ''\)\.toUpperCase\(\) === 'POST' && STARTS\.test\(path\)/);
  assert.match(src, /tag: `wndrr-ads-\$\{finished\.map\(\(j\) => j\.id\)\.join\('-'\)\}`/, 'several tabs: one notification');
  assert.match(src, /if \(!running \|\| timer \|\| !watching\.size\) return;/, 'no checking while nothing is being made');
  const app = read('public/app.js');
  assert.match(app, /if \(window\.adsNotify\) window\.adsNotify\.afterRequest\(path, opts\);/);
  assert.match(app, /if \(window\.adsNotify\) window\.adsNotify\.start\(\);/);
  assert.match(app, /if \(window\.adsNotify\) window\.adsNotify\.forget\(\);/);
  assert.match(read('public/index.html'), /<script src="adsNotify\.js"><\/script>/);
});

test('the server: only the ads this person started, still being made or finished in the last 2 hours', () => {
  const route = read('src/routes/aiCloud.js');
  assert.match(route, /router\.get\('\/my-jobs'/);
  assert.match(route, /WHERE j\.requested_by_user_id = \$1\n\s+AND \(j\.status IN \('queued', 'working'\) OR j\.finished_at > now\(\) - interval '2 hours'\)/);
  assert.match(route, /\[req\.user\.id\]/);
  const router = require('../src/routes/aiCloud').router;
  const first = router.stack.find((l) => l.route && l.route.methods.get && l.match('/my-jobs'));
  assert.equal(first && first.route.path, '/my-jobs', 'reaches its own route');
});

test("the tab's title says which: ready, or couldn't be made (all failed)", () => {
  const src = read('public/adsNotify.js');
  assert.match(src, /markTitle\(allFailed \? "⚠️ Ads couldn't be made" : '✅ Ads ready'\)/);
});
