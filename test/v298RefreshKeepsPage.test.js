'use strict';
// v2.9.8 (WNDRR, 18 Dec 2026): Refresh, top right of every page, reloads the app and comes back to the page it was pressed on (with the place
// in it: an Upcoming Drops product and its open View Edits panels, a Settings panel, a UGC brief), not the Dashboard. The browser's own reload
// still lands on the Dashboard. The real currentPlace / showApp / resumeRefreshPlace are pulled out of app.js and run with a stand-in page.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const app = read('public', 'app.js');

const block = app.slice(app.indexOf('let initialDeepLinkChecked = false;'), app.indexOf('async function checkSession()'));
const KEY = 'wndrr-refresh-place';

function page({ tab = 'dashboard', hash = '', navType = 'reload', restricted = [], hidden = [], settings = null, store = {}, scrollY = 0, ads = null, ugc = null } = {}) {
  const calls = { routed: [], tabs: [], panels: [], replaced: [], reloads: 0, scrolls: [] };
  const storage = { ...store };
  const tabBtn = (name) => ({ dataset: { tab: name }, style: { display: hidden.includes(name) ? 'none' : '' } });
  const ctx = {
    state: { restrictedModules: restricted },
    sessionStorage: {
      getItem: (k) => (k in storage ? storage[k] : null),
      setItem: (k, v) => { storage[k] = String(v); },
      removeItem: (k) => { delete storage[k]; },
    },
    CSS: { escape: (s) => s },
    Date,
    setTimeout: () => 0,
    window: {
      location: { hash, pathname: '/', search: '', reload: () => { calls.reloads += 1; } },
      history: { replaceState: (_s, _t, url) => { calls.replaced.push(url); ctx.window.location.hash = url.startsWith('#') ? url : ''; } },
      scrollY,
      innerHeight: 800,
      performance: {},
      scrollTo: (_x, y) => calls.scrolls.push(y),
      addEventListener() {},
    },
    performance: { getEntriesByType: (t) => (t === 'navigation' ? [{ type: navType }] : []) },
    document: {
      documentElement: { scrollHeight: 5000 },
      getElementById: (id) => (id.startsWith('settings-panel-') ? { id } : { style: {}, classList: { add() {}, remove() {} } }),
      querySelector: (sel) => {
        if (sel === '.tab-btn.active[data-tab]') return tabBtn(tab);
        if (sel.startsWith('.tab-btn[data-tab="')) return tabBtn(sel.slice(19, -2));
        if (sel === '.settings-panel.active') return settings ? { id: `settings-panel-${settings}` } : null;
        return null;
      },
    },
    renderSidebarUser() {}, applySidebarGroupDefaults() {}, applySidebarModuleAccess() {}, loadAll() {}, vhLoad() {}, urRefreshCount() {},
    handleHashRoute: () => calls.routed.push(ctx.window.location.hash),
    switchTab: (name) => calls.tabs.push(name),
    switchSettingsPanel: (name) => calls.panels.push(name),
  };
  if (ads) {
    ctx.aibpState = { key: ads.key, open: new Set(ads.open) };
    ctx.awState = { ws: new Map(ads.ws) };
  }
  if (ugc) ctx.window.ugcPlace = () => ugc;
  ctx.window.ugcResume = (p) => { calls.ugcResume = p; };
  vm.createContext(ctx);
  vm.runInContext(`${block}\nthis.showApp = showApp; this.currentPlace = currentPlace; this.refreshKeepingPlace = refreshKeepingPlace;`, ctx);
  return { ctx, calls, storage };
}

/** Press Refresh on one page, then load the app again with what it saved. */
function refreshFrom(before, after = {}) {
  const one = page(before);
  one.ctx.refreshKeepingPlace();
  assert.equal(one.calls.reloads, 1, 'the page reloads');
  const two = page({ hash: before.hash || '', ...after, store: one.storage });
  two.ctx.showApp();
  return { saved: JSON.parse(one.storage[KEY]), ...two };
}

test('Refresh on a page the address keeps (an Upcoming Drops product) reopens that product, not the Dashboard', () => {
  const { calls, storage, saved } = refreshFrom({ tab: 'drops', hash: '#drops/4/product/AB1234567CD' });
  assert.equal(saved.hash, '#drops/4/product/AB1234567CD');
  assert.deepEqual(calls.routed, ['#drops/4/product/AB1234567CD']);
  assert.deepEqual(calls.tabs, [], 'the Dashboard is not opened over it');
  assert.equal(storage[KEY], undefined, 'the saved place is used once');
});

test('Refresh on a page without an address (Settings, UGC, Editing) reopens that page, and its Settings panel', () => {
  let r = refreshFrom({ tab: 'settings', settings: 'creative-playbook' });
  assert.deepEqual(r.calls.tabs, ['settings']);
  assert.deepEqual(r.calls.panels, ['creative-playbook']);
  r = refreshFrom({ tab: 'editing' });
  assert.deepEqual(r.calls.tabs, ['editing']);
  assert.deepEqual(r.calls.routed, []);
});

test('an address left over from an earlier page is not used: the page Refresh was pressed on wins', () => {
  // on UGC with #drops/4 still in the address (UGC doesn't set one)
  const { calls, saved } = refreshFrom({ tab: 'ugc', hash: '#drops/4', ugc: { view: 'job', job: 8 } });
  assert.equal(saved.hash, undefined);
  assert.deepEqual(calls.tabs, ['ugc']);
  assert.deepEqual(calls.routed, []);
  assert.deepEqual(calls.replaced, ['/'], 'the leftover address is cleared');
  assert.deepEqual(JSON.parse(JSON.stringify(calls.ugcResume)), { view: 'job', job: 8 }, 'the UGC brief that was open is handed to the UGC page');
});

test('the open View Edits panels and the ad picked in each are saved for the product page', () => {
  const ads = { key: '4|AB1234567CD', open: [31, 32], ws: [[31, { selected: 701, filter: 'all', tab: 'details', form: { x: 1 } }], [33, { selected: 9, filter: 'latest', tab: 'edit' }]] };
  const { saved, ctx } = refreshFrom({ tab: 'drops', hash: '#drops/4/product/AB1234567CD', ads });
  assert.deepEqual(saved.ads, { key: '4|AB1234567CD', open: [31, 32], ws: [[31, { selected: 701, filter: 'all', tab: 'details' }]] }, 'only open panels, and no half-made changes');
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.window.aibpResume)), saved.ads, 'handed to the product page to reopen');
});

test('how far down the page it was comes back', () => {
  const { calls } = refreshFrom({ tab: 'editing', scrollY: 1240 });
  assert.deepEqual(calls.scrolls, [1240]);
});

test("the browser's own reload, an old saved place, or a page the person can no longer open still lands on the Dashboard", () => {
  // the browser's reload: nothing saved
  let p = page({ hash: '#drops/4' });
  p.ctx.showApp();
  assert.deepEqual(p.calls.tabs, ['dashboard']);
  // saved 20 minutes ago (the reload never happened)
  p = page({ store: { [KEY]: JSON.stringify({ at: Date.now() - 20 * 60 * 1000, tab: 'settings' }) } });
  p.ctx.showApp();
  assert.deepEqual(p.calls.tabs, ['dashboard']);
  assert.equal(p.storage[KEY], undefined);
  // the module was taken away meanwhile, or is hidden from them
  for (const opts of [{ restricted: ['planning'] }, { hidden: ['planning'] }]) {
    p = page({ ...opts, store: { [KEY]: JSON.stringify({ at: Date.now(), tab: 'planning', hash: '#planning/core' }) } });
    p.ctx.showApp();
    assert.deepEqual(p.calls.routed, []);
    assert.deepEqual(p.calls.tabs, ['dashboard']);
  }
  // nonsense in storage
  p = page({ store: { [KEY]: '{not json' } });
  p.ctx.showApp();
  assert.deepEqual(p.calls.tabs, ['dashboard']);
});

test('a place saved for one page load is not reused when signing out and back in', () => {
  const one = page({ tab: 'settings', settings: 'users' });
  one.ctx.refreshKeepingPlace();
  const two = page({ store: one.storage });
  two.ctx.showApp();
  two.ctx.showApp();
  assert.deepEqual(two.calls.tabs, ['settings', 'dashboard']);
});

test('the button is on every page, top right, and wired up', () => {
  const html = read('public', 'index.html');
  assert.match(html, /<main>\s*<!--[^>]*-->\s*<div class="app-topbar"><button type="button" class="app-refresh" id="app-refresh"/);
  assert.match(html, /<symbol id="i-refresh"/);
  assert.match(read('public', 'styles.css'), /\.app-topbar\{display:flex;justify-content:flex-end;/);
  assert.match(app, /getElementById\('app-refresh'\)\?\.addEventListener\('click', refreshKeepingPlace\);\ncheckSession\(\);/);
  assert.ok(app.indexOf('if (resumeRefreshPlace()) return;') < app.indexOf('if (openInitialDeepLink()) return;'), 'checked before the email-link handling');
});

test('the product page and the edit window pick up what was saved', () => {
  const aib = read('public', 'aiBuilder.js');
  const reset = aib.indexOf('aimDockRender();\n  }\n  // v2.9.8');
  assert.ok(reset > 0 && aib.indexOf('window.aibpResume.key === key') > reset, 'restored after the per-product reset, so it is not wiped');
  const aw = read('public', 'adsWorkspace.js');
  const start = aw.indexOf('function awResume(');
  const end = aw.indexOf('\n// The newest set that has ads', start);
  const ctx = { awState: { ws: new Map() }, awLatestJob: () => ({ id: 5 }), AW_PAGE: 10 };
  vm.createContext(ctx);
  vm.runInContext(`${aw.slice(start, end)}\nthis.awResume = awResume; this.awWs = awWs;`, ctx);
  ctx.awResume([[31, { selected: 701, filter: 'uploaded', tab: 'details' }], [32, { selected: 'x', filter: 'nope', tab: 'nope' }]]);
  const a = ctx.awWs(31);
  assert.deepEqual([a.selected, a.auto, a.filter, a.tab], [701, false, 'uploaded', 'details']);
  const b = ctx.awWs(32);
  assert.deepEqual([b.selected, b.auto, b.filter, b.tab], [null, true, 'latest', 'edit'], 'anything odd is ignored');
  assert.equal(ctx.awState.resume.size, 0, 'each used once');
});

test('the UGC page reopens the same view', () => {
  const ugc = read('public', 'ugc.js');
  assert.match(ugc, /window\.ugcPlace = \(\) => \(\{ view: S\.view, job: /);
  assert.match(ugc, /if \(builder && S\.job && S\.job\.is_draft\) \{ await openBuilder\(\); return; \}/);
  assert.match(ugc, /catch \(err\) \{ if \(err\.status !== 404\) throw err; S\.view = 'jobs'; S\.job = null; \}/, 'a brief deleted meanwhile shows the list');
});
