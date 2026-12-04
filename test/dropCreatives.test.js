// Whole drop creatives (v2.1.2): the pure helpers and the page wiring. No database, Dropbox or Claude needed.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const dc = require('../src/lib/dropCreatives');
const cloud = require('../src/lib/aiCloud');

const CODES = ['W26MA002', 'W26MA010', 'W26MA009'];
const PRODUCTS = [
  { code: 'W26MA002', name: 'STREAM PANEL BOX FIT TEE', colours: ['Black', 'Cream'], image: 'https://img.example/a.jpg' },
  { code: 'W26MA010', name: 'SIDE POCKET HEAVY WEIGHT TEE', colours: [], image: null },
  { code: 'W26MA009', name: 'CADENCE HEAVY WEIGHT TEE', colours: ['Black'], image: 'http://insecure.example/c.jpg' },
];
const DROP = { name: 'December Drop 2', launch_date: '2026-12-08' };

test('the team\'s four examples are the starters, with the right edit styles', () => {
  assert.deepStrictEqual(dc.STARTERS.map((s) => [s.concept_name, s.edit_style]), [
    ['Roll bar talk-through', 'talking'], ['Rug drop (all styles)', 'music'], ['Founder video', 'talking'], ['Ladder climb', 'music'],
  ]);
});

test('product codes: only the drop\'s own survive, and every product (or none) is stored as "the whole drop"', () => {
  assert.deepStrictEqual(dc.cleanProductCodes(['W26MA002', 'NOPE', 'W26MA002'], CODES), ['W26MA002']);
  assert.deepStrictEqual(dc.cleanProductCodes(CODES, CODES), []);
  assert.deepStrictEqual(dc.cleanProductCodes([], CODES), []);
  assert.deepStrictEqual(dc.cleanProductCodes('W26MA002', CODES), []);
});

test('cleanFields keeps only the fields sent, and refuses bad values in plain words', () => {
  assert.deepStrictEqual(dc.cleanFields({ status: 'shooting' }, CODES), { status: 'shooting' });
  const f = dc.cleanFields({
    concept_name: '  Rug   drop  ', edit_style: 'talking', assignee: '', hooks: ['  one ', '', { text: 'two' }],
    shots: ['wide of the rug', { name: 'close up', capture: 'handheld' }, { name: '' }], product_codes: ['W26MA010'], idea: '  x  ', source: 'ai',
  }, CODES);
  assert.strictEqual(f.concept_name, 'Rug drop');
  assert.strictEqual(f.edit_style, 'talking');
  assert.strictEqual(f.assignee, null);
  assert.deepStrictEqual(JSON.parse(f.hooks), ['one', 'two']);
  assert.deepStrictEqual(JSON.parse(f.shots), [{ name: 'wide of the rug', capture: null }, { name: 'close up', capture: 'handheld' }]);
  assert.deepStrictEqual(f.product_codes, ['W26MA010']);
  assert.strictEqual(f.idea, 'x');
  assert.strictEqual(f.source, 'ai');
  assert.throws(() => dc.cleanFields({ concept_name: '   ' }, CODES), (e) => e.status === 400);
  assert.throws(() => dc.cleanFields({ edit_style: 'dance' }, CODES), (e) => e.status === 400);
  assert.throws(() => dc.cleanFields({ status: 'shipped' }, CODES), (e) => e.status === 400);
  assert.throws(() => dc.cleanFields({ assignee: 'Bob' }, CODES), (e) => e.status === 400);
  assert.strictEqual(dc.cleanFields({ assignee: 'Shez' }, CODES).assignee, 'Shez');
});

test('Dropbox folders: <DROP>/WHOLE DROP/<CONCEPT> under 1. FOOTAGE IN and 2. ADS OUT', () => {
  const f = dc.folders('/KOH/WNDRR', 'December Drop 2', 'Rug drop (all styles)', cloud.FOLDERS);
  assert.strictEqual(f.footage, '/KOH/WNDRR/AI ADS BUILDER/1. FOOTAGE IN/DECEMBER DROP 2/WHOLE DROP/RUG DROP (ALL STYLES)');
  assert.strictEqual(f.out, '/KOH/WNDRR/AI ADS BUILDER/2. ADS OUT/DECEMBER DROP 2/WHOLE DROP/RUG DROP (ALL STYLES)');
  assert.ok(!dc.folders('/W', 'D', 'a/b', cloud.FOLDERS).footage.endsWith('/a/b'), 'a slash in a name never makes a sub folder');
});

test('the suggest prompt names every product and what is already planned, and only sends https pictures', () => {
  const p = dc.suggestPrompt({ drop: DROP, products: PRODUCTS, existing: ['Founder video'], usedBefore: ['Poster drop'], direction: 'summer', count: 3 });
  const content = p.messages[0].content;
  const asked = content.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
  PRODUCTS.forEach((x) => assert.ok(asked.includes(x.name), x.name));
  assert.ok(asked.includes('Founder video') && asked.includes('Poster drop') && asked.includes('summer') && asked.includes('Suggest 3'));
  const images = content.filter((b) => b.type === 'image');
  assert.deepStrictEqual(images.map((b) => b.source.url), ['https://img.example/a.jpg']);
  assert.match(p.system, /WHOLE DROP creative/);
  assert.match(p.system, /Never invent prices/);
  assert.match(p.system, /never by their product codes/);
  const plain = dc.suggestPrompt({ drop: DROP, products: PRODUCTS, withImages: false });
  assert.strictEqual(typeof plain.messages[0].content, 'string');
  assert.ok(dc.suggestPrompt({ drop: DROP, products: PRODUCTS, count: 99 }).messages[0].content.at(-1).text.includes(`Suggest ${dc.MAX_IDEAS}`));
});

test('the write prompt changes with the edit style and lists only the featured products', () => {
  const talking = dc.writePrompt({ drop: DROP, products: PRODUCTS, creative: { concept_name: 'Roll bar talk-through', edit_style: 'talking', idea: 'walk the rack' }, featured: PRODUCTS.slice(0, 2), withImages: false });
  assert.match(talking.system, /talking points/);
  assert.match(talking.messages[0].content, /these 2 products/);
  assert.match(talking.messages[0].content, /walk the rack/);
  const music = dc.writePrompt({ drop: DROP, products: PRODUCTS, creative: { concept_name: 'Ladder climb', edit_style: 'music' }, featured: PRODUCTS, withImages: false });
  assert.match(music.system, /beat by beat/);
  assert.match(music.messages[0].content, /every product in the drop/);
  assert.doesNotThrow(() => JSON.parse(music.system.slice(music.system.indexOf('{'), music.system.indexOf('}]}') + 3)), 'the answer shape shown to Claude is valid JSON');
});

test('Claude\'s answers are read even inside a code fence, and cleaned', () => {
  const ideas = dc.parseSuggestions('Here you go:\n```json\n{"ideas":[{"concept_name":"Stack drop","edit_style":"music","products":"all","idea":"Tees stacked","why":"fun"},{"concept_name":"Pair up","edit_style":"weird","products":["W26MA002","ZZZ"]},{"edit_style":"music"}]}\n```', CODES);
  assert.deepStrictEqual(ideas.map((i) => [i.concept_name, i.edit_style, i.product_codes]), [['Stack drop', 'music', []], ['Pair up', 'music', ['W26MA002']]]);
  assert.deepStrictEqual(dc.parseSuggestions('no json here', CODES), []);
  const w = dc.parseWritten('{"idea":"A","script":["1. one","2. two"],"hooks":["a","b"],"shots":[{"name":"wide","capture":"tripod"},"close"]}');
  assert.deepStrictEqual(w, { idea: 'A', script: '1. one\n2. two', hooks: ['a', 'b'], shots: [{ name: 'wide', capture: 'tripod' }, { name: 'close', capture: null }] });
  assert.strictEqual(dc.parseWritten('{oops'), null);
});

test('the video maker brief: a team concept with the team\'s hooks and no creative_asset_id', () => {
  const t = dc.teamConcept({ concept_name: 'Rug drop (all styles)', idea: 'drop them all', script: '1. hook', hooks: ['the whole drop', 'pick one 👀'] }, 'December Drop 2');
  assert.deepStrictEqual(t, {
    id: null, concept_name: 'Rug drop (all styles)', product_name: 'December Drop 2 (whole drop)', angle: 'drop them all', execution: '1. hook',
    hook_variations: [{ text: 'the whole drop' }, { text: 'pick one 👀' }],
  });
  const brief = require('../src/lib/aiBuilder').buildBrief({ concepts: [t], allowNewIdeas: false });
  assert.strictEqual(brief.team_concepts[0].creative_asset_id, null);
  assert.deepStrictEqual(brief.team_concepts[0].hooks, ['the whole drop', 'pick one 👀']);
});

test('schema: whole drop creatives are their own table, additive only, and jobs can point at one', () => {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8');
  const block = sql.slice(sql.indexOf('CREATE TABLE IF NOT EXISTS drop_creatives'));
  assert.match(block, /drop_id INTEGER NOT NULL REFERENCES drops\(id\) ON DELETE CASCADE/);
  assert.match(block, /edit_style IN \('music', 'talking', 'static'\)/);
  assert.match(sql, /ALTER TABLE ai_builder_jobs ADD COLUMN IF NOT EXISTS drop_creative_id INTEGER REFERENCES drop_creatives\(id\) ON DELETE SET NULL/);
  assert.ok(sql.indexOf('CREATE TABLE IF NOT EXISTS users') < sql.indexOf('CREATE TABLE IF NOT EXISTS drop_creatives'), 'users exists before the table that references it');
  assert.ok(!/DROP TABLE|DELETE FROM|TRUNCATE/i.test(block), 'nothing destructive');
});

test('page wiring: the section sits above the product cards, its windows and script are on the page, and the server mounts the routes', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.ok(html.indexOf('id="dc-section"') > html.indexOf('id="drop-view-summary"'));
  assert.ok(html.indexOf('id="dc-section"') < html.indexOf('id="coverage-grid"'));
  ['id="dc-modal"', 'id="dc-make-modal"', '<script src="dropCreatives.js"></script>', 'href="dropCreatives.css"'].forEach((s) => assert.ok(html.includes(s), s));
  assert.ok(html.indexOf('src="aiBuilder.js"') < html.indexOf('src="dropCreatives.js"'), 'the video tiles it reuses load first');
  const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  assert.match(app, /loadDropCreatives\(dropId\)/);
  const server = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
  assert.match(server, /app\.use\('\/api\/drop-creatives', requireAuth, requireModuleAccess\('drops'\)/);
  const page = fs.readFileSync(path.join(__dirname, '..', 'public', 'dropCreatives.js'), 'utf8');
  ['Roll bar', 'Suggest ideas', 'Write it with AI', 'Make 5 ads'].forEach((s) => assert.ok(page.includes(s) || dc.STARTERS.some((x) => x.concept_name.includes(s)), s));
  const route = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'dropCreatives.js'), 'utf8');
  assert.ok(!/creative_assets/.test(route.replace(/^\/\/.*$/gm, '')), 'never reads or writes product creative_assets');
  assert.match(route, /needsEditing\(req\)/);
});
