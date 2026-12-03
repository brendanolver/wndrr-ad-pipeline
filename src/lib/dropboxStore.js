// The app's one Dropbox connection (v2.0.7): stored in dropbox_connection, with a short-lived access token
// kept in memory and refreshed as needed. See src/lib/dropbox.js for the Dropbox calls themselves.
const { pool } = require('../db');
const dbx = require('./dropbox');

const PENDING_MINUTES = 30;
let cached = null; // { sealed, token, expiresAt }

const localRoot = () => process.env.DROPBOX_LOCAL_ROOT || null;
const localBase = () => process.env.DROPBOX_LOCAL_BASE || '/WNDRR';

function notConnected(message = "Dropbox isn't connected yet. An admin connects it once, from any product's AI Ads section.") {
  return Object.assign(new Error(message), { status: 409, code: 'dropbox_not_connected' });
}

async function row() {
  return (await pool.query('SELECT * FROM dropbox_connection WHERE id = 1')).rows[0] || null;
}

async function status() {
  if (localRoot()) return { connected: true, local: true, account_name: 'Test folder on this computer', base_path: localBase(), app_key_set: true };
  const r = await row();
  const connected = Boolean(r && r.refresh_token_enc);
  return {
    connected,
    local: false,
    account_name: connected ? r.account_name : null,
    base_path: connected ? r.base_path : null,
    app_key_set: Boolean(r && r.app_key),
    connected_at: connected ? r.connected_at : null,
  };
}

async function accessToken(r) {
  if (cached && cached.sealed === r.refresh_token_enc && cached.expiresAt - Date.now() > 10 * 60 * 1000) return cached;
  const refresh = dbx.unseal(r.refresh_token_enc);
  if (!refresh) throw notConnected('Dropbox needs connecting again (the saved connection could not be opened).');
  let t;
  try {
    t = await dbx.refreshAccess(r.app_key, refresh);
  } catch (err) {
    if (err.status === 400 || err.status === 401) throw notConnected('Dropbox needs connecting again (access was removed or expired).');
    throw err;
  }
  cached = { sealed: r.refresh_token_enc, token: t.access_token, expiresAt: Date.now() + Number(t.expires_in || 14400) * 1000 };
  return cached;
}

// A ready-to-use client and the WNDRR folder, or a 409 error saying what's missing.
async function connected() {
  if (localRoot()) return { client: new dbx.LocalDropbox(localRoot()), base: localBase(), local: true };
  const r = await row();
  if (!r || !r.refresh_token_enc) throw notConnected();
  if (!r.base_path) throw notConnected("Dropbox is connected, but the WNDRR folder (the one with AI ADS BUILDER inside) hasn't been found. An admin can set it in the AI Ads section.");
  const { token } = await accessToken(r);
  return { client: new dbx.DropboxClient({ accessToken: token, rootNamespaceId: r.root_namespace_id }), base: r.base_path, local: false };
}

// For the cloud video maker: an access token that lasts a few hours, never the refresh token.
async function tokenForWorker() {
  if (localRoot()) return { local_root: localRoot(), base_path: localBase() };
  const r = await row();
  if (!r || !r.refresh_token_enc || !r.base_path) throw notConnected();
  const t = await accessToken(r);
  return { access_token: t.token, expires_at: new Date(t.expiresAt).toISOString(), root_namespace_id: r.root_namespace_id, base_path: r.base_path };
}

// Step 1 of connecting: remember the app key and a PKCE verifier, and send the admin to Dropbox.
async function startConnect(appKey) {
  const { verifier, challenge } = dbx.pkcePair();
  await pool.query(
    `INSERT INTO dropbox_connection (id, app_key, pending_verifier_enc, pending_at, updated_at)
     VALUES (1, $1, $2, now(), now())
     ON CONFLICT (id) DO UPDATE SET app_key = EXCLUDED.app_key, pending_verifier_enc = EXCLUDED.pending_verifier_enc,
       pending_at = now(), updated_at = now()`,
    [appKey.trim(), dbx.seal(verifier)]
  );
  return dbx.authorizeUrl(appKey.trim(), challenge);
}

// The WNDRR folder: the parent of "AI ADS BUILDER".
async function findBase(client) {
  if (process.env.DROPBOX_WNDRR_PATH) return process.env.DROPBOX_WNDRR_PATH;
  for (const p of ['/WNDRR', '/KOH Industries/WNDRR']) {
    const m = await client.getMetadata(p).catch(() => null);
    if (m && m['.tag'] === 'folder' && await client.getMetadata(`${m.path_display}/AI ADS BUILDER`).catch(() => null)) return m.path_display;
  }
  const hits = (await client.search('AI ADS BUILDER').catch(() => []))
    .filter((m) => m['.tag'] === 'folder' && String(m.name).toLowerCase() === 'ai ads builder')
    .sort((a, b) => a.path_display.length - b.path_display.length);
  return hits.length ? hits[0].path_display.replace(/\/[^/]+$/, '') || '/' : null;
}

// Step 2: the code Dropbox showed -> a stored refresh token, the team-space root, and the WNDRR folder.
async function finishConnect(code, userId) {
  const r = await row();
  if (!r || !r.app_key || !r.pending_verifier_enc) throw Object.assign(new Error('Start again: press Connect Dropbox first.'), { status: 400 });
  if (Date.now() - new Date(r.pending_at).getTime() > PENDING_MINUTES * 60 * 1000) throw Object.assign(new Error('That took a while, so it timed out. Press Connect Dropbox again.'), { status: 400 });
  const verifier = dbx.unseal(r.pending_verifier_enc);
  if (!verifier) throw Object.assign(new Error('Start again: press Connect Dropbox first.'), { status: 400 });
  let tokens;
  try {
    tokens = await dbx.exchangeCode(r.app_key, code, verifier);
  } catch (err) {
    throw Object.assign(new Error(err.status === 400 ? "Dropbox didn't accept that code. Press Connect Dropbox and copy the new code." : err.message), { status: 400 });
  }
  const plain = new dbx.DropboxClient({ accessToken: tokens.access_token });
  const account = await plain.rpc('users/get_current_account');
  const info = account.root_info || {};
  const rootNs = info.root_namespace_id && info.root_namespace_id !== info.home_namespace_id ? String(info.root_namespace_id) : null;
  const base = await findBase(new dbx.DropboxClient({ accessToken: tokens.access_token, rootNamespaceId: rootNs }));
  await pool.query(
    `UPDATE dropbox_connection SET refresh_token_enc = $1, account_name = $2, root_namespace_id = $3, base_path = $4,
       pending_verifier_enc = NULL, pending_at = NULL, connected_by_user_id = $5, connected_at = now(), updated_at = now()
     WHERE id = 1`,
    [dbx.seal(tokens.refresh_token), (account.name && account.name.display_name) || account.email || 'Dropbox', rootNs, base, userId]
  );
  cached = null;
  return status();
}

// An admin points at the WNDRR folder by hand (when it wasn't found by itself).
async function setBase(basePath) {
  const { client } = await connectedIgnoringBase();
  const m = await client.getMetadata(basePath);
  if (!m || m['.tag'] !== 'folder') throw Object.assign(new Error(`Dropbox has no folder at "${basePath}".`), { status: 400 });
  await pool.query('UPDATE dropbox_connection SET base_path = $1, updated_at = now() WHERE id = 1', [m.path_display]);
  return status();
}

async function connectedIgnoringBase() {
  const r = await row();
  if (!r || !r.refresh_token_enc) throw notConnected();
  const { token } = await accessToken(r);
  return { client: new dbx.DropboxClient({ accessToken: token, rootNamespaceId: r.root_namespace_id }) };
}

async function disconnect() {
  await pool.query(
    `UPDATE dropbox_connection SET refresh_token_enc = NULL, account_name = NULL, root_namespace_id = NULL, base_path = NULL,
       pending_verifier_enc = NULL, pending_at = NULL, connected_at = NULL, updated_at = now() WHERE id = 1`
  );
  cached = null;
}

module.exports = { status, connected, tokenForWorker, startConnect, finishConnect, setBase, disconnect, notConnected };
