// v3.2.9: the words on WNDRR's best-selling Meta ads, kept so the caption writer (lib/captionWriter.js) can learn from them
// (WNDRR, 30 Dec 2026: "FEEL LIKE IT ISNT READING … THE COPY IN THE LIVE ADS WE HAVE").
//
// Which ads sold comes from the results the app already keeps (meta_ad_insights_daily); only their words are read from Meta, read-only, 50 ads in one
// request. An ad's words don't change, so each is read once; after the first day that's usually one small request a day. It gives way to everything else
// that uses Meta (lib/metaRequestGuard.js) and stops with the automatic Meta refresh (META_AUTO_SYNC=off).
const metaAds = require('./metaAds');
const guard = require('./metaRequestGuard');
const autoSync = require('./metaAutoSync');

const DAYS = 240;
const MIN_SALES = 5;
const KEEP = 300;
const AT_ONCE = 50;
const DAY_MS = 24 * 60 * 60 * 1000;
const FIELDS = 'id,creative{object_story_spec{link_data{message,name},video_data{message,title}},asset_feed_spec{bodies,titles},body,title}';

function blocked() {
  if (!autoSync.enabled()) return 'automatic Meta refresh is off (META_AUTO_SYNC)';
  if (!metaAds.configured()) return 'Meta is not set up';
  const b = guard.lowPriorityBlock();
  return b ? b.text : null;
}

// pure: one ad from Meta → its words
function wordsOf(ad) {
  const c = (ad && ad.creative) || {}; const o = c.object_story_spec || {}; const v = o.video_data || {}; const l = o.link_data || {}; const f = c.asset_feed_spec || {};
  const first = (list) => (Array.isArray(list) && list[0] && list[0].text) || '';
  return { body: String(l.message || v.message || first(f.bodies) || c.body || '').trim(), headline: String(l.name || v.title || first(f.titles) || c.title || '').trim() };
}

// The creatives that made the most sales in the last months, with how many.
async function bestSellers(db) {
  return (await db.query(
    `SELECT m.meta_creative_id, max(m.meta_ad_id) AS meta_ad_id, max(m.ad_name) AS ad_name, sum(i.purchases)::int AS purchases
       FROM meta_ads m JOIN meta_ad_insights_daily i ON i.meta_ad_id = m.meta_ad_id
      WHERE i.insight_date > CURRENT_DATE - $1::int AND m.meta_creative_id IS NOT NULL
      GROUP BY m.meta_creative_id HAVING sum(i.purchases) >= $2 ORDER BY sum(i.purchases) DESC LIMIT $3`, [DAYS, MIN_SALES, KEEP])).rows;
}

async function refresh(db, { get = metaAds.metaGet, isBlocked = blocked } = {}) {
  const top = await bestSellers(db);
  if (!top.length) return { top: 0, read: 0 };
  const known = new Set((await db.query('SELECT meta_creative_id FROM live_ad_captions WHERE meta_creative_id = ANY($1)', [top.map((t) => t.meta_creative_id)])).rows.map((r) => r.meta_creative_id));
  // how many each has sold by now
  await db.query(
    `UPDATE live_ad_captions c SET purchases = t.n, updated_at = now() FROM unnest($1::text[], $2::int[]) AS t(id, n) WHERE c.meta_creative_id = t.id`,
    [top.map((t) => t.meta_creative_id), top.map((t) => t.purchases)]);
  await db.query('UPDATE live_ad_captions SET purchases = 0 WHERE NOT (meta_creative_id = ANY($1))', [top.map((t) => t.meta_creative_id)]);
  const need = top.filter((t) => !known.has(t.meta_creative_id));
  let read = 0;
  for (let i = 0; i < need.length; i += AT_ONCE) {
    const why = isBlocked();
    if (why) return { top: top.length, read, stopped: why };
    const part = need.slice(i, i + AT_ONCE);
    const r = await get(`${metaAds.accountPath()}/ads`, { filtering: JSON.stringify([{ field: 'ad.id', operator: 'IN', value: part.map((t) => t.meta_ad_id) }]), fields: FIELDS, limit: AT_ONCE });
    if (r.status !== 200) return { top: top.length, read, stopped: `Meta answered ${r.status}` };
    const byId = new Map(((r.data && r.data.data) || []).map((a) => [String(a.id), wordsOf(a)]));
    for (const t of part) {
      const w = byId.get(String(t.meta_ad_id));
      if (!w) continue; // archived or deleted in Meta since: asked for again tomorrow, with the others that are new
      await db.query(
        `INSERT INTO live_ad_captions (meta_creative_id, meta_ad_id, ad_name, purchases, body, headline) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (meta_creative_id) DO UPDATE SET purchases = EXCLUDED.purchases, body = EXCLUDED.body, headline = EXCLUDED.headline, updated_at = now()`,
        [t.meta_creative_id, t.meta_ad_id, t.ad_name, t.purchases, w.body, w.headline]);
      read += 1;
    }
  }
  return { top: top.length, read };
}

// → [{ body, name, purchases }], best first
async function load(db) {
  return (await db.query("SELECT body, ad_name AS name, purchases FROM live_ad_captions WHERE purchases > 0 AND body <> '' ORDER BY purchases DESC LIMIT $1", [KEEP])).rows;
}

// A few minutes after start-up, then once a day. A deploy inside the day only asks Meta about ads it hasn't read.
// v3.3.0: Meta was busy at that one moment on 30 Dec 2026, so nothing was read until the next day. Now it looks again every ten minutes until it can.
const LOOK_AGAIN_MS = 10 * 60 * 1000;
function startScheduler(db) {
  let said = '';
  const again = (why) => {
    if (why !== said) console.log(`Best-selling captions: waiting (${why}), looking again every ${LOOK_AGAIN_MS / 60000} minutes`);
    said = why;
    setTimeout(run, LOOK_AGAIN_MS).unref();
  };
  const run = async () => {
    try {
      if (!autoSync.enabled() || !metaAds.configured()) return; // switched off or not set up: nothing to wait for
      const why = blocked();
      if (why) { again(why); return; }
      const r = await refresh(db);
      if (r.stopped) again(r.stopped); else said = '';
      if (r.read || r.stopped) console.log(`Best-selling captions: ${r.read} read, ${r.top} in all${r.stopped ? ` (stopped: ${r.stopped})` : ''}`);
    } catch (e) { console.error('Best-selling captions: reading failed:', e.message); }
  };
  setTimeout(run, 4 * 60 * 1000).unref();
  setInterval(run, DAY_MS).unref();
}

module.exports = { refresh, load, startScheduler, wordsOf, bestSellers, blocked, AT_ONCE };
