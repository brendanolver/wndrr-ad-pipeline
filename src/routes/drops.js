const express = require('express');
const { pool } = require('../db');
const { buildCoverage } = require('../lib/coverage');
const { fetchAmData, fetchMetaAdsData, getRules, getCompletedAssetCounts } = require('../lib/planningData');
const { isAdExcludedCategory } = require('../lib/apparelmagic');
const dropConcepts = require('../lib/dropConcepts');

const router = express.Router();

// The team doesn't run ads for Accessories, so they're excluded from
// Upcoming/Past Drops entirely (same rule + shared helper as Core
// Creative Testing) -- both from the coverage grid (so an Accessories
// style already attached to a drop never shows as a product card) and
// from suggestions (so a launch-date cluster never pulls Accessories
// styles into a new drop in the first place).
function excludeAdExcludedStyles(styleRows, amDetails) {
  if (!amDetails) return styleRows;
  return styleRows.filter((s) => !isAdExcludedCategory(amDetails.get(s.style_code)));
}

// v2.3.2 (WNDRR, 7 Dec 2026): a drop's Creatives total (the drop card's "0/29", the drop page's Creatives) counts its Overall Drop
// Creative too: each of those concepts is one more required, done once its "Uploaded to Meta" is ticked (stage 'uploaded'), the
// same as a product's creatives count once uploaded. And a product with more creatives than it needs only counts up to what it
// needs, so one busy product can't make the drop look done while another has none. The coloured dots stay one per product.
function summarize(coverage, whole) {
  const green = coverage.filter((c) => c.status === 'green').length;
  const amber = coverage.filter((c) => c.status === 'amber').length;
  const red = coverage.filter((c) => c.status === 'red').length;
  const productCovered = coverage.reduce((sum, c) => sum + (c.creative_target != null ? Math.min(c.current_coverage, c.creative_target) : c.current_coverage), 0);
  const productTarget = coverage.reduce((sum, c) => sum + (c.creative_target || 0), 0);
  // v2.3.7: a drop with one product has no Overall Drop Creative (lib/dropConcepts.js shown()), so its concepts don't count, unless work on one has started
  const counted = whole && dropConcepts.shown(coverage.length, whole.started || 0);
  const wholeDone = (counted && whole.uploaded) || 0;
  const wholeTotal = (counted && whole.total) || 0;
  const totalCovered = productCovered + wholeDone;
  const totalTarget = productTarget + wholeTotal;
  const overallPct = totalTarget > 0 ? Math.round((totalCovered / totalTarget) * 100) : null;
  const styleCount = coverage.reduce((sum, c) => sum + c.styles.length, 0);
  return { productCount: coverage.length, styleCount, green, amber, red, totalCovered, totalTarget, overallPct, productCovered, productTarget, wholeDone, wholeTotal };
}

// Each drop's Overall Drop Creative: how many concepts, how many are uploaded to Meta, and (v2.3.7) on how many work has started.
// Map<drop_id, { total, uploaded, started }>.
async function wholeDropCounts(dropIds) {
  if (!dropIds.length) return new Map();
  const r = await pool.query(
    `SELECT c.drop_id, count(*)::int AS total, count(*) FILTER (WHERE c.stage = 'uploaded')::int AS uploaded,
            count(*) FILTER (WHERE ${dropConcepts.startedSql('c')})::int AS started
       FROM drop_creatives c WHERE c.drop_id = ANY($1::int[]) GROUP BY c.drop_id`, [dropIds]);
  return new Map(r.rows.map((x) => [x.drop_id, x]));
}

// A generic-only "Untitled" card is a bad landing-page result on its own
// (see Issue 2) -- but the fix must stay purely a DISPLAY fallback: drops.name
// itself is never written here, so a real custom name a user sets later is
// never at risk of being seen as "already set" from a fallback string, and
// the fallback recomputes live as more drops land in the same month rather
// than freezing at generation time. Deterministic from data the drop
// already carries (its launch month + its position among that month's
// other still-unnamed drops) -- no randomness, no invented list.
function computeDropDisplayNames(allDropRows) {
  const unnamedByMonth = new Map(); // 'YYYY-MM' -> [{id, launch_date}]
  for (const d of allDropRows) {
    if (d.name) continue;
    const key = new Date(d.launch_date).toISOString().slice(0, 7);
    if (!unnamedByMonth.has(key)) unnamedByMonth.set(key, []);
    unnamedByMonth.get(key).push(d);
  }
  const displayNames = new Map();
  for (const list of unnamedByMonth.values()) {
    list.sort((a, b) => new Date(a.launch_date) - new Date(b.launch_date) || a.id - b.id);
    const monthName = new Date(list[0].launch_date).toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' });
    list.forEach((d, i) => displayNames.set(d.id, `${monthName} Drop ${i + 1}`));
  }
  return displayNames;
}

function sortByUrgency(coverage) {
  return [...coverage].sort((a, b) => {
    const gapDiff = (b.creative_gap ?? -1) - (a.creative_gap ?? -1);
    if (gapDiff !== 0) return gapDiff;
    return (b.soh ?? -1) - (a.soh ?? -1);
  });
}

router.get('/', async (req, res, next) => {
  try {
    const [dropsResult, stylesResult, rules, am, metaAdsData] = await Promise.all([
      pool.query('SELECT * FROM drops ORDER BY launch_date ASC'),
      pool.query('SELECT * FROM styles WHERE drop_id IS NOT NULL'),
      getRules(),
      fetchAmData(),
      fetchMetaAdsData(),
    ]);

    const stylesByDrop = new Map();
    for (const style of stylesResult.rows) {
      if (!stylesByDrop.has(style.drop_id)) stylesByDrop.set(style.drop_id, []);
      stylesByDrop.get(style.drop_id).push(style);
    }

    const [assetCounts, wholeCounts] = await Promise.all([
      getCompletedAssetCounts(stylesResult.rows.map((s) => s.id)),
      wholeDropCounts(dropsResult.rows.map((d) => d.id)),
    ]);
    const displayNames = computeDropDisplayNames(dropsResult.rows);

    const drops = dropsResult.rows.map((drop) => {
      const styleRows = excludeAdExcludedStyles(stylesByDrop.get(drop.id) || [], am.amDetails);
      const coverage = sortByUrgency(
        buildCoverage(styleRows, { assetCounts, amStock: am.amStock, amOnOrder: am.amOnOrder, amDetails: am.amDetails, amSizeRanges: am.amSizeRanges, rules, liveMetaCounts: metaAdsData.metaLiveCounts })
      );
      const daysUntilLaunch = Math.ceil((new Date(drop.launch_date) - new Date()) / 86400000);
      return {
        ...drop,
        display_name: drop.name || displayNames.get(drop.id) || null,
        days_until_launch: daysUntilLaunch,
        summary: summarize(coverage, wholeCounts.get(drop.id)),
        most_urgent: coverage.slice(0, 3),
        // Lean per-product projection (code/name/first image) for the
        // Upcoming Drops landing page's product list -- coverage itself is
        // already computed above for summary/most_urgent, this just also
        // exposes it product-by-product instead of discarding it. Not the
        // full coverage object (stock/creative-target detail) since the
        // landing page only needs enough to identify each product; that
        // fuller detail still comes from GET /drops/:id when a drop is opened.
        products: coverage.map((c) => ({
          product_code: c.product_code,
          product_name: c.product_name,
          image_url: c.images[0] || null,
        })),
      };
    });

    res.json({
      drops,
      apparelmagic: { configured: am.amConfigured, error: am.amError },
      meta_ads: { configured: metaAdsData.metaAdsConfigured, error: metaAdsData.metaAdsError, unmapped: metaAdsData.metaAdsUnmapped },
    });
  } catch (err) {
    next(err);
  }
});

// Suggested drops: cluster ApparelMagic styles by shared launch date
// (mid_code), so the team doesn't have to manually notice "these 12 styles
// all land the same week" -- ApparelMagic has no drop-grouping field of its
// own, so this is inference from a shared date, not a real AM entity.
router.get('/suggestions', async (req, res, next) => {
  try {
    const days = Number.parseInt(req.query.days, 10) || 120;
    // pastDays lets callers also surface already-launched styles (e.g. the
    // Planning page's Past Drops window) that never got a Drop created for
    // them -- without this, a style whose launch date came and went before
    // anyone clicked "+ New Drop" would never appear anywhere.
    const pastDays = Number.parseInt(req.query.pastDays, 10) || 0;
    const am = await fetchAmData();
    if (!am.amConfigured) {
      return res.json({ suggestions: [], apparelmagic: { configured: false, error: null } });
    }
    if (am.amError) {
      return res.json({ suggestions: [], apparelmagic: { configured: true, error: am.amError } });
    }

    const existingResult = await pool.query('SELECT style_code, drop_id FROM styles');
    const alreadyPlanned = new Set(existingResult.rows.filter((r) => r.drop_id != null).map((r) => r.style_code));

    const today = new Date(); today.setHours(0, 0, 0, 0);
    const windowStart = new Date(today); windowStart.setDate(windowStart.getDate() - pastDays);
    const horizon = new Date(today); horizon.setDate(horizon.getDate() + days);

    const groups = new Map(); // ISO date string -> styles[]
    for (const [styleCode, details] of am.amDetails.entries()) {
      if (!details.launchDate) continue;
      if (details.launchDate < windowStart || details.launchDate > horizon) continue;
      if (alreadyPlanned.has(styleCode)) continue;
      if (isAdExcludedCategory(details)) continue;

      const key = details.launchDate.toISOString().slice(0, 10);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({
        style_code: styleCode,
        product_name: details.productName || styleCode,
        image_url: details.imageUrl,
        is_core: details.isCore,
      });
    }

    const suggestions = [...groups.entries()]
      .map(([launch_date, styles]) => ({ launch_date, styles: styles.sort((a, b) => a.style_code.localeCompare(b.style_code)) }))
      .sort((a, b) => a.launch_date.localeCompare(b.launch_date));

    res.json({ suggestions, apparelmagic: { configured: true, error: null } });
  } catch (err) {
    next(err);
  }
});

// Create a Drop from a suggestion cluster (or any manual style list) in one
// step: creates any styles that don't exist locally yet (name + tier seeded
// from ApparelMagic's product name / CORE group), and assigns all of them to
// the new drop. name is optional -- a NULL name displays as "Untitled" until
// someone edits it (see the auto-create-from-launch-dates flow on the
// Planning page, which calls this with no name at all).
//
// Idempotent per launch_date: reuses an existing drop for that exact date
// rather than creating a duplicate, and never overwrites an already-set
// name. This is what makes it safe to call repeatedly (e.g. once per
// Planning page load) without piling up duplicate drops for the same date.
// v2.3.6: a drop's optional sub-heading ("Summer Del. 2.1"): trimmed, blank = none, at most 120 characters.
function cleanSubheading(v) {
  const t = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, 120) : null;
}
const has = (body, key) => Object.prototype.hasOwnProperty.call(body || {}, key);

router.post('/from-suggestion', async (req, res, next) => {
  const client = await pool.connect();
  try {
    const { name, launch_date, notes, styles, subheading } = req.body || {};
    if (!launch_date) return res.status(400).json({ error: 'launch_date is required' });
    if (!Array.isArray(styles) || !styles.length) return res.status(400).json({ error: 'styles is required' });

    await client.query('BEGIN');

    const existingDrop = await client.query('SELECT * FROM drops WHERE launch_date = $1 FOR UPDATE', [launch_date]);
    let drop;
    if (existingDrop.rows.length) {
      drop = existingDrop.rows[0];
      if (name && name.trim() && !drop.name) {
        const renamed = await client.query(
          'UPDATE drops SET name = $1, updated_at = now() WHERE id = $2 RETURNING *',
          [name.trim(), drop.id]
        );
        drop = renamed.rows[0];
      }
      if (cleanSubheading(subheading) && !drop.subheading) {
        drop = (await client.query('UPDATE drops SET subheading = $1, updated_at = now() WHERE id = $2 RETURNING *', [cleanSubheading(subheading), drop.id])).rows[0];
      }
    } else {
      const dropResult = await client.query(
        `INSERT INTO drops (name, launch_date, notes, subheading) VALUES ($1, $2, $3, $4) RETURNING *`,
        [name && name.trim() ? name.trim() : null, launch_date, notes || null, cleanSubheading(subheading)]
      );
      drop = dropResult.rows[0];
    }

    for (const s of styles) {
      if (!s.style_code) continue;
      const existing = await client.query('SELECT id FROM styles WHERE style_code = $1', [s.style_code]);
      if (existing.rows.length) {
        await client.query('UPDATE styles SET drop_id = $1, updated_at = now() WHERE id = $2', [drop.id, existing.rows[0].id]);
      } else {
        await client.query(
          `INSERT INTO styles (style_code, name, tier, drop_id) VALUES ($1, $2, $3, $4)`,
          [s.style_code, s.product_name || s.style_code, s.is_core ? 'core_proven' : 'new_drop', drop.id]
        );
      }
    }

    await client.query('COMMIT');
    res.status(201).json(drop);
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
});

router.post('/', async (req, res, next) => {
  try {
    const { name, launch_date, notes, subheading } = req.body || {};
    if (!launch_date) return res.status(400).json({ error: 'launch_date is required' });

    const result = await pool.query(
      `INSERT INTO drops (name, launch_date, notes, subheading) VALUES ($1, $2, $3, $4) RETURNING *`,
      [name && name.trim() ? name.trim() : null, launch_date, notes || null, cleanSubheading(subheading)]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'A drop with that name already exists' });
    next(err);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const dropResult = await pool.query('SELECT * FROM drops WHERE id = $1', [req.params.id]);
    if (dropResult.rows.length === 0) return res.status(404).json({ error: 'Drop not found' });
    const drop = dropResult.rows[0];

    const [stylesResult, rules, am, metaAdsData] = await Promise.all([
      pool.query('SELECT * FROM styles WHERE drop_id = $1 ORDER BY style_code ASC', [drop.id]),
      getRules(),
      fetchAmData(),
      fetchMetaAdsData(),
    ]);
    const [assetCounts, wholeCounts] = await Promise.all([
      getCompletedAssetCounts(stylesResult.rows.map((s) => s.id)),
      wholeDropCounts([drop.id]),
    ]);
    const styleRows = excludeAdExcludedStyles(stylesResult.rows, am.amDetails);
    const coverage = sortByUrgency(
      buildCoverage(styleRows, { assetCounts, amStock: am.amStock, amOnOrder: am.amOnOrder, amDetails: am.amDetails, amSizeRanges: am.amSizeRanges, rules, liveMetaCounts: metaAdsData.metaLiveCounts })
    );
    const daysUntilLaunch = Math.ceil((new Date(drop.launch_date) - new Date()) / 86400000);

    // Same month-position numbering as the landing list (GET /) -- needs
    // every OTHER unnamed drop's id/launch_date too, so this one drop's
    // fallback lands on the same number it shows on the landing page.
    const allDropsResult = await pool.query('SELECT id, name, launch_date FROM drops');
    const displayNames = computeDropDisplayNames(allDropsResult.rows);

    res.json({
      ...drop,
      display_name: drop.name || displayNames.get(drop.id) || null,
      days_until_launch: daysUntilLaunch,
      summary: summarize(coverage, wholeCounts.get(drop.id)),
      coverage,
      apparelmagic: { configured: am.amConfigured, error: am.amError },
      meta_ads: { configured: metaAdsData.metaAdsConfigured, error: metaAdsData.metaAdsError, unmapped: metaAdsData.metaAdsUnmapped },
    });
  } catch (err) {
    next(err);
  }
});

router.put('/:id', async (req, res, next) => {
  try {
    const { name, launch_date, notes, subheading } = req.body || {};
    // Distinguish "name not sent" (keep existing) from "name explicitly
    // sent, even as blank" (revert to Untitled) -- inline rename on the
    // Planning page needs to be able to clear a name back to blank, which
    // a plain COALESCE(name, existing) can never do.
    const nameProvided = has(req.body, 'name');
    const nextName = nameProvided ? (name && name.trim() ? name.trim() : null) : null;
    // v2.3.6: notes and the sub-heading change only when they're sent (renaming a drop on its card sends just the name, and
    // used to wipe its notes); sent blank = cleared.
    const result = await pool.query(
      `UPDATE drops SET
         name = CASE WHEN $1 THEN $2 ELSE name END,
         launch_date = COALESCE($3, launch_date),
         notes = CASE WHEN $6 THEN $4 ELSE notes END,
         subheading = CASE WHEN $7 THEN $8 ELSE subheading END,
         updated_at = now()
       WHERE id = $5 RETURNING *`,
      [nameProvided, nextName, launch_date || null, notes || null, req.params.id, has(req.body, 'notes'), has(req.body, 'subheading'), cleanSubheading(subheading)]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Drop not found' });
    res.json(result.rows[0]);
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'A drop with that name already exists' });
    next(err);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const result = await pool.query('DELETE FROM drops WHERE id = $1 RETURNING id', [req.params.id]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Drop not found' });
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

module.exports = router;
module.exports.computeDropDisplayNames = computeDropDisplayNames;
module.exports.summarize = summarize;
module.exports.cleanSubheading = cleanSubheading;
