// v3.0.9 (WNDRR, 21 Dec 2026): clicking Upcoming Drops (or Promotions) in the sidebar goes back to its main page from inside a drop
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
const src = app.match(/const SIDEBAR_HOME_HASH = [^\n]+\nfunction sidebarTabClick\(tab\) \{[\s\S]*?\n\}/)[0];

function page(hash, { restricted = [] } = {}) {
  const active = new Set();
  const calls = [];
  const ctx = {
    window: { location: { hash } },
    document: { getElementById: (id) => ({ classList: { contains: (c) => c === 'active' && active.has(id) } }) },
    switchTab: (name) => { calls.push(name); if (!restricted.includes(name)) { active.clear(); active.add(`tab-${name}`); } },
  };
  vm.createContext(ctx);
  vm.runInContext(`${src}\nthis.click = sidebarTabClick;`, ctx);
  return { click: ctx.click, ctx, calls };
}

test('inside a drop or a product, clicking Upcoming Drops goes back to the list of drops', () => {
  for (const at of ['#drops/12', '#drops/12/W27AA002']) {
    const p = page(at);
    p.click('drops');
    assert.strictEqual(p.ctx.window.location.hash, '#drops', at);
    assert.deepStrictEqual(p.calls, ['drops']);
  }
});

test('the same for Promotions; already on the list, or another page, nothing extra happens', () => {
  const promo = page('#promotions/4/stage-2');
  promo.click('promotions');
  assert.strictEqual(promo.ctx.window.location.hash, '#promotions');
  const list = page('#drops');
  list.click('drops');
  assert.strictEqual(list.ctx.window.location.hash, '#drops');
  const dash = page('#drops/12');
  dash.click('dashboard');
  assert.strictEqual(dash.ctx.window.location.hash, '#drops/12', 'other pages leave the address alone');
});

test('someone without access stays put (no second "no access" message from the address changing)', () => {
  const p = page('#drops/12', { restricted: ['drops'] });
  p.click('drops');
  assert.strictEqual(p.ctx.window.location.hash, '#drops/12');
});

test('the sidebar buttons use it, and routing an address still keeps the drop it names', () => {
  assert.match(app, /btn\.addEventListener\('click', \(\) => sidebarTabClick\(btn\.dataset\.tab\)\);/);
  assert.match(app, /if \(hash\.startsWith\('#drops'\)\) \{\n    switchTab\('drops'\);\n    renderDropsRoute\(\);/);
});
