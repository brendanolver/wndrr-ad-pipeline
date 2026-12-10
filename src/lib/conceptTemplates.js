// v2.5.5: edit templates. WNDRR (10 Dec 2026): "the reference video that we provide is not being followed when editing for us. Therefore it
// is creating pointless back and forth where the edits are wrong ... 'POV iPhone' is always going to be edited the same so I want this
// process to be straightforward and automated".
//
// A concept with its edit template on (Settings › Creative Playbook › Edit templates; POV iPhone first) is edited like its Creative
// Playbook example, the team's reference ad. Every job of the concept carries (brief.cloud):
//   template        what the video maker wrote down when it studied the example (every shot, its length, what it shows, the text), once
//                   it has; it fills those shots from the new footage, at the same lengths
//   reference       the example's video: { key: 'meta:<ad id>', name, url } (Meta's own link to the video file, fetched fresh for each job
//                   as it expires). With no template yet, or one studied from a different example, the video maker studies it first and
//                   sends the template back (POST /api/ai-builder/machine/templates)
//   template_notes  the team's corrections to the template, in their words (they win over it)
//   template_problem  why it can't be followed this time (the example isn't a Meta ad, Meta didn't answer...), for AI NOTES
// The video maker does the studying, with the tools it already has (FFmpeg finds the cuts, Claude describes the shots).
const metaAds = require('./metaAds');

const oneLine = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const conceptKey = (name) => oneLine(name).toLowerCase();
const MAX_NOTES = 2000;
const META_TIMEOUT_MS = 12000;
const TEMPLATE_VERSION = 1;

async function rowFor(db, conceptName) {
  return (await db.query('SELECT * FROM concept_templates WHERE concept_key = $1', [conceptKey(conceptName)])).rows[0] || null;
}

// The concept's Creative Playbook example: { meta_ad_id, meta_creative_id, ad_name, link } or null.
async function exampleOf(db, conceptName) {
  return (await db.query(
    `SELECT r.meta_ad_id, r.meta_creative_id, r.link, m.ad_name
       FROM proven_winners pw JOIN reference_library r ON r.id = pw.reference_id LEFT JOIN meta_ads m ON m.meta_ad_id = r.meta_ad_id
      WHERE lower(btrim(pw.name)) = $1 ORDER BY pw.active DESC, pw.id LIMIT 1`, [conceptKey(conceptName)])).rows[0] || null;
}

const metaOk = async (get, path, params) => {
  const r = await get(path, params);
  if (!r || r.status !== 200) throw metaAds.buildMetaApiError ? metaAds.buildMetaApiError(r || {}, 'Meta') : new Error('Meta said no');
  return r.data || {};
};

// A Meta ad's video file: Meta's link to it (`source`), from the videos the ad's creative plays. An ad's video can be the Page's (Meta
// gives no file for those) and also the ad account's own copy (which has one), so every video is asked; a tall one first.
async function videoOfAd({ adId, creativeId }, { get = metaAds.metaGet } = {}) {
  let cid = creativeId;
  if (!cid) cid = ((await metaOk(get, `/${encodeURIComponent(adId)}`, { fields: 'creative{id}' })).creative || {}).id;
  if (!cid) throw new Error("Meta didn't say which creative the example ad uses");
  const c = await metaOk(get, `/${encodeURIComponent(cid)}`, { fields: 'video_id,object_story_spec,asset_feed_spec' });
  const spec = c.object_story_spec || {};
  const ids = new Set();
  if (c.video_id) ids.add(String(c.video_id));
  if ((spec.video_data || {}).video_id) ids.add(String(spec.video_data.video_id));
  ((spec.link_data || {}).child_attachments || []).forEach((ch) => { if (ch.video_id) ids.add(String(ch.video_id)); });
  ((c.asset_feed_spec || {}).videos || []).forEach((v) => { if (v.video_id) ids.add(String(v.video_id)); });
  if (!ids.size) throw new Error('the example ad has no video');
  const found = [];
  for (const id of [...ids].slice(0, 6)) {
    try {
      const v = await metaOk(get, `/${encodeURIComponent(id)}`, { fields: 'source,length,format' });
      if (typeof v.source !== 'string' || !/^https:\/\//.test(v.source)) continue;
      const f = (Array.isArray(v.format) ? v.format : []).slice(-1)[0] || {};
      found.push({ url: v.source, tall: Number(f.height) > Number(f.width), seconds: Number(v.length) || null });
    } catch (e) {
      // a Page's video: Meta won't give its file to the ad account; the account's own copy is tried next
    }
  }
  if (!found.length) throw new Error("Meta won't give the app the example ad's video file");
  return found.sort((a, b) => Number(b.tall) - Number(a.tall))[0];
}

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, reject) => setTimeout(() => reject(new Error("Meta didn't answer in time")), ms).unref())]);

// What a job of this concept carries (spread into brief.cloud), or {} when its edit template isn't on.
async function forJob(db, conceptName, deps = {}) {
  const row = await rowFor(db, conceptName);
  if (!row || !row.is_on) return {};
  const out = {};
  const notes = oneLine(row.team_notes) ? String(row.team_notes).replace(/\r/g, '').trim().slice(0, MAX_NOTES) : '';
  if (notes) out.template_notes = notes;
  let problem = null;
  const ex = await exampleOf(db, conceptName);
  if (!ex) problem = `${row.concept_name} has no example in the Creative Playbook`;
  else if (!ex.meta_ad_id) problem = `${row.concept_name}'s Creative Playbook example is a link, not one of WNDRR's Meta ads, so it can't be studied`;
  else {
    const key = `meta:${ex.meta_ad_id}`;
    try {
      const video = await withTimeout(videoOfAd({ adId: ex.meta_ad_id, creativeId: ex.meta_creative_id }, deps), deps.timeoutMs || META_TIMEOUT_MS);
      out.reference = { key, name: oneLine(ex.ad_name) || `Meta ad ${ex.meta_ad_id}`, url: video.url };
    } catch (e) {
      problem = `the Creative Playbook example's video couldn't be fetched from Meta (${oneLine(e.message).slice(0, 160)})`;
    }
    // the template, unless it was studied from a different example (then the video maker studies the new one)
    if (row.template && (row.source_key === key)) out.template = row.template;
  }
  if (!out.template && !out.reference) out.template_problem = problem || 'no template yet';
  return out;
}

// v2.5.7: a drop concept's template, found under the Creative Playbook concept it was planned from (its plan slot's Playbook entry), then
// under its own name. WNDRR, 11 Dec 2026: the Playbook's "Concrete Flat-Lay Drop" is "Concrete Drop" on the drops, so a template turned on
// for it in Settings never reached those ads. playbookName: from the job's brief; else looked up from the drop's concept (assetId).
async function playbookNameOf(db, assetId) {
  const id = Number(assetId);
  if (!Number.isInteger(id) || id <= 0) return '';
  const row = (await db.query(
    `SELECT pw.name FROM drop_product_plan_slots s JOIN proven_winners pw ON pw.id = s.proven_winner_id
      WHERE s.fulfilled_by_asset_id = $1 ORDER BY s.id LIMIT 1`, [id])).rows[0];
  return row ? oneLine(row.name) : '';
}

async function forConcept(db, { conceptName, playbookName = null, assetId = null }, deps = {}) {
  const playbook = oneLine(playbookName) || (assetId ? await playbookNameOf(db, assetId) : '');
  if (playbook && conceptKey(playbook) !== conceptKey(conceptName)) {
    const found = await forJob(db, playbook, deps);
    if (Object.keys(found).length) return found;
  }
  return forJob(db, conceptName, deps);
}

// The template the video maker sends back (worker scripts/template.mjs), checked: null when it isn't one.
function cleanTemplate(t) {
  if (!t || typeof t !== 'object' || t.version !== TEMPLATE_VERSION || typeof t.key !== 'string' || !/^meta:\d{6,30}$|^dropbox:\//.test(t.key)) return null;
  if (!Array.isArray(t.shots) || !t.shots.length || t.shots.length > 40) return null;
  const shots = t.shots.map((s, i) => ({
    n: i + 1,
    start: Math.max(0, Math.round((Number(s && s.start) || 0) * 100) / 100),
    seconds: Math.round(Number(s && s.seconds) * 100) / 100,
    shows: oneLine(s && s.shows).slice(0, 300),
    footage: oneLine(s && s.footage).slice(0, 300),
    same_take: i > 0 && Boolean(s && s.same_take),
    text: Boolean(s && s.text),
  }));
  if (shots.some((s) => !(s.seconds >= 0.1 && s.seconds <= 60))) return null;
  const text = t.text && typeof t.text === 'object' ? t.text : {};
  return {
    version: TEMPLATE_VERSION,
    key: t.key.slice(0, 200),
    name: oneLine(t.name).slice(0, 300),
    seconds: Math.round(shots.reduce((sum, s) => sum + s.seconds, 0) * 100) / 100,
    summary: oneLine(t.summary).slice(0, 600),
    text: {
      words: oneLine(text.words).slice(0, 200),
      style: ['classic', 'bold', 'tall'].includes(text.style) ? text.style : 'classic',
      size: ['normal', 'large', 'xl'].includes(text.size) ? text.size : 'normal',
      until_shot: Math.max(0, Math.min(shots.length, Math.round(Number(text.until_shot) || 0))),
    },
    shots,
  };
}

// The video maker studied the example: keep its template (the concept's row must be there and on).
async function saveBuilt(db, conceptName, template) {
  const t = cleanTemplate(template);
  if (!t) return null;
  const r = await db.query(
    `UPDATE concept_templates SET template = $2, source_key = $3, built_at = now(), updated_at = now() WHERE concept_key = $1 AND is_on RETURNING id`,
    [conceptKey(conceptName), JSON.stringify(t), t.key]);
  return r.rows[0] ? t : null;
}

// ---------- Settings ----------
// Every concept with a template row, and the Creative Playbook concepts that could have one (their example is a Meta ad).
async function list(db) {
  const rows = (await db.query(
    `SELECT t.id, t.concept_name, t.is_on, t.template, t.source_key, t.built_at, t.team_notes, t.updated_at, u.name AS updated_by
       FROM concept_templates t LEFT JOIN users u ON u.id = t.updated_by_user_id ORDER BY lower(t.concept_name)`)).rows;
  const examples = (await db.query(
    `SELECT DISTINCT ON (lower(btrim(pw.name))) pw.name, r.meta_ad_id, m.ad_name
       FROM proven_winners pw JOIN reference_library r ON r.id = pw.reference_id LEFT JOIN meta_ads m ON m.meta_ad_id = r.meta_ad_id
      WHERE r.meta_ad_id IS NOT NULL ORDER BY lower(btrim(pw.name)), pw.active DESC, pw.id`)).rows;
  const byKey = new Map(examples.map((e) => [conceptKey(e.name), e]));
  const templates = rows.map((r) => {
    const ex = byKey.get(conceptKey(r.concept_name)) || null;
    const key = ex ? `meta:${ex.meta_ad_id}` : null;
    return {
      ...r,
      example: ex ? { meta_ad_id: ex.meta_ad_id, ad_name: ex.ad_name || null } : null,
      // studied from an older example: the next ad studies the new one
      stale: Boolean(r.template && key && r.source_key !== key),
    };
  });
  const taken = new Set(rows.map((r) => conceptKey(r.concept_name)));
  return { templates, can_add: examples.filter((e) => !taken.has(conceptKey(e.name))).map((e) => ({ concept_name: e.name, ad_name: e.ad_name || null })) };
}

async function turnOn(db, conceptName, userId) {
  const name = oneLine(conceptName).slice(0, 200);
  if (!name) throw Object.assign(new Error('Pick a concept first.'), { status: 400 });
  const pw = (await db.query('SELECT name FROM proven_winners WHERE lower(btrim(name)) = $1 LIMIT 1', [conceptKey(name)])).rows[0];
  if (!pw) throw Object.assign(new Error("That concept isn't in the Creative Playbook."), { status: 400 });
  return (await db.query(
    `INSERT INTO concept_templates (concept_key, concept_name, is_on, updated_by_user_id) VALUES ($1, $2, true, $3)
     ON CONFLICT (concept_key) DO UPDATE SET is_on = true, updated_by_user_id = $3, updated_at = now() RETURNING id`,
    [conceptKey(pw.name), oneLine(pw.name), userId || null])).rows[0];
}

// { is_on?, team_notes? }
async function update(db, id, body, userId) {
  const sets = [];
  const params = [id];
  if (typeof body.is_on === 'boolean') { params.push(body.is_on); sets.push(`is_on = $${params.length}`); }
  if (typeof body.team_notes === 'string') { params.push(body.team_notes.replace(/\r/g, '').trim().slice(0, MAX_NOTES)); sets.push(`team_notes = $${params.length}`); }
  if (!sets.length) throw Object.assign(new Error('Nothing to change.'), { status: 400 });
  params.push(userId || null);
  const r = await db.query(`UPDATE concept_templates SET ${sets.join(', ')}, updated_by_user_id = $${params.length}, updated_at = now() WHERE id = $1 RETURNING id`, params);
  if (!r.rows[0]) throw Object.assign(new Error("That edit template isn't there any more."), { status: 404 });
  return r.rows[0];
}

// Study again: the template is cleared, and the next ad of the concept studies the example afresh.
async function restudy(db, id, userId) {
  const r = await db.query(
    `UPDATE concept_templates SET template = NULL, source_key = NULL, built_at = NULL, updated_by_user_id = $2, updated_at = now() WHERE id = $1 RETURNING id`, [id, userId || null]);
  if (!r.rows[0]) throw Object.assign(new Error("That edit template isn't there any more."), { status: 404 });
  return r.rows[0];
}

module.exports = { conceptKey, forJob, forConcept, playbookNameOf, videoOfAd, cleanTemplate, saveBuilt, list, turnOn, update, restudy, TEMPLATE_VERSION };
