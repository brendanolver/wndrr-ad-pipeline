// v3.2.0 (WNDRR, 29 Dec 2026: the copy and link check "comes up" for stills "but no for video why?"): Meta Upload says the check comes next,
// and a video whose text was read while it finished uploading isn't left on "Uploading 100%".
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const row = (id, more = {}) => ({ id, file_name: `clip ${id}.mov`, size: '100', uploaded_bytes: '0', upload_status: 'uploading', meta_status: null, no_product: true, has_thumb: false, ...more });

// The page's own script, with a pretend page around it.
function page(more = {}) {
  const els = {};
  const el = (id) => { els[id] = els[id] || { innerHTML: '', style: {}, contains: () => false, querySelector: () => null }; return els[id]; };
  const ctx = vm.createContext({
    document: { addEventListener() {}, getElementById: (id) => (['mu-root', 'mu-dock', 'mu-send-card', 'mu-sent-card'].includes(id) ? el(id) : null), querySelector: () => null, querySelectorAll: () => [], activeElement: null },
    console, setTimeout, clearTimeout, AbortSignal, URL,
    escapeHtml: (s) => String(s), aibAttr: (s) => String(s), aimTileChip: () => '', toast() {},
    upKeepAwake() {}, upAlone: (key, run) => run(), UP_ELSEWHERE: 'elsewhere', UP_STALL_MS: 1000, upFiles: { drop() {}, keep() {} },
    fetch: async () => ({ ok: true }), api: async () => ({}), ...more,
  });
  vm.runInContext(read('public/metaUpload.js'), ctx);
  vm.runInContext('muState.loaded = true; muSendPieces = async () => {};', ctx);
  el('mu-root').querySelector = () => ({}); // already drawn once
  return { ctx, els, run: (code) => vm.runInContext(code, ctx) };
}

test('the button says you check first, for videos and for stills', () => {
  for (const file_name of ['clip.mov', 'still.png']) {
    const p = page({ rows: [row(1, { file_name, upload_status: 'ready' }), row(2, { file_name, upload_status: 'ready' })] });
    p.run('muState.videos = rows; muRender(true);');
    assert.match(p.els['mu-dock'].innerHTML, />Check and send 2 to Meta<\/button>/);
    assert.match(p.els['mu-dock'].innerHTML, /onclick="muOpenSend\(\)"/);
    assert.match(p.els['mu-send-card'].innerHTML, /see each ad's name, text, headline and link\. Nothing goes to Meta until you press Create there\./);
  }
});

test('nothing picked: the button is off and gives no number; nothing waiting: no line about what comes next', () => {
  const p = page({ rows: [row(1)] });
  p.run('muState.videos = rows; muRender(true);');
  assert.match(p.els['mu-dock'].innerHTML, /disabled[^>]*>Check and send to Meta<\/button>/);
  p.run('muState.videos = []; muRender(true);');
  assert.doesNotMatch(p.els['mu-send-card'].innerHTML, /Nothing goes to Meta until/);
});

test("the text read while the video's picture goes in doesn't leave it on Uploading", async () => {
  let p;
  const swap = async (url) => { // the row is swapped for a copy while the picture is on its way, as muReadText does
    assert.match(url, /videos\/7\/thumb$/);
    p.run("muState.videos = muState.videos.map((v) => ({ ...v, hook: 'Read words' }))");
    return { ok: true };
  };
  p = page({ rows: [row(7), row(8, { upload_status: 'ready' })], fetch: swap });
  p.run("muState.videos = rows; muState.local.set(7, { file: {}, thumb: {} }); muState.queue.push({ id: 7 });");
  await p.run('muNextUpload()');
  const v = JSON.parse(p.run('JSON.stringify(muState.videos[0])'));
  assert.deepEqual([v.upload_status, v.uploaded_bytes, v.has_thumb, v.hook], ['ready', '100', true, 'Read words']);
  assert.match(p.els['mu-dock'].innerHTML, />Check and send 2 to Meta</);
  assert.doesNotMatch(p.els['mu-send-card'].innerHTML, /Uploading/);
});

test('a video taken off the page while it finishes stays off it', async () => {
  const p = page({ rows: [row(7)] });
  p.ctx.fetch = async () => { p.run('muState.videos = []'); return { ok: true }; };
  p.run('muState.videos = rows; muState.local.set(7, { file: {}, thumb: {} }); muState.queue.push({ id: 7 });');
  await p.run('muNextUpload()');
  assert.equal(p.run('muState.videos.length'), 0);
  assert.equal(p.run('muState.local.get(7).error'), undefined);
});
