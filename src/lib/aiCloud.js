// The cloud ads maker (v2.0.7): pure helpers, unit tested without Dropbox or a database.
// A Creative Production concept (e.g. "Rug Drop") + its drop product -> the raw footage folder in Dropbox,
// where uploaded songs go, and where the finished ads are saved. See docs/ai-ads-builder.md.
// Each drop gets ready-made folders: 1. FOOTAGE IN/<DROP>/<STYLE>/<CONCEPT> (the team drops footage and a
// song in) and the same path under 2. ADS OUT (where the ads land).
const dbx = require('./dropbox');
const hookFonts = require('./hookFonts'); // v2.7.8

// Inside the WNDRR folder in Dropbox.
const FOLDERS = {
  rawFootage: process.env.DROPBOX_RAW_FOOTAGE || 'MARK WORKING FOLDER/RAW FOOTAGE',
  builder: 'AI ADS BUILDER',
  footageIn: 'AI ADS BUILDER/1. FOOTAGE IN',
  examples: 'AI ADS BUILDER/EXAMPLES',
  music: 'AI ADS BUILDER/3. MUSIC',
  out: 'AI ADS BUILDER/2. ADS OUT',
};
const WEEKS_TO_SEARCH = 16;
const MAX_SONGS = 5;
const MAX_MUSIC_BYTES = 60 * 1024 * 1024;
const MUSIC_EXTENSIONS = ['.mp3', '.m4a', '.wav', '.aac', '.ogg', '.flac', '.mp4', '.mov'];
const VIDEO_FILE = /\.(mp4|mov|m4v|mkv|webm|avi)$/i;
const SONG_FILE = /\.(mp3|m4a|wav|aac|ogg|flac)$/i; // a song dropped in beside the footage (videos are footage)

// "2026 WK48" -> { key: 202648, label: '2026 WK48' }
function weekOf(name) {
  const m = /^(\d{4})\s*wk\s*(\d{1,2})\b/i.exec(String(name || '').trim());
  if (!m) return null;
  return { key: Number(m[1]) * 100 + Number(m[2]), label: `${m[1]} WK${m[2].padStart(2, '0')}` };
}

// ---------- Concept words ("rug drop", "ITW", "mirror styled", "flat lay") ----------
const CONCEPT_SYNONYMS = [
  [/\bflat\s*lays?\b|\bflatlays?\b|\bfl\b/g, ' flatlay '],
  [/\bitw\b|\bin\s+the\s+wild\b/g, ' wild '],
  [/\bstyl(?:ed|ing|e)\b/g, ' styled '],
  [/\bfit\s*checks?\b/g, ' fitcheck '],
];
const CONCEPT_STOP = new Set(['the', 'a', 'an', 'in', 'of', 'and', 'x', 'video', 'videos', 'raw', 'footage', 'concept', 'ad', 'ads']);

function conceptWords(text) {
  let s = ` ${String(text || '').toLowerCase()} `;
  CONCEPT_SYNONYMS.forEach(([re, to]) => { s = s.replace(re, to); });
  return new Set(s.split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !CONCEPT_STOP.has(w)));
}

// 0 (nothing in common) to 1 (every word of the shorter one is in the other).
function conceptScore(folderConcept, conceptName) {
  const a = conceptWords(folderConcept);
  const b = conceptWords(conceptName);
  if (!a.size || !b.size) return 0;
  let shared = 0;
  a.forEach((w) => { if (b.has(w)) shared += 1; });
  return shared / Math.min(a.size, b.size);
}

// The Video Engine format whose pacing and songs a concept copies.
function formatHint(conceptName) {
  const s = String(conceptName || '').toLowerCase();
  if (/\brug\b/.test(s)) return 'rug drop';
  if (/flat\s*lay|flatlay|\bdrop\b/.test(s)) return 'flat lay';
  if (/\bwild\b|\bitw\b/.test(s)) return 'itw';
  if (/styl/.test(s)) return 'styled';
  if (/model|fit\s*check|try\s*on/.test(s)) return 'model';
  return null;
}

// ---------- Product words, forgiving of typos ("racng club", "boxfit") ----------
const PRODUCT_STOP = new Set(['tee', 'tees', 'the', 'and', 'a', 'of', 'shirt', 'top', 'video', 'videos', 'raw', 'footage', 'wht', 'blk']);
const productWords = (text) => [...new Set(String(text || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !PRODUCT_STOP.has(w)))];

function editDistance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const keep = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = keep;
    }
  }
  return row[b.length];
}
const similar = (a, b) => a === b || (Math.min(a.length, b.length) >= 5 && editDistance(a, b) <= 1);

// How well a folder's product words match the drop product's name.
//   score: the shorter side's share of matched words (>= 0.75 counts as a match)
//   cover: the longer side's share (an exact name beats a shorter, more generic one)
//   lead:  matches on the product's FIRST words count most ("STREAM PANEL" over "BOX FIT")
//   first: the product's own first word matched (so "THEME PANEL BOX FIT" never passes for "STREAM PANEL BOX FIT")
function productMatch(folderText, productName) {
  const F = productWords(folderText);
  const P = productWords(productName);
  if (!F.length || !P.length) return { score: 0, cover: 0, lead: 0, first: false };
  const hitP = new Set();
  let hitF = 0;
  F.forEach((f, j) => {
    const one = P.findIndex((p, i) => !hitP.has(i) && similar(f, p));
    if (one >= 0) { hitP.add(one); hitF += 1; return; }
    // "boxfit" = "box" + "fit"
    const pair = P.findIndex((p, i) => i + 1 < P.length && !hitP.has(i) && !hitP.has(i + 1) && similar(f, p + P[i + 1]));
    if (pair >= 0) { hitP.add(pair); hitP.add(pair + 1); hitF += 1; return; }
    // the folder split a word the product name keeps together
    if (j + 1 < F.length) {
      const joined = P.findIndex((p, i) => !hitP.has(i) && similar(f + F[j + 1], p));
      if (joined >= 0) { hitP.add(joined); hitF += 1; }
    }
  });
  const shareF = hitF / F.length;
  const shareP = hitP.size / P.length;
  const lead = [...hitP].reduce((sum, i) => sum + 1 / (i + 1), 0);
  return { score: Math.max(shareF, shareP), cover: Math.min(shareF, shareP), lead, first: hitP.has(0) };
}

// "rug drop - chop chop box fit tee" -> both ways round; the caller keeps whichever reads best.
function splitFolderName(name) {
  const m = /\s+[-–—]\s*|\s*[-–—]\s+/.exec(String(name || ''));
  if (!m) return [{ concept: name, product: name }];
  const left = name.slice(0, m.index).trim();
  const right = name.slice(m.index + m[0].length).trim();
  return [{ concept: left, product: right }, { concept: right, product: left }];
}

// Raw footage folders for one concept of one product, best first, and the one to suggest.
// candidates: [{ path, name, parent?, week: { key, label }, label }]
function rankFootage(candidates, productName, conceptName) {
  const ranked = (candidates || []).map((c) => {
    // A shoot inside a product's own folder ("HALO TRACKSHORTS › ITW - CAMO") can name the product there.
    const readings = splitFolderName(c.name).flatMap((s) => [s, ...(c.parent ? [{ concept: s.concept, product: `${c.parent} ${s.product}` }] : [])]);
    const best = readings
      .map((s) => ({ product: productMatch(s.product, productName), concept: conceptScore(s.concept, conceptName) }))
      .sort((x, y) => (y.product.first - x.product.first) || (y.product.score - x.product.score) || (y.concept - x.concept))[0];
    return {
      path: c.path,
      name: c.name,
      label: c.label || c.name,
      week: c.week ? c.week.label : null,
      weekKey: c.week ? c.week.key : 0,
      product_match: best.product.score >= 0.75 && best.product.first,
      concept_match: best.concept >= 1 ? 'yes' : best.concept > 0 ? 'partly' : 'no',
      conceptScore: best.concept,
      cover: best.product.cover,
      lead: best.product.lead,
    };
  }).sort((x, y) => (y.product_match - x.product_match)
    || (y.conceptScore - x.conceptScore)
    || (y.cover - x.cover)
    || (y.weekKey - x.weekKey)
    || (y.lead - x.lead)
    || x.name.localeCompare(y.name));
  const pick = ranked.find((f) => f.product_match && f.conceptScore > 0);
  return {
    folders: ranked.map(({ weekKey, conceptScore: _c, cover, lead, ...f }) => f),
    suggested: pick ? pick.path : null,
  };
}

// ---------- Where things go in Dropbox ----------
const upperName = (text) => dbx.safeName(text).toUpperCase() || 'UNNAMED';

function paths(base) {
  return {
    rawFootage: dbx.joinPath(base, FOLDERS.rawFootage),
    footageIn: dbx.joinPath(base, FOLDERS.footageIn),
    examples: dbx.joinPath(base, FOLDERS.examples),
    music: dbx.joinPath(base, FOLDERS.music),
    out: dbx.joinPath(base, FOLDERS.out),
  };
}

// "2. ADS OUT/STREAM PANEL BOX FIT TEE/RUG DROP" (each run gets its own folder inside).
// One concept's two folders: 1. FOOTAGE IN/DECEMBER DROP 2/STREAM PANEL BOX FIT TEE/RUG DROP, and the same under 2. ADS OUT.
function conceptFolders(base, dropName, productName, conceptName) {
  const tail = [upperName(dropName), upperName(productName), upperName(conceptName)];
  const where = paths(base);
  return { footage: dbx.joinPath(where.footageIn, ...tail), out: dbx.joinPath(where.out, ...tail) };
}

// Every folder a drop needs, from its plan: products = [{ name, concepts: ['Rug Drop', …] }] (video concepts).
// Duplicates (two slots with the same concept, or names that clean up the same) appear once.
function dropFolderPaths(base, dropName, products) {
  const seen = new Map();
  products.forEach((p) => (p.concepts || []).forEach((c) => {
    const f = conceptFolders(base, dropName, p.name, c);
    [f.footage, f.out].forEach((x) => { if (!seen.has(x.toLowerCase())) seen.set(x.toLowerCase(), x); });
  }));
  return [...seen.values()].sort();
}

// Where a concept's ads are saved: inside its drop's folder when the drop is known.
function outputRoot(base, productName, conceptName, dropName = null) {
  if (dropName) return conceptFolders(base, dropName, productName, conceptName).out;
  return dbx.joinPath(paths(base).out, upperName(productName), upperName(conceptName));
}

// "/…/AI ADS BUILDER/1. FOOTAGE IN/DECEMBER DROP 2/…" -> "1. FOOTAGE IN › DECEMBER DROP 2 › …" (for people)
function shortLabel(base, p) {
  const builder = dbx.joinPath(base, FOLDERS.builder);
  const rest = dbx.isInside(p, builder) ? p.slice(builder.length + 1) : p;
  return rest.split('/').filter(Boolean).join(' › ');
}

function validMusicName(name) {
  const clean = dbx.safeName(name, 100);
  const dot = clean.lastIndexOf('.');
  return Boolean(clean) && dot > 0 && MUSIC_EXTENSIONS.includes(clean.slice(dot).toLowerCase());
}

// "3. MUSIC/2026-12-03 my song.mp3"
function musicPath(base, fileName, now = new Date()) {
  return dbx.joinPath(paths(base).music, `${now.toISOString().slice(0, 10)} ${dbx.safeName(fileName, 100)}`);
}

// v2.1.6: not happy with a set of ads? The team says what to change and the same footage and songs are made again. The video maker reads the
// brief's notes as TEAM NOTES when it plans, so the feedback goes there, with the last run's hooks so the AI knows which ads it's about.
// Earlier notes (and earlier feedback) are kept after it, so changes asked for before aren't lost.
const MAX_FEEDBACK = 1000;
const MAX_NOTES = 2000; // the same cap as lib/aiBuilder's notes
function cleanFeedback(text) {
  return String(text || '').replace(/\s+/g, ' ').trim().slice(0, MAX_FEEDBACK);
}
function feedbackNotes(feedback, hooks = [], earlierNotes = '') {
  const shown = (hooks || []).filter(Boolean).slice(0, 5).map((h) => `"${String(h).replace(/\s+/g, ' ').trim().slice(0, 80)}"`).join(', ');
  const lines = [`FEEDBACK ON THE LAST ADS${shown ? ` (their hooks were ${shown})` : ''}: ${cleanFeedback(feedback)}`,
    'Make the changes this feedback asks for. Keep everything it does not mention.'];
  const earlier = String(earlierNotes || '').trim();
  if (earlier) lines.push(`Earlier notes: ${earlier}`);
  return lines.join('\n').slice(0, MAX_NOTES);
}

// v2.2.1 made 1 ad with a song or a hook line and 5 to pick from without. v2.5.0 (WNDRR, 10 Dec 2026: "we only need 1 ad made always"):
// always 1. With no song or hook line the AI picks them, and the person can add theirs to the ad afterwards (Song & hook, POST /remake).
// The browser shows the same (aicAdCount in public/aiBuilder.js). The video maker reads brief.cloud.videos (and puts brief.cloud.hook
// first, word for word).
const MAX_HOOK = 150;
const FULL_SET = 5; // what an older brief with no number makes (the video maker's own default)
function cleanHook(text) {
  return String(text == null ? '' : text).replace(/\s+/g, ' ').trim().slice(0, MAX_HOOK);
}
function videosFor() {
  return 1;
}
// The typed hook goes first in the concept's hooks (the AI uses the team's hooks word for word, in order).
function withHook(teamConcept, hook) {
  const h = cleanHook(hook);
  if (!teamConcept || !h) return teamConcept;
  const rest = (teamConcept.hooks || []).filter((x) => String(x).trim().toLowerCase() !== h.toLowerCase());
  return Object.assign(teamConcept, { hooks: [h, ...rest] });
}

// ---------- v2.5.0: Song & hook (WNDRR: "if there is no song and hook initially added, lets also have a spot where you can add it in after
// the video is made") ----------
// The video maker sends each ad's recipe; the app keeps it (ai_builder_videos.recipe) and sends it back when the ad is made again with another
// song or hook line, with the engine settings of the run it came from (job result.engine). Only these shapes are kept.
const TEXT_STYLES = ['classic', 'bold', 'tall'];
const PACES = ['steady', 'fast', 'relaxed'];
// v2.5.1: also the video maker's new settings (drop end, zoom, clip windows, short clips), so a Song & hook remake keeps them
const ENGINE_KEYS = /^(format|sizes|hook clips|product clips|ending clips|look groups|drop|landing clips|drop end|zoom|zoom clips|zoom pattern|clip windows|short clips|short length|takes):[^\n]*$/i;
const TEXT_SIZES = ['large', 'xl', 'small']; // v2.5.1 (normal = not kept); v2.7.9: small, from the Make Edits window
// v2.9.8 (WNDRR, 18 Dec 2026, Rug Drop: "move the hook text to the centre"): where the hook text sits, when a spot was asked for. 'auto' (the
// video maker's own: off the clothes, near the middle) was the usual and wasn't kept on a recipe.
// v3.0.2 (Sheridan, 21 Dec 2026: "the text should sit in the middle of the video. That's how 99% of text sits in videos"): the middle is the
// usual now. Every new ad's recipe says where its text sits ('middle', a height, or 'auto' when Auto was picked); a recipe with none is an
// older ad, made with Auto.
// v3.0.0 (Sheridan: "I would move it up a little higher/lower depending on the print, but I wouldn't move it all the way to the top or
// bottom"): a spot is also a height, how far down the screen the middle of the text sits (0.5 = middle), kept inside TEXT_BAND. top and
// bottom (v2.9.8) are still read on the ads made with them, but can't be picked any more. Same as the video maker's scripts/textSpot.mjs.
const TEXT_POSITIONS = ['auto', 'top', 'middle', 'bottom'];
const TEXT_BAND = { top: 0.32, bottom: 0.62 };
const textPositionOf = (v) => {
  if (typeof v === 'number' || /^\s*0?\.\d+\s*$/.test(String(v == null ? '' : v))) {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0 || n >= 1) return null;
    const y = Math.round(Math.min(TEXT_BAND.bottom, Math.max(TEXT_BAND.top, n)) * 1000) / 1000;
    return Math.abs(y - 0.5) < 0.005 ? 'middle' : y;
  }
  const s = String(v == null ? '' : v).trim().toLowerCase();
  const word = s === 'centre' || s === 'center' ? 'middle' : s;
  return TEXT_POSITIONS.includes(word) ? word : null;
};
// v3.0.0: where the video maker drew an ad's hook text (the middle of it, a share of the screen's height), so the edit window and a Redo know
const textYOf = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0.05 && v < 0.95 ? Math.round(v * 1000) / 1000 : null);
// v2.5.1: 'first shot', or 'shot N' (the text goes when shot N+1 starts)
const textUntilOf = (v) => {
  const s = String(v || '').trim().toLowerCase();
  if (s === 'first shot' || s === 'shot 1') return 'first shot';
  const m = s.match(/^shot (\d{1,2})$/);
  return m && Number(m[1]) >= 2 && Number(m[1]) <= 14 ? `shot ${Number(m[1])}` : null;
};
// v3.3.0: start: the second of the song an ad's cuts were fitted to begins at (only when the ad has one), so another version keeps its place
function cleanSongSource(s) {
  if (!s || typeof s !== 'object') return null;
  const start = typeof s.start === 'number' && Number.isFinite(s.start) && s.start >= 0 && s.start < 3600 ? { start: Math.round(s.start * 100) / 100 } : {};
  if (Number.isInteger(s.library) && s.library > 0 && s.library < 100000) return { library: s.library, ...start };
  if (typeof s.dropbox === 'string' && s.dropbox.startsWith('/') && s.dropbox.length <= 400 && !/[\r\n]/.test(s.dropbox)) {
    return { dropbox: s.dropbox, ...(typeof s.name === 'string' ? { name: s.name.slice(0, 100) } : {}), ...start };
  }
  // v2.5.5: the song of an edit template's reference ad (the video maker keeps it with the template)
  if (typeof s.reference === 'string' && /^(meta:\d{6,30}|dropbox:\/[^\r\n]{1,400})$/.test(s.reference)) {
    return { reference: s.reference, ...(typeof s.name === 'string' ? { name: s.name.slice(0, 100) } : {}), ...start };
  }
  return null;
}
// v3.3.0: how one shot of a mixed edit is framed: zoomed in (1 = as filmed) around x, y (shares of the picture), a slow push in, mirrored. null: as filmed
function cleanFrame(f) {
  if (!f || typeof f !== 'object') return null;
  const n = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? Math.round(v * 1000) / 1000 : null);
  const out = { zoom: n(f.zoom, 1, 2), x: n(f.x, 0, 1), y: n(f.y, 0, 1), push: n(f.push, 1, 1.2) };
  return Object.values(out).some((v) => v === null) ? null : { ...out, flip: f.flip === true };
}
function cleanRecipe(r) {
  if (!r || typeof r !== 'object' || !Array.isArray(r.shots)) return null;
  const shots = r.shots.map(Number).filter((n) => Number.isInteger(n) && n > 0 && n < 1000).slice(0, 80);
  if (!shots.length || shots.length !== r.shots.length) return null;
  return {
    shots,
    song: cleanSongSource(r.song),
    text_style: TEXT_STYLES.includes(r.text_style) ? r.text_style : null,
    pace: PACES.includes(r.pace) ? r.pace : null,
    text_until: textUntilOf(r.text_until),
    text_size: TEXT_SIZES.includes(r.text_size) ? r.text_size : null,
    // v2.9.8: the spot the hook text was asked to sit in (middle, a height (v3.0.0), or top / bottom), so Song & hook and an edit keep it.
    // Only when the ad has one. v3.0.2: 'auto' too (Auto picked: off the clothes), now that the middle is the usual.
    ...(textPositionOf(r.text_position) ? { text_position: textPositionOf(r.text_position) } : {}),
    // v3.0.0: where the text was drawn (the video maker sends it on every ad since 16 Dec 2026; kept from v3.0.0). Only when the ad has it.
    ...(textYOf(r.text_y) != null ? { text_y: textYOf(r.text_y) } : {}),
    // v2.6.3: an edit template's hook text colour (In the Wild x Flatlay's example has orange text), so Song & hook keeps it. Only when
    // the ad has one: every other recipe keeps its shape.
    ...(typeof r.text_color === 'string' && /^#[0-9A-F]{6}$/i.test(r.text_color) ? { text_color: r.text_color.toUpperCase() } : {}),
    // v2.7.8: the font picked in the Make Edits window, so Song & hook keeps it. Only when the ad has one.
    ...(typeof r.text_font === 'string' && hookFonts.fontById(r.text_font) && hookFonts.fontById(r.text_font).id === r.text_font
      ? { text_font: r.text_font, text_weight: hookFonts.weightFor(hookFonts.fontById(r.text_font), r.text_weight === 'regular' ? 'regular' : 'bold') } : {}),
    // v2.5.4: each shot's seconds on screen (ads made from v2.5.4), so a Redo can show the AI the ad as it was
    lengths: Array.isArray(r.lengths) && r.lengths.length === shots.length && r.lengths.every((n) => Number(n) > 0 && Number(n) < 60)
      ? r.lengths.map((n) => Math.round(Number(n) * 100) / 100) : null,
    // v2.5.5: an ad from an edit template: where each shot starts in its clip (seconds), so Song & hook keeps the very same moments
    ...(Array.isArray(r.starts) && r.starts.length === shots.length && Array.isArray(r.lengths) && r.lengths.length === shots.length
      && r.starts.every((n) => Number(n) >= 0 && Number(n) < 600) ? { starts: r.starts.map((n) => Math.round(Number(n) * 100) / 100) } : {}),
    // v2.9.1 (WNDRR, Ambassador Styling: "would be nice to have certain clips zoomed slightly (maybe 10-15%) to add variety"): how far each
    // shot of an edit template's ad is zoomed in (1 = not zoomed, 1.12 = 12% closer), so Song & hook keeps them. Only when the ad has some.
    ...(Array.isArray(r.zooms) && r.zooms.length === shots.length && Array.isArray(r.starts) && r.starts.length === shots.length
      && r.zooms.every((n) => Number(n) >= 1 && Number(n) <= 1.3) && r.zooms.some((n) => Number(n) > 1)
      ? { zooms: r.zooms.map((n) => Math.round(Number(n) * 1000) / 1000) } : {}),
    // v3.3.0: a mixed edit (the video maker's own cut of uploaded clips): how each shot is framed, its logo ending, and that its cuts sit on the
    // song's hits. Only when the ad has them.
    ...(Array.isArray(r.framing) && r.framing.length === shots.length && r.framing.some((f) => cleanFrame(f)) ? { framing: r.framing.map(cleanFrame) } : {}),
    ...(r.ending && r.ending.kind === 'logo' && Number(r.ending.seconds) > 0 && Number(r.ending.seconds) <= 5 ? { ending: { kind: 'logo', seconds: Math.round(Number(r.ending.seconds) * 100) / 100 } } : {}),
    ...(r.cuts === 'exact' ? { cuts: 'exact' } : {}),
    ...(r.mixed === true ? { mixed: true } : {}),
  };
}
function cleanEngine(e) {
  if (!e || typeof e !== 'object' || typeof e.settings !== 'string' || typeof e.footage_key !== 'string') return null;
  const settings = e.settings.split(/\r?\n/).map((l) => l.trim()).filter((l) => ENGINE_KEYS.test(l)).join('\n').slice(0, 4000);
  if (!/^format:/im.test(settings) || !/^[a-z0-9]{8,80}$/i.test(e.footage_key)) return null;
  return { settings, footage_key: e.footage_key };
}
// What the video maker needs to make an ad again with the same clips: the ad's recipe plus its run's engine settings (null when either is
// missing, eg an ad made before v2.5.0: then it's planned afresh, with the new song or hook line).
function keepFrom(recipe, engine) {
  const r = cleanRecipe(recipe);
  const e = cleanEngine(engine);
  return r && e ? { ...r, ...e } : null;
}

// ---------- v2.5.4: a Redo changes the ad the note is about ----------
// WNDRR (10 Dec 2026): "when i talk to you you always understand and action what i need, i need it to be the same". A Redo used to plan a
// new ad from the note alone. Now it sends the video maker the ad(s) the note is about (brief.cloud.before): each one's shots in order with
// their lengths, its hook, song, pace and text, where it is in Dropbox (so the AI can look at it), the run's engine settings, and the earlier
// notes in this chain of Redos (oldest first). The newest note is the Redo's own feedback. null when the ads have no recipe (made before
// v2.5.0): then it's planned afresh from the note, as before.
const MAX_HISTORY = 8;
// The notes that made the ad being redone, oldest first: its own Redo note after the ones before it.
function redoHistory(prevCloud) {
  const c = prevCloud && typeof prevCloud === 'object' ? prevCloud : {};
  const earlier = Array.isArray(c.history) ? c.history : [];
  const own = c.feedback && c.feedback.text;
  return [...earlier, own].map((t) => cleanFeedback(t)).filter(Boolean).slice(-MAX_HISTORY);
}
// The notes the ads were first made with (not the Redo notes, which go in history): a Redo from v2.5.4 keeps them in cloud.original_notes;
// an older Redo's notes end with "Earlier notes: <the ones before>", nested once per Redo, so the deepest are the first ones.
function originalNotesOf(brief) {
  const b = brief && typeof brief === 'object' ? brief : {};
  const c = b.cloud && typeof b.cloud === 'object' ? b.cloud : {};
  if (typeof c.original_notes === 'string') return c.original_notes;
  const notes = String(b.notes || '');
  if (!c.feedback) return notes;
  const at = notes.lastIndexOf('\nEarlier notes: ');
  return at < 0 ? '' : notes.slice(at + '\nEarlier notes: '.length).trim();
}
function beforeFor(prev, videos) {
  const engine = cleanEngine(prev && prev.result && prev.result.engine);
  if (!engine) return null;
  const folder = prev.result && typeof prev.result.output_folder === 'string' && prev.result.output_folder.startsWith('/') ? prev.result.output_folder.replace(/\/+$/, '') : '';
  const ads = (videos || []).filter((v) => v && !v.hidden_at).map((v) => {
    const r = cleanRecipe(v.recipe);
    if (!r) return null;
    const file = String(v.file_path || '').split('/').pop();
    return {
      hook: String(v.hook || '').replace(/\s+/g, ' ').trim().slice(0, MAX_HOOK),
      song_name: String(v.song || '').replace(/\s+/g, ' ').trim().slice(0, 100) || null,
      song: r.song,
      shots: r.shots,
      lengths: r.lengths,
      ...(r.starts ? { starts: r.starts } : {}), // v2.5.5: an edit template's ad
      pace: r.pace,
      text_style: r.text_style,
      text_size: r.text_size,
      ...(r.text_color ? { text_color: r.text_color } : {}), // v2.6.3
      ...(r.text_position ? { text_position: r.text_position } : {}), // v2.9.8
      ...(r.text_y != null ? { text_y: r.text_y } : {}), // v3.0.0: so "a little higher" starts from where the text was
      // v3.3.0: a mixed edit's font, framing, ending and cuts, so a note changes only what it's about
      ...(r.mixed ? { mixed: true, ...(r.text_font ? { text_font: r.text_font, text_weight: r.text_weight } : {}) } : {}),
      ...(r.zooms ? { zooms: r.zooms } : {}),
      ...(r.framing ? { framing: r.framing } : {}),
      ...(r.ending ? { ending: r.ending } : {}),
      ...(r.cuts ? { cuts: r.cuts } : {}),
      text_until: r.text_until,
      seconds: Number(v.seconds) > 0 ? Number(v.seconds) : null,
      path: folder && file && !/[\r\n]/.test(file) ? `${folder}/${file}` : null,
    };
  }).filter(Boolean).slice(0, FULL_SET);
  if (!ads.length) return null;
  return { footage_key: engine.footage_key, settings: engine.settings, videos: ads, history: redoHistory(prev.brief && prev.brief.cloud) };
}

module.exports = {
  redoHistory, beforeFor, originalNotesOf,
  cleanSongSource, cleanRecipe, cleanEngine, keepFrom, TEXT_POSITIONS, TEXT_BAND, textPositionOf,
  MAX_HOOK, FULL_SET, cleanHook, videosFor, withHook,
  FOLDERS, WEEKS_TO_SEARCH, MAX_SONGS, MAX_MUSIC_BYTES, MUSIC_EXTENSIONS, VIDEO_FILE, SONG_FILE,
  weekOf, conceptWords, conceptScore, formatHint, productMatch, splitFolderName, rankFootage,
  upperName, paths, conceptFolders, dropFolderPaths, outputRoot, shortLabel, validMusicName, musicPath,
  MAX_FEEDBACK, cleanFeedback, feedbackNotes,
};
