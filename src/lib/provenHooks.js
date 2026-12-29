// v2.7.7: the on-screen hooks of WNDRR's best-selling past ads of a concept, for the Make Edits window (WNDRR, 15 Dec 2026: "the hooks
// aren't much better? Can it look through our ad account ... and look at the same video types e.g. Rug Drop and then source ideas for text
// there?").
//
// A concept's past ads are the ads in the account (meta_ads) labelled with its kind of video: its own name, its Creative Playbook name, and
// the label its Playbook example ad has ("RUG DROP", "CONCRETE FLAT LAY", "FIT CHECK" for POV iPhone), matched on the ad's classification
// or a part of its name between underscores, ignoring spaces, case and a plural S. The best-selling creatives (Meta purchases, then
// revenue) are looked at.
//
// The hook is burned into the video, so it's read off the creative's cover picture (Meta's own, usually the first frame, where the hook
// is): Claude reads the caption once and it's kept in meta_creative_hooks (a cover with no caption is kept as 'none'; a failed read is
// tried again a day later). Meta is only read, with the same care as the tables' cover pictures (lib/metaCreativeThumbs.js): not while
// automatic Meta refresh is off (META_AUTO_SYNC), while a sync has priority or Meta asked us to wait, and within the per-minute budget.
// PROVEN_HOOKS=off turns the reading off (the hooks already read are still used).
const metaAds = require('./metaAds');
const guard = require('./metaRequestGuard');
const autoSync = require('./metaAutoSync');
const copyAi = require('./copyAi');
const editChoices = require('./editChoices');

const TOP = 15; // a concept's best-selling past creatives looked at
const SHOW = 8; // proven hooks given to Claude and listed in the window
const MIN_SPEND = 50;
const MIN_SALES = 3; // a best seller sold at least this many
const RETRY_FAILED_MS = 24 * 60 * 60 * 1000;
const READ_AT_ONCE = 3;
const ALIASES = { INTHEWILD: ['ITW'] };

const oneLine = (s, n = 300) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
const norm = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/S$/, '');
const enabled = () => String(process.env.PROVEN_HOOKS || 'on').toLowerCase() !== 'off';

// The labels a concept's past ads go by (normalised): its name, its Playbook name, each without "Drop" when what's left is still a name
// ("Concrete Flat-Lay Drop" -> CONCRETEFLATLAY), and its Playbook example ad's label. Also: the label to show ("RUG DROP").
async function labelsFor(db, { conceptName, playbookName = null }) {
  const keys = new Set();
  const add = (s) => {
    const k = norm(s);
    if (k.length < 3) return;
    keys.add(k);
    (ALIASES[k] || []).forEach((a) => keys.add(a));
  };
  const names = [conceptName, playbookName].map((n) => oneLine(n, 120)).filter(Boolean);
  names.forEach((n) => {
    add(n);
    const bare = n.replace(/\bdrop\b/i, ' ');
    if (norm(bare) !== norm(n) && norm(bare).length >= 6) add(bare);
  });
  let label = '';
  if (names.length) {
    const ex = (await db.query(
      `SELECT c.concept_label FROM proven_winners pw JOIN reference_library rl ON rl.id = pw.reference_id
         JOIN meta_ad_classifications c ON c.meta_ad_id = rl.meta_ad_id
        WHERE lower(btrim(pw.name)) = ANY($1) AND c.concept_label IS NOT NULL ORDER BY pw.active DESC, pw.id LIMIT 1`,
      [names.map((n) => n.toLowerCase())])).rows[0];
    if (ex && oneLine(ex.concept_label)) {
      label = oneLine(ex.concept_label, 60);
      add(label);
    }
  }
  return { keys: [...keys], label: label || oneLine(playbookName || conceptName, 60) };
}

// The concept's best-selling past creatives, with their results added up over every ad that ran them.
async function topCreatives(db, keys, { limit = TOP, minSpend = MIN_SPEND } = {}) {
  if (!keys.length) return [];
  return (await db.query(
    `WITH ads AS (
       SELECT m.meta_ad_id, m.meta_creative_id, m.ad_name
         FROM meta_ads m LEFT JOIN meta_ad_classifications c ON c.meta_ad_id = m.meta_ad_id
        WHERE m.meta_creative_id IS NOT NULL AND NOT coalesce(c.excluded_from_intelligence, false)
          AND (regexp_replace(regexp_replace(upper(coalesce(c.concept_label, '')), '[^A-Z0-9]', '', 'g'), 'S$', '') = ANY($1)
               OR EXISTS (SELECT 1 FROM unnest(string_to_array(upper(coalesce(m.ad_name, '')), '_')) seg
                           WHERE regexp_replace(regexp_replace(seg, '[^A-Z0-9]', '', 'g'), 'S$', '') = ANY($1)))
     )
     SELECT a.meta_creative_id, min(a.ad_name) AS ad_name, count(DISTINCT a.meta_ad_id)::int AS ads, sum(i.spend)::float AS spend,
            sum(i.purchases)::int AS purchases, sum(i.purchase_value)::float AS value
       FROM ads a JOIN meta_ad_insights_daily i ON i.meta_ad_id = a.meta_ad_id
      GROUP BY a.meta_creative_id HAVING sum(i.spend) >= $2 AND sum(i.purchases) >= $4
      ORDER BY sum(i.purchases) DESC, sum(i.purchase_value) DESC LIMIT $3`, [keys, minSpend, limit, MIN_SALES])).rows;
}

async function cached(db, ids) {
  if (!ids.length) return new Map();
  const rows = (await db.query('SELECT meta_creative_id, hook, status, read_at FROM meta_creative_hooks WHERE meta_creative_id = ANY($1)', [ids])).rows;
  return new Map(rows.map((r) => [r.meta_creative_id, r]));
}
const needsRead = (row, now = Date.now()) => !row || (row.status === 'failed' && now - new Date(row.read_at).getTime() > RETRY_FAILED_MS);

async function save(db, id, status, hook = '', error = null) {
  await db.query(
    `INSERT INTO meta_creative_hooks (meta_creative_id, hook, status, error, read_at) VALUES ($1, $2, $3, $4, now())
     ON CONFLICT (meta_creative_id) DO UPDATE SET hook = EXCLUDED.hook, status = EXCLUDED.status, error = EXCLUDED.error, read_at = now()`,
    [id, oneLine(hook, 300), status, error ? oneLine(error, 300) : null]);
}

// The creative's cover picture: the video's own (object_story_spec.video_data.image_url, full size), else Meta's thumbnail at full size.
async function coverOf(creativeId, { get = metaAds.metaGet, photoFrom = editChoices.photoFrom } = {}) {
  const r = await get(`/${encodeURIComponent(creativeId)}`, { fields: 'thumbnail_url,object_story_spec,asset_feed_spec', thumbnail_width: '1080', thumbnail_height: '1920' });
  if (!r || r.status !== 200) throw metaAds.buildMetaApiError(r || {}, 'Meta');
  const c = r.data || {};
  const spec = c.object_story_spec || {};
  const feed = c.asset_feed_spec || {};
  const urls = [(spec.video_data || {}).image_url, ((feed.videos || [])[0] || {}).thumbnail_url, (spec.link_data || {}).picture, c.thumbnail_url];
  for (const u of urls) {
    const img = u ? await photoFrom(u) : null;
    if (img) return img;
  }
  return null;
}

const READ_SYSTEM = 'You read the on-screen caption of a vertical video ad from a frame of it: the text laid over the video (usually one short line, white with a dark outline), not text printed on clothing, signs or packaging, and not the app\'s buttons. Answer with the caption exactly as written, emoji included, on one line. If there is no caption laid over it, answer NONE.';

// Claude reads the caption off the picture: the words, or '' when there's none.
async function captionOf(img, { callModel = copyAi.callModel } = {}) {
  const a = await callModel({
    system: READ_SYSTEM,
    messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: img.media_type, data: img.data } }, { type: 'text', text: 'What is this ad\'s on-screen caption?' }] }],
    maxTokens: 2000,
  });
  const line = String((a && a.text) || '').split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '';
  const text = line.replace(/^caption\s*:\s*/i, '').replace(/^["“](.*)["”]$/, '$1').trim();
  return /^none\.?$/i.test(text) ? '' : oneLine(text, 300);
}

// Why reading can't go to Meta now (null: it can)
function blocked(now = Date.now()) {
  if (!enabled()) return 'proven hooks are off (PROVEN_HOOKS)';
  if (!autoSync.enabled()) return 'automatic Meta refresh is off (META_AUTO_SYNC)';
  if (!metaAds.configured || !metaAds.configured()) return 'Meta is not set up';
  return guard.lowPriorityBlock(now);
}

const inflight = new Map(); // creative id -> its read, so two windows never read the same cover twice at once

function readOne(db, id, deps) {
  if (inflight.has(id)) return inflight.get(id);
  const p = (async () => {
    let img;
    try {
      img = await coverOf(id, deps);
    } catch (err) {
      if (err && err.rateLimited) guard.noteRateLimit(err);
      await save(db, id, 'failed', '', `Meta: ${err.message}`);
      return { stop: Boolean(err && err.rateLimited) };
    }
    if (!img) {
      await save(db, id, 'none', '', 'no cover picture');
      return {};
    }
    try {
      const hook = await captionOf(img, deps);
      await save(db, id, hook ? 'read' : 'none', hook);
      return {};
    } catch (err) {
      await save(db, id, 'failed', '', `Claude: ${err.message}`);
      return { stop: err instanceof copyAi.AiError && ['not_configured', 'auth_failed', 'rate_limited'].includes(err.code) };
    }
  })().finally(() => inflight.delete(id));
  inflight.set(id, p);
  return p;
}

// Reads the covers of the creatives not read yet, a few at a time, within Meta's per-minute budget. Resolves when they're done or after
// budgetMs (the rest carry on in the background and are kept for next time).
async function readSome(db, ids, { budgetMs = 12000, deps = {} } = {}) {
  if (!ids.length || blocked()) return;
  const queue = ids.slice(0, guard.takeBudget(ids.length));
  let stop = false;
  const worker = async () => {
    while (queue.length && !stop) {
      const r = await readOne(db, queue.shift(), deps).catch(() => ({}));
      if (r && r.stop) stop = true;
    }
  };
  const all = Promise.all(Array.from({ length: READ_AT_ONCE }, worker));
  await Promise.race([all, new Promise((resolve) => setTimeout(resolve, budgetMs).unref())]);
}

// A concept's proven hooks: { label, hooks: [{ hook, sales, roas, ads }] }, best-selling first, the same words told once (their sales added).
// read: read the covers not read yet first (Generate, and the window opening in the background); otherwise only what's kept.
async function forConcept(db, { conceptName, playbookName = null }, { read = false, budgetMs = 12000, deps = {} } = {}) {
  const { keys, label } = await labelsFor(db, { conceptName, playbookName });
  const top = await topCreatives(db, keys);
  const ids = top.map((t) => t.meta_creative_id);
  let known = await cached(db, ids);
  if (read) {
    const need = ids.filter((id) => needsRead(known.get(id)));
    if (need.length) {
      await readSome(db, need, { budgetMs, deps });
      known = await cached(db, ids);
    }
  }
  const byHook = new Map();
  top.forEach((t) => {
    const k = known.get(t.meta_creative_id);
    if (!k || k.status !== 'read' || !oneLine(k.hook)) return;
    const key = k.hook.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const g = byHook.get(key) || { hook: oneLine(k.hook), sales: 0, value: 0, spend: 0, ads: 0 };
    g.sales += Number(t.purchases) || 0;
    g.value += Number(t.value) || 0;
    g.spend += Number(t.spend) || 0;
    g.ads += Number(t.ads) || 0;
    byHook.set(key, g);
  });
  const hooks = [...byHook.values()].sort((a, z) => z.sales - a.sales || z.value - a.value).slice(0, SHOW)
    .map((g) => ({ hook: g.hook, sales: g.sales, roas: g.spend ? Math.round((g.value / g.spend) * 10) / 10 : null, ads: g.ads }));
  return { label, hooks, looked_at: top.length };
}

// The window opening: the concepts' covers read in the background, so Generate has them ready. Never throws.
function warm(db, concepts) {
  if (blocked()) return;
  (async () => {
    for (const c of concepts) {
      try {
        await forConcept(db, c, { read: true, budgetMs: 60000 });
      } catch (e) {
        // tried again next time
      }
    }
  })();
}

// Every active Creative Playbook concept (and every one with its edit template on), a few minutes after start-up and once a day, so the first Generate doesn't wait. Only creatives
// not read yet are read (a new best seller, a failed read a day on).
function startScheduler(db) {
  if (!enabled()) return;
  const run = async () => {
    try {
      // v3.1.3: and every style AI Ads Builder offers (its edit template on), which may be Inactive for planning: Faceless Try On, Concrete Zoom
      const names = (await db.query(
        `SELECT pw.name FROM proven_winners pw
          WHERE pw.active OR EXISTS (SELECT 1 FROM concept_templates t WHERE t.is_on AND t.concept_key = lower(btrim(pw.name))) ORDER BY pw.rank, pw.id`)).rows.map((r) => r.name);
      for (const name of names) {
        if (blocked()) break;
        await forConcept(db, { conceptName: name, playbookName: name }, { read: true, budgetMs: 120000 }).catch(() => null);
      }
    } catch (e) {
      console.error('Proven hooks: reading past ads failed:', e.message);
    }
  };
  setTimeout(run, 3 * 60 * 1000).unref();
  setInterval(run, 24 * 60 * 60 * 1000).unref();
}

module.exports = { labelsFor, topCreatives, coverOf, captionOf, forConcept, warm, startScheduler, needsRead, norm, READ_SYSTEM, TOP, SHOW, _inflight: inflight };
