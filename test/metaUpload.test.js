// v2.4.6: Meta Upload (drag in any video, send it to Meta with the same template and queue as the AI ads).
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const mu = require('../src/lib/metaUpload');
const am = require('../src/lib/aiMeta');
const dbx = require('../src/lib/dropbox');
const { deriveProductCode } = require('../src/lib/apparelmagic');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('only videos, kept in AI ADS BUILDER/META UPLOADS/<month>', () => {
  assert.ok(mu.validVideoName('Havok short.MOV'));
  assert.ok(mu.validVideoName('a.mp4'));
  assert.ok(!mu.validVideoName('a.jpg'));
  assert.ok(!mu.validVideoName('.mp4'));
  assert.equal(mu.uploadPath('/WNDRR', 'Try on: v2.mp4', '2026-12-10'), '/WNDRR/AI ADS BUILDER/META UPLOADS/2026-12/Try on v2.mp4');
  assert.equal(mu.CHUNK_BYTES % (4 * 1024 * 1024), 0, 'pieces are a multiple of 4 MB');
});

test('pieces must come in order and stop at the end', () => {
  const size = 20;
  assert.deepEqual(mu.checkPiece({ size, uploaded: 0, offset: 0, length: 20 }), { ok: true, end: 20, first: true, last: true });
  assert.deepEqual(mu.checkPiece({ size, uploaded: 0, offset: 0, length: 8 }), { ok: true, end: 8, first: true, last: false });
  assert.deepEqual(mu.checkPiece({ size, uploaded: 8, offset: 8, length: 12 }), { ok: true, end: 20, first: false, last: true });
  assert.equal(mu.checkPiece({ size, uploaded: 8, offset: 0, length: 8 }).error, 'out_of_order');
  assert.equal(mu.checkPiece({ size, uploaded: 8, offset: NaN, length: 8 }).error, 'out_of_order');
  assert.equal(mu.checkPiece({ size, uploaded: 8, offset: 8, length: 13 }).error, 'past_end');
  assert.equal(mu.checkPiece({ size, uploaded: 8, offset: 8, length: 0 }).error, 'empty');
  assert.equal(mu.checkPiece({ size: 1e9, uploaded: 0, offset: 0, length: mu.CHUNK_BYTES + 1 }).error, 'too_big');
});

test('the products to pick from: one per product code on each drop', () => {
  const rows = [
    { drop_id: 2, drop_label: 'December Drop 2', launch_date: '2026-12-20', style_code: 'W26SH001BLK', style_name: 'HAVOK MESH SHORT' },
    { drop_id: 2, drop_label: 'December Drop 2', launch_date: '2026-12-20', style_code: 'W26SH001WHT', style_name: 'HAVOK MESH SHORT' },
    { drop_id: 1, drop_label: 'November Drop 1', launch_date: '2026-11-20', style_code: 'W26SH001BLK', style_name: 'HAVOK MESH SHORT' },
  ];
  const list = mu.productList(rows, deriveProductCode);
  assert.equal(list.length, 2);
  assert.deepEqual(list.map((p) => [p.drop_id, p.drop]), [[2, 'December Drop 2'], [1, 'November Drop 1']]);
  assert.equal(list[0].product_code, deriveProductCode('W26SH001BLK'));
});

test('a brand ad (no product) is named with "Home Page", a product ad with "Product"', () => {
  const brand = am.aiAdName({ date: '2026-12-10', productName: '', productCategory: '', productType: '', hook: 'pov you found it', conceptName: 'UGC', creator: 'MARK', urlLinkPage: 'home' });
  assert.match(brand, /_Home Page$/);
  assert.match(brand, /_MARK_UGC_/);
  const product = am.aiAdName({ date: '2026-12-10', productName: 'HAVOK MESH', productCategory: 'SHORTS', productType: 'SHORTS', hook: '', conceptName: 'UGC', creator: 'MARK' });
  assert.match(product, /_Product$/);
});

test('a still has to be a JPEG', () => {
  assert.ok(mu.isJpeg(Buffer.from([0xff, 0xd8, 0xff, 0xe0])));
  assert.ok(!mu.isJpeg(Buffer.from('<svg')));
});

test('the test folder stands in for Dropbox upload sessions (start, add, finish; never overwrites)', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mu-'));
  const client = new dbx.LocalDropbox(root);
  const id = await client.uploadStart(Buffer.from('abc'));
  await client.uploadAppend(id, 3, Buffer.from('def'));
  await assert.rejects(client.uploadAppend(id, 3, Buffer.from('x')), /incorrect_offset/);
  const saved = await client.uploadFinish(id, 6, '/WNDRR/AI ADS BUILDER/META UPLOADS/2026-12/a.mp4', Buffer.from('gh'));
  assert.equal(fs.readFileSync(path.join(root, 'WNDRR/AI ADS BUILDER/META UPLOADS/2026-12/a.mp4'), 'utf8'), 'abcdefgh');
  assert.equal(saved.path_display, '/WNDRR/AI ADS BUILDER/META UPLOADS/2026-12/a.mp4');
  const again = await client.upload('/WNDRR/AI ADS BUILDER/META UPLOADS/2026-12/a.mp4', Buffer.from('z'));
  assert.equal(again.name, 'a (1).mp4');
});

test('the page, the sidebar item, the module switch and the shared queue', () => {
  const html = read('public/index.html');
  assert.match(html, /data-tab="meta-upload"[^>]*>.*Meta Upload<\/button>/);
  assert.match(html, /<section id="tab-meta-upload" class="tab-panel">/);
  assert.match(html, /<script src="metaUpload.js"><\/script>/);
  assert.ok(require('../src/lib/permissions').ALL_MODULE_KEYS.includes('meta-upload'));
  assert.match(read('src/server.js'), /app\.use\('\/api\/meta-upload', requireAuth, requireModuleAccess\('meta-upload'\)/);
  const queue = read('src/routes/aiMeta.js');
  assert.match(queue, /table: 'ai_builder_videos'/);
  assert.match(queue, /table: 'meta_uploads'/);
  assert.match(read('db/schema.sql'), /CREATE TABLE IF NOT EXISTS meta_uploads/);
  const win = read('public/aiBuilder.js');
  assert.match(win, /upload \? '\/meta-upload\/send' : '\/ai-meta\/send'/);
  assert.match(win, /'\/meta-upload\/write-copy'/);
});
