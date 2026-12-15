// v2.6.8 (WNDRR, 15 Dec 2026: "the app should already know whether the footage is available before the user initiates the editing process"):
// each drop's footage in Dropbox, looked at once and kept. One recursive listing of the drop's whole FOOTAGE IN folder
// (AI ADS BUILDER/1. FOOTAGE IN/<DROP>, the folders the app makes for every concept) is saved in drop_footage_index, so the product page
// shows every concept's footage straight away, from the database, with no Dropbox call. It's looked at again when it's more than
// FRESH_MS old and someone has the drop's product page open, when someone presses Sync now, and just before Make edits.
// Each concept's footage folder is its own: <DROP>/<PRODUCT>/<CONCEPT>, so what's found is that product's and that concept's footage.
const VIDEO_FILE = /\.(mp4|mov|m4v|mkv|webm|avi)$/i; // what the video maker reads (lib/aiCloud.js VIDEO_FILE)
const SONG_FILE = /\.(mp3|m4a|wav|aac|ogg|flac)$/i;
// videos the video maker can't read, so they can't be used as they are (an iPhone or camera format that needs converting)
const OTHER_VIDEO = /\.(mts|m2ts|3gp|wmv|mpg|mpeg|hevc|flv|mxf|braw|r3d)$/i;
// a video this small is an upload that hasn't finished (or a broken one): Dropbox lists it, but it isn't footage yet
const MIN_VIDEO_BYTES = 200 * 1024;
const FRESH_MS = 5 * 60 * 1000;
const MAX_FILES = 5000;
const MAX_LISTED = 60; // v2.7.3: the most file names the footage panel lists per concept (the counts are always all of them)

// The files under the drop's folder, as kept: { path, size, modified }. Folders and hidden files are left out.
function keepFiles(entries) {
  return (entries || [])
    .filter((e) => e && e['.tag'] === 'file' && !String(e.name || '').startsWith('.'))
    .slice(0, MAX_FILES)
    .map((e) => ({ path: String(e.path_display || ''), size: Number(e.size) || 0, modified: e.server_modified || e.client_modified || null }));
}

// One concept's footage folder, from the kept files: its usable videos, the files it has that can't be used yet, and its songs.
// status: 'found' (videos, nothing wrong), 'incomplete' (videos, and some files that can't be used yet: still uploading, or a format the
// video maker can't read), 'missing' (no usable video).
function conceptFootage(files, folderPath) {
  const inside = `${String(folderPath || '').toLowerCase().replace(/\/+$/, '')}/`;
  const mine = (files || []).filter((f) => String(f.path || '').toLowerCase().startsWith(inside));
  const name = (f) => String(f.path).split('/').pop();
  const videos = mine.filter((f) => VIDEO_FILE.test(name(f)) && f.size >= MIN_VIDEO_BYTES);
  const unusable = mine.filter((f) => (VIDEO_FILE.test(name(f)) && f.size < MIN_VIDEO_BYTES) || OTHER_VIDEO.test(name(f)));
  const songs = mine.filter((f) => SONG_FILE.test(name(f)));
  const status = !videos.length ? 'missing' : unusable.length ? 'incomplete' : 'found';
  // v2.7.3: for the footage panel: the file names inside the concept's folder (a sub-folder kept in the name), and why one can't be used
  const inner = (f) => String(f.path).slice(inside.length);
  const why = (f) => (OTHER_VIDEO.test(name(f)) ? "A format the video maker can't read (save it as MP4 or MOV)" : 'Still uploading, or too small to be a clip');
  return {
    status,
    videos: videos.length,
    unusable: unusable.length,
    unusable_names: unusable.slice(0, 5).map(name),
    songs: songs.map((f) => f.path),
    newest: mine.reduce((max, f) => (f.modified && (!max || f.modified > max) ? f.modified : max), null),
    clip_list: videos.slice(0, MAX_LISTED).map((f) => ({ name: inner(f), size: f.size, modified: f.modified || null })),
    unusable_list: unusable.slice(0, MAX_LISTED).map((f) => ({ name: inner(f), size: f.size, why: why(f) })),
    song_names: songs.slice(0, MAX_LISTED).map(inner),
  };
}

const isFresh = (row, now = Date.now()) => Boolean(row && row.checked_at && now - new Date(row.checked_at).getTime() < FRESH_MS);

async function load(db, dropId) {
  return (await db.query('SELECT drop_id, root, files, file_count, checked_at, error FROM drop_footage_index WHERE drop_id = $1', [dropId])).rows[0] || null;
}

// Look in Dropbox now and keep what's there. A drop whose folder isn't made yet has no footage (not an error).
// The error (Dropbox down, not connected) is kept with the last good listing, so the page can say so and still show what it knew.
async function sync(db, dropId, { client, root }) {
  let entries;
  try {
    entries = await client.listFolder(root, { recursive: true });
  } catch (err) {
    if (err.status === 409) entries = [];
    else {
      await db.query(
        `INSERT INTO drop_footage_index (drop_id, root, files, file_count, checked_at, error) VALUES ($1, $2, '[]', 0, NULL, $3)
         ON CONFLICT (drop_id) DO UPDATE SET error = EXCLUDED.error`, [dropId, root, String(err.message || 'Dropbox had a problem').slice(0, 300)]
      );
      throw err;
    }
  }
  return save(db, dropId, root, entries);
}

// Keeps a listing of the drop's folder that was made anyway (Make my ads lists it too), so the product page gets it for free.
async function save(db, dropId, root, entries) {
  const files = keepFiles(entries);
  await db.query(
    `INSERT INTO drop_footage_index (drop_id, root, files, file_count, checked_at, error) VALUES ($1, $2, $3, $4, now(), NULL)
     ON CONFLICT (drop_id) DO UPDATE SET root = EXCLUDED.root, files = EXCLUDED.files, file_count = EXCLUDED.file_count, checked_at = now(), error = NULL`,
    [dropId, root, JSON.stringify(files), files.length]
  );
  return load(db, dropId);
}

// Only one look per drop at a time: a second ask while one is running waits for it.
const running = new Map(); // drop id -> promise
function syncOnce(db, dropId, opts) {
  if (running.has(dropId)) return running.get(dropId);
  const p = sync(db, dropId, opts).finally(() => running.delete(dropId));
  running.set(dropId, p);
  return p;
}
const isSyncing = (dropId) => running.has(dropId);

module.exports = { VIDEO_FILE, SONG_FILE, OTHER_VIDEO, MIN_VIDEO_BYTES, FRESH_MS, keepFiles, conceptFootage, isFresh, load, sync, save, syncOnce, isSyncing };
