// v2.1.6: every upcoming drop's Dropbox folders, made ahead of time (WNDRR, 5 Dec 2026: ready for the team to put raw footage in).
// For each drop that hasn't launched yet:
//   * every product's concept plan is made first (the same top-up the product page does when it's opened), then
//   * AI ADS BUILDER/1. FOOTAGE IN/<DROP>/<PRODUCT>/<CONCEPT> and the same under 2. ADS OUT, for each video concept, and
//   * <DROP>/WHOLE DROP/<CONCEPT> (both places) for each Overall Drop Creative video concept (v2.2.5: only when the drop has 2+ products).
// Still images get no folder (the video maker only makes videos). Folders already there are left alone (Dropbox's batch create
// skips them); nothing is ever deleted. Runs a little after start-up and then every 6 hours; a problem is logged and never stops the app.
//
// v2.2.5: a drop's folders follow its name (followDropNames, below).
const { pool } = require('../db');
const cloud = require('./aiCloud');
const dc = require('./dropCreatives');
const store = require('./dropboxStore');
const { deriveProductCode, isAdExcludedCategory } = require('./apparelmagic');
const { fetchAmData } = require('./planningData');
const dbx = require('./dropbox');

const FIRST_RUN_MS = 2 * 60 * 1000;
const EVERY_MS = 6 * 60 * 60 * 1000;

// Drops whose launch is today or later (Sydney), the same test the placeholders use.
async function upcomingDrops() {
  return (await pool.query(
    `SELECT id FROM drops WHERE launch_date IS NULL OR launch_date >= (now() AT TIME ZONE 'Australia/Sydney')::date ORDER BY launch_date NULLS LAST, id`
  )).rows.map((r) => r.id);
}

// The drop's product codes as the drop page shows them (accessories left out when ApparelMagic says what they are).
async function productCodes(dropId) {
  const am = await fetchAmData();
  const styles = (await pool.query('SELECT style_code FROM styles WHERE drop_id = $1 ORDER BY style_code', [dropId])).rows
    .filter((s) => !am.amDetails || !isAdExcludedCategory(am.amDetails.get(s.style_code)));
  return [...new Set(styles.map((s) => deriveProductCode(s.style_code)))];
}

// Every folder one drop needs. Makes the product plans and the Overall Drop Creative placeholders first, so a product nobody has opened yet still gets its folders.
async function dropFolderList(dropId, base) {
  const { generateOrTopUpPlan } = require('../routes/dropProductPlans');
  const aiCloudRoutes = require('../routes/aiCloud');
  const dropCreativeRoutes = require('../routes/dropCreatives');
  const codes = await productCodes(dropId);
  for (const code of codes) {
    try {
      await generateOrTopUpPlan(dropId, code);
    } catch (err) {
      console.error(`Dropbox folders: could not plan ${code} on drop ${dropId}:`, err.message);
    }
  }
  await dropCreativeRoutes.addPlaceholders(dropId, null);
  const drop = await folderFor(dropId);
  const names = await aiCloudRoutes.productNames(dropId);
  const rows = (await pool.query(
    `SELECT p.product_code, ca.concept_name
       FROM drop_product_plans p
       JOIN drop_product_plan_slots s ON s.plan_id = p.id
       JOIN creative_assets ca ON ca.id = s.fulfilled_by_asset_id
      WHERE p.drop_id = $1 AND ca.format = 'video' AND ca.archived_at IS NULL AND ca.concept_dev_status <> 'killed'
      ORDER BY p.product_code, s.slot_rank`, [dropId]
  )).rows;
  const byProduct = new Map();
  rows.forEach((r) => {
    const name = names.get(r.product_code) || r.product_code;
    if (!byProduct.has(name)) byProduct.set(name, []);
    byProduct.get(name).push(r.concept_name);
  });
  const paths = cloud.dropFolderPaths(base, drop, [...byProduct].map(([name, concepts]) => ({ name, concepts })));
  // v2.2.5: a drop with one product gets no WHOLE DROP folders ahead of time (WNDRR took them out of OZ OPEN CAPSULE, REAPER PANEL
  // TRACKSHORT and TAILGATE FEST on 7 Dec). They're still made when someone presses Make ads on one of its Overall Drop Creative concepts.
  // v2.3.7: and a drop with one product has no Overall Drop Creative at all now (lib/dropConcepts.js), so that's where it stays.
  if (codes.length > 1) {
    const whole = (await pool.query(`SELECT concept_name FROM drop_creatives WHERE drop_id = $1 AND format = 'video' ORDER BY sort_order, id`, [dropId])).rows;
    whole.forEach((c) => { const f = dc.folders(base, drop, c.concept_name, cloud.FOLDERS); paths.push(f.footage, f.out); });
  }
  const seen = new Map();
  paths.forEach((p) => { if (!seen.has(p.toLowerCase())) seen.set(p.toLowerCase(), p); });
  return { drop, paths: [...seen.values()].sort() };
}

// ---------- v2.2.5: a drop's folders follow its name ----------
// WNDRR, 7 Dec 2026: the team renamed the drop folders in 1. FOOTAGE IN to match Upcoming Drops ("i fixed up the folder names …
// can you match ADS OUT to it"). Until then a drop's folder name was fixed the first time it was used, so the app kept making the
// old ones. Now an upcoming drop's folders carry the name Upcoming Drops shows (an unnamed drop's number moves when another drop in
// its month is named, added, deleted or re-dated). When that name changes, for 1. FOOTAGE IN and for 2. ADS OUT:
//   * the drop's folder is whichever of the old and new folders holds more of its products' folders; when that's the old one it
//     is moved to the new name (all moving folders step aside first, so drops can swap or shift names),
//   * a folder is never moved on top of one that stays (another drop's, or one a person made): that side is left where it is,
//   * the drop's AI ads jobs (footage, songs, where the ads are) are pointed at the new folder, so made ads still play and send.
// The drop takes its new name once its footage folder is sorted. Drops that have launched keep their folders. Nothing is deleted.
const FOLLOW_LOCK = 815008;
const SIDES = ['footageIn', 'out'];
const folderKey = (name) => cloud.upperName(name).toLowerCase(); // how two drop folder names compare (Dropbox ignores case)

// Every drop with the folder name it should have now.
async function dropsWithNames(db) {
  const { computeDropDisplayNames } = require('../routes/drops');
  const all = (await db.query(
    `SELECT id, name, launch_date, dropbox_folder,
            (launch_date IS NULL OR launch_date >= (now() AT TIME ZONE 'Australia/Sydney')::date) AS upcoming
       FROM drops ORDER BY id`
  )).rows;
  const shown = computeDropDisplayNames(all);
  return all.map((d) => ({ ...d, wanted: dbx.safeName(d.name || shown.get(d.id), 120) || `Drop ${d.id}` }));
}

// The upcoming drops whose folder name is out of date. `clash`: another drop already has (or wants) that name, so it's left alone.
function renamesDue(all) {
  const changed = all.filter((d) => d.upcoming && d.dropbox_folder && folderKey(d.dropbox_folder) !== folderKey(d.wanted));
  const moving = new Set(changed.map((d) => d.id));
  const staying = new Set(all.filter((d) => d.dropbox_folder && !moving.has(d.id)).map((d) => folderKey(d.dropbox_folder)));
  const wantedBy = new Map();
  changed.forEach((d) => wantedBy.set(folderKey(d.wanted), (wantedBy.get(folderKey(d.wanted)) || 0) + 1));
  return changed.map((d) => ({ ...d, clash: staying.has(folderKey(d.wanted)) || wantedBy.get(folderKey(d.wanted)) > 1 }));
}

// moves: [{ id, from, to, mine }] (mine: the drop's folder is `from`); existing: lower-cased paths that are there.
// The moves that can go ahead: a move onto a folder that's there only when that folder is moving away too.
function feasibleMoves(moves, existing) {
  let ok = moves.filter((m) => m.mine);
  for (;;) {
    const leaving = new Set(ok.map((m) => m.from.toLowerCase()));
    const next = ok.filter((m) => !existing.has(m.to.toLowerCase()) || leaving.has(m.to.toLowerCase()));
    if (next.length === ok.length) return next;
    ok = next;
  }
}

const notFound = (err) => err && err.status === 409 && /not_found/.test(String(err.summary || err.message));

// How many of the drop's product folders `folder` holds, or null when there's no such folder.
async function holds(client, folder, products) {
  let entries;
  try {
    entries = await client.listFolder(folder);
  } catch (err) {
    if (notFound(err)) return null;
    throw err;
  }
  return entries.filter((e) => e['.tag'] === 'folder' && products.has(cloud.upperName(e.name))).length;
}

// Points one drop's AI ads jobs at its new folders. A side that moved is followed; on a side the app didn't move, a path is
// followed when the new place is there (or neither is: where the ads will go), so a folder someone renamed by hand is found.
async function followJobPaths(db, client, swaps, dropId) {
  if (!swaps.length) return 0;
  const jobs = (await db.query(`SELECT id, brief FROM ai_builder_jobs WHERE drop_id = $1 AND runner = 'cloud'`, [dropId])).rows;
  let updated = 0;
  for (const job of jobs) {
    const c = job.brief && job.brief.cloud;
    if (!c) continue;
    let touched = false;
    const follow = async (p) => {
      if (typeof p !== 'string') return p;
      const s = swaps.find((x) => dbx.isInside(p, x.from));
      if (!s) return p;
      const q = s.to + p.slice(s.from.length);
      if (s.moved || (await client.getMetadata(q)) || !(await client.getMetadata(p))) { touched = true; return q; }
      return p;
    };
    c.footage_path = await follow(c.footage_path);
    c.output_root = await follow(c.output_root);
    if (Array.isArray(c.music_paths)) {
      const list = [];
      for (const m of c.music_paths) list.push(await follow(m));
      c.music_paths = list;
    }
    if (touched) {
      await db.query('UPDATE ai_builder_jobs SET brief = $2 WHERE id = $1', [job.id, JSON.stringify(job.brief)]);
      updated += 1;
    }
  }
  return updated;
}

// The work, with everything passed in (tests use a folder on disk). productsOf(dropId) -> the drop's product names.
async function followNames({ db, client, base, productsOf }) {
  const due = renamesDue(await dropsWithNames(db));
  const report = [];
  due.filter((d) => d.clash).forEach((d) => report.push({ id: d.id, from: d.dropbox_folder, to: d.wanted, kept: 'another drop has that name' }));
  const go = due.filter((d) => !d.clash);
  if (!go.length) return report;
  const products = new Map();
  for (const d of go) products.set(d.id, new Set([...(await productsOf(d.id))].map((n) => cloud.upperName(n))));
  const how = new Map(go.map((d) => [d.id, {}]));
  for (const side of SIDES) {
    const root = dbx.joinPath(base, cloud.FOLDERS[side]);
    const existing = new Set();
    const plans = [];
    for (const d of go) {
      const from = dbx.joinPath(root, cloud.upperName(d.dropbox_folder));
      const to = dbx.joinPath(root, cloud.upperName(d.wanted));
      const a = await holds(client, from, products.get(d.id));
      const b = await holds(client, to, products.get(d.id));
      if (a !== null) existing.add(from.toLowerCase());
      if (b !== null) existing.add(to.toLowerCase());
      plans.push({ id: d.id, from, to, mine: a !== null && (b === null || a > b) });
    }
    const ok = feasibleMoves(plans, existing);
    const step = (m) => dbx.joinPath(root, `.moving drop ${m.id}`);
    const parked = [];
    for (const m of ok) {
      try {
        await client.move(m.from, step(m));
        parked.push(m);
      } catch (err) {
        how.get(m.id)[side] = `left (${err.message})`;
      }
    }
    for (const m of parked) {
      try {
        await client.move(step(m), m.to);
        how.get(m.id)[side] = 'moved';
      } catch (err) {
        await client.move(step(m), m.from).catch(() => {});
        how.get(m.id)[side] = `left (${err.message})`;
      }
    }
    plans.filter((m) => !how.get(m.id)[side]).forEach((m) => { how.get(m.id)[side] = m.mine ? 'left (a folder with the new name is in the way)' : 'already there'; });
  }
  for (const d of go) {
    const h = how.get(d.id);
    if (/^left/.test(h.footageIn)) { report.push({ id: d.id, from: d.dropbox_folder, to: d.wanted, kept: `footage folder ${h.footageIn}`, ads: h.out }); continue; }
    const swaps = SIDES.filter((side) => !/^left/.test(h[side])).map((side) => {
      const root = dbx.joinPath(base, cloud.FOLDERS[side]);
      return { from: dbx.joinPath(root, cloud.upperName(d.dropbox_folder)), to: dbx.joinPath(root, cloud.upperName(d.wanted)), moved: h[side] === 'moved' };
    });
    await db.query('UPDATE drops SET dropbox_folder = $2 WHERE id = $1 AND dropbox_folder = $3', [d.id, d.wanted, d.dropbox_folder]);
    const jobs = await followJobPaths(db, client, swaps, d.id);
    report.push({ id: d.id, from: d.dropbox_folder, to: d.wanted, footage: h.footageIn, ads: h.out, jobs });
  }
  return report;
}

// Brings every upcoming drop's folders up to its name. Quick when nothing has changed (one query); one at a time across the app.
async function followDropNames() {
  if (!renamesDue(await dropsWithNames(pool)).length) return []; // the usual case: no lock, no connection held
  const db = await pool.connect();
  try {
    await db.query('SELECT pg_advisory_lock($1)', [FOLLOW_LOCK]);
    if (!renamesDue(await dropsWithNames(db)).length) return [];
    let conn;
    try {
      conn = await store.connected();
    } catch (err) {
      return [{ kept: `Dropbox isn't ready (${err.message})` }];
    }
    const aiCloudRoutes = require('../routes/aiCloud');
    const report = await followNames({
      db, client: conn.client, base: conn.base,
      productsOf: async (dropId) => (await aiCloudRoutes.productNames(dropId, db)).values(),
    });
    report.forEach((r) => console.log('Drop folders (v2.2.5):', JSON.stringify(r)));
    return report;
  } finally {
    await db.query('SELECT pg_advisory_unlock($1)', [FOLLOW_LOCK]).catch(() => {});
    db.release();
  }
}

// The drop's folder name for its AI ads (the same in both places), for the page and the ads makers. An upcoming drop whose
// name has changed has its folders brought up to date first. The first time, it's the name Upcoming Drops shows.
async function folderFor(dropId) {
  try {
    await followDropNames();
  } catch (err) {
    console.error('Drop folders: could not follow the drop names:', err.message);
  }
  const all = await dropsWithNames(pool);
  const d = all.find((x) => x.id === Number(dropId));
  if (!d) throw Object.assign(new Error("That drop isn't there any more."), { status: 404 });
  if (d.dropbox_folder) return d.dropbox_folder;
  await pool.query('UPDATE drops SET dropbox_folder = $2 WHERE id = $1 AND dropbox_folder IS NULL', [d.id, d.wanted]);
  return (await pool.query('SELECT dropbox_folder FROM drops WHERE id = $1', [d.id])).rows[0].dropbox_folder || d.wanted;
}

let running = false;
async function prepareAll() {
  if (running) return { skipped: 'already running' };
  running = true;
  try {
    let conn;
    try {
      conn = await store.connected();
    } catch (err) {
      console.log(`Dropbox folders: not made (${err.message})`);
      return { skipped: err.message };
    }
    try {
      await followDropNames();
    } catch (err) {
      console.error('Drop folders: could not follow the drop names:', err.message);
    }
    const out = [];
    for (const dropId of await upcomingDrops()) {
      try {
        const { drop, paths } = await dropFolderList(dropId, conn.base);
        const { created } = await conn.client.createFolders(paths);
        console.log(`Dropbox folders ready for ${drop}: ${paths.length} folders, ${created} new`);
        out.push({ drop_id: dropId, drop, folders: paths.length, created });
      } catch (err) {
        console.error(`Dropbox folders: drop ${dropId} failed:`, err.message);
        out.push({ drop_id: dropId, error: err.message });
      }
    }
    return { drops: out };
  } finally {
    running = false;
  }
}

function startScheduler() {
  if (process.env.DROP_FOLDERS === 'off') return;
  const run = () => prepareAll().catch((err) => console.error('Dropbox folders failed:', err));
  setTimeout(run, FIRST_RUN_MS).unref();
  setInterval(run, EVERY_MS).unref();
}

module.exports = {
  prepareAll, dropFolderList, upcomingDrops, productCodes, startScheduler,
  followDropNames, followNames, folderFor, renamesDue, feasibleMoves, dropsWithNames,
};
