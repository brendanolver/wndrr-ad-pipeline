// v2.0.9: AI Ads → Meta. Picked AI-made videos become ads in the Creative Library (switched on since v2.9.7; paused before).
// Meta is stood in for by a fake fetch: nothing here reaches Meta, Dropbox or a database.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const am = require('../src/lib/aiMeta');
const meta = require('../src/lib/metaWrite');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const TOKEN = 'test-write-token-123';

function withEnv(env, fn) {
  const before = {};
  Object.keys(env).forEach((k) => { before[k] = process.env[k]; if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k]; });
  const restore = () => Object.keys(env).forEach((k) => { if (before[k] === undefined) delete process.env[k]; else process.env[k] = before[k]; });
  try {
    const r = fn();
    if (r && typeof r.then === 'function') return r.finally(restore);
    restore();
    return r;
  } catch (e) { restore(); throw e; }
}
const metaEnv = (fn) => withEnv({ META_WRITE_TOKEN: TOKEN, META_AD_ACCOUNT_ID: '2336887073101033', META_PAGE_ID: undefined, META_INSTAGRAM_USER_ID: undefined, META_URL_TAGS: undefined, META_CREATIVE_LIBRARY_CAMPAIGN_ID: undefined }, fn);

// A fake Meta: records every call and answers from `answer(method, path, params)`.
function fakeMeta(answer) {
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    const u = new URL(url);
    const method = opts.method || 'GET';
    const params = Object.fromEntries(method === 'GET' ? u.searchParams : new URLSearchParams(opts.body));
    const p = u.pathname.replace(/^\/v\d+\.\d+/, '');
    calls.push({ method, path: p, params });
    const out = await answer(method, p, params, calls);
    const status = out && out.error ? 400 : 200;
    return { ok: status === 200, status, json: async () => out };
  };
  return { calls, fetchImpl };
}

// ---------- names and ad sets ----------

test('drop names: month and drop number', () => {
  assert.deepEqual(am.parseDrop('DECEMBER DROP 2'), { month: 11, dropNumber: 2 });
  assert.deepEqual(am.parseDrop('January Drop 1'), { month: 0, dropNumber: 1 });
  assert.deepEqual(am.parseDrop('Hewitt Tee'), { month: null, dropNumber: null });
  assert.equal(am.batchFromAdSetName('2027-A January #348 Drop 2 Creatives'), 348);
  assert.equal(am.batchFromAdSetName('2026-K Black Friday #343 Extra Mid Sale Offers'), 343);
  assert.equal(am.batchFromAdSetName('No number here'), null);
});

test('the drop\'s own ad set is suggested (same month and drop number, newest first), never a guess', () => {
  const sets = [
    { id: '1', name: '2027-A January #348 Drop 2 Creatives' },
    { id: '2', name: '2027-A January #347 Drop 1 Creatives' },
    { id: '3', name: '2026-L December Injection #345 Drop 2 Creatives' },
    { id: '4', name: '2026-L December Injection #344 Drop 1 Creatives' },
  ];
  assert.equal(am.suggestAdSet(sets, 'DECEMBER DROP 2').id, '3');
  assert.equal(am.suggestAdSet(sets, 'January Drop 1').id, '2');
  assert.equal(am.suggestAdSet(sets, 'MARCH DROP 1'), null);
  assert.equal(am.suggestAdSet(sets, 'Hewitt Tee'), null, 'no month or drop number: no suggestion');
  assert.equal(am.suggestAdSet([{ id: '9', name: 'January Drop 12 Creatives' }], 'January Drop 1'), null, 'drop 1 is not drop 12');
});

test('a new ad set is named in the team\'s style: year-letter month #batch Drop n Creatives', () => {
  assert.equal(am.newAdSetName({ dropName: 'FEBRUARY DROP 1', launchDate: '2027-02-05', batchNumber: 349 }), '2027-B February #349 Drop 1 Creatives');
  assert.equal(am.newAdSetName({ dropName: 'DECEMBER DROP 2', launchDate: '2026-12-10', batchNumber: 350 }), '2026-L December #350 Drop 2 Creatives');
  assert.equal(am.newAdSetName({ dropName: 'JANUARY DROP 1', launchDate: '2026-12-29', batchNumber: 351 }), '2027-A January #351 Drop 1 Creatives', 'a January drop launching in late December is next year\'s');
  assert.match(am.newAdSetName({ dropName: 'Hewitt Tee', launchDate: '2027-01-20', batchNumber: 352 }), /^2027-A January #352 Hewitt Tee Creatives$/);
});

test('an AI ad\'s name follows the team\'s Meta template: their Product Type, "?" for the creator until typed, the batch from the ad set', () => {
  const name = am.aiAdName({ date: '2026-12-03', productName: 'STREAM PANEL', productCategory: 'BOX FIT TEE', productType: 'BOX FIT TEES', hook: 'Summer just got louder', conceptName: 'Rug Drop' });
  assert.match(name, /^#—_26-WK49_03-12_STREAM PANEL_BOX FIT TEES_[A-Z ]+_Video_Single_\?_RUG DROP_Product$/);
  assert.match(am.withNamePart(name, 'creator', 'zach carr'), /_Video_Single_ZACH CARR_RUG DROP_Product$/, 'the creator slot is 3rd from the end, in capitals');
  assert.match(am.withNamePart(name, 'type', 'heavy_weight tees'), /^#—_26-WK49_03-12_STREAM PANEL_HEAVY WEIGHT TEES_/, 'no "_" can split a slot');
  assert.equal(am.withNamePart('a rewritten name', 'creator', 'MARK'), 'a rewritten name', 'a name not in the template is left alone');
  const typed = am.aiAdName({ date: '2026-12-03', productName: 'STREAM PANEL', productCategory: 'BOX FIT TEE', productType: 'BOX FIT TEES', hook: 'x', conceptName: 'Rug Drop', creator: 'Mark' });
  assert.match(typed, /_Video_Single_MARK_RUG DROP_Product$/);
  const withNum = am.withBatch(name, 348);
  assert.match(withNum, /^#348_26-WK49_03-12_STREAM PANEL_BOX FIT TEES_/);
  assert.equal(am.withBatch(withNum, 349).slice(0, 5), '#349_', 'changing the ad set changes the number');
  assert.equal(am.withBatch('no prefix', 7), '#7_no prefix');
});

test('today is the team\'s date in Australia, not the server\'s UTC date', () => {
  assert.equal(am.todayInAustralia(new Date('2026-12-03T20:30:00Z')), '2026-12-04');
  assert.equal(am.todayInAustralia(new Date('2026-12-03T02:00:00Z')), '2026-12-03');
});

test('where a video is in Dropbox: cloud jobs under their own output folder, Mac jobs under 2. ADS OUT', () => {
  const cloudJob = { runner: 'cloud', brief: { cloud: { output_root: '/KOH/WNDRR/AI ADS BUILDER/2. ADS OUT/DECEMBER DROP 2/STREAM PANEL BOX FIT TEE/RUG DROP/' } } };
  assert.equal(am.videoDropboxPath(cloudJob, { file_path: 'Run 12 - 2026-12-03/video-1.mp4' }, '/KOH/WNDRR'),
    '/KOH/WNDRR/AI ADS BUILDER/2. ADS OUT/DECEMBER DROP 2/STREAM PANEL BOX FIT TEE/RUG DROP/Run 12 - 2026-12-03/video-1.mp4');
  assert.equal(am.videoDropboxPath({ runner: 'mac', folder_name: 'CHOP CHOP TEE' }, { file_path: 'rug-drop/v1.mp4' }, '/KOH/WNDRR'),
    '/KOH/WNDRR/AI ADS BUILDER/2. ADS OUT/CHOP CHOP TEE/rug-drop/v1.mp4');
  assert.equal(am.videoDropboxPath(cloudJob, { file_path: '../../secret.mp4' }, '/KOH/WNDRR'), null, 'no climbing out of the folder');
  assert.equal(am.videoDropboxPath({ runner: 'cloud', brief: {} }, { file_path: 'a.mp4' }, '/x'), null);
});

test('every ad is checked before it can be sent: who is in it, batch number, text, headline, a real link', () => {
  const ok = am.cleanAd({ video_id: 5, name: '#348_26-WK49_x', creator: 'Mark', primary_text: ' Hello ', headline: 'TEE', link: 'https://www.wndrr.com/products/x', cta: 'SHOP_NOW' });
  assert.deepEqual(ok.problems, []);
  assert.equal(ok.ad.primary_text, 'Hello');
  assert.equal(ok.ad.creator, 'MARK');
  assert.equal(ok.ad.description, 'Elevate your everyday', 'a drop ad\'s description is the team\'s line unless someone changes it');
  assert.equal(ok.ad.display_link, 'wndrr.com');
  const bad = am.cleanAd({ video_id: 5, name: '#—_26-WK49_x', primary_text: '', headline: '', link: 'javascript:alert(1)', cta: 'BUY_EVERYTHING' });
  assert.equal(bad.problems.length, 5);
  assert.match(bad.problems.join(' '), /who's in the video/);
  assert.equal(bad.ad.cta, 'SHOP_NOW', 'an unknown button falls back to Shop Now');
  assert.deepEqual(am.cleanAd({ video_id: 5, name: '#348_x', creator: '?', primary_text: 'a', headline: 'b', link: 'https://x.com' }).problems, ["Type who's in the video (or * if no one is)."], 'the "?" placeholder is not a creator');
  assert.equal(am.cleanAd({ video_id: 5, creator: 'x', cta: 'learn_more' }).ad.cta, 'LEARN_MORE');
  assert.equal(am.cleanAd({ video_id: 5, creator: 'x', description: 'Bundle deal!' }).ad.description, 'Bundle deal!');
  // what was typed is written into the name, so the two can't disagree
  const named = am.cleanAd({ video_id: 5, name: '#348_26-WK49_03-12_STREAM PANEL_BOX FIT TEE_HOOK_Video_Single_?_RUG DROP_Product', creator: 'max', product_type: 'Box Fit Tees', primary_text: 'a', headline: 'b', link: 'https://x.com' });
  assert.equal(named.ad.name, '#348_26-WK49_03-12_STREAM PANEL_BOX FIT TEES_HOOK_Video_Single_MAX_RUG DROP_Product');
});

test('Product Type: the stock system\'s category, else the app\'s category made plural and matched to the team\'s list', () => {
  assert.equal(am.productTypeFor({ amCategory: 'box fit tees', category: 'Box Fit Tee' }), 'BOX FIT TEES');
  assert.equal(am.productTypeFor({ amCategory: '', category: 'Box Fit Tee' }), 'BOX FIT TEES');
  assert.equal(am.productTypeFor({ amCategory: null, category: 'Short' }), 'SHORTS');
  assert.equal(am.productTypeFor({ amCategory: null, category: 'Sweats' }), 'SWEATS');
  assert.equal(am.productTypeFor({ amCategory: null, category: null }), null);
  assert.ok(am.PRODUCT_TYPES.includes('HEAVY WEIGHT TEES') && am.PRODUCT_TYPES.includes('L/S TOPS'));
});

// ---------- the Meta write client ----------

test('not set up: a plain message, and nothing is sent', async () => {
  await withEnv({ META_WRITE_TOKEN: undefined, META_AD_ACCOUNT_ID: '1' }, async () => {
    assert.equal(meta.configured(), false);
    const { calls, fetchImpl } = fakeMeta(() => ({}));
    await assert.rejects(meta.createAd('1', '2', 'x', { fetchImpl }), (e) => e.status === 409 && /META_WRITE_TOKEN/.test(e.message));
    assert.equal(calls.length, 0);
  });
});

test('v2.9.7: an ad is created switched on; a status sent anywhere but a new ad or ad set (switching on or off something already in Meta) is refused before Meta is called', async () => {
  await metaEnv(async () => {
    const { calls, fetchImpl } = fakeMeta(() => ({ id: 'ad_1' }));
    assert.equal(await meta.createAd('adset_9', 'cr_7', '#348_name', { fetchImpl }), 'ad_1');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, 'POST');
    assert.equal(calls[0].path, '/act_2336887073101033/ads');
    assert.equal(calls[0].params.status, 'ACTIVE');
    assert.deepEqual(JSON.parse(calls[0].params.creative), { creative_id: 'cr_7' });
    assert.equal(calls[0].params.access_token, TOKEN, 'the write token is used');
    const refused = /only sets a status when it creates an ad \(on\) or an ad set \(off\)/;
    for (const path of ['/ad_123', '/adset_9', '/camp_1', '/act_2336887073101033/campaigns', '/act_1/ads']) {
      await assert.rejects(meta._call('POST', path, { status: 'ACTIVE' }, { fetchImpl }), refused, path);
      await assert.rejects(meta._call('POST', path, { status: 'PAUSED' }, { fetchImpl }), refused, path);
    }
    await assert.rejects(meta._call('POST', '/act_2336887073101033/ads', { status: 'PAUSED' }, { fetchImpl }), refused, 'a new ad: only on');
    // v2.9.9 (WNDRR, 18 Dec 2026: "the ad set is to never be switched on, only the ad")
    await assert.rejects(meta._call('POST', '/act_2336887073101033/adsets', { status: 'ACTIVE' }, { fetchImpl }), refused, 'a new ad set is never switched on');
    await assert.rejects(meta._call('POST', '/act_2336887073101033/adsets', { status: 'DELETED' }, { fetchImpl }), refused);
    assert.equal(calls.length, 1, 'no refused call reached Meta');
  });
});

test('a new ad set copies the newest ad set\'s settings, goes in switched off (never on: v2.9.9), and has no budget (the campaign has it)', async () => {
  await metaEnv(async () => {
    const { calls, fetchImpl } = fakeMeta(() => ({ id: 'as_1' }));
    const template = {
      optimization_goal: 'VALUE', billing_event: 'IMPRESSIONS', destination_type: 'UNDEFINED',
      promoted_object: { pixel_id: '523862621752408', custom_event_type: 'PURCHASE' },
      targeting: { geo_locations: { countries: ['AU'] }, age_min: 18, age_max: 65, targeting_relaxation_types: { lookalike: 0 } },
    };
    await meta.createAdSet('camp_1', '2027-B February #349 Drop 1 Creatives', template, { fetchImpl });
    const p = calls[0].params;
    assert.equal(calls[0].path, '/act_2336887073101033/adsets');
    assert.equal(p.status, 'PAUSED');
    assert.equal(p.campaign_id, 'camp_1');
    assert.equal(p.optimization_goal, 'VALUE');
    assert.equal(JSON.parse(p.promoted_object).pixel_id, '523862621752408');
    assert.deepEqual(JSON.parse(p.targeting).geo_locations, { countries: ['AU'] });
    assert.equal(JSON.parse(p.targeting).targeting_relaxation_types, undefined);
    assert.equal(p.daily_budget, undefined);
    assert.equal(p.destination_type, undefined, 'UNDEFINED is not sent back');
  });
});

test('the creative: the video, text, headline, description, link, display link and Shop Now, the team\'s Page, Instagram and tracking tags, only Relevant comments on', async () => {
  await metaEnv(async () => {
    let tries = 0;
    const { calls, fetchImpl } = fakeMeta((method, p, params) => {
      tries += 1;
      const spec = JSON.parse(params.degrees_of_freedom_spec || '{}').creative_features_spec || {};
      // Meta's real wording (2026-12-03): the feature in words, not its key.
      if (spec.advantage_plus_creative) return { error: { code: 100, message: 'Including advantage plus creative field in creative has been deprecated. Please choose to set individual features instead.' } };
      return { id: 'cr_1' };
    });
    const ad = { name: '#348_x', primary_text: 'Text', headline: 'STREAM PANEL BOX FIT TEE', description: 'Elevate your everyday', display_link: 'wndrr.com', link: 'https://www.wndrr.com/products/s', cta: 'SHOP_NOW' };
    const defaults = { page_id: '924660210951156', instagram_user_id: '17841402035169814', url_tags: 'tw_source={{site_source_name}}&tw_adid={{ad.id}}' };
    const r = await meta.createCreative(ad, defaults, 'vid_1', 'https://thumb', { fetchImpl });
    assert.equal(r.id, 'cr_1');
    assert.deepEqual(r.enhancements_not_set, ['advantage_plus_creative'], 'a feature Meta no longer takes is dropped and reported, even when Meta names it in words');
    assert.ok(calls.every((c) => !JSON.parse(c.params.degrees_of_freedom_spec || '{}').creative_features_spec.standard_enhancements), 'the deprecated standard_enhancements bundle is never sent');
    assert.equal(tries, 2);
    const p = calls[1].params;
    const oss = JSON.parse(p.object_story_spec);
    assert.equal(oss.page_id, '924660210951156');
    assert.equal(oss.instagram_user_id, '17841402035169814');
    assert.equal(oss.video_data.video_id, 'vid_1');
    assert.equal(oss.video_data.image_url, 'https://thumb');
    assert.equal(oss.video_data.message, 'Text');
    assert.equal(oss.video_data.title, 'STREAM PANEL BOX FIT TEE');
    assert.deepEqual(oss.video_data.call_to_action, { type: 'SHOP_NOW', value: { link: 'https://www.wndrr.com/products/s', link_caption: 'wndrr.com' } }, 'display link wndrr.com, as the team\'s ads have it');
    assert.equal(oss.video_data.link_description, 'Elevate your everyday');
    assert.equal(p.url_tags, 'tw_source={{site_source_name}}&tw_adid={{ad.id}}');
    const spec = JSON.parse(p.degrees_of_freedom_spec).creative_features_spec;
    assert.ok(!spec.advantage_plus_creative && spec.text_optimizations && spec.enhance_cta && spec.video_auto_crop);
    assert.equal(spec.inline_comment.enroll_status, 'OPT_IN', 'Relevant comments on');
    assert.ok(Object.entries(spec).every(([k, v]) => k === 'inline_comment' || v.enroll_status === 'OPT_OUT'), 'every other enhancement is off');
  });
});

test('Relevant comments: if Meta refuses it the ad is still made and it is reported; the check after flags it if it is not on', async () => {
  await metaEnv(async () => {
    const { fetchImpl } = fakeMeta((method, p, params) => {
      if (method === 'POST') {
        const spec = JSON.parse(params.degrees_of_freedom_spec || '{}').creative_features_spec || {};
        if (spec.inline_comment) return { error: { code: 100, message: 'The inline comment field is not available for this ad.' } };
        return { id: 'cr_2' };
      }
      // reading the made creative back: Meta switched on video_filtering by itself, and Relevant comments is off
      return { degrees_of_freedom_spec: { creative_features_spec: { inline_comment: { enroll_status: 'OPT_OUT' }, video_filtering: { enroll_status: 'OPT_IN' }, enhance_cta: { enroll_status: 'OPT_OUT' } } } };
    });
    const ad = { name: '#348_x', primary_text: 'Text', headline: 'H', link: 'https://www.wndrr.com/products/s', cta: 'SHOP_NOW' };
    const r = await meta.createCreative(ad, { page_id: '1' }, 'vid_1', 'https://thumb', { fetchImpl });
    assert.equal(r.id, 'cr_2');
    assert.deepEqual(r.enhancements_not_set, ['inline_comment']);
    assert.deepEqual(await meta.enhancementCheck('cr_2', { fetchImpl }), { left_on: ['video_filtering'], not_on: ['inline_comment'] });
    assert.deepEqual(await meta.enhancementsLeftOn('cr_2', { fetchImpl }), ['video_filtering'], 'Relevant comments being on is never a warning');
  });
});

test('Instagram: falls back to the older field name if Meta asks for it', async () => {
  await metaEnv(async () => {
    const { calls, fetchImpl } = fakeMeta((m, p, params) => (JSON.parse(params.object_story_spec).instagram_user_id
      ? { error: { code: 100, message: 'Invalid parameter instagram_user_id' } } : { id: 'cr_2' }));
    const r = await meta.createCreative({ name: 'x', primary_text: 't', headline: 'h', link: 'https://a.b' }, { page_id: '1', instagram_user_id: '2' }, 'v', 'https://t', { fetchImpl });
    assert.equal(r.id, 'cr_2');
    assert.equal(JSON.parse(calls[1].params.object_story_spec).instagram_actor_id, '2');
  });
});

test('the Creative Library is the newest live campaign with that name; the Page, Instagram and tags come from its newest ad', async () => {
  await metaEnv(async () => {
    const { fetchImpl } = fakeMeta((m, p) => {
      if (p.endsWith('/campaigns')) {
        return { data: [
          { id: 'old', name: '#000 - WNDRR Creative Library EE', effective_status: 'PAUSED', created_time: '2024-09-05T00:00:00+1000' },
          { id: 'v2', name: '#000 v2 - WNDRR Creative Library EE', effective_status: 'PAUSED', created_time: '2026-11-02T00:00:00+1100' },
          { id: 'gone', name: '#000 v3 - WNDRR Creative Library EE', effective_status: 'ARCHIVED', created_time: '2026-12-01T00:00:00+1100' },
        ] };
      }
      if (p === '/v2/ads') {
        return { data: [{ created_time: '2026-12-01', creative: { object_story_spec: { page_id: '924660210951156', instagram_user_id: '17841402035169814' }, url_tags: 'tw_source=x' } }] };
      }
      if (p === '/924660210951156') return { name: 'WNDRR' };
      if (p === '/17841402035169814') return { username: 'wndrr' };
      return { data: [] };
    });
    const c = await meta.findCreativeLibrary({ fetchImpl });
    assert.equal(c.id, 'v2');
    const d = await meta.adDefaults('v2', { fetchImpl });
    assert.deepEqual([d.page_id, d.instagram_user_id, d.url_tags, d.page_name, d.instagram_username], ['924660210951156', '17841402035169814', 'tw_source=x', 'WNDRR', 'wndrr']);
  });
});

test('a video is waited on until Meta has processed it, then its preferred thumbnail is used', async () => {
  await metaEnv(async () => {
    let polls = 0;
    const { fetchImpl } = fakeMeta((m, p) => {
      if (p === '/vid_1') { polls += 1; return { status: { video_status: polls < 3 ? 'processing' : 'ready' } }; }
      if (p === '/vid_1/thumbnails') return { data: [{ uri: 'https://a', is_preferred: false }, { uri: 'https://b', is_preferred: true }] };
      return {};
    });
    assert.equal(await meta.waitForVideo('vid_1', { fetchImpl, everyMs: 0 }), 'https://b');
    assert.equal(polls, 3);
    const broken = fakeMeta(() => ({ status: { video_status: 'error' } }));
    await assert.rejects(meta.waitForVideo('vid_2', { fetchImpl: broken.fetchImpl, everyMs: 0 }), /couldn't process this video/);
  });
});

test('Meta errors become short plain messages and never carry the token', async () => {
  await metaEnv(async () => {
    const { fetchImpl } = fakeMeta(() => ({ error: { code: 190, message: `Invalid OAuth access token ${TOKEN} see https://developers.facebook.com/x` } }));
    await assert.rejects(meta.createAd('1', '2', 'x', { fetchImpl }), (e) => {
      assert.ok(!e.message.includes(TOKEN), 'no token');
      assert.ok(!/https?:\/\//.test(e.message), 'no URLs');
      assert.match(e.message, /META_WRITE_TOKEN doesn't work any more/);
      return true;
    });
    const perm = fakeMeta(() => ({ error: { code: 200, message: 'Requires ads_management permission' } }));
    await assert.rejects(meta.createAd('1', '2', 'x', { fetchImpl: perm.fetchImpl }), /needs ads_management/);
  });
});

// ---------- found in the first live test (2026-12-03) ----------
test('an unnamed drop shown as "December Drop 2" finds its ad set in the Creative Library', () => {
  const sets = [
    { id: 'a', name: '2026-L Graphic Tees 3 For 30% Off #349 Creatives', created_time: '2026-12-03' },
    { id: 'b', name: '2027-A January #348 Drop 2 Creatives', created_time: '2026-12-02' },
    { id: 'c', name: '2026-L December Injection #345 Drop 2 Creatives', created_time: '2026-11-20' },
    { id: 'd', name: '2026-L December Injection #344 Drop 1 Creatives', created_time: '2026-11-20' },
  ];
  assert.equal(am.suggestAdSet(sets, 'December Drop 2').id, 'c');
  assert.equal(am.suggestAdSet(sets, null), null, 'no name, no guess');
  const src = read('src/routes/aiMeta.js');
  assert.match(src, /computeDropDisplayNames/, 'the route uses the name the page shows for unnamed drops');
  assert.doesNotMatch(src, /suggestAdSet\(sets, info\.drop\.name\)|dropName: info\.drop\.name/, 'never the raw (often empty) drop name');
});

test('a product with no Ad Setup copy starts from its newest Creative Library ad (matched by headline)', async () => {
  await metaEnv(async () => {
    const { fetchImpl, calls } = fakeMeta((m, p) => {
      if (p === '/v2/ads') {
        return { data: [
          { name: 'other', created_time: '2026-12-01T10:00:00+1100', creative: { object_story_spec: { video_data: { title: 'REVOLT PANEL MUSCLE TANK', message: 'Tank top season', call_to_action: { value: { link: 'https://www.wndrr.com/products/revolt' } } } } } },
          { name: 'older', created_time: '2026-11-01T10:00:00+1100', creative: { object_story_spec: { video_data: { title: 'STREAM PANEL BOX FIT TEE', message: 'Old text', call_to_action: { value: { link: 'https://www.wndrr.com/products/old' } } } } } },
          { name: 'mark', created_time: '2026-11-30T10:00:00+1100', creative: { object_story_spec: { video_data: { title: 'Stream Panel  Box Fit Tee', message: 'Your new fave tee just landed', call_to_action: { value: { link: 'https://www.wndrr.com/products/stream-panel-box-fit-tee-camo-white' } } } } } },
        ] };
      }
      return { data: [] };
    });
    const hit = await meta.productAd('v2', 'STREAM PANEL BOX FIT TEE', { fetchImpl });
    assert.deepEqual(hit, { ad_name: 'mark', primary_text: 'Your new fave tee just landed', link: 'https://www.wndrr.com/products/stream-panel-box-fit-tee-camo-white' });
    assert.equal(await meta.productAd('v2', 'NOT A PRODUCT', { fetchImpl }), null);
    assert.ok(calls.every((c) => c.method === 'GET'), 'reads only');
  });
  const src = read('src/routes/aiMeta.js');
  assert.match(src, /meta\.productAd\(campaignId, headline\)/);
  assert.match(read('public/aiBuilder.js'), /creative_library/, 'the preview says where the text came from');
});

test('Meta refusing because the Meta app is in Development mode becomes a plain fix, with no retries', async () => {
  await metaEnv(async () => {
    const { fetchImpl, calls } = fakeMeta(() => ({ error: { code: 100, error_subcode: 1885183, message: 'Invalid parameter', error_user_msg: 'Ads creative post was created by an app that is in development mode. It must be in public to create this ad.' } }));
    const ad = { name: 'x', primary_text: 't', headline: 'H', link: 'https://www.wndrr.com/products/x', cta: 'SHOP_NOW' };
    await assert.rejects(meta.createCreative(ad, { page_id: '1', instagram_user_id: '2', url_tags: '' }, 'vid', 'https://t', { fetchImpl }), (e) => {
      assert.match(e.message, /Development mode/);
      assert.match(e.message, /switches it to Live/);
      return true;
    });
    assert.equal(calls.length, 1, 'tried once, not once per enhancement');
  });
});

test("Meta's real \"standard enhancements … deprecated\" refusal is recognised, and that bundle is never in the list", () => {
  const real = { message: "Including standard enhancements field in creative has been deprecated. Please choose to set individual features instead. Learn more here:" };
  assert.equal(meta.rejectedEnhancement(real, ["enhance_cta", "standard_enhancements"]), "standard_enhancements");
  assert.equal(meta.rejectedEnhancement({ message: "Ads creative post was created by an app that is in development mode." }, meta.ENHANCEMENTS_OFF), null);
  assert.ok(!meta.ENHANCEMENTS_OFF.includes("standard_enhancements"));
});

// ---------- guards and wiring ----------

test('guard: the write client switches on only the ads it creates (never an ad set, or anything already in Meta), switches on only Relevant comments, and never deletes', () => {
  const src = read('src/lib/metaWrite.js');
  assert.deepEqual(meta.ENHANCEMENTS_ON, ['inline_comment'], 'the only enhancement switched on is Relevant comments');
  assert.ok(!meta.ENHANCEMENTS_OFF.includes('inline_comment'));
  assert.equal((src.match(/'OPT_IN'/g) || []).length, 2, 'OPT_IN is only set from ENHANCEMENTS_ON (and read back to check it)');
  assert.equal(meta.NEW_AD_STATUS, 'ACTIVE');
  assert.equal(meta.NEW_ADSET_STATUS, 'PAUSED', 'a new ad set is never switched on (v2.9.9)');
  assert.equal((src.match(/['"]ACTIVE['"]/g) || []).length, 1, 'ACTIVE is written once: the NEW_AD_STATUS constant');
  assert.doesNotMatch(src, /method:\s*['"](DELETE|PUT|PATCH)['"]/);
  const statuses = [...src.matchAll(/\bstatus:\s*([A-Za-z_'"]+)/g)].map((m) => m[1]).filter((s) => !/^\d/.test(s));
  assert.deepEqual(statuses.sort(), ['NEW_ADSET_STATUS', 'NEW_AD_STATUS'], `statuses sent: ${statuses.join(', ')}`);
  assert.match(src, /createAdSet[\s\S]{0,600}status: NEW_ADSET_STATUS,/, 'the ad set gets the off status');
  assert.match(src, /creative: \{ creative_id: creativeId \},\n\s*status: NEW_AD_STATUS,/, 'the ad gets the on status');
  assert.match(src, /\[`\$\{accountPath\(\)\}\/adsets`\]: NEW_ADSET_STATUS, \[`\$\{accountPath\(\)\}\/ads`\]: NEW_AD_STATUS/, 'the runtime guard: each create path takes only its own status');
  assert.match(src, /enc\.status !== STATUS_FOR_PATH\(\)\[path\]/);
  assert.match(src, /process\.env\.META_WRITE_TOKEN/);
  assert.doesNotMatch(src, /process\.env\.META_ACCESS_TOKEN/, 'the read-only key is never used for writes');
  assert.doesNotMatch(src, /console\.(log|error)\([^)]*token/i, 'the token is never logged');
});

test('guard: the read-only Meta client is untouched, and AI Ads → Meta only writes through the write client', () => {
  assert.doesNotMatch(read('src/lib/metaAds.js'), /method:\s*['"](POST|PUT|PATCH|DELETE)['"]/);
  assert.doesNotMatch(read('src/lib/metaAds.js'), /META_WRITE_TOKEN/);
  const route = read('src/routes/aiMeta.js');
  assert.doesNotMatch(route, /require\(['"].*metaAds['"]\)/);
  assert.doesNotMatch(route, /graph\.facebook\.com|\bfetch\(/, 'no direct Meta calls in the route');
});

test('wiring: the route is behind the Editing module, the queue starts with the app, and the schema change is additive', () => {
  const server = read('src/server.js');
  assert.match(server, /app\.use\('\/api\/ai-meta', requireAuth, requireAnyModuleAccess\(\.\.\.AI_ADS_MODULES\), require\('\.\/routes\/aiMeta'\)\.router\)/); // v2.3.9
  assert.match(server, /require\('\.\/routes\/aiMeta'\)\.startQueue\(\)/);
  const schema = read('db/schema.sql');
  ['meta_status', 'meta_payload', 'meta_adset_id', 'meta_video_id', 'meta_creative_id', 'meta_ad_id', 'meta_error', 'meta_warnings'].forEach((c) => {
    assert.match(schema, new RegExp(`ALTER TABLE ai_builder_videos ADD COLUMN IF NOT EXISTS ${c} `), c);
  });
  assert.match(read('src/routes/aiBuilder.js'), /v\.meta_status, v\.meta_step, v\.meta_ad_id/);
});

test('page: the Send to Meta bar (v2.1.6: stuck to the bottom of the screen) and a preview window; sent ads show their state instead of Pick', () => {
  const js = read('public/aiBuilder.js');
  assert.match(js, /function aimDockRender/);
  assert.match(read('public/index.html'), /id="aim-dock" class="aim-dock" hidden/);
  // v3.1.8: one address for all three windows (test/v318CreativeLibraries.test.js runs them)
  assert.match(js, /const aimApi = \(\) => \(\{ drop: '\/ai-meta', upload: '\/meta-upload', stills: '\/concept-stills' \}\)\[aimState\.mode\];/);
  assert.match(js, /`\$\{aimApi\(\)\}\/preview`/);
  assert.match(js, /`\$\{aimApi\(\)\}\/send`/);
  assert.match(js, /aimInMetaOrSending\(v\) \? aimTileChip\(v\)/);
  assert.match(js, /\}`\)\}">In Meta<\/a>\$\{warn\}/, 'a sent ad shows In Meta (v2.9.7; it no longer says paused)');
  // v2.1.2: who's in the video (red until typed, blocks sending), Product Type, full ad text, new text, description, button
  assert.match(js, /Who's in the video\?/);
  assert.match(js, /aimMissingCreators\(\)/);
  assert.match(js, /aim-label\$\{needCreator \? ' need' : ''\}/);
  assert.match(js, /onchange="aimSetType/);
  assert.match(js, /data-aim-fit/);
  assert.match(js, /`\$\{aimApi\(\)\}\/write-copy`/);
  assert.match(js, /Write new text/);
  assert.match(js, />Description<input/);
  assert.match(js, /onchange="aimEdit\(\$\{i\}, 'cta', this\.value\)"/);
  assert.match(js, /creator: it\.creator, product_type: it\.product_type/);
  // v2.1.3: same footage = same person
  assert.match(js, /!aimState\.items\[j\]\._typed && aimState\.items\[j\]\.footage_group === it\.footage_group && same\(aimState\.items\[j\]\) === before/);
  assert.match(js, /Filled in from an earlier ad made from the same footage/);
  assert.match(read('public/aiBuilder.css'), /\.aim-label\.need \.aic-input\{border-color:var\(--red\)/);
  assert.match(read('public/index.html'), /id="aim-modal"/);
  assert.match(read('public/app.js'), /err\.data = body;/);
});

// ---------- v2.1.2: the send window's server side, with the database, Meta, the stock system and the AI stood in for ----------
async function withAiMetaRoute(stubs, fn) {
  const express = require('express');
  const { pool } = require('../src/db');
  const vocab = require('../src/lib/metaMatchingVocab');
  const apparelmagic = require('../src/lib/apparelmagic');
  const productPageUrl = require('../src/lib/productPageUrl');
  const providers = require('../src/lib/aiProviders');
  const library = require('../src/lib/copyLibrary');
  const copyAi = require('../src/lib/copyAi');
  const swaps = [
    [pool, 'query', async (sql, params) => ({ rows: stubs.query(String(sql), params || []) })],
    [meta, 'configured', () => true],
    [meta, 'creativeLibraries', async () => [{ id: 'camp_1', name: '#000 v2 - WNDRR Creative Library EE' }]],
    [meta, 'findCreativeLibrary', async () => ({ id: 'camp_1', name: '#000 v2 - WNDRR Creative Library EE' })],
    [meta, 'adSets', async () => [{ id: 'as_1', name: '2026-L December Injection #345 Drop 2 Creatives', ad_count: 30 }]],
    [meta, 'usedBatchNumbers', async () => [345]],
    [meta, 'adDefaults', async () => ({ page_id: 'p1', page_name: 'WNDRR', instagram_user_id: 'ig1', instagram_username: 'wndrr' })],
    [meta, 'productAd', async () => null],
    [vocab, 'listCreators', async () => [{ name: 'Mark' }, { name: 'zach carr' }, { name: 'MARK' }]],
    [apparelmagic, 'configured', () => true],
    [apparelmagic, 'getStyleCatalogue', async () => new Map([['W26MA002BKG', { category: 'BOX FIT TEES' }]])],
    [productPageUrl, 'resolveProductPageUrl', async () => ({ url: 'https://www.wndrr.com/products/stream-panel-box-fit-tee' })],
    [providers, 'providerConfig', () => ({ configured: true })],
    [library, 'loadExamples', async () => ({ sync: { id: 1 }, examples: [{ id: 1, body: 'An example.' }] })],
    [library, 'loadGuidelines', async () => null],
    [library, 'selectExamples', () => [{ id: 1, body: 'An example.' }]],
    [library, 'promptExample', (e) => e],
    [library, 'guidelinesText', () => ''],
    [require('../src/lib/liveCaptions'), 'load', async () => []],
    [require('../src/lib/firstColour'), 'coloursFor', async () => []],
    [copyAi, 'callModel', async (args) => { (stubs.asked = stubs.asked || []).push(args); return { text: JSON.stringify({ captions: (stubs.answers.shift() || []).map((texts, i) => ({ ad: i + 1, texts })) }) }; }],
  ];
  const before = swaps.map(([o, k]) => o[k]);
  swaps.forEach(([o, k, v]) => { o[k] = v; });
  const app = express();
  app.use(express.json());
  app.use('/api/ai-meta', require('../src/routes/aiMeta').router);
  const server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const post = async (p, body) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/ai-meta${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  try { await fn(post); } finally {
    server.close();
    swaps.forEach(([o, k], i) => { o[k] = before[i]; });
  }
}
const FOOTAGE = '/WNDRR/AI ADS BUILDER/1. FOOTAGE IN/DECEMBER DROP 2/STREAM PANEL/IN THE WILD';
function fakeDb(extra = {}) {
  return {
    query(sql, params) {
      if (/meta_sent_at IS NOT NULL/.test(sql)) return extra.sent || [];
      if (/FROM ai_builder_videos v/.test(sql) && !(params[2] || []).includes(31)) return [];
      if (/FROM drops WHERE id/.test(sql)) return [{ id: 7, name: null, launch_date: '2026-12-04' }];
      if (/SELECT id, name, launch_date FROM drops/.test(sql)) return [{ id: 7, name: null, launch_date: '2026-12-04' }];
      if (/FROM styles s LEFT JOIN categories/.test(sql)) return [{ style_code: 'W26MA002BKG', name: 'STREAM PANEL BOX FIT TEE', category_name: 'Box Fit Tee' }];
      if (/FROM ai_builder_videos v/.test(sql)) {
        return [{ id: 31, concept_name: 'In the Wild', hook: 'those sleeve panels tho', picked: true, has_thumb: true, meta_status: extra.status || null, meta_payload: extra.payload || null, runner: 'cloud', folder_name: 'IN THE WILD', brief: { cloud: { footage_path: FOOTAGE } } }]
          .filter((v) => (params[2] || [31]).includes(v.id));
      }
      if (/ad_batches/.test(sql)) return [{ n: 340 }];
      return [];
    },
  };
}

test('preview: Product Type from the stock system, "?" creator, team description and display link, creators to pick from', async () => {
  await metaEnv(() => withAiMetaRoute(fakeDb(), async (post) => {
    const r = await post('/preview', { drop_id: 7, product_code: 'W26MA002', video_ids: [31] });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const it = r.body.items[0];
    assert.match(it.name, /^#—_26-WK\d\d_\d\d-\d\d_STREAM PANEL_BOX FIT TEES_[A-Z ]+_Video_Single_\?_IN THE WILD_Product$/);
    assert.equal(it.creator, '');
    assert.equal(it.product_type, 'BOX FIT TEES');
    assert.equal(it.description, 'Elevate your everyday');
    assert.equal(it.cta, 'SHOP_NOW');
    assert.equal(r.body.display_link, 'wndrr.com');
    assert.equal(r.body.product_types[0], 'BOX FIT TEES');
    assert.deepEqual(r.body.creators, ['MARK', 'ZACH CARR', '*'], 'capitals, no doubles, "*" (no one on camera) last');
    assert.ok(r.body.cta_options.some((c) => c.value === 'SHOP_NOW'));
    assert.equal(r.body.can_write_copy, true);
  }));
});

test('preview: a video that failed before keeps who was typed for it', async () => {
  await metaEnv(() => withAiMetaRoute(fakeDb({ status: 'failed', payload: { creator: 'MAX' }, sent: [{ creator: 'MARK', runner: 'cloud', footage_path: FOOTAGE }] }), async (post) => {
    const r = await post('/preview', { drop_id: 7, product_code: 'W26MA002', video_ids: [31] });
    assert.equal(r.body.items[0].creator, 'MAX', 'its own name wins over the same footage\'s');
    assert.equal(r.body.items[0].creator_from, 'this_video');
    assert.match(r.body.items[0].name, /_Video_Single_MAX_IN THE WILD_Product$/);
  }));
});

test('same footage = same person: who was typed for the newest ad sent from that footage fills in the next one', async () => {
  const sent = [
    { creator: 'STEVE', runner: 'cloud', footage_path: '/WNDRR/AI ADS BUILDER/1. FOOTAGE IN/OTHER' },
    { creator: 'mark', runner: 'cloud', footage_path: FOOTAGE.toLowerCase() },
    { creator: 'MAX', runner: 'cloud', footage_path: FOOTAGE },
  ];
  await metaEnv(() => withAiMetaRoute(fakeDb({ sent }), async (post) => {
    const r = await post('/preview', { drop_id: 7, product_code: 'W26MA002', video_ids: [31] });
    const it = r.body.items[0];
    assert.equal(it.creator, 'MARK', 'the newest name for this footage (rows come newest first), in capitals');
    assert.equal(it.creator_from, 'same_footage');
    assert.equal(it.footage_group, 1);
    assert.match(it.name, /_Video_Single_MARK_IN THE WILD_Product$/);
  }));
  await metaEnv(() => withAiMetaRoute(fakeDb({ sent: sent.slice(0, 1) }), async (post) => {
    const it = (await post('/preview', { drop_id: 7, product_code: 'W26MA002', video_ids: [31] })).body.items[0];
    assert.equal(it.creator, '', 'footage nobody has named yet stays blank (red in the window)');
    assert.equal(it.creator_from, null);
  }));
});

test('footage keys: cloud jobs by their Dropbox folder, Mac jobs by their footage folder name; "?" is never learned', () => {
  assert.equal(am.footageKey({ runner: 'cloud', brief: { cloud: { footage_path: '/WNDRR/A/B' } } }), 'cloud:/wndrr/a/b');
  assert.equal(am.footageKey({ runner: 'cloud', footage_path: '/WNDRR/A/B ' }), 'cloud:/wndrr/a/b');
  assert.equal(am.footageKey({ runner: 'mac', folder_name: 'Stream Panel ITW' }), 'mac:stream panel itw');
  assert.notEqual(am.footageKey({ runner: 'mac', folder_name: 'B' }), am.footageKey({ runner: 'cloud', footage_path: 'B' }));
  assert.equal(am.footageKey({ runner: 'cloud', brief: {} }), null);
  const m = am.creatorsByFootage([{ runner: 'mac', folder_name: 'A', creator: '?' }, { runner: 'mac', folder_name: 'A', creator: '*' }, { runner: 'mac', folder_name: 'C', creator: ' ' }]);
  assert.deepEqual([...m], [['mac:a', '*']], '"*" (no one on camera) is remembered too');
});

const written = (line) => `${line}\n\nThe Stream Panel Box Fit Tee is available now.\n\nwww.wndrr.com`;

test('write new text: three from the caption writer, from the product\'s facts and the text on screen, different from what was shown (v3.2.9)', async () => {
  const db = fakeDb();
  db.answers = [[['Panels done properly', 'For blokes bored of plain tees', 'Not your average tee'].map(written)]];
  await metaEnv(() => withAiMetaRoute(db, async (post) => {
    const r = await post('/write-copy', { drop_id: 7, product_code: 'W26MA002', video_id: 31, previous: [written('Old text')] });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.options, ['Panels done properly', 'For blokes bored of plain tees', 'Not your average tee'].map(written));
    const asked = db.asked[0].messages[0].content;
    assert.match(asked, /Old text/, 'told what was shown already');
    assert.match(asked, /Stream Panel Box Fit Tee/);
    assert.match(asked, /Text on screen: "those sleeve panels tho"/);
    const none = await post('/write-copy', { drop_id: 7, product_code: 'W26MA002', video_id: 999 });
    assert.equal(none.status, 404);
  }));
});

test('the first text of each ad: asked for by the window, and one that can\'t be used leaves the box as it is (v3.2.9)', async () => {
  const db = fakeDb();
  db.answers = [[[written('Panels done properly')]], [[written('90% off everything')]], [[written('90% off everything')]]];
  await metaEnv(() => withAiMetaRoute(db, async (post) => {
    const p = (await post('/preview', { drop_id: 7, product_code: 'W26MA002', video_ids: [31] })).body.items[0];
    assert.equal(p.write_caption, true); assert.equal(p.caption_group, 'W26MA002'); assert.match(p.primary_text, /^Those sleeve panels tho/, 'the fixed layout until it arrives');
    const ask = () => post('/captions', { drop_id: 7, product_code: 'W26MA002', video_ids: [31] });
    const r = await ask();
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual([r.body.captions[0].video_id, r.body.captions[0].text], [31, written('Panels done properly')]);
    assert.equal((await ask()).body.captions[0].text, null, 'a made-up discount never gets through');
    assert.equal((await post('/captions', { drop_id: 7, product_code: 'W26MA002', video_ids: [999] })).status, 404);
  }));
});

test('send: an ad with no creator is refused with a plain reason, before anything reaches Meta', async () => {
  await metaEnv(() => withAiMetaRoute(fakeDb(), async (post) => {
    const r = await post('/send', {
      drop_id: 7, product_code: 'W26MA002', adset: { id: 'as_1' },
      ads: [{ video_id: 31, name: '#345_26-WK49_04-12_STREAM PANEL_BOX FIT TEES_HOOK_Video_Single_?_IN THE WILD_Product', creator: '', primary_text: 'a', headline: 'b', link: 'https://www.wndrr.com/products/x' }],
    });
    assert.equal(r.status, 400);
    assert.match(r.body.problems[0].problems.join(' '), /who's in the video/);
  }));
});

test('v2.9.7: the send window says ads go in switched on, and warns when the campaign or the chosen ad set is off in Meta (the app never switches those on)', () => {
  const write = read('src/lib/metaWrite.js');
  assert.match(write, /fields: 'id,name,status,effective_status,created_time,/, 'ad sets are read with their own on/off switch');
  const view = read('src/routes/aiMeta.js'); // v3.1.8: one libraryView for every window
  assert.match(view, /const onOff = \(status\) => \(status === 'ACTIVE' \? true : status \? false : null\);/);
  assert.match(view, /campaign: \{ id: campaign\.id, name: campaign\.name, on: onOff\(campaign\.status\) \}/);
  assert.match(view, /batch: am\.batchFromAdSetName\(s\.name\), on: onOff\(s\.status\) \}/);
  assert.match(read('src/routes/metaUpload.js'), /\.\.\.\(await aim\.libraryView\(campaign, /);
  const js = read('public/aiBuilder.js');
  assert.match(js, /Each ad goes in <b>switched on<\/b>: it runs once Meta has reviewed it/);
  // v2.9.9: the warning, run as written (a new ad set always goes in switched off; WNDRR: "the ad set is to never be switched on, only the ad")
  const start = js.indexOf('  const chosenSet = aimState.adset');
  const end = js.indexOf('\n', js.indexOf('  const offText = '));
  const warn = (adset, { campaignOn = true, setOn = true } = {}) => {
    const ctx = { escapeHtml: (x) => x, aimState: { adset }, d: { campaign: { name: 'Creative Library', on: campaignOn }, adsets: [{ id: 'as1', name: 'Drop 2 Creatives', on: setOn }] } };
    require('vm').runInNewContext(`${js.slice(start, end)}\nthis.out = offText;`, ctx);
    return ctx.out;
  };
  assert.equal(warn('as1'), '', 'an ad set and campaign that are on: no warning');
  assert.equal(warn('new'), "The new ad set goes in <b>switched off</b>. These ads won't run until someone switches it on in Ads Manager.");
  assert.equal(warn('as1', { setOn: false }), "The ad set <b>Drop 2 Creatives</b> is switched off in Meta. These ads won't run until someone switches it on in Ads Manager.");
  assert.equal(warn('as1', { campaignOn: false }), "The campaign <b>Creative Library</b> is switched off in Meta. These ads won't run until someone switches it on in Ads Manager.");
  assert.equal(warn('new', { campaignOn: false }), "The campaign <b>Creative Library</b> is switched off in Meta. The new ad set goes in <b>switched off</b>. These ads won't run until someone switches both on in Ads Manager.");
  assert.doesNotMatch(js, /new ad set goes in switched on/);
  assert.match(js, /The new ad set is switched off: switch it on in Ads Manager when they should run\./, 'the message after sending says so too');
  for (const f of ['src/routes/aiMeta.js', 'src/routes/metaUpload.js']) assert.match(read(f), /adset: \{ id: adSet\.id, name: adSet\.name, new: !chosen\.id \}/, f);
  assert.match(js, /`Create \$\{aimState\.items\.length\} ad\$\{aimState\.items\.length === 1 \? '' : 's'\}, switched on`/);
  assert.doesNotMatch(js, /paused ad\$|every ad <b>paused/);
  assert.doesNotMatch(read('public/index.html'), /Send to Meta \(paused\)|as a paused ad/);
});
