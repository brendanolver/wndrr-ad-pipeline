'use strict';
// The approved WNDRR Creator Guide (docs/ugc-module.md): the master PDF every creator brief is built around. It lives in the database
// (ugc_guides), never in the code, which is public. Anyone with the UGC module can view and download it; only an admin can replace it. A
// replacement is a new version: earlier ones stay as they were, so a brief already sent can always be traced to the guide it carried.
// Nothing here changes a guide's pages. lib/ugc/creatorPdf.js copies them and adds the creator's name and the page numbers.
const crypto = require('crypto');
const { InputError } = require('./store');
const creatorPdf = require('./creatorPdf');

const MAX_BYTES = 20 * 1024 * 1024; // the whole email has to get through the creator's mail server too
const COLUMNS = 'g.id, g.version, g.file_name, g.sha256, g.pages, g.numbered_pages, g.note, g.created_at, octet_length(g.pdf) AS bytes, u.name AS uploaded_by_name';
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
  try { await creatorPdf.render({ guide: pdf, doc: SAMPLE }); } catch (e) {
    throw new InputError("That PDF opens, but a creator's pages can't be added to it. Export it again as a standard PDF, then upload it.", 400, 'file');
  }
  const sha256 = crypto.createHash('sha256').update(pdf).digest('hex');
  const text = String(note == null ? '' : note).trim().slice(0, 500) || null;
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query('LOCK TABLE ugc_guides IN SHARE ROW EXCLUSIVE MODE'); // two uploads at once can't take the same version number
    const now = (await client.query('SELECT version, sha256 FROM ugc_guides ORDER BY version DESC LIMIT 1')).rows[0];
    if (now && now.sha256 === sha256) throw new InputError(`This is the same file as version ${now.version}, which is already in use.`, 409, 'file');
    await client.query(
      `INSERT INTO ugc_guides (version, file_name, pdf, sha256, pages, numbered_pages, note, uploaded_by_user_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [(now ? now.version : 0) + 1, cleanName(fileName), pdf, sha256, about.pages, about.numbered, text, userId]);
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
  return versions(db);
}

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
  return { ...(await creatorPdf.render({ guide: g.pdf, doc: SAMPLE })), name: 'WNDRR Creative Brief - Sample.pdf' };
}

module.exports = { MAX_BYTES, versions, current, currentInfo, byVersion, add, sample, cleanName };
