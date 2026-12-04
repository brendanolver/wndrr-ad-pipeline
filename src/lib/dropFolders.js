// v2.1.6: every upcoming drop's Dropbox folders, made ahead of time (WNDRR, 5 Dec 2026: ready for the team to put raw footage in).
// For each drop that hasn't launched yet:
//   * every product's concept plan is made first (the same top-up the product page does when it's opened), then
//   * AI ADS BUILDER/1. FOOTAGE IN/<DROP>/<PRODUCT>/<CONCEPT> and the same under 2. ADS OUT, for each video concept, and
//   * <DROP>/WHOLE DROP/<CONCEPT> (both places) for each Overall Drop Creative video concept.
// Still images get no folder (the video maker only makes videos). Folders already there are left alone (Dropbox's batch create
// skips them); nothing is ever moved, renamed or deleted. Runs a little after start-up and then every 6 hours; a problem is
// logged and never stops the app.
const { pool } = require('../db');
const cloud = require('./aiCloud');
const dc = require('./dropCreatives');
const store = require('./dropboxStore');
const { deriveProductCode, isAdExcludedCategory } = require('./apparelmagic');
const { fetchAmData } = require('./planningData');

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
  for (const code of await productCodes(dropId)) {
    try {
      await generateOrTopUpPlan(dropId, code);
    } catch (err) {
      console.error(`Dropbox folders: could not plan ${code} on drop ${dropId}:`, err.message);
    }
  }
  await dropCreativeRoutes.addPlaceholders(dropId, null);
  const drop = await aiCloudRoutes.dropName(dropId);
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
  const whole = (await pool.query(`SELECT concept_name FROM drop_creatives WHERE drop_id = $1 AND format = 'video' ORDER BY sort_order, id`, [dropId])).rows;
  whole.forEach((c) => { const f = dc.folders(base, drop, c.concept_name, cloud.FOLDERS); paths.push(f.footage, f.out); });
  const seen = new Map();
  paths.forEach((p) => { if (!seen.has(p.toLowerCase())) seen.set(p.toLowerCase(), p); });
  return { drop, paths: [...seen.values()].sort() };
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

module.exports = { prepareAll, dropFolderList, upcomingDrops, startScheduler };
