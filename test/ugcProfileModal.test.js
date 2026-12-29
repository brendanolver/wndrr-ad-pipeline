// v3.2.6: the creator profile pop-up. Layout only: every field name, the save and delete calls and the data are the same as before.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ugc = fs.readFileSync(path.join(__dirname, '..', 'public', 'ugc.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'ugc.css'), 'utf8');
const form = ugc.slice(ugc.indexOf('function creatorForm'), ugc.indexOf('// The five Meta numbers'));

test('every field the profile had is still in the form, under the same name', () => {
  for (const n of ['name', 'status', 'email', 'phone', 'instagram_handle', 'tiktok_handle', 'rate_per_video', 'reel_rate', 'rate_notes', 'top_size',
    'bottom_alpha_size', 'bottom_waist_size', 'address_line1', 'address_line2', 'suburb', 'postcode', 'country', 'notes']) {
    const social = /_handle$/.test(n) && ugc.includes('name="${kind}_handle"') && ugc.includes(`socialField('${n.replace('_handle', '')}'`);
    assert.ok(form.includes(`name="${n}"`) || social, n);
  }
  assert.match(form, /tagField\('genres'/);
  assert.match(form, /tagField\('avatars'/);
  assert.match(form, /\$\{stateField\(country, c \? c\.state : ''\)\}/);
});

test('the sections follow the mockup: performance, contact, creator info and rates, sizes and shipping, notes, briefs, history', () => {
  const order = ['Contact details', 'Creator information', 'Rates &amp; pricing', 'Clothing sizes', 'Shipping details', 'Notes'].map((h) => form.indexOf(h));
  assert.ok(order.every((i, k) => i > 0 && (k === 0 || i > order[k - 1])), order.join());
  const modal = ugc.slice(ugc.indexOf('function renderCreatorModal'), ugc.indexOf('const creatorSnapshot'));
  assert.ok(modal.indexOf('id="ugc-cm-perf"') < modal.indexOf('creatorForm(c') && modal.indexOf('creatorForm(c') < modal.indexOf("section('layers', 'Briefs'") && modal.indexOf("section('layers', 'Briefs'") < modal.indexOf('${history}'));
  assert.match(ugc, /section\('layers', 'Briefs'/);
  assert.match(ugc, /<summary><h4>\$\{icon\('clock'\)\}History<\/h4>/);
  assert.match(ugc, /<details class="ugc-cm-sec ugc-cm-history">/, 'History is collapsible');
});

test('the five Meta metrics keep the existing numbers and show the period', () => {
  for (const l of ['Ads on Meta', 'Spend', 'Purchases', 'ROAS', 'CPA']) assert.ok(ugc.includes(`'${l}')`), l);
  assert.match(ugc, /Last \$\{esc\(p\.days\)\} days/);
  assert.match(ugc, /creators\/\$\{id\}\/performance/);
});

test('the header carries the avatar or initials, name, handle, type, Active / Inactive / Archived and a close button', () => {
  assert.match(ugc, /ugc-cm-avatar/);
  assert.match(ugc, /TYPE_LABEL = \{ prospect: 'New creator', trial: 'Trial creator', rotational: 'Existing creator', retained: 'Monthly retainer' \}/);
  assert.match(ugc, /RELATIONSHIP_LABEL = \{ active: 'Active', inactive: 'Inactive', archived: 'Archived' \}/);
  assert.match(ugc, /data-act="modal-close" aria-label="Close"/);
});

test('footer: Delete on the left, Cancel and Save changes on the right; the middle scrolls and the header and footer stay', () => {
  assert.match(ugc, /data-act="creator-delete">\$\{icon\('trash'\)\}Delete/);
  assert.match(ugc, /form="ugc-creator-form" class="btn btn-primary btn-sm">\$\{c && c\.id \? 'Save changes' : 'Add creator'\}/);
  assert.match(css, /\.ugc-modal\.ugc-modal-creator\{width:min\(1080px,96vw\);/);
  assert.match(css, /\.ugc-modal-creator > \.modal-body\{flex:1 1 auto;min-height:0;overflow-y:auto;/);
  assert.match(css, /\.ugc-modal-creator > \.modal-header,\.ugc-modal-creator > \.ugc-modal-foot\{flex:none;\}/);
});

test('delete still asks to confirm, and unsaved edits are protected on every way out', () => {
  assert.match(ugc, /if \(!\(await confirmDialog\(`Delete \$\{c\.name\}\? This can't be undone/);
  assert.match(ugc, /m\.kind === 'creator' && discard !== true && creatorDirty\(\)/);
  assert.match(ugc, /You have unsaved changes\. Close without saving them\?/);
  assert.match(ugc, /const leaveCreator = async \(\) =>/);
  assert.match(ugc, /creatorSnapshot\(form\)/);
});

test('shipping shows a one-line summary that opens to every address field (which stay in the form)', () => {
  assert.match(ugc, /data-act="ship-toggle"/);
  assert.match(ugc, /class="ugc-cm-grid2 ugc-cm-shipfields" id="ugc-cm-shipfields"\$\{open \? '' : ' hidden'\}/);
  assert.match(ugc, /if \(!street && !place\) return '';/);
});

test('Instagram and TikTok link out only for a real handle or a link', () => {
  assert.match(ugc, /function socialUrl\(kind, value\)/);
  assert.match(ugc, /https:\/\/www\.tiktok\.com\/@\$\{h\}/);
  assert.match(ugc, /https:\/\/www\.instagram\.com\/\$\{h\}/);
  assert.match(ugc, /target="_blank" rel="noopener"/);
});

test('the Meta results are drawn into their own block, so typing is not lost when they arrive', () => {
  assert.match(ugc, /box\.innerHTML = perfHtml\(S\.modal\.creator, perf\)/);
  assert.doesNotMatch(ugc.slice(ugc.indexOf('async function openCreator'), ugc.indexOf('// ---------- importing creators')), /renderCreatorModal\(\); \}\s*\}\)\.catch/);
});
