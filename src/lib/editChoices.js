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
const { cleanHook, MAX_SONGS, MUSIC_EXTENSIONS, textPositionOf } = require('./aiCloud');
const hookFonts = require('./hookFonts');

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
// v2.7.8: a hook typed over more than one line keeps its line breaks (up to 3 lines), so the video shows it as the preview does
function cleanHookLines(text) {
  const lines = String(text == null ? '' : text).split(/\r?\n/).map(cleanHook).filter(Boolean).slice(0, 3);
  return lines.join('\n').slice(0, 150);
}

function readChoice(raw, { folderSongs = [], musicRoot = '', isInside = () => false } = {}) {
  const c = raw && typeof raw === 'object' ? raw : {};
  const hook = cleanHookLines(c.hook);
  const font = hookFonts.readFont(c.font, c.weight); // v2.7.8: the font and weight picked (null: none sent)
  const look = hookFonts.readLook(c.color, c.size); // v2.7.9: its colour and size (null each: not sent)
  // v2.9.8: where the hook text sits (the View Ads edit window): auto, middle, or (v3.0.0) a height near the middle; left out when not sent.
  // Top and bottom can't be picked any more (Sheridan: "I wouldn't move it all the way to the top or bottom").
  const position = c.position == null || c.position === '' ? null : textPositionOf(c.position);
  if (c.position != null && c.position !== '' && (!position || position === 'top' || position === 'bottom')) {
    throw bad('Pick where the hook text sits: Auto, Middle, or move it a little higher or lower.');
  }
  // v3.0.3: Concrete Drop's version picked in the window: drop or zoom (auto or none: the video maker picks from the footage). Only a
  // Concrete concept with both formats uses it (lib/conceptTemplates.js formatsFor); others ignore it.
  const format = c.format == null || c.format === '' || c.format === 'auto' ? null : String(c.format).toLowerCase();
  if (format && format !== 'drop' && format !== 'zoom') throw bad('Pick the version: Auto, Drop (Concrete Drop) or Zoom (Concrete Zoom).');
  let variations = 1;
  if (c.variations != null) {
    variations = Number(c.variations);
    if (!Number.isInteger(variations) || variations < 1 || variations > MAX_VARIATIONS) throw bad(`Pick 1 to ${MAX_VARIATIONS} variations.`);
  }
  const out = (song, musicPaths, songSource = null) => ({ hook, variations, musicPaths, songSource, song, font, look, ...(position ? { position } : {}), ...(format ? { format } : {}) });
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
// v2.7.6 (WNDRR, 15 Dec 2026: "the hooks it is providing is nothing related or not a good hook. It seems to be just going off the name of
// the concepts. It should study the reference video and provide better hooks"): Claude is given the example ad the edit copies -- what the
// video maker wrote down when it studied it (every shot, the words on screen), its picture and the team's note on it -- and the product:
// its colourways and its photo from the stock system (the print is often the best thing to hook on). It writes about the product over that
// opening shot, never the concept's name.
// v2.7.7 (WNDRR: "the hooks aren't much better? Can it look through our ad account ... look at the same video types e.g. Rug Drop and then
// source ideas for text there?"): and the on-screen hooks of WNDRR's best-selling past ads of the same kind of video, with their sales
// (lib/provenHooks.js), which it builds on first.
const HOOK_SYSTEM = `You write the on-screen hook for one WNDRR video ad: the line of text shown over the opening shot, read in the first second. WNDRR is an Australian streetwear label (graphic tees, sweats, shorts, tanks).

You're given the on-screen hooks of WNDRR's best-selling past ads of this same kind of video, with how many sales each made; the example ad this new edit copies (what happens in it shot by shot, and the hook it had on screen), often a picture of it; and the product the new edit is for, often with its photo. The example shows a different product: the new edit is the same video with this product in it.

HOW TO WRITE IT
1. When you're given best-selling hooks, start from one of them. Work out its trick (a cheeky "did we cook?" question, a POV, a bold "cleanest one yet" claim, an "only for the real ones" call-out, a "these won't last" nudge) and write a line with the same trick and shape, about this product. Keep the best seller's style: its casing (ALL CAPS or lowercase), punctuation and emoji. Make it this product's: change a word or two so it fits (its print, its colours, what it is), the way the team reuses a winner. Only the trick carries over: leave out what was about that ad alone (another product's name like "Doomsday", a person's name, a season, a price).
2. Pick the best seller to start from in order of sales, skipping any whose trick the hooks used already have (look at the HOOKS USED ALREADY list: use a different best seller's trick each time).
3. Make it fit this product and the opening shot: what's worth stopping the scroll for in it (its print or graphic, what it shows and any words on it, front vs back, the colourways, the fit, the fabric).
4. With no best-selling hooks, go by the example ad's own hook and the angles below.

HOOK RULES
- Under 45 characters. At most one emoji. Casual, like a friend talking.
- Never name the concept or the edit style ("concrete drop", "rug drop", "flat lay", "POV iPhone", "edition"): viewers don't know those names.
- Don't just describe the product ("two-tone box fit tee") or narrate the action ("unrolling", "dropping my tee"); give a reason to keep watching.
- Angles that work: a question ("DID WE COOK WITH THIS ONE? 🫣"), a POV ("POV: it's graphic tee szn"), a claim ("THE CLEANEST TEE WE'VE DROPPED."), a call-out ("this one's for the real ones"), curiosity ("wait for the back print"), a nudge ("these won't last long").
- Make it clearly different from the hooks listed as used already (a different trick, not just different words).
- Never mention prices, discounts or delivery (you aren't given them), and don't claim facts you weren't given (that it sold out before, how many are left). No tobacco, alcohol or drug references. Don't call out the viewer's body or personal traits.

Answer with the hook line only: no quotes, no label, nothing else.`;

const oneLine = (t, n = 400) => String(t == null ? '' : t).replace(/\s+/g, ' ').trim().slice(0, n);
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
const MAX_IMAGE_BYTES = 3.5 * 1024 * 1024; // under Claude's 5 MB a picture once it's base64
const PHOTO_TIMEOUT_MS = 4000;
const HOOK_MAX = 45; // the hook rules' "Under 45 characters"

// The product's photo from the stock system (its catalogue's image link), for Claude to look at: { media_type, data } or null when it can't
// be had quickly, isn't a picture, or is too big. Only an https link.
async function photoFrom(url, { fetchImpl = fetch, timeoutMs = PHOTO_TIMEOUT_MS } = {}) {
  if (!/^https:\/\/[^\s]+$/i.test(String(url || ''))) return null;
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' });
    if (!res.ok) return null;
    const type = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!IMAGE_TYPES.includes(type)) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length || buf.length > MAX_IMAGE_BYTES) return null;
    return { media_type: type, data: buf.toString('base64') };
  } catch (e) {
    return null;
  }
}

// The concept's example ad as the Creative Playbook has it: the team's note on it and its picture (the cover the team chose, else the
// one the app fetched). null when the concept has no Playbook example. The picture is left out when it's too big or not a photo type.
async function exampleFor(db, assetId) {
  const ex = (await db.query(
    `SELECT pw.name, pw.description, rl.id AS reference_id, rl.comment
       FROM drop_product_plan_slots s JOIN proven_winners pw ON pw.id = s.proven_winner_id LEFT JOIN reference_library rl ON rl.id = pw.reference_id
      WHERE s.fulfilled_by_asset_id = $1 ORDER BY s.id LIMIT 1`, [assetId])).rows[0];
  if (!ex) return null;
  let image = null;
  if (ex.reference_id) {
    const img = (await db.query(
      `SELECT mime_type, data FROM reference_library_images WHERE reference_id = $1 AND size_bytes <= $2 AND mime_type = ANY($3)
        ORDER BY (kind = 'cover') DESC LIMIT 1`, [ex.reference_id, MAX_IMAGE_BYTES, IMAGE_TYPES])).rows[0];
    if (img && img.data && img.data.length) image = { media_type: img.mime_type, data: Buffer.from(img.data).toString('base64') };
  }
  return { name: oneLine(ex.name, 120), notes: oneLine(ex.description, 600), team_note: oneLine(ex.comment, 600), image };
}

// study: lib/conceptTemplates.js studyOf (what the video maker wrote down about the example ad), or null. example: exampleFor.
// colours: the product's colourways; productImage: photoFrom. The pictures go first, each with a line saying what it is, so Claude looks
// before it reads.
// tooLong: the hook Claude just wrote, over HOOK_MAX characters, to say again shorter.
// proven: lib/provenHooks.js forConcept ({ label, hooks: [{ hook, sales, roas, ads }] }), or null.
function hookRequest({ productName, productType = '', colours = [], productImage = null, concept, study = null, example = null, proven = null, teamHooks = [], usedHooks = [], current = '', tooLong = '' }) {
  const c = concept || {};
  const shots = study && Array.isArray(study.shots) ? study.shots.slice(0, 16) : [];
  const exampleLines = [
    study && study.ad_name ? `Example ad: ${oneLine(study.ad_name, 160)}` : '',
    study && study.summary ? `What happens: ${oneLine(study.summary, 700)}` : '',
    shots.length ? `Shot by shot:\n${shots.map((s, i) => `${i + 1}. ${Number(s.seconds) ? `(${Number(s.seconds).toFixed(1)}s${s.text ? ', hook on screen' : ''}) ` : s.text ? '(hook on screen) ' : ''}${oneLine(s.shows, 220)}`).join('\n')}` : '',
    study && study.words ? `Its on-screen hook: "${oneLine(study.words, 150)}"` : '',
    example && example.team_note ? `The team's note on it: ${example.team_note}` : '',
    example && example.notes ? `Creative Playbook notes: ${example.notes}` : '',
  ].filter(Boolean);
  const lines = [
    `THIS PRODUCT: ${oneLine(productName, 120) || 'a WNDRR product'}${productType ? ` (${oneLine(productType, 60).toLowerCase()})` : ''}`,
    colours.length ? `COLOURWAYS: ${[...new Set(colours.map((x) => oneLine(x, 40)).filter(Boolean))].slice(0, 8).join(', ')}` : '',
    `CONCEPT (the team's name for the edit style; never put it in the hook): ${oneLine(c.concept_name, 120)}`,
    proven && proven.hooks && proven.hooks.length
      ? `WNDRR'S BEST-SELLING ${oneLine(proven.label || c.concept_name, 60).toUpperCase()} ADS: THEIR ON-SCREEN HOOKS (the same kind of video, from WNDRR's own ad account, best first: start from one of these)\n${proven.hooks.map((h) => `- "${oneLine(h.hook, 200)}" (${h.sales} sale${h.sales === 1 ? '' : 's'}${h.roas ? `, ${h.roas}x return` : ''}${h.ads > 1 ? `, ${h.ads} ads` : ''})`).join('\n')}`
      : '',
    exampleLines.length ? `THE EXAMPLE AD THIS EDIT COPIES\n${exampleLines.join('\n')}` : 'There is no study of the example ad, so go by the concept notes below.',
    c.angle ? `ANGLE: ${oneLine(c.angle)}` : '',
    c.execution ? `WHAT THE VIDEO SHOWS: ${oneLine(c.execution)}` : '',
    c.description ? `NOTES: ${oneLine(c.description)}` : '',
    teamHooks.length ? `THE TEAM'S HOOKS FOR THIS CONCEPT (match their voice; don't copy them):\n${teamHooks.map((h) => `- ${oneLine(h, 150)}`).join('\n')}` : '',
    usedHooks.length ? `HOOKS USED ALREADY (don't repeat these):\n${[...new Set(usedHooks.map((h) => oneLine(h, 150)))].slice(0, 30).map((h) => `- ${h}`).join('\n')}` : '',
    current ? `IN THE BOX NOW (write a different one): ${oneLine(current, 150)}` : '',
    tooLong ? `YOUR LAST ONE WAS TOO LONG (${oneLine(tooLong, 300).length} characters; it must be under ${HOOK_MAX} to read at a glance). Say it shorter: ${oneLine(tooLong, 300)}` : '',
    tooLong ? 'Write it again, under 45 characters.' : 'Write one new hook for this product.',
  ].filter(Boolean);
  const text = lines.join('\n\n');
  const picture = (img) => ({ type: 'image', source: { type: 'base64', media_type: img.media_type, data: img.data } });
  const pictures = [
    ...(example && example.image ? [{ type: 'text', text: 'Picture: the example ad this new edit copies (it shows a different product).' }, picture(example.image)] : []),
    ...(productImage ? [{ type: 'text', text: `Picture: ${oneLine(productName, 120) || 'this product'}, the product in the new edit.` }, picture(productImage)] : []),
  ];
  const content = pictures.length ? [...pictures, { type: 'text', text }] : text;
  return { system: HOOK_SYSTEM, messages: [{ role: 'user', content }], maxTokens: 4000 };
}

// The hook out of Claude's answer: its first line, without a list mark, a "Hook:" label or quotes around it. '' when there's none.
// v2.7.6: quotes around the whole line go; quotes inside it stay ('"members only" print, read the fine print' kept its first one).
// v2.7.7: the last line, when there are several (Claude sometimes thinks out loud first and gives the hook last)
function parseHook(text) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const line = lines[lines.length - 1] || '';
  let h = line.replace(/^(?:[-*•]|\d+[.)])\s*/, '').replace(/^hook\s*:\s*/i, '').trim();
  const wrapped = h.match(/^["“](.*)["”]$/) || h.match(/^[‘](.*)[’]$/) || h.match(/^'(.*)'$/);
  if (wrapped && !/["“”]/.test(wrapped[1])) h = wrapped[1].trim();
  else if ((h.match(/["“”]/g) || []).length === 1) h = h.replace(/^["“]|["”]$/, '').trim(); // a lone quote at one end
  return cleanHook(h);
}

module.exports = { library, librarySong, libraryFile, songLabel, songsFor, nextHook, sameHook, readChoice, cleanHookLines, setHooks, MAX_VARIATIONS, hookRequest, parseHook, HOOK_SYSTEM, HOOK_MAX, exampleFor, photoFrom, FORMAT_LABELS, LIBRARY_DIR };
