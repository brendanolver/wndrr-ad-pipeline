// v2.7.4 (WNDRR, 15 Dec 2026: "Should it pop up with each concept and you add a text or can generate one and then add music?").
// Make Edits opens a window with one line per ticked concept: the on-screen text (pre-filled with the next Concept Dev hook not used yet,
// or one Claude writes) and the song (Automatic, a song in the concept's footage folder, a proven song from the library, or one uploaded).
// This file holds the parts that don't need the database or Dropbox: the song library list, the next unused hook, checking what the
// browser chose, and the prompt for "Write one".
//
// The song library is a copy of the cloud video maker's (worker music-library/library.json, the same ids), kept in assets/music-library
// so the window can list and play the songs. A library song is sent to the video maker as brief.cloud.song_source = { library: id },
// which it already reads (a Redo's own song), so it needs no change.

const fs = require('fs');
const path = require('path');
const { cleanHook, MAX_SONGS, MUSIC_EXTENSIONS } = require('./aiCloud');

const LIBRARY_DIR = path.join(__dirname, '..', '..', 'assets', 'music-library');
const FORMAT_LABELS = { 'flat lay': 'Flat Lay', 'rug drop': 'Rug Drop', itw: 'In the Wild', styled: 'Styled', model: 'Model', grwm: 'GRWM', other: 'other' };

let cached = null;
// The library's songs the video maker can use (6 seconds or more, with a beat), as the window lists them. [] when the copy is missing.
function library() {
  if (cached) return cached;
  let songs = [];
  try {
    songs = JSON.parse(fs.readFileSync(path.join(LIBRARY_DIR, 'library.json'), 'utf8')).songs || [];
  } catch (e) {
    songs = [];
  }
  cached = songs
    .filter((s) => Number.isInteger(s.id) && s.duration >= 6 && s.beats >= 4 && /^from-your-ads\/[\w.-]+\.m4a$/.test(String(s.file || '')))
    .map((s) => ({
      id: s.id,
      file: s.file,
      seconds: Math.round(s.duration),
      bpm: Math.round(s.bpm) || null,
      uses: Array.isArray(s.usedIn) ? s.usedIn.length : 0,
      formats: s.formats && typeof s.formats === 'object' ? s.formats : {},
      example: Array.isArray(s.usedIn) && s.usedIn.length ? path.parse(String(s.usedIn[0])).name.slice(0, 60) : '',
    }));
  return cached;
}
const librarySong = (id) => library().find((s) => s.id === Number(id)) || null;
const libraryFile = (id) => {
  const s = librarySong(id);
  return s ? path.join(LIBRARY_DIR, s.file) : null;
};

// "Song 5 · 137 bpm · 17s · used in 4 ads (2 In the Wild, 2 Rug Drop)"
function songLabel(s) {
  const kinds = Object.entries(s.formats).sort((a, b) => b[1] - a[1]).map(([f, n]) => `${n} ${FORMAT_LABELS[f] || f}`).join(', ');
  return `Song ${s.id}${s.bpm ? ` · ${s.bpm} bpm` : ''} · ${s.seconds}s · used in ${s.uses} ad${s.uses === 1 ? '' : 's'}${kinds ? ` (${kinds})` : ''}`;
}

// The library for one concept, most-used for its format first (as the video maker picks them), then the rest by how often they were used.
// usedIds: library songs this concept's ads have had already.
function songsFor(format, usedIds = []) {
  const used = new Set(usedIds.map(Number));
  const songs = library().map((s) => ({ id: s.id, label: songLabel(s), for_format: s.formats[format] || 0, uses: s.uses, used_before: used.has(s.id) }));
  return songs.sort((a, b) => b.for_format - a.for_format || b.uses - a.uses || a.id - b.id);
}

// Hooks compared the way a person reads them: case, spaces and a trailing full stop don't matter.
const sameHook = (h) => String(h || '').replace(/\s+/g, ' ').trim().replace(/[.!…]+$/, '').toLowerCase();

// The first Concept Dev hook this concept hasn't had on an ad yet. all_used when every one has been used (the box is then left empty).
function nextHook(hooks, usedHooks) {
  const list = (hooks || []).map(cleanHook).filter(Boolean);
  const used = new Set((usedHooks || []).map(sameHook).filter(Boolean));
  const index = list.findIndex((h) => !used.has(sameHook(h)));
  return { hook: index >= 0 ? list[index] : '', index, all_used: list.length > 0 && index < 0, used: list.filter((h) => used.has(sameHook(h))) };
}

// v2.7.5: Variations, how many edits of a concept are made in its set. The video maker makes up to 5 videos in a set (worker VIDEOS),
// each with its own hook. The window always starts at 1.
const MAX_VARIATIONS = 5;

// What the window chose for one concept, checked against what the server found for it. Never trusts a path or id from the browser:
// a folder song must be one of this concept's own folder songs, an upload must be in the songs folder, a library song must be in the library.
// Returns { hook, variations, musicPaths, songSource } for createProductJob, or throws a 400.
// Songs: example (v2.7.5, "Use example ad song (timed cuts)"): no song sent, so the video maker uses the edit template's song, else an example
// ad's, else a proven one for the type. auto (v2.7.4): the footage folder's songs first, then the same.
const bad = (message) => Object.assign(new Error(message), { status: 400 });
function readChoice(raw, { folderSongs = [], musicRoot = '', isInside = () => false } = {}) {
  const c = raw && typeof raw === 'object' ? raw : {};
  const hook = cleanHook(c.hook);
  let variations = 1;
  if (c.variations != null) {
    variations = Number(c.variations);
    if (!Number.isInteger(variations) || variations < 1 || variations > MAX_VARIATIONS) throw bad(`Pick 1 to ${MAX_VARIATIONS} variations.`);
  }
  const out = (song, musicPaths, songSource = null) => ({ hook, variations, musicPaths, songSource, song });
  const song = c.song && typeof c.song === 'object' ? c.song : { kind: 'auto' };
  const kind = String(song.kind || 'auto');
  if (kind === 'auto') return out('auto', folderSongs.slice(0, MAX_SONGS));
  if (kind === 'example') return out('example', []);
  if (kind === 'folder') {
    const p = String(song.path || '');
    const found = folderSongs.find((x) => x.toLowerCase() === p.toLowerCase());
    if (!found) throw bad("That song isn't in the concept's footage folder any more. Pick it again.");
    return out('folder', [found]);
  }
  if (kind === 'upload') {
    const p = String(song.path || '');
    const ext = (p.match(/\.[^./]+$/) || [''])[0].toLowerCase();
    if (!p || !MUSIC_EXTENSIONS.includes(ext) || !isInside(p, musicRoot)) throw bad('Upload the song again.');
    return out('upload', [p]);
  }
  if (kind === 'library') {
    const s = librarySong(song.id);
    if (!s) throw bad("That library song isn't there any more. Pick another.");
    return out('library', [], { library: s.id });
  }
  throw bad('Pick a song.');
}

// v2.7.5: the hooks a set from the window is given (the video maker uses them first, in order, word for word, and writes the rest).
// A hook entered: it, then the Concept Dev hooks not on an ad yet, so extra variations don't repeat one. Left blank: none, so the video
// maker writes them all ("Enter a hook or leave blank to auto-generate").
function setHooks(teamHooks, chosen, usedHooks) {
  const first = cleanHook(chosen);
  if (!first) return [];
  const skip = new Set([first, ...(usedHooks || [])].map(sameHook));
  return [first, ...(teamHooks || []).map(cleanHook).filter((h) => h && !skip.has(sameHook(h)))];
}

// ---------- ✨ Write one: Claude writes one on-screen hook in the voice of WNDRR's ads ----------
// The same rules the video maker writes hooks by (worker scripts/ai.mjs HOOKS), so a written hook reads like the rest.
const HOOK_SYSTEM = `You write the on-screen hook for one WNDRR video ad: the line of text shown over the opening shot. WNDRR is an Australian streetwear label (graphic tees, shorts, tanks).

HOOK RULES
- Lowercase, casual, like a friend talking. Under 45 characters. At most one emoji.
- Style examples from past WNDRR ads: "not your average graphic tee...", "white or black? 👀", "front: simple. back: loud. 🔊", "this back print goes crazy 😮‍💨", "POV: it's graphic tee szn", "fit check: chop chop tee ✅", "the tee you'll wear on repeat".
- It must fit the concept: what the video shows and its angle.
- Make it clearly different from the hooks listed as used already (a different angle: question, POV, claim, curiosity, fit/feature).
- Never mention prices, discounts, stock levels or delivery. No tobacco, alcohol or drug references. Don't call out the viewer's body or personal traits.

Answer with the hook line only: no quotes, no label, nothing else.`;

const oneLine = (t, n = 400) => String(t == null ? '' : t).replace(/\s+/g, ' ').trim().slice(0, n);
function hookRequest({ productName, concept, teamHooks = [], usedHooks = [], current = '' }) {
  const c = concept || {};
  const lines = [
    `PRODUCT: ${oneLine(productName, 120) || 'a WNDRR product'}`,
    `CONCEPT: ${oneLine(c.concept_name, 120)}`,
    c.angle ? `ANGLE: ${oneLine(c.angle)}` : '',
    c.execution ? `WHAT THE VIDEO SHOWS: ${oneLine(c.execution)}` : '',
    c.description ? `NOTES: ${oneLine(c.description)}` : '',
    teamHooks.length ? `THE TEAM'S HOOKS FOR THIS CONCEPT (match their voice):\n${teamHooks.map((h) => `- ${oneLine(h, 150)}`).join('\n')}` : '',
    usedHooks.length ? `HOOKS USED ALREADY (don't repeat these):\n${[...new Set(usedHooks.map((h) => oneLine(h, 150)))].slice(0, 30).map((h) => `- ${h}`).join('\n')}` : '',
    current ? `IN THE BOX NOW (write a different one): ${oneLine(current, 150)}` : '',
    'Write one new hook.',
  ].filter(Boolean);
  return { system: HOOK_SYSTEM, messages: [{ role: 'user', content: lines.join('\n\n') }], maxTokens: 4000 };
}

// The hook out of Claude's answer: its first line, without a list mark, a "Hook:" label or quotes around it. '' when there's none.
function parseHook(text) {
  const line = String(text || '').split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '';
  const h = line.replace(/^(?:[-*•]|\d+[.)])\s*/, '').replace(/^hook\s*:\s*/i, '').replace(/^["'“‘]+|["'”’]+$/g, '').trim();
  return cleanHook(h);
}

module.exports = { library, librarySong, libraryFile, songLabel, songsFor, nextHook, sameHook, readChoice, setHooks, MAX_VARIATIONS, hookRequest, parseHook, HOOK_SYSTEM, FORMAT_LABELS, LIBRARY_DIR };
