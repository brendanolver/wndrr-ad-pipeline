// v2.2.0 (WNDRR, 5 Dec 2026): Creative Production's Example | Generated Ads | Action columns, the example's window, the AI ads toolbar
// as its own card, and the copy assistant: low effort (quicker Write new text) and plain messages for the two other workspace answers.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const copyAi = require('../src/lib/copyAi');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const html = read('public', 'index.html');
const app = read('public', 'app.js');
const aib = read('public', 'aiBuilder.js');
const dc = read('public', 'dropCreatives.js');
const css = read('public', 'styles.css');
const aibCss = read('public', 'aiBuilder.css');
const exJs = read('public', 'examplePreview.js');
const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// the shipped helpers, run outside a browser
const exCtx = { escapeHtml, URL, document: { addEventListener() {} } };
vm.createContext(exCtx);
vm.runInContext(`${app.slice(app.indexOf('function bfVideoPreviewInfo('), app.indexOf('function bfInspirationVisualHtml('))}\n${exJs}\nthis.api = { exEmbed, exThumbHtml };`, exCtx);
const aibCtx = { DPV_CHEVRON: '<chev>', AIB_PLAY_SVG: '<play>', AIB_CHECK_SVG: '<check>', AIB_PLUS_SVG: '<plus>', aibAttr: (s) => escapeHtml(s).replace(/"/g, '&quot;') };
vm.createContext(aibCtx);
vm.runInContext(`${aib.slice(aib.indexOf('function aibGenHtml('), aib.indexOf('function aibpFillChips('))}\nthis.api = { aibGenHtml, aibMakeHtml, AIB_NO_ADS };`, aibCtx);

test('column order: # | Concept | Example | Generated Ads | Action | Assigned To | Filmed | Edited | Uploaded to Meta on Overall Drop Creative; v2.6.8: Select | Concept | Example | Footage | Ads | Meta | Assigned To | ⋯ on a product', () => {
  const want = ['#', 'Concept', 'Example', 'Generated Ads', 'Action', 'Assigned To', 'Filmed', 'Edited', 'Uploaded to Meta'];
  const head = html.slice(html.indexOf('id="product-plan-slots-header"'), html.indexOf('id="product-plan-slots"'));
  assert.deepStrictEqual([...head.matchAll(/<span class="dpv-c-([a-z]+)"/g)].map((m) => m[1]), ['sel', 'concept', 'ref', 'foot', 'ads', 'meta', 'assign', 'more']);
  assert.match(head, /<span class="dpv-c-foot">Footage <small>\(Dropbox\)<\/small><\/span>\s*<span class="dpv-c-ads">Edits<\/span>\s*<span class="dpv-c-meta">Meta<\/span>\s*<span class="dpv-c-assign">Assigned To<\/span>/);
  assert.match(head, /<input type="checkbox" id="cpd-select-all"/);
  const dcHead = dc.slice(dc.indexOf('<div class="dpv-row dpv-row-head">'), dc.indexOf('<div class="dpv-list">'));
  assert.deepStrictEqual([...dcHead.matchAll(/<span[^>]*>([^<]*)<\/span>/g)].map((m) => m[1]), want);
  assert.match(css, /\.dpv-table \.dpv-row\{grid-template-columns:28px minmax\(200px,1\.7fr\) 64px minmax\(132px,1fr\) 136px minmax\(130px,170px\) 60px 60px 84px;\}/, 'nine columns, a narrow Example');
  assert.match(css, /body\.no-ai-ads \.dpv-table \.dpv-row\{grid-template-columns:28px minmax\(200px,1\.7fr\) 64px minmax\(130px,170px\) 60px 60px 84px;\}/, 'without the AI Ads Builder page: no Generated Ads or Action');
});

test('Generated Ads: "N ads" with picked that opens the panel (v2.2.1: no chevron in it, the one before the name does it; v2.2.2: no play mark either), or "No ads yet"', () => {
  const { aibGenHtml } = aibCtx.api;
  assert.strictEqual(aibGenHtml({ toggle: 'aicToggleAds(4)' }), '<span class="aib-none">No ads yet</span>');
  const some = aibGenHtml({ toggle: 'aicToggleAds(4)', hasAds: true, shown: 5, picked: 1 });
  assert.match(some, /onclick="aicToggleAds\(4\)"/);
  assert.match(some, /<span>5 ads<\/span><span class="aibp-n-picked" title="1 picked"><check>1<\/span><\/button>$/);
  assert.ok(!some.includes('<chev>') && !aib.includes('aibp-chev'), 'no chevron in the button');
  assert.ok(!some.includes('<play>'), 'no play mark in the button');
  assert.match(some, /aria-expanded="false"><span>5 ads<\/span>/, 'the button starts with the words');
  assert.match(aibGenHtml({ toggle: 't', hasAds: true, shown: 1, open: true }), /class="aibp-btn done open"[^>]*aria-expanded="true"[\s\S]*<span>1 ad<\/span>/);
});

test('Action: the same + Make ads on every concept that can have AI ads, ads or not (earlier batches stay); Making ads… while busy; a dash for a photo', () => {
  const { aibMakeHtml, AIB_NO_ADS } = aibCtx.api;
  assert.strictEqual(aibMakeHtml({ make: 'aicOpen(4)' }), '<button type="button" class="aibp-btn make" onclick="aicOpen(4)" title="Make ads for this concept with AI"><plus><span>Make ads</span></button>');
  assert.match(aibMakeHtml({ make: 'aicOpen(4)', busy: 'Rendering 2 of 5' }), /class="aibp-btn busy" onclick="aicOpen\(4\)" title="Rendering 2 of 5"><span class="aibp-spin" aria-hidden="true"><\/span>Making ads…/);
  assert.match(AIB_NO_ADS('A photo'), /&mdash;/);
  assert.ok(!aib.includes('aibp-btn more'), 'the small separate + button is gone');
  assert.match(aib, /lastWithVideos \? 'Make more ads \(the ones made already stay\)'/);
  assert.match(dc, /withVideos \? 'Make more ads \(the ones made already stay\)'/);
  assert.match(aib, /if \(concept\.format !== 'video'\) \{ const dash = AIB_NO_ADS\('A photo concept: AI ads are videos only for now'\); fill\(dash, dash\);/);
});

test('Example: one picture, the whole thing clickable, a play mark on a video, one size; no View video / View example / Examples (N)', () => {
  const { exThumbHtml } = exCtx.api;
  const v = exThumbHtml({ link: 'https://www.instagram.com/p/Ab1/', title: 'In the "Wild"', video: true, thumb: '/t.jpg', metaAdId: '12' });
  assert.match(v, /^<button type="button" class="dpv-ex" onclick="exOpenFrom\(this\)" title="Watch the example" aria-label="Watch the example: In the &quot;Wild&quot;"/);
  assert.match(v, /<img src="\/t\.jpg"[^>]*><span class="dpv-ex-play">/);
  assert.ok(!/dpv-ex-play/.test(exThumbHtml({ link: 'x', title: 't', video: false })), 'a picture gets no play mark');
  assert.match(css, /\.dpv-ex\{position:relative;flex:none;width:48px;height:48px;/);
  for (const gone of ['>View video<', '>View example<', 'Examples (', 'cxSlotHtml(', 'dc-ref-change']) assert.ok(!app.includes(gone) && !dc.includes(gone), gone);
  assert.match(app, /return exThumbHtml\(\{ link: s\.reference_link, title: s\.concept_name, video: isVideo, thumb, metaAdId: s\.reference_meta_ad_id \|\| '' \}\);/);
  assert.match(read('src', 'routes', 'dropProductPlans.js'), /rl\.meta_ad_id AS reference_meta_ad_id/);
});

test("the example's window: WNDRR's own Meta ad in the app's ad preview (falling back to the link), other links played inside when the site allows", () => {
  assert.match(exJs, /if \(d\.exAd && typeof openAdPreview === 'function'\) \{\n    await openAdPreview\(d\.exAd, null\);/);
  assert.match(exJs, /if \(stillOpen && apState\.adId === d\.exAd && !apFresh\(d\.exAd\)\) \{ closeAdPreview\(\); asLink\(\); \}/);
  assert.match(read('src', 'routes', 'adCreative.js'), /\|\| await canAccessModule\(req\.user\.id, 'drops'\)\) return next\(\);/, 'Upcoming Drops can open it (the creative only: no spend)');
  const { exEmbed } = exCtx.api;
  const e = (u) => JSON.parse(JSON.stringify(exEmbed(u)));
  assert.deepStrictEqual(e('https://www.instagram.com/p/Ddptp4tg5xL/'), { kind: 'frame', tall: true, src: 'https://www.instagram.com/p/Ddptp4tg5xL/embed/' });
  assert.deepStrictEqual(e('https://www.instagram.com/wndrr/reel/C1x_y-2/?igsh=1'), { kind: 'frame', tall: true, src: 'https://www.instagram.com/reel/C1x_y-2/embed/' });
  assert.deepStrictEqual(e('https://www.tiktok.com/@wndrr/video/7301234567890123456'), { kind: 'frame', tall: true, src: 'https://www.tiktok.com/embed/v2/7301234567890123456' });
  assert.deepStrictEqual(e('https://drive.google.com/file/d/1AbC_d/view?usp=sharing'), { kind: 'frame', tall: true, src: 'https://drive.google.com/file/d/1AbC_d/preview' });
  assert.deepStrictEqual(e('https://www.dropbox.com/scl/fi/abc/ad.mp4?rlkey=k&dl=0'), { kind: 'video', src: 'https://www.dropbox.com/scl/fi/abc/ad.mp4?rlkey=k&raw=1' });
  assert.deepStrictEqual(e('https://youtube.com/shorts/xyz123'), { kind: 'frame', tall: true, src: 'https://www.youtube.com/embed/xyz123' });
  assert.deepStrictEqual(e('https://www.youtube.com/watch?v=abc123'), { kind: 'frame', src: 'https://www.youtube.com/embed/abc123' });
  assert.deepStrictEqual(e('https://cdn.example.com/a.png'), { kind: 'image', src: 'https://cdn.example.com/a.png' });
  assert.strictEqual(exEmbed('https://www.facebook.com/ads/library/?id=1'), null, 'a site that does not allow it: the picture and Open the original');
  assert.strictEqual(exEmbed('javascript:alert(1)'), null);
  assert.match(exJs, /Open the original &#8599;/);
  assert.match(html, /<div id="ex-modal" class="modal-backdrop" onclick="if\(event\.target===this\)exClose\(\)">/);
});

test('Overall Drop Creative: its example link is added, changed or removed in the same window (a dashed + square when there is none)', () => {
  assert.match(dc, /class="dpv-ex dpv-ex-add" onclick="exOpenDcLink\(\$\{c\.id\}\)" title="Add an example: a link, or a Meta ad's name"/);
  assert.match(dc, /exThumbHtml\(\{ link: c\.reference_link, title: c\.concept_name, video: !dcIsStatic\(c\), thumb: \(yt && yt\.thumbnailUrl\) \|\| '', dcId: c\.id,\s+metaAdId: c\.reference_meta_ad_id \|\| '', adName: c\.reference_ad_name \|\| '' \}\)/);
  assert.match(exJs, /if \(typeof dcSave === 'function' && await dcSave\(id, \{ reference_link: link \|\| null \}\)\) exClose\(\);/, 'the same save as before');
  assert.match(exJs, /onclick="exSaveLink\(true\)">Remove<\/button>/);
  assert.ok(!dc.includes('linkFor') && !dc.includes('dc-link-input'), 'the old typing box in the row is gone');
});

test('the AI ads toolbar is its own card above the table (counts, video maker, Dropbox, Clear picks, Send); "Concept needed" keeps Video / Static for everyone', () => {
  const strip = html.slice(html.indexOf('<section id="aibp-section"'), html.indexOf('</section>', html.indexOf('<section id="aibp-section"')));
  assert.ok(strip.includes('id="aibp-count"') && strip.includes('id="aibp-mac"') && strip.includes('id="aibp-folder"') && strip.includes('id="aim-dock"'));
  assert.ok(!strip.includes('aibp-title'), 'no "AI ads" label, as in the mockup');
  assert.ok(html.indexOf('<section id="aibp-section"') < html.indexOf('<div class="dpv-table" id="product-plan-table">'));
  assert.match(aibCss, /\.aibp\{display:flex;[^}]*border:1px solid var\(--border\);border-radius:var\(--r-lg\);/);
  const needed = app.slice(app.indexOf('function dropNeededRowsHtml('), app.indexOf('async function addNeededConcept('));
  assert.match(needed, /<span class="dpv-c-concept dpv-c-needed-name"><input type="text" class="dpv-needed-input"[^>]*><select class="dpv-needed-format"/);
  assert.match(css, /\.dpv-table \.dpv-row-needed \.dpv-c-needed-name\{grid-column:span 2;\}/);
});

test('copy: low effort by default (Write new text took 22 s), COPY_AI_EFFORT changes it, "default" leaves it to the model', async () => {
  const KEY = 'test-key-0123456789abcdef';
  const sent = async (env) => {
    let body;
    await copyAi.callModel({ system: 's', messages: [{ role: 'user', content: 'x' }], env: { ANTHROPIC_API_KEY: KEY, ...env }, fetchImpl: async (u, o) => { body = JSON.parse(o.body); return { ok: true, status: 200, json: async () => ({ content: [{ type: 'text', text: 'hi' }], stop_reason: 'end_turn' }) }; } });
    return body.output_config;
  };
  assert.deepStrictEqual(await sent({}), { effort: 'low' });
  assert.deepStrictEqual(await sent({ COPY_AI_EFFORT: ' High ' }), { effort: 'high' });
  assert.deepStrictEqual(await sent({ COPY_AI_EFFORT: 'nonsense' }), { effort: 'low' });
  assert.strictEqual(await sent({ COPY_AI_EFFORT: 'default' }), undefined);
});

test('copy: the two other workspace answers get their own plain message (not "all workspaces" or "unknown model")', async () => {
  const KEY = 'test-key-0123456789abcdef';
  const fail = (status, message) => async () => ({ ok: false, status, headers: { get: (n) => (n === 'request-id' ? 'req_9' : null) }, json: async () => ({ error: { type: 'x', message } }) });
  const quiet = async (fn) => { const e = console.error; console.error = () => {}; try { return await fn(); } finally { console.error = e; } };
  const call = (status, message) => quiet(() => copyAi.callModel({ system: 's', messages: [], env: { ANTHROPIC_API_KEY: KEY }, fetchImpl: fail(status, message) }).catch((x) => x));
  const invalid = await call(400, 'anthropic-workspace-id header must be a valid workspace ID.');
  assert.strictEqual(invalid.code, 'workspace_invalid');
  assert.match(invalid.message, /is not a workspace ID\. A workspace ID starts with wrkspc_/);
  const notFound = await call(404, 'Workspace `188a7151-70bf-43fd-bfbf-185b0e670533` not found.');
  assert.strictEqual(notFound.code, 'workspace_not_found');
  assert.match(notFound.message, /belong to different Claude accounts[\s\S]*Reference: req_9\./);
  assert.strictEqual((await call(404, 'model: claude-x')).code, 'model_not_found');
  assert.strictEqual((await call(400, 'This API key is not scoped to a workspace, so this request must include the anthropic-workspace-id header')).code, 'workspace_needed');
  for (const r of ['aiMeta.js', 'copyAssistant.js']) assert.match(read('src', 'routes', r), /workspace_needed: 503, workspace_invalid: 503, workspace_not_found: 503/);
});
