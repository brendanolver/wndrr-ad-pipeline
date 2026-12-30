// v3.2.8 (WNDRR, 30 Dec 2026: "would be good to add in the graphic tee bundle, short bundle, trackpant bundle and so on and then … pull those
// urls from the bundle page on the website"): the bundles on Meta Upload's "What's it for?".
// They're the tiles on wndrr.com/pages/bundles-deals, read again every 6 hours, so a bundle added or taken down there follows by itself. A
// tile is a picture with a link: "bundle-shorts-buy-3-save-20" says what it is (3 SHORTS, 20% off). When the page can't be read, the last
// list read is used, else BUNDLES (that page on 30 Dec 2026).
const site = require('./wndrrSite');
const { dealLine } = require('./captionWriter');

const PAGE = '/pages/bundles-deals';
const KEEP_MS = 6 * 60 * 60 * 1000;
const RETRY_MS = 15 * 60 * 1000;

const BUNDLES = [
  'bundle-tees-buy-3-save-40', 'bundle-trackpants-buy-2-save-20', 'bundle-sweats-buy-2-save-20', 'bundle-shorts-buy-3-save-20',
  'bundle-reg-fit-tees-buy-3-save-20', 'bundle-soho-tees-buy-3-save-20', 'halo-collection', 'sport-track-sets',
];
const NAMES = { tees: 'GRAPHIC TEES' }; // the website calls its tee bundle "3 graphic tees"
// The two whose link doesn't say what they are (their pictures say 20% off)
const SETS = { 'halo-collection': { what: 'HALO SETS', off: 20 }, 'sport-track-sets': { what: 'TRACK SETS', off: 20 } };

const small = (t) => t.toLowerCase().replace(/\bhalo\b/, 'Halo').replace(/\bsoho\b/, 'Soho');

// pure: a collection's address -> { id, count, what, off, name, label, offer, headline, url }
// name: its slot in the ad name ("3 SHORTS"); offer: the deal in a sentence, only what the bundle page says.
function bundleOf(id) {
  const m = /^bundle-(.+)-buy-(\d{1,2})-save-(\d{1,2})$/.exec(id);
  const set = SETS[id];
  const words = (s) => s.replace(/-/g, ' ').toUpperCase();
  const what = m ? NAMES[m[1]] || words(m[1]) : set ? set.what : words(id.replace(/^bundle-/, ''));
  const count = m ? Number(m[2]) : null;
  const off = m ? Number(m[3]) : set ? set.off : null;
  const name = count ? `${count} ${what}` : what;
  return {
    id, count, what, off, name,
    label: `${name} BUNDLE${off ? ` (${off}% OFF)` : ''}`,
    offer: !off ? '' : count ? `Buy ${count} ${small(what)}, get ${off}% off.` : `Get ${off}% off ${small(what)}.`,
    headline: !off ? `${name} BUNDLE` : count ? `BUY ${count} ${what}, GET ${off}% OFF` : `${off}% OFF ${what}`,
    url: `${site.SITE}/collections/${id}`,
  };
}

// pure: the bundle page's tiles, in its order
function tilesOf(html) {
  const out = [];
  for (const a of String(html || '').match(/<a\b[^>]*campaign-tile-grid__link[^>]*>/g) || []) {
    const m = /href="(?:https:\/\/(?:www\.)?wndrr\.com)?\/collections\/([a-z0-9-]{3,100})(?:[/?#][^"]*)?"/.exec(a);
    if (m && !out.includes(m[1])) out.push(m[1]);
  }
  return out;
}

const kept = { ids: null, at: 0, triedAt: 0, asking: null };

function refresh(deps = {}) {
  if (kept.asking) return kept.asking;
  const now = (deps.now || Date.now)();
  if (now - kept.at < KEEP_MS || now - kept.triedAt < RETRY_MS) return Promise.resolve();
  kept.triedAt = now;
  kept.asking = (deps.read || site.read)(PAGE).then((html) => {
    const ids = tilesOf(html);
    if (ids.length) { kept.ids = ids; kept.at = now; }
  }).catch((e) => console.warn(`[bundles] the bundle page couldn't be read: ${e.message}`)).finally(() => { kept.asking = null; });
  return kept.asking;
}

// The bundles to pick from. Waits a moment for the website the first time, then never.
async function list(deps = {}) {
  const asking = refresh(deps);
  if (!kept.ids) await Promise.race([asking, new Promise((r) => { setTimeout(r, deps.waitMs || 3000); })]);
  return (kept.ids || BUNDLES).map(bundleOf);
}
// One that's picked: any bundle the page has now or had when this was written. null for anything else.
const known = (id) => (typeof id === 'string' && ((kept.ids || []).includes(id) || BUNDLES.includes(id)) ? bundleOf(id) : null);

// The ad text a bundle ad starts with: the text on screen, the deal (unless the text on screen says it already), then the site.
function copyFor(bundle, hookLine) {
  const said = bundle.off && new RegExp(`\\b${bundle.off}\\s?%`).test(hookLine || '');
  const line = said ? (bundle.count ? `Mix and match your ${bundle.count} ${small(bundle.what)}.` : `Pick your ${small(bundle.what)}.`) : dealLine(bundle);
  return [hookLine, line, 'www.wndrr.com'].filter(Boolean).join('\n\n');
}

module.exports = { BUNDLES, bundleOf, tilesOf, list, known, refresh, copyFor, _kept: kept };
