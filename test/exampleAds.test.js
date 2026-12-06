// v2.2.3 (WNDRR, 7 Dec 2026): an example can be one of WNDRR's Meta ads, typed by its name (Settings > Creative Playbook, and an Overall
// Drop Creative concept's example window), and the examples the team sent are set once at start-up on concepts that have none.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const ex = require('../src/lib/exampleAds');
const dc = require('../src/lib/dropCreatives');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const AD = { meta_ad_id: '120250000000000001', meta_creative_id: '900000000000001', ad_name: '#285_26-WK20_14-05_INSTITUTE 1/4 ZIP_SWEATS_COFFEE_Video_Single_MARK_FIT CHECK' };

// a stand-in database: answers the ad lookup from a list, and records every query
function fakeDb(ads = [AD], refs = {}) {
  const seen = [];
  return {
    seen,
    async query(sql, params = []) {
      seen.push({ sql, params });
      if (/FROM meta_ads/.test(sql)) {
        const [id, key] = params;
        return { rows: ads.filter((a) => a.meta_ad_id === id || ex.adKey(a.ad_name) === key).slice(0, 1) };
      }
      if (/SELECT name, reference_id FROM proven_winners/.test(sql)) return { rows: [{ name: 'POV iPhone', reference_id: refs.id || null }] };
      if (/SELECT link, meta_ad_id FROM reference_library/.test(sql)) return { rows: [refs.row] };
      if (/INSERT INTO reference_library/.test(sql)) return { rows: [{ id: 77 }] };
      return { rows: [] };
    },
  };
}

test('an ad\'s name is matched with spaces squeezed, with or without its #, in any case', () => {
  assert.strictEqual(ex.adKey('  #285_26-WK20   FIT CHECK '), '285_26-wk20 fit check');
  assert.strictEqual(ex.adKey('285_26-WK20 FIT CHECK'), ex.adKey('#285_26-WK20 FIT CHECK'));
  assert.ok(ex.isLink('https://www.instagram.com/p/x/') && !ex.isLink(AD.ad_name));
  assert.match(read('src', 'lib', 'exampleAds.js'), /lower\(regexp_replace\(regexp_replace\(btrim\(COALESCE\(ad_name, ''\)\), '\\\\s\+', ' ', 'g'\), '\^#\\\\s\*', ''\)\) = \$2/, 'the same squeezing in SQL');
});

test('typed text -> a link stays a link; a Meta ad\'s name (or ID) becomes that ad; anything else is refused in plain words', async () => {
  assert.deepStrictEqual(await ex.resolveExample(fakeDb(), '  https://www.instagram.com/p/abc/ '), { link: 'https://www.instagram.com/p/abc/', meta_ad_id: null, meta_creative_id: null, ad_name: null });
  assert.strictEqual(await ex.resolveExample(fakeDb(), '   '), null);
  const byName = await ex.resolveExample(fakeDb(), `  ${AD.ad_name.toLowerCase()} `);
  assert.deepStrictEqual(byName, { link: `https://adsmanager.facebook.com/adsmanager/manage/ads?selected_ad_ids=${AD.meta_ad_id}`, meta_ad_id: AD.meta_ad_id, meta_creative_id: AD.meta_creative_id, ad_name: AD.ad_name });
  assert.strictEqual((await ex.resolveExample(fakeDb(), AD.meta_ad_id)).meta_ad_id, AD.meta_ad_id, 'the ad ID works too');
  const missing = await ex.resolveExample(fakeDb([]), '#999_NOT AN AD').catch((e) => e);
  assert.strictEqual(missing.status, 400);
  assert.match(missing.message, /There's no Meta ad called "#999_NOT AN AD" in the app\. Copy the ad's name from Ads Manager, or paste a link\./);
  const bare = await ex.resolveExample(fakeDb(), 'instagram.com/reel/abc').catch((e) => e);
  assert.strictEqual(bare.status, 400);
  assert.match(bare.message, /starting with https:\/\//);
  assert.ok(dc.badLink('javascript:alert(1)') && dc.badLink('www.tiktok.com/@x/video/1') && !dc.badLink(AD.ad_name));
});

test('Playbook example: the same ad (or the same link) again changes nothing; a new one replaces the ad and its link together', async () => {
  const same = fakeDb([AD], { id: 5, row: { link: 'https://www.instagram.com/p/old/', meta_ad_id: AD.meta_ad_id } });
  assert.strictEqual(await ex.savePlaybookExample(same, 1, ex.fromAd(AD), null), null, 'a v1.9.9 example keeps its Instagram link');
  const sameLink = fakeDb([AD], { id: 5, row: { link: 'https://www.instagram.com/p/old/', meta_ad_id: AD.meta_ad_id } });
  assert.strictEqual(await ex.savePlaybookExample(sameLink, 1, { link: 'https://www.instagram.com/p/old/', meta_ad_id: null, meta_creative_id: null }, null), null);
  const change = fakeDb([AD], { id: 5, row: { link: 'https://www.instagram.com/p/old/', meta_ad_id: '1' } });
  assert.deepStrictEqual(await ex.savePlaybookExample(change, 1, { link: 'https://www.instagram.com/p/new/', meta_ad_id: null, meta_creative_id: null }, null), { id: 5, link: 'https://www.instagram.com/p/new/' });
  assert.deepStrictEqual(change.seen.find((q) => /UPDATE reference_library/.test(q.sql)).params, ['https://www.instagram.com/p/new/', null, null, 5], 'a new link drops the old ad');
  const fresh = fakeDb([AD], {});
  assert.deepStrictEqual(await ex.savePlaybookExample(fresh, 1, ex.fromAd(AD), { name: 'Lucy', id: 3 }), { id: 77, link: ex.adsManagerLink(AD.meta_ad_id) });
  const ins = fresh.seen.find((q) => /INSERT INTO reference_library/.test(q.sql));
  assert.deepStrictEqual(ins.params.slice(4), [AD.meta_ad_id, AD.meta_creative_id], 'the new record is the ad, so its cover is the ad\'s own');
  const pw = read('src', 'routes', 'provenWinners.js');
  assert.ok(!pw.includes('async function saveReference'), 'one save for both: lib/exampleAds');
  assert.match(pw, /const example = hasReference \? await exampleFrom\(body, res\) : \{ ok: true, ex: null \};/, 'looked up before anything is written');
  assert.match(pw, /\(SELECT m\.ad_name FROM meta_ads m WHERE m\.meta_ad_id = rl\.meta_ad_id\) AS reference_ad_name/);
});

test('the team\'s examples: POV iPhone, Ecom BTS (Playbook) and Range Layout (Overall Drop Creative), once each, never over a person\'s own', () => {
  assert.deepStrictEqual(ex.TEAM_EXAMPLES.map((e) => e.concept), ['POV iPhone', 'Ecom BTS']);
  assert.match(ex.TEAM_EXAMPLES[0].ad, /^#285_26-WK20_14-05_INSTITUTE 1\/4 ZIP_/);
  assert.match(ex.TEAM_EXAMPLES[1].ad, /^#344_26-WK48_24-11_NIMBUS_HEAVY WEIGHT TEES_/);
  assert.match(dc.PLACEHOLDERS.find((p) => p.concept_name === 'Range Layout').example, /^#345_26-WK48_24-11_DECEMBER INJECTION DEL\. 2_OTHER_\*_Image_Single_\*_RANGE LAYOUT_New Arrivals$/);
  const lib = read('src', 'lib', 'exampleAds.js');
  assert.match(lib, /if \(pw\.reference_id\) \{ await mark\(k\); out\.kept\.push/, 'a concept that already has an example keeps it');
  assert.match(lib, /if \(!ad\) \{ out\.waiting\.push\(`\$\{e\.concept\}: ad not in the app's Meta data yet`\); continue; \}/, 'not marked: tried again next start-up');
  assert.match(lib, /AND lower\(btrim\(c\.concept_name\)\) = lower\(\$3\) AND c\.reference_link IS NULL/, 'only drops with no example for it');
  assert.match(lib, /d\.launch_date >= \(now\(\) AT TIME ZONE 'Australia\/Sydney'\)::date/, 'only upcoming drops');
  assert.match(read('src', 'server.js'), /require\('\.\/lib\/exampleAds'\)\.applyTeamExamples\(pool\)/);
  const route = read('src', 'routes', 'dropCreatives.js');
  assert.match(route, /p\.example \? exampleAds\.findAd\(pool, p\.example\)/, 'a new drop starts with it');
  assert.match(read('db', 'schema.sql'), /ALTER TABLE drop_creatives ADD COLUMN IF NOT EXISTS reference_meta_ad_id VARCHAR\(64\);/);
});

test('the page: the example box takes a link or an ad\'s name; a Meta ad shows its cover and plays (Overall Drop Creative: in the window, still editable)', () => {
  const html = read('public', 'index.html');
  assert.match(html, /<label>Example <span class="hint">\(optional: a link, or a Meta ad's name\)<\/span>\s*<input type="text" id="pw-reference"/);
  assert.match(read('public', 'app.js'), /\.value = \(pw && \(pw\.reference_ad_name \|\| pw\.reference_link\)\) \|\| '';/);
  const exJs = read('public', 'examplePreview.js');
  assert.match(exJs, /if \(d\.exAd && d\.exDc\) return exOpen\(\{[^}]*metaAdId: d\.exAd, adName: d\.exAdname \}\);/);
  assert.match(exJs, /<input type="text" id="ex-link-input" value="\$\{exAttr\(adName \|\| link\)\}"/);
  assert.match(exJs, /async function exShowAd\(adId\)/);
  assert.match(exJs, /api\('\/ad-creative\/thumbnails', \{ method: 'POST', body: JSON\.stringify\(\{ ad_ids: need, size: 'large' \}\) \}\)/);
  assert.ok(!/Paste a full link, starting with https/.test(exJs), 'the server checks it (a name is fine)');
  assert.match(read('public', 'dropCreatives.js'), /if \(typeof exFillAdCovers === 'function'\) exFillAdCovers\(root\);/);
});
