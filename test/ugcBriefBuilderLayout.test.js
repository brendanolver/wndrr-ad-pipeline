// The "Build the brief" page as it is from v3.3.1: only what is specific to this creator, since the Creator Guide carries the general rules; optional
// parts appear when they are added; the preview is a small copy of the creator's own page; Preview & email shows the whole PDF beside the email.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const ugc = read('public', 'ugc.js');
const css = read('public', 'ugc.css');
const routes = read('src', 'routes', 'ugc.js');
const server = read('src', 'server.js');
const B = require('../public/ugcBrief.js');
const between = (a, b) => { const i = ugc.indexOf(a); const j = ugc.indexOf(b, i); assert.ok(i >= 0 && j > i, `${a} … ${b}`); return ugc.slice(i, j); };

test('the fields the brief keeps, and none the Creator Guide now covers', () => {
  const builder = between('// ===================== brief builder =====================', 'async function leaveBuilder(to)');
  for (const f of ['Edited videos', 'Extra hook variations', 'Content due', 'Agreed fee (AUD) · internal', 'Original raw footage', 'Clean edit (no captions)', 'Other', 'Who are we targeting?', 'Concept or angle', 'Content direction']) assert.ok(builder.includes(f), f);
  assert.match(builder, /productListHtml\('builder'/, 'products come from the same ApparelMagic picker as before');
  for (const gone of ["Do's & don'ts</", 'Brand notes', 'What to include', 'Reset to WNDRR defaults', 'data-guide=', 'data-b="includeBrand"']) assert.ok(!builder.includes(gone), `no "${gone}"`);
  assert.ok(builder.includes('placeholder="Describe the content, key messages and anything you want the creator to highlight."'), 'the placeholder as asked for');
  assert.doesNotMatch(ugc, /What should they create|Target audience \/ avatar/, 'the old names are gone everywhere on the page');
  assert.doesNotMatch(ugc, /openDefaults|def-ref-add|loadDefaults/, 'nothing left pointing at the old defaults window');
});

test('optional parts are buttons until they are needed', () => {
  for (const [act, label] of [['b-add-hook', 'Hook'], ['b-add-script', 'Script'], ['b-ref-add', 'Reference'], ['b-add-notes', 'Specific notes']]) assert.ok(ugc.includes(`\${add('${act}', '${label}'`), label);
  for (const act of ['b-add-hook', 'b-add-script', 'b-ref-add', 'b-add-notes', 'script-remove', 'notes-remove', 'list-remove', 'b-step', 'b-leftovers', 'brief-pdf', 'guide-open', 'mail-view']) assert.ok(ugc.includes(`case '${act}':`), `${act} is handled`);
  assert.match(ugc, /Not shared with the creator/, 'instructions for Claude stay internal');
  assert.match(ugc, /data-act="brief-ai"/);
});

test('every button in the builder and its windows does something', () => {
  const acts = new Set([...ugc.matchAll(/data-act="([a-z0-9-]+)"/g)].map((m) => m[1]));
  const handled = (a) => a === 'tag-remove' || ugc.includes(`case '${a}':`) || ugc.includes(`act === '${a}'`) || new RegExp(`\\['?[^\\]]*'${a}'[^\\]]*\\]\\.includes\\(`).test(ugc);
  assert.deepEqual([...acts].filter((a) => !handled(a)), []);
});

test('the preview is the creator\'s own page: a dark heading with the WNDRR logo, the parts filled in, and the one attachment', () => {
  assert.match(ugc, /class="ugc-cv-band"/);
  assert.match(css, /\.ugc-cv-band img\{[^}]*filter:brightness\(0\) invert\(1\);/, 'the official logo, in white');
  assert.match(ugc, /Email attachment</, 'one attachment, not two');
  assert.doesNotMatch(ugc, /Both PDFs|WNDRR Creator Guide\.pdf<|Always attached/);
  assert.match(ugc, /B\.pdfName\(/, 'named as the PDF will be');
  assert.match(css, /\.ugc-cv-scroll\{flex:1 1 auto;min-height:0;overflow-y:auto;/);
});

test('the placeholder is on the builder page only, so it can never reach the copied or emailed brief', () => {
  assert.match(ugc, /placeholder: true/);
  assert.equal((ugc.match(/cvBody\([^)]*placeholder: true/g) || []).length, 1, 'the Creator view window has none');
  const model = { guided: true, creatorName: 'Zed Test', videos: 1, creative: 'Show the fit', brief: { hooks: ['Hook one'], dos: ['Do a'], donts: ['Dont a'] }, sections: B.DEFAULT_SECTIONS, direction: 'SECRET-AI-NOTE', fee: '450' };
  const text = B.toText(model);
  assert.match(text, /Show the fit[\s\S]*Hook one/);
  assert.doesNotMatch(text, /SECRET-AI-NOTE|will appear here|450|Do a/);
});

test('Preview & email: the whole PDF and the email side by side; a redraw leaves the PDF where the reader had it', () => {
  const mail = between('// ---------- Preview & email ----------', 'async function connectMailbox()');
  assert.match(mail, /<iframe src="\$\{m\.pdfSrc\}#navpanes=0&view=FitH"/);
  assert.match(mail, /if \(side && shown && shown\.dataset\.src === m\.pdfSrc\)/);
  assert.match(mail, /navigator\.pdfViewerEnabled !== false/, 'a browser that can\'t show PDFs gets a button to open it');
  assert.match(mail, /fromBuilder && S\.draft && \(S\.dirty \|\| !S\.draft\.id\)\) \{ if \(!\(await saveBrief\(\)\)\) return; \}/, 'the brief is saved first');
  assert.match(mail, /Sending it doesn't mean they've accepted the collaboration\./);
  assert.match(css, /\.ugc-modal-preview > \.modal-body\.ugc-mail-cols\{flex:1 1 auto;display:grid;/);
});

test('55 / 45 split, a preview that stays in view, and stacking on narrow windows', () => {
  assert.match(css, /\.ugc-root \.ugc-builder\{grid-template-columns:minmax\(0,55fr\) minmax\(0,45fr\);/);
  assert.match(css, /\.ugc-root \.ugc-creator-view\{[^}]*max-height:calc\(100vh - 100px\)[^}]*overflow:hidden;/);
  assert.match(css, /@media \(max-width:980px\)\{\s*\.ugc-root \.ugc-builder\{grid-template-columns:minmax\(0,1fr\);\}/);
  assert.match(ugc, /data-act="brief-save"/);
  assert.match(ugc, /data-act="brief-continue"/);
});

test('the Creator Guide: staff read it, only an admin replaces it, and only a PDF for that address is taken as a file', () => {
  assert.match(routes, /router\.post\('\/guide', route\(async \(req, res\) => \{\n\s+if \(!isAdmin\(req\)\) throw new store\.InputError\('Only an admin can replace the Creator Guide\.', 403\);/);
  assert.match(server, /'\/api\/ugc\/guide'[^\n]*requireAuth[^\n]*express\.raw\(\{ type: 'application\/pdf', limit: '20mb' \}\)/, 'signed in before the file is read');
  assert.match(ugc, /can_replace/, 'the upload form is only shown to an admin');
});

test('"Brief sent" is the stage\'s name everywhere', () => {
  assert.match(ugc, /briefed: 'Brief sent'/);
  assert.equal(require('../src/lib/ugc/job').STATUS_LABEL ? require('../src/lib/ugc/job').STATUS_LABEL.briefed : 'Brief sent', 'Brief sent');
});
