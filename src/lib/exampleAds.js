// Examples that are WNDRR's own Meta ads (v2.2.3, WNDRR 7 Dec 2026: "here is the iphone POV example #285_…").
//
// The example box (a Creative Playbook entry in Settings, and an Overall Drop Creative concept's example window) takes a link OR a
// Meta ad's name (or ad ID) as it reads in Ads Manager. A name is looked up in the app's Meta data (meta_ads, kept up to date by the
// Meta sync) and the example becomes that ad: its cover is the ad's own, and it plays in the app (the ad preview on a product, the
// example window on Overall Drop Creative). The stored link is the ad in Ads Manager, only used when the app can't show the ad.
//
// TEAM_EXAMPLES / dropCreatives.PLACEHOLDERS[].example: the examples the team sent, set once at start-up on concepts that have none
// (a person's own example is never replaced, and one cleared later isn't put back).
const preview = require('./referencePreview');
const dc = require('./dropCreatives');

const adsManagerLink = (id) => `https://adsmanager.facebook.com/adsmanager/manage/ads?selected_ad_ids=${encodeURIComponent(id)}`;
const isLink = (s) => /^https?:\/\//i.test(String(s == null ? '' : s).trim());
const oneLine = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
// how an ad's name is compared: spaces (including non-breaking ones) squeezed, no leading #, any case
const adKey = (s) => oneLine(String(s == null ? '' : s).replace(/\u00a0/g, ' ')).replace(/^#\s*/, '').toLowerCase();
const AD_ID_RE = /^\d{6,30}$/;
// the same squeezing in SQL
const NAME_KEY = `lower(regexp_replace(regexp_replace(btrim(replace(COALESCE(ad_name, ''), chr(160), ' ')), '\\s+', ' ', 'g'), '^#\\s*', ''))`;
const BEST = 'ORDER BY (meta_creative_id IS NOT NULL) DESC, last_seen_at DESC NULLS LAST, meta_ad_id DESC';
// an ad's opening code in WNDRR's naming, e.g. "285_26-wk20_14-05" (number, week, date): null when the name doesn't start that way
const adCode = (key) => { const m = String(key || '').match(/^(\d+_\d{2}-wk\d+_\d{2}-\d{2})_/); return m ? m[1] : null; };

// The Meta ad with this name (or ID), or null. Several ads can share a name (copies in other ad sets): the one with a creative, seen last.
// v2.2.4: when no ad has exactly that name, an ad whose name starts with it (a copy: "… - Copy"), then (v2.2.7) one with a label in
// front of it ("BF RELOADED LIVE 12 #337_…"), then the ad with the same opening code (#285_26-WK20_14-05_…) when all the ads with that
// code are the same creative.
async function findAd(db, text) {
  const key = adKey(text);
  if (!key) return null;
  const id = AD_ID_RE.test(key) ? key : null;
  const pick = async (where, params) => (await db.query(`SELECT meta_ad_id, meta_creative_id, ad_name FROM meta_ads WHERE ${where} ${BEST} LIMIT 1`, params)).rows[0] || null;
  if (id) { const byId = await pick('meta_ad_id = $1', [id]); if (byId) return byId; }
  const exact = await pick(`${NAME_KEY} = $1`, [key]);
  if (exact) return exact;
  const copy = await pick(`left(${NAME_KEY}, length($1)) = $1`, [key]);
  if (copy) return copy;
  const code = adCode(key);
  if (!code) return null;
  // v2.2.7: sale ads have a label in front ("BF RELOADED LIVE 12 #337_…"); the name typed without it finds them
  const labelled = await pick(`strpos(${NAME_KEY}, $1) > 1`, [`#${key}`]);
  if (labelled) return labelled;
  const same = (await db.query(`SELECT meta_ad_id, meta_creative_id, ad_name FROM meta_ads WHERE left(${NAME_KEY}, length($1) + 1) = $1 || '_' ${BEST} LIMIT 20`, [code])).rows;
  const creatives = new Set(same.map((a) => a.meta_creative_id || `ad:${a.meta_ad_id}`));
  return creatives.size === 1 ? same[0] : null;
}

// For the start-up log when an ad isn't found: how many ads the app has, and the names nearest to it (same number, e.g. #285_).
async function nearAds(db, text) {
  const key = adKey(text);
  const num = (key.match(/^(\d+)_/) || [])[1];
  const stats = (await db.query(`SELECT count(*)::int AS ads, count(ad_name)::int AS named, max(last_seen_at) AS newest FROM meta_ads`)).rows[0];
  const near = num ? (await db.query(`SELECT ad_name FROM meta_ads WHERE left(${NAME_KEY}, length($1) + 1) = $1 || '_' OR strpos(${NAME_KEY}, '#' || $1 || '_') > 0 ${BEST} LIMIT 5`, [num])).rows.map((r) => r.ad_name) : [];
  return { ads: stats.ads, named: stats.named, newest: stats.newest, near };
}

const fromAd = (ad) => ({ link: adsManagerLink(ad.meta_ad_id), meta_ad_id: ad.meta_ad_id, meta_creative_id: ad.meta_creative_id || null, ad_name: ad.ad_name || null });

// What was typed -> { link, meta_ad_id, meta_creative_id, ad_name }, or null for nothing. A name that isn't one of WNDRR's ads throws { status: 400 }.
async function resolveExample(db, text) {
  const t = oneLine(text);
  if (!t) return null;
  if (isLink(t)) return { link: t, meta_ad_id: null, meta_creative_id: null, ad_name: null };
  if (dc.badLink(t)) throw Object.assign(new Error('Paste the whole link, starting with https://, or the Meta ad\'s name'), { status: 400, code: 'bad_link' });
  const ad = await findAd(db, t);
  if (!ad) {
    throw Object.assign(new Error(`There's no Meta ad called "${t.slice(0, 140)}" in the app. Copy the ad's name from Ads Manager, or paste a link.`), { status: 400, code: 'ad_not_found' });
  }
  return fromAd(ad);
}

// A Playbook entry's example is ONE Reference Library record the entry links to (never a copy), so every Upcoming Drop concept from the
// entry shows it. A new example updates that record in place; nothing (null) only unlinks it. The same example again (the same link, or
// the same ad by its name) changes nothing, so an example set with a link keeps it. Returns { id, link } when its picture needs fetching.
async function savePlaybookExample(client, pwId, ex, user) {
  const cur = (await client.query('SELECT name, reference_id FROM proven_winners WHERE id = $1', [pwId])).rows[0];
  if (!cur) return null;
  if (!ex) { if (cur.reference_id) await client.query('UPDATE proven_winners SET reference_id = NULL WHERE id = $1', [pwId]); return null; }
  if (cur.reference_id) {
    const before = (await client.query('SELECT link, meta_ad_id FROM reference_library WHERE id = $1', [cur.reference_id])).rows[0];
    if (before && (ex.meta_ad_id ? before.meta_ad_id === ex.meta_ad_id : before.link === ex.link)) return null;
    await client.query('UPDATE reference_library SET link = $1, meta_ad_id = $2, meta_creative_id = $3, updated_at = now() WHERE id = $4',
      [ex.link, ex.meta_ad_id, ex.meta_creative_id, cur.reference_id]);
    return { id: cur.reference_id, link: ex.link };
  }
  const inserted = await client.query(
    `INSERT INTO reference_library (link, comment, idea_type, added_by, added_by_user_id, meta_ad_id, meta_creative_id) VALUES ($1, $2, 'bau', $3, $4, $5, $6) RETURNING id`,
    [ex.link, `${cur.name} (Creative Playbook example)${ex.ad_name ? `: ${ex.ad_name}` : ''}`, user && user.name, user && user.id, ex.meta_ad_id, ex.meta_creative_id]);
  await client.query('UPDATE proven_winners SET reference_id = $1 WHERE id = $2', [inserted.rows[0].id, pwId]);
  return { id: inserted.rows[0].id, link: ex.link };
}

// The examples the team sent for Creative Playbook concepts (WNDRR, 7 Dec 2026). Overall Drop Creative's are on dropCreatives.PLACEHOLDERS.
const TEAM_EXAMPLES = [
  { concept: 'POV iPhone', ad: '#285_26-WK20_14-05_INSTITUTE 1/4 ZIP_SWEATS_COFFEE_Video_Single_MARK_FIT CHECK' },
  { concept: 'Ecom BTS', ad: '#344_26-WK48_24-11_NIMBUS_HEAVY WEIGHT TEES_CONFIDENT_Video_Single_ZACH CARR_E-COMM BTS_Product' },
];
const LOCK_KEY = 815007;
const ADDED_BY = { name: 'Team example (v2.2.3)', id: null };

// Start-up: each team example once (a marker per concept + ad in app_one_time_changes). One whose ad isn't in the app's Meta data yet
// (or whose concept isn't there) is tried again at the next start-up, and every 3 hours (v2.2.5). Returns { set, kept, waiting } (descriptions, for the log).
async function applyTeamExamples(pool, { teamExamples = TEAM_EXAMPLES, placeholders = dc.PLACEHOLDERS } = {}) {
  const out = { set: [], kept: [], waiting: [] };
  const fetch = [];
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
    const done = async (k) => (await client.query('SELECT 1 FROM app_one_time_changes WHERE change_key = $1', [k])).rows.length > 0;
    const mark = (k) => client.query('INSERT INTO app_one_time_changes (change_key) VALUES ($1) ON CONFLICT (change_key) DO NOTHING', [k]);

    for (const e of teamExamples) {
      const k = `example:playbook:${adKey(e.concept)}:${adKey(e.ad)}`;
      if (await done(k)) continue;
      const pw = (await client.query('SELECT id, reference_id FROM proven_winners WHERE lower(btrim(name)) = lower($1) ORDER BY active DESC, id LIMIT 1', [e.concept])).rows[0];
      if (!pw) { out.waiting.push(`${e.concept}: not in the Creative Playbook`); continue; }
      if (pw.reference_id) { await mark(k); out.kept.push(`${e.concept}: already has an example`); continue; }
      const ad = await findAd(client, e.ad);
      if (!ad) { out.waiting.push(`${e.concept}: ad not in the app's Meta data yet ${JSON.stringify(await nearAds(client, e.ad))}`); continue; }
      await client.query('BEGIN');
      try {
        const ref = await savePlaybookExample(client, pw.id, fromAd(ad), ADDED_BY);
        await mark(k);
        await client.query('COMMIT');
        if (ref) fetch.push(ref);
        out.set.push(`${e.concept}: ad ${ad.meta_ad_id}`);
      } catch (err) { await client.query('ROLLBACK').catch(() => {}); throw err; }
    }

    for (const p of placeholders.filter((x) => x.example)) {
      const k = `example:overall:${adKey(p.concept_name)}:${adKey(p.example)}`;
      if (await done(k)) continue;
      const ad = await findAd(client, p.example);
      if (!ad) { out.waiting.push(`${p.concept_name} (Overall Drop Creative): ad not in the app's Meta data yet ${JSON.stringify(await nearAds(client, p.example))}`); continue; }
      // every upcoming drop's concept of that name with no example (a drop that has launched is left as it is)
      const r = await client.query(
        `UPDATE drop_creatives c SET reference_link = $1, reference_meta_ad_id = $2, updated_at = now()
           FROM drops d
          WHERE d.id = c.drop_id AND (d.launch_date IS NULL OR d.launch_date >= (now() AT TIME ZONE 'Australia/Sydney')::date)
            AND lower(btrim(c.concept_name)) = lower($3) AND c.reference_link IS NULL
          RETURNING c.id`, [adsManagerLink(ad.meta_ad_id), ad.meta_ad_id, p.concept_name]);
      await mark(k);
      out.set.push(`${p.concept_name} (Overall Drop Creative): ad ${ad.meta_ad_id} on ${r.rows.length} drop${r.rows.length === 1 ? '' : 's'}`);
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => {});
    client.release();
  }
  for (const ref of fetch) await preview.requestPreview(pool, ref.id, ref.link).catch(() => {}); // the ad's cover, in the background
  return out;
}

module.exports = { adsManagerLink, isLink, adKey, adCode, findAd, nearAds, fromAd, resolveExample, savePlaybookExample, TEAM_EXAMPLES, applyTeamExamples };
