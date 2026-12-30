// v3.2.9: the check window's ad text, written by AI from the caption sheet, the best-selling ads' own words and the product's page.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const cw = require('../src/lib/captionWriter');
const captions = require('../src/lib/captions');
const live = require('../src/lib/liveCaptions');
const library = require('../src/lib/copyLibrary');
const bundles = require('../src/lib/bundles');
const copyAi = require('../src/lib/copyAi');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const JORTS = { name: 'Reaper Carpenter Short', colours: ['blue', 'black'], features: ['Heavy weight cotton denim', 'Relaxed fit resting below the knee'], isNew: false };
const SHORTS3 = { bundle: bundles.bundleOf('bundle-shorts-buy-3-save-20') };
const SHEET = [
  { tab: 'CORE', family: 'core', subject: 'Halo Trackshort', year: 2026, body: 'Your legs called.\n\nIntroducing the 𝐇𝐚𝐥𝐨 𝐓𝐫𝐚𝐜𝐤𝐬𝐡𝐨𝐫𝐭 🔥\n\nwww.wndrr.com' },
  { tab: 'BUNDLES 26', family: 'bundles', subject: '3 for $150 tees', year: 2026, body: 'GRAPHIC TEES DONE RIGHT 🔥\n\n3 for $150 bundle, ends Sunday\n\nwww.wndrr.com' },
  { tab: 'SALES', family: 'sales', subject: 'Black Friday', year: 2025, body: 'BLACK FRIDAY IS LIVE. 50% off shorts' },
  { tab: 'CORE 26', family: 'core', subject: 'Hiring', kind: 'recruitment', excluded: true, body: "We're hiring for shorts" },
];
const ADS = [
  { body: 'Jorts done properly 🔥\n\nThe Reaper Carpenter Short is available now in blue.\n\nwww.wndrr.com', name: '#1_REAPER CARPENTER SHORT_SHORTS', purchases: 24 },
  { body: 'Not for the vanilla guy 👀\n\nThe Represent Tech Trackshort is available now.', name: '#2_REPRESENT_SHORTS', purchases: 488 },
  { body: 'The hoodie that sold out last time 🔥\n\nThe Institute Hood Sweat', name: '#3_HOOD SWEAT', purchases: 83 },
  { body: '@wndrr sent me these shorts! #gifted', name: '#4_SHORTS UGC', purchases: 900 },
  { body: '50% off all shorts this Black Friday', name: '#5_SHORTS SALE', purchases: 800 },
];
const answer = (list) => ({ text: JSON.stringify({ captions: list.map((texts, i) => ({ ad: i + 1, texts: [].concat(texts) })) }) });
const good = (line, name = 'Reaper Carpenter Short') => `${line}\n\nThe ${name} is available now in blue and black.\n\nwww.wndrr.com`;

test('the AI is shown the sheet and the best sellers with their wording in: the right kind, no sales, hiring or creators\' own posts', () => {
  const e = cw.pickExamples({ sheet: SHEET, live: ADS, kind: 'shorts', name: JORTS.name });
  assert.deepEqual(e.sheet.map((x) => x.subject), ['Halo Trackshort']);
  assert.deepEqual(e.live.map((x) => x.purchases), [488, 24, 83], 'its own kind first, best first, then others');
  assert.deepEqual(e.openers.map((x) => x.line), ['Not for the vanilla guy 👀', 'Jorts done properly 🔥'], 'a line that claims something ("sold out last time") is left out');
  const b = cw.pickExamples({ sheet: SHEET, live: ADS, kind: 'tees', bundle: true });
  assert.deepEqual(b.sheet.map((x) => x.tab), ['BUNDLES 26']);
  assert.equal(cw.hideOld(b.sheet[0].body), 'GRAPHIC TEES DONE RIGHT 🔥\n\n3 for [the price] bundle, [a date]\n\nwww.wndrr.com', 'only the old price and date are blanked');
});

test('the request holds the examples, the sales, the facts and the text on screen', () => {
  const r = cw.buildRequest({ ads: [{ id: 1, hook: 'clean jorts' }], subject: JORTS, each: 1, examples: cw.pickExamples({ sheet: SHEET, live: ADS, kind: 'shorts' }) });
  const t = r.messages[0].content;
  for (const want of ['Your legs called.', '(488 sales)', 'Not for the vanilla guy 👀 (488)', 'Available now in blue and black (2 colourways)', 'Heavy weight cotton denim', 'Text on screen: "clean jorts"', "It isn't a new release"]) assert.ok(t.includes(want), want);
  assert.doesNotMatch(r.system, /temperature/);
});

test('features come from the product\'s own page: only what every colour has, never sizes, models or washing', () => {
  const page = (colour, extra) => ({ colour, about: `<p>Short in ${colour}.</p><p>- Heavy weight cotton denim<br>- Length: Inseam: 25.5cm (Size 32)<br>- ${extra}<br>- Printed branding to front &amp; back<br>- ${colour} with panels</p><p>Romaric is 193cm tall and wears a size 34.</p><p>Cold machine wash</p>` });
  assert.deepEqual(cw.featuresFrom([page('Blue', 'Hammer loop'), page('Black', 'Belt loops')]), ['Heavy weight cotton denim', 'Printed branding to front & back']);
  assert.deepEqual(cw.featuresFrom([]), []);
});

test('a caption may only say what is known', () => {
  const bad = (text, subject = JORTS, ad = { hook: '' }) => cw.problemsWith(text, { subject, ad }).join(' | ');
  assert.equal(bad(good('Jorts done right')), '');
  assert.equal(bad('Jorts done right\n\nIntroducing the 𝐑𝐞𝐚𝐩𝐞𝐫 𝐂𝐚𝐫𝐩𝐞𝐧𝐭𝐞𝐫 𝐒𝐡𝐨𝐫𝐭 🔥\n\n✔️ Heavy weight cotton denim\n✔️ Relaxed fit\n\nAvailable now in two colourways.\n\nwww.wndrr.com'), '', 'its own features and colour count are fine, and so is "Introducing"');
  assert.match(bad(good('20% off jorts')), /20%/);
  assert.match(bad(good('Our best-selling jorts')), /best-selling/i);
  assert.match(bad(good('These just dropped')), /just dropped/i);
  assert.equal(bad(good('These just dropped'), { ...JORTS, isNew: true }), '', 'a new release may be called new');
  for (const no of ['Our newest jorts', 'New jorts alert', 'Half price jorts', 'Last chance for jorts', 'Rated 5 stars', 'Made in Australia', 'Sustainable jorts', 'Free shipping on jorts', 'Selling fast']) assert.notEqual(bad(good(no)), '', no);
  for (const yes of ['Your new favourite jorts', 'Drop everything', 'Plain jorts had a good run', "Life's too short for boring jorts"]) assert.equal(bad(good(yes)), '', yes);
  assert.match(bad('Nice\n\nThe Reaper Carpenter Short is available now in oyster.'), /oyster/);
  assert.match(bad(good('Fleece-lined jorts')), /fleece/i);
  assert.match(bad('Nice jorts\n\nwww.wndrr.com'), /full name/);
  assert.match(bad(good('Cop these [the price]')), /square-bracket/);
  assert.match(bad(good('Yes #jorts')), /hashtag/);
  assert.equal(bad(good('Our best-selling jorts'), JORTS, { hook: 'our best-selling jorts' }), '', "the ad's own text on screen may be repeated");
});

test('bundles: the AI writes the headline, the app puts in the deal as it is on the website', async () => {
  assert.equal(cw.dealLine(SHORTS3.bundle), 'Buy 3 selected shorts, save 20%.');
  assert.equal(cw.dealLine(bundles.bundleOf('bundle-unheard-of')), '', 'no deal known, none said');
  const m = await cw.write({ ads: [{ id: 5, hook: '' }], subject: SHORTS3, sheet: SHEET, live: ADS, call: async () => answer(['**SHORTS SORTED** 🔥\n\n3 for $160 ends tonight!\n\nwww.wndrr.com']) });
  assert.deepEqual(m.get(5), ['𝐒𝐇𝐎𝐑𝐓𝐒 𝐒𝐎𝐑𝐓𝐄𝐃 🔥\n\nBuy 3 selected shorts, save 20%.\n\nwww.wndrr.com']);
});

test('one that says too much is asked for again with the reason; the good ones are kept', async () => {
  const asked = [];
  const m = await cw.write({
    ads: [{ id: 1, hook: 'clean jorts' }, { id: 2, hook: '' }], subject: JORTS, sheet: SHEET, live: ADS,
    call: async (r) => { asked.push(r.messages[0].content); return asked.length === 1 ? answer([good('Too clean to lend out'), good('50% off jorts')]) : answer([good('For blokes who swore off jorts')]); },
  });
  assert.equal(m.get(1)[0].split('\n')[0], 'Too clean to lend out');
  assert.equal(m.get(2)[0].split('\n')[0], 'For blokes who swore off jorts');
  assert.equal(asked.length, 2);
  assert.match(asked[1], /50%/); assert.match(asked[1], /Too clean to lend out/, 'told what is taken'); assert.doesNotMatch(asked[1], /Ad 2:/, 'only the one that is missing');
});

test('never another ad\'s opening line, nor the same one twice; two bad answers leave the box as it is', async () => {
  const copy = await cw.write({ ads: [{ id: 1, hook: '' }], subject: JORTS, sheet: SHEET, live: ADS, call: async () => answer([good('Jorts done properly 🔥')]) });
  assert.equal(copy.size, 0);
  const own = await cw.write({ ads: [{ id: 1, hook: 'Jorts done properly' }], subject: JORTS, sheet: SHEET, live: ADS, call: async () => answer([good('Jorts done properly 🔥')]) });
  assert.equal(own.size, 1, "unless it's the text on this ad's own screen");
  const junk = await cw.write({ ads: [{ id: 1, hook: '' }], subject: JORTS, sheet: SHEET, live: ADS, call: async () => ({ text: 'sorry' }) });
  assert.equal(junk.size, 0);
});

// ---------- keeping them ----------
function fakeDb(rows = {}) {
  const calls = [];
  return {
    calls, rows,
    query: async (sql, params) => {
      calls.push(sql);
      if (/^SELECT id, ai_caption/.test(sql)) return { rows: params[0].filter((id) => rows[id]).map((id) => ({ id, ai_caption: rows[id] })) };
      if (/^UPDATE meta_uploads SET ai_caption/.test(sql)) { rows[params[0]] = JSON.parse(params[1]); return { rows: [] }; }
      return { rows: [] };
    },
  };
}
async function withRefs(fn) {
  const was = [library.loadExamples, live.load];
  library.loadExamples = async () => ({ examples: SHEET }); live.load = async () => ADS;
  try { await fn(); } finally { [library.loadExamples, live.load] = was; }
}

test('a caption is kept with its ad: the same one next time, and written again when its text on screen changes or after three days', () => withRefs(async () => {
  const db = fakeDb(); let asked = 0;
  const lines = ['Jorts, but good', 'These jorts slap', 'Fine, wear jorts'];
  const go = (hook) => captions.first(db, 'meta_uploads', { what: 'W1', subject: JORTS, videos: [{ id: 9, hook, still: false }], call: async () => { asked += 1; return answer([good(lines[asked - 1])]); } });
  assert.match((await go('a'))[0].text, /^Jorts, but good/);
  assert.match((await go('a'))[0].text, /^Jorts, but good/); assert.equal(asked, 1, 'nothing asked the second time');
  assert.match((await go('b'))[0].text, /^These jorts slap/);
  db.rows[9].at = new Date(Date.now() - 4 * 86400000).toISOString();
  assert.match((await go('b'))[0].text, /^Fine, wear jorts/);
  await assert.rejects(captions.first(db, 'users; DROP', { what: 'x', subject: JORTS, videos: [{ id: 1 }] }), /unknown table/);
}));

test('the better writer is used, and the usual one where the key can\'t use it; other trouble is passed on', async () => {
  const seen = [];
  const say = (code) => async (r) => { seen.push(r.env ? r.env.COPY_AI_MODEL : 'usual'); if (r.env && code) throw new copyAi.AiError(code, 'x'); return { text: 'ok' }; };
  await captions.callWriter({}, say()); await captions.callWriter({}, say('model_not_found'));
  assert.deepEqual(seen, ['claude-opus-5-6', 'claude-opus-5-6', 'usual']);
  await assert.rejects(captions.callWriter({}, say('rate_limited')), { code: 'rate_limited' });
});

// ---------- what it learns from ----------
test('best-selling captions: 50 ads in one read, each only once, and none while Meta is busy', async () => {
  const top = Array.from({ length: 70 }, (_, i) => ({ meta_creative_id: `c${i}`, meta_ad_id: `a${i}`, ad_name: `n${i}`, purchases: 100 - i }));
  const saved = []; const gets = [];
  const db = { query: async (sql, p) => { if (/FROM meta_ads m JOIN/.test(sql)) return { rows: top }; if (/^SELECT meta_creative_id/.test(sql)) return { rows: [{ meta_creative_id: 'c0' }] }; if (/^INSERT/.test(sql)) saved.push(p); return { rows: [] }; } };
  const get = async (p, q) => { const ids = JSON.parse(q.filtering)[0].value; gets.push([p, ids.length]); return { status: 200, data: { data: ids.map((id) => ({ id, creative: { object_story_spec: { video_data: { message: `words ${id}`, title: 'T' } } } })) } }; };
  assert.deepEqual(await live.refresh(db, { get, isBlocked: () => null }), { top: 70, read: 69 });
  assert.deepEqual(gets.map((g) => g[1]), [50, 19]); assert.match(gets[0][0], /^\/act_.*\/ads$/);
  assert.deepEqual(saved[0], ['c1', 'a1', 'n1', 99, 'words a1', 'T']);
  assert.deepEqual(await live.refresh(db, { get: () => { throw new Error('asked'); }, isBlocked: () => 'busy' }), { top: 70, read: 0, stopped: 'busy' });
  assert.equal(live.wordsOf({ creative: { asset_feed_spec: { bodies: [{ text: ' hi ' }] } } }).body, 'hi');
});

test('the caption sheet is read again by itself when the last read is a day old', async () => {
  const at = (h) => ({ query: async () => ({ rows: [{ finished_at: new Date(Date.now() - h * 3600000), example_count: 547 }] }) });
  const sheets = (configured) => ({ readCredentials: () => ({ configured }), listTabs: async () => { throw new Error('read the sheet'); } });
  assert.equal((await library.refreshIfOld(at(3), sheets(true))).ran, false);
  assert.equal((await library.refreshIfOld(at(30), sheets(false))).ran, false);
  const r = await library.refreshIfOld(at(30), sheets(true));
  assert.equal(r.ran, true); assert.equal(r.ok, false); assert.match(r.error, /read the sheet/, 'a failed read keeps what was there');
  const server = read('src/server.js');
  assert.match(server, /copyLibrary'\)\.startScheduler/); assert.match(server, /liveCaptions'\)\.startScheduler/);
});

test('the window: the box is filled when the text arrives, never over typed words, and Create waits for it', () => {
  const js = read('public/aiBuilder.js');
  assert.match(js, /if \(aimState\.data\) aimFirstCaptions\(\);/);
  assert.match(js, /const typed = \(it\.primary_text \|\| ''\) !== it\._given;/);
  assert.match(js, /if \(aimStillWriting\(\)\) \{ toast\(/);
  assert.match(js, /data-aim-text-part="\$\{i\}"/);
  const mu = read('src/routes/metaUpload.js');
  assert.match(mu, /router\.post\('\/captions'/); assert.match(mu, /\['approved', 'written'\]\.includes\(pc\.copySource\)/, "someone's own copy in Ad Setup stays");
  assert.match(read('db/schema.sql'), /CREATE TABLE IF NOT EXISTS live_ad_captions/);
});
