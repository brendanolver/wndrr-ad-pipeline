// v2.1.9 (WNDRR, 5 Dec 2026): Creative Production tidied (one card, compact rows, the ads panel with Edit & regenerate and
// Send to Meta beside the ads, no black bar, quiet "Concept needed" rows, no AI Ads section under the table), and the
// copy buttons (Ad Setup's Generate Copy, the Send window's Write new text) fixed for an "all workspaces" Claude key.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const copyAi = require('../src/lib/copyAi');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const html = read('public', 'index.html');
const aib = read('public', 'aiBuilder.js');
const app = read('public', 'app.js');
const dc = read('public', 'dropCreatives.js');
const css = read('public', 'styles.css');
const aibCss = read('public', 'aiBuilder.css');

const NOT_SCOPED = 'This API key is not scoped to a workspace, so this request must include the anthropic-workspace-id header with the ID of the workspace to use. Add the header, or use an API key that is scoped to a workspace.';
const KEY = 'test-key-0123456789abcdef';
const ok = (seen) => async (url, opts) => { seen.headers = opts.headers; return { ok: true, status: 200, json: async () => ({ content: [{ type: 'text', text: 'hi' }], model: 'm', stop_reason: 'end_turn' }) }; };
const quiet = async (fn) => { const e = console.error; console.error = () => {}; try { return await fn(); } finally { console.error = e; } };

test('an "all workspaces" Claude key: ANTHROPIC_WORKSPACE_ID is sent as anthropic-workspace-id, and only when set', async () => {
  const seen = {};
  await copyAi.callModel({ system: 's', messages: [{ role: 'user', content: 'x' }], env: { ANTHROPIC_API_KEY: KEY, ANTHROPIC_WORKSPACE_ID: ' "wrkspc_01abc" ' }, fetchImpl: ok(seen) });
  assert.strictEqual(seen.headers['anthropic-workspace-id'], 'wrkspc_01abc', 'quotes and spaces pasted by accident are ignored');
  assert.strictEqual(seen.headers['x-api-key'], KEY);
  await copyAi.callModel({ system: 's', messages: [{ role: 'user', content: 'x' }], env: { ANTHROPIC_API_KEY: KEY }, fetchImpl: ok(seen) });
  assert.ok(!('anthropic-workspace-id' in seen.headers), 'a key made inside a workspace needs nothing extra');
});

test('without it, Claude\'s 400 becomes a plain message saying exactly what to set (not "rejected the request")', async () => {
  const notScoped = async () => ({ ok: false, status: 400, headers: { get: (n) => (n === 'request-id' ? 'req_1' : null) }, json: async () => ({ type: 'error', error: { type: 'invalid_request_error', message: NOT_SCOPED } }) });
  const err = await quiet(() => copyAi.callModel({ system: 's', messages: [{ role: 'user', content: 'x' }], env: { ANTHROPIC_API_KEY: KEY }, fetchImpl: notScoped }).catch((e) => e));
  assert.strictEqual(err.code, 'workspace_needed');
  assert.match(err.message, /ANTHROPIC_WORKSPACE_ID/);
  assert.match(err.message, /Settings > Workspaces, it starts with wrkspc_/);
  assert.match(err.message, /Reference: req_1\./);
  assert.ok(!err.message.includes(KEY));
  const other = async () => ({ ok: false, status: 400, headers: { get: () => null }, json: async () => ({ error: { type: 'invalid_request_error', message: 'something else' } }) });
  assert.strictEqual((await quiet(() => copyAi.callModel({ system: 's', messages: [], env: { ANTHROPIC_API_KEY: KEY }, fetchImpl: other }).catch((e) => e))).code, 'bad_request', 'other 400s unchanged');
  assert.match(read('src', 'routes', 'aiMeta.js'), /workspace_needed: 503/);
  assert.match(read('src', 'routes', 'copyAssistant.js'), /workspace_needed: 503/);
});

test('Write new text: a failure stays under the button in the Send window (not a 3-second message)', () => {
  assert.match(aib, /it\._copyError = err\.message;/);
  assert.match(aib, /New text didn't work: \$\{escapeHtml\(it\._copyError\)\}/);
  assert.match(aibCss, /\.aim-copy-err\{/);
});

test('one Creative Production card: the AI ads strip (made / picked / in Meta, video maker, Dropbox folder, Send) above the column names', () => {
  // v2.2.0: the strip is a card of its own right above the table
  const card = html.slice(html.indexOf('<section id="aibp-section" class="aibp"'), html.indexOf('id="product-plan-add-new-btn"'));
  ['id="aibp-section"', 'id="aibp-count"', 'id="aibp-mac"', 'id="aibp-folder"', 'id="aim-dock" class="aim-dock" hidden', '<div class="dpv-table" id="product-plan-table">', 'id="product-plan-slots-header"', 'id="product-plan-slots"'].forEach((s) => assert.ok(card.includes(s), s));
  assert.ok(!html.includes('<h2>AI Ads <span'), 'no AI Ads section under the table');
  assert.match(aib, /function aicNoticesHtml\(d\)/);
  assert.match(aib, /if \(!d\.dropbox\.connected \|\| !d\.dropbox\.base_path\) return aicConnectHtml\(d\);/, 'connecting Dropbox still works, shown only when needed');
  assert.ok(!aib.includes('Press <b>▶ ads</b> on a concept above'), 'the long how-to box is gone');
  assert.match(css, /body\.no-ai-ads #aim-dock,body\.no-ai-ads #aibp-root,/);
  assert.match(dc, /<div class="dpv-table">/, 'Overall Drop Creative uses the same card');
});

test('the panel under a concept: the ads, then Edit & regenerate and (on a product) Send to Meta beside them', () => {
  assert.match(aib, /function aicRunsHtml\(jobs, \{ earlierOpen = false, toggleEarlier = '', send = false \} = \{\}\)/);
  assert.match(aib, /toggleEarlier: `aicToggleEarlier\(\$\{id\}\)`, send: true \}\)/, 'product concepts get Send to Meta');
  assert.match(dc, /aicRunsHtml\(jobs, \{ earlierOpen: dcState\.showEarlier\.has\(c\.id\), toggleEarlier: `dcToggleEarlier\(\$\{c\.id\}\)` \}\)/, 'Overall Drop Creative: no Send, as before');
  assert.match(aib, /onclick="aicRedo\(\$\{job\.id\}, this\)">Make again with these changes<\/button>/, 'the same redo as before');
  assert.match(aib, /onclick="aimOpen\(\)"\$\{sendable \? '' : ' disabled'\}/, 'the same Send window (paused drafts) as before');
  assert.match(aib, /onclick="aimUnpickAll\(\)">Clear picks<\/button>/);
  assert.match(aibCss, /\.aic-panel\.has-side\{display:grid;grid-template-columns:minmax\(0,1fr\) 288px;/);
  assert.match(aibCss, /@media \(max-width:1180px\)\{\.aic-panel\.has-side\{grid-template-columns:minmax\(0,1fr\);\}/, 'side cards go under the ads on a narrow screen');
});

test('ad cards: one size, 9:16, purple when picked, green "In Meta · paused" when sent; ✕, play and earlier batches kept', () => {
  assert.match(aib, /<div class="aib-tile\$\{sent \? ' in-meta' : v\.picked \? ' picked' : ''\}">/);
  assert.match(aibCss, /\.dpv-ads \.aib-grid\{grid-template-columns:repeat\(auto-fill,140px\);/);
  assert.match(aibCss, /\.aib-thumb\{[^}]*aspect-ratio:9\/16;/);
  assert.match(aibCss, /\.aib-tile\.picked\{border-color:var\(--accent\);/);
  assert.match(aib, /onclick="aibPlay\(\$\{v\.id\}\)"/);
  assert.match(aib, /Show' \} earlier ads|\$\{earlierOpen \? 'Hide' : 'Show'\} earlier ads/);
  const table = aib.slice(aib.indexOf('function aibTileHtml'), aib.indexOf('function aicConnectHtml')) + aib.slice(aib.indexOf('function aicSetCaret'), aib.indexOf('function aimClose'));
  assert.ok(!/[📤✅⏳🔁📁🎬]/u.test(table), 'no emoji on the table, the ads panel or the strip');
});

test('rows: one chevron for every open/close, the same AI Ads button on both tables, quiet Concept needed rows', () => {
  assert.match(app, /const DPV_CHEVRON = '<svg class="dpv-chev"/);
  // v2.2.0: points down, up when open
  assert.match(css, /\.dpv-caret \.dpv-chev,\.aibp-btn \.dpv-chev,\.aic-earlier-btn \.dpv-chev\{transform:rotate\(90deg\);\}/);
  assert.match(css, /\.dpv-caret\.open \.dpv-chev,\.aibp-btn\.open \.dpv-chev,\.aic-earlier-btn\.open \.dpv-chev\{transform:rotate\(-90deg\);\}/);
  assert.match(aib, /function aibGenHtml\(\{ toggle, hasAds = false, open = false, shown = 0, picked = 0 \}\)/);
  assert.match(dc, /aibGenHtml\(\{ toggle: `dcToggleAds\(\$\{c\.id\}\)`/);
  assert.match(css, /\.dpv-table \.dpv-assign\{height:28px;/, 'one height for the controls in a row');
  const needed = app.slice(app.indexOf('function dropNeededRowsHtml('), app.indexOf('async function addNeededConcept('));
  assert.match(needed, /placeholder="Concept needed: type a name"/);
  assert.match(needed, /class="btn btn-ghost btn-sm dpv-needed-add" onclick="addNeededConcept\(this\)">Add concept<\/button>/);
  assert.ok(!/#fdecec|#d93025/.test(css.slice(css.indexOf('/* v2.1.7: "Concept needed" rows'))), 'no red');
});
