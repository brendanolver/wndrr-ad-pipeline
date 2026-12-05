// Example ads for a concept (v2.1.8): Dropbox AI ADS BUILDER/EXAMPLES/<CONCEPT>, the same videos the cloud video maker
// learns from. The folder is chosen exactly as the video maker chooses it (wndrr-video-worker scripts/worker.mjs,
// getExamples): words shared with the concept's name (or its format hint, a little less), at least half of them,
// best match wins; ties go to the first folder Dropbox lists. Keep the two in step. Pure helpers, unit tested.
const VIDEO_NAME = /\.(mp4|mov|m4v|webm|mkv)$/i; // the video maker's VIDEO_EXTENSIONS
const MAX_EXAMPLE_BYTES = 400 * 1024 ** 2; // bigger ones are skipped by the video maker
const MAX_EXAMPLES = 30; // the video maker looks at the newest 30 at most

const SYNONYMS = [
  [/\bflat\s*lays?\b|\bflatlays?\b|\bfl\b/g, ' flatlay '],
  [/\bitw\b|\bin\s+the\s+wild\b/g, ' wild '],
  [/\bstyl(?:ed|ing|e)\b/g, ' styled '],
];
const STOP = ['the', 'a', 'in', 'of', 'and', 'ads', 'examples'];

function words(text) {
  let s = ` ${String(text || '').toLowerCase()} `;
  SYNONYMS.forEach(([re, to]) => { s = s.replace(re, to); });
  return new Set(s.split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !STOP.includes(w)));
}

function overlap(a, b) {
  const A = words(a);
  const B = words(b);
  if (!A.size || !B.size) return 0;
  let shared = 0;
  A.forEach((w) => { if (B.has(w)) shared += 1; });
  return shared / Math.max(A.size, B.size);
}

// folderNames in Dropbox's order -> the folder the video maker would use for this concept, or null.
function folderFor(folderNames, conceptName, formatHint = null) {
  let best = null;
  let bestScore = 0;
  for (const name of folderNames || []) {
    const score = Math.max(overlap(name, conceptName), formatHint ? overlap(name, formatHint) * 0.9 : 0);
    if (score >= 0.5 && score > bestScore) { best = name; bestScore = score; }
  }
  return best;
}

const isVideo = (name) => VIDEO_NAME.test(name || '') && !String(name).startsWith('.');

// A recursive listing of the EXAMPLES folder -> { folders: [names in Dropbox's order], videos: { folder: [newest first] } }.
// Only videos the video maker would use (right type, not too big); files straight in EXAMPLES (READ ME) belong to no folder.
function groupListing(entries, examplesRoot) {
  const root = `${String(examplesRoot || '').replace(/\/+$/, '').toLowerCase()}/`;
  const folders = [];
  const videos = {};
  const seen = new Map(); // lower-case name -> display name
  for (const e of entries || []) {
    const lower = String(e.path_lower || e.path_display || '').toLowerCase();
    if (!lower.startsWith(root)) continue;
    const parts = String(e.path_display || '').slice(root.length).split('/').filter(Boolean);
    if (e['.tag'] === 'folder' && parts.length === 1) {
      const key = parts[0].toLowerCase();
      if (!seen.has(key)) { seen.set(key, parts[0]); folders.push(parts[0]); videos[parts[0]] = []; }
    }
  }
  for (const e of entries || []) {
    if (e['.tag'] !== 'file' || !isVideo(e.name) || (Number(e.size) || 0) > MAX_EXAMPLE_BYTES) continue;
    const lower = String(e.path_lower || e.path_display || '').toLowerCase();
    if (!lower.startsWith(root)) continue;
    const parts = String(e.path_display || '').slice(root.length).split('/').filter(Boolean);
    if (parts.length < 2) continue;
    const folder = seen.get(parts[0].toLowerCase());
    if (!folder) continue;
    videos[folder].push({ name: e.name, path: e.path_display, size: Number(e.size) || 0, modified: e.client_modified || e.server_modified || null });
  }
  Object.values(videos).forEach((list) => list.sort((a, b) => String(b.modified || '').localeCompare(String(a.modified || ''))));
  return { folders, videos };
}

module.exports = { VIDEO_NAME, MAX_EXAMPLE_BYTES, MAX_EXAMPLES, words, overlap, folderFor, groupListing, isVideo };
