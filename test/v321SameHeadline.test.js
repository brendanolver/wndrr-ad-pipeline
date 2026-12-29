// v3.2.1 (WNDRR, 29 Dec 2026: "Add the button"): one headline for all the ads in Send to Meta, with every ad keeping its own text.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'aiBuilder.js'), 'utf8');
const ad = (id, more = {}) => ({ video_id: id, name: `#356_ad ${id}`, creator: '*', primary_text: `Text ${id}`, headline: '', description: 'Elevate your everyday', link: 'https://www.wndrr.com', ...more });

function windowWith(items, problems = {}) {
  const said = [];
  const ctx = vm.createContext({
    document: { addEventListener() {}, getElementById: () => ({ addEventListener() {} }), querySelector: () => null, querySelectorAll: () => [] }, window: {}, addEventListener() {}, setInterval: () => 0, clearInterval() {}, state: { restrictedModules: [] }, console, setTimeout, clearTimeout,
    escapeHtml: (s) => String(s), items, problems, said, toast: (text, bad) => said.push([text, Boolean(bad)]),
  });
  vm.runInContext(src, ctx);
  vm.runInContext("Object.assign(aimState, { items, problems, data: {}, mode: 'upload' }); var drawn = 0; aimRender = () => { drawn += 1; };", ctx);
  return { said, run: (code) => vm.runInContext(code, ctx) };
}

test('the first headline goes on every ad, and nothing else changes', () => {
  const items = [ad(1, { headline: '3 graphic tees, 40% off' }), ad(2), ad(3, { headline: 'Another one' })];
  const problems = { 2: ['Write a headline.'] };
  const w = windowWith(items, problems);
  w.run('aimSameHeadlineForAll()');
  assert.deepEqual(items.map((i) => i.headline), Array(3).fill('3 graphic tees, 40% off'));
  assert.deepEqual(items.map((i) => [i.primary_text, i.name, i.link]), [1, 2, 3].map((n) => [`Text ${n}`, `#356_ad ${n}`, 'https://www.wndrr.com']));
  assert.deepEqual(problems, {});
  assert.equal(w.run('drawn'), 1);
  assert.deepEqual(w.said, [['That headline is on all 3 ads now.', false]]);
});

test('with no headline in the first ad it asks for one and wipes nothing', () => {
  const items = [ad(1, { headline: '  ' }), ad(2, { headline: 'Kept' })];
  const w = windowWith(items);
  w.run('aimSameHeadlineForAll()');
  assert.equal(items[1].headline, 'Kept');
  assert.deepEqual(w.said, [['Type a headline in the first ad, then press this.', true]]);
});

test('the button is under the first ad only, and only with more than one ad', () => {
  const shown = (w, i) => /Use this headline for all the ads/.test(w.run(`aimItemHtml(aimState.items[${i}], ${i})`));
  const two = windowWith([ad(1), ad(2)]);
  assert.deepEqual([shown(two, 0), shown(two, 1)], [true, false]);
  assert.equal(shown(windowWith([ad(1)]), 0), false);
});
