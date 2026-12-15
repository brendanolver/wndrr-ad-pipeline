// v2.7.6 (WNDRR, 15 Dec 2026: "the hooks it is providing is nothing related or not a good hook. It seems to be just going off the name of
// the concepts. It should study the reference video and provide better hooks. And then with the music I would prefer if by default you
// could upload your own music file"). Generate gives Claude the example ad the edit copies -- the video maker's study of it (every shot,
// the hook on screen), its picture and the team's note -- and the product's colourways, and asks for a hook about the product, never the
// concept's name. (The music default is tested with the window, test/v275MakeEditsCards.test.js.)
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const ec = require('../src/lib/editChoices');
const ct = require('../src/lib/conceptTemplates');

const STUDY = {
  ad_name: '#344 NIMBUS HEAVY WEIGHT TEES (Concrete Flat Lay)',
  summary: 'Opens on a first-person walk holding the folded tees over the pavement, ending with them tossed onto the concrete.',
  words: "The perfect summer tee doesn't exist",
  shots: [
    { seconds: 1.4, shows: 'First-person walk holding two folded tees, then tossed onto the concrete', text: true },
    { seconds: 0.9, shows: 'Flat-lay of the blue tee on concrete', text: false },
  ],
};
const EXAMPLE = { name: 'Concrete Flat-Lay Drop', notes: 'Best flat lay of 2026', team_note: 'Havok Rugby, #028: 78 purchases', image: { media_type: 'image/jpeg', data: 'QUJD' } };
const CONCEPT = { concept_name: 'Concrete Drop', angle: 'the print up close', execution: 'tees dropped on concrete' };

test('the rules: study the example and the product first; never the concept\'s name; the video maker\'s hook rules kept', () => {
  const s = ec.HOOK_SYSTEM;
  assert.match(s, /the example ad this new edit copies \(what happens in it shot by shot, and the hook it had on screen\)/); // v2.7.7: after the best sellers
  assert.match(s, /The example shows a different product: the new edit is the same video with this product in it\./);
  assert.match(s, /Make it fit this product and the opening shot/); // v2.7.7 wording
  assert.match(s, /its print or graphic, what it shows and any words on it, front vs back/);
  assert.match(s, /Never name the concept or the edit style \("concrete drop", "rug drop", "flat lay", "POV iPhone", "edition"\)/);
  assert.match(s, /or narrate the action \("unrolling"/, 'the live "unrolling something good for you" hook');
  assert.match(s, /Under 45 characters\. At most one emoji\. Casual, like a friend talking\./); // v2.7.7: the casing follows the best seller
  assert.match(s, /Never mention prices, discounts or delivery/);
  assert.match(s, /Answer with the hook line only/);
});

test('the request: the pictures first (the example ad, then the product), then the study, the team\'s note, the product and its colourways', () => {
  const r = ec.hookRequest({
    productName: 'Members Box Fit Tee', productType: 'BOX FIT TEES', colours: ['Black', 'White', 'Black'], productImage: { media_type: 'image/png', data: 'UE5H' },
    concept: CONCEPT, study: STUDY, example: EXAMPLE, teamHooks: ['this back print goes crazy 😮‍💨'], usedHooks: ['white or black? 👀'], current: 'fit check ✅',
  });
  assert.equal(r.messages.length, 1);
  const [l1, img, l2, photo, txt] = r.messages[0].content;
  assert.deepEqual(l1, { type: 'text', text: 'Picture: the example ad this new edit copies (it shows a different product).' });
  assert.deepEqual(img, { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'QUJD' } });
  assert.deepEqual(l2, { type: 'text', text: 'Picture: Members Box Fit Tee, the product in the new edit.' });
  assert.deepEqual(photo, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'UE5H' } });
  assert.equal(txt.type, 'text');
  assert.equal(r.messages[0].content.length, 5);
  const onlyPhoto = ec.hookRequest({ productName: 'Members Box Fit Tee', productImage: { media_type: 'image/png', data: 'UE5H' }, concept: CONCEPT });
  assert.deepEqual(onlyPhoto.messages[0].content.map((b) => b.type), ['text', 'image', 'text'], 'no example picture: the product\'s alone');
  const t = txt.text;
  for (const part of [
    'THIS PRODUCT: Members Box Fit Tee (box fit tees)',
    'COLOURWAYS: Black, White',
    "CONCEPT (the team's name for the edit style; never put it in the hook): Concrete Drop",
    'THE EXAMPLE AD THIS EDIT COPIES\nExample ad: #344 NIMBUS HEAVY WEIGHT TEES (Concrete Flat Lay)',
    'What happens: Opens on a first-person walk',
    'Shot by shot:\n1. (1.4s, hook on screen) First-person walk holding two folded tees, then tossed onto the concrete\n2. (0.9s) Flat-lay of the blue tee on concrete',
    'Its on-screen hook: "The perfect summer tee doesn\'t exist"',
    "The team's note on it: Havok Rugby, #028: 78 purchases",
    'Creative Playbook notes: Best flat lay of 2026',
    'ANGLE: the print up close', 'WHAT THE VIDEO SHOWS: tees dropped on concrete',
    "THE TEAM'S HOOKS FOR THIS CONCEPT (match their voice; don't copy them):\n- this back print goes crazy",
    "HOOKS USED ALREADY (don't repeat these):\n- white or black? 👀",
    'IN THE BOX NOW (write a different one): fit check ✅',
    'Write one new hook for this product.',
  ]) assert.ok(t.includes(part), part);
  assert.ok(r.maxTokens >= 2000);
});

test('nothing studied and no picture: plain text, and it says so (the concept\'s notes are all there is)', () => {
  const r = ec.hookRequest({ productName: 'Members Box Fit Tee', concept: CONCEPT });
  assert.equal(typeof r.messages[0].content, 'string');
  assert.match(r.messages[0].content, /There is no study of the example ad, so go by the concept notes below\./);
  assert.doesNotMatch(r.messages[0].content, /COLOURWAYS/);
  const noted = ec.hookRequest({ productName: 'x', concept: CONCEPT, example: { ...EXAMPLE, image: null } });
  assert.equal(typeof noted.messages[0].content, 'string', 'the team\'s note without a picture');
  assert.match(noted.messages[0].content, /THE EXAMPLE AD THIS EDIT COPIES\nThe team's note on it: Havok Rugby/);
  assert.doesNotMatch(noted.messages[0].content, /Picture:/);
});

test('photoFrom: the stock system\'s product photo, fetched quickly; nothing when it isn\'t an https picture under 3.5 MB', async () => {
  const reply = (status, type, bytes) => async () => ({ ok: status === 200, status, headers: { get: () => type }, arrayBuffer: async () => new Uint8Array(bytes).buffer });
  const seen = [];
  const ok = await ec.photoFrom('https://amcloud-storage.s3.amazonaws.com/x/img/1', { fetchImpl: async (u, o) => { seen.push([u, o]); return reply(200, 'image/jpeg; charset=binary', [1, 2, 3])(); } });
  assert.deepEqual(ok, { media_type: 'image/jpeg', data: Buffer.from([1, 2, 3]).toString('base64') });
  assert.ok(seen[0][1].signal, 'a time limit');
  assert.equal(await ec.photoFrom('http://example.com/a.jpg', { fetchImpl: reply(200, 'image/jpeg', [1]) }), null, 'https only');
  assert.equal(await ec.photoFrom('', { fetchImpl: reply(200, 'image/jpeg', [1]) }), null);
  assert.equal(await ec.photoFrom('https://x/a', { fetchImpl: reply(404, 'image/jpeg', [1]) }), null);
  assert.equal(await ec.photoFrom('https://x/a', { fetchImpl: reply(200, 'text/html', [1]) }), null, 'not a picture');
  assert.equal(await ec.photoFrom('https://x/a', { fetchImpl: reply(200, 'image/tiff', [1]) }), null, 'not a type Claude reads');
  assert.equal(await ec.photoFrom('https://x/a', { fetchImpl: reply(200, 'image/png', []) }), null, 'empty');
  assert.equal(await ec.photoFrom('https://x/a', { fetchImpl: async () => { throw new Error('timed out'); } }), null);
  const big = { ok: true, headers: { get: () => 'image/png' }, arrayBuffer: async () => new ArrayBuffer(3.5 * 1024 * 1024 + 1) };
  assert.equal(await ec.photoFrom('https://x/a', { fetchImpl: async () => big }), null, 'too big');
});

test('too long: asked once more to say it shorter; quotes around the line go, quotes inside it stay', () => {
  const long = '"members only" print, and the fine print reads "worksafe? we\'ll see about that" 👀';
  const again = ec.hookRequest({ productName: 'Members Box Fit Tee', concept: CONCEPT, tooLong: long });
  assert.match(again.messages[0].content, /YOUR LAST ONE WAS TOO LONG \(\d+ characters; it must be under 45 to read at a glance\)\. Say it shorter: "members only" print/);
  assert.match(again.messages[0].content, /Write it again, under 45 characters\.$/);
  assert.doesNotMatch(ec.hookRequest({ productName: 'x', concept: CONCEPT }).messages[0].content, /TOO LONG/);
  assert.equal(ec.HOOK_MAX, 45);
  assert.equal(ec.parseHook(long), long, 'its quotes are part of it');
  assert.equal(ec.parseHook('"read the fine print 👀'), 'read the fine print 👀', 'a lone quote at one end goes');
  assert.equal(ec.parseHook('"read the fine print 👀"'), 'read the fine print 👀');
  assert.equal(ec.parseHook("'it's the one'"), "it's the one");
  assert.equal(ec.parseHook('“front: tiny. back: loud.”'), 'front: tiny. back: loud.');
  const routes = read('src', 'routes', 'aiCloud.js');
  const write = routes.slice(routes.indexOf("router.post('/write-hook'"), routes.indexOf("router.get('/library-song/:id'"));
  assert.match(write, /if \(hook\.length > editChoices\.HOOK_MAX\) \{[\s\S]*hookRequest\(\{ \.\.\.ask, tooLong: hook \}\)[\s\S]*if \(shorter && shorter\.length < hook\.length\) hook = shorter;/);
});

// A db that answers the queries studyOf and exampleFor make
const fakeDb = (rows) => ({
  calls: [],
  async query(sql, params) {
    this.calls.push({ sql, params });
    for (const [match, answer] of rows) if (match.test(sql)) return { rows: typeof answer === 'function' ? answer(params) : answer };
    return { rows: [] };
  },
});
const TEMPLATE = { version: 1, key: 'meta:120254650790920754', name: 'Havok Rugby', summary: 'A sweat dropped on concrete', text: { words: 'NOT YOUR AVERAGE SWEAT', until_shot: 2 },
  shots: [{ n: 1, seconds: 1.2, shows: 'sweat held over concrete', text: true }, { n: 2, seconds: 0.8, shows: 'sweat lands' }, { n: 3, seconds: 1, shows: 'back print' }] };

test('studyOf: the video maker\'s study, from the app only (no Meta); a product type\'s own example wins; null when not studied', async () => {
  const db = fakeDb([
    [/FROM concept_templates WHERE concept_key/, (p) => (p[0] === 'concrete flat-lay drop' ? [{ id: 4, concept_name: 'Concrete Flat-Lay Drop', is_on: false, template: TEMPLATE }] : [])],
    [/FROM concept_template_examples/, [{ id: 9, ad_name: '#344 NIMBUS', product_types: ['BOX FIT TEES'], template: { ...TEMPLATE, summary: 'Two tees tossed on concrete', text: { words: 'perfect summer tee' } } }]],
  ]);
  const sweat = await ct.studyOf(db, { conceptName: 'Concrete Drop', playbookName: 'Concrete Flat-Lay Drop', productType: 'SWEATS' });
  assert.deepEqual(sweat, {
    ad_name: 'Havok Rugby', summary: 'A sweat dropped on concrete', words: 'NOT YOUR AVERAGE SWEAT',
    shots: [{ seconds: 1.2, shows: 'sweat held over concrete', text: true }, { seconds: 0.8, shows: 'sweat lands', text: true }, { seconds: 1, shows: 'back print', text: false }],
  }, 'a template that is off still has its study; the hook is up until shot 2');
  assert.ok(!db.calls.some((c) => /graph|meta_ads/i.test(c.sql)), 'Meta is never asked');
  const tee = await ct.studyOf(db, { conceptName: 'Concrete Drop', playbookName: 'Concrete Flat-Lay Drop', productType: () => 'BOX FIT TEES' });
  assert.equal(tee.ad_name, '#344 NIMBUS');
  assert.equal(tee.summary, 'Two tees tossed on concrete');
  assert.deepEqual(tee.shots.map((s) => s.text), [true, false, false], 'no until_shot: the first shot');
  assert.equal(await ct.studyOf(fakeDb([]), { conceptName: 'Styling' }), null);
  const notYet = fakeDb([[/FROM concept_templates WHERE concept_key/, [{ id: 5, concept_name: 'In the Wild', is_on: true, template: null }]]]);
  assert.equal(await ct.studyOf(notYet, { conceptName: 'In the Wild' }), null);
});

test('exampleFor: the Playbook example\'s note and picture (the team\'s cover first; a photo type under 3.5 MB only)', async () => {
  const db = fakeDb([
    [/FROM drop_product_plan_slots s JOIN proven_winners/, [{ name: 'Rug Drop', description: 'Rug drop  notes', reference_id: 12, comment: 'Doomsday Box Fit Tee, #081' }]],
    [/FROM reference_library_images/, [{ mime_type: 'image/png', data: Buffer.from('png!') }]],
  ]);
  const ex = await ec.exampleFor(db, 4);
  assert.deepEqual(ex, { name: 'Rug Drop', notes: 'Rug drop notes', team_note: 'Doomsday Box Fit Tee, #081', image: { media_type: 'image/png', data: Buffer.from('png!').toString('base64') } });
  const img = db.calls.find((c) => /reference_library_images/.test(c.sql));
  assert.match(img.sql, /ORDER BY \(kind = 'cover'\) DESC LIMIT 1/);
  assert.deepEqual(img.params, [12, 3.5 * 1024 * 1024, ['image/jpeg', 'image/png', 'image/gif', 'image/webp']]);
  assert.equal(await ec.exampleFor(fakeDb([]), 4), null, 'not a Playbook concept');
});

test('the route: Generate reads the study, the example and the product\'s colours, all at once, and never fails for want of them', () => {
  const routes = read('src', 'routes', 'aiCloud.js');
  const write = routes.slice(routes.indexOf("router.post('/write-hook'"), routes.indexOf("router.get('/library-song/:id'"));
  assert.match(write, /conceptTemplates\.studyOf\(pool, \{ conceptName: concept\.concept_name, playbookName: concept\.playbook_name, productType: productTypeLater\(dropId, productCode\) \}\)\.catch\(\(\) => null\)/);
  assert.match(write, /editChoices\.exampleFor\(pool, assetId\)\.catch\(\(\) => null\)/);
  assert.match(write, /productLook\(dropId, productCode\)\.catch\(\(\) => \(\{ colours: \[\], type: '', photo: null \}\)\)/);
  assert.match(write, /const productImage = look\.photo \? await editChoices\.photoFrom\(look\.photo\) : null;/);
  assert.match(write, /productName, productType: look\.type, colours: look\.colours, productImage, concept, study, example,/);
  const look = routes.slice(routes.indexOf('async function productLook('), routes.indexOf("router.post('/write-hook'"));
  assert.match(look, /setTimeout\(\(\) => resolve\(null\), 4000\)/, 'never waits long for the stock system');
  assert.match(look, /apparelmagic\.resolveColourName\(catalogue, s\.style_code\)/);
  assert.match(look, /String\(s\.style_code\)\.slice\(String\(productCode\)\.length\)/, 'else the end of the style code (BLK, WHT)');
  assert.match(look, /photo: pic \? pic\.imageUrl : null/, 'the first colourway with a photo');
});
