'use strict';
// The approved WNDRR Creator Guide (docs/ugc-module.md): the master PDF every creator brief is built around. It lives in the database
// (ugc_guides), never in the code, which is public. Anyone with the UGC module can view and download it; only an admin can replace it. A
// replacement is a new version: earlier ones stay as they were, so a brief already sent can always be traced to the guide it carried.
// Nothing here changes a guide's pages. lib/ugc/creatorPdf.js copies them and adds the creator's name and the page numbers.
//
// Inspiration videos (v3.3.5): the guide shows stills of videos. An admin can say which public post each still came from; it then opens that post, with
// "Watch video" under it, in every PDF made from the guide. The links are kept beside the PDF (video_links), never inside it, and never in the code. A
// still nobody has matched stays a plain picture.
const crypto = require('crypto');
const { InputError } = require('./store');
const creatorPdf = require('./creatorPdf');

const MAX_BYTES = 20 * 1024 * 1024; // the whole email has to get through the creator's mail server too
const COLUMNS = 'g.id, g.version, g.file_name, g.sha256, g.pages, g.numbered_pages, g.video_links, g.note, g.created_at, octet_length(g.pdf) AS bytes, u.name AS uploaded_by_name';
const FROM = 'FROM ugc_guides g LEFT JOIN users u ON u.id = g.uploaded_by_user_id';

async function versions(db) {
  return (await db.query(`SELECT ${COLUMNS} ${FROM} ORDER BY g.version DESC`)).rows;
}
// The guide in use (the newest version), with its PDF. null when none has been added yet.
async function current(db) {
  return (await db.query(`SELECT ${COLUMNS}, g.pdf ${FROM} ORDER BY g.version DESC LIMIT 1`)).rows[0] || null;
}
// Which guide is in use, without its PDF.
async function currentInfo(db) {
  return (await db.query(`SELECT ${COLUMNS} ${FROM} ORDER BY g.version DESC LIMIT 1`)).rows[0] || null;
}
async function byVersion(db, version) {
  const row = (await db.query(`SELECT ${COLUMNS}, g.pdf ${FROM} WHERE g.version = $1`, [version])).rows[0];
  if (!row) throw new InputError("That version of the Creator Guide isn't here.", 404);
  return row;
}

const cleanName = (v) => {
  const t = String(v == null ? '' : v).normalize('NFKD').replace(/[^\x20-\x7e]/g, '').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120).trim();
  return /\.pdf$/i.test(t) ? t : `${t || 'WNDRR Creator Guide'}.pdf`;
};

// Adds a version (admins only: the route checks). Refuses anything that can't be the guide, and the very file already in use.
async function add(db, { pdf, fileName, note, userId = null }) {
  if (!Buffer.isBuffer(pdf) || !pdf.length) throw new InputError('Choose the Creator Guide PDF first.', 400, 'file');
  if (pdf.length > MAX_BYTES) throw new InputError('That PDF is over 20 MB, which is too big to email to a creator. Export a smaller copy.', 400, 'file');
  let about;
  try { about = await creatorPdf.inspect(pdf); } catch (e) {
    if (e instanceof creatorPdf.GuideError) throw new InputError(e.message, 400, 'file');
    throw e;
  }
  // A guide can be read fine and still not take new pages, so it is tried once with a made-up brief before it goes into use.
  let has;
  try { has = new Set((await creatorPdf.stills(pdf)).map((x) => x.image)); await creatorPdf.render({ guide: pdf, doc: SAMPLE }); } catch (e) {
    throw new InputError("That PDF opens, but a creator's pages can't be added to it. Export it again as a standard PDF, then upload it.", 400, 'file');
  }
  const sha256 = crypto.createHash('sha256').update(pdf).digest('hex');
  const text = String(note == null ? '' : note).trim().slice(0, 500) || null;
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query('LOCK TABLE ugc_guides IN SHARE ROW EXCLUSIVE MODE'); // two uploads at once can't take the same version number
    const now = (await client.query('SELECT version, sha256, video_links FROM ugc_guides ORDER BY version DESC LIMIT 1')).rows[0];
    if (now && now.sha256 === sha256) throw new InputError(`This is the same file as version ${now.version}, which is already in use.`, 409, 'file');
    await client.query(
      `INSERT INTO ugc_guides (version, file_name, pdf, sha256, pages, numbered_pages, note, uploaded_by_user_id, video_links) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      // the same picture in the new version keeps its video
      [(now ? now.version : 0) + 1, cleanName(fileName), pdf, sha256, about.pages, about.numbered, text, userId, JSON.stringify(now ? now.video_links.filter((v) => has.has(v.image)) : [])]);
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
  return versions(db);
}

// ---------- the inspiration videos ----------
// A link a creator can open: a full https address on a public site, never Ads Manager or another signed-in Meta tool.
function publicLink(v, i) {
  const bad = (m) => new InputError(m, 400, `video_${i + 1}`);
  const t = String(v == null ? '' : v).trim();
  if (!t) return null;
  let u;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `https://${t}`); } catch (_) { throw bad("That isn't a link. Paste the video's full address."); }
  const host = u.hostname.toLowerCase();
  if (u.protocol !== 'https:' || u.username || u.password || u.port || !/\.[a-z]{2,}$/.test(host) || t.length > 1000) throw bad("That isn't a link a creator can open. Paste the video's full https address.");
  const path = u.pathname.replace(/\/{2,}/g, '/');
  if (/^(adsmanager|business|developers)\.(facebook|fb)\.com$/.test(host) || (/(^|\.)(facebook|fb)\.com$/.test(host) && /^\/(adsmanager|ads\/manager|business)(\/|$)/i.test(path))) throw bad("Creators can't open Ads Manager links. Use the public post instead.");
  return u.href;
}
// Every still in a version, left to right, with its link if it has one.
const seen = new Map(); // a version's file never changes, so its pictures are found once
async function stillsIn(g) {
  if (!seen.has(g.sha256)) seen.set(g.sha256, await creatorPdf.stills(g.pdf));
  while (seen.size > 4) seen.delete(seen.keys().next().value);
  return seen.get(g.sha256);
}
async function videos(db, version) {
  const g = await byVersion(db, version);
  const by = new Map(g.video_links.map((v) => [v.image, v.url]));
  return (await stillsIn(g)).map((x) => ({ ...x, url: by.get(x.image) || null }));
}
// links: [{ image, url }], the whole list for that version; an empty url takes the link off. Only the version in use can change.
async function setVideos(db, version, links) {
  const g = await byVersion(db, version);
  const now = await currentInfo(db);
  if (g.version !== now.version) throw new InputError('Only the guide in use can have its videos changed.', 409);
  const known = (await stillsIn(g)).map((x) => x.image);
  const by = new Map();
  (Array.isArray(links) ? links.slice(0, 100) : []).forEach((l, i) => {
    if (!l || !known.includes(l.image)) throw new InputError("That picture isn't in this version of the guide. Reload the page and try again.", 409);
    const url = publicLink(l.url, i);
    if (url) by.set(l.image, url);
  });
  const next = known.filter((k, i) => by.has(k) && known.indexOf(k) === i).map((image) => ({ image, url: by.get(image) }));
  await db.query('UPDATE ugc_guides SET video_links = $2 WHERE version = $1', [g.version, JSON.stringify(next)]);
  return videos(db, version);
}
const jpegs = new Map(); // a picture is named by its own checksum, so one that has been read never changes
async function still(db, version, image) {
  const r = (await db.query('SELECT sha256 FROM ugc_guides WHERE version = $1', [version])).rows[0];
  const k = r ? `${r.sha256}:${image}` : null;
  if (k && jpegs.has(k)) return jpegs.get(k);
  const jpeg = await creatorPdf.stillJpeg((await byVersion(db, version)).pdf, String(image));
  if (!jpeg) throw new InputError('Not found.', 404);
  jpegs.set(k, jpeg);
  while (jpegs.size > 20) jpegs.delete(jpegs.keys().next().value);
  return jpeg;
}
// The guide to look at or download: with its video links.
const viewable = (g) => creatorPdf.withLinks(g.pdf, g.video_links);

// A made-up brief, to see a guide with a creator's pages in it before any real one is sent.
const SAMPLE = {
  name: 'Sample Creator', due: '15 January 2027', audience: 'Everyday streetwear shopper', concept: 'Styling / fit check',
  direction: 'This is a sample, so you can see how a creator\'s own pages sit inside the Creator Guide.\n\nStyle both tees your own way and show how they fit on-body.',
  deliverables: ['2 edited vertical videos', '2 additional hook variations', 'Original raw footage', 'Clean edits without captions'],
  products: [{ name: 'Sample Tee', detail: 'Black · Size L' }], hooks: ['Two tees, two ways I\'d style them.'], scripts: [], notes: [], avoid: [], captions: [], references: [],
};
async function sample(db, version) {
  const g = version ? await byVersion(db, version) : await current(db);
  if (!g) throw new InputError("The Creator Guide hasn't been added yet.", 404);
  return { ...(await creatorPdf.render({ guide: g.pdf, videos: g.video_links, doc: SAMPLE })), name: 'WNDRR Creative Brief - Sample.pdf' };
}

module.exports = { MAX_BYTES, versions, current, currentInfo, byVersion, add, sample, cleanName, videos, setVideos, still, viewable, publicLink };
