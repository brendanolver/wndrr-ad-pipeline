// v2.3.7 (WNDRR, 7 Dec 2026: "we need this to be put into settings also.. so if the order gets moved in settings, it needs to change
// the order as per that on show", and "if its an individual product, we don't need the overall drop creative").
//
// The Overall Drop Creative concepts are set in Settings › Creative Playbook › Overall Drop Creative (table drop_creative_concepts):
//   * order: every drop's Overall Drop Creative table is listed in the Settings order (a row added on one drop under a name that
//     isn't in Settings sits at the bottom), so moving one in Settings moves it on every drop;
//   * a drop with 2+ products gets the active ones the first time it's opened (routes/dropCreatives.js addPlaceholders);
//   * adding one (or making it Active again) adds it to every upcoming drop that already has its list;
//   * making one Inactive (or deleting it) takes it off upcoming drops where nothing has been done on it yet (still "planned" and no
//     AI ads asked for). Anything with work on it stays. Drops that have launched are never changed;
//   * a new example follows on upcoming drops where the concept has no example, or still has the one Settings gave it;
//   * a new name or Video / Static is used from then on (a drop's row keeps its name: it's the name of its Dropbox folder).
// A drop with one product doesn't show the section, and its concepts don't count in its totals, unless work on one has started (shown()).
const dc = require('./dropCreatives');
const exampleAds = require('./exampleAds');
const { autoAssignee, assignPeople } = require('./dropAssign');

const UPCOMING = "(d.launch_date IS NULL OR d.launch_date >= (now() AT TIME ZONE 'Australia/Sydney')::date)";
// Work has started on a drop's concept: a box ticked, or AI ads asked for.
const startedSql = (c) => `(${c}.stage <> 'planned' OR EXISTS (SELECT 1 FROM ai_builder_jobs j WHERE j.drop_creative_id = ${c}.id))`;
// The section (and its count in the drop's totals) is there for a drop with 2+ products, or once work on one of its concepts has started.
const shown = (productCount, started) => Number(productCount) > 1 || Number(started) > 0;
const nameKey = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();

const oneLine = (v, max) => {
  if (v == null) return null;
  const t = String(v).replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, max) : null;
};

// What Settings sent -> the columns to write (only the ones sent). The example is checked here: a link, or one of WNDRR's Meta ads by
// its name (stored as the ad's own name); anything else -> { status: 400 } with a plain message.
async function cleanConcept(db, body, { creating = false } = {}) {
  const b = body || {};
  const has = (k) => Object.prototype.hasOwnProperty.call(b, k);
  const bad = (message) => Object.assign(new Error(message), { status: 400 });
  const out = {};
  if (creating || has('name')) {
    out.name = oneLine(b.name, 255);
    if (!out.name) throw bad('Give it a name.');
  }
  if (creating || has('format')) {
    const f = b.format == null || b.format === '' ? 'video' : b.format;
    if (!dc.FORMATS.includes(f)) throw bad('Pick Video or Static.');
    out.format = f;
  }
  if (has('example')) {
    const ex = await exampleAds.resolveExample(db, b.example); // throws { status: 400 } for a name that isn't one of WNDRR's ads
    out.example = ex ? (ex.ad_name || ex.link) : null;
  }
  if (has('active')) {
    if (typeof b.active !== 'boolean') throw bad('Active must be ticked or not.');
    out.active = b.active;
  }
  return out;
}

// The same example as the one saved (spaces aside), so there's nothing to check or change.
const sameExample = (typed, saved) => (oneLine(typed, 2000) || null) === (oneLine(saved, 2000) || null);

// A Settings example -> what a drop's row stores ({ link, meta_ad_id }), or null. An ad that isn't in the app's Meta data -> null.
async function exampleFor(db, text) {
  const t = oneLine(text, 2000);
  if (!t) return null;
  if (exampleAds.isLink(t)) return { link: t, meta_ad_id: null };
  const ad = await exampleAds.findAd(db, t).catch(() => null);
  return ad ? { link: exampleAds.adsManagerLink(ad.meta_ad_id), meta_ad_id: ad.meta_ad_id } : null;
}

// Puts Settings concepts on one drop (after its other rows), assigned by WNDRR's rule (lib/dropAssign.js), with their examples.
async function addToDrop(db, dropId, concepts, userId) {
  if (!concepts.length) return 0;
  const people = await assignPeople(db);
  const examples = await Promise.all(concepts.map((k) => exampleFor(db, k.example)));
  await db.query(
    `INSERT INTO drop_creatives (drop_id, concept_name, format, assignee, sort_order, created_by_user_id, reference_link, reference_meta_ad_id, concept_id)
     SELECT $1, p.name, p.format, p.who, COALESCE((SELECT MAX(sort_order) FROM drop_creatives WHERE drop_id = $1), 0) + p.ord, $5, p.link, p.ad, p.kid
       FROM unnest($2::text[], $3::text[], $4::text[], $6::text[], $7::text[], $8::int[]) WITH ORDINALITY AS p(name, format, who, link, ad, kid, ord)`,
    [dropId, concepts.map((k) => k.name), concepts.map((k) => k.format), concepts.map((k) => autoAssignee({ concept_name: k.name, format: k.format }, people)), userId || null,
      examples.map((e) => (e ? e.link : null)), examples.map((e) => (e ? e.meta_ad_id : null)), concepts.map((k) => k.id)]
  );
  return concepts.length;
}

// The active Settings concepts a drop doesn't have yet (by the concept, or by the same name).
async function missingFor(db, dropId) {
  const rows = (await db.query('SELECT concept_id, concept_name FROM drop_creatives WHERE drop_id = $1', [dropId])).rows;
  const ids = new Set(rows.map((r) => r.concept_id).filter(Boolean));
  const names = new Set(rows.map((r) => nameKey(r.concept_name)));
  const concepts = (await db.query('SELECT * FROM drop_creative_concepts WHERE active ORDER BY rank, id')).rows;
  return concepts.filter((k) => !ids.has(k.id) && !names.has(nameKey(k.name)));
}

// One Settings concept onto every upcoming drop that already has its list (overall_creative_seeded) and doesn't have it. Returns how many drops.
async function addToUpcomingDrops(db, conceptId, userId) {
  const k = (await db.query('SELECT * FROM drop_creative_concepts WHERE id = $1 AND active', [conceptId])).rows[0];
  if (!k) return 0;
  const drops = (await db.query(
    `SELECT d.id FROM drops d
      WHERE d.overall_creative_seeded AND ${UPCOMING}
        AND NOT EXISTS (SELECT 1 FROM drop_creatives c WHERE c.drop_id = d.id AND (c.concept_id = $1 OR lower(btrim(c.concept_name)) = $2))
      ORDER BY d.id`, [k.id, nameKey(k.name)])).rows;
  for (const d of drops) await addToDrop(db, d.id, [k], userId);
  return drops.length;
}

// One Settings concept off upcoming drops where nothing has been done on it. Returns how many rows went.
async function removeUntouched(db, conceptId) {
  return (await db.query(
    `DELETE FROM drop_creatives c USING drops d
      WHERE d.id = c.drop_id AND ${UPCOMING} AND c.concept_id = $1 AND NOT ${startedSql('c')}`, [conceptId])).rowCount;
}

// A new Settings example onto upcoming drops' rows of that concept that have none, or still have the one Settings gave them (`before`).
async function followExample(db, conceptId, before, after) {
  return (await db.query(
    `UPDATE drop_creatives c SET reference_link = $2, reference_meta_ad_id = $3, updated_at = now()
       FROM drops d
      WHERE d.id = c.drop_id AND ${UPCOMING} AND c.concept_id = $1
        AND ((c.reference_link IS NULL AND c.reference_meta_ad_id IS NULL)
          OR ($4::text IS NOT NULL AND c.reference_meta_ad_id = $4::text)
          OR ($4::text IS NULL AND $5::text IS NOT NULL AND c.reference_meta_ad_id IS NULL AND c.reference_link = $5::text))`,
    [conceptId, after ? after.link : null, after ? after.meta_ad_id : null, before ? before.meta_ad_id : null, before ? before.link : null])).rowCount;
}

// Every order change rewrites the whole list's ranks 1..N (the same way Proven Winners does).
async function rewriteRanks(db, orderedIds) {
  for (let i = 0; i < orderedIds.length; i += 1) {
    await db.query('UPDATE drop_creative_concepts SET rank = $1, updated_at = now() WHERE id = $2 AND rank IS DISTINCT FROM $1', [i + 1, orderedIds[i]]);
  }
}

// Start-up, once: the fixed list (dc.PLACEHOLDERS) becomes the Settings list, and every drop's rows are linked to their Settings
// concept by name (so they're listed in the Settings order straight away). Nothing on any drop is added, removed or renamed.
const SEED_KEY = 'overall-drop-creative-settings-2026-12-07';
const SEED_LOCK = 815010;
async function seedOnce(pool, { placeholders = dc.PLACEHOLDERS } = {}) {
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [SEED_LOCK]);
    if ((await client.query('SELECT 1 FROM app_one_time_changes WHERE change_key = $1', [SEED_KEY])).rows.length) return { already: true };
    await client.query('BEGIN');
    try {
      let added = 0;
      if (!(await client.query('SELECT 1 FROM drop_creative_concepts LIMIT 1')).rows.length) {
        for (let i = 0; i < placeholders.length; i += 1) {
          const p = placeholders[i];
          await client.query('INSERT INTO drop_creative_concepts (name, format, example, rank) VALUES ($1, $2, $3, $4)', [p.concept_name, p.format, p.example || null, i + 1]);
          added += 1;
        }
      }
      const linked = (await client.query(
        `UPDATE drop_creatives c SET concept_id = k.id
           FROM drop_creative_concepts k
          WHERE c.concept_id IS NULL AND lower(btrim(c.concept_name)) = lower(btrim(k.name))`)).rowCount;
      await client.query('INSERT INTO app_one_time_changes (change_key) VALUES ($1) ON CONFLICT (change_key) DO NOTHING', [SEED_KEY]);
      await client.query('COMMIT');
      return { already: false, added, linked };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [SEED_LOCK]).catch(() => {});
    client.release();
  }
}

module.exports = {
  UPCOMING, SEED_KEY, startedSql, shown, nameKey, sameExample, cleanConcept, exampleFor, addToDrop, missingFor, addToUpcomingDrops, removeUntouched,
  followExample, rewriteRanks, seedOnce,
};
