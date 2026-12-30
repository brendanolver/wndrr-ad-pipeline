// AI Ads → Meta (v2.0.9, v2.1.2): the pure parts (no database, no Meta). Used by routes/aiMeta.js.
// Ad sets in the Creative Library are one per batch and drop, named like "2027-A January #348 Drop 2 Creatives":
// year, a letter for the month (A = January … L = December), the month, the batch number, the drop, "Creatives".
// Every ad name in that ad set starts with the same batch number (#348_…), built by lib/adSetupNaming.js's buildMetaAdName.
const naming = require('./adSetupNaming');

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTH_LETTERS = 'ABCDEFGHIJKL';
const CTA_TYPES = { shop_now: 'SHOP_NOW', learn_more: 'LEARN_MORE', sign_up: 'SIGN_UP', shop_the_sale: 'SHOP_NOW' };
// The buttons the send window offers (Meta's names). Drop ads use Shop now.
const CTA_OPTIONS = [
  { value: 'SHOP_NOW', label: 'Shop now' }, { value: 'BUY_NOW', label: 'Buy now' }, { value: 'ORDER_NOW', label: 'Order now' },
  { value: 'GET_OFFER', label: 'Get offer' }, { value: 'LEARN_MORE', label: 'Learn more' }, { value: 'SIGN_UP', label: 'Sign up' },
];
// v2.1.2: what the team's own drop ads carry (read from their Creative Library ads, 2026-12-04).
const DISPLAY_LINK = 'wndrr.com';
const DROP_DESCRIPTION = 'Elevate your everyday';
// The Product Type slot of the team's Meta ad names: the stock system's category ("BOX FIT TEES"), the same list as the
// dropdown in the team's naming template. Most used first.
const PRODUCT_TYPES = [
  'BOX FIT TEES', 'HEAVY WEIGHT TEES', 'BASE FIT TEES', 'REGULAR FIT TEES', 'CUSTOM FIT TEES', 'VINTAGE FIT TEES', 'CLUB TEES',
  'SWEATS', 'SHORTS', 'SHIRTS', 'OUTERWEAR', 'L/S TOPS', 'TRACKPANTS', 'MUSCLE TOPS', 'SPORTS JERSEYS', 'PANTS', 'ACCESSORIES', 'OTHER',
];
// v3.2.8 (WNDRR: "if a bundle was selected lets add in here bundle"): what the send window's Product type offers. Not one of the stock system's
// categories, so it isn't in PRODUCT_TYPES (the Playbook's lists use those).
const BUNDLE_TYPE = 'BUNDLE';
const SEND_TYPES = [BUNDLE_TYPE, ...PRODUCT_TYPES];
// Shown in the creator slot until someone types who is in the video. An ad can't be sent with it.
const NO_CREATOR = '?';

// "DECEMBER DROP 2" -> { month: 11, dropNumber: 2 }. Either can be null.
function parseDrop(dropName) {
  const n = String(dropName || '').toLowerCase();
  const month = MONTHS.findIndex((m) => new RegExp(`\\b${m.toLowerCase()}\\b`).test(n) || new RegExp(`\\b${m.slice(0, 3).toLowerCase()}\\b`).test(n));
  const d = /\bdrop\s*#?\s*(\d{1,2})\b/.exec(n);
  return { month: month >= 0 ? month : null, dropNumber: d ? Number(d[1]) : null };
}

// The batch number in an ad set name: "2027-A January #348 Drop 2 Creatives" -> 348.
function batchFromAdSetName(name) {
  const m = /#\s*(\d{1,5})/.exec(String(name || ''));
  return m ? Number(m[1]) : null;
}

// v3.1.9: the batch number typed in the window, for an ad set with no #number in its name ("#C MARCH 2027 UGC").
function batchTyped(value) {
  const s = String(value == null ? '' : value).trim().replace(/^#\s*/, '');
  return /^\d{1,5}$/.test(s) && Number(s) > 0 ? Number(s) : null;
}

// The existing ad set a drop's ads belong in: same month and same drop number ("January … Drop 2"), newest first.
// No guess when the drop name has no drop number or month.
function suggestAdSet(adSets, dropName) {
  const { month, dropNumber } = parseDrop(dropName);
  if (month === null || dropNumber === null) return null;
  const monthRe = new RegExp(`\\b(${MONTHS[month]}|${MONTHS[month].slice(0, 3)})\\b`, 'i');
  const dropRe = new RegExp(`\\bdrop\\s*${dropNumber}\\b`, 'i');
  const hit = (adSets || []).find((s) => monthRe.test(s.name || '') && dropRe.test(s.name || '') && batchFromAdSetName(s.name));
  return hit || null;
}

// v3.1.8: the creative library the window starts on, or null when the person has to pick. An ad for a drop starts on the DROPS one;
// anything else (Meta Upload: UGC, core products, promotions) is asked, never guessed. With only one library, it's that one.
function suggestLibrary(libraries, { drop = false } = {}) {
  const list = libraries || [];
  if (list.length === 1) return list[0];
  const pinned = list.find((c) => c.pinned);
  if (pinned) return pinned;
  return (drop && list.find((c) => /\bDROPS?\b/i.test(c.name || '') && !/\bOLD\b/i.test(c.name || ''))) || null;
}

// The name for a new ad set in the team's style. The month comes from the drop's name, else its launch date.
function newAdSetName({ dropName, launchDate, batchNumber }) {
  const { month: namedMonth, dropNumber } = parseDrop(dropName);
  const d = launchDate ? new Date(launchDate) : new Date();
  const launchMonth = Number.isNaN(d.getTime()) ? new Date().getUTCMonth() : d.getUTCMonth();
  const month = namedMonth !== null ? namedMonth : launchMonth;
  let year = Number.isNaN(d.getTime()) ? new Date().getUTCFullYear() : d.getUTCFullYear();
  if (namedMonth !== null && namedMonth === 0 && launchMonth === 11) year += 1; // a "January" drop launching in late December
  const what = dropNumber !== null ? `Drop ${dropNumber}` : String(dropName || 'AI Ads').replace(/\s+/g, ' ').trim().toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
  return `${year}-${MONTH_LETTERS[month]} ${MONTHS[month]} #${batchNumber} ${what} Creatives`;
}

// Today's date where the team is, as YYYY-MM-DD (the server runs on UTC).
function todayInAustralia(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Melbourne', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

// One AI-made video's ad name, in the team's Meta naming template. Without a batch number it starts "#—" until an ad set is chosen.
// productType is the team's Product Type ("BOX FIT TEES"); creator is the person in the video ("?" until someone types it).
// v2.4.6: urlLinkPage 'home' for an ad with no product (Meta Upload), so the name ends "Home Page" instead of "Product".
// v3.1.0: mediaType 'image' for a still ("…_Image_Single_*_CONCRETE FLATLAY_Product"), as the team names them.
function aiAdName({ batchNumber = null, date, productName, productCategory, productType, hook, conceptName, creator, urlLinkPage = 'product', mediaType = 'video' }) {
  const d = date || todayInAustralia();
  const [y, m, day] = d.split('-').map(Number);
  const name = naming.buildMetaAdName({
    batchNumber,
    weekNo: naming.weekCode(new Date(y, m - 1, day)),
    adDate: d,
    productName,
    productCategory,
    hookShort: naming.shortenHook(oneLine(hook), productName, productCategory), // v2.7.8: a hook on two lines is named as one line
    mediaType,
    adType: 'single',
    creatorName: NO_CREATOR,
    conceptLabel: conceptName,
    urlLinkPage,
    adCategory: 'new_drop',
  });
  return withNamePart(withNamePart(name, 'type', productType), 'creator', creator || NO_CREATOR);
}

// A value for one slot of an ad name: capitals, no "_" (it separates the slots), one line.
const namePart = (v) => String(v == null ? '' : v).replace(/_/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase().slice(0, 60);

// Swaps one slot of a template ad name: "type" (Product Type, the 5th) or "creator" (3rd from the end).
// A name that isn't in the template's shape (someone rewrote it) is left alone.
function withNamePart(adName, which, value) {
  const s = String(adName || '');
  const v = namePart(value);
  if (!v) return s;
  const parts = s.split('_');
  if (parts.length < 11) return s;
  parts[which === 'type' ? 4 : parts.length - 3] = v;
  return parts.join('_');
}

// The Product Type for a product: its stock-system category ("BOX FIT TEES"), else the app's own category made plural
// ("Box Fit Tee" -> "BOX FIT TEES"), matched to the team's list where it can be.
function productTypeFor({ amCategory, category }) {
  const fromStock = namePart(amCategory);
  if (fromStock) return fromStock;
  const c = namePart(category);
  if (!c) return null;
  const bare = (t) => t.replace(/S$/, '');
  return PRODUCT_TYPES.find((t) => bare(t) === bare(c)) || (c.endsWith('S') ? c : `${c}S`);
}

// v2.1.3: which footage a job's videos were made from, so "who's in the video" can be filled in from earlier ads of the
// same footage. Cloud jobs: the Dropbox footage folder (brief.cloud.footage_path). Mac jobs: the "1. FOOTAGE IN" folder name.
function footageKey(job) {
  if (!job) return null;
  if (job.runner === 'cloud') {
    const p = job.footage_path || (job.brief && job.brief.cloud && job.brief.cloud.footage_path);
    return p ? `cloud:${String(p).trim().toLowerCase()}` : null;
  }
  return job.folder_name ? `mac:${String(job.folder_name).trim().toLowerCase()}` : null;
}

// Who was in the video, per footage, from ads already sent. rows are newest first, so the newest name typed for a footage
// wins (a later correction replaces an earlier guess).
function creatorsByFootage(rows) {
  const out = new Map();
  for (const r of rows || []) {
    const key = footageKey(r);
    const c = namePart(r.creator);
    if (key && c && c !== NO_CREATOR && !out.has(key)) out.set(key, c);
  }
  return out;
}

// Puts a batch number at the front of an ad name ("#—_26-WK49…" or "#345_26-WK49…" -> "#348_26-WK49…").
function withBatch(adName, batchNumber) {
  const s = String(adName || '');
  if (!batchNumber) return s;
  return /^#(—|\d+)(?=_|$)/.test(s) ? s.replace(/^#(—|\d+)/, `#${batchNumber}`) : `#${batchNumber}_${s}`;
}

// Where a video's full-size file is in Dropbox. Cloud jobs: under the job's own output folder (brief.cloud.output_root,
// a full path). Mac jobs: WNDRR/AI ADS BUILDER/2. ADS OUT/<folder>/<file>. Null when it can't be told.
function videoDropboxPath(job, video, base) {
  const file = String((video && video.file_path) || '').replace(/^\/+/, '');
  if (!file || file.split('/').includes('..')) return null;
  const cloud = job && job.brief && job.brief.cloud;
  if (job && job.runner === 'cloud') return cloud && cloud.output_root ? `${String(cloud.output_root).replace(/\/+$/, '')}/${file}` : null;
  if (!base || !job || !job.folder_name) return null;
  return `${String(base).replace(/\/+$/, '')}/AI ADS BUILDER/2. ADS OUT/${job.folder_name}/${file}`;
}

const isHttpUrl = (u) => { try { const x = new URL(String(u || '').trim()); return x.protocol === 'https:' || x.protocol === 'http:'; } catch (e) { return false; } };

// One ad, tidied from the browser. Problems are plain sentences; an ad with any can't be sent.
// The creator and Product Type are written into the name here too, so the name always matches what was typed.
function cleanAd(raw) {
  const s = (v, max) => String(v == null ? '' : v).replace(/\r\n/g, '\n').trim().slice(0, max);
  const creator = namePart(raw && raw.creator);
  const productType = namePart(raw && raw.product_type);
  let name = s(raw && raw.name, 400).replace(/\s+/g, ' ');
  if (productType) name = withNamePart(name, 'type', productType);
  if (creator && creator !== NO_CREATOR) name = withNamePart(name, 'creator', creator);
  const cta = String((raw && raw.cta) || '').toUpperCase();
  const ad = {
    video_id: Number(raw && raw.video_id) || null,
    name,
    creator: creator === NO_CREATOR ? '' : creator,
    product_type: productType,
    primary_text: s(raw && raw.primary_text, 2200),
    headline: s(raw && raw.headline, 255).replace(/\s+/g, ' '),
    description: s(raw && raw.description, 255).replace(/\s+/g, ' ') || DROP_DESCRIPTION,
    display_link: DISPLAY_LINK,
    link: s(raw && raw.link, 2000),
    cta: CTA_OPTIONS.some((o) => o.value === cta) ? cta : 'SHOP_NOW',
  };
  const problems = [];
  if (!ad.video_id) problems.push('Which video is this?');
  if (!ad.creator) problems.push("Type who's in the video (or * if no one is).");
  if (!ad.name || /^#—/.test(ad.name)) problems.push('The ad name needs a batch number (pick an ad set).');
  if (!ad.primary_text) problems.push('Write the ad text.');
  if (!ad.headline) problems.push('Write a headline.');
  if (!isHttpUrl(ad.link)) problems.push('The link must be a web address (https://…).');
  return { ad, problems };
}

// v2.3.8 (WNDRR, 7 Dec 2026: "whatever the text hook is in a video is what will appear as the first line of the copy … the next
// couple lines structure is pretty much the same across the board"). A video with a hook starts with this ad text in the send
// window, where the team can still change it:
//   Probably the cleanest tee we've dropped all year
//
//   The Shodo Stripe Base Fit Tee is available now in white/navy.
//
//   www.wndrr.com
const HOOK_COPY_SITE = 'www.wndrr.com';
const oneLine = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();

// The hook as the copy's first line: as it's written in the video, with a capital to start ("pov" -> "POV").
function hookLine(hook) {
  const h = oneLine(hook);
  if (!h) return '';
  if (/^pov\b/i.test(h)) return `POV${h.slice(3)}`;
  return h.charAt(0).toUpperCase() + h.slice(1);
}

// "STREAM PANEL BOX FIT TEE" -> "Stream Panel Box Fit Tee". A name that already has small letters is left as it is;
// WNDRR (and any word with no vowel) stays in capitals.
const KEEP_CAPS = new Set(['WNDRR', 'OG', 'LA', 'NY', 'USA', 'AU', 'UK', 'BTS']);
function productTitle(name) {
  const n = oneLine(name);
  if (!n || /[a-z]/.test(n)) return n;
  return n.split(' ').map((w) => (KEEP_CAPS.has(w) || !/[AEIOUY]/.test(w) ? w : w.charAt(0) + w.slice(1).toLowerCase())).join(' ');
}

// ["White/Navy", "BLACK"] -> "white/navy and black"; three or more -> "black, white and navy". Repeats once.
function colourList(colours) {
  const seen = [];
  for (const c of colours || []) {
    const t = oneLine(c).toLowerCase();
    if (t && !seen.includes(t)) seen.push(t);
  }
  if (seen.length < 2) return seen[0] || '';
  return `${seen.slice(0, -1).join(', ')} and ${seen[seen.length - 1]}`;
}

// v2.4.0 (WNDRR: "it's listed 3 different colours for the Stream panel tee? when there should only be 2"): "available now" names
// only the colourways with stock on hand. Stock unknown, or none of them in stock yet: all of them, as before.
function inStockCodes(codes, stockByStyle) {
  const all = (codes || []).filter(Boolean);
  if (!stockByStyle || typeof stockByStyle.get !== 'function') return all;
  const inStock = all.filter((c) => Number(stockByStyle.get(String(c).trim())) > 0);
  return inStock.length ? inStock : all;
}

// The whole ad text, or '' for a video with no hook (it keeps the product's own copy). No colour known -> "is available now."
function hookCopy({ hook, productName, colours } = {}) {
  const first = hookLine(hook);
  if (!first) return '';
  const name = productTitle(productName);
  const inColours = colourList(colours);
  const product = name ? `The ${name} is available now${inColours ? ` in ${inColours}` : ''}.` : '';
  return [first, product, HOOK_COPY_SITE].filter(Boolean).join('\n\n');
}

module.exports = {
  MONTHS, MONTH_LETTERS, CTA_TYPES, CTA_OPTIONS, DISPLAY_LINK, DROP_DESCRIPTION, PRODUCT_TYPES, BUNDLE_TYPE, SEND_TYPES, NO_CREATOR, HOOK_COPY_SITE,
  parseDrop, batchFromAdSetName, batchTyped, suggestAdSet, suggestLibrary, newAdSetName, todayInAustralia, aiAdName, withBatch, namePart, withNamePart, productTypeFor, footageKey, creatorsByFootage,
  videoDropboxPath, cleanAd, isHttpUrl, hookLine, productTitle, colourList, hookCopy, inStockCodes,
};
