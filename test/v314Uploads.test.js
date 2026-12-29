// v3.1.4 (WNDRR, 29 Dec 2026: "fix the uploads so they dont keep stopping"): an upload survives a dead connection, a sleeping page and a refresh.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const mu = require('../src/lib/metaUpload');
const dbx = require('../src/lib/dropbox');
const { receivePiece } = require('../src/lib/pieceUpload');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const plain = (v) => JSON.parse(JSON.stringify(v));
const MB = 1024 * 1024;

// ---------- The server ----------
function standIn(size) {
  const row = { id: 1, size: String(size), upload_session: null, uploaded_bytes: '0', upload_status: 'uploading', file_path: null };
  const db = {
    query: async (sql, p) => {
      const most = Math.max(...[...sql.matchAll(/\$(\d+)/g)].map((m) => Number(m[1])));
      assert.equal(p.length, most, 'Postgres refuses a value the query never uses');
      if (/^\s*SELECT/.test(sql)) return { rows: [{ ...row }], rowCount: 1 };
      if (/uploaded_bytes = 0, upload_session = NULL/.test(sql)) { Object.assign(row, { uploaded_bytes: '0', upload_session: null }); return { rows: [], rowCount: 1 }; }
      if (Number(row.uploaded_bytes) !== p[1]) return { rows: [], rowCount: 0 };
      row.uploaded_bytes = String(p[2]);
      if (/upload_status = 'ready'/.test(sql)) Object.assign(row, { upload_status: 'ready', upload_session: null, file_path: p[3] });
      else if (/upload_session = \$4/.test(sql)) row.upload_session = p[3];
      return { rows: [{ id: 1 }], rowCount: 1 };
    },
  };
  // Dropbox: what it holds, and it refuses a piece that doesn't follow on, saying how much it has
  const box = { has: Buffer.alloc(0), saved: null, slow: 0, busy: 0, starts: 0 };
  const add = async (offset, d) => {
    await new Promise((r) => { setTimeout(r, box.slow); });
    if (offset !== box.has.length) throw new dbx.DropboxError('no', 409, 'incorrect_offset/', box.has.length);
    box.has = Buffer.concat([box.has, d]);
  };
  const client = {
    uploadStart: async (d) => { box.starts += 1; box.has = d; return 's1'; },
    uploadAppend: async (_s, o, d) => add(o, d),
    uploadFinish: async (_s, o, target, d) => {
      await add(o, d);
      if (box.busy) { box.busy -= 1; throw new dbx.DropboxError('busy', 429, 'too_many_write_operations/'); }
      box.saved = box.has;
      return { path_display: target };
    },
    upload: async (target, d) => { box.saved = d; return { path_display: target }; },
  };
  const send = (offset, buffer) => receivePiece({ db, table: 'ai_upload_clips', row: { ...row }, offset, buffer, place: async () => ({ client, target: '/WNDRR/x/a.mov' }) });
  return { row, box, client, send };
}
const fileOf = (n) => Buffer.from(Array.from({ length: n }, (_, i) => i % 251));

test('the same piece sent twice at once is saved once, and the second hears where to carry on from', async () => {
  const file = fileOf(300);
  const s = standIn(300);
  await s.send(0, file.subarray(0, 100));
  s.box.slow = 15;
  const [a, b] = await Promise.all([s.send(100, file.subarray(100, 200)), s.send(100, file.subarray(100, 200))]);
  assert.deepEqual([a.status, a.body.uploaded_bytes, b.status, b.body.uploaded_bytes, b.body.code], [200, 200, 409, 200, 'out_of_order']);
  const [c, d] = await Promise.all([s.send(200, file.subarray(200)), s.send(200, file.subarray(200))]); // the last one too: done, not started again
  assert.deepEqual([c.body.done, d.status, d.body.done], [true, 200, true]);
  assert.ok(s.box.saved.equals(file));
  assert.equal(s.box.starts, 1);
});

test('the app restarting just as a piece got to Dropbox carries on from there, not from the start', async () => {
  const file = fileOf(300);
  const s = standIn(300);
  await s.send(0, file.subarray(0, 100));
  s.box.has = file.subarray(0, 200); // it got there, and the app never wrote it down
  const r = await s.send(100, file.subarray(100, 200));
  assert.deepEqual([r.status, r.body.uploaded_bytes, s.row.uploaded_bytes], [409, 200, '200']);
  assert.equal((await s.send(200, file.subarray(200))).body.done, true);
  assert.ok(s.box.saved.equals(file));
});

test('a clip that is all there but could not be saved yet (Dropbox was busy) is only saved, not sent again', async () => {
  const file = fileOf(300);
  const s = standIn(300);
  await s.send(0, file.subarray(0, 200));
  s.box.busy = 1;
  await assert.rejects(s.send(200, file.subarray(200)), /busy/);
  assert.deepEqual([s.row.upload_status, s.row.uploaded_bytes], ['uploading', '200']);
  const r = await s.send(200, file.subarray(200));
  assert.deepEqual([r.status, r.body.done, r.body.uploaded_bytes, s.row.upload_status], [200, true, 300, 'ready']);
  assert.ok(s.box.saved.equals(file));
});

test('how much Dropbox has is read from its answer', async () => {
  const real = global.fetch;
  const client = new dbx.DropboxClient({ accessToken: 'x' });
  const ask = async (error) => {
    global.fetch = async () => new Response(JSON.stringify({ error_summary: 'x', error }), { status: 409 });
    try { return await client.uploadAppend('s', 0, Buffer.alloc(1)).then(() => 'fine', (e) => e.correctOffset); } finally { global.fetch = real; }
  };
  assert.equal(await ask({ '.tag': 'incorrect_offset', correct_offset: 8388608 }), 8388608);
  assert.equal(await ask({ '.tag': 'lookup_failed', lookup_failed: { '.tag': 'incorrect_offset', correct_offset: 42 } }), 42);
  assert.equal(await ask({ '.tag': 'not_found' }), null);
  assert.equal(await ask('plain'), null);
});

// ---------- The page ----------
// uploads.js, metaUpload.js and clipAds.js as the browser runs them. Time goes 1000 times faster. world: what outlives a refresh.
const open = []; // every page a test opened: closed when it ends, however it ends
test.afterEach(() => { open.splice(0).forEach((p) => p.close()); });
function openPage(world = {}, { answer = null, sending = null } = {}) {
  Object.assign(world, { store: world.store || new Map(), local: world.local || new Map(), files: world.files || new Map(), held: world.held || new Set(), pieces: world.pieces || [], sets: world.sets || [] });
  const els = new Map();
  const el = (id) => {
    if (!els.has(id)) els.set(id, { id, hidden: false, disabled: false, innerHTML: '', textContent: '', value: '', style: {}, dataset: {}, children: [], insertBefore() {}, insertAdjacentHTML() {}, addEventListener() {}, classList: { toggle() {}, add() {}, remove() {}, contains: () => true } });
    return els.get(id);
  };
  const on = {};
  const listen = (kind, fn) => { (on[kind] = on[kind] || []).push(fn); };
  const unlisten = (kind, fn) => { on[kind] = (on[kind] || []).filter((f) => f !== fn); };
  const said = [];
  const awake = { now: 0, asked: 0 };
  const start = Date.now();
  const SPEED = 1000;
  const page = { closed: false };
  const timers = new Set();
  const hold = (t) => { timers.add(t); return t; };
  // the server's side of a piece: what the app has written down for the clip
  const clips = () => world.sets.flatMap((s) => s.clips);
  class XHR {
    constructor() { this.upload = {}; }
    open(_m, url) { this.url = url; }
    setRequestHeader() {}
    abort() { if (!this.over) { this.over = true; this.onabort(); } }
    async send(piece) {
      const [, id, offset] = this.url.match(/videos\/(\d+)\/data\?offset=(\d+)/).map(Number);
      const c = clips().find((x) => x.id === id);
      const n = world.pieces.push({ id, offset, size: piece.size });
      const how = sending ? sending(n, { id, offset, size: piece.size }) : 'fine';
      await new Promise((r) => { setTimeout(r, 1); });
      if (page.closed || this.over || how === 'stuck') return;
      if (how === 'drop') { this.over = true; this.onerror(); return; }
      this.upload.onprogress({ loaded: piece.size });
      this.upload.onload();
      let out = [409, { uploaded_bytes: c.uploaded_bytes }];
      if (offset === c.uploaded_bytes) {
        c.uploaded_bytes += piece.size;
        if (c.uploaded_bytes === c.size) c.upload_status = 'ready';
        out = [200, { uploaded_bytes: c.uploaded_bytes, done: c.upload_status === 'ready' }];
      }
      if (how === 'lost') { this.over = true; this.onerror(); return; } // it got there, but the answer didn't come back
      if (Array.isArray(how)) out = how;
      this.over = true;
      [this.status, this.responseText] = [out[0], typeof out[1] === 'string' ? out[1] : JSON.stringify(out[1])];
      this.onload();
    }
  }
  const box = vm.createContext({
    document: { visibilityState: 'visible', hidden: false, getElementById: el, addEventListener: listen, removeEventListener: unlisten, querySelectorAll: () => [], querySelector: () => null, createElement: () => ({}) },
    addEventListener: listen,
    removeEventListener: unlisten,
    navigator: {
      onLine: true,
      wakeLock: { request: async () => { awake.now += 1; awake.asked += 1; return { addEventListener() {}, release: async () => { awake.now -= 1; } }; } },
      locks: { request: async (key, _o, fn) => { if (world.held.has(key)) return fn(null); world.held.add(key); try { return await fn({}); } finally { world.held.delete(key); } } },
    },
    localStorage: { getItem: (k) => (world.local.has(k) ? world.local.get(k) : null), setItem: (k, v) => world.local.set(k, v), removeItem: (k) => world.local.delete(k) },
    api: async (url, o = {}) => {
      if (answer) { const a = await answer(url, o); if (a !== undefined) return a; }
      if (url === '/ai-uploads') return plain({ ads: world.sets, jobs: [], kinds: [{ key: 'core', label: 'Core products' }], styles: [], worker: {}, dropbox: { connected: true } });
      if (url === '/ai-uploads/make') { const { set_id: id } = JSON.parse(o.body); world.made = [...(world.made || []), id]; world.sets = world.sets.filter((s) => s.id !== id); }
      return {};
    },
    fetch: async () => ({ ok: true, json: async () => ({}) }),
    toast: (text, bad = false) => said.push([text, Boolean(bad)]),
    showPasswordScreen: () => said.push(['signed out', true]),
    escapeHtml: (s) => String(s == null ? '' : s),
    state: { currentUser: { id: 7 }, restrictedModules: [] },
    DPV_CHEVRON: '',
    XMLHttpRequest: XHR,
    AbortSignal,
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
    indexedDB: null,
    setTimeout: (fn, ms) => hold(setTimeout(() => { if (!page.closed) fn(); }, ms / SPEED)),
    clearTimeout,
    setInterval: (fn, ms) => hold(setInterval(() => { if (!page.closed) fn(); }, ms / SPEED)),
    clearInterval,
    console,
  });
  box.window = box;
  vm.runInContext(`Date.now = () => ${start};`, box);
  box.realNow = () => start + (Date.now() - start) * SPEED;
  vm.runInContext('Date.now = () => realNow();', box);
  for (const f of ['aiBuilder.js', 'uploads.js', 'metaUpload.js', 'clipAds.js']) vm.runInContext(read('public', f), box);
  // the browser's own store, as a plain list; and nothing here opens a video
  box.kept = {
    put: (row, key) => { world.store.set(key, row); return {}; },
    delete: (key) => { world.store.delete(key); return {}; },
    getAllKeys: () => ({ result: [...world.store.keys()] }),
    getAll: () => ({ result: [...world.store.values()] }),
  };
  vm.runInContext(`upFiles.act = async (mode, fn) => { const asked = fn(kept); return asked && asked.result; };
    muReadVideo = async () => ({ url: 'blob:y', thumb: null, seconds: 3, frames: [] });
    aicWorkerPill = () => {}; caSongRender = () => {}; caAdsRender = () => {}; caBarRender = () => {}; caCardHtml = () => '';`, box);
  const until = async (what, code) => {
    for (let i = 0; i < 1500; i += 1) { if (vm.runInContext(code, box)) return; await new Promise((r) => { setTimeout(r, 2); }); }
    assert.fail(`${what}: never happened`);
  };
  const close = () => {
    if (page.closed) return;
    page.closed = true;
    timers.forEach((t) => { clearTimeout(t); clearInterval(t); });
    world.held.clear();
  };
  const it = { box, run: (code) => vm.runInContext(code, box), el, said, awake, on, until, close };
  open.push(it);
  return it;
}
const file = (name, size) => ({ name, size, slice: (a, b) => ({ size: Math.min(b, size) - a, arrayBuffer: async () => new ArrayBuffer(1) }) });
const clip = (id, setId, size, more = {}) => ({ id, set_id: setId, file_name: `IMG_${id}.MOV`, size, upload_status: 'uploading', uploaded_bytes: 0, seconds: 3, has_thumb: true, ...more });
const set = (id, clips, details = {}) => ({ id, details: { name: `Ad ${id}`, kind: 'core', style: '', hook: '', notes: '', song: null, ...details }, clips });
const keptRow = (f, by = 7, at = Date.now()) => ({ file: f, size: f.size, by, at });

test('a piece that gets stuck is noticed and sent again, and nobody has to press anything', async () => {
  const world = { sets: [set(1, [clip(17, 1, 20 * MB)])] };
  const p = openPage(world, { sending: (n) => (n === 2 ? 'stuck' : 'fine') });
  world.store.set('clip-17', keptRow(file('IMG_17.MOV', 20 * MB)));
  await p.run('loadAiBuilderPage()');
  await p.until('the clip gets in', "caState.ads[0].clips[0].upload_status === 'ready'");
  assert.deepEqual(world.pieces.map((x) => x.offset / MB), [0, 8, 8, 12], 'the stuck piece again, smaller, then on from there');
  assert.equal(world.store.size, 0, "the browser's copy goes once it's in");
  assert.equal(p.said.length, 0);
});

test('losing the internet for a long time stops nothing: it says so, waits, and carries on', async () => {
  const world = { sets: [set(1, [clip(17, 1, 10 * MB)])] };
  let texts = '';
  const p = openPage(world, { sending: (n) => { texts += `|${p.el('ca-pct-17').textContent}`; return n > 1 && n < 30 ? 'drop' : 'fine'; } });
  world.store.set('clip-17', keptRow(file('IMG_17.MOV', 10 * MB)));
  await p.run('loadAiBuilderPage()');
  await p.until('the clip gets in', "caState.ads[0].clips[0].upload_status === 'ready'");
  assert.match(texts, /No connection\. It carries on by itself\./);
  assert.ok(Math.min(...world.pieces.map((x) => x.size)) >= MB, 'never smaller than 1 MB');
});

test('an answer lost on the way back, and the app being updated, are carried on from', async () => {
  const world = { sets: [set(1, [clip(17, 1, 30 * MB)])] };
  const p = openPage(world, { sending: (n) => (n === 1 ? 'lost' : n === 3 ? [502, '<html>Application failed to respond</html>'] : 'fine') });
  world.store.set('clip-17', keptRow(file('IMG_17.MOV', 30 * MB)));
  await p.run('loadAiBuilderPage()');
  await p.until('the clip gets in', "caState.ads[0].clips[0].upload_status === 'ready'");
  assert.equal(p.run('caState.local.get(17).error'), null);
});

test('a real problem is still told: the app says no, or the file has been moved', async () => {
  const world = { sets: [set(1, [clip(17, 1, 5 * MB), clip(18, 1, 5 * MB)])] };
  const p = openPage(world, { sending: (_n, x) => (x.id === 17 ? [404, { error: "That clip isn't there any more." }] : 'drop') });
  world.store.set('clip-17', keptRow(file('IMG_17.MOV', 5 * MB)));
  const moved = file('IMG_18.MOV', 5 * MB);
  moved.slice = () => ({ size: 5 * MB, arrayBuffer: async () => { throw new Error('NotReadableError'); } });
  world.store.set('clip-18', keptRow(moved));
  await p.run('loadAiBuilderPage()');
  await p.until('both stop', 'caState.uploading === 0 && caState.local.get(18).error');
  assert.equal(p.run('caState.local.get(17).error'), "That clip isn't there any more.");
  assert.match(p.run('caState.local.get(18).error'), /can't be read any more\. Drag it in again/);
});

test('a refresh carries on where it was, two at a time, and the ads asked for still get made', async () => {
  const world = { sets: [set(1, [clip(17, 1, 20 * MB), clip(18, 1, 3 * MB)]), set(2, [clip(19, 2, 3 * MB)])] };
  const before = openPage(world, { sending: (n) => (n > 3 ? 'stuck' : 'fine') });
  [17, 18, 19].forEach((id) => world.store.set(`clip-${id}`, keptRow(file(`IMG_${id}.MOV`, id === 17 ? 20 * MB : 3 * MB))));
  await before.run('loadAiBuilderPage()');
  assert.equal(before.run('caState.uploading'), 2);
  before.run('caMakeAll()');
  await before.until('a few pieces are in', 'caClip(17).uploaded_bytes > 0');
  before.close(); // refreshed
  const had = world.sets[0].clips[0].uploaded_bytes;
  assert.ok(had > 0 && had < 20 * MB);
  world.pieces.length = 0;

  const after = openPage(world);
  await after.run('upResume()'); // the app opens on the Dashboard
  await after.until('both ads are made', 'caState.ads.length === 1 && !caState.ads[0].id');
  assert.deepEqual([...world.made].sort(), [1, 2]);
  assert.equal(world.pieces.find((x) => x.id === 17).offset, had, 'from where it had got to');
  assert.equal(world.store.size, 0);
  assert.deepEqual(JSON.parse(world.local.get('wndrr-clip-ads-going')), {});
});

test('clips the browser has no copy of: dropped in all together, each goes back to its own ad', async () => {
  const world = { sets: [set(1, [clip(17, 1, 3 * MB), clip(18, 1, 2 * MB, { upload_status: 'ready', uploaded_bytes: 2 * MB })]), set(2, [clip(19, 2, 3 * MB)]), set(3, [clip(20, 3, 3 * MB, { file_name: 'IMG_17.MOV' })])] };
  const p = openPage(world);
  await p.run('loadAiBuilderPage()');
  assert.match(p.el('ca-stopped').innerHTML, /<b>3 clips stopped part-way\.<\/b> Drag them all in here at once/);
  p.box.files = [file('IMG_17.MOV', 3 * MB), file('IMG_19.MOV', 3 * MB), file('New.MOV', 4 * MB), file('IMG_19.MOV', 99)];
  assert.deepEqual(plain(p.run('caPutBack(files, caState.ads[1]).map((f) => [f.name, f.size])')), [['New.MOV', 4 * MB], ['IMG_19.MOV', 99]], 'only the very same file');
  assert.equal(p.said[0][0], '3 clips carrying on.', 'the same clip in two ads carries on in both');
  await p.until('all in', "caState.ads.every((a) => a.clips.every((c) => c.upload_status === 'ready'))");
  assert.equal(p.el('ca-stopped').hidden, true);
  // a file dropped on a card that has it already is that card's business, even while another ad's copy is stopped
  p.run("caState.ads[1].clips.push({ ...caState.ads[0].clips[1], id: 30, upload_status: 'uploading' }); files = [files[0]]; files[0].name = 'IMG_18.MOV'; files[0].size = caState.ads[0].clips[1].size;");
  assert.equal(p.run('caPutBack(files, caState.ads[0]).length'), 1);
});

test('two windows never send the same clip at once, and the second takes over when the first is closed', async () => {
  const world = { store: new Map(), sets: [set(1, [clip(17, 1, 3 * MB)])] };
  world.store.set('clip-17', keptRow(file('IMG_17.MOV', 3 * MB)));
  world.held = new Set(['wndrr-upload-clip-17']); // the first window has it
  const p = openPage(world);
  await p.run('loadAiBuilderPage()');
  await p.until('it says so', 'caState.local.get(17).elsewhere === true && caState.uploading === 0');
  assert.match(p.run('caClipHtml(caClip(17))'), /Uploading in another window of the app/);
  assert.equal(world.pieces.length, 0);
  world.held.clear();
  await p.until('it takes over', "caClip(17).upload_status === 'ready'");
});

test('the computer is kept awake only while something is uploading', async () => {
  const world = { sets: [set(1, [clip(17, 1, 20 * MB)])] };
  const p = openPage(world);
  world.store.set('clip-17', keptRow(file('IMG_17.MOV', 20 * MB)));
  await p.run('loadAiBuilderPage()');
  await p.until('awake', 'Boolean(upAwake.lock)');
  await p.until('the clip gets in', "caClip(17).upload_status === 'ready' && !caState.uploading && !upAwake.lock");
  assert.deepEqual([p.awake.now, p.awake.asked], [0, 1]);
});

test('staying awake is asked for while the clips are being dropped in, the only moment Safari says yes', async () => {
  const world = { sets: [set(1, [])] };
  const p = openPage(world, {
    answer: async (url, o) => {
      if (url !== '/ai-uploads/videos') return undefined;
      world.sets[0].clips.push(clip(40, 1, JSON.parse(o.body).size));
      return { video: { ...world.sets[0].clips[0] } };
    },
  });
  await p.run('loadAiBuilderPage()');
  p.box.files = [file('IMG_40.MOV', 3 * MB)];
  p.run('caAddFiles(files, caState.ads[0])');
  assert.equal(p.awake.asked, 1, 'at once, not after the clip has been read');
  p.on.click.forEach((fn) => fn());
  await p.until('it lets go when all is in', "caState.ads[0].clips.length === 1 && caReady(caState.ads[0].clips[0]) && !upAwake.lock");
  assert.equal(p.awake.now, 0);
});

test("copies are only for this person's unfinished clips, take at most 3 GB, and a browser that can't keep them changes nothing", async () => {
  const world = { store: new Map(), sets: [set(1, [clip(17, 1, 3 * MB, { upload_status: 'ready', uploaded_bytes: 3 * MB }), clip(18, 1, 3 * MB)])] };
  world.store.set('clip-17', keptRow(file('IMG_17.MOV', 3 * MB))); // in already
  world.store.set('clip-18', keptRow(file('IMG_18.MOV', 4 * MB))); // not the same file
  world.store.set('clip-50', keptRow(file('IMG_50.MOV', 3 * MB), 8)); // someone else's, today
  world.store.set('clip-51', keptRow(file('IMG_51.MOV', 3 * MB), 8, Date.now() - 5 * 24 * 3600 * 1000)); // someone else's, long ago
  const p = openPage(world);
  await p.run('loadAiBuilderPage()');
  await p.until('cleared', 'caState.loaded');
  await new Promise((r) => { setTimeout(r, 20); });
  assert.deepEqual([...world.store.keys()], ['clip-50']);
  assert.equal(world.pieces.length, 0);
  // 3 GB at most; the next one is kept once there's room
  p.box.big = [file('a', 2048 * MB), file('b', 1500 * MB), file('c', 10 * MB)];
  await p.run("upFiles.sizes.clear(); big.forEach((f) => upFiles.keep(`clip-9${f.name}`, f)); upFiles.line");
  assert.deepEqual([...world.store.keys()].sort(), ['clip-50', 'clip-9a', 'clip-9c']);
  await p.run("upFiles.drop('clip-9a')");
  await p.run('upFiles.line');
  assert.ok(world.store.has('clip-9b'));
  // a private window: Safari never answers
  await p.run("upFiles.act = () => Promise.reject(new Error('no answer')); upFiles.keep('clip-77', big[2])");
  assert.equal(p.run('upFiles.off'), true);
  assert.deepEqual(plain(await p.run('upFiles.list()')), []);
});

test('a still on its row gives up and says so, rather than waiting for ever', async () => {
  const world = { sets: [set(1, [clip(17, 1, 3 * MB)])] };
  const p = openPage(world, { sending: () => 'drop' });
  p.box.f = file('a.jpg', 3 * MB);
  await assert.rejects(p.run("muSendFile({ base: '/api/concept-stills', id: 17, file: f, show() {} })"), /the connection keeps dropping/);
  assert.equal(world.pieces.length, 6);
});

test('the page loads uploads.js before the pages that use it, and nothing of a big file is ever read whole', () => {
  const html = read('public/index.html');
  assert.ok(html.indexOf('src="uploads.js"') > 0 && html.indexOf('src="uploads.js"') < html.indexOf('src="metaUpload.js"'));
  assert.match(read('public/app.js'), /upResume\(\)/);
  assert.equal(mu.CHUNK_BYTES, 8 * MB);
  assert.doesNotMatch(read('public/uploads.js'), /readAsArrayBuffer|\.arrayBuffer\(/);
});
