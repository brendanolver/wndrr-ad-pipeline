'use strict';
// UGC creator import from a Google Sheets link (docs/ugc-module.md › Importing creators). GET only, and nothing is logged.
// The pasted link is never fetched as given: only the spreadsheet id and the tab (gid) are taken from it, and the request goes to Google's
// own CSV export address for that tab. A sheet shared "Anyone with the link" is read that way, without signing in. Otherwise the Pipeline's
// Google service account (the copy library's, GOOGLE_SERVICE_ACCOUNT_JSON, read-only) reads it, if the sheet is shared with that account.

const googleSheets = require('../googleSheets');
const { InputError } = require('./store');

const MAX_BYTES = 1500000;
const NOT_A_SHEET = 'Paste the link of a Google Sheet: it starts with https://docs.google.com/spreadsheets/d/';

// → { id, gid } (gid is the tab; null means the first tab)
function parseSheetLink(link) {
  let u = null;
  try { u = new URL(String(link || '').trim()); } catch (_) { /* not a link */ }
  if (!u || u.protocol !== 'https:' || u.hostname !== 'docs.google.com') throw new InputError(NOT_A_SHEET);
  const m = u.pathname.match(/^\/spreadsheets\/d\/([A-Za-z0-9_-]{20,100})(?:\/|$)/);
  if (!m) throw new InputError(NOT_A_SHEET);
  const gid = (u.hash.match(/gid=(\d{1,12})\b/) || u.search.match(/[?&]gid=(\d{1,12})\b/) || [])[1] || null;
  return { id: m[1], gid };
}

const csvExportUrl = ({ id, gid }) => `https://docs.google.com/spreadsheets/d/${id}/export?format=csv${gid ? `&gid=${gid}` : ''}`;
function fromGoogle(url) {
  try { const h = new URL(url).hostname; return h === 'docs.google.com' || h.endsWith('.googleusercontent.com'); } catch (_) { return false; }
}
const tooBig = () => new InputError('That sheet is too big to import in one go. Import it in parts of up to 500 creators.');

// A sheet shared by link comes back as CSV. A private one comes back as Google's sign-in page, which is HTML.
async function readByLink(ref, { fetchImpl = fetch, timeoutMs = 20000 } = {}) {
  let res;
  try {
    res = await fetchImpl(csvExportUrl(ref), { method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
  } catch (_) {
    return { ok: false, reason: 'network' };
  }
  const type = String((res.headers && res.headers.get('content-type')) || '');
  if (res.status !== 200 || !/^text\/(csv|plain)/i.test(type) || (res.url && !fromGoogle(res.url))) {
    return { ok: false, reason: res.status === 404 ? 'not_found' : 'not_shared' };
  }
  if (Number(res.headers.get('content-length') || 0) > MAX_BYTES) throw tooBig();
  const text = await res.text();
  if (text.length > MAX_BYTES) throw tooBig();
  return { ok: true, text };
}

async function readByServiceAccount(ref, opts) {
  const env = opts.env || process.env;
  if (!googleSheets.readCredentials(env).configured) return { ok: false, reason: 'no_account' };
  const sheetOpts = { env, fetchImpl: opts.fetchImpl, sheetId: ref.id };
  try {
    const tabs = await googleSheets.listTabs(sheetOpts);
    const tab = ref.gid ? tabs.find((t) => String(t.sheet_id) === ref.gid) : tabs[0];
    if (!tab) throw new InputError("That tab isn't in the sheet any more. Open the tab you want and copy its link again.");
    return { ok: true, rows: await googleSheets.readTab(tab.title, sheetOpts), tab: tab.title };
  } catch (err) {
    if (err instanceof googleSheets.SheetsError) return { ok: false, reason: err.code };
    throw err;
  }
}

// → { text } (CSV) or { rows }, with `via` ('link' or 'account') and, for the account, the tab's name.
// Throws an InputError that says how to share the sheet when neither way can read it.
async function readSheetLink(link, opts = {}) {
  const ref = parseSheetLink(link);
  const byLink = await readByLink(ref, opts);
  if (byLink.ok) return { text: byLink.text, via: 'link', tab: null };
  const byAccount = await readByServiceAccount(ref, opts);
  if (byAccount.ok) return { rows: byAccount.rows, via: 'account', tab: byAccount.tab };
  if (byLink.reason === 'network' && ['no_account', 'network'].includes(byAccount.reason)) {
    throw new InputError("Couldn't reach Google Sheets. Try again in a minute.", 502);
  }
  if (byLink.reason === 'not_found' && byAccount.reason !== 'forbidden') {
    throw new InputError("Google couldn't find that sheet. Check the link (copy it from the address bar with the tab you want open).");
  }
  const email = (googleSheets.readCredentials(opts.env || process.env).credentials || {}).client_email;
  throw new InputError(`The Pipeline can't open that sheet. In Google Sheets, click Share and set General access to "Anyone with the link" (Viewer)${email ? `, or share it with ${email} (Viewer)` : ''}, then try again. Or download the tab as CSV and choose the file instead.`);
}

module.exports = { parseSheetLink, csvExportUrl, readSheetLink, MAX_BYTES };
