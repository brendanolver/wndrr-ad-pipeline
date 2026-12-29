// Uploads that keep going (v3.1.4). Shared by the AI Ads Builder's clips (clipAds.js), Meta Upload (metaUpload.js) and the stills (stills.js).
// (WNDRR, 29 Dec 2026: "fix the uploads so they dont keep stopping". That day a 463 MB clip got in at 2:21pm, then the page was paused in the
// background and nothing was sent for 12 minutes; it carried on by itself the second the page was looked at again, but a refresh in that same
// second lost all 26 clips still to go, because only the page had them.)
//
//   upPiece      sends one piece and notices when it has stopped moving, so a dead connection is dropped and the piece is sent again
//   upPause      the wait before trying again, cut short when the internet is back or the page is looked at again
//   upKeepAwake  the screen (so the computer) doesn't go to sleep by itself while something is uploading and the page is on screen
//   upFiles      a copy of each file still to go, kept by the browser until it's in, so a refresh carries on where it was. Only a help: with no
//                room, or in a private window (where Safari never answers), the upload goes ahead without it
//   upAlone      two windows of the app never send the same file at once
//   upResume     after a refresh the app opens on the Dashboard: what was uploading carries on from there

const UP_STALL_MS = 30 * 1000; // a piece that hasn't moved for this long is sent again
const UP_ANSWER_MS = 2 * 60 * 1000; // all of it has gone, and the app is passing it on to Dropbox
const UP_MIN_PIECE = 1024 * 1024; // a poor connection gets smaller pieces, so less has to be sent again
const UP_MAX_NOS = 8; // times in a row the app or Dropbox can say no before it's told as a problem
const UP_KEEP_MAX = 3 * 1024 * 1024 * 1024; // the most kept in the browser at once; the rest are kept as these get in
const UP_ELSEWHERE = Symbol('uploading in another window');

// One piece. moved(bytes) as it goes. -> { status, body }, or null when the connection dropped or stopped moving.
function upPiece({ url, piece, moved = () => {}, stallMs = UP_STALL_MS, answerMs = UP_ANSWER_MS }) {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    let last = Date.now();
    let sent = false;
    let watch = null;
    const end = (answer) => { clearInterval(watch); resolve(answer); };
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = (e) => { last = Date.now(); moved(e.loaded); };
    xhr.upload.onload = () => { last = Date.now(); sent = true; };
    xhr.onload = () => {
      let body = {};
      try { body = JSON.parse(xhr.responseText) || {}; } catch { /* not from the app itself */ }
      end({ status: xhr.status, body });
    };
    xhr.onerror = () => end(null);
    xhr.onabort = () => end(null);
    watch = setInterval(() => { if (Date.now() - last > (sent ? answerMs : stallMs)) xhr.abort(); }, 1000);
    xhr.send(piece);
  });
}

function upPause(ms) {
  return new Promise((resolve) => {
    let timer = null;
    const go = () => {
      if (navigator.onLine === false) return;
      clearTimeout(timer);
      window.removeEventListener('online', go);
      document.removeEventListener('visibilitychange', go);
      resolve();
    };
    timer = setTimeout(() => { window.removeEventListener('online', go); document.removeEventListener('visibilitychange', go); resolve(); }, ms);
    window.addEventListener('online', go);
    document.addEventListener('visibilitychange', go);
  });
}

// ---------- Awake ----------
const upAwake = { by: new Set(), lock: null, asking: false };
function upKeepAwake(who, on) {
  if (on) upAwake.by.add(who); else upAwake.by.delete(who);
  upAwakeCheck();
}
async function upAwakeCheck() {
  if (!upAwake.by.size) {
    if (upAwake.lock) upAwake.lock.release().catch(() => {});
    upAwake.lock = null;
    return;
  }
  if (upAwake.lock || upAwake.asking || !navigator.wakeLock || document.visibilityState !== 'visible') return;
  upAwake.asking = true;
  try {
    const lock = await navigator.wakeLock.request('screen');
    lock.addEventListener('release', () => { if (upAwake.lock === lock) upAwake.lock = null; }); // the browser lets go when the page is hidden
    upAwake.lock = lock;
  } catch { /* on battery saver, or the browser can't */ }
  upAwake.asking = false;
  if (!upAwake.by.size) upAwakeCheck();
}
document.addEventListener('visibilitychange', upAwakeCheck);
// Safari only says yes just after a click, a key or a drop, so it's asked again at the next one
['click', 'keydown'].forEach((kind) => document.addEventListener(kind, upAwakeCheck, true));

// ---------- The files still to go ----------
const upWithin = (promise, ms) => Promise.race([promise, new Promise((_, no) => { setTimeout(() => no(new Error('no answer')), ms); })]);
const upMe = () => (typeof state !== 'undefined' && state.currentUser ? state.currentUser.id : null);
const upFiles = {
  db: null,
  off: false, // this browser can't, or has no room: not asked again
  sizes: new Map(), // what's kept: key -> bytes
  later: new Map(), // no room yet: key -> file
  gone: new Set(), // got in (or taken off) while their copy was still being made
  line: Promise.resolve(),

  open() {
    if (!this.db) {
      this.db = upWithin(new Promise((ok, no) => {
        const r = indexedDB.open('wndrr-uploads', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('files');
        r.onsuccess = () => ok(r.result);
        r.onerror = () => no(r.error);
      }), 5000);
    }
    return this.db;
  },
  async act(mode, fn, ms = 5000) {
    if (this.off) throw new Error('off');
    const db = await this.open();
    return upWithin(new Promise((ok, no) => {
      const t = db.transaction('files', mode);
      const asked = fn(t.objectStore('files'));
      t.oncomplete = () => ok(asked && asked.result);
      t.onerror = () => no(t.error);
      t.onabort = () => no(t.error || new Error('stopped'));
    }), ms);
  },

  // One after another, in the background. A file that doesn't fit yet is kept when one of the others is in.
  keep(key, file) {
    this.gone.delete(key);
    this.line = this.line.then(async () => {
      if (this.off || this.sizes.has(key) || this.gone.has(key)) return;
      let held = 0;
      this.sizes.forEach((n) => { held += n; });
      if (held + file.size > UP_KEEP_MAX) { this.later.set(key, file); return; }
      this.sizes.set(key, file.size);
      try {
        const room = navigator.storage && navigator.storage.estimate ? await upWithin(navigator.storage.estimate(), 3000) : null;
        if (room && room.quota && room.quota - room.usage < file.size * 2) { this.sizes.delete(key); return; }
        await this.act('readwrite', (s) => s.put({ file, size: file.size, by: upMe(), at: Date.now() }, key), 60 * 1000);
        if (this.gone.has(key)) await this.drop(key);
      } catch {
        this.sizes.delete(key);
        this.off = true;
      }
    });
    return this.line;
  },
  async drop(key) {
    this.gone.add(key);
    this.later.delete(key);
    if (!this.sizes.has(key)) return;
    try { await this.act('readwrite', (s) => s.delete(key)); this.sizes.delete(key); } catch { /* it's cleared the next time the page opens */ }
    const waiting = [...this.later];
    this.later.clear();
    waiting.forEach(([k, file]) => this.keep(k, file));
  },
  // [{ key, file }] of this person's, from before a refresh. Someone else's on the same computer are cleared after 3 days.
  async list() {
    try {
      const [keys, rows] = await Promise.all([this.act('readonly', (s) => s.getAllKeys()), this.act('readonly', (s) => s.getAll())]);
      const mine = [];
      keys.forEach((key, i) => {
        const row = rows[i];
        if (!row || !row.file) return;
        this.sizes.set(key, row.size);
        if (row.by === upMe()) mine.push({ key, file: row.file });
        else if (Date.now() - row.at > 3 * 24 * 60 * 60 * 1000) this.drop(key);
      });
      return mine;
    } catch {
      return [];
    }
  },
};
// Of the files kept with this start to their name ("clip-"), the ones wanted (key -> its size), and the rest cleared.
function upWanted(kept, start, wanted) {
  const found = new Map();
  kept.filter((k) => k.key.startsWith(start)).forEach(({ key, file }) => {
    if (wanted.has(key) && wanted.get(key) === file.size) found.set(key, file); else upFiles.drop(key);
  });
  return found;
}

// ---------- One window at a time ----------
function upAlone(key, send) {
  if (!navigator.locks) return send();
  return navigator.locks.request(`wndrr-upload-${key}`, { ifAvailable: true }, (lock) => (lock ? send() : UP_ELSEWHERE));
}

// ---------- After a refresh ----------
async function upResume() {
  const kept = await upFiles.list();
  if (!kept.length) return;
  const can = (module) => !((typeof state !== 'undefined' && state.restrictedModules) || []).includes(module);
  if (kept.some((k) => k.key.startsWith('clip-')) && can('ai-builder') && !caState.loaded) loadAiBuilderPage();
  if (kept.some((k) => k.key.startsWith('meta-')) && can('meta-upload') && !muState.loaded) muLoad();
}
