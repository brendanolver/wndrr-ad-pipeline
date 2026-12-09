'use strict';
// v2.4.4: a link straight to a page (Tuesday's "New Stock Request" email links to #planning/shoot-plan) opens that page when the app is opened
// from it, sign-in included. A refresh, no hash, or a hash the app doesn't route still lands on the Dashboard, as before. The real showApp and
// openInitialDeepLink are pulled out of app.js and run with a stand-in page, so the behaviour under test is the shipped code.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');

const block = app.slice(app.indexOf('let initialDeepLinkChecked = false;'), app.indexOf('async function checkSession()'));

/** One page load: the hash it was opened with, how it was opened ('navigate' or 'reload') and the modules the person can't open. */
function pageLoad({ hash = '', navType = 'navigate', restricted = [] } = {}) {
  const calls = { routed: [], tabs: [], replaced: 0 };
  const el = () => ({ style: {} });
  const ctx = {
    state: { restrictedModules: restricted },
    window: {
      location: { hash, pathname: '/', search: '' },
      history: { replaceState: () => { calls.replaced += 1; ctx.window.location.hash = ''; } },
      performance: {},
    },
    performance: { getEntriesByType: (t) => (t === 'navigation' ? [{ type: navType }] : []) },
    document: { getElementById: el },
    renderSidebarUser() {}, applySidebarGroupDefaults() {}, applySidebarModuleAccess() {}, loadAll() {}, vhLoad() {}, urRefreshCount() {},
    handleHashRoute: () => calls.routed.push(ctx.window.location.hash),
    switchTab: (name) => calls.tabs.push(name),
  };
  vm.createContext(ctx);
  vm.runInContext(`${block}\nthis.showApp = showApp;`, ctx);
  return { showApp: ctx.showApp, calls };
}

test('an email link to the Shoot Plan opens the Shoot Plan, not the Dashboard (straight away, or after signing in)', () => {
  const { showApp, calls } = pageLoad({ hash: '#planning/shoot-plan' });
  showApp();
  assert.deepEqual(calls.routed, ['#planning/shoot-plan']);
  assert.deepEqual(calls.tabs, [], 'the Dashboard is not opened over it');
  assert.equal(calls.replaced, 0, 'the link is kept');
});

test('the other pages the app routes and shares open the same way', () => {
  for (const hash of ['#planning', '#planning/core', '#drops/5', '#promotions/3']) {
    const { showApp, calls } = pageLoad({ hash });
    showApp();
    assert.deepEqual(calls.routed, [hash], hash);
    assert.deepEqual(calls.tabs, [], hash);
  }
});

test('a refresh, no hash, an unknown hash, or a module the person cannot open all land on the Dashboard as before', () => {
  for (const load of [
    { hash: '#planning/shoot-plan', navType: 'reload' },
    { hash: '' },
    { hash: '#settings' },
    { hash: '#meta-performance' },
    { hash: '#planning/drop/5' },
    { hash: '#planning/shoot-plan', restricted: ['planning'] },
  ]) {
    const { showApp, calls } = pageLoad(load);
    showApp();
    assert.deepEqual(calls.routed, [], JSON.stringify(load));
    assert.deepEqual(calls.tabs, ['dashboard'], JSON.stringify(load));
    assert.equal(calls.replaced, load.hash ? 1 : 0, 'a leftover hash is cleared');
  }
});

test('the link is only looked at once per page load: signing out and back in lands on the Dashboard', () => {
  const { showApp, calls } = pageLoad({ hash: '#planning/shoot-plan' });
  showApp();
  showApp();
  assert.deepEqual(calls.routed, ['#planning/shoot-plan']);
  assert.deepEqual(calls.tabs, ['dashboard']);
});
