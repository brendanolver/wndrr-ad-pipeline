// AI Ads → Meta (v2.0.8): the pure parts (no database, no Meta). Used by routes/aiMeta.js.
// Ad sets in the Creative Library are one per batch and drop, named like "2027-A January #348 Drop 2 Creatives":
// year, a letter for the month (A = January … L = December), the month, the batch number, the drop, "Creatives".
// Every ad name in that ad set starts with the same batch number (#348_…), built by lib/adSetupNaming.js's buildMetaAdName.
const naming = require('./adSetupNaming');

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTH_LETTERS = 'ABCDEFGHIJKL';
const AI_CREATOR = 'AI'; // the creator slot of an AI-made ad's name, so AI ads can be compared with the team's
const CTA_TYPES = { shop_now: 'SHOP_NOW', learn_more: 'LEARN_MORE', sign_up: 'SIGN_UP', shop_the_sale: 'SHOP_NOW' };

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
function aiAdName({ batchNumber = null, date, productName, productCategory, hook, conceptName }) {
  const d = date || todayInAustralia();
  const [y, m, day] = d.split('-').map(Number);
  return naming.buildMetaAdName({
    batchNumber,
    weekNo: naming.weekCode(new Date(y, m - 1, day)),
    adDate: d,
    productName,
    productCategory,
    hookShort: naming.shortenHook(hook, productName, productCategory),
    mediaType: 'video',
    adType: 'single',
    creatorName: AI_CREATOR,
    conceptLabel: conceptName,
    urlLinkPage: 'product',
    adCategory: 'new_drop',
  });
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
function cleanAd(raw) {
  const s = (v, max) => String(v == null ? '' : v).replace(/\r\n/g, '\n').trim().slice(0, max);
  const ad = {
    video_id: Number(raw && raw.video_id) || null,
    name: s(raw && raw.name, 400).replace(/\s+/g, ' '),
    primary_text: s(raw && raw.primary_text, 2200),
    headline: s(raw && raw.headline, 255).replace(/\s+/g, ' '),
    description: s(raw && raw.description, 255).replace(/\s+/g, ' '),
    link: s(raw && raw.link, 2000),
    cta: Object.values(CTA_TYPES).includes(raw && raw.cta) ? raw.cta : 'SHOP_NOW',
  };
  const problems = [];
  if (!ad.video_id) problems.push('Which video is this?');
  if (!ad.name || /^#—/.test(ad.name)) problems.push('The ad name needs a batch number (pick an ad set).');
  if (!ad.primary_text) problems.push('Write the ad text.');
  if (!ad.headline) problems.push('Write a headline.');
  if (!isHttpUrl(ad.link)) problems.push('The link must be a web address (https://…).');
  return { ad, problems };
}

module.exports = {
  MONTHS, MONTH_LETTERS, AI_CREATOR, CTA_TYPES,
  parseDrop, batchFromAdSetName, suggestAdSet, newAdSetName, todayInAustralia, aiAdName, withBatch, videoDropboxPath, cleanAd, isHttpUrl,
};
