// UGC creator import from a Google Sheets link (src/lib/ugc/sheetLink.js). Google is faked: nothing leaves the machine. Made-up people only.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const sheetLink = require('../src/lib/ugc/sheetLink');
const googleSheets = require('../src/lib/googleSheets');
const ci = require('../src/lib/ugc/creatorImport');

const ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abc';
const LINK = `https://docs.google.com/spreadsheets/d/${ID}/edit?gid=281022922#gid=281022922`;
const CSV = 'NAME,HANDLE,EMAIL\r\n,,\r\nSam Example,samexample,sam@example.com\r\n';

const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const SA = { client_email: 'pipeline-reader@wndrr.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
const ACCOUNT_ENV = { GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify(SA), GOOGLE_TOKEN_URL: 'http://mock/token', GOOGLE_SHEETS_API_BASE: 'http://mock/v4' };

const headers = (h) => ({ get: (k) => h[k.toLowerCase()] ?? null });
const csvResponse = (body, url = 'https://doc-0c-sheets.googleusercontent.com/export/abc') => ({ status: 200, url, headers: headers({ 'content-type': 'text/csv; charset=utf-8' }), text: async () => body });
const signInPage = { status: 200, url: 'https://accounts.google.com/v3/signin/identifier?continue=x', headers: headers({ 'content-type': 'text/html; charset=utf-8' }), text: async () => '<html>Sign in</html>' };
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

test('a Google Sheets link gives its spreadsheet and tab; anything else is refused before any request', () => {
  assert.deepEqual(sheetLink.parseSheetLink(LINK), { id: ID, gid: '281022922' });
  assert.deepEqual(sheetLink.parseSheetLink(`https://docs.google.com/spreadsheets/d/${ID}/edit#gid=7`), { id: ID, gid: '7' });
  assert.deepEqual(sheetLink.parseSheetLink(`https://docs.google.com/spreadsheets/d/${ID}/edit?usp=sharing`), { id: ID, gid: null });
  assert.deepEqual(sheetLink.parseSheetLink(`  https://docs.google.com/spreadsheets/d/${ID}  `), { id: ID, gid: null });
  for (const bad of ['', 'not a link', `http://docs.google.com/spreadsheets/d/${ID}/edit`, `https://evil.example/spreadsheets/d/${ID}/edit`,
    `https://docs.google.com.evil.example/spreadsheets/d/${ID}`, 'https://docs.google.com/document/d/abcdefghijklmnopqrstuvwxyz/edit',
    'https://docs.google.com/spreadsheets/d/short/edit']) {
    assert.throws(() => sheetLink.parseSheetLink(bad), /link of a Google Sheet/, bad);
  }
});

test('a sheet shared by link is read from Google\'s own CSV export address, never from the pasted link itself', async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => { calls.push({ url, method: opts.method }); return csvResponse(CSV); };
  const sneaky = `https://docs.google.com/spreadsheets/d/${ID}/edit?gid=5&next=https://evil.example/steal#gid=5`;
  const out = await sheetLink.readSheetLink(sneaky, { fetchImpl, env: {} });
  assert.deepEqual(calls, [{ url: `https://docs.google.com/spreadsheets/d/${ID}/export?format=csv&gid=5`, method: 'GET' }]);
  assert.deepEqual(out, { text: CSV, via: 'link', tab: null });
  const { body } = ci.readSheet(out.text);
  assert.equal(body.length, 1);
});

test('a private sheet is read through the Pipeline\'s Google account when it is shared with it (the right tab, GET only)', async () => {
  googleSheets.resetTokenCache();
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    calls.push({ url, method: opts.method || 'GET' });
    if (url.startsWith('https://docs.google.com/')) return signInPage;
    if (/token/.test(url)) return json(200, { access_token: 'tok', expires_in: 3600 });
    if (/values/.test(url)) return json(200, { values: [['NAME', 'EMAIL'], ['Sam Example', 'sam@example.com']] });
    return json(200, { sheets: [{ properties: { title: 'POTENTIAL', sheetId: 1 } }, { properties: { title: 'UGC CREATORS', sheetId: 281022922 } }] });
  };
  const out = await sheetLink.readSheetLink(LINK, { fetchImpl, env: ACCOUNT_ENV });
  assert.equal(out.via, 'account');
  assert.equal(out.tab, 'UGC CREATORS');
  assert.deepEqual(out.rows, [['NAME', 'EMAIL'], ['Sam Example', 'sam@example.com']]);
  assert.ok(calls.some((c) => c.url.includes(`/spreadsheets/${ID}/values/`) && c.url.includes(encodeURIComponent("'UGC CREATORS'"))), 'the linked tab');
  assert.ok(calls.filter((c) => !/token/.test(c.url)).every((c) => c.method === 'GET'));
  assert.equal(ci.readSheet(out.rows).body.length, 1, 'rows from the account read like a CSV');
});

test('when nothing can open the sheet, it says how to share it (and with which account)', async () => {
  googleSheets.resetTokenCache();
  await assert.rejects(() => sheetLink.readSheetLink(LINK, { fetchImpl: async () => signInPage, env: {} }), (e) => e.status === 400 && /Anyone with the link/.test(e.message) && !/iam\.gserviceaccount/.test(e.message));
  const forbidden = async (url) => (url.startsWith('https://docs.google.com/') ? signInPage : /token/.test(url) ? json(200, { access_token: 't', expires_in: 3600 }) : json(403, {}));
  await assert.rejects(() => sheetLink.readSheetLink(LINK, { fetchImpl: forbidden, env: ACCOUNT_ENV }), (e) => /Anyone with the link/.test(e.message) && e.message.includes(SA.client_email));
  const offline = async () => { throw new Error('ENOTFOUND'); };
  await assert.rejects(() => sheetLink.readSheetLink(LINK, { fetchImpl: offline, env: {} }), (e) => e.status === 502 && /Couldn't reach Google Sheets/.test(e.message));
  const gone = async () => ({ status: 404, url: 'https://docs.google.com/x', headers: headers({ 'content-type': 'text/html' }), text: async () => '' });
  await assert.rejects(() => sheetLink.readSheetLink(LINK, { fetchImpl: gone, env: {} }), (e) => /couldn't find that sheet/.test(e.message));
  const huge = async () => ({ status: 200, url: 'https://docs.google.com/x', headers: headers({ 'content-type': 'text/csv', 'content-length': String(sheetLink.MAX_BYTES + 1) }), text: async () => '' });
  await assert.rejects(() => sheetLink.readSheetLink(LINK, { fetchImpl: huge, env: {} }), /too big/);
  const elsewhere = async () => csvResponse(CSV, 'https://evil.example/export.csv');
  await assert.rejects(() => sheetLink.readSheetLink(LINK, { fetchImpl: elsewhere, env: {} }), /Anyone with the link/, 'a CSV that ends up anywhere but Google is not trusted');
});

test('the link reader is GET only, logs nothing, and the routes read links only through it', () => {
  const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
  const src = read('src/lib/ugc/sheetLink.js');
  assert.doesNotMatch(src, /console\./);
  assert.equal((src.match(/fetchImpl\(/g) || []).length, 1, 'one request of its own');
  assert.match(src, /fetchImpl\(csvExportUrl\(ref\), \{ method: 'GET'/);
  const routes = read('src/routes/ugc.js');
  assert.match(routes, /sheetLink\.readSheetLink\(b\.sheet_url\)/);
  assert.doesNotMatch(routes, /\bfetch\(/);
  assert.match(read('public/ugc.js'), /name="sheet_url"/);
});
