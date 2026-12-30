// AI Ads Builder, a whole folder at once (v3.3.2). WNDRR, 30 Dec 2026: "would be good if you can just upload a folder and then it knows to make what ever
// video types are in the folder with the footage".
// The footage folders are sorted PRODUCT / VIDEO TYPE / (shoot or colour) / clips, so the folder names say what to make: one ad for each video type of
// each product. Pure functions (no page, no server), so they can be tested; clipAds.js puts the ads on the page.

// A folder's name to compare: "1. In the Wild × Flatlay" -> "IN THE WILD X FLATLAY"
const cfKey = (s) => String(s || '').toUpperCase().replace(/^\s*\d+[.)]\s*/, '').replace(/×/g, 'X').replace(/&/g, ' AND ').replace(/[^A-Z0-9]+/g, ' ').trim();

// What the team calls the video types on folders -> the edit style's name (the first that's switched on)
const CF_TYPES = [
  [['CONCRETE DROP', 'CONCRETE DROPS', 'CONCRETE FLAT LAY DROP', 'CONCRETE FLATLAY DROP', 'CONCRETE FLATLAY', 'CONCRETE FLAT LAY', 'FLAT LAY', 'FLATLAY', 'FLAT LAYS', 'FLATLAYS', 'FL'], ['Concrete Flat-Lay Drop', 'Concrete Drop']],
  [['CONCRETE ZOOM', 'CONCRETE DROP ZOOM'], ['Concrete Zoom']],
  [['ITW', 'IN THE WILD'], ['In the Wild']],
  [['ITW X FLATLAY', 'ITW X FLAT LAY', 'IN THE WILD X FLATLAY', 'IN THE WILD X FLAT LAY'], ['In the Wild x Flatlay']],
  [['STYLING', 'STYLED', 'GRWM', 'MIRROR', 'MIRROR FIT CHECK'], ['Styling']],
  [['FACELESS TRY ON', 'FACELESS TRYON', 'FACELESS', 'TRY ON'], ['Faceless Try On']],
  [['POV IPHONE', 'IPHONE POV', 'POV'], ['POV iPhone']],
  [['RUG DROP', 'RUG DROPS', 'RUG'], ['Rug Drop']],
];
const CF_MIXED = ['MIXED', 'MIXED EDIT', 'MIX'];
// Video types with no edit style of their own: the AI picks from the clips, and is told what the folder was called
const CF_OTHER_TYPES = ['ECOM BTS', 'E COMM BTS', 'BTS', 'UGC CREATOR', 'REPLY TO COMMENT', 'REPLYING TO COMMENTS', 'GREEN SCREEN', 'PRODUCT TALKTHROUGH', 'TALKTHROUGH',
  'OFFICE FIT CHECK', 'FIT CHECK', 'CONCRETE OUTFIT LAYOUT', 'OUTFIT LAYOUT', 'UNBOXING'];
// Folders that hold products or footage, and aren't the name of one
const CF_NOT_A_NAME = ['WHOLE DROP', 'NOT USED', 'RAW', 'RAW FOOTAGE', 'FOOTAGE', 'FOOTAGE IN', 'CLIPS', 'VIDEO', 'VIDEOS', 'AI ADS BUILDER', 'CORE AND UGC', 'CORE PRODUCTS', 'UGC', 'COLLABS', 'BRAND', 'OTHER', 'WNDRR', 'DESKTOP', 'DOWNLOADS'];
const cfIsName = (s) => Boolean(cfKey(s)) && !CF_NOT_A_NAME.includes(cfKey(s)) && !/^[\d ]+( UPLOAD( \d+)?)?$/.test(cfKey(s));

// The video type a folder's name stands for: { label, style } (style '': the AI picks), or null when it isn't one.
// styles: the edit styles switched on. mixed: the mixed edit's name.
function cfTypeOf(folder, styles, mixed) {
  const key = cfKey(folder);
  if (!key) return null;
  const on = (name) => styles.find((s) => cfKey(s) === cfKey(name));
  if (mixed && CF_MIXED.includes(key)) return { label: 'Mixed', style: mixed };
  const known = CF_TYPES.find(([names]) => names.includes(key));
  const style = on(key) || (known && known[1].map(on).find(Boolean)) || '';
  if (style) return { label: style, style };
  return known || CF_OTHER_TYPES.includes(key) ? { label: cfNice(folder), style: '' } : null;
}

// "COLLECTIVE TECH TRACKSHORT" -> "Collective Tech Trackshort"; a name typed with small letters stays as it is
function cfNice(name) {
  const s = String(name || '').replace(/^\s*\d+[.)]\s*/, '').replace(/\s+/g, ' ').trim();
  if (/[a-z]/.test(s)) return s;
  return s.split(' ').map((w) => (/\d/.test(w) || /^(UGC|POV|BTS|ITW)$/.test(w) ? w : w.charAt(0) + w.slice(1).toLowerCase())).join(' ');
}

// The ads in a folder. items: [{ path: 'PRODUCT/VIDEO TYPE/SHOOT/clip.mov', … }] -> [{ name, label, style, kind, note, items, over }], one for each video
// type of each product. over: how many clips were more than one ad takes (max), and left out.
function cfPlan(items, { styles = [], mixed = '', max = 40 } = {}) {
  const list = items.map((item) => ({ item, dirs: String(item.path || '').split('/').filter(Boolean).slice(0, -1) }));
  list.forEach((f) => {
    for (let i = f.dirs.length - 1; i >= 0 && !f.type; i -= 1) { // the deepest one: what's under it is a shoot or a colour
      f.type = cfTypeOf(f.dirs[i], styles, mixed);
      if (f.type) f.at = i;
    }
  });
  // a folder beside the ones that are video types is one too, whatever it's called
  const products = new Set(list.filter((f) => f.type).map((f) => f.dirs.slice(0, f.at).join('/')));
  list.filter((f) => !f.type).forEach((f) => {
    for (let i = f.dirs.length - 1; i >= 1 && !f.type; i -= 1) {
      if (products.has(f.dirs.slice(0, i).join('/')) && cfIsName(f.dirs[i]) && !products.has(f.dirs.slice(0, i + 1).join('/'))) Object.assign(f, { type: { label: cfNice(f.dirs[i]), style: '' }, at: i });
    }
  });
  // no video types in it at all: one ad, named after the folder every clip is in
  const shared = list.reduce((all, f) => (all === null ? f.dirs : all.slice(0, all.findIndex((x, i) => x !== f.dirs[i]) < 0 ? all.length : all.findIndex((x, i) => x !== f.dirs[i]))), null) || [];
  const groups = new Map();
  list.forEach((f) => {
    const above = f.type ? f.dirs.slice(0, f.at) : products.size ? f.dirs : shared;
    const name = cfNice([...above].reverse().find(cfIsName) || '');
    const label = f.type ? f.type.label : '';
    const id = `${cfKey(name)}|${label}`;
    if (!groups.has(id)) {
      const keys = f.dirs.map(cfKey);
      const kind = keys.some((k) => k === 'UGC' || k === 'UGC CREATOR') ? 'ugc' : keys.includes('COLLABS') ? 'collabs' : keys.includes('BRAND') ? 'brand' : null;
      groups.set(id, { name, label, style: f.type ? f.type.style : '', kind, note: f.type && !f.type.style ? `These clips are from our ${label} folder.` : '', items: [] });
    }
    groups.get(id).items.push(f.item);
  });
  const by = (a, b) => a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' });
  return [...groups.values()]
    .sort((a, b) => by(a.name, b.name) || Number(!a.label) - Number(!b.label) || by(a.label, b.label))
    .map((g) => {
      const all = [...g.items].sort((a, b) => by(a.path, b.path));
      return { ...g, items: all.slice(0, max), over: Math.max(0, all.length - max) };
    });
}

if (typeof module !== 'undefined') module.exports = { cfKey, cfTypeOf, cfNice, cfPlan };
