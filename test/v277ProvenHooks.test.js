// v2.7.7 (WNDRR, 15 Dec 2026: "the hooks aren't much better? Can it look through our ad account or ad library and look at the same video
// types e.g. Rug Drop and then source ideas for text there?"). The on-screen hooks of WNDRR's best-selling past ads of the same kind of
// video are read off their covers once (Claude) and kept; Generate starts from one of them, and the ▾ list offers them.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const ph = require('../src/lib/provenHooks');
const ec = require('../src/lib/editChoices');
const guard = require('../src/lib/metaRequestGuard');
const metaAds = require('../src/lib/metaAds');

// A database that answers the queries provenHooks makes: the Playbook example's label, the best sellers, and the hooks kept.
function fakeDb({ label = 'RUG DROP', top = [], kept = [] } = {}) {
  const store = new Map(kept.map((k) => [k.meta_creative_id, k]));
  const calls = [];
  return {
    store, calls,
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql.includes('FROM proven_winners pw JOIN reference_library')) return { rows: label ? [{ concept_label: label }] : [] };
      if (sql.includes('WITH ads AS')) return { rows: top };
      if (sql.includes('FROM meta_creative_hooks WHERE')) return { rows: params[0].filter((id) => store.has(id)).map((id) => store.get(id)) };
      if (sql.includes('INSERT INTO meta_creative_hooks')) {
        store.set(params[0], { meta_creative_id: params[0], hook: params[1], status: params[2], error: params[3], read_at: new Date() });
        return { rows: [] };
      }
      throw new Error(`unexpected query: ${sql.slice(0, 80)}`);
    },
  };
}
const TOP = [
  { meta_creative_id: '1', ad_name: '#320_RAIDER_RUG DROP', ads: 3, spend: 500, purchases: 41, value: 2720 },
  { meta_creative_id: '2', ad_name: '#321_DOOMSDAY_RUG DROP', ads: 6, spend: 700, purchases: 29, value: 1442 },
  { meta_creative_id: '3', ad_name: '#283_TARGET CREW_RUG DROP', ads: 2, spend: 900, purchases: 55, value: 2376 },
  { meta_creative_id: '4', ad_name: '#331_BLACK FRIDAY_RUG DROP', ads: 1, spend: 100, purchases: 19, value: 910 },
];

test('labelsFor: the concept\'s name, its Playbook name (also without "Drop") and its Playbook example\'s label, matched loosely', async () => {
  const db = fakeDb({ label: 'CONCRETE FLAT LAY' });
  const r = await ph.labelsFor(db, { conceptName: 'Concrete Drop', playbookName: 'Concrete Flat-Lay Drop' });
  assert.deepEqual(r.keys.sort(), ['CONCRETE', 'CONCRETEDROP', 'CONCRETEFLATLAY', 'CONCRETEFLATLAYDROP']);
  assert.equal(r.label, 'CONCRETE FLAT LAY');
  assert.equal(ph.norm('Concrete Flat Lays'), ph.norm('CONCRETE FLATLAY'), 'spaces, case and a plural S don\'t matter');
  const itw = await ph.labelsFor(fakeDb({ label: null }), { conceptName: 'In the Wild' });
  assert.deepEqual(itw.keys.sort(), ['INTHEWILD', 'ITW'], 'ITW is how some ads are named');
  assert.equal(itw.label, 'In the Wild', 'no Playbook example: its own name');
  const pov = await ph.labelsFor(fakeDb({ label: 'FIT CHECK' }), { conceptName: 'POV iPhone', playbookName: 'POV iPhone' });
  assert.ok(pov.keys.includes('FITCHECK'), 'POV iPhone\'s example ad is labelled FIT CHECK');
});

test('topCreatives: the account\'s ads of that kind, by their classification or a part of their name, best-selling creatives first', async () => {
  const db = fakeDb({ top: TOP });
  await ph.topCreatives(db, ['RUGDROP']);
  const q = db.calls.find((c) => c.sql.includes('WITH ads AS'));
  assert.match(q.sql, /c\.concept_label/);
  assert.match(q.sql, /string_to_array\(upper\(coalesce\(m\.ad_name, ''\)\), '_'\)/, 'a part of the ad name between underscores');
  assert.match(q.sql, /NOT coalesce\(c\.excluded_from_intelligence, false\)/);
  assert.match(q.sql, /GROUP BY a\.meta_creative_id/, 'copies of one ad are one creative');
  assert.match(q.sql, /ORDER BY sum\(i\.purchases\) DESC, sum\(i\.purchase_value\) DESC/);
  assert.deepEqual(q.params, [['RUGDROP'], 50, ph.TOP, 3], 'at least $50 spent and 3 sales');
  assert.deepEqual(await ph.topCreatives(fakeDb(), []), [], 'no labels: nothing asked');
});

test('captionOf: Claude reads the caption laid over the video, not the print on the clothes; NONE is no caption', async () => {
  const img = { media_type: 'image/jpeg', data: 'QUJD' };
  let sent;
  const callModel = async (req) => { sent = req; return { text: 'DID WE COOK WITH THESE...? 🫣' }; };
  assert.equal(await ph.captionOf(img, { callModel }), 'DID WE COOK WITH THESE...? 🫣');
  assert.match(sent.system, /not text printed on clothing/);
  assert.equal(sent.messages[0].content[0].type, 'image');
  assert.equal(sent.messages[0].content[0].source.data, 'QUJD');
  assert.equal(await ph.captionOf(img, { callModel: async () => ({ text: 'NONE' }) }), '');
  assert.equal(await ph.captionOf(img, { callModel: async () => ({ text: 'Caption: "clean hoodies only 🧼"' }) }), 'clean hoodies only 🧼');
});

test('coverOf: the video\'s own cover, else Meta\'s thumbnail; a Meta error is thrown', async () => {
  const asked = [];
  const get = async (p, params) => { asked.push([p, params]); return { status: 200, data: { thumbnail_url: 'https://t/thumb.jpg', object_story_spec: { video_data: { image_url: 'https://t/cover.jpg' } } } }; };
  const photoFrom = async (u) => (u === 'https://t/cover.jpg' ? { media_type: 'image/jpeg', data: 'Q09WRVI=' } : null);
  assert.deepEqual(await ph.coverOf('123', { get, photoFrom }), { media_type: 'image/jpeg', data: 'Q09WRVI=' });
  assert.equal(asked[0][0], '/123');
  assert.match(asked[0][1].fields, /object_story_spec/);
  const thumbOnly = async (u) => (u === 'https://t/thumb.jpg' ? { media_type: 'image/jpeg', data: 'VA==' } : null);
  assert.equal((await ph.coverOf('123', { get, photoFrom: thumbOnly })).data, 'VA==', 'the thumbnail when the cover can\'t be had');
  await assert.rejects(ph.coverOf('9', { get: async () => ({ status: 400, data: { error: { message: 'Unsupported get request', code: 100 } } }), photoFrom }));
});

test('forConcept: kept hooks only unless asked to read; read ones are kept (none and failed too); the same words told once, sales added', async (t) => {
  t.mock.method(metaAds, 'configured', () => true);
  guard.reset();
  const kept = [{ meta_creative_id: '3', hook: '', status: 'none', read_at: new Date() }];
  const db = fakeDb({ top: TOP, kept });
  const plain = await ph.forConcept(db, { conceptName: 'Rug Drop', playbookName: 'Rug Drop' });
  assert.deepEqual(plain.hooks, [], 'the window opening never waits for Meta');
  assert.equal(db.calls.filter((c) => c.sql.includes('INSERT')).length, 0);

  const captions = { 1: 'DID WE COOK WITH THESE...? 🫣', 2: 'NOT YOUR AVERAGE GRAPHIC TEE🔥', 4: 'did we cook with these? 🫣' };
  const metaAsked = [];
  const deps = {
    get: async (p) => { metaAsked.push(p); if (p === '/2') return { status: 500, data: { error: { message: 'boom', code: 1 } } }; return { status: 200, data: { object_story_spec: { video_data: { image_url: `https://c${p}` } } } }; },
    photoFrom: async (u) => ({ media_type: 'image/jpeg', data: Buffer.from(u).toString('base64') }),
    callModel: async (req) => ({ text: captions[Buffer.from(req.messages[0].content[0].source.data, 'base64').toString().replace('https://c/', '')] }),
  };
  const r = await ph.forConcept(db, { conceptName: 'Rug Drop', playbookName: 'Rug Drop' }, { read: true, deps });
  assert.deepEqual(metaAsked.sort(), ['/1', '/2', '/4'], 'the one kept as "none" isn\'t read again');
  assert.equal(r.label, 'RUG DROP');
  assert.deepEqual(r.hooks, [{ hook: 'DID WE COOK WITH THESE...? 🫣', sales: 60, roas: 6.1, ads: 4 }], 'the same words on two creatives: one hook, their sales added');
  assert.equal(db.store.get('2').status, 'failed');
  assert.match(db.store.get('2').error, /^Meta: /);
  assert.equal(db.store.get('1').status, 'read');

  const again = await ph.forConcept(db, { conceptName: 'Rug Drop', playbookName: 'Rug Drop' }, { read: true, deps });
  assert.equal(metaAsked.length, 3, 'nothing read twice; a failed read waits a day');
  assert.equal(again.hooks.length, 1);
  assert.equal(ph.needsRead({ status: 'failed', read_at: new Date(Date.now() - 25 * 3600 * 1000) }), true);
  assert.equal(ph.needsRead({ status: 'read', read_at: new Date(0) }), false, 'a hook read is kept for good');
});

test('forConcept: Meta isn\'t asked while automatic Meta refresh or proven hooks are off, or Meta asked us to wait', async (t) => {
  t.mock.method(metaAds, 'configured', () => true);
  const deps = { get: async () => { throw new Error('Meta must not be asked'); }, callModel: async () => { throw new Error('Claude must not be asked'); } };
  for (const [name, value] of [['PROVEN_HOOKS', 'off'], ['META_AUTO_SYNC', 'off']]) {
    const before = process.env[name];
    process.env[name] = value;
    try {
      guard.reset();
      const r = await ph.forConcept(fakeDb({ top: TOP }), { conceptName: 'Rug Drop' }, { read: true, deps });
      assert.deepEqual(r.hooks, [], `${name}=off`);
    } finally {
      if (before === undefined) delete process.env[name]; else process.env[name] = before;
    }
  }
  guard.reset();
  guard.noteRateLimit({ retryAfterSeconds: 60 });
  const r = await ph.forConcept(fakeDb({ top: TOP }), { conceptName: 'Rug Drop' }, { read: true, deps });
  assert.deepEqual(r.hooks, [], 'cooling down after a rate limit');
  guard.reset();
});

test('the request: the best sellers first, with their sales; the rules say start from one, keep its trick, leave out that ad\'s names', () => {
  const proven = { label: 'RUG DROP', hooks: [{ hook: 'DID WE COOK WITH THESE...? 🫣', sales: 122, roas: 4, ads: 5 }, { hook: 'clean hoodies only 🧼', sales: 1, roas: null, ads: 1 }] };
  const r = ec.hookRequest({ productName: 'Channel Panel Box Fit Tee', concept: { concept_name: 'Rug Drop' }, proven, usedHooks: ['black or white? 👀'] });
  const text = r.messages[0].content;
  assert.match(text, /WNDRR'S BEST-SELLING RUG DROP ADS: THEIR ON-SCREEN HOOKS \(the same kind of video, from WNDRR's own ad account, best first: start from one of these\)\n- "DID WE COOK WITH THESE\.\.\.\? 🫣" \(122 sales, 4x return, 5 ads\)\n- "clean hoodies only 🧼" \(1 sale\)/);
  assert.ok(text.indexOf('BEST-SELLING') < text.indexOf('HOOKS USED ALREADY'));
  const s = ec.HOOK_SYSTEM;
  assert.match(s, /When you're given best-selling hooks, start from one of them\./);
  assert.match(s, /Keep the best seller's style: its casing \(ALL CAPS or lowercase\), punctuation and emoji\./);
  assert.match(s, /leave out what was about that ad alone \(another product's name like "Doomsday", a person's name, a season, a price\)/);
  assert.match(s, /use a different best seller's trick each time/);
  assert.match(s, /don't claim facts you weren't given \(that it sold out before, how many are left\)/);
  assert.doesNotMatch(ec.hookRequest({ productName: 'X', concept: { concept_name: 'Rug Drop' } }).messages[0].content, /BEST-SELLING/, 'none: not mentioned');
});

test('parseHook: the hook is the last line when Claude thinks out loud first', () => {
  assert.equal(ec.parseHook('"Summer tees for under $35??" uses a price, which is banned.\nDID WE COOK WITH THIS ONE? 🫣'), 'DID WE COOK WITH THIS ONE? 🫣');
  assert.equal(ec.parseHook('THE CLEANEST TEE WE\'VE DROPPED.'), 'THE CLEANEST TEE WE\'VE DROPPED.');
});

test('the app: kept in meta_creative_hooks; Generate reads them with the rest; the window lists them; read in the background', () => {
  const schema = read('db', 'schema.sql');
  assert.match(schema, /CREATE TABLE IF NOT EXISTS meta_creative_hooks \(\n {2}meta_creative_id VARCHAR\(64\) PRIMARY KEY,/);
  assert.match(schema, /status VARCHAR\(10\) NOT NULL CHECK \(status IN \('read', 'none', 'failed'\)\)/);
  const route = read('src', 'routes', 'aiCloud.js');
  assert.match(route, /provenHooks\.forConcept\(pool, \{ conceptName: concept\.concept_name, playbookName: concept\.playbook_name \}, \{ read: true, budgetMs: 12000 \}\)\.catch\(\(\) => null\)/);
  assert.match(route, /productName, productType: look\.type, colours: look\.colours, productImage, concept, study, example, proven,/);
  assert.match(route, /proven_hooks: proven\.hooks,\n\s+proven_label: proven\.label,/);
  assert.match(route, /provenHooks\.warm\(pool, toRead\);/);
  assert.match(read('src', 'server.js'), /require\('\.\/lib\/provenHooks'\)\.startScheduler\(require\('\.\/db'\)\.pool\);/);
  const ui = read('public', 'production.js');
  assert.match(ui, /Best-selling \$\{prodAttr\(c\.proven_label \|\| c\.concept_name\)\} hooks from past ads/);
  assert.match(ui, /function prodMakeUseProven\(id, i\)/);
  assert.match(read('public', 'production.css'), /\.cpd-mk-sales\{/);
});
