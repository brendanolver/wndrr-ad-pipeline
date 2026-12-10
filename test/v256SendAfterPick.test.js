// v2.5.6 (WNDRR, 10 Dec 2026): "why can't I add the ad to Meta from this screen?" Ticking Pick under a concept on Upcoming Drops left Send to
// Meta greyed out: the concept's panel isn't redrawn while the cursor is in it (so a note being typed isn't wiped), and the ticked Pick box
// counted as the cursor being in it. Only a box someone types in holds the redraw back now.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const js = read('public', 'aiBuilder.js');

const typingFn = () => {
  const m = js.match(/const aicTyping = \(el\) => [^;]+;/);
  assert.ok(m, 'aicTyping is defined');
  return vm.runInNewContext(`(${m[0].replace(/^const aicTyping = /, '').replace(/;$/, '')})`);
};

test('a Pick tick box (or a button) does not hold back the redraw; a text box, note or song picker does', () => {
  const typing = typingFn();
  assert.equal(typing({ tagName: 'INPUT', type: 'checkbox' }), false);
  assert.equal(typing({ tagName: 'INPUT', type: 'radio' }), false);
  assert.equal(typing({ tagName: 'INPUT', type: 'button' }), false);
  assert.equal(typing({ tagName: 'BUTTON', type: 'button' }), false);
  assert.equal(typing(null), false);
  assert.equal(typing({ tagName: 'TEXTAREA' }), true);
  assert.equal(typing({ tagName: 'INPUT', type: 'text' }), true);
  assert.equal(typing({ tagName: 'SELECT' }), true);
});

test('the concept panels use it, and the Pick tick box is still a checkbox inside the panel', () => {
  const fill = js.slice(js.indexOf('function aicFillPanels()'), js.indexOf('// "Make again with these changes"'));
  assert.match(fill, /panel\.contains\(document\.activeElement\) && aicTyping\(document\.activeElement\)\) return;/);
  assert.doesNotMatch(fill, /\['TEXTAREA', 'INPUT', 'SELECT'\]/);
  assert.match(js, /<label class="aib-pick"><input type="checkbox"/);
});

test('version 2.5.6 and its docs', () => {
  assert.ok(require('../package.json').version >= '2.5.6');
  const entry = require('../version-history.json').entries.find((e) => e.version === '2.5.6');
  assert.ok(entry);
  assert.match(entry.changes.join(' '), /Send to Meta/);
  assert.match(read('docs', 'ai-ads-builder.md'), /## POV iPhone cuts and Send to Meta after Pick \(v2\.5\.6\)/);
});
