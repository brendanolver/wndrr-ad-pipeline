// Meta WRITES for AI Ads (v2.0.9): turns picked AI-made videos into ads in a Creative Library campaign (v3.1.8: the one picked in the window).
// Since v2.9.7 a new ad goes in switched on (ACTIVE): it runs once Meta has reviewed it, if its ad set and the campaign are on.
// A new ad set the app makes for it always goes in switched off (PAUSED): WNDRR, 18 Dec 2026, "the ad set is to never be switched on,
// only the ad" (v2.9.9). Before v2.9.7, everything went in PAUSED.
//
// Kept apart from lib/metaAds.js on purpose: that client is read-only (test/noWritesGuard.test.js) and uses META_ACCESS_TOKEN,
// which only has ads_read. This one uses its own token, META_WRITE_TOKEN (a system user token with ads_management), and can only:
//   * read the Creative Library campaigns, their ad sets and newest ads (to copy the Page, Instagram account and tracking tags),
//   * create an ad set inside one of them (copying the settings of its newest ad set), always switched off,
//   * upload a video from a download link, or a still image (v3.1.0), and create an ad creative and an ad, switched on.
// The one Advantage+ creative enhancement it switches on is "Relevant comments" (ENHANCEMENTS_ON), as the team does.
// It never edits or deletes anything already in Meta: a status is only ever sent when creating an ad (on) or an ad set (off), never to
// an existing campaign, ad set or ad, so nothing already in Meta is switched on or off, and no ad set is ever switched on (the guard
// test checks this). The campaign's own on/off and budget are never touched.
// The token is added to each request here and never logged, stored or returned.

const GRAPH_API_VERSION = 'v21.0';
const TIMEOUT_MS = 60 * 1000;
const IMAGE_TIMEOUT_MS = 3 * 60 * 1000; // a still image is sent to Meta in the call itself (up to 30 MB)

const token = () => process.env.META_WRITE_TOKEN || '';
const accountId = () => String(process.env.META_AD_ACCOUNT_ID || '').replace(/^act_/, '');
const configured = () => Boolean(token() && accountId());
const accountPath = () => `/act_${accountId()}`;

// The status a new ad gets (v2.9.7: on), and a new ad set (always off: v2.9.9). Each is only ever sent when creating one.
const NEW_AD_STATUS = 'ACTIVE';
const NEW_ADSET_STATUS = 'PAUSED';
// The only status each path may be sent: creating an ad set (off), creating an ad (on). Nothing else gets a status.
const STATUS_FOR_PATH = () => ({ [`${accountPath()}/adsets`]: NEW_ADSET_STATUS, [`${accountPath()}/ads`]: NEW_AD_STATUS });

// Advantage+ creative enhancements (Meta's names). The team keeps only "Relevant comments" (inline_comment) on and every
// other one off (v2.1.2). Meta changes this list between versions, so a key it no longer accepts is dropped and the creative
// is tried again (see createCreative).
// standard_enhancements is not here: Meta deprecated that bundle and refuses any creative that names it (live test, 2026-12-03).
const ENHANCEMENTS_ON = ['inline_comment'];
const ENHANCEMENTS_OFF = [
  'advantage_plus_creative', 'enhance_cta', 'text_optimizations',
  'video_auto_crop', 'video_filtering', 'video_uncrop', 'ig_video_native_subtitle', 'text_translation', 'translate_voiceover',
  'creative_stickers', 'product_extensions', 'site_extensions', 'image_animation', 'cv_transformation',
  'show_destination_blurbs', 'ads_with_benefits', 'adapt_to_placement', 'description_automation',
];

// v3.1.0: the same rule for a still image ad: only Relevant comments on. Meta's own changes to the picture (touch-ups, templates and
// overlays, expanding it, a made-up background, brightness) are all sent as off, so the ad is the picture exactly as uploaded.
const IMAGE_ENHANCEMENTS_OFF = [
  'advantage_plus_creative', 'enhance_cta', 'text_optimizations',
  'image_touchups', 'image_templates', 'image_uncrop', 'image_background_gen', 'image_brightness_and_contrast', 'image_animation',
  'text_translation', 'creative_stickers', 'product_extensions', 'site_extensions', 'cv_transformation',
  'show_destination_blurbs', 'ads_with_benefits', 'adapt_to_placement', 'description_automation',
];

class MetaWriteError extends Error {
  constructor(message, { status = 502, code = null, subcode = null, step = null, rateLimited = false, waitMinutes = null } = {}) {
    super(message);
    this.status = status;
    this.metaCode = code;
    this.metaSubcode = subcode;
    this.step = step;
    this.rateLimited = rateLimited;
    this.waitMinutes = waitMinutes;
    if (rateLimited) this.code = 'meta_rate_limited';
  }
}

// ---------- v3.0.6: Meta's call limit for the ad account ----------
// WNDRR, 21 Dec 2026 (Sheridan, opening Send to Meta 4 minutes after sending an ad): "There have been too many calls from this ad
// account. Please wait a bit and try again." The WNDRR Creative App is on Meta's development access tier for ads (the
// x-business-use-case-usage header says ads_api_access_tier: development_access), which has a small hourly limit per ad account.
// Every answer says how much of it is used; when it's used up Meta says how many minutes until it's back. The app then makes no
// more calls until that time (each refused call makes it longer), says plainly when to try again, and the background sender
// waits and carries on by itself (routes/aiMeta.js).
const RATE_LIMIT_CODES = new Set([4, 17, 32, 613, 80000, 80001, 80002, 80003, 80004, 80005, 80006, 80008, 80009, 80014]);
const RATE_LIMIT_SUBCODES = new Set([2446079, 1504022, 1504039]);
const DEFAULT_WAIT_MINUTES = 5; // when Meta refuses but doesn't say how long
const NEARLY_USED_PCT = 95; // stop before Meta refuses, when it already says how long until it's back
const limit = { regainAt: 0, usedPct: null, tier: null, seenAt: 0 };

// x-business-use-case-usage: { "<ad account>": [{ type, call_count, total_cputime, total_time, estimated_time_to_regain_access, ads_api_access_tier }] }
function readUsage(headers) {
  const get = (name) => (headers && typeof headers.get === 'function' ? headers.get(name) : null);
  const out = { usedPct: null, waitMinutes: 0, tier: null, retryAfterSeconds: null, calls: null, cpu: null, time: null };
  const ra = Number(get('retry-after'));
  if (Number.isFinite(ra) && ra > 0) out.retryAfterSeconds = ra;
  let parsed = null;
  try { parsed = JSON.parse(get('x-business-use-case-usage') || 'null'); } catch (e) { parsed = null; }
  if (!parsed || typeof parsed !== 'object') return out;
  Object.values(parsed).flat().forEach((u) => {
    if (!u || typeof u !== 'object') return;
    const pct = Math.max(Number(u.call_count) || 0, Number(u.total_cputime) || 0, Number(u.total_time) || 0);
    out.usedPct = Math.max(out.usedPct || 0, pct);
    out.calls = Math.max(out.calls || 0, Number(u.call_count) || 0);
    out.cpu = Math.max(out.cpu || 0, Number(u.total_cputime) || 0);
    out.time = Math.max(out.time || 0, Number(u.total_time) || 0);
    out.waitMinutes = Math.max(out.waitMinutes, Number(u.estimated_time_to_regain_access) || 0);
    if (u.ads_api_access_tier) out.tier = String(u.ads_api_access_tier);
  });
  return out;
}

const waitMs = () => Math.max(0, limit.regainAt - Date.now());
const waitMinutesLeft = () => Math.max(1, Math.ceil(waitMs() / 60000));
const minutesText = (n) => `${n} minute${n === 1 ? '' : 's'}`;
function rateLimitError(minutes, step) {
  return new MetaWriteError(
    `Meta's limit for this ad account is used up for now, so nothing was sent. Try again in about ${minutesText(minutes)}.`,
    { status: 429, step, rateLimited: true, waitMinutes: minutes }
  );
}
function holdFor(minutes) {
  limit.regainAt = Math.max(limit.regainAt, Date.now() + minutes * 60000);
}
// What the app last heard about the limit (for the logs and tests).
const limitState = () => ({ ...limit, waitMs: waitMs() });
const _resetLimit = () => { Object.assign(limit, { regainAt: 0, usedPct: null, tier: null, seenAt: 0 }); lookups.clear(); };

// ---------- v3.0.6: lookups kept for a while ----------
// Opening Send to Meta and then sending read the same things (the Creative Library campaigns, the picked one's ad sets, the batch numbers, the
// Page and Instagram account, the product's newest ad), so they're kept for a while instead of asked for again each time.
// A new ad or ad set clears the ad sets and batch numbers (their counts change). Stand-in Meta calls (tests) are never kept.
const LOOKUP_MS = 10 * 60 * 1000;
const PRODUCT_AD_MS = 60 * 60 * 1000;
const lookups = new Map(); // key -> { at, ms, promise }
function remembered(key, ms, opts, load) {
  if (opts && opts.fetchImpl) return load();
  const hit = lookups.get(key);
  if (hit && Date.now() - hit.at < hit.ms) return hit.promise;
  const promise = load();
  lookups.set(key, { at: Date.now(), ms, promise });
  promise.catch(() => { if (lookups.get(key) && lookups.get(key).promise === promise) lookups.delete(key); });
  return promise;
}
function forgetCounts() {
  [...lookups.entries()]
    .filter(([k, v]) => k.startsWith('adsets:') || k === 'batches' || (k.startsWith('batch-names:') && v.ms === LOOKUP_MS))
    .forEach(([k]) => lookups.delete(k));
}

function notConfigured() {
  return new MetaWriteError(
    "The app isn't allowed to make ads in Meta yet. An admin adds a Meta key that can make ads (META_WRITE_TOKEN) in Railway.",
    { status: 409, code: 'meta_write_not_configured' }
  );
}

// A Meta error, reduced to a short plain message: never the request, never a URL, never the token.
function errorFrom(body, httpStatus, step, usage = null) {
  const e = (body && body.error) || {};
  if (RATE_LIMIT_CODES.has(Number(e.code)) || RATE_LIMIT_SUBCODES.has(Number(e.error_subcode)) || httpStatus === 429) {
    const u = usage || {};
    const minutes = Math.max(1, Math.ceil(Math.max(u.waitMinutes || 0, (u.retryAfterSeconds || 0) / 60)) || DEFAULT_WAIT_MINUTES);
    holdFor(minutes);
    console.warn(`meta-write: Meta's limit for the ad account is used up (code ${e.code || '-'}/${e.error_subcode || '-'}${u.tier ? `, ${u.tier}` : ''}); no calls for ${minutesText(minutes)}`);
    return rateLimitError(minutes, step);
  }
  let msg = String(e.error_user_msg || e.message || `Meta answered ${httpStatus}`).replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim();
  if (token()) msg = msg.split(token()).join('[token]');
  if (e.error_subcode === 1885183 || /development mode/i.test(msg)) msg = "Meta won't make ads for the WNDRR Creative App while it is in Development mode. An admin of that app switches it to Live (developers.facebook.com, My Apps, WNDRR Creative App, App Mode at the top), then sends this ad again.";
  else if (e.code === 190) msg = `Meta says the key in META_WRITE_TOKEN doesn't work any more (${msg}). An admin makes a new one.`;
  else if (e.code === 200 || e.code === 10 || /permission/i.test(msg)) msg = `Meta says the app isn't allowed to do that (${msg}). The Meta key needs ads_management, and its system user needs the ad account, Page and Instagram account.`;
  return new MetaWriteError(msg.slice(0, 400), { status: 502, code: e.code || null, subcode: e.error_subcode || null, step });
}

// Graph API call. `fetchImpl` lets tests stand in for Meta. form: sent as a form with parts (a still image's bytes), not as a web address.
async function call(method, path, params = {}, { fetchImpl = fetch, step = null, form = false } = {}) {
  if (!configured()) throw notConfigured();
  if (waitMs() > 0) throw rateLimitError(waitMinutesLeft(), step); // v3.0.6: asking again while it's used up only makes the wait longer
  const enc = {};
  Object.entries(params).forEach(([k, v]) => {
    if (v === undefined || v === null) return;
    enc[k] = typeof v === 'object' ? JSON.stringify(v) : String(v);
  });
  if (method === 'POST' && Object.prototype.hasOwnProperty.call(enc, 'status') && enc.status !== STATUS_FOR_PATH()[path]) {
    throw new MetaWriteError("Refused: this app only sets a status when it creates an ad (on) or an ad set (off), and never changes one already in Meta.", { status: 400, step });
  }
  const url = `https://graph.facebook.com/${GRAPH_API_VERSION}${path}`;
  let res;
  try {
    if (method === 'GET') {
      res = await fetchImpl(`${url}?${new URLSearchParams({ ...enc, access_token: token() })}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    } else {
      let body;
      if (form) {
        body = new FormData(); // fetch sets its own Content-Type (with the parts' boundary)
        Object.entries({ ...enc, access_token: token() }).forEach(([k, v]) => body.append(k, v));
      } else body = new URLSearchParams({ ...enc, access_token: token() }).toString();
      res = await fetchImpl(url, {
        method: 'POST',
        ...(form ? {} : { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }),
        body,
        signal: AbortSignal.timeout(form ? IMAGE_TIMEOUT_MS : TIMEOUT_MS),
      });
    }
  } catch (err) {
    throw new MetaWriteError("Couldn't reach Meta. Try again in a minute.", { status: 502, step });
  }
  let body = null;
  try { body = await res.json(); } catch (e) { body = null; }
  const usage = readUsage(res.headers);
  if (usage.usedPct !== null) {
    Object.assign(limit, { usedPct: usage.usedPct, tier: usage.tier || limit.tier, seenAt: Date.now() });
    // v3.0.6: how much of the hour's limit is used after each call, so the heavy ones can be found from the logs
    if (fetchImpl === globalThis.fetch) console.log(`meta-write: ${method} ${String(path).replace(/^\/act_\d+/, '/act')}${step ? ` (${step})` : ''} · limit used: calls ${usage.calls}% · CPU ${usage.cpu}% · time ${usage.time}%`);
  }
  if (!res.ok || !body || body.error) throw errorFrom(body, res.status, step, usage);
  // nearly used up and Meta already says how long until it's back: wait now rather than be refused mid-way through an ad
  if (usage.usedPct !== null && usage.usedPct >= NEARLY_USED_PCT && usage.waitMinutes > 0) holdFor(usage.waitMinutes);
  if (method === 'POST') forgetCounts();
  return body;
}

const get = (path, params, opts) => call('GET', path, params, opts);
const post = (path, params, opts) => call('POST', path, params, opts);

// ---------- Reading the Creative Library ----------

// v3.1.8 (WNDRR, 29 Dec 2026: "we now have many creative libraries so we need to be able to select which creative library it goes
// into"): the team has one per kind of ad ("#000 DROPS - …", "#000 CORE - …", "#000 UGC - …", "#000 BUNDLES & PROMOTIONS - …"), and the
// person sending picks one in the window. Each is a campaign with "Creative Library" in its name.
const LIBRARY_FIELDS = 'id,name,status,effective_status,objective,created_time';
// Every campaign with that name, newest first, kept for a while (one call shared by the pick list and the batch numbers).
function libraryCampaigns(opts = {}) {
  return remembered('library-campaigns', LOOKUP_MS, opts, async () => {
    const r = await get(`${accountPath()}/campaigns`, {
      fields: LIBRARY_FIELDS,
      filtering: [{ field: 'name', operator: 'CONTAIN', value: 'Creative Library' }],
      limit: 50,
    }, opts);
    return (r.data || []).slice().sort((a, b) => String(b.created_time || '').localeCompare(String(a.created_time || '')));
  });
}
// One the team has finished with says so in its name: "#000 - OLD WNDRR Creative Library EE".
const isOldLibrary = (c) => /\bOLD\b/i.test((c && c.name) || '');

// The libraries to pick from: newest first, any OLD one last. The one in META_CREATIVE_LIBRARY_CAMPAIGN_ID (if set) is marked `pinned`.
async function creativeLibraries(opts = {}) {
  const live = (await libraryCampaigns(opts)).filter((c) => !['DELETED', 'ARCHIVED'].includes(c.effective_status || c.status));
  const pinnedId = process.env.META_CREATIVE_LIBRARY_CAMPAIGN_ID;
  let list = [...live.filter((c) => !isOldLibrary(c)), ...live.filter(isOldLibrary)];
  if (pinnedId) {
    const pinned = list.find((c) => c.id === pinnedId)
      || await remembered(`library:${pinnedId}`, LOOKUP_MS, opts, () => get(`/${pinnedId}`, { fields: LIBRARY_FIELDS }, opts));
    list = [{ ...pinned, pinned: true }, ...list.filter((c) => c.id !== pinnedId)];
  }
  if (!list.length) throw new MetaWriteError("Couldn't find a campaign with \"Creative Library\" in its name in the ad account.", { status: 409 });
  return list;
}

// The one used when nobody has said which (a window opened before v3.1.8, or an ad queued before it): the pinned one, else the newest.
async function findCreativeLibrary(opts = {}) {
  return (await creativeLibraries(opts))[0];
}

// The campaign's ad sets, newest first, with their settings (the newest one is the template for a new ad set).
// The newest ad in the Creative Library for this product, found by its headline (the team writes the product name in
// capitals there). Its text and link start a new product that has no copy in Ad Setup yet. Reads only.
function productAd(campaignId, headline, opts = {}) {
  return remembered(`product-ad:${campaignId}:${String(headline || '').replace(/\s+/g, ' ').trim().toUpperCase()}`, PRODUCT_AD_MS, opts, () => productAdNow(campaignId, headline, opts));
}
async function productAdNow(campaignId, headline, opts = {}) {
  const want = String(headline || "").replace(/\s+/g, " ").trim().toUpperCase();
  if (!campaignId || !want) return null;
  let after = null;
  for (let page = 0; page < 3; page += 1) {
    const r = await get(`/${campaignId}/ads`, { fields: "name,created_time,creative{object_story_spec}", limit: 100, ...(after ? { after } : {}) }, opts);
    const hits = (r.data || []).map((a) => {
      const o = (a.creative && a.creative.object_story_spec) || {};
      const vd = o.video_data || {};
      const ld = o.link_data || {};
      const title = String(vd.title || ld.name || "").replace(/\s+/g, " ").trim().toUpperCase();
      const link = (vd.call_to_action && vd.call_to_action.value && vd.call_to_action.value.link) || ld.link || "";
      return { name: a.name, created_time: a.created_time, title, link, primary_text: String(vd.message || ld.message || "").trim() };
    }).filter((a) => a.title === want && (a.primary_text || /^https:\/\//.test(a.link)))
      .sort((a, b) => String(b.created_time).localeCompare(String(a.created_time)));
    if (hits.length) return { ad_name: hits[0].name, primary_text: hits[0].primary_text, link: /^https:\/\//.test(hits[0].link) ? hits[0].link : "" };
    after = r.paging && r.paging.next && r.paging.cursors ? r.paging.cursors.after : null;
    if (!after) break;
  }
  return null;
}

// v3.1.0: one past ad's text, headline and link (a whole-drop still starts from the team's last ad of the same concept). One light read.
function adCopy(adId, opts = {}) {
  return remembered(`ad-copy:${adId}`, PRODUCT_AD_MS, opts, async () => {
    const a = await get(`/${adId}`, { fields: 'name,creative{object_story_spec,asset_feed_spec,body,title,link_url}' }, opts);
    const c = a.creative || {};
    const o = c.object_story_spec || {};
    const vd = o.video_data || {};
    const ld = o.link_data || {};
    const feed = c.asset_feed_spec || {};
    const first = (list, key) => (Array.isArray(list) && list[0] && list[0][key]) || '';
    const link = ld.link || (vd.call_to_action && vd.call_to_action.value && vd.call_to_action.value.link) || first(feed.link_urls, 'website_url') || c.link_url || '';
    return {
      ad_name: a.name || '',
      primary_text: String(ld.message || vd.message || first(feed.bodies, 'text') || c.body || '').trim(),
      headline: String(ld.name || vd.title || first(feed.titles, 'text') || c.title || '').replace(/\s+/g, ' ').trim(),
      link: /^https:\/\//.test(link) ? link : '',
    };
  });
}

function adSets(campaignId, opts = {}) {
  return remembered(`adsets:${campaignId}`, LOOKUP_MS, opts, () => adSetsNow(campaignId, opts));
}
// v3.0.6: the list has only what the window shows (name, on/off, ad count); the settings a new ad set copies (targeting and so on,
// the heaviest part of the answer) are read for that one ad set when a new one is made (adSetTemplate, in createAdSet).
const AD_SET_SETTINGS = 'optimization_goal,billing_event,promoted_object,targeting,destination_type,attribution_spec';
async function adSetsNow(campaignId, opts = {}) {
  const r = await get(`/${campaignId}/adsets`, {
    fields: 'id,name,status,effective_status,created_time,ads.limit(0).summary(true)',
    limit: 200,
  }, opts);
  return (r.data || [])
    .filter((s) => !['DELETED', 'ARCHIVED'].includes(s.effective_status))
    .sort((a, b) => String(b.created_time).localeCompare(String(a.created_time)))
    .map((s) => ({ ...s, ad_count: s.ads && s.ads.summary ? s.ads.summary.total_count : null }));
}

// Batch numbers already used in every Creative Library campaign's ad set names ("… #348 Drop 2 Creatives" -> 348).
function usedBatchNumbers(opts = {}) {
  return remembered('batches', LOOKUP_MS, opts, () => usedBatchNumbersNow(opts));
}
// v3.0.6: a library the team has finished with doesn't change, so its names are kept a day (v3.1.8: one with OLD in its name; every other
// one is in use now, and the numbers run across all of them).
const DAY_MS = 24 * 60 * 60 * 1000;
async function usedBatchNumbersNow(opts = {}) {
  const names = await Promise.all((await libraryCampaigns(opts)).map((c) => remembered(`batch-names:${c.id}`, isOldLibrary(c) ? DAY_MS : LOOKUP_MS, opts, async () => {
    const r = await get(`/${c.id}/adsets`, { fields: 'name', limit: 500 }, opts);
    return (r.data || []).map((s) => s.name || '');
  })));
  return names.flat().map((n) => /#\s*(\d{2,5})/.exec(n)).filter(Boolean).map((m) => Number(m[1]));
}

// The Page, Instagram account and tracking tags the team's ads use, copied from the newest ad in the campaign.
// v3.1.8: what a library's own ads don't say (a new library may have none yet) comes from the newest ads in the other libraries.
// META_PAGE_ID / META_INSTAGRAM_USER_ID / META_URL_TAGS override them.
function adDefaults(campaignId, opts = {}) {
  return remembered(`defaults:${campaignId}`, LOOKUP_MS, opts, () => adDefaultsNow(campaignId, opts));
}
async function adDefaultsNow(campaignId, opts = {}) {
  const out = {
    page_id: process.env.META_PAGE_ID || null,
    instagram_user_id: process.env.META_INSTAGRAM_USER_ID || null,
    url_tags: process.env.META_URL_TAGS || null,
  };
  const missing = () => !out.page_id || !out.instagram_user_id || out.url_tags === null;
  const lookIn = async (id) => {
    const r = await get(`/${id}/ads`, {
      fields: 'created_time,creative{object_story_spec,instagram_user_id,url_tags}',
      limit: 10,
    }, opts);
    const ads = (r.data || []).sort((a, b) => String(b.created_time).localeCompare(String(a.created_time)));
    for (const a of ads) {
      const cr = a.creative || {};
      const oss = cr.object_story_spec || {};
      if (!out.page_id && oss.page_id) out.page_id = String(oss.page_id);
      if (!out.instagram_user_id && (oss.instagram_user_id || cr.instagram_user_id)) out.instagram_user_id = String(oss.instagram_user_id || cr.instagram_user_id);
      if (out.url_tags === null && cr.url_tags) out.url_tags = cr.url_tags;
    }
  };
  if (missing()) await lookIn(campaignId);
  if (missing()) {
    for (const other of await creativeLibraries(opts)) {
      if (!missing()) break;
      if (other.id !== campaignId) await lookIn(other.id);
    }
  }
  if (out.url_tags === null) out.url_tags = '';
  // Names, so the preview can say which Page and Instagram account the ads will run from. A missing permission isn't fatal here.
  out.page_name = null;
  out.instagram_username = null;
  const named = (id, field) => remembered(`${field}:${id}`, LOOKUP_MS, opts, async () => (await get(`/${id}`, { fields: field }, opts))[field] || null);
  if (out.page_id) { try { out.page_name = await named(out.page_id, 'name'); } catch (e) { /* shown as the id */ } }
  if (out.instagram_user_id) { try { out.instagram_username = await named(out.instagram_user_id, 'username'); } catch (e) { /* shown as the id */ } }
  return out;
}

// ---------- Writing (new ads switched on, new ad sets switched off) ----------

// Settings Meta returns on an ad set that it won't take back when creating one.
function cleanTargeting(t) {
  if (!t || typeof t !== 'object') return t;
  const copy = { ...t };
  delete copy.targeting_relaxation_types; // read-only on some accounts
  return copy;
}

// A new ad set in the campaign, switched off (v2.9.9: never on; someone switches it on in Ads Manager), with the newest ad set's settings (pixel, purchase optimisation, country, Advantage+ audience).
// The campaign has the budget (CBO), so the ad set gets none.
// The settings a new ad set copies from the newest one (v3.0.6: read only when a new ad set is made).
async function adSetTemplate(adSetId, opts = {}) {
  const r = await get(`/${adSetId}`, { fields: `id,${AD_SET_SETTINGS}` }, { ...opts, step: 'adset' });
  return r;
}

async function createAdSet(campaignId, name, template, opts = {}) {
  if (!template) throw new MetaWriteError('This creative library has no ad set to copy the settings from, and neither has any other. Make the first one in Ads Manager.', { status: 409 });
  if (!template.targeting && template.id) template = { ...template, ...(await adSetTemplate(template.id, opts)) }; // v3.0.6: the list is light
  const params = {
    name,
    campaign_id: campaignId,
    status: NEW_ADSET_STATUS,
    optimization_goal: template.optimization_goal,
    billing_event: template.billing_event,
    promoted_object: template.promoted_object,
    targeting: cleanTargeting(template.targeting),
    attribution_spec: template.attribution_spec,
  };
  if (template.destination_type && template.destination_type !== 'UNDEFINED') params.destination_type = template.destination_type;
  const r = await post(`${accountPath()}/adsets`, params, { ...opts, step: 'adset' });
  return r.id;
}

// Meta downloads the video itself from the link (a Dropbox link that lasts 4 hours).
async function uploadVideo(fileUrl, name, opts = {}) {
  const r = await post(`${accountPath()}/advideos`, { file_url: fileUrl, name: String(name || 'AI ad').slice(0, 250) }, { ...opts, step: 'upload' });
  return r.id;
}

// v3.1.0: a still image goes to Meta in the call itself; Meta answers with its hash, which the creative uses. Nothing to wait for after.
async function uploadImage(buffer, opts = {}) {
  const r = await post(`${accountPath()}/adimages`, { bytes: buffer.toString('base64') }, { ...opts, step: 'upload', form: true });
  const hit = Object.values(r.images || {}).find((i) => i && i.hash);
  if (!hit) throw new MetaWriteError("Meta took the still but didn't say where it is. Try again in a minute.", { status: 502, step: 'upload' });
  return String(hit.hash);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Waits until Meta has finished processing the video, then returns its preferred thumbnail (a creative needs one).
// v3.0.6: every 10 seconds (was 5): Meta takes a minute or so, and each look counts toward the ad account's limit
async function waitForVideo(videoId, { timeoutMs = 15 * 60 * 1000, everyMs = 10000, onWait = null, ...opts } = {}) {
  const started = Date.now();
  for (;;) {
    const v = await get(`/${videoId}`, { fields: 'status' }, { ...opts, step: 'processing' });
    const s = (v.status && v.status.video_status) || '';
    if (s === 'ready') break;
    if (s === 'error') throw new MetaWriteError("Meta couldn't process this video (it may be damaged or in a format Meta doesn't take).", { status: 502, step: 'processing' });
    if (Date.now() - started > timeoutMs) throw new MetaWriteError('Meta took more than 15 minutes to process this video. Try again later.', { status: 504, step: 'processing' });
    if (onWait) onWait(v.status && v.status.processing_progress);
    await sleep(everyMs);
  }
  const t = await get(`/${videoId}/thumbnails`, { fields: 'uri,is_preferred' }, { ...opts, step: 'processing' });
  const list = t.data || [];
  const best = list.find((x) => x.is_preferred) || list[0];
  if (!best || !best.uri) throw new MetaWriteError("Meta didn't make a thumbnail for this video. Try again in a few minutes.", { status: 502, step: 'processing' });
  return best.uri;
}

// The creative: the video with the ad's text, headline, description, link, display link and button, from the team's Page
// and Instagram account, with Relevant comments on and every other Advantage+ creative enhancement off.
function creativeParams(ad, defaults, videoId, thumbUrl, enhancements) {
  const value = { link: ad.link };
  if (ad.display_link) value.link_caption = ad.display_link; // the "Display link" Ads Manager shows ("wndrr.com")
  const videoData = {
    video_id: videoId,
    image_url: thumbUrl,
    message: ad.primary_text,
    title: ad.headline,
    call_to_action: { type: ad.cta || 'SHOP_NOW', value },
  };
  if (ad.description) videoData.link_description = ad.description;
  return creativeWith(ad, defaults, { video_data: videoData }, enhancements);
}

// v3.1.0: a still image ad: the picture with the same text, headline, description, link, display link and button.
function imageCreativeParams(ad, defaults, imageHash, enhancements, { displayLink = true } = {}) {
  const linkData = {
    image_hash: imageHash,
    link: ad.link,
    message: ad.primary_text,
    name: ad.headline,
    call_to_action: { type: ad.cta || 'SHOP_NOW', value: { link: ad.link } },
  };
  if (ad.description) linkData.description = ad.description;
  if (ad.display_link && displayLink) linkData.caption = ad.display_link; // the "Display link" Ads Manager shows ("wndrr.com")
  return creativeWith(ad, defaults, { link_data: linkData }, enhancements);
}

// What a video's and a still's creative share: the Page and Instagram account, the tracking tags and the enhancements.
function creativeWith(ad, defaults, story, enhancements) {
  const oss = { page_id: defaults.page_id, ...story };
  if (defaults.instagram_user_id) oss.instagram_user_id = defaults.instagram_user_id;
  const params = { name: String(ad.name).slice(0, 250), object_story_spec: oss };
  if (defaults.url_tags) params.url_tags = defaults.url_tags;
  if (enhancements.length) {
    params.degrees_of_freedom_spec = {
      creative_features_spec: Object.fromEntries(enhancements.map((k) => [k, { enroll_status: ENHANCEMENTS_ON.includes(k) ? 'OPT_IN' : 'OPT_OUT' }])),
    };
  }
  return params;
}

// Which enhancement (if any) a Meta error is about, so it can be left out and the creative tried again.
function rejectedEnhancement(err, keys) {
  const text = `${err && err.message}`.toLowerCase();
  // Meta names a refused feature either as its key ("standard_enhancements") or in words ("standard enhancements field").
  return keys.find((k) => text.includes(k.toLowerCase()) || text.includes(k.toLowerCase().replace(/_/g, ' '))) || null;
}

async function createCreative(ad, defaults, videoId, thumbUrl, opts = {}) {
  const r = await makeCreative((keys) => creativeParams(ad, defaults, videoId, thumbUrl, keys), defaults, [...ENHANCEMENTS_OFF, ...ENHANCEMENTS_ON], opts);
  return { id: r.id, enhancements_not_set: r.dropped };
}

// v3.1.0: enhancements Meta has already refused on a still image are left out from then on (until the app restarts), so each costs
// one refused call, not one for every still: every call counts toward the ad account's limit. Stand-in Meta calls (tests) aren't kept.
const imageRefused = new Set();
async function createImageCreative(ad, defaults, imageHash, opts = {}) {
  const keep = !opts.fetchImpl;
  let displayLink = true;
  const r = await makeCreative(
    (keys) => imageCreativeParams(ad, defaults, imageHash, keys, { displayLink }),
    defaults,
    [...IMAGE_ENHANCEMENTS_OFF, ...ENHANCEMENTS_ON].filter((k) => !keep || !imageRefused.has(k)),
    opts,
    {
      onRefused: (k) => { if (keep) imageRefused.add(k); },
      // Meta won't take the display link: the ad is made without it, and says so
      tryWithout: (err) => { if (!displayLink || !/caption/i.test(err.message)) return false; displayLink = false; return true; },
    }
  );
  return { id: r.id, enhancements_not_set: r.dropped, display_link_set: displayLink };
}

async function makeCreative(paramsWith, defaults, enhancements, opts, { onRefused = null, tryWithout = null } = {}) {
  if (!defaults.page_id) throw new MetaWriteError("Couldn't tell which Facebook Page the ads run from. An admin sets META_PAGE_ID.", { status: 409, step: 'creative' });
  let keys = enhancements.slice();
  const dropped = [];
  let igField = 'instagram_user_id';
  for (let attempt = 0; attempt < enhancements.length + 3; attempt += 1) {
    const params = paramsWith(keys);
    if (igField !== 'instagram_user_id' && params.object_story_spec.instagram_user_id) {
      params.object_story_spec[igField] = params.object_story_spec.instagram_user_id;
      delete params.object_story_spec.instagram_user_id;
    }
    try {
      const r = await post(`${accountPath()}/adcreatives`, params, { ...opts, step: 'creative' });
      return { id: r.id, dropped };
    } catch (err) {
      if (err.metaCode !== 100) throw err; // only "invalid parameter" errors are worth another try
      const bad = rejectedEnhancement(err, keys);
      if (bad) { keys = keys.filter((k) => k !== bad); dropped.push(bad); if (onRefused) onRefused(bad); continue; }
      if (tryWithout && tryWithout(err)) continue;
      if (/instagram_user_id/i.test(err.message) && igField === 'instagram_user_id') { igField = 'instagram_actor_id'; continue; }
      if (/creative_features_spec|degrees_of_freedom/i.test(err.message) && keys.length) { dropped.push(...keys); keys = []; continue; }
      throw err;
    }
  }
  throw new MetaWriteError("Meta kept refusing this ad's settings.", { status: 502, step: 'creative' });
}

// How the enhancements ended up on the made creative: ones Meta switched on anyway (it sometimes does) and wanted ones
// (Relevant comments) that aren't on. Shown so someone checks them in Ads Manager. Nothing when Meta can't be read.
async function enhancementCheck(creativeId, opts = {}) {
  try {
    const c = await get(`/${creativeId}`, { fields: 'degrees_of_freedom_spec' }, opts);
    const spec = (c.degrees_of_freedom_spec && c.degrees_of_freedom_spec.creative_features_spec) || {};
    const on = Object.entries(spec).filter(([, v]) => v && v.enroll_status === 'OPT_IN').map(([k]) => k);
    return { left_on: on.filter((k) => !ENHANCEMENTS_ON.includes(k)), not_on: ENHANCEMENTS_ON.filter((k) => !on.includes(k)) };
  } catch (e) {
    return { left_on: [], not_on: [] };
  }
}
const enhancementsLeftOn = async (creativeId, opts = {}) => (await enhancementCheck(creativeId, opts)).left_on;

async function createAd(adSetId, creativeId, name, opts = {}) {
  const r = await post(`${accountPath()}/ads`, {
    name: String(name).slice(0, 400),
    adset_id: adSetId,
    creative: { creative_id: creativeId },
    status: NEW_AD_STATUS,
  }, { ...opts, step: 'ad' });
  return r.id;
}

// A link that opens the ad in Ads Manager.
function adsManagerLink(adId) {
  return `https://adsmanager.facebook.com/adsmanager/manage/ads?act=${accountId()}&selected_ad_ids=${encodeURIComponent(adId)}`;
}

module.exports = {
  GRAPH_API_VERSION, NEW_AD_STATUS, NEW_ADSET_STATUS, ENHANCEMENTS_OFF, ENHANCEMENTS_ON, IMAGE_ENHANCEMENTS_OFF, MetaWriteError,
  configured, notConfigured, accountId,
  readUsage, waitMs, limitState, _resetLimit, adSetTemplate, // v3.0.6
  creativeLibraries, isOldLibrary, // v3.1.8
  findCreativeLibrary, adSets, usedBatchNumbers, adDefaults, productAd,
  uploadImage, createImageCreative, imageCreativeParams, adCopy, // v3.1.0: still image ads
  createAdSet, uploadVideo, waitForVideo, createCreative, creativeParams, rejectedEnhancement, enhancementCheck, enhancementsLeftOn, createAd, adsManagerLink,
  _call: call,
};
