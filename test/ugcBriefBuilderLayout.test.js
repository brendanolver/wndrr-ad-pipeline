// v3.2.7: the "Build the brief" page. Layout and wording only: the fields, the fee rule, saving, copying and emailing are unchanged.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ugc = fs.readFileSync(path.join(__dirname, '..', 'public', 'ugc.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'ugc.css'), 'utf8');
const B = require('../public/ugcBrief.js');

test('the editor is called Creative direction and keeps every field', () => {
  assert.match(ugc, /<h2 class="ugc-h2 ugc-h2-ico">\$\{icon\('film'\)\}Creative direction<\/h2>/);
  assert.doesNotMatch(ugc, />Your brief</);
  for (const f of ['Creative angle', 'Hooks', 'What to include', 'Things not to mention', 'AI instructions']) assert.ok(ugc.includes(`<span class="ugc-f-label">${f}</span>`), f);
  assert.match(ugc, /data-act="b-add-script"/);
  assert.match(ugc, /data-act="brief-ai"/);
  assert.match(ugc, /Not shared with the creator/);
});

test('Do\'s & don\'ts, Reference examples and Products are matching collapsible cards with icons and a summary', () => {
  for (const [ic, label] of [['checkc', "Do's & don'ts"], ['link', 'Reference examples'], ['shirt', 'Products']]) {
    assert.ok(ugc.includes("<span class=\"ugc-fold-ico\">${icon('" + ic + "')}</span><strong>" + label + "</strong>"), label);
  }
  assert.match(ugc, /references? added|reference.{0,40}added/);
  assert.match(ugc, /\$\{plural\(n, 'product'\)\} added`? : 'No products added yet'/);
  assert.match(ugc, /data-act="b-fold" data-fold="products"/);
  assert.match(ugc, /key === 'products'\) \{ S\.fold\.products = !productsOpen\(\); refreshBuilderBits\(\{ products: true \}\)/);
  assert.match(ugc, /productListHtml\('builder'/, 'Search products and Add from screenshot come from the same picker as before');
});

test('the creator header shows the image or initials, handle and type, with an icon on each field', () => {
  assert.match(ugc, /class="ugc-cm-avatar">\$\{img\}/);
  assert.match(ugc, /\[handle, TYPE_LABEL\[creatorTypeOf\(c\)\]\]/);
  for (const i of ['video', 'calendar', 'coins']) assert.ok(ugc.includes(`<span class="ugc-stat-ico">\${icon('${i}')}</span>`), i);
  assert.match(ugc, /data-b="fee"/);
  assert.match(ugc, /id="ugc-fee-hint"/);
});

test('the preview has a Live preview mark, a scrolling document, green and red Do and Don\'t icons, and the buttons beneath', () => {
  assert.match(ugc, /<span class="ugc-cv-live">\$\{icon\('eye'\)\}Live preview<\/span>/);
  assert.match(ugc, /<div class="ugc-cv-scroll"><div class="ugc-cv-paper">/);
  assert.match(ugc, /col\("Do's", bl\.dos, 'checkc', 'do'\)\}\$\{col\("Don'ts", bl\.donts, 'xc', 'dont'\)/);
  assert.match(css, /\.ugc-root \.ugc-cv-dd-do \.ugc-ico\{color:#16a34a;\}/);
  assert.match(css, /\.ugc-root \.ugc-cv-dd-dont \.ugc-ico\{color:#dc2626;\}/);
  assert.match(ugc, /ugc-btn-outline ugc-btn-copy" data-act="brief-copy"\$\{empty \? ' disabled' : ''\}/);
  assert.match(ugc, /class="btn btn-sm ugc-btn-black" data-act="brief-email"\$\{sendable \? '' : ' disabled/);
  assert.match(css, /\.ugc-cv-scroll\{flex:1 1 auto;min-height:0;overflow-y:auto;/);
});

test('the placeholder is on the builder page only, so it can never reach the copied or emailed brief', () => {
  assert.match(ugc, /const noDirection = placeholder && !B\.hasSpecifics\(model\);/);
  assert.match(ugc, /cvBody\(model, \{ placeholder: true \}\)/);
  assert.equal((ugc.match(/cvBody\(model\)/g) || []).length >= 1, true, 'the Creator view window has none');
  // the copied text is built from the model, which has no placeholder, AI instructions or angle
  const model = { creatorName: 'Zed Test', deliverables: '1 edited video', due: '', raw: true, brief: { hooks: ['Hook one'], dos: ['Do a'], donts: ['Dont a'] }, sections: B.DEFAULT_SECTIONS, direction: 'SECRET-AI-NOTE', mention: 'Show the fit' };
  const text = B.toText(model);
  assert.match(text, /Hook one/);
  assert.doesNotMatch(text, /SECRET-AI-NOTE|will appear here|Live preview/);
});

test('55 / 45 split, a preview that stays in view, and stacking on narrow windows', () => {
  assert.match(css, /\.ugc-root \.ugc-builder\{grid-template-columns:minmax\(0,55fr\) minmax\(0,45fr\);/);
  assert.match(css, /\.ugc-root \.ugc-creator-view\{[^}]*max-height:calc\(100vh - 100px\)[^}]*overflow:hidden;/);
  assert.match(css, /@media \(max-width:980px\)\{\s*\.ugc-root \.ugc-builder\{grid-template-columns:minmax\(0,1fr\);\}/);
  assert.match(ugc, /data-act="brief-save"/);
  assert.match(ugc, /data-act="brief-continue"/);
});
