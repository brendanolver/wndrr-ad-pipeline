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
//   template_when_fits  v2.8.2: true when the template is only copied if the footage was filmed like it (Styling: the team films it a few
//                   ways); the video maker checks the clips first and plans the usual way when they weren't
// The video maker does the studying, with the tools it already has (FFmpeg finds the cuts, Claude describes the shots).
//
// v2.5.9: an example per product type (WNDRR, 14 Dec 2026: "depending on the product type (t-shirt, sweat etc.) the flatlay drop videos
// are slightly off. The havok rugby sweat is different which is why I had to show a t-shirt one to compare it"). A template can have
// other example ads, each for some product types (concept_template_examples): a product of one of those types copies that ad instead of
// the Playbook example, and its template is kept with that example. Every other product type copies the Playbook example.
const metaAds = require('./metaAds');
const { cleanType, validType } = require('./conceptSwaps');
const { PRODUCT_TYPES } = require('./aiMeta');
const { groupOf } = require('./zoomedDrops');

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

// v2.5.9: the example this product type copies instead of the Playbook's, or null. productType: the type (BOX FIT TEES...), or a function
// that finds it (only asked when the template has examples per product type, as finding it can ask the stock system).
async function typeExampleOf(db, templateId, productType) {
  if (productType == null || !templateId) return null;
  const examples = (await db.query('SELECT * FROM concept_template_examples WHERE concept_template_id = $1 ORDER BY id', [templateId])).rows;
  if (!examples.length) return null;
  let type = productType;
  if (typeof type === 'function') {
    try {
      type = await type();
    } catch (e) {
      type = null;
    }
  }
  type = cleanType(type);
  if (!type) return null;
  const hit = examples.find((e) => (e.product_types || []).map(cleanType).includes(type));
  return hit ? { ...hit, type } : null;
}

// v2.6.2: the team's own copy of the Playbook example in Dropbox, when Meta won't give out the example's video file (WNDRR, 14 Dec 2026:
// In the Wild's #321 Genesis ad -- Meta's file server answers 500 for it). Only while the example is still the ad it's a copy of
// (backup_for), so a new example is never studied from an old copy. The video maker gets it from Dropbox (reference.dropbox).
function backupOf(row, key) {
  const file = oneLine(row && row.backup_video);
  return file && row.backup_for === key && /^\/.+\.(mov|mp4|m4v)$/i.test(file) ? file : null;
}

// What a job of this concept carries (spread into brief.cloud), or {} when its edit template isn't on. productType (v2.5.9): see
// typeExampleOf; a product type with its own example copies that ad.
async function forJob(db, conceptName, deps = {}, productType = null) {
  const row = await rowFor(db, conceptName);
  if (!row || !row.is_on) return {};
  const out = {};
  const notes = oneLine(row.team_notes) ? String(row.team_notes).replace(/\r/g, '').trim().slice(0, MAX_NOTES) : '';
  if (notes) out.template_notes = notes;
  if (row.only_when_fits) out.template_when_fits = true;
  const own = await typeExampleOf(db, row.id, productType);
  if (own) {
    const key = `meta:${own.meta_ad_id}`;
    try {
      const video = await withTimeout(videoOfAd({ adId: own.meta_ad_id, creativeId: own.meta_creative_id }, deps), deps.timeoutMs || META_TIMEOUT_MS);
      out.reference = { key, name: oneLine(own.ad_name) || `Meta ad ${own.meta_ad_id}`, url: video.url };
      if (own.template && own.source_key === key) out.template = own.template;
      return out;
    } catch (e) {
      // its video couldn't be fetched: the Playbook example, so the ad still follows a template
    }
  }
  let problem = null;
  const ex = await exampleOf(db, conceptName);
  if (!ex) problem = `${row.concept_name} has no example in the Creative Playbook`;
  else if (!ex.meta_ad_id) problem = `${row.concept_name}'s Creative Playbook example is a link, not one of WNDRR's Meta ads, so it can't be studied`;
  else {
    const key = `meta:${ex.meta_ad_id}`;
    const backup = backupOf(row, key);
    if (backup) out.reference = { key, name: oneLine(ex.ad_name) || `Meta ad ${ex.meta_ad_id}`, dropbox: backup };
    else {
      try {
        const video = await withTimeout(videoOfAd({ adId: ex.meta_ad_id, creativeId: ex.meta_creative_id }, deps), deps.timeoutMs || META_TIMEOUT_MS);
        out.reference = { key, name: oneLine(ex.ad_name) || `Meta ad ${ex.meta_ad_id}`, url: video.url };
      } catch (e) {
        problem = `the Creative Playbook example's video couldn't be fetched from Meta (${oneLine(e.message).slice(0, 160)})`;
      }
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

// v3.0.2: Concrete Drop's two formats (WNDRR, 21 Dec 2026, Sheridan: "For t-shirts with 2 colours this will always be the same. I use the
// same format with most hoodies. The other format I use is typically used for jackets/outerwear and shorts/bottoms. Or every now and again I
// might use Format 2 for tops if I want to change it up. You could call this format, 'concrete drop', and the other format is 'concrete
// zoom'").
//   Format 1, Concrete Drop: each colour dropped onto the concrete. The "Concrete Flat-Lay Drop" template (#344 for tees, Havok for the rest).
//   Format 2, Concrete Zoom: no drop; the piece already laid flat, the camera pushing in to the details and back out. Its own template,
//   "Concrete Zoom" (a swap-only Creative Playbook concept: the Stxller Hooded Work Jacket ad, #270).
// A Concrete Drop job (or one swapped to Concrete Zoom) carries both: the usual one for the product first (outerwear and bottoms: Zoom; the
// format an earlier ad of the job used, for a Redo or Song & hook), the other as template_other. The video maker checks which way the footage
// was filmed and follows that one, so a top filmed the zoom way is edited as a Zoom, and a jacket filmed with drops as a Drop. Each carries
// template_concept (the template its study is saved under) and template_filmed (how that format is filmed, for the check).
// Only while both templates are on; otherwise a job carries its own concept's template, as before.
const CONCRETE_KEYS = ['concrete drop', 'concrete flat-lay drop', 'concrete flat lay drop', 'concrete flatlay drop'];
const ZOOM_NAME = 'Concrete Zoom';
const DROP_FORMAT = 'Concrete Drop';
const ZOOM_TYPES = ['OUTERWEAR', 'SHORTS', 'PANTS', 'TRACKPANTS'];
const ZOOM_GROUPS = ['outerwear', 'bottoms']; // lib/zoomedDrops.js groupOf, when the product type can't be told
const FILMED = {
  [DROP_FORMAT]: 'each colour is dropped (let go or thrown) from above onto the concrete and lands, filmed looking down; then close-ups of '
    + 'the details, then the pieces together',
  [ZOOM_NAME]: "no drop: the piece is already laid flat on the concrete, filmed looking down with the person's feet at the bottom of the "
    + 'frame; the camera pushes in to close-ups of the details (logo, zip, pockets, tag, back print) and pulls back out to the whole flat lay',
};
const OTHER_FIELDS = ['template', 'reference', 'template_notes', 'template_concept', 'template_filmed'];

// Whether a product's usual Concrete format is the Zoom: its type (OUTERWEAR, SHORTS, PANTS, TRACKPANTS), else its name (a jacket, shorts...).
async function zoomIsUsual(productType, productName) {
  let type = productType;
  if (typeof type === 'function') {
    try {
      type = await type();
    } catch (e) {
      type = null;
    }
  }
  type = cleanType(type);
  if (type && type !== 'OTHER') return ZOOM_TYPES.includes(type);
  return ZOOM_GROUPS.includes(groupOf(productName));
}

// Whether a concept is a Concrete one with both formats on (Concrete Zoom's template and Concrete Drop's): { dropName, onlyZoom } or null.
// onlyZoom: the concept is Concrete Zoom itself (a slot swapped to it), not a Concrete Drop.
async function concreteSetup(db, conceptName, playbook) {
  const keys = [conceptKey(conceptName), conceptKey(playbook)].filter(Boolean);
  const asZoom = keys.includes(conceptKey(ZOOM_NAME));
  const asDrop = keys.some((k) => CONCRETE_KEYS.includes(k));
  if (!asZoom && !asDrop) return null;
  const zoomRow = await rowFor(db, ZOOM_NAME);
  const dropRow = (await db.query('SELECT concept_name FROM concept_templates WHERE concept_key = ANY($1) AND is_on ORDER BY id LIMIT 1', [CONCRETE_KEYS])).rows[0];
  if (!zoomRow || !zoomRow.is_on || !dropRow) return null;
  return { dropName: dropRow.concept_name, onlyZoom: asZoom && !asDrop };
}

// v3.0.3 (WNDRR, 21 Dec 2026: "maybe when you make the concrete drop ad (click Make edits) you have to choose between the 2 versions? Like
// it's a button"): the Make Edits window's Auto · Drop · Zoom buttons. A version picked there (pickedFormat: 'drop' or 'zoom', or the
// format's name) is the only one sent, so the video maker follows it without checking the footage. Auto (none picked): both, as v3.0.2.
const pickedFormatOf = (v) => {
  const k = conceptKey(v);
  if (k === 'drop' || k === conceptKey(DROP_FORMAT)) return DROP_FORMAT;
  if (k === 'zoom' || k === conceptKey(ZOOM_NAME)) return ZOOM_NAME;
  return null;
};

async function formatsFor(db, { conceptName, playbook, productType, productName, usedFormat, pickedFormat = null }, deps) {
  const set = await concreteSetup(db, conceptName, playbook);
  if (!set) return null;
  const tag = (fields, format, name) => ({ ...fields, template_format: format, template_concept: name, template_filmed: FILMED[format] });
  const dropOf = async () => tag(await forJob(db, set.dropName, deps, productType), DROP_FORMAT, set.dropName);
  const zoomOf = async () => tag(await forJob(db, ZOOM_NAME, deps, productType), ZOOM_NAME, ZOOM_NAME);
  const picked = pickedFormatOf(pickedFormat);
  if (picked) return picked === ZOOM_NAME ? zoomOf() : dropOf();
  const drop = await dropOf();
  const zoom = await zoomOf();
  const used = conceptKey(usedFormat);
  const zoomFirst = used === conceptKey(ZOOM_NAME) ? true : used === conceptKey(DROP_FORMAT) ? false
    : set.onlyZoom ? true : await zoomIsUsual(productType, productName);
  const [first, second] = zoomFirst ? [zoom, drop] : [drop, zoom];
  const usable = (x) => Boolean(x.template || x.reference);
  if (!usable(second)) return first;
  if (!usable(first)) return second;
  const other = { format: second.template_format };
  OTHER_FIELDS.forEach((f) => { if (second[f] !== undefined) other[f] = second[f]; });
  return { ...first, template_other: other };
}

async function forConcept(db, { conceptName, playbookName = null, assetId = null, productType = null, productName = null, usedFormat = null, pickedFormat = null }, deps = {}) {
  const playbook = oneLine(playbookName) || (assetId ? await playbookNameOf(db, assetId) : '');
  const formats = await formatsFor(db, { conceptName, playbook, productType, productName, usedFormat, pickedFormat }, deps);
  if (formats) return formats;
  if (playbook && conceptKey(playbook) !== conceptKey(conceptName)) {
    const found = await forJob(db, playbook, deps, productType);
    if (Object.keys(found).length) return found;
  }
  return forJob(db, conceptName, deps, productType);
}

// v3.0.3: whether the Make Edits window shows a concept's Auto · Drop · Zoom buttons (both formats on), and which one its product usually
// is (Auto's tooltip): { usual: 'Concrete Drop' | 'Concrete Zoom' } or null. Doesn't look anything up in Meta.
async function formatChoice(db, { conceptName, playbookName = null, assetId = null, productType = null, productName = null }) {
  const playbook = oneLine(playbookName) || (assetId ? await playbookNameOf(db, assetId) : '');
  const set = await concreteSetup(db, conceptName, playbook);
  if (!set) return null;
  return { usual: set.onlyZoom || (await zoomIsUsual(productType, productName)) ? ZOOM_NAME : DROP_FORMAT };
}

// v2.7.4: whether a concept is edited like a reference ad (its template is on), without looking the ad up in Meta: { name } or null.
// The Make Edits window uses it to say the song is the example ad's, and to warn that another song won't match its cuts.
async function templateOn(db, { conceptName, assetId = null }) {
  const playbook = assetId ? await playbookNameOf(db, assetId) : '';
  for (const name of [playbook, conceptName]) {
    if (!oneLine(name)) continue;
    const row = await rowFor(db, name);
    if (row && row.is_on) return { name: oneLine(row.concept_name) || oneLine(name) };
  }
  return null;
}

// v2.7.6: what the video maker wrote down when it studied the concept's example ad -- { ad_name, summary, words, shots } -- or null when it
// hasn't studied it yet. Read from the app only (Meta isn't asked for the video), whether or not the template is on: the Make Edits window's
// Generate reads it to write a hook that fits the example. Under the Creative Playbook concept first, then the concept's own name, like
// forConcept. productType: a product type with its own example (v2.5.9) reads that example's study.
async function studyOf(db, { conceptName, playbookName = null, productType = null }) {
  const names = [playbookName, conceptName].map(oneLine).filter(Boolean);
  for (const name of [...new Set(names.map(conceptKey))]) {
    const row = await rowFor(db, name);
    if (!row) continue;
    const own = await typeExampleOf(db, row.id, productType);
    const t = own && own.template ? own.template : row.template;
    if (!t || !Array.isArray(t.shots) || !t.shots.length) continue;
    const text = t.text && typeof t.text === 'object' ? t.text : {};
    return {
      ad_name: oneLine(own && own.template ? own.ad_name : t.name).slice(0, 200),
      summary: oneLine(t.summary).slice(0, 700),
      words: oneLine(text.words).slice(0, 200),
      shots: t.shots.slice(0, 40).map((s, i) => ({
        seconds: Number(s && s.seconds) || 0,
        shows: oneLine(s && s.shows).slice(0, 300),
        // the hook stays up until shot until_shot (0: the first shot only)
        text: Boolean(s && s.text) || i < Math.max(1, Number(text.until_shot) || 0),
      })),
    };
  }
  return null;
}

// v2.7.8: the concept's example ad and how its hook text looks, for the Make Edits window's starting font: { ad_name, style } (style: the
// study's classic / bold / tall, or null when not studied), or null. The study first (Playbook concept, then its own name), else the
// Creative Playbook example's ad name. Read from the app only.
// v2.7.9: productType, as studyOf: a product type with its own example (In the Wild x Flatlay's orange text) reads that example's study.
async function exampleTextOf(db, { conceptName, playbookName = null, productType = null }) {
  const names = [...new Set([playbookName, conceptName].map(oneLine).filter(Boolean).map(conceptKey))];
  for (const name of names) {
    const row = await rowFor(db, name);
    const own = row ? await typeExampleOf(db, row.id, productType) : null;
    const t = own && own.template ? own.template : row && row.template;
    if (t && t.text && typeof t.text === 'object') {
      return {
        ad_name: oneLine(own && own.template ? own.ad_name : t.name).slice(0, 200),
        style: ['classic', 'bold', 'tall'].includes(t.text.style) ? t.text.style : null,
        studied: true, // v2.7.9: the video maker has studied the example (so its colour is known)
        size: ['normal', 'large', 'xl'].includes(t.text.size) ? t.text.size : null, // v2.7.9: its text size and colour
        color: typeof t.text.color === 'string' && /^#[0-9A-F]{6}$/i.test(t.text.color) ? t.text.color.toUpperCase() : null,
      };
    }
  }
  for (const name of names) {
    const ex = await exampleOf(db, name);
    if (ex && ex.ad_name) return { ad_name: oneLine(ex.ad_name).slice(0, 200), style: null };
  }
  return null;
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
    // v2.6.0: the product is let go and lands in this shot (the video maker cuts it just after it lands); only kept when it is one
    ...(s && s.drop ? { drop: true } : {}),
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

// The video maker studied the example: keep its template (the concept's row must be there and on). v2.5.9: studied from one of its product
// type examples, it's kept with that example.
async function saveBuilt(db, conceptName, template) {
  const t = cleanTemplate(template);
  if (!t) return null;
  const row = (await db.query('SELECT id FROM concept_templates WHERE concept_key = $1 AND is_on', [conceptKey(conceptName)])).rows[0];
  if (!row) return null;
  const own = await db.query(
    `UPDATE concept_template_examples SET template = $2, source_key = $3, built_at = now(), updated_at = now()
      WHERE concept_template_id = $1 AND 'meta:' || meta_ad_id = $3 RETURNING id`, [row.id, JSON.stringify(t), t.key]);
  if (own.rows.length) return t;
  // v3.0.2: only a study of this concept's own Playbook example (Concrete Drop's job also carries Concrete Zoom's, which is saved under that)
  const ex = await exampleOf(db, conceptName);
  if (!ex || !ex.meta_ad_id || `meta:${ex.meta_ad_id}` !== t.key) return null;
  await db.query('UPDATE concept_templates SET template = $2, source_key = $3, built_at = now(), updated_at = now() WHERE id = $1', [row.id, JSON.stringify(t), t.key]);
  return t;
}

// ---------- Settings ----------
// Every concept with a template row, and the Creative Playbook concepts that could have one (their example is a Meta ad).
async function list(db) {
  const rows = (await db.query(
    `SELECT t.id, t.concept_name, t.is_on, t.template, t.source_key, t.built_at, t.team_notes, t.updated_at, t.backup_video, t.backup_for, t.only_when_fits, u.name AS updated_by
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
      // v2.6.2: the example's video comes from this Dropbox copy (Meta won't give it out)
      backup: key ? backupOf(r, key) : null,
    };
  });
  // v2.5.9: each template's examples per product type (its template only when it was studied from that ad)
  const typeRows = (await db.query(
    `SELECT id, concept_template_id, meta_ad_id, ad_name, product_types, template, source_key, built_at
       FROM concept_template_examples ORDER BY id`)).rows;
  for (const t of templates) {
    t.type_examples = typeRows.filter((e) => e.concept_template_id === t.id).map((e) => ({
      id: e.id,
      meta_ad_id: e.meta_ad_id,
      ad_name: e.ad_name || null,
      product_types: e.product_types || [],
      template: e.template && e.source_key === `meta:${e.meta_ad_id}` ? e.template : null,
      built_at: e.template && e.source_key === `meta:${e.meta_ad_id}` ? e.built_at : null,
    }));
  }
  const taken = new Set(rows.map((r) => conceptKey(r.concept_name)));
  return {
    templates,
    can_add: examples.filter((e) => !taken.has(conceptKey(e.name))).map((e) => ({ concept_name: e.name, ad_name: e.ad_name || null })),
    product_types: PRODUCT_TYPES,
  };
}

// ---------- v2.5.9: examples per product type (Settings) ----------
const fail = (status, message) => Object.assign(new Error(message), { status });

// A Meta ad's id from what was pasted: the id itself, or an Ads Manager / Ads Library link with it in. '' when there isn't one.
function adIdFrom(text) {
  const s = oneLine(text);
  if (/^\d{6,30}$/.test(s)) return s;
  const noAccount = s.replace(/act(?:_|=|%3D)\d+/gi, ''); // an Ads Manager link's ad account isn't the ad
  const m = noAccount.match(/[?&#](?:selected_ad_ids|ad_id|adId|id)=(\d{6,30})/) || noAccount.match(/(?:^|\D)(\d{12,30})(?:\D|$)/);
  return m ? m[1] : '';
}

const templateRow = async (db, id) => {
  const row = (await db.query('SELECT id, concept_name FROM concept_templates WHERE id = $1', [id])).rows[0];
  if (!row) throw fail(404, "That edit template isn't there any more.");
  return row;
};

// { product_type, meta_ad }: that product type copies this ad. The ad must be one of WNDRR's video ads Meta gives the app the file of
// (checked now, so a wrong one is caught here, not on the next ad). A type that was on another example moves to this one.
async function addTypeExample(db, templateId, body, userId, deps = {}) {
  const type = cleanType(body && body.product_type);
  if (!validType(type)) throw fail(400, 'Pick a product type from the list.');
  const adId = adIdFrom(body && body.meta_ad);
  if (!adId) throw fail(400, "Paste the Meta ad's ID, or its link from Ads Manager.");
  const row = await templateRow(db, templateId);
  const known = (await db.query('SELECT ad_name, meta_creative_id FROM meta_ads WHERE meta_ad_id = $1', [adId])).rows[0] || null;
  let adName = known ? oneLine(known.ad_name) : '';
  const creativeId = known ? known.meta_creative_id || null : null;
  try {
    if (!adName) adName = oneLine((await metaOk(deps.get || metaAds.metaGet, `/${encodeURIComponent(adId)}`, { fields: 'name' })).name);
    await withTimeout(videoOfAd({ adId, creativeId }, deps), deps.timeoutMs || META_TIMEOUT_MS);
  } catch (e) {
    throw fail(400, `Meta couldn't give the app that ad's video. Check it's one of WNDRR's video ads (Meta said: ${oneLine(e.message).slice(0, 140)}).`);
  }
  const moved = (await db.query(
    `UPDATE concept_template_examples SET product_types = array_remove(product_types, $2), updated_at = now()
      WHERE concept_template_id = $1 AND meta_ad_id <> $3 AND $2 = ANY(product_types) RETURNING ad_name`, [row.id, type, adId])).rows;
  await db.query("DELETE FROM concept_template_examples WHERE concept_template_id = $1 AND product_types = '{}'", [row.id]);
  await db.query(
    `INSERT INTO concept_template_examples (concept_template_id, meta_ad_id, meta_creative_id, ad_name, product_types, updated_by_user_id)
     VALUES ($1, $2, $3, $4, ARRAY[$5]::text[], $6)
     ON CONFLICT (concept_template_id, meta_ad_id) DO UPDATE SET
       product_types = CASE WHEN $5 = ANY(concept_template_examples.product_types) THEN concept_template_examples.product_types
                            ELSE array_append(concept_template_examples.product_types, $5) END,
       ad_name = COALESCE(EXCLUDED.ad_name, concept_template_examples.ad_name), updated_by_user_id = $6, updated_at = now()`,
    [row.id, adId, creativeId, adName.slice(0, 300) || null, type, userId || null]);
  return { type, ad_name: adName || `Meta ad ${adId}`, moved_from: moved.length ? oneLine(moved[0].ad_name) || 'another example' : null };
}

// One product type off an example (it copies the Playbook example again), or the whole example when no type is given. An example left
// with no product types is removed.
async function removeTypeExample(db, templateId, exampleId, productType = null) {
  const type = productType == null || productType === '' ? null : cleanType(productType);
  const r = type
    ? await db.query(
      `UPDATE concept_template_examples SET product_types = array_remove(product_types, $3), updated_at = now()
        WHERE id = $2 AND concept_template_id = $1 AND $3 = ANY(product_types) RETURNING id`, [templateId, exampleId, type])
    : await db.query('DELETE FROM concept_template_examples WHERE id = $2 AND concept_template_id = $1 RETURNING id', [templateId, exampleId]);
  if (!r.rows.length) throw fail(404, 'That example has already been removed.');
  if (type) await db.query("DELETE FROM concept_template_examples WHERE id = $1 AND product_types = '{}'", [exampleId]);
  return r.rows[0];
}

// Study again: the next ad of one of its product types studies the example afresh.
async function restudyTypeExample(db, templateId, exampleId) {
  const r = await db.query(
    `UPDATE concept_template_examples SET template = NULL, source_key = NULL, built_at = NULL, updated_at = now()
      WHERE id = $2 AND concept_template_id = $1 RETURNING id`, [templateId, exampleId]);
  if (!r.rows.length) throw fail(404, "That example isn't there any more.");
  return r.rows[0];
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

module.exports = {
  conceptKey, forJob, forConcept, playbookNameOf, exampleTextOf, videoOfAd, cleanTemplate, saveBuilt, list, turnOn, update, restudy, TEMPLATE_VERSION,
  typeExampleOf, adIdFrom, addTypeExample, removeTypeExample, restudyTypeExample, // v2.5.9
  templateOn, // v2.7.4
  studyOf, // v2.7.6
  ZOOM_NAME, ZOOM_TYPES, FILMED, zoomIsUsual, // v3.0.2
  formatChoice, pickedFormatOf, // v3.0.3
};
