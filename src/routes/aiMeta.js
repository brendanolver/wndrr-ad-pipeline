// AI Ads → Meta (v2.0.9): /api/ai-meta, behind the Editing module.
// Picked AI-made videos on an Upcoming Drops product become ads in a Creative Library campaign (switched on since v2.9.7; paused before):
//   POST /preview     what would be made: each ad's name (the team's Meta template), text, headline, description, link and
//                     button, the Product Type and creator lists, the creative libraries to pick from (v3.1.8: the DROPS one
//                     to start with), its ad sets with the drop's own one suggested, and the Page / Instagram account used. Who is in the video is filled in from the newest
//                     ad already sent from the same footage (v2.1.3), else left for a person to type.
//   POST /library     another creative library was picked: its ad sets, and whether it's on in Meta (v3.1.8)
//   POST /write-copy  new ad text for one video, written by the app's copy assistant (same rules and library as Ad Setup)
//   POST /send        checks every ad, finds or makes the ad set (a new one goes in switched off: v2.9.9), and queues the videos
// The queue (below) sends one video at a time: Meta downloads the full-size file from a 4-hour Dropbox link, processes it,
// then the app makes the creative (Relevant comments on and every other Advantage+ creative enhancement off, the Instagram
// account attached, the team's tracking tags, display link wndrr.com) and the ad, switched on: it runs once Meta has reviewed it, if its ad set and the
// campaign are on. Nothing here changes an ad, ad set or campaign already in Meta, or a budget.
const express = require('express');
const { pool } = require('../db');
const ab = require('../lib/aiBuilder');
const am = require('../lib/aiMeta');
const meta = require('../lib/metaWrite');
const mu = require('../lib/metaUpload');
const store = require('../lib/dropboxStore');
const dbx = require('../lib/dropbox');
const apparelmagic = require('../lib/apparelmagic');
const allProducts = require('../lib/allProducts');
const { deriveProductCode } = apparelmagic;
const vocab = require('../lib/metaMatchingVocab');
const copyAi = require('../lib/copyAi');
const providers = require('../lib/aiProviders');
const captions = require('../lib/captions');
const captionWriter = require('../lib/captionWriter');
const firstColour = require('../lib/firstColour');
const { deriveProductNameAndCategory } = require('../lib/adSetupProduct');
const { computeDropDisplayNames } = require('./drops');
const productPageUrl = require('../lib/productPageUrl');

const router = express.Router();
// A Meta object's own on/off switch (`status`), or null when Meta didn't say.
const onOff = (status) => (status === 'ACTIVE' ? true : status ? false : null);
const MAX_ADS = 30;

function route(handler) {
  return ab.catchErrors(async (req, res, next) => {
    try {
      await handler(req, res, next);
    } catch (err) {
      if (res.headersSent) throw err;
      if (err instanceof copyAi.AiError) {
        const status = { not_configured: 503, workspace_needed: 503, workspace_invalid: 503, workspace_not_found: 503, rate_limited: 429, rejected: 422, billing: 402 }[err.code] || 502;
        return res.status(status).json({ error: err.message, code: err.code });
      }
      if (err instanceof meta.MetaWriteError || (err.status >= 400 && err.status < 500)) {
        return res.status(err.status || 502).json({ error: err.message, code: err.code || err.metaCode || null });
      }
      if (err instanceof dbx.DropboxError) return res.status(502).json({ error: `Dropbox had a problem: ${err.message.replace(/^Dropbox said: /, '')}` });
      throw err;
    }
  });
}

const fail = (status, message, extra = {}) => Object.assign(new Error(message), { status, ...extra });

function productKey(source) {
  const dropId = ab.positiveId(source.drop_id);
  const productCode = String(source.product_code || '').trim().toUpperCase().slice(0, 64);
  if (!dropId || !productCode) throw fail(400, 'Pick a drop product.');
  return { dropId, productCode };
}

const idList = (v) => [...new Set((Array.isArray(v) ? v : []).map(ab.positiveId).filter(Boolean))].slice(0, MAX_ADS);

// The drop, with the name it's shown by (an unnamed drop is "December Drop 2").
async function dropInfo(dropId) {
  const drop = (await pool.query('SELECT id, name, launch_date FROM drops WHERE id = $1', [dropId])).rows[0];
  if (!drop) throw fail(404, "That drop isn't there any more.");
  // An unnamed drop is shown as "December Drop 2": that name finds its ad set ("2026-L December … Drop 2 Creatives").
  drop.label = drop.name || computeDropDisplayNames((await pool.query('SELECT id, name, launch_date FROM drops')).rows).get(drop.id) || null;
  return drop;
}

// v3.2.3: a product that isn't in a drop (a core or older one, from allProducts.js), picked on Meta Upload: the same facts, with no drop.
async function catalogueProductInfo(productCode) {
  const catalogue = await stockCatalogue([productCode]);
  const p = await allProducts.find(pool, productCode, catalogue);
  if (!p) throw fail(404, "That product isn't in the product list any more. Pick another.");
  const codes = p.styleCodes.length ? p.styleCodes : [p.code];
  const { category } = deriveProductNameAndCategory([{ style_code: p.code, name: p.name, category_name: p.category }], null, null, null);
  const styles = codes.map((c) => ({ style_code: c, name: p.name, category_name: p.category || category }));
  const productType = am.productTypeFor({ amCategory: stockCategory(catalogue, codes) || allProducts.typeInName(p.name, am.PRODUCT_TYPES), category });
  const drop = { id: null, name: null, label: null, launch_date: null };
  // productCategory '': adNameSlot has already left out what the type says, so the naming step takes nothing more off the name
  return { drop, styles, fullName: p.name, productName: allProducts.adNameSlot(p.name, productType), productCategory: '', productType, codes, catalogue };
}

// The drop and the product: its name split for Meta naming ("STREAM PANEL" + "BOX FIT TEES"), its full name for the headline.
async function productInfo(dropId, productCode) {
  if (!dropId) return catalogueProductInfo(productCode);
  const drop = await dropInfo(dropId);
  const styles = (await pool.query(
    `SELECT s.style_code, s.name, c.name AS category_name FROM styles s LEFT JOIN categories c ON c.id = s.category_id
      WHERE s.drop_id = $1 ORDER BY s.style_code`, [dropId]
  )).rows.filter((s) => deriveProductCode(s.style_code) === productCode);
  const fullName = styles.length ? styles[0].name : productCode;
  const { name, category } = deriveProductNameAndCategory(styles.length ? styles : [{ style_code: productCode, name: fullName, category_name: null }], drop.label, null, null);
  const codes = styles.map((s) => s.style_code);
  const catalogue = await stockCatalogue(codes);
  const productType = am.productTypeFor({ amCategory: stockCategory(catalogue, codes), category });
  return { drop, styles, fullName, productName: name, productCategory: category, productType, codes, catalogue };
}

// v2.4.0: each colourway's stock on hand (the stock system's cached Map<style code, units>), or null if it isn't set up or
// isn't ready within a few seconds.
async function stockOnHand(styleCodes) {
  if (!styleCodes.length || !apparelmagic.configured()) return null;
  try {
    return await Promise.race([apparelmagic.getStockByStyle(), new Promise((resolve) => setTimeout(() => resolve(null), 8000).unref())]);
  } catch (e) {
    return null;
  }
}

// The stock system's list (cached by the app), or null if it isn't set up or isn't ready within a few seconds.
async function stockCatalogue(styleCodes) {
  if (!styleCodes.length || !apparelmagic.configured()) return null;
  try {
    return await Promise.race([apparelmagic.getStyleCatalogue(), new Promise((resolve) => setTimeout(() => resolve(null), 8000).unref())]);
  } catch (e) {
    return null;
  }
}

// The product's category in the stock system ("BOX FIT TEES"), which is the team's Product Type. Without it the app's own
// category is used instead.
function stockCategory(catalogue, styleCodes) {
  if (!catalogue) return null;
  for (const code of styleCodes) {
    const d = catalogue.get(String(code).trim());
    if (d && d.category) return d.category;
  }
  return null;
}

// v2.3.8: the colour name of each of the given colourways ("White/Navy"), as the stock system has it
// (the web title's colour, else the description's). One it doesn't know is left out.
function stockColours(catalogue, styleCodes) {
  if (!catalogue) return [];
  return styleCodes.map((code) => apparelmagic.resolveColourName(catalogue, String(code).trim())).filter(Boolean);
}

// Names to pick from for "Who's in the video": the team's creators (the filming roster and Ad Matching's list), in capitals
// as the ad names have them, plus "*" (no one on camera, as the team writes it).
async function creatorNames() {
  let list = [];
  try { list = (await vocab.listCreators(pool)).map((c) => am.namePart(c.name)); } catch (e) { list = []; }
  return [...new Set(list.filter((n) => n && n !== am.NO_CREATOR && n !== '*'))].sort().concat('*');
}

// The newest approved (else newest written) ad text for this product from Ad Setup, so the team's own copy is the starting point.
async function approvedCopy(productCode) {
  const rows = (await pool.query(
    `SELECT s.style_code, COALESCE(cs.primary_text, a.selected_primary_text) AS primary_text,
            COALESCE(cs.headline, a.selected_headline) AS headline, a.primary_text_approved, a.updated_at
       FROM ad_setups a
       JOIN ad_setup_products ap ON ap.ad_setup_id = a.id
       JOIN styles s ON s.id = ap.style_id
       LEFT JOIN ad_copy_sets cs ON cs.id = a.copy_set_id
      WHERE s.style_code ILIKE $1 AND COALESCE(cs.primary_text, a.selected_primary_text) IS NOT NULL
      ORDER BY a.primary_text_approved DESC, a.updated_at DESC
      LIMIT 20`, [`${productCode}%`]
  )).rows.filter((r) => deriveProductCode(r.style_code) === productCode && String(r.primary_text).trim());
  return rows[0] ? { primary_text: rows[0].primary_text.trim(), approved: rows[0].primary_text_approved } : null;
}

// The product's videos the browser asked about, with their jobs. Only this product's own AI ads.
async function productVideos(dropId, productCode, ids) {
  if (!ids.length) return [];
  return (await pool.query(
    `SELECT v.id, v.file_path, v.concept_name, v.hook, v.picked, (v.thumb IS NOT NULL) AS has_thumb,
            v.meta_status, v.meta_ad_id, v.meta_ad_name, v.meta_payload, j.id AS job_id, j.runner, j.brief, j.folder_name
       FROM ai_builder_videos v
       JOIN ai_builder_jobs j ON j.id = v.job_id
      WHERE v.id = ANY($3::int[]) AND j.drop_id = $1 AND j.product_code = $2 AND v.hidden_at IS NULL
      ORDER BY v.id`, [dropId, productCode, ids]
  )).rows;
}

const busyOrDone = (v) => ['queued', 'working', 'done'].includes(v.meta_status);

// ---------- v3.1.8: which creative library ----------
// (WNDRR, 29 Dec 2026: "we now have many creative libraries so we need to be able to select which creative library it goes into".)
// What the window shows about one library: whether it's on in Meta, its ad sets (the drop's own one suggested) and the Page and
// Instagram account. settings_from: a library with no ad sets yet; a new one copies its settings from this other library.
async function libraryView(campaign, dropLabel) {
  if (!campaign) return { campaign: null, adsets: [], suggested_adset_id: null, settings_from: null, page: null, instagram: null };
  const [sets, defaults] = await Promise.all([meta.adSets(campaign.id), meta.adDefaults(campaign.id)]);
  const suggested = am.suggestAdSet(sets, dropLabel);
  const from = sets.length ? null : (await adSetToCopy(campaign, sets)).library;
  return {
    // v2.9.7: new ads go in switched on; whether the campaign and each ad set are on in Meta (their own switch), so the window can
    // say when an ad won't run yet. null = Meta didn't say.
    campaign: { id: campaign.id, name: campaign.name, on: onOff(campaign.status) },
    adsets: sets.slice(0, 60).map((s) => ({ id: s.id, name: s.name, ad_count: s.ad_count, created_time: s.created_time, batch: am.batchFromAdSetName(s.name), on: onOff(s.status) })),
    suggested_adset_id: suggested ? suggested.id : null,
    settings_from: from ? from.name : null,
    page: { id: defaults.page_id, name: defaults.page_name },
    instagram: { id: defaults.instagram_user_id, username: defaults.instagram_username },
  };
}

// The ad set a new one copies its settings from: the library's newest, or, in a library with none yet, the newest one in another
// library with the same objective (an ad set's settings only fit a campaign of the same kind).
async function adSetToCopy(campaign, sets) {
  if (sets.length) return { template: sets[0], library: campaign };
  for (const other of await meta.creativeLibraries()) {
    if (other.id === campaign.id || (other.objective || null) !== (campaign.objective || null)) continue;
    const [newest] = await meta.adSets(other.id);
    if (newest) return { template: newest, library: other };
  }
  return { template: null, library: null };
}

// The library an ad goes into: the one picked. A window opened before v3.1.8 doesn't say, so it gets the one it was showing (the newest).
async function pickedLibrary(body) {
  if (!('campaign_id' in (body || {}))) return meta.findCreativeLibrary();
  const id = String(body.campaign_id || '');
  if (!id) throw fail(400, 'Pick a creative library first.');
  const campaign = (await meta.creativeLibraries()).find((c) => c.id === id);
  if (!campaign) throw fail(400, "That creative library isn't in Meta any more. Pick another.");
  return campaign;
}

// The window's pick list, in name order with any OLD one last.
const libraryList = (libraries) => libraries.slice()
  .sort((a, b) => Number(meta.isOldLibrary(a)) - Number(meta.isOldLibrary(b)) || String(a.name).localeCompare(String(b.name)))
  .map((c) => ({ id: c.id, name: c.name }));

// Another library was picked in the window. drop_id: the drop the ads are for, so its own ad set is suggested. (Shared with Meta Upload.)
const libraryRoute = route(async (req, res) => {
  if (!meta.configured()) throw meta.notConfigured();
  const body = req.body || {};
  const campaign = await pickedLibrary({ campaign_id: body.campaign_id });
  const dropId = ab.positiveId(body.drop_id);
  res.json(await libraryView(campaign, dropId ? (await dropInfo(dropId)).label : null));
});
router.post('/library', libraryRoute);

// The creative libraries, the one the window starts on (null: the person picks), and the next free #batch number.
// drop: the ads are for a drop. choose: the window has the pick list (one opened before v3.1.8 doesn't, so it gets the newest library).
// (v2.4.6: shared with Meta Upload.)
async function metaBasics({ drop = false, choose = false } = {}) {
  const libraries = await meta.creativeLibraries();
  const campaign = choose ? am.suggestLibrary(libraries, { drop }) : await meta.findCreativeLibrary();
  // (the picked one's ad sets and Page are asked for at the same time; libraryView then has them already)
  const [used] = await Promise.all([meta.usedBatchNumbers(), ...(campaign ? [meta.adSets(campaign.id), meta.adDefaults(campaign.id)] : [])]);
  // v3.1.9: and the numbers of ads this app has sent, as an ad set they went into may have no number in its name
  const appBatches = (await pool.query(`SELECT GREATEST((SELECT COALESCE(MAX(batch_number), 0) FROM ad_batches),
    (SELECT COALESCE(MAX(substring(meta_payload->>'name' from '^#([0-9]{1,5})_')::int), 0) FROM ai_builder_videos WHERE meta_payload IS NOT NULL),
    (SELECT COALESCE(MAX(substring(meta_payload->>'name' from '^#([0-9]{1,5})_')::int), 0) FROM meta_uploads WHERE meta_payload IS NOT NULL)) AS n`)).rows[0].n;
  const nextBatch = Math.max(Number(appBatches) || 0, ...used, 0) + 1;
  // where a drop product's past ads are, for its text and link when Ad Setup has none
  const dropCampaign = am.suggestLibrary(libraries, { drop: true }) || campaign;
  return { libraries: libraryList(libraries), campaign, dropCampaign, nextBatch };
}

// v2.3.8: a video with a hook starts with the hook copy (am.hookCopy); the others with the product's own copy.
// v2.4.0: "available now in …" names only the colourways with stock on hand (am.inStockCodes).
async function hookTextsFor(videos, info) {
  const colours = videos.some((v) => am.hookLine(v.hook))
    ? stockColours(info.catalogue, am.inStockCodes(info.codes, await stockOnHand(info.codes))) : [];
  const texts = new Map(videos.map((v) => [v.id, am.hookCopy({ hook: v.hook, productName: info.styles.length ? info.fullName : '', colours })]));
  return { colours, texts };
}

// The product's ad text, headline and link: its copy in Ad Setup and its product page; with no copy in Ad Setup, or no
// product page found, the newest Creative Library ad for this product fills the gap.
// needLink false (v3.2.8): every ad already has its own colour's page, so no link is looked up.
async function productCopy({ productCode, fullName, campaignId, needCopy, needLink = true }) {
  const copy = needCopy ? await approvedCopy(productCode) : null;
  let link = null;
  let linkNote = null;
  if (needLink) try {
    const found = await productPageUrl.resolveProductPageUrl(productCode, { db: pool });
    link = found && found.url ? found.url : null;
    linkNote = link ? null : (found && found.message) || null;
  } catch (e) {
    linkNote = "Couldn't look up the product page.";
  }
  const headline = String(fullName || '').toUpperCase();
  let fromAd = null;
  if ((needCopy && !copy) || (needLink && !link)) {
    try { fromAd = await meta.productAd(campaignId, headline); } catch (e) { fromAd = null; }
  }
  const primaryText = copy ? copy.primary_text : (fromAd && fromAd.primary_text) || '';
  if (needLink && !link && fromAd && fromAd.link) { link = fromAd.link; linkNote = null; }
  if (needLink && !link) { // v3.2.4: a core or older product's ads aren't in the drops' library: the page its own newest ad goes to
    try {
      const own = await allProducts.linkFromLastAd(pool, productCode, meta.adCopy);
      if (own) { link = own.url; linkNote = `from this product's last ad (${own.page}). Check it's the right colour.`; }
    } catch (e) { /* the link is left to type, with the note above */ }
  }
  const copySource = !needCopy ? null : copy ? (copy.approved ? 'approved' : 'written') : (fromAd && fromAd.primary_text ? 'creative_library' : null);
  return { headline, primaryText, link, linkNote, copySource, fromAd };
}

// ---------- What would be made ----------
router.post('/preview', route(async (req, res) => {
  const { dropId, productCode } = productKey(req.body || {});
  if (!meta.configured()) throw meta.notConfigured();
  const ids = idList(req.body.video_ids);
  if (!ids.length) throw fail(400, 'Pick at least one ad first.');
  const info = await productInfo(dropId, productCode);
  const videos = await productVideos(dropId, productCode, ids);
  if (!videos.length) throw fail(404, "Those ads aren't on this product.");

  const { libraries, campaign, dropCampaign, nextBatch } = await metaBasics({ drop: true, choose: Boolean(req.body.choose_library) });
  const library = await libraryView(campaign, info.drop.label);

  const { colours, texts: hookTexts } = await hookTextsFor(videos, info);
  const needCopy = videos.some((v) => !hookTexts.get(v.id));
  const { headline, primaryText, link, linkNote, copySource, fromAd } = await productCopy({ productCode, fullName: info.fullName, campaignId: dropCampaign && dropCampaign.id, needCopy });
  // v3.2.9: written by AI once the window is open; a product's own copy in Ad Setup is someone's work, so an ad that starts on it keeps it
  const canWrite = providers.providerConfig(providers.DEFAULT_PROVIDER).configured;
  const mayWrite = (v) => canWrite && (Boolean(hookTexts.get(v.id)) || !['approved', 'written'].includes(copySource));
  const keptText = canWrite ? await captions.kept(pool, 'ai_builder_videos', productCode, videos.map((v) => ({ id: v.id, hook: v.hook, still: false }))) : new Map();
  const date = am.todayInAustralia();
  const creators = await creatorNames();
  // Same footage = same person: who was typed for the newest ad already sent from each footage folder.
  const learned = am.creatorsByFootage((await pool.query(
    `SELECT btrim(v.meta_payload->>'creator') AS creator, v.meta_sent_at, j.runner, j.folder_name, j.brief->'cloud'->>'footage_path' AS footage_path
       FROM ai_builder_videos v JOIN ai_builder_jobs j ON j.id = v.job_id
      WHERE v.meta_sent_at IS NOT NULL AND btrim(COALESCE(v.meta_payload->>'creator', '')) <> ''
      ORDER BY v.meta_sent_at DESC
      LIMIT 500`
  )).rows);
  const groups = new Map(); // footage -> a small number, so the window can tell which ads share footage
  const items = videos.map((v) => {
    const key = am.footageKey(v);
    if (key && !groups.has(key)) groups.set(key, groups.size + 1);
    // A video sent before that didn't reach Meta keeps who was typed for it; else the same footage's newest name.
    const own = (v.meta_payload && v.meta_payload.creator) || '';
    const fromFootage = key ? learned.get(key) || '' : '';
    const creator = own || fromFootage;
    return {
      video_id: v.id,
      has_thumb: v.has_thumb,
      concept_name: v.concept_name,
      hook: v.hook,
      picked: v.picked,
      already: busyOrDone(v) ? v.meta_status : null,
      meta_ad_name: v.meta_ad_name,
      name: am.aiAdName({ date, productName: info.productName, productCategory: info.productCategory, productType: info.productType, hook: v.hook, conceptName: v.concept_name, creator }),
      creator,
      creator_from: own ? 'this_video' : (fromFootage ? 'same_footage' : null),
      footage_group: key ? groups.get(key) : null,
      product_type: info.productType || '',
      primary_text: (mayWrite(v) && keptText.get(v.id)) || hookTexts.get(v.id) || primaryText,
      text_from_hook: !!hookTexts.get(v.id),
      text_note: mayWrite(v) && keptText.has(v.id) ? captions.NOTE : '',
      write_caption: mayWrite(v) && !keptText.has(v.id),
      caption_group: productCode,
      headline,
      description: am.DROP_DESCRIPTION,
      link: link || '',
      cta: 'SHOP_NOW',
    };
  });

  res.json({
    libraries, // v3.1.8: to pick from
    drop_id: info.drop.id,
    ...library,
    next_batch: nextBatch, // v3.1.9
    new_adset_name: am.newAdSetName({ dropName: info.drop.label, launchDate: info.drop.launch_date, batchNumber: nextBatch }),
    copy_source: copySource,
    copy_from_ad: copySource === 'creative_library' && fromAd ? fromAd.ad_name : null,
    hook_copy: { ads: videos.length - videos.filter((v) => !hookTexts.get(v.id)).length, colours: colours.length > 0 },
    link_note: linkNote,
    display_link: am.DISPLAY_LINK,
    product_types: [...new Set([...(info.productType ? [info.productType] : []), ...am.SEND_TYPES])],
    creators,
    cta_options: am.CTA_OPTIONS,
    can_write_copy: canWrite,
    written_by_ai: items.some((it) => it.write_caption || it.text_note),
    items,
  });
}));

// ---------- New ad text for one video ----------
// v3.2.9: written by src/lib/captionWriter.js from the caption sheet, the best-selling ads' own words and the product's page; nothing the
// app has no record of, such as a discount or a fabric weight, is kept. previous = texts already shown, so the new ones differ.
router.post('/write-copy', route(async (req, res) => {
  const { dropId, productCode } = productKey(req.body || {});
  const videoId = ab.positiveId(req.body.video_id);
  const [video] = videoId ? await productVideos(dropId, productCode, [videoId]) : [];
  if (!video) throw fail(404, "That ad isn't on this product.");
  res.json({ options: await writeCopyOptions({ dropId, productCode, video, previous: req.body.previous }) });
}));

// v3.2.9: what the caption writer may say about a product: its name, the colours in stock, the features every colour has on its own page of the website, and
// whether it's new (its drop launched in the last 60 days, or hasn't yet; with no drop it's an established product, so nothing may call it new).
const NEW_DAYS = 60;
const DAY = 24 * 60 * 60 * 1000;
// An older style back in a drop isn't new (W24IK018 in the November 2026 drop): the year in its code is before the drop's season.
function isNewRelease({ drop, codes }, now = Date.now()) {
  const launch = drop && drop.id && drop.launch_date ? new Date(drop.launch_date).getTime() : NaN;
  if (Number.isNaN(launch) || now - launch >= NEW_DAYS * DAY) return false;
  const season = new Date(launch - 90 * DAY).getUTCFullYear() % 100;
  const year = /^[A-Z]+(\d\d)/i.exec(String((codes || [])[0] || ''));
  return !year || Number(year[1]) >= season;
}
async function captionSubject(info) {
  const all = stockColours(info.catalogue, info.codes);
  const site = Promise.race([
    firstColour.coloursFor(info.fullName, { colourNames: all }).catch(() => []),
    new Promise((r) => { setTimeout(() => r([]), 9000).unref(); }),
  ]);
  const [stock, pages] = await Promise.all([stockOnHand(info.codes), site]);
  const inStock = stockColours(info.catalogue, am.inStockCodes(info.codes, stock));
  const colours = inStock.length ? inStock : (pages || []).filter((c) => c.available).map((c) => c.colour);
  return {
    name: am.productTitle(info.fullName), colours: [...new Set(colours.map((c) => String(c).toLowerCase()))],
    features: captionWriter.featuresFrom(pages || []), isNew: isNewRelease(info),
  };
}
function needWriter() {
  if (!providers.providerConfig(providers.DEFAULT_PROVIDER).configured) throw fail(503, "The app can't write ad text yet: the AI key isn't set up on the server.", { code: 'ai_not_configured' });
}

// Three new ad texts for one ad of a product or a bundle (shared with Meta Upload). video = { id, hook, still }.
async function writeCopyOptions({ dropId, productCode, bundle = null, video, previous }) {
  needWriter();
  const subject = bundle ? { bundle } : await captionSubject(await productInfo(dropId, productCode));
  return captions.options(pool, { subject, video: { id: video.id, hook: video.hook, still: !!video.still }, previous });
}

// v3.2.9: the first text of each ad picked, asked for by the window once it's open. { captions: [{ video_id, text }] }; text null leaves the box as it is.
router.post('/captions', route(async (req, res) => {
  const { dropId, productCode } = productKey(req.body || {});
  needWriter();
  const videos = await productVideos(dropId, productCode, idList(req.body.video_ids));
  if (!videos.length) throw fail(404, "Those ads aren't on this product.");
  const subject = await captionSubject(await productInfo(dropId, productCode));
  const out = await captions.first(pool, 'ai_builder_videos', { what: productCode, subject, videos: videos.map((v) => ({ id: v.id, hook: v.hook, still: false })) });
  res.json({ captions: out.map((c) => ({ video_id: c.id, text: c.text, note: captions.NOTE })) });
}));

// ---------- Make them (switched on) ----------
router.post('/send', route(async (req, res) => {
  const { dropId, productCode } = productKey(req.body || {});
  if (!meta.configured()) throw meta.notConfigured();
  const raw = Array.isArray(req.body.ads) ? req.body.ads.slice(0, MAX_ADS) : [];
  if (!raw.length) throw fail(400, 'No ads to send.');
  const cleaned = raw.map(am.cleanAd);
  const videos = await productVideos(dropId, productCode, cleaned.map((c) => c.ad.video_id).filter(Boolean));
  const byId = new Map(videos.map((v) => [v.id, v]));
  const problems = [];
  cleaned.forEach((c, i) => {
    const v = byId.get(c.ad.video_id);
    const list = [...c.problems];
    if (!v) list.push("This ad isn't on this product.");
    else if (busyOrDone(v)) list.push(v.meta_status === 'done' ? 'This video is already in Meta.' : 'This video is already being sent.');
    if (list.length) problems.push({ index: i, video_id: c.ad.video_id, problems: list });
  });
  const names = cleaned.map((c) => c.ad.name.toLowerCase());
  names.forEach((n, i) => { if (n && names.indexOf(n) !== i) problems.push({ index: i, video_id: cleaned[i].ad.video_id, problems: ['Two ads have the same name. Change one.'] }); });

  const { campaign, adSet: chosen, sets, batch } = await chooseAdSet(req.body);
  if (problems.length) return res.status(400).json({ error: 'Some ads need fixing first.', problems });
  const adSet = chosen.id ? chosen : { id: await meta.createAdSet(campaign.id, chosen.name, (await adSetToCopy(campaign, sets)).template), name: chosen.name };

  let queued = 0;
  for (const c of cleaned) {
    const ad = { ...c.ad, name: am.withBatch(c.ad.name, batch), campaign_id: campaign.id };
    const r = await pool.query(
      `UPDATE ai_builder_videos SET meta_status = 'queued', meta_step = NULL, meta_error = NULL, meta_warnings = '[]'::jsonb,
              meta_payload = $2, meta_adset_id = $3, meta_adset_name = $4, meta_ad_name = $5,
              meta_sent_by_user_id = $6, meta_sent_at = now(), meta_done_at = NULL
        WHERE id = $1 AND (meta_status IS NULL OR meta_status = 'failed')`,
      [ad.video_id, JSON.stringify(ad), adSet.id, adSet.name, ad.name, req.user ? req.user.id : null]
    );
    queued += r.rowCount;
  }
  kick();
  res.json({ queued, campaign: { id: campaign.id, name: campaign.name }, adset: { id: adSet.id, name: adSet.name, new: !chosen.id } }); // new: made now, switched off (v2.9.9)
}));

// The ad set: one of the picked creative library's, or a new one. Every ad name starts with the #batch number in the ad set's name. v3.1.9:
// most ad sets in CORE, UGC and BUNDLES & PROMOTIONS have none ("#K - HALO TRACKSHORT"), and the team's ads in them still start with one
// ("#328_26-WK42_…"), so for those it's the number typed in the window (the next free one unless someone changes it).
// A new one isn't made here (adSet.id is null): the caller makes it once every ad has been checked.
// body: { campaign_id, adset: { id } or { name }, batch }
async function chooseAdSet(body) {
  const want = (body && body.adset) || {};
  const campaign = await pickedLibrary(body);
  const sets = await meta.adSets(campaign.id);
  let adSet = null;
  if (want.id) {
    adSet = sets.find((s) => s.id === String(want.id));
    if (!adSet) throw fail(400, `That ad set isn't in ${campaign.name || 'that creative library'} any more. Pick another.`);
  } else {
    const name = String(want.name || '').replace(/\s+/g, ' ').trim().slice(0, 250);
    if (!name) throw fail(400, 'Pick an ad set, or type a name for a new one.');
    adSet = sets.find((s) => s.name.trim().toLowerCase() === name.toLowerCase()) || { id: null, name };
  }
  const batch = am.batchFromAdSetName(adSet.name) || am.batchTyped(body && body.batch);
  if (!batch) throw fail(400, `"${adSet.name}" has no #number in its name, so type the batch number the ad names start with, like 349. (No box for it? Refresh the page.)`);
  return { campaign, sets, adSet, batch };
}

// ---------- The queue: one video at a time ----------
let running = false;

// The Page, Instagram account and tracking tags for an ad (kept 10 minutes in lib/metaWrite.js). v3.1.8: from the library it goes into.
async function accountDefaults(campaignId) {
  return meta.adDefaults(campaignId || (await meta.findCreativeLibrary()).id);
}

// v2.4.6: two kinds of video share the queue: the AI's (ai_builder_videos) and the ones dragged into Meta Upload (meta_uploads).
// Both tables have the same meta_* columns; only where the file is in Dropbox differs.
const QUEUES = [
  {
    table: 'ai_builder_videos',
    columns: 'id, job_id, file_path, meta_payload, meta_adset_id, meta_video_id, meta_creative_id',
    async dropboxPath(v, base) {
      const job = (await pool.query('SELECT id, runner, brief, folder_name FROM ai_builder_jobs WHERE id = $1', [v.job_id])).rows[0];
      return am.videoDropboxPath(job, v, base);
    },
  },
  {
    table: 'meta_uploads',
    columns: 'id, file_name, file_path, meta_payload, meta_adset_id, meta_video_id, meta_image_hash, meta_creative_id', // file_name: a still or a video (v3.1.0)
    async dropboxPath(v) {
      return v.file_path || null;
    },
  },
];

// v3.1.0: the whole still, from Dropbox (30 MB at most, checked when it was uploaded). Meta takes a picture in the call itself.
async function readStill(client, filePath) {
  let file;
  try {
    file = await client.openDownload(filePath);
  } catch (err) {
    if (err.status === 409) throw new meta.MetaWriteError("The still isn't in Dropbox where it was saved (it may have been moved or renamed).", { status: 409 });
    throw err;
  }
  const parts = [];
  let size = 0;
  for await (const part of file.stream) {
    size += part.length;
    if (size > mu.MAX_STILL_BYTES) { file.stream.destroy(); throw new meta.MetaWriteError('That still is over 30 MB, which is more than Meta takes. Export a smaller one.', { status: 400 }); }
    parts.push(part);
  }
  return Buffer.concat(parts);
}

async function processOne() {
  for (const q of QUEUES) {
    if (await processFrom(q)) return true;
  }
  return false;
}

async function processFrom({ table, columns, dropboxPath }) {
  const setStep = (id, step) => pool.query(`UPDATE ${table} SET meta_step = $2 WHERE id = $1`, [id, step]);
  const v = (await pool.query(
    `UPDATE ${table} SET meta_status = 'working', meta_step = 'upload', meta_error = NULL
      WHERE id = (SELECT id FROM ${table} WHERE meta_status = 'queued' ORDER BY meta_sent_at, id LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING ${columns}`
  )).rows[0];
  if (!v) return false;
  try {
    const ad = v.meta_payload || {};
    if (!v.meta_adset_id || !ad.name) throw new meta.MetaWriteError('This ad lost its details. Send it again.', { status: 400 });
    const still = mu.isStill(v.file_name); // v3.1.0: an image ad. Meta needs no time to process a picture, so it goes straight on to the ad
    let imageHash = v.meta_image_hash;
    if (still && !imageHash) {
      if (!v.file_path) throw new meta.MetaWriteError("Couldn't tell where this still is in Dropbox.", { status: 409 });
      const { client } = await store.connected();
      imageHash = await meta.uploadImage(await readStill(client, v.file_path));
      await pool.query(`UPDATE ${table} SET meta_image_hash = $2 WHERE id = $1`, [v.id, imageHash]);
    }
    let videoId = v.meta_video_id;
    if (!still && !videoId) {
      const { client, base } = await store.connected();
      const filePath = await dropboxPath(v, base);
      if (!filePath) throw new meta.MetaWriteError("Couldn't tell where this video is in Dropbox.", { status: 409 });
      let link;
      try {
        link = await client.temporaryLink(filePath);
      } catch (err) {
        if (err.status === 409) throw new meta.MetaWriteError("The video file isn't in Dropbox where it was saved (it may have been moved or renamed).", { status: 409 });
        throw err;
      }
      videoId = await meta.uploadVideo(link, ad.name);
      await pool.query(`UPDATE ${table} SET meta_video_id = $2 WHERE id = $1`, [v.id, videoId]);
    }
    let thumb = null;
    if (!still) {
      await setStep(v.id, 'processing');
      thumb = await meta.waitForVideo(videoId);
    }
    await setStep(v.id, 'creative');
    const defaults = await accountDefaults(ad.campaign_id);
    const creative = still
      ? await meta.createImageCreative(ad, defaults, imageHash)
      : await meta.createCreative(ad, defaults, videoId, thumb);
    await pool.query(`UPDATE ${table} SET meta_creative_id = $2, meta_step = $3 WHERE id = $1`, [v.id, creative.id, 'ad']);
    const adId = await meta.createAd(v.meta_adset_id, creative.id, ad.name);
    const check = await meta.enhancementCheck(creative.id);
    const warnings = [];
    if (check.left_on.length) warnings.push(`Meta left these switched on, so check them in Ads Manager: ${check.left_on.join(', ')}.`);
    if (check.not_on.includes('inline_comment')) warnings.push("Relevant comments didn't switch on, so switch it on in Ads Manager.");
    if (creative.display_link_set === false) warnings.push(`Meta didn't take the display link (${ad.display_link}), so add it in Ads Manager.`);
    if (!defaults.instagram_user_id) warnings.push("No Instagram account was found, so attach it in Ads Manager.");
    await pool.query(
      `UPDATE ${table} SET meta_status = 'done', meta_step = NULL, meta_ad_id = $2, meta_warnings = $3, meta_done_at = now() WHERE id = $1`,
      [v.id, adId, JSON.stringify(warnings)]
    );
    // v2.6.8: the product concept is Uploaded to Meta on its product page (lib/productionStatus.js), in the background
    if (table === 'ai_builder_videos') require('../lib/productionStatus').metaDoneLater(pool, v.id);
    else if (still) require('../lib/productionStatus').stillDoneLater(pool, v.id); // v3.1.0: a still from its concept's row, the same
  } catch (err) {
    // v3.0.6: Meta's limit for the ad account is used up: the ad goes back in the queue (keeping the video already in Meta) and the
    // queue carries on by itself when Meta says the limit is back. Nothing is made twice: Meta refused this step, so it wasn't made.
    if (err && err.rateLimited) {
      const at = new Date(Date.now() + meta.waitMs()).toLocaleTimeString('en-AU', { timeZone: 'Australia/Sydney', hour: 'numeric', minute: '2-digit' });
      await pool.query(`UPDATE ${table} SET meta_status = 'queued', meta_step = 'waiting', meta_error = $2 WHERE id = $1`,
        [v.id, `Meta's limit for this ad account is used up for now. This ad carries on by itself at about ${at}.`]);
      return true;
    }
    const known = err instanceof meta.MetaWriteError || err instanceof dbx.DropboxError || (err.status >= 400 && err.status < 500);
    if (!known) console.error('ai-meta: sending a video failed', err);
    const message = known ? String(err.message).replace(/^Dropbox said: /, 'Dropbox: ') : 'Something went wrong while sending this ad.';
    await pool.query(`UPDATE ${table} SET meta_status = 'failed', meta_error = $2 WHERE id = $1`, [v.id, message.slice(0, 500)]);
  }
  return true;
}

// Works through the queue in the background. Safe to call any time; only one run at once.
// v3.0.6: while Meta's limit for the ad account is used up it stops, and starts again by itself when Meta says it's back.
let laterTimer = null;
function kickLater(ms) {
  if (laterTimer) clearTimeout(laterTimer);
  laterTimer = setTimeout(() => { laterTimer = null; kick(); }, ms + 15 * 1000);
  if (laterTimer.unref) laterTimer.unref();
}
function kick() {
  if (running) return;
  running = true;
  (async () => {
    try {
      for (;;) {
        const wait = meta.waitMs();
        if (wait > 0) {
          const left = (await pool.query(`SELECT 1 FROM ai_builder_videos WHERE meta_status = 'queued' UNION ALL SELECT 1 FROM meta_uploads WHERE meta_status = 'queued' LIMIT 1`)).rows.length;
          if (left) kickLater(wait);
          break;
        }
        if (!(await processOne())) break;
      }
    } catch (err) {
      console.error('ai-meta queue stopped', err);
    } finally {
      running = false;
    }
  })();
}

// At start-up: a video the app was part-way through when it stopped goes back in the queue, except one that had
// reached "make the ad" (it may already be in Meta), which is marked failed so a person checks first.
async function startQueue() {
  try {
    for (const { table } of QUEUES) {
      await pool.query(
        `UPDATE ${table} SET meta_status = 'failed', meta_error = 'The app restarted while making this ad. Check Ads Manager before sending it again.'
          WHERE meta_status = 'working' AND meta_step = 'ad'`
      );
      await pool.query(`UPDATE ${table} SET meta_status = 'queued' WHERE meta_status = 'working'`);
    }
  } catch (err) {
    console.error('ai-meta: could not tidy the queue at start-up', err);
  }
  kick();
  setInterval(kick, 60 * 1000).unref();
}

module.exports = {
  router, startQueue, kick, _processOne: processOne,
  // v2.4.6: shared with Meta Upload (src/routes/metaUpload.js)
  route, fail, idList, MAX_ADS, busyOrDone, dropInfo, productInfo, creatorNames, metaBasics, hookTextsFor, stockColours, productCopy, writeCopyOptions, captionSubject, isNewRelease, needWriter, chooseAdSet,
  libraryView, libraryRoute, adSetToCopy, // v3.1.8
};
