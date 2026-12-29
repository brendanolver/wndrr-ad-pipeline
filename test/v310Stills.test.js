// v3.1.0 (WNDRR, 29 Dec 2026: "need to be able to upload a still here too", on Meta Upload, a product's still concepts and Overall Drop
// Creative): a still image (JPG or PNG) is uploaded in the app and goes to Meta as an image ad through the same Send to Meta window.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const mu = require('../src/lib/metaUpload');
const am = require('../src/lib/aiMeta');
const cs = require('../src/lib/conceptStills');
const ps = require('../src/lib/productionStatus');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

// ---------- The files ----------
test('Meta Upload takes stills as well as videos; a concept row takes only stills', () => {
  assert.equal(mu.fileProblem({ name: 'flat lay.jpg', size: 500000 }), null);
  assert.equal(mu.fileProblem({ name: 'flat lay.PNG', size: 500000 }), null);
  assert.equal(mu.fileProblem({ name: 'ad.mp4', size: 500000 }), null);
  assert.match(mu.fileProblem({ name: 'ad.mp4', size: 500000, stillsOnly: true }), /JPG or PNG/);
  assert.ok(mu.fileProblem({ name: 'IMG_1.heic', size: 500000 }));
  assert.match(mu.fileProblem({ name: 'big.jpg', size: mu.MAX_STILL_BYTES + 1 }), /30 MB/);
  assert.equal(mu.fileProblem({ name: 'big.mp4', size: mu.MAX_STILL_BYTES + 1 }), null, 'videos keep their own, bigger limit');
  assert.ok(mu.isStill('a.jpeg') && mu.isStill('a.png') && !mu.isStill('a.mov') && !mu.validStillName('.jpg'));
});

test('a file only named .jpg is not a still', () => {
  assert.ok(mu.stillBytesOk(Buffer.from([0xff, 0xd8, 0xff, 0xe0])));
  assert.ok(mu.stillBytesOk(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0])));
  assert.ok(!mu.stillBytesOk(Buffer.from('....ftypheic')));
  assert.ok(!mu.stillBytesOk(Buffer.from('<svg xmlns')));
});

test('a still is named Image in the Media slot, the way the team names theirs', () => {
  const d = { date: '2026-12-29', productName: 'CURSE BLACK', productCategory: 'BOX FIT TEES', productType: 'BOX FIT TEES', hook: '', conceptName: 'CONCRETE FLATLAY', creator: '*' };
  assert.match(am.aiAdName({ ...d, mediaType: 'image' }), /_CURSE BLACK_BOX FIT TEES_\*_Image_Single_\*_CONCRETE FLATLAY_Product$/);
  assert.match(am.aiAdName(d), /_Video_Single_/, 'videos are named as before');
});

// ---------- What Meta is sent ----------
// A stand-in Meta: keeps every call, and answers (or refuses) as asked.
function standIn(refuse = () => null) {
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    const p = new URL(url).pathname.replace(/^\/v[\d.]+/, '');
    const form = opts.body instanceof FormData;
    const params = Object.fromEntries(form ? opts.body.entries() : new URLSearchParams(opts.body || ''));
    calls.push({ path: p, form, params, headers: opts.headers || {} });
    const no = refuse(p, params);
    if (no) return new Response(JSON.stringify({ error: { message: no, code: 100 } }), { status: 400 });
    if (p.endsWith('/adimages')) return new Response(JSON.stringify({ images: { bytes: { hash: 'abc123' } } }));
    return new Response(JSON.stringify({ id: '777' }));
  };
  return { calls, fetchImpl };
}
function withMeta(fn) {
  return async () => {
    const was = { t: process.env.META_WRITE_TOKEN, a: process.env.META_AD_ACCOUNT_ID };
    process.env.META_WRITE_TOKEN = 'test-token';
    process.env.META_AD_ACCOUNT_ID = '123';
    const meta = require('../src/lib/metaWrite');
    meta._resetLimit();
    try { await fn(meta); } finally {
      for (const [k, v] of [['META_WRITE_TOKEN', was.t], ['META_AD_ACCOUNT_ID', was.a]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
  };
}
const AD = { name: 'n', primary_text: 'Curse tee is here.', headline: 'CURSE TEE', description: 'Elevate your everyday', link: 'https://www.wndrr.com/products/curse', display_link: 'wndrr.com', cta: 'SHOP_NOW' };
const PAGE = { page_id: '111', instagram_user_id: '222' };

test('the picture itself is sent to Meta, whole, and its hash comes back', withMeta(async (meta) => {
  const m = standIn();
  const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  assert.equal(await meta.uploadImage(bytes, { fetchImpl: m.fetchImpl }), 'abc123');
  assert.equal(m.calls.length, 1);
  assert.match(m.calls[0].path, /^\/act_123\/adimages$/);
  assert.equal(m.calls[0].form, true);
  assert.deepEqual(m.calls[0].headers, {}, 'fetch sets the type of a form itself');
  assert.deepEqual(Buffer.from(m.calls[0].params.bytes, 'base64'), bytes);
}));

test('the image ad has the same text, headline, link, display link and button as a video ad, and no video', withMeta(async (meta) => {
  const m = standIn();
  const r = await meta.createImageCreative(AD, PAGE, 'abc123', { fetchImpl: m.fetchImpl });
  assert.deepEqual(r, { id: '777', enhancements_not_set: [], display_link_set: true });
  const story = JSON.parse(m.calls[0].params.object_story_spec);
  assert.equal(story.page_id, '111');
  assert.equal(story.video_data, undefined);
  assert.deepEqual(story.link_data, {
    image_hash: 'abc123', link: AD.link, message: AD.primary_text, name: AD.headline,
    call_to_action: { type: 'SHOP_NOW', value: { link: AD.link } }, description: AD.description, caption: 'wndrr.com',
  });
  const f = JSON.parse(m.calls[0].params.degrees_of_freedom_spec).creative_features_spec;
  assert.equal(f.inline_comment.enroll_status, 'OPT_IN');
  assert.deepEqual(Object.keys(f).filter((k) => f[k].enroll_status !== 'OPT_OUT'), ['inline_comment'], 'only Relevant comments on: Meta changes nothing in the picture');
}));

test('an enhancement or display link Meta refuses is left out; anything else stops the ad', withMeta(async (meta) => {
  const m = standIn((p, params) => {
    if (/image_uncrop/.test(params.degrees_of_freedom_spec)) return 'Invalid parameter: image_uncrop is not a valid creative feature';
    if (/"caption"/.test(params.object_story_spec)) return 'Invalid parameter: caption is not allowed';
    return null;
  });
  const r = await meta.createImageCreative(AD, PAGE, 'abc123', { fetchImpl: m.fetchImpl });
  assert.deepEqual(r, { id: '777', enhancements_not_set: ['image_uncrop'], display_link_set: false });
  assert.equal(m.calls.length, 3);
  const no = standIn(() => 'The Page is not allowed to advertise');
  await assert.rejects(meta.createImageCreative(AD, PAGE, 'abc123', { fetchImpl: no.fetchImpl }));
  assert.equal(no.calls.length, 1);
}));

// ---------- Which concept a still belongs to ----------
const db = (answers) => {
  const asked = [];
  return { asked, query: async (sql, vals) => { asked.push({ sql, vals }); const hit = answers.find(([re]) => re.test(sql)); return { rows: hit ? hit[1] : [], rowCount: hit ? hit[1].length : 0 }; } };
};

test('a still only goes on a still concept that is really there', async () => {
  const drop = { id: 7, drop_id: 2, concept_name: 'Range Layout', format: 'static' };
  assert.deepEqual(await cs.target(db([[/drop_creatives/, [drop]]]), { drop_creative_id: 7 }),
    { creative_asset_id: null, drop_creative_id: 7, drop_id: 2, product_code: null, concept_name: 'Range Layout' });
  await assert.rejects(cs.target(db([[/drop_creatives/, [{ ...drop, format: 'video' }]]]), { drop_creative_id: 7 }), /is a video/);
  await assert.rejects(cs.target(db([]), { drop_creative_id: 7 }), /isn't on the drop any more/);
  const asset = { id: 4, concept_name: 'Concrete Flatlay', format: 'static', drop_id: 2, product_code: 'curse01-blk' };
  assert.deepEqual(await cs.target(db([[/creative_assets/, [asset]]]), { creative_asset_id: 4, drop_id: 2, product_code: 'CURSE01-BLK' }),
    { creative_asset_id: 4, drop_creative_id: null, drop_id: 2, product_code: 'CURSE01-BLK', concept_name: 'Concrete Flatlay' });
  await assert.rejects(cs.target(db([[/creative_assets/, [{ ...asset, format: 'video' }]]]), { creative_asset_id: 4, drop_id: 2, product_code: 'CURSE01-BLK' }), /is a video/);
  await assert.rejects(cs.target(db([]), {}), /Which concept/);
});

test("a whole-drop still starts from the team's last image ad of exactly that concept", async () => {
  const d = db([[/meta_ads/, [{ meta_ad_id: '5', ad_name: 'x' }]]]);
  assert.equal((await cs.lastAdOf(d, 'Range Layout')).meta_ad_id, '5');
  assert.deepEqual(d.asked[0].vals, ['%\\_Image\\_%\\_RANGE LAYOUT\\_%']);
  assert.equal(await cs.lastAdOf(d, ''), null);
});

test('an Overall Drop Creative still in Meta ticks its own row; a Meta Upload one ticks nothing', async () => {
  const d = db([[/FROM meta_uploads/, [{ creative_asset_id: null, drop_creative_id: 7 }]], [/UPDATE drop_creatives/, [{ id: 7 }]]]);
  assert.equal(await ps.afterStillDone(d, 1), 'uploaded');
  assert.match(d.asked[0].sql, /from_concept AND meta_status = 'done'/);
  assert.match(d.asked[1].sql, /format = 'static'/);
  const none = db([]);
  assert.equal(await ps.afterStillDone(none, 1), null);
  assert.equal(none.asked.length, 1);
});

test('the concept rows use only their own uploads, and Meta Upload never lists them', () => {
  const r = read('src', 'routes', 'metaUpload.js');
  assert.match(r, /CONCEPT_STILLS_ALLOWED\.some/);
  assert.match(read('src', 'server.js'), /'\/api\/concept-stills', requireAuth, requireAnyModuleAccess\(\.\.\.AI_ADS_MODULES\)/);
  assert.match(r, /req\.conceptStills && v\.meta_status === 'done'\) throw fail\(409/, 'a still in Meta stays on its row');
  // the page sends the name the server reads (it once didn't: every still was refused)
  assert.match(r, /req\.body\.file_name/);
  assert.match(read('public', 'stills.js'), /JSON\.stringify\(\{ file_name: file\.name, size: file\.size/);
});

// ---------- The row ----------
function row(stills) {
  const ctx = vm.createContext({ document: { addEventListener() {}, getElementById: () => null, querySelectorAll: () => [] }, console });
  vm.runInContext(`const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const PROD_CHECK_SVG = '', PROD_META_SVG = '', AIB_PLUS_SVG = '+';
const dcState = { data: { stills: ${JSON.stringify(stills)} } };
const prodData = () => dcState.data;
${read('public', 'stills.js')}
this.api = { csActionHtml, csThumbsHtml, csState };`, ctx);
  return ctx.api;
}
const still = (o) => ({ id: 1, creative_asset_id: 4, drop_creative_id: 4, file_name: 'a.jpg', has_thumb: true, meta_status: null, ...o });
const text = (html) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

test('Upload still -> Uploading 45% -> Upload to Meta (1) -> Uploading… -> Uploaded (1)', () => {
  const empty = row([]);
  assert.equal(text(empty.csActionHtml('asset', 4, { none: '<label>Already uploaded</label>' })), 'Upload still Already uploaded');
  empty.csState.up.set('asset:4', { n: 2, of: 3, pct: 45 });
  assert.equal(text(empty.csActionHtml('asset', 4)), 'Uploading 45% Still 2 of 3');
  assert.equal(text(row([still()]).csActionHtml('asset', 4)), 'Upload to Meta (1) Ready to upload');
  assert.equal(text(row([still({ meta_status: 'working' })]).csActionHtml('asset', 4)), 'Uploading… To Meta');
  assert.match(text(row([still({ meta_status: 'queued', meta_step: 'waiting' })]).csActionHtml('asset', 4)), /^Waiting for Meta…/);
  const done = row([still({ meta_status: 'done', meta_ad_id: '99' })]);
  assert.equal(text(done.csActionHtml('asset', 4)), 'Uploaded (1) +');
  assert.match(done.csActionHtml('asset', 4), /selected_ad_ids=99/);
  assert.equal(text(done.csActionHtml('drop', 4, { compact: true })), 'Uploaded (1) + Another still');
  assert.equal(text(done.csActionHtml('asset', 5)), 'Upload still', "another concept's stills don't count");
});

test("a still that didn't reach Meta says why and can be retried; the ones already in Meta aren't sent again", () => {
  const failed = row([still({ meta_status: 'failed', meta_error: 'Too small <b' })]);
  assert.equal(text(failed.csActionHtml('asset', 4)), 'Upload failed – Retry Too small &lt;b');
  assert.equal(text(row([still({ meta_status: 'done' }), still({ id: 2 })]).csActionHtml('asset', 4)), 'Upload to Meta (1) Uploaded (1)');
});

test('the row shows its stills, newest first, three at most', () => {
  const html = row([1, 2, 3, 4].map((id) => still({ id, file_name: `"${id}".jpg` }))).csThumbsHtml('asset', 4);
  assert.deepEqual([...html.matchAll(/csView\((\d)\)/g)].map((m) => m[1]), ['4', '3', '2']);
  assert.match(html, /\+1/);
  assert.match(html, /title="&quot;4&quot;\.jpg"/);
  assert.equal(row([]).csThumbsHtml('asset', 4), '');
});
