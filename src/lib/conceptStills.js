// v3.1.0 (WNDRR, 29 Dec 2026: "need to be able to upload the still here and post it straight to meta like the other ones"): the still images
// uploaded on a static concept's own row, a product concept (creative_assets) or an Overall Drop Creative one (drop_creatives), and where
// each is up to in Meta. They're kept in meta_uploads (from_concept) and go to Meta through the same check window and queue as everything
// else (routes/metaUpload.js, mounted a second time at /api/concept-stills for just these).
const vocab = require('./metaMatchingVocab');

const COLUMNS = `id, creative_asset_id, drop_creative_id, file_name, (thumb IS NOT NULL) AS has_thumb, width, height, created_at,
  meta_status, meta_step, meta_error, meta_warnings, meta_ad_id, meta_ad_name, meta_adset_name`;

// The finished uploads for these concepts, oldest first. column: which kind of concept the ids are.
async function stillsOf(db, column, ids) {
  if (!['creative_asset_id', 'drop_creative_id'].includes(column)) throw new Error('Unknown kind of concept');
  const list = [...new Set((ids || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (!list.length) return [];
  return (await db.query(
    `SELECT ${COLUMNS} FROM meta_uploads
      WHERE ${column} = ANY($1::int[]) AND from_concept AND upload_status = 'ready' AND hidden_at IS NULL ORDER BY id`, [list]
  )).rows;
}
const forAssets = (db, ids) => stillsOf(db, 'creative_asset_id', ids);
const forDropCreatives = (db, ids) => stillsOf(db, 'drop_creative_id', ids);

const fail = (status, message) => Object.assign(new Error(message), { status });
const positive = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };

// The concept a still is being uploaded for, checked: it's there, and it's a still image. -> the meta_uploads columns that say what it's for.
async function target(db, body) {
  const wrongFormat = 'This concept is a video, so there is no still to upload for it.';
  const dropCreativeId = positive(body && body.drop_creative_id);
  if (dropCreativeId) {
    const c = (await db.query('SELECT id, drop_id, concept_name, format FROM drop_creatives WHERE id = $1', [dropCreativeId])).rows[0];
    if (!c) throw fail(404, "That concept isn't on the drop any more. Refresh the page.");
    if (c.format !== 'static') throw fail(400, wrongFormat);
    return { creative_asset_id: null, drop_creative_id: c.id, drop_id: c.drop_id, product_code: null, concept_name: c.concept_name };
  }
  const assetId = positive(body && body.creative_asset_id);
  const dropId = positive(body && body.drop_id);
  const productCode = String((body && body.product_code) || '').trim().slice(0, 64);
  if (!assetId || !dropId || !productCode) throw fail(400, 'Which concept is this still for?');
  const c = (await db.query(
    `SELECT ca.id, ca.concept_name, COALESCE(ca.format, s.default_format) AS format, p.drop_id, p.product_code
       FROM drop_product_plans p
       JOIN drop_product_plan_slots s ON s.plan_id = p.id
       JOIN creative_assets ca ON ca.id = s.fulfilled_by_asset_id
      WHERE ca.id = $1 AND p.drop_id = $2 AND upper(p.product_code) = upper($3) AND ca.archived_at IS NULL AND ca.concept_dev_status <> 'killed'
      LIMIT 1`, [assetId, dropId, productCode]
  )).rows[0];
  if (!c) throw fail(404, "That concept isn't on this product any more. Refresh the page.");
  if (c.format !== 'static') throw fail(400, wrongFormat);
  return { creative_asset_id: c.id, drop_creative_id: null, drop_id: c.drop_id, product_code: String(c.product_code).toUpperCase(), concept_name: c.concept_name };
}

// The concept as the ad names have it: the team's approved spelling, also for an older or shorter one ("Concrete Flat Lay").
async function approvedName(db, name) {
  try {
    const r = (await vocab.loadConceptResolver(db))(name);
    return r && r.name ? r.name : name;
  } catch (e) {
    return name;
  }
}

// The newest ad in Meta's list with this concept in its name's Concept slot ("…_Image_Single_*_RANGE LAYOUT_New Arrivals"), an image ad.
async function lastAdOf(db, conceptName) {
  const concept = String(conceptName || '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase();
  if (!concept) return null;
  const like = concept.replace(/[\\%_]/g, (c) => `\\${c}`);
  const rows = (await db.query(
    `SELECT meta_ad_id, ad_name FROM meta_ads WHERE ad_name ILIKE $1 ORDER BY created_time DESC NULLS LAST, id DESC LIMIT 1`,
    [`%\\_Image\\_%\\_${like}\\_%`]
  )).rows;
  return rows[0] || null;
}

module.exports = { stillsOf, forAssets, forDropCreatives, target, approvedName, lastAdOf };
