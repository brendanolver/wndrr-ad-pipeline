// v3.2.1 (WNDRR, 29 Dec 2026: "Add the button") and v3.2.2 ("can the same for all ads also work for product type, ad text, headline, & link"):
// Send to Meta copies one box of the first ad to every ad, and leaves the others alone.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'aiBuilder.js'), 'utf8');
const ad = (id, more = {}) => ({ video_id: id, product_type: 'TEES', name: `#356_26-WK53_29-12_NAME ${id}_TEES_HOOK_Video_Single_*_TRY ON_Home Page`, creator: '*', primary_text: `Text ${id}`, headline: '', description: 'Elevate your everyday', link: 'https://www.wndrr.com', ...more });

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

const WANTED = { product_type: 'OTHER', primary_text: 'Buy 3, get 40% off', headline: '3 graphic tees, 40% off', link: 'https://www.wndrr.com/collections/bundle' };
const CALLED = { product_type: 'product type', primary_text: 'ad text', headline: 'headline', link: 'link' };

for (const field of Object.keys(WANTED)) {
  test(`${field}: the first ad's goes on every ad, and no other box changes`, () => {
    const items = [ad(1, { [field]: WANTED[field] }), ad(2), ad(3, { [field]: 'Something else' })];
    const before = JSON.parse(JSON.stringify(items));
    const problems = { 2: ['Write a headline.'] };
    const w = windowWith(items, problems);
    w.run(`aimSameForAll('${field}')`);
    items.forEach((it, i) => {
      const expected = { ...before[i], [field]: WANTED[field] };
      if (field === 'product_type' && i) expected.name = before[i].name.replace('_TEES_', '_OTHER_'); // it's in the ad name too
      assert.deepEqual(JSON.parse(JSON.stringify(it)), expected);
    });
    assert.deepEqual(problems, {});
    assert.equal(w.run('drawn'), 1);
    assert.deepEqual(w.said, [[`That ${CALLED[field]} is on all 3 ads now.`, false]]);
  });

  test(`${field}: empty in the first ad, so it asks for it and wipes nothing`, () => {
    const items = [ad(1, { [field]: ' ' }), ad(2, { [field]: 'Kept' })];
    const w = windowWith(items);
    w.run(`aimSameForAll('${field}')`);
    assert.equal(items[1][field], 'Kept');
    assert.equal(w.run('drawn'), 0);
    assert.equal(w.said.length, 1);
    assert.match(w.said[0][0], /in the first ad, then press this\.$/);
    assert.equal(w.said[0][1], true);
  });
}

test('the buttons are on the first ad only, and only with more than one ad', () => {
  const words = ['Same person in all the ads', 'Same product type in all the ads', 'Use this text for all the ads', 'Use this headline for all the ads', 'Use this link for all the ads'];
  const shown = (w, i) => { const html = w.run(`aimItemHtml(aimState.items[${i}], ${i})`); return words.filter((t) => html.includes(`>${t}</button>`)); };
  const two = windowWith([ad(1), ad(2)]);
  assert.deepEqual(shown(two, 0), words);
  assert.deepEqual(shown(two, 1), []);
  assert.deepEqual(shown(windowWith([ad(1)]), 0), []);
  const calls = [...two.run('aimItemHtml(aimState.items[0], 0)').matchAll(/onclick="aimSameForAll\('(\w+)'\)"/g)].map((m) => m[1]);
  assert.deepEqual(calls, ['product_type', 'primary_text', 'headline', 'link']);
});
