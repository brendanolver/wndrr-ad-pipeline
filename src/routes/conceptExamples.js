// Example ads for a concept (v2.1.8): /api/concept-examples, behind the Drops module (everyone working on Upcoming
// Drops can watch them, not only people with the AI Ads Builder). The "▶ Examples (N)" button in the Reference column
// of a product's Creative Production and of Overall Drop Creative opens these: the videos in Dropbox
// AI ADS BUILDER/EXAMPLES/<CONCEPT>, the same ones the cloud video maker learns from. Read only: nothing is changed.
const fs = require('fs');
const express = require('express');
const ab = require('../lib/aiBuilder');
const cloud = require('../lib/aiCloud');
const dbx = require('../lib/dropbox');
const store = require('../lib/dropboxStore');
const ex = require('../lib/conceptExamples');

const router = express.Router();
const CACHE_MS = 60 * 1000; // a folder change shows within a minute
let cache = null; // { base, at, grouped }

function route(handler) {
  return ab.catchErrors(async (req, res) => {
    try {
      await handler(req, res);
    } catch (err) {
      if (res.headersSent) throw err;
      if (err instanceof dbx.DropboxError) {
        console.error('concept-examples dropbox call failed', err.status, err.summary);
        return res.status(502).json({ error: `Dropbox had a problem: ${err.message.replace(/^Dropbox said: /, '')}` });
      }
      if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: err.message });
      throw err;
    }
  });
}

// The EXAMPLES folder, grouped by concept folder (cached for a minute). No EXAMPLES folder yet = no examples.
async function examples({ fresh = false } = {}) {
  const { client, base, local } = await store.connected();
  const root = cloud.paths(base).examples;
  if (!fresh && cache && cache.base === base && Date.now() - cache.at < CACHE_MS) return { client, base, local, root, grouped: cache.grouped };
  let entries = [];
  try {
    entries = await client.listFolder(root, { recursive: true });
  } catch (err) {
    if (!(err instanceof dbx.DropboxError && /not_found/.test(`${err.summary || ''} ${err.message || ''}`))) throw err;
  }
  const grouped = ex.groupListing(entries, root);
  cache = { base, at: Date.now(), grouped };
  return { client, base, local, root, grouped };
}

const conceptNames = (q) => [...new Set((Array.isArray(q) ? q : [q]).filter((c) => typeof c === 'string' && c.trim()).map((c) => c.trim().slice(0, 200)))].slice(0, 100);
const folderOf = (grouped, concept) => ex.folderFor(grouped.folders, concept, cloud.formatHint(concept));

// GET /api/concept-examples?c=Rug%20Drop&c=Unboxing -> how many example ads each concept has.
// Dropbox not connected yet: answers with no examples rather than an error, so the tables still show.
router.get('/', route(async (req, res) => {
  const names = conceptNames(req.query.c);
  let found;
  try {
    found = await examples();
  } catch (err) {
    if (err.code === 'dropbox_not_connected') return res.json({ connected: false, concepts: {} });
    throw err;
  }
  const concepts = {};
  names.forEach((name) => {
    const folder = folderOf(found.grouped, name);
    const count = folder ? found.grouped.videos[folder].length : 0;
    if (count) concepts[name] = { folder, count };
  });
  res.json({ connected: true, concepts });
}));

// GET /api/concept-examples/videos?concept=Rug%20Drop -> the concept's example ads, newest first.
router.get('/videos', route(async (req, res) => {
  const [concept] = conceptNames(req.query.concept);
  if (!concept) return res.status(400).json({ error: 'Which concept?' });
  const found = await examples({ fresh: true });
  const folder = folderOf(found.grouped, concept);
  const videos = folder ? found.grouped.videos[folder] : [];
  res.json({
    concept,
    folder,
    label: folder ? cloud.shortLabel(found.base, dbx.joinPath(found.root, folder)) : null,
    videos: videos.map((v) => ({ name: v.name, path: v.path, size: v.size, modified: v.modified })),
    ai_uses: Math.min(videos.length, ex.MAX_EXAMPLES),
  });
}));

// GET /api/concept-examples/play?path=... -> a link to watch one example (Dropbox's, good for 4 hours).
// Only videos inside AI ADS BUILDER/EXAMPLES.
router.get('/play', route(async (req, res) => {
  const p = typeof req.query.path === 'string' ? req.query.path : '';
  const { client, base } = await store.connected();
  if (!dbx.isInside(p, cloud.paths(base).examples) || !ex.isVideo(p.split('/').pop())) return res.status(400).json({ error: 'That isn\'t an example ad.' });
  res.json({ link: await client.playLink(p) });
}));

// Testing without Dropbox (DROPBOX_LOCAL_ROOT): the test folder's video itself. Never used with real Dropbox.
router.get('/local-file', route(async (req, res) => {
  const p = typeof req.query.path === 'string' ? req.query.path : '';
  const { client, base, local } = await store.connected();
  if (!local) return res.status(404).json({ error: 'Not found' });
  if (!dbx.isInside(p, cloud.paths(base).examples) || !ex.isVideo(p.split('/').pop())) return res.status(400).json({ error: 'That isn\'t an example ad.' });
  const full = client.local(p);
  if (!fs.existsSync(full)) return res.status(404).json({ error: 'Not found' });
  res.sendFile(full);
}));

module.exports = router;
module.exports._resetCache = () => { cache = null; };
