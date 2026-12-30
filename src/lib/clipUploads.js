// v3.1.0: AI Ads Builder, "upload your own clips" (WNDRR, 29 Dec 2026: "its for like random uploads, so lets have it so you just upload
// what you want rather than the dropbox making the folder and finding it").
// The small rules behind routes/aiUploads.js: which files are clips, where they're kept, and what the video maker is told. Pure functions,
// so they can be tested without a database or Dropbox.
const dbx = require('./dropbox');
const cloud = require('./aiCloud');
const ab = require('./aiBuilder');

const CLIP_EXTENSIONS = ['.mp4', '.mov', '.m4v']; // what phones and cameras save, and every browser can show a picture of
const MAX_CLIPS = 40; // the video maker's own limit for one ad (scripts/worker.mjs MAX_FOOTAGE_FILES)
const MAX_CLIP_BYTES = 4 * 1024 ** 3;
const MAX_TOTAL_BYTES = 15 * 1024 ** 3; // the video maker's limit again (MAX_FOOTAGE_BYTES)
const MAX_NAME = 80;
const MAX_ADS = 20; // on one person's page at once (v3.1.1); they're made one after another, a few minutes each
// Where these ads live in Dropbox (WNDRR, 29 Dec 2026: "we need to have a folder called like miscellaneous ... since they are usually ongoing
// core products or like UGC", and "folders inside that to split them up"; the names are the ones picked). It sits beside the drops' folders:
//   1. FOOTAGE IN/CORE & UGC/UGC/RODEO CAP/2026-12-29 upload 12/   the clips
//   2. ADS OUT/CORE & UGC/UGC/RODEO CAP/RUG DROP/Run 3 - …/        the ads
const FOLDER = 'CORE & UGC';
const KINDS = [
  { key: 'core', label: 'Core products', folder: 'CORE PRODUCTS' },
  { key: 'ugc', label: 'UGC', folder: 'UGC' },
  { key: 'collabs', label: 'Collabs', folder: 'COLLABS' },
  { key: 'brand', label: 'Brand', folder: 'BRAND' },
  { key: 'other', label: 'Other', folder: 'OTHER' },
];
const NOT_USED = 'NOT USED'; // in the footage folder: clips still waiting for Make ad, and the ones taken off with ✕
const AI_PICK = 'AI Pick'; // the style when nobody picked one: the video maker looks at the clips and chooses (v3.1.1: one of the team's own, when they fit)

const extOf = (name) => {
  const m = /\.[a-z0-9]+$/i.exec(String(name || ''));
  return m ? m[0].toLowerCase() : '';
};

// Why a file can't be one of the clips, in plain words, or null when it can.
function clipProblem({ name, size }) {
  const ext = extOf(name);
  if (['.jpg', '.jpeg', '.png', '.heic', '.heif', '.webp', '.gif'].includes(ext)) return "That's a photo. The ads are made from video clips (MP4 or MOV).";
  if (!CLIP_EXTENSIONS.includes(ext) || dbx.safeName(name).length <= ext.length) return 'Only video clips (MP4 or MOV) can go in here.';
  if (!Number.isSafeInteger(size) || size <= 0) return 'That file was empty.';
  if (size > MAX_CLIP_BYTES) return 'That clip is over 4 GB. Trim it or export a smaller one.';
  return null;
}

// Is there room for one more clip in the set? clips: [{ size }]
function setProblem(clips, size) {
  if (clips.length >= MAX_CLIPS) return `Up to ${MAX_CLIPS} clips for one ad.`;
  if (clips.reduce((n, c) => n + Number(c.size), 0) + size > MAX_TOTAL_BYTES) return 'Those clips come to more than 15 GB together. Leave some out.';
  return null;
}

const kindOf = (key) => KINDS.find((k) => k.key === key) || null;

// The clips of one ad are a folder of their own (the video maker uses all of it). They upload before anyone has said what they are, so they
// wait in NOT USED, and Make ad moves the whole folder to its place.
const root = (base) => dbx.joinPath(cloud.paths(base).footageIn, FOLDER);
const waitingFolder = (base, date, setId) => dbx.joinPath(root(base), NOT_USED, `${date} upload ${setId}`);
const homeFolder = (base, kind, name, waiting) => dbx.joinPath(root(base), kind.folder, cloud.upperName(name), String(waiting).split('/').pop());
const outFolder = (base, kind, name, style) => dbx.joinPath(cloud.paths(base).out, FOLDER, kind.folder, cloud.upperName(name), cloud.upperName(style));
// Where a clip taken off again (✕) goes, out of that folder. Nothing is deleted.
const removedPath = (base, clip) => dbx.joinPath(root(base), NOT_USED, `${clip.id} ${dbx.safeName(clip.file_name)}`);
// CORE & UGC and the folders inside it, on both sides, so they're there to see before the first ad.
const standingFolders = (base) => [root(base), dbx.joinPath(cloud.paths(base).out, FOLDER)]
  .flatMap((top) => KINDS.map((k) => dbx.joinPath(top, k.folder)));

// v3.1.1: what's typed and picked for an ad that isn't made yet, kept so a refresh doesn't lose it. Only ever shown back to the same person;
// Make ads sends it all again and checks it properly then.
function cleanDetails(b) {
  const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
  const d = b && typeof b === 'object' ? b : {};
  const song = d.song && typeof d.song === 'object' && typeof d.song.path === 'string' && d.song.path ? { name: text(d.song.name, 200), path: text(d.song.path, 500) } : null;
  return { name: text(d.name, MAX_NAME), kind: kindOf(d.kind) ? d.kind : null, style: text(d.style, 100), hook: text(d.hook, 150), notes: text(d.notes, 2000), song, count: takesOf(d.count) };
}

// v3.3.0: how many different videos to make from an ad's clips
const MAX_TAKES = 5; // asked for at once
const MAX_TAKES_EVER = 12; // from the same clips, with Make another
const takesOf = (n) => Math.min(MAX_TAKES, Math.max(1, Math.round(Number(n)) || 1));

const cleanName = (text) => String(text == null ? '' : text).replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);

// v3.3.0: the style for clips of different kinds put together (worn in one place, worn in another, laid flat, dropped): cut the way the team's own videos
// were in the chat (the video maker's director.mjs). Not an edit template, so it isn't in Settings.
const MIXED = 'Mixed Edit';

// What the video maker reads as the concept (its name, and what the team wrote about it).
function teamConcept({ name, style }) {
  return {
    id: null,
    concept_name: style || AI_PICK,
    product_name: name,
    angle: null,
    execution: style === MIXED ? 'The clips are a mix of places and kinds of shot, cut together on the big hits of the song.'
      : style ? null
      : "The team hasn't picked a concept for these clips. Look at what was filmed and plan the edit that suits it best: a piece dropped or laid flat is a "
        + 'flat lay or rug drop edit, someone wearing it out and about is in the wild, someone posing or trying it on is model, an outfit or mirror shot is styled.',
    hook_variations: [],
  };
}

// The brief of one uploaded ad: like a product concept's (routes/aiCloud.js createProductJob), with no drop, product or concept row behind it.
function briefFor({ base, footagePath, setId, clipCount, kind, name, style, hook, musicPaths, notes, training, take = 1 }) {
  const concept = teamConcept({ name, style });
  const brief = ab.buildBrief({ concepts: [concept], allowNewIdeas: false, notes });
  cloud.withHook(brief.team_concepts[0], hook);
  brief.cloud = {
    product_name: name,
    concept_name: concept.concept_name,
    format_hint: style ? cloud.formatHint(style) : null,
    footage_path: footagePath,
    music_paths: musicPaths,
    examples_root: cloud.paths(base).examples,
    output_root: outFolder(base, kind, name, concept.concept_name),
    videos: cloud.videosFor(),
    hook: hook || null,
    ...training, // what the team has taught the AI (lib/uploadTraining.js)
    upload_kind: kind.label,
    upload_set: setId, // kept by Make again and Song & hook, so every version stays with these clips
    clip_count: clipCount,
    ...(style === MIXED ? { mixed: true } : {}),
    ...(take > 1 ? { take } : {}), // v3.3.0: Video 2, 3... from the same clips
  };
  return brief;
}

// v3.1.1: the brief of an ad left to the AI, once it has picked a style from the clips (lib/uploadTraining.js pickedFor): the same brief as if that
// style had been picked on the page, so it's made, saved and made again later under that style.
function withStyle(brief, { base, style, training }) {
  const c = brief.cloud;
  const kind = KINDS.find((k) => k.label === c.upload_kind);
  const as = teamConcept({ name: c.product_name, style });
  return {
    ...brief,
    team_concepts: (brief.team_concepts || []).map((t, i) => (i === 0 ? { ...t, concept_name: as.concept_name, execution: as.execution } : t)),
    cloud: {
      ...c,
      ...training,
      concept_name: style,
      format_hint: cloud.formatHint(style),
      ...(kind ? { output_root: outFolder(base, kind, c.product_name, style) } : {}),
    },
  };
}

module.exports = {
  CLIP_EXTENSIONS, MAX_CLIPS, MAX_CLIP_BYTES, MAX_TOTAL_BYTES, MAX_NAME, MAX_ADS, FOLDER, KINDS, NOT_USED, AI_PICK, MIXED, MAX_TAKES, MAX_TAKES_EVER, takesOf,
  clipProblem, setProblem, kindOf, root, waitingFolder, homeFolder, outFolder, removedPath, standingFolders, cleanDetails, cleanName, teamConcept, briefFor, withStyle,
};
