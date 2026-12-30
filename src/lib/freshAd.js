// v3.3.0: what the video maker is told right as it takes an ad made from uploaded clips, so the ad comes out different from the ones before it
// (WNDRR, 29 Dec 2026: "i feel like youre using all the same songs for all these shorts videos, they need to be different"):
//   songs_recent   the songs on the latest ads, left out when a song is chosen for this one
//   other_ads      the other videos made from the same clips (Video 1 of 3...): their words, opening and song, so this one is told apart
//   proven_hooks   a mixed edit has no style to look its best sellers up by, so it gets the words of the best-selling ads of its kind of product
// Worked out at hand-over, not when the ad is asked for: three videos asked for together are made one after another, and each has to know the last.
// Nothing here is kept with the ad. If any of it can't be read, the ad is made without it.
const { cleanRecipe, cleanSongSource } = require('./aiCloud');

const RECENT_ADS = 40;
const LINES = 12;
const oneLine = (s, n = 300) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
const songKeyOf = (s) => (s ? String(s.library || s.dropbox || s.reference).toLowerCase() : '');
const takeOf = (cloud) => Math.max(1, Math.round(Number(cloud && cloud.take)) || 1);

// Prices and sales aren't true of every ad, so those lines aren't offered.
const PRICE = /[$%£€]|\b(?:sale|off|discount|free shipping|black friday|under \d+|\d+ for \d+|\d-pack|sold out|restock)\b/i;
const usableLine = (hook) => Boolean(oneLine(hook)) && !PRICE.test(hook);

async function recentSongs(db) {
  const rows = (await db.query(
    `SELECT v.recipe->'song' AS song FROM ai_builder_videos v JOIN ai_builder_jobs j ON j.id = v.job_id
      WHERE j.runner = 'cloud' AND jsonb_typeof(v.recipe->'song') = 'object' ORDER BY v.id DESC LIMIT $1`, [RECENT_ADS])).rows;
  const out = new Map();
  rows.forEach((r) => {
    const song = cleanSongSource(r.song);
    if (song && !out.has(songKeyOf(song))) { const { start: _start, ...rest } = song; out.set(songKeyOf(song), rest); }
  });
  return [...out.values()];
}

// The newest ad of each other video made from these clips.
async function otherAds(db, cloud) {
  const rows = (await db.query(
    `SELECT j.brief->'cloud'->>'take' AS take, v.hook, v.recipe FROM ai_builder_videos v JOIN ai_builder_jobs j ON j.id = v.job_id
      WHERE j.runner = 'cloud' AND j.status = 'done' AND v.hidden_at IS NULL AND j.brief->'cloud'->>'upload_set' = $1 ORDER BY v.id DESC LIMIT 100`, [String(cloud.upload_set)])).rows;
  const mine = takeOf(cloud);
  const seen = new Set([mine]);
  const out = [];
  rows.forEach((r) => {
    const take = takeOf(r);
    if (seen.has(take)) return;
    seen.add(take);
    const recipe = cleanRecipe(r.recipe);
    out.push({ hook: oneLine(r.hook, 200), song: recipe ? recipe.song : null, shots: recipe ? recipe.shots : [], ...(recipe && recipe.starts ? { starts: recipe.starts } : {}) });
  });
  return out.slice(0, 8);
}

// The words on the best-selling ads of this kind of product (its type is a part of every ad's name: "..._SHORTS_..."), then of the rest. Only words
// already read off the ads (lib/provenHooks.js), best-selling first.
async function bestLines(db, productType) {
  const type = oneLine(productType, 60).toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim().replace(/S$/, '');
  const tee = /\bTEE\b/.test(type);
  const rows = (await db.query(
    `SELECT h.hook, string_agg(DISTINCT upper(m.ad_name), ' | ') AS names, sum(i.purchases)::int AS sales
       FROM meta_creative_hooks h JOIN meta_ads m ON m.meta_creative_id = h.meta_creative_id JOIN meta_ad_insights_daily i ON i.meta_ad_id = m.meta_ad_id
      WHERE h.status = 'read' GROUP BY h.hook HAVING sum(i.purchases) >= 3 ORDER BY sum(i.purchases) DESC LIMIT 120`)).rows;
  const isKind = (names) => Boolean(type) && names.split(/[_|]/).some((part) => { const p = part.replace(/[^A-Z0-9]+/g, ' ').trim().replace(/S$/, ''); return p === type || (tee && /\bTEE$/.test(p)); });
  const good = rows.filter((r) => usableLine(r.hook));
  const same = good.filter((r) => isKind(r.names || ''));
  // with a kind of product, only its own lines: "clean hoodies only" is no use on shorts
  return (type ? same : good).slice(0, LINES).map((r) => ({ hook: oneLine(r.hook), sales: Number(r.sales) || 0 }));
}

// -> the job as the video maker gets it
async function handOver(db, job) {
  const cloud = job && job.brief && job.brief.cloud;
  if (!cloud || !cloud.upload_set || cloud.whole_drop) return job;
  const quiet = (what, p) => p.catch((err) => { console.error(`uploaded ad ${job.id}: ${what} couldn't be read:`, err.message); return null; });
  const type = cloud.product_type || require('./uploadTraining').typeFromWords(cloud.product_name);
  const [songs, others, lines] = await Promise.all([
    quiet('the latest songs', recentSongs(db)),
    quiet('the other videos', otherAds(db, cloud)),
    cloud.hook || cloud.proven_hooks ? null : quiet('the best-selling words', bestLines(db, type)),
  ]);
  return {
    ...job,
    brief: {
      ...job.brief,
      cloud: {
        ...cloud,
        ...(songs ? { songs_recent: songs } : {}),
        ...(others && others.length ? { other_ads: others } : {}),
        ...(lines && lines.length ? { proven_hooks: { label: type || 'WNDRR', hooks: lines } } : {}),
      },
    },
  };
}

module.exports = { handOver, recentSongs, otherAds, bestLines, usableLine, takeOf };
