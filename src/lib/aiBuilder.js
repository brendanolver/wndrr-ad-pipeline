// AI Ads Builder helpers (v2.0.4). Pure functions, so they can be unit tested without a database.
// The Video Engine on a Mac does the real work; see docs/ai-ads-builder.md.
const crypto = require('crypto');

// A Mac counts as online if it checked in within this long (it checks in every ~20 seconds).
const ONLINE_WINDOW_MS = 2 * 60 * 1000;
// A preview is a small 540px-wide MP4 (about 1 MB); refuse anything silly.
const MAX_PREVIEW_BYTES = 12 * 1024 * 1024;
const MAX_THUMB_BYTES = 1 * 1024 * 1024;
const MAX_NOTES = 2000;
const MAX_TEAM_CONCEPTS = 6;

function newToken() {
  return crypto.randomBytes(24).toString('base64url');
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}

// What the person pastes into the Mac's pipeline-key.txt: the app address and the token, in one line.
function connectionCode(origin, token) {
  return `${String(origin || '').replace(/\/+$/, '')}#${token}`;
}

function isOnline(lastSeenAt, now = Date.now()) {
  if (!lastSeenAt) return false;
  const t = new Date(lastSeenAt).getTime();
  return Number.isFinite(t) && now - t <= ONLINE_WINDOW_MS;
}

// A footage folder name as reported by the Mac (one folder inside "1. FOOTAGE IN").
function validFolderName(name) {
  return typeof name === 'string' && name.trim().length > 0 && name.length <= 200 && !/[/\\]/.test(name) && !name.startsWith('.');
}

const STOP_WORDS = new Set(['tee', 'tees', 'the', 'and', 'a', 'of', 'shirt', 'top', 'fl', 'itw', 'video', 'videos', 'raw', 'footage']);
const words = (text) => String(text || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !STOP_WORDS.has(w));

// How well a concept's product matches a footage folder name: 0 (no shared words) to 1 (all of them).
// "RACING CLUB BOX FIT TEES" vs "Racing Club Box Fit Tee - Black" -> 1.
function matchScore(folderName, productName) {
  const a = new Set(words(folderName));
  const b = new Set(words(productName));
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const w of a) if (b.has(w)) shared += 1;
  return shared / Math.min(a.size, b.size);
}

// The hooks a concept carries, in order (Primary Hook first), blanks dropped.
function hooksOf(concept) {
  const list = Array.isArray(concept && concept.hook_variations) ? concept.hook_variations : [];
  return list.map((h) => (h && typeof h.text === 'string' ? h.text.trim() : '')).filter(Boolean);
}

// Turns what the page sent into the stored brief. Only concepts the server looked up are kept
// (never trusts concept text from the browser), at most MAX_TEAM_CONCEPTS of them.
function buildBrief({ concepts = [], allowNewIdeas = true, notes = '' }) {
  const team = concepts.slice(0, MAX_TEAM_CONCEPTS).map((c) => ({
    creative_asset_id: c.id,
    concept_name: c.concept_name,
    product_name: c.product_name || null,
    angle: c.angle || null,
    execution: c.execution || null,
    hooks: hooksOf(c),
  }));
  return {
    team_concepts: team,
    allow_new_ideas: allowNewIdeas !== false,
    notes: String(notes || '').trim().slice(0, MAX_NOTES),
  };
}

// HTTP Range header for video previews (Safari will not play an MP4 without it).
// Returns { start, end } (inclusive), null when there is no usable range, or 'unsatisfiable'.
function parseRange(header, size) {
  if (!header || typeof header !== 'string') return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === '' && m[2] === '')) return null;
  let start;
  let end;
  if (m[1] === '') {
    const suffix = Number(m[2]);
    if (suffix === 0) return 'unsatisfiable';
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start >= size || start > end) return 'unsatisfiable';
  return { start, end };
}

// One plain status per footage folder, from what the Mac reported and the jobs on record.
//   new: never made · queued / working: in progress · done: ads ready · failed: last try failed
function folderStatuses(folders, jobs) {
  const latest = new Map();
  for (const job of jobs) {
    const prev = latest.get(job.folder_name);
    if (!prev || new Date(job.created_at) > new Date(prev.created_at)) latest.set(job.folder_name, job);
  }
  return (folders || []).filter((f) => validFolderName(f && f.name)).map((f) => {
    const job = latest.get(f.name);
    let status = 'new';
    if (job && job.status !== 'cancelled') status = job.status;
    else if (f.made) status = 'made_outside_app';
    return { name: f.name, videos: Number(f.videos) || 0, status, job_id: job ? job.id : null };
  });
}

// Base64 from the Mac -> Buffer, refusing anything over the limit.
function decodeMedia(b64, maxBytes) {
  if (typeof b64 !== 'string' || !b64.length) return null;
  if (b64.length > Math.ceil(maxBytes / 3) * 4 + 4) return null;
  const buf = Buffer.from(b64, 'base64');
  return buf.length && buf.length <= maxBytes ? buf : null;
}

// The footage folders for one Upcoming Drops product, best first. A folder "matches" when most of the
// shorter name's words are shared. Among matches, the one covering more of both names wins, then the one
// sharing the product's FIRST words (its own name, like "STREAM PANEL", rather than the cut, "BOX FIT").
function foldersForProduct(folders, productName) {
  const productWords = [...new Set(words(productName))];
  return (folders || []).filter((f) => validFolderName(f && f.name)).map((f) => {
    const a = new Set(words(f.name));
    const shared = productWords.filter((w) => a.has(w));
    const smaller = Math.min(a.size, productWords.length);
    const bigger = Math.max(a.size, productWords.length);
    const score = smaller ? shared.length / smaller : 0;
    const cover = bigger ? shared.length / bigger : 0;
    const lead = shared.reduce((sum, w) => sum + 1 / (productWords.indexOf(w) + 1), 0);
    return { name: f.name, videos: Number(f.videos) || 0, made: Boolean(f.made), match: score >= 0.75, cover, lead };
  }).sort((x, y) => (y.match - x.match) || (y.cover - x.cover) || (y.lead - x.lead) || x.name.localeCompare(y.name))
    .map(({ cover, lead, ...f }) => f);
}

// Which folder a product page should use: the one its last job used (if the Mac still sees it),
// otherwise the best match, otherwise none.
function suggestedFolder(productFolders, productJobs) {
  const used = (productJobs || []).map((j) => j.folder_name).find((name) => productFolders.some((f) => f.name === name));
  if (used) return used;
  const best = productFolders.find((f) => f.match);
  return best ? best.name : null;
}

// A route id from the URL: a positive whole number, or 0 (which matches no row) for anything else.
function positiveId(value) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 && n <= 2147483647 ? n : 0;
}

// Wraps an async Express 4 route so a failure answers 500 instead of crashing the process.
function catchErrors(handler) {
  return (req, res, next) => Promise.resolve()
    .then(() => handler(req, res, next))
    .catch((err) => {
      console.error(`ai-builder ${req.method} ${req.originalUrl || req.url} failed`, err);
      if (!res.headersSent) res.status(500).json({ error: 'Something went wrong. Try again in a moment.' });
    });
}

// v2.0.7: is this the cloud video maker's token? It must match VIDEO_WORKER_TOKEN, and that must be long
// enough to be a real secret (an unset or short setting never lets anything in). Compared as hashes.
function isCloudToken(token, expected) {
  if (typeof expected !== 'string' || expected.trim().length < 24 || typeof token !== 'string') return false;
  return crypto.timingSafeEqual(Buffer.from(hashToken(token)), Buffer.from(hashToken(expected.trim())));
}

module.exports = {
  ONLINE_WINDOW_MS, MAX_PREVIEW_BYTES, MAX_THUMB_BYTES, MAX_TEAM_CONCEPTS,
  newToken, hashToken, connectionCode, isOnline, validFolderName, matchScore, hooksOf,
  buildBrief, parseRange, folderStatuses, decodeMedia, positiveId, catchErrors, foldersForProduct, suggestedFolder, isCloudToken,
};
