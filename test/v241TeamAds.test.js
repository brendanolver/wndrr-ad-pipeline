// v2.4.1 (WNDRR, 9 Dec 2026): 1. the AI learns from Redo feedback (lessons), 2. zoomed-in Concrete Drops by product type,
// 3. Make my ads: every video concept on a drop assigned to whoever is signed in.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const lessons = require('../src/lib/aiLessons');
const zd = require('../src/lib/zoomedDrops');
const my = require('../src/lib/myAds');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

// ---------- 1. Lessons ----------
test('a lesson with no concept fits every concept; a concept lesson only fits its own concept', () => {
  assert.equal(lessons.fits({ concept_name: null }, 'Rug Drop'), true);
  assert.equal(lessons.fits({ concept_name: 'Concrete Drop' }, 'Concrete Drop'), true);
  assert.equal(lessons.fits({ concept_name: 'Concrete Drop' }, 'concrete drop'), true);
  assert.equal(lessons.fits({ concept_name: 'Concrete Drop' }, 'Rug Drop'), false);
  assert.equal(lessons.fits({ concept_name: 'Concrete Drop' }, ''), false);
});

test('a concept gets every-concept lessons and its own, oldest first, its own marked with the concept', () => {
  const rows = [ // newest first, as the database gives them
    { lesson: 'Keep hooks short.', concept_name: null },
    { lesson: 'Open on the drop.', concept_name: 'Concrete Drop' },
    { lesson: 'Use the rug shot last.', concept_name: 'Rug Drop' },
  ];
  assert.deepEqual(lessons.forConcept(rows, 'Concrete Drop'), ['Concrete Drop: Open on the drop.', 'Keep hooks short.']);
  assert.deepEqual(lessons.forConcept(rows, 'Ladder Flatlay'), ['Keep hooks short.']);
});

test("Claude's answer is read forgivingly: text around the JSON, bad entries and a 6th lesson are dropped", () => {
  const text = 'Here you go:\n{"lessons":[{"text":"  Open on the drop.  ","scope":"concept","replaces":null},{"text":""},{"text":"Hooks lowercase.","scope":"all","replaces":"3"}]}\nThanks';
  assert.deepEqual(lessons.parse(text), [
    { text: 'Open on the drop.', scope: 'concept', replaces: null },
    { text: 'Hooks lowercase.', scope: 'all', replaces: 3 },
  ]);
  assert.deepEqual(lessons.parse('no json here'), []);
  assert.deepEqual(lessons.parse('{"lessons": nope}'), []);
  assert.equal(lessons.parse(JSON.stringify({ lessons: Array.from({ length: 8 }, (_, i) => ({ text: `L${i}` })) })).length, 5);
});

test('learn(): adds new lessons, updates the one it replaces, skips repeats, and tags a concept lesson with the concept', async () => {
  const calls = [];
  const db = {
    async query(sql, params) {
      calls.push({ sql, params });
      if (/^SELECT id, lesson, concept_name, source FROM ai_lessons/.test(sql)) return { rows: [{ id: 3, lesson: 'Hooks in capitals.', concept_name: null, source: 'feedback' }, { id: 4, lesson: 'Keep it under 10 seconds.', concept_name: null, source: 'feedback' }] };
      if (/^UPDATE ai_lessons/.test(sql)) return { rowCount: 1 };
      return { rows: [], rowCount: 1 };
    },
  };
  let asked = null;
  const call = async (req) => {
    asked = req;
    return { text: JSON.stringify({ lessons: [
      { text: 'Open on the drop itself, not a close-up.', scope: 'concept' },
      { text: 'Hooks in lowercase.', scope: 'all', replaces: 3 },
      { text: 'keep it under 10 seconds.', scope: 'all' },
    ] }) };
  };
  const r = await lessons.learn(db, { feedback: 'open on the drop pls, and lowercase hooks', conceptName: 'Concrete Drop', productName: 'HALO TRACKSHORT', jobId: 9, userId: 2, call });
  assert.deepEqual(r, { added: 1, changed: 1, removed: 0 });
  assert.match(asked.messages[0].content, /3\. \[from a note\] Hooks in capitals\./);
  assert.match(asked.messages[0].content, /THE TEAM'S FEEDBACK:\nopen on the drop pls/);
  const insert = calls.find((c) => /^\s*INSERT INTO ai_lessons/.test(c.sql));
  assert.deepEqual(insert.params.slice(0, 2), ['Open on the drop itself, not a close-up.', 'Concrete Drop']);
  const update = calls.find((c) => /^UPDATE ai_lessons/.test(c.sql));
  assert.deepEqual([update.params[0], update.params[1], update.params[4]], ['Hooks in lowercase.', null, 3]);
});

test('learn() asks for nothing when the feedback is empty', async () => {
  let asked = false;
  const r = await lessons.learn({ query: async () => ({ rows: [] }) }, { feedback: '   ', call: async () => { asked = true; return { text: '' }; } });
  assert.deepEqual(r, { added: 0, changed: 0, removed: 0 });
  assert.equal(asked, false);
});

test('new ads carry the lessons, a Redo refreshes them and learns in the background, and the video maker reads them first', () => {
  const route = read('src/routes/aiCloud.js');
  assert.match(route, /lessons: await aiLessons\.loadFor\(pool, concept\.concept_name\)/);
  assert.match(route, /lessons: await aiLessons\.loadFor\(pool, prev\.brief\.cloud\.concept_name\)/);
  assert.match(route, /learnFrom\(\{ feedback, history: brief\.cloud\.history, conceptName: prev\.brief\.cloud\.concept_name/);
  assert.match(read('src/routes/dropCreatives.js'), /lessons: await require\('\.\.\/lib\/aiLessons'\)\.loadFor\(pool, creative\.concept_name\)/);
  assert.match(read('src/server.js'), /app\.use\('\/api\/ai-lessons', requireAuth, requireModuleAccess\('planning'\)/);
  assert.match(read('db/schema.sql'), /CREATE TABLE IF NOT EXISTS ai_lessons/);
});

test('Settings › Creative Playbook lists the lessons with Add, Edit and Delete', () => {
  const html = read('public/index.html');
  assert.match(html, /<h2>What the AI has learnt <span class="ail-count"/); // v2.4.9: with the count beside it (test/v249LearningsLibrary.test.js)
  assert.match(html, /id="ail-list"/);
  assert.match(html, /id="ail-modal"/);
  const app = read('public/app.js');
  // v2.4.5: What the AI couldn't do loads with it too (test/v245NotDone.test.js)
  assert.match(app, /if \(name === 'creative-playbook'\) \{ loadCreativeTargetEditor\(\); refreshAiLessonsSettings\(\);[^}]*\}/);
  assert.match(app, /function saveAiLesson\(\)/);
  assert.match(app, /function deleteAiLesson\(\)/);
});

// ---------- 2. Zoomed-in Concrete Drops ----------
test('product types: bottoms and sets, outerwear, hoodies, tees (the last garment word decides)', () => {
  const cases = {
    SHORTS: 'bottoms', 'HALO TRACKSHORT': 'bottoms', TRACKPANTS: 'bottoms', 'CARGO PANT': 'bottoms', 'MATCHING SET': 'bottoms', 'HOODIE SET': 'bottoms',
    'PUFFER JACKET': 'outerwear', 'SPRAY JACKET': 'outerwear', 'TRACK JACKET': 'outerwear',
    HOODIES: 'hoodies', 'TOP DOG HOODIE': 'hoodies', 'QUARTER ZIP': 'hoodies', SWEATSHIRT: 'hoodies',
    'BOX FIT TEES': 'tees', 'HEAVY WEIGHT TEES': 'tees', 'MUSCLE TOPS': 'tees', 'SHORT SLEEVE SHIRT': 'tees', 'CREW NECK TEE': 'tees',
  };
  Object.entries(cases).forEach(([name, group]) => assert.equal(zd.groupOf(name), group, name));
  assert.equal(zd.groupOf(''), null);
  assert.equal(zd.productGroup({ category: 'SHORTS', productName: 'STREAM PANEL BOX FIT TEE' }), 'bottoms'); // the stock category wins
  assert.equal(zd.productGroup({ category: '', appCategory: null, productName: 'HALO TRACKSHORT' }), 'bottoms');
  assert.equal(zd.productGroup({}), 'tees'); // unknown counts as a top
});

test("the team's numbers: 5 videos -> bottoms 5, outerwear 3, hoodies 1, tees 1", () => {
  const n = (category) => zd.zoomFor({ conceptName: 'Concrete Drop', category, videos: 5, random: () => 0.99 }).zoomed;
  assert.equal(n('SHORTS'), 5);
  assert.equal(n('JACKETS'), 3);
  assert.equal(n('HOODIES'), 1);
  assert.equal(n('BOX FIT TEES'), 1);
});

test('1 video: bottoms always, otherwise by chance (3 in 5 for outerwear, 1 in 5 for tees and hoodies)', () => {
  const one = (category, r) => zd.zoomFor({ conceptName: 'Concrete Drop', category, videos: 1, random: () => r }).zoomed;
  assert.equal(one('SHORTS', 0.99), 1);
  assert.equal(one('JACKETS', 0.59), 1);
  assert.equal(one('JACKETS', 0.61), 0);
  assert.equal(one('BOX FIT TEES', 0.19), 1);
  assert.equal(one('BOX FIT TEES', 0.21), 0);
  assert.equal(one('HOODIES', 0.5), 0);
});

test('only Concrete Drop gets the rule', () => {
  assert.equal(zd.zoomFor({ conceptName: 'Rug Drop', category: 'SHORTS' }), null);
  assert.ok(zd.zoomFor({ conceptName: 'Concrete Drop', category: 'SHORTS' }));
});

test('product ads say how many are zoomed in (brief.cloud.zoom), and a Redo keeps it', () => {
  const route = read('src/routes/aiCloud.js');
  assert.match(route, /zoomedDrops\.zoomFor\(\{ conceptName: concept\.concept_name, \.\.\.\(await productCategory\(dropId, productCode\)\), productName, videos: count \}\)/);
  assert.match(route, /\.\.\.\(zoom \? \{ zoom \} : \{\}\)/);
  assert.match(route, /const \{ keep, remake: _remake, before: _before, template: _t, reference: _r, template_notes: _n, template_problem: _p, template_when_fits: _w, \.\.\.earlier \} = prev\.brief\.cloud;[^]*?cloud: \{\n\s+\.\.\.earlier,/); // v2.5.5: not the old edit template (it's sent as it is now) // the Redo copies the earlier set's cloud settings, zoom included (v2.5.0: not a Song & hook recipe)
});

// ---------- 3. Make my ads ----------
test("people's Assigned To names: Sheridan is Shez, first names match, a name two people would get is left alone", () => {
  assert.equal(my.guessAssigneeName('Sheridan Licciardi'), 'Shez');
  assert.equal(my.guessAssigneeName('Mark Smith'), 'Mark');
  assert.equal(my.guessAssigneeName('Steven'), 'Steve');
  assert.equal(my.guessAssigneeName('Lucy Olver'), null);
  assert.equal(my.guessAssigneeName(''), null);
  const plan = my.fillPlan([
    { id: 1, name: 'Sheridan L', assignee_name: null },
    { id: 2, name: 'Mark A', assignee_name: null },
    { id: 3, name: 'Mark B', assignee_name: null },
    { id: 4, name: 'Lucy', assignee_name: null },
    { id: 5, name: 'Steve', assignee_name: null },
    { id: 6, name: 'Somebody', assignee_name: 'Steve' },
  ]);
  assert.deepEqual(plan, [{ id: 1, name: 'Shez' }]);
});

test('an admin can only pick a name from the Assigned To list (or none)', () => {
  assert.equal(my.cleanAssigneeName('shez'), 'Shez');
  assert.equal(my.cleanAssigneeName(''), null);
  assert.equal(my.cleanAssigneeName(null), null);
  assert.equal(my.cleanAssigneeName('Bob'), undefined);
});

test('what happens to each concept: being made, already has ads, no footage, or ready', () => {
  assert.equal(my.statusOf({ footageVideos: 6 }), 'ready');
  assert.equal(my.statusOf({ footageVideos: 0 }), 'no_footage');
  assert.equal(my.statusOf({ footageVideos: 6, adsShown: 1 }), 'has_ads');
  assert.equal(my.statusOf({ footageVideos: 6, busy: true }), 'busy');
  assert.equal(my.VIDEOS_EACH, 1);
});

test('Make my ads: the routes, the button on the drop page, its window, and the Users setting', () => {
  const route = read('src/routes/aiCloud.js');
  assert.match(route, /router\.get\('\/mine'/);
  assert.match(route, /router\.post\('\/mine'/);
  assert.match(route, /lower\(btrim\(ca\.concept_assignee\)\) = lower\(btrim\(\$2::text\)\)/);
  assert.match(route, /videos: myAds\.VIDEOS_EACH, batch: true/);
  const html = read('public/index.html');
  assert.match(html, /id="drop-view-make-mine-btn" hidden>Make my ads<\/button>/);
  assert.match(html, /id="mine-modal"/);
  assert.match(html, /id="user-access-assignee"/);
  assert.match(read('public/app.js'), /if \(typeof loadMyAdsButton === 'function'\) loadMyAdsButton\(dropId\);/);
  assert.match(read('public/dropCreatives.js'), /async function openMyAds\(dropId\)/);
  const users = read('src/routes/users.js');
  assert.match(users, /assignee_roster: CONCEPT_ASSIGNEES/);
  assert.match(users, /cleanAssigneeName\(req\.body\.assignee_name\)/);
  assert.match(read('src/server.js'), /require\('\.\/lib\/myAds'\)\.fillAssigneeNames\(pool\)/);
  assert.match(read('db/schema.sql'), /ALTER TABLE users ADD COLUMN IF NOT EXISTS assignee_name VARCHAR\(40\)/);
});
