// Dropbox for the cloud ads maker (v2.0.7).
// An admin connects the team's Dropbox once (PKCE, so no app secret is needed). The app then finds raw
// footage, saves uploaded songs, and hands the cloud video maker short-lived access tokens. Only the
// refresh token is stored, sealed with a key derived from SESSION_SECRET. See docs/ai-ads-builder.md.
//
// DROPBOX_LOCAL_ROOT (local testing only): read and write a folder on this computer instead of Dropbox.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');

const API = 'https://api.dropboxapi.com';
const CONTENT = 'https://content.dropboxapi.com';
const TIMEOUT_MS = 60 * 1000;

const base64url = (buf) => Buffer.from(buf).toString('base64url');

// PKCE: a random verifier kept on our side, and its SHA-256 sent to Dropbox.
function pkcePair() {
  const verifier = base64url(crypto.randomBytes(48));
  const challenge = base64url(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

function authorizeUrl(appKey, challenge) {
  const q = new URLSearchParams({
    client_id: appKey,
    response_type: 'code',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    token_access_type: 'offline',
  });
  return `https://www.dropbox.com/oauth2/authorize?${q}`;
}

// A Dropbox app key: letters and numbers only (it's public, unlike a secret).
function validAppKey(key) {
  return typeof key === 'string' && /^[a-z0-9]{8,40}$/i.test(key.trim());
}

// Dropbox-API-Arg travels in an HTTP header, so anything outside plain ASCII must be \u-escaped.
function headerJson(value) {
  return JSON.stringify(value).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

// One folder or file name: no slashes, no control characters, no leading dots, not too long.
function safeName(name, max = 120) {
  return String(name == null ? '' : name)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, max)
    .trim();
}

// "/A/B" + "C D" + "E" -> "/A/B/C D/E"
function joinPath(...parts) {
  const joined = parts.map((p) => String(p || '').replace(/^\/+|\/+$/g, '')).filter(Boolean).join('/');
  return `/${joined}`;
}

// True when `child` is `parent` or inside it (Dropbox paths ignore case). Rejects "..".
function isInside(child, parent) {
  if (typeof child !== 'string' || typeof parent !== 'string' || !child.startsWith('/')) return false;
  if (child.split('/').some((seg) => seg === '..' || seg === '.')) return false;
  const c = child.toLowerCase().replace(/\/+$/, '');
  const p = parent.toLowerCase().replace(/\/+$/, '');
  return c === p || c.startsWith(`${p}/`);
}

// ---------- Secrets at rest ----------
function sealKey() {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error('SESSION_SECRET is not set.');
  return crypto.createHash('sha256').update(`dropbox:${secret}`).digest();
}

function seal(text) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', sealKey(), iv);
  const data = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
  return `v1.${base64url(iv)}.${base64url(cipher.getAuthTag())}.${base64url(data)}`;
}

// Back to the text, or null if it can't be opened (e.g. SESSION_SECRET changed: connect again).
function unseal(sealed) {
  try {
    const [v, iv, tag, data] = String(sealed || '').split('.');
    if (v !== 'v1') return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', sealKey(), Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

// ---------- Talking to Dropbox ----------
class DropboxError extends Error {
  // correctOffset (v3.1.4): how much of an upload Dropbox has, when it says a piece doesn't follow on from it
  constructor(message, status, summary, correctOffset = null) {
    super(message);
    this.status = status;
    this.summary = summary || '';
    this.correctOffset = Number.isSafeInteger(correctOffset) ? correctOffset : null;
  }
}

async function readError(res) {
  const text = await res.text().catch(() => '');
  let summary = text;
  let offset = null;
  try {
    const { error_summary: said, error } = JSON.parse(text);
    summary = said || text;
    offset = error && typeof error === 'object' ? (error.lookup_failed || error).correct_offset : null;
  } catch { /* plain text */ }
  return new DropboxError(`Dropbox said: ${String(summary).slice(0, 200) || res.status}`, res.status, summary, offset);
}

// Code (from the Dropbox approval page) -> tokens.
async function exchangeCode(appKey, code, verifier) {
  const res = await fetch(`${API}/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code: String(code).trim(), grant_type: 'authorization_code', client_id: appKey, code_verifier: verifier }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw await readError(res);
  return res.json(); // { access_token, expires_in, refresh_token, account_id, ... }
}

async function refreshAccess(appKey, refreshToken) {
  const res = await fetch(`${API}/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: appKey }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw await readError(res);
  return res.json(); // { access_token, expires_in }
}

// Team accounts keep shared folders in the team space: aim every call at its root.
function pathRootHeader(rootNamespaceId) {
  return rootNamespaceId ? { 'Dropbox-API-Path-Root': headerJson({ '.tag': 'root', root: String(rootNamespaceId) }) } : {};
}

class DropboxClient {
  constructor({ accessToken, rootNamespaceId = null }) {
    this.accessToken = accessToken;
    this.rootNamespaceId = rootNamespaceId;
  }

  headers(extra = {}) {
    return { Authorization: `Bearer ${this.accessToken}`, ...pathRootHeader(this.rootNamespaceId), ...extra };
  }

  async rpc(endpoint, args) {
    const res = await fetch(`${API}/2/${endpoint}`, {
      method: 'POST',
      headers: this.headers(args === undefined ? {} : { 'Content-Type': 'application/json' }),
      body: args === undefined ? undefined : JSON.stringify(args),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw await readError(res);
    return res.json();
  }

  async listFolder(folder, { recursive = false } = {}) {
    let page = await this.rpc('files/list_folder', { path: folder, recursive, include_non_downloadable_files: false, limit: 2000 });
    const entries = [...page.entries];
    while (page.has_more) {
      page = await this.rpc('files/list_folder/continue', { cursor: page.cursor });
      entries.push(...page.entries);
    }
    return entries;
  }

  async getMetadata(p) {
    try {
      return await this.rpc('files/get_metadata', { path: p });
    } catch (err) {
      if (err.status === 409 && /not_found/.test(err.summary)) return null;
      throw err;
    }
  }

  async search(query) {
    const r = await this.rpc('files/search_v2', { query, options: { filename_only: true, max_results: 50, file_status: 'active' } });
    return (r.matches || []).map((m) => m.metadata && m.metadata.metadata).filter(Boolean);
  }

  // v2.2.5: moves (renames) a file or folder. Never on top of something already there: Dropbox refuses, and that error comes back.
  async move(from, to) {
    const r = await this.rpc('files/move_v2', { from_path: from, to_path: to, autorename: false, allow_ownership_transfer: false });
    return r.metadata || r;
  }

  // Makes folders (and any missing parents) in one call; ones that already exist are left alone.
  // Returns how many were new. Dropbox may finish a big batch in the background, so it's checked for up to ~30s.
  async createFolders(list) {
    if (!list.length) return { created: 0 };
    let r = await this.rpc('files/create_folder_batch', { paths: list.slice(0, 10000), autorename: false, force_async: false });
    if (r['.tag'] === 'async_job_id') {
      const id = r.async_job_id;
      for (let i = 0; i < 30 && (r['.tag'] === 'async_job_id' || r['.tag'] === 'in_progress'); i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        r = await this.rpc('files/create_folder_batch/check', { async_job_id: id });
      }
    }
    if (r['.tag'] === 'failed') throw new DropboxError("Dropbox said: couldn't make the folders", 409, JSON.stringify(r.failed || {}));
    return { created: (r.entries || []).filter((e) => e['.tag'] === 'success').length };
  }

  // v2.8.1: one file to send on (Download on the ads workspace, the full-size ad): { stream, size }
  async openDownload(p) {
    const res = await fetch(`${CONTENT}/2/files/download`, {
      method: 'POST',
      headers: this.headers({ 'Dropbox-API-Arg': headerJson({ path: p }) }),
      signal: AbortSignal.timeout(10 * TIMEOUT_MS),
    });
    if (!res.ok) throw await readError(res);
    return { stream: Readable.fromWeb(res.body), size: Number(res.headers.get('content-length')) || null };
  }

  // A direct download link to one file that works for 4 hours (v2.0.9: Meta fetches a picked ad's full-size video from it).
  async temporaryLink(p) {
    const r = await this.rpc('files/get_temporary_link', { path: p });
    return r.link;
  }

  // v2.1.8: a link to watch a video in the browser (an example ad): the same 4-hour Dropbox link.
  async playLink(p) {
    return this.temporaryLink(p);
  }

  // Up to 150 MB in one go (songs and finished ads are far smaller). Never overwrites: a clash gets " (1)".
  async upload(p, buffer) {
    const res = await fetch(`${CONTENT}/2/files/upload`, {
      method: 'POST',
      headers: this.headers({
        'Content-Type': 'application/octet-stream',
        'Dropbox-API-Arg': headerJson({ path: p, mode: 'add', autorename: true, mute: true }),
      }),
      body: buffer,
      signal: AbortSignal.timeout(5 * TIMEOUT_MS),
    });
    if (!res.ok) throw await readError(res);
    return res.json();
  }

  // v2.4.6 (Meta Upload): a big video arrives from the browser in pieces, so it goes to Dropbox in pieces too (an upload
  // session: start with the first piece, add the middle ones, finish with the last). Any size; never overwrites.
  async content(endpoint, arg, buffer) {
    const res = await fetch(`${CONTENT}/2/${endpoint}`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/octet-stream', 'Dropbox-API-Arg': headerJson(arg) }),
      body: buffer,
      signal: AbortSignal.timeout(5 * TIMEOUT_MS),
    });
    if (!res.ok) throw await readError(res);
    const text = await res.text();
    return text ? JSON.parse(text) : {};
  }

  async uploadStart(buffer) {
    return (await this.content('files/upload_session/start', { close: false }, buffer)).session_id;
  }

  async uploadAppend(sessionId, offset, buffer) {
    await this.content('files/upload_session/append_v2', { cursor: { session_id: sessionId, offset }, close: false }, buffer);
  }

  async uploadFinish(sessionId, offset, p, buffer) {
    return this.content('files/upload_session/finish', {
      cursor: { session_id: sessionId, offset },
      commit: { path: p, mode: 'add', autorename: true, mute: true },
    }, buffer);
  }
}

// The same calls against a folder on this computer (DROPBOX_LOCAL_ROOT), for testing without Dropbox.
// Follows links, so a test folder can point at real footage without copying it.
class LocalDropbox {
  constructor(root) {
    this.root = root;
  }

  local(p) {
    const full = path.resolve(this.root, `.${p}`);
    if (!full.startsWith(path.resolve(this.root))) throw new DropboxError('Outside the test folder', 400);
    return full;
  }

  entry(full, p) {
    const st = fs.statSync(full);
    return { '.tag': st.isDirectory() ? 'folder' : 'file', name: path.basename(full), path_display: p, path_lower: p.toLowerCase(), size: st.isDirectory() ? undefined : st.size, client_modified: st.isDirectory() ? undefined : st.mtime.toISOString() };
  }

  async listFolder(folder, { recursive = false } = {}) {
    const out = [];
    const walk = (p) => {
      const full = this.local(p);
      if (!fs.existsSync(full)) throw new DropboxError('Dropbox said: path/not_found/', 409, 'path/not_found/');
      for (const name of fs.readdirSync(full)) {
        if (name.startsWith('.')) continue;
        const child = joinPath(p, name);
        let e;
        try { e = this.entry(path.join(full, name), child); } catch { continue; }
        out.push(e);
        if (recursive && e['.tag'] === 'folder') walk(child);
      }
    };
    walk(folder);
    return out;
  }

  async getMetadata(p) {
    const full = this.local(p);
    return fs.existsSync(full) ? this.entry(full, p) : null;
  }

  async search(query) {
    const hits = [];
    const want = query.toLowerCase();
    const walk = (p, depth) => {
      if (depth > 4) return;
      let names = [];
      try { names = fs.readdirSync(this.local(p)); } catch { return; }
      for (const name of names) {
        if (name.startsWith('.')) continue;
        const child = joinPath(p, name);
        let e;
        try { e = this.entry(this.local(child), child); } catch { continue; }
        if (name.toLowerCase() === want) hits.push(e);
        if (e['.tag'] === 'folder') walk(child, depth + 1);
      }
    };
    walk('/', 0);
    return hits;
  }

  async createFolders(list) {
    let created = 0;
    list.forEach((p) => {
      const full = this.local(p);
      if (!fs.existsSync(full)) { fs.mkdirSync(full, { recursive: true }); created += 1; }
    });
    return { created };
  }

  async move(from, to) {
    const src = this.local(from);
    const dest = this.local(to);
    if (!fs.existsSync(src)) throw new DropboxError('Dropbox said: from_lookup/not_found/', 409, 'from_lookup/not_found/');
    if (fs.existsSync(dest)) throw new DropboxError('Dropbox said: to/conflict/folder/', 409, 'to/conflict/folder/');
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.renameSync(src, dest);
    return this.entry(dest, to);
  }

  // v2.8.1: Download, from the test folder
  async openDownload(p) {
    const full = this.local(p);
    if (!fs.existsSync(full)) throw new DropboxError('Dropbox said: path/not_found/', 409, 'path/not_found/');
    return { stream: fs.createReadStream(full), size: fs.statSync(full).size };
  }

  // Watching an example ad from a test folder: the app sends the file itself (/api/concept-examples/local-file).
  async playLink(p) {
    if (!fs.existsSync(this.local(p))) throw new DropboxError('Dropbox said: path/not_found/', 409, 'path/not_found/');
    return `/api/concept-examples/local-file?path=${encodeURIComponent(p)}`;
  }

  // A test folder has no web address Meta could download from.
  async temporaryLink(p) {
    if (!fs.existsSync(this.local(p))) throw new DropboxError('Dropbox said: path/not_found/', 409, 'path/not_found/');
    throw new DropboxError("Dropbox said: a test folder on this computer can't give Meta a download link", 409, 'local_folder');
  }

  async upload(p, buffer) {
    let full = this.local(p);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    const { dir, name, ext } = path.parse(full);
    for (let n = 1; fs.existsSync(full); n += 1) full = path.join(dir, `${name} (${n})${ext}`);
    fs.writeFileSync(full, buffer);
    return this.entry(full, joinPath(path.posix.dirname(p), path.basename(full)));
  }

  sessionFile(sessionId) {
    if (!/^[a-f0-9]{16}$/.test(String(sessionId))) throw new DropboxError('Dropbox said: upload_session/not_found', 409, 'not_found');
    return path.join(this.root, '.upload-sessions', sessionId);
  }

  async uploadStart(buffer) {
    const id = crypto.randomBytes(8).toString('hex');
    fs.mkdirSync(path.join(this.root, '.upload-sessions'), { recursive: true });
    fs.writeFileSync(this.sessionFile(id), buffer);
    return id;
  }

  async uploadAppend(sessionId, offset, buffer) {
    const file = this.sessionFile(sessionId);
    if (!fs.existsSync(file)) throw new DropboxError('Dropbox said: lookup_failed/not_found/', 409, 'lookup_failed/not_found/');
    const has = fs.statSync(file).size;
    if (has !== offset) throw new DropboxError('Dropbox said: lookup_failed/incorrect_offset/', 409, 'lookup_failed/incorrect_offset/', has);
    fs.appendFileSync(file, buffer);
  }

  async uploadFinish(sessionId, offset, p, buffer) {
    await this.uploadAppend(sessionId, offset, buffer);
    const file = this.sessionFile(sessionId);
    const saved = await this.upload(p, fs.readFileSync(file));
    fs.unlinkSync(file);
    return saved;
  }
}

module.exports = {
  pkcePair, authorizeUrl, validAppKey, headerJson, safeName, joinPath, isInside, seal, unseal,
  exchangeCode, refreshAccess, pathRootHeader, DropboxClient, LocalDropbox, DropboxError,
};
