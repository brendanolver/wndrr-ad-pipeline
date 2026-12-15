// v2.5.4 (WNDRR, 10 Dec 2026): "its not editing like it was previously ... the edits and cuts are too quick or clunky", then "it doesnt need
// to be a lesson as such, but more so able to make changes", "when i talk to you you always understand and action what i need, i need it to
// be the same". A Redo changes the ad the note is about (the video maker sees it), and a note only becomes a lesson when it's meant for every ad.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const cloud = require('../src/lib/aiCloud');
const lessons = require('../src/lib/aiLessons');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

const ENGINE = { footage_key: '165f89b7df4beb60852fd233a9a6bbac', settings: 'format: rug drop\nsizes: 9x16\nhook clips: 1, 2\nshort clips: 5, 7\nshort length: 0.4\nnot an engine line' };
const prev = (more = {}) => ({
  id: 25,
  brief: { notes: 'Use the rug from the last shoot', cloud: { concept_name: 'Rug Drop', footage_path: '/x' } },
  result: { engine: ENGINE, output_folder: '/Brendan Olver/AI ADS BUILDER/2. ADS OUT/RUG DROP/Run 25 - 2026-12-10/' },
  ...more,
});
const video = (more = {}) => ({
  id: 74, hook: "the panel tee everyone's asking about 👀", song: 'song from updated chop chop rug drop', seconds: '12.93',
  file_path: 'Run 25 - 2026-12-10/v1_song_the-panel-tee_9x16.mp4', hidden_at: null,
  recipe: { shots: [1, 2, 3, 5, 9], song: { library: 4 }, text_style: 'bold', pace: 'steady', text_until: 'shot 2', text_size: 'large', lengths: [1.9, 1.204, 0.4, 0.6, 2.5] },
  ...more,
});

test('a recipe keeps how long each shot was (from v2.5.4), and only when it matches the shots', () => {
  assert.deepEqual(cloud.cleanRecipe({ shots: [1, 2], lengths: [1.234, 0.6] }).lengths, [1.23, 0.6]);
  assert.equal(cloud.cleanRecipe({ shots: [1, 2], lengths: [1.2] }).lengths, null, 'one length per shot');
  assert.equal(cloud.cleanRecipe({ shots: [1, 2], lengths: [1.2, -1] }).lengths, null);
  assert.equal(cloud.cleanRecipe({ shots: [1, 2], lengths: 'x' }).lengths, null);
});

test('a Redo sends the ad the note is about: shots and their lengths, hook, song, text, where it is, the run settings, the earlier notes', () => {
  const before = cloud.beforeFor(prev(), [video(), video({ id: 75, hidden_at: '2026-12-10', file_path: 'Run 25/v2.mp4' }), video({ id: 76, recipe: null })]);
  assert.equal(before.footage_key, ENGINE.footage_key);
  assert.equal(before.settings, 'format: rug drop\nsizes: 9x16\nhook clips: 1, 2\nshort clips: 5, 7\nshort length: 0.4', 'engine lines only');
  assert.equal(before.videos.length, 1, 'a hidden ad and one with no recipe are left out');
  assert.deepEqual(before.videos[0], {
    hook: "the panel tee everyone's asking about 👀", song_name: 'song from updated chop chop rug drop', song: { library: 4 },
    shots: [1, 2, 3, 5, 9], lengths: [1.9, 1.2, 0.4, 0.6, 2.5], pace: 'steady', text_style: 'bold', text_size: 'large', text_until: 'shot 2', seconds: 12.93,
    path: '/Brendan Olver/AI ADS BUILDER/2. ADS OUT/RUG DROP/Run 25 - 2026-12-10/v1_song_the-panel-tee_9x16.mp4',
  });
  assert.deepEqual(before.history, [], 'the first Redo on an ad: no earlier notes');
  // nothing to start from: an ad made before v2.5.0 (no recipe), or a run with no engine settings
  assert.equal(cloud.beforeFor(prev(), [video({ recipe: null })]), null);
  assert.equal(cloud.beforeFor(prev({ result: {} }), [video()]), null);
  // no Dropbox folder: still sent, without a path to look at
  assert.equal(cloud.beforeFor(prev({ result: { engine: ENGINE } }), [video()]).videos[0].path, null);
});

test('the notes in a chain of Redos are kept in order, and the notes the ads were first made with are found under the old nesting', () => {
  assert.deepEqual(cloud.redoHistory({ history: ['make the font bold'], feedback: { text: ' cut the drops when they land ' } }), ['make the font bold', 'cut the drops when they land']);
  assert.deepEqual(cloud.redoHistory({}), []);
  assert.equal(cloud.redoHistory({ history: Array.from({ length: 12 }, (_, i) => `note ${i}`) }).length, 8, 'the last 8');
  assert.equal(cloud.originalNotesOf({ notes: 'Use the rug', cloud: {} }), 'Use the rug', 'not a Redo: its own notes');
  assert.equal(cloud.originalNotesOf({ notes: 'x', cloud: { original_notes: 'Use the rug', feedback: { text: 'y' } } }), 'Use the rug');
  const twice = cloud.feedbackNotes('second', [], cloud.feedbackNotes('first', [], 'Use the rug'));
  assert.equal(cloud.originalNotesOf({ notes: twice, cloud: { feedback: { text: 'second' } } }), 'Use the rug', 'an older chain: the deepest');
  assert.equal(cloud.originalNotesOf({ notes: cloud.feedbackNotes('only', [], ''), cloud: { feedback: { text: 'only' } } }), '');
});

test('the Redo route sends it, keeps the chain, and a Song & hook remake carries none of it', () => {
  const route = read('src', 'routes', 'aiCloud.js');
  const redo = route.slice(route.indexOf("router.post('/redo'"), route.indexOf("router.post('/remake'"));
  assert.match(redo, /const before = cloud\.beforeFor\(prev, shown\);/);
  assert.match(redo, /notes: cloud\.feedbackNotes\(feedback, prev\.videos\.map\(\(v\) => v\.hook\), originalNotes\),/);
  assert.match(redo, /history: cloud\.redoHistory\(prev\.brief\.cloud\),/);
  assert.match(redo, /original_notes: originalNotes,\n\s+\.\.\.\(before \? \{ before \} : \{\}\),/);
  const remake = route.slice(route.indexOf("router.post('/remake'"));
  assert.match(remake, /before: _oldBefore, history: _oldHistory, template: _t, reference: _r, template_notes: _n, template_problem: _p, template_when_fits: _w, \.\.\.earlier \} = prev\.brief\.cloud;/);
});

test('what makes a lesson: only what is meant for every ad, never firmer than said, and a later note takes back an earlier lesson', () => {
  assert.match(lessons.SYSTEM, /never turn a one-off fix into a rule/);
  assert.match(lessons.SYSTEM, /the note says it's for every ad, or from now on/);
  assert.match(lessons.SYSTEM, /the same thing is now being asked on a different ad/);
  assert.match(lessons.SYSTEM, /"slightly shorter" never becomes "under 0\.5 seconds"/);
  assert.match(lessons.SYSTEM, /a lesson says to cut quickly and the note says the cuts are too quick\), remove it/);
  assert.match(lessons.SYSTEM, /Most notes give no lesson at all/);
  const p = lessons.prompt({
    feedback: 'some of the cuts are too quick', conceptName: 'Rug Drop', productName: 'CHANNEL PANEL BOX FIT TEE',
    existing: [{ id: 14, lesson: 'Cut try-on clips quickly.', concept_name: null, source: 'feedback' }, { id: 20, lesson: 'Bold text.', concept_name: null, source: 'team' }],
    history: ['make the styling tips shorter'], others: [{ note: 'zoom in more', concept: 'Concrete Drop', product: 'MIDNIGHT MEET TEE' }],
  });
  const text = p.messages[0].content;
  assert.match(text, /14\. \[from a note\] Cut try-on clips quickly\./);
  assert.match(text, /20\. \[the team's own\] Bold text\./);
  assert.match(text, /EARLIER NOTES ON THIS SAME AD \(oldest first; already made\):\n1\. make the styling tips shorter/);
  assert.match(text, /NOTES ON OTHER ADS \(newest first\):\n- \[Concrete Drop \/ MIDNIGHT MEET TEE\] zoom in more/);
  assert.match(text, /THE TEAM'S FEEDBACK:\nsome of the cuts are too quick$/);
  assert.deepEqual(lessons.parseAnswer('{"lessons":[],"remove":[14,"14",0,-2,"x"]}'), { lessons: [], remove: [14] });
  assert.deepEqual(lessons.parseAnswer('nothing'), { lessons: [], remove: [] });
  assert.deepEqual(lessons.parse('{"lessons":[{"text":"Bold text.","scope":"all"}],"remove":[3]}'), [{ text: 'Bold text.', scope: 'all', replaces: null }], 'parse: the lessons only, as before');
});

test('learn(): a one-off note saves nothing; a note that takes a lesson back removes it; the team\'s own lessons are never changed or removed', async () => {
  const calls = [];
  const existing = [
    { id: 14, lesson: 'Cut try-on clips quickly.', concept_name: null, source: 'feedback' },
    { id: 20, lesson: 'Use the bold text style.', concept_name: null, source: 'team' },
  ];
  const db = {
    async query(sql, params) {
      calls.push({ sql, params });
      if (/^SELECT id, lesson, concept_name, source FROM ai_lessons/.test(sql)) return { rows: existing };
      if (/FROM ai_builder_jobs/.test(sql)) return { rows: [{ note: 'make the styling tips shorter', concept: 'Rug Drop', product: 'X' }, { note: 'zoom in more', concept: 'Concrete Drop', product: 'Y' }] };
      if (/^DELETE FROM ai_lessons/.test(sql)) return { rowCount: params[0].length };
      return { rows: [], rowCount: 1 };
    },
  };
  let asked = null;
  const r = await lessons.learn(db, {
    feedback: 'some of the cuts are too quick so you cant see the clip enough', history: ['make the styling tips shorter'],
    conceptName: 'Rug Drop', productName: 'CHANNEL PANEL', jobId: 26, userId: 6,
    call: async (req) => { asked = req; return { text: JSON.stringify({ lessons: [{ text: 'Plain text.', scope: 'all', replaces: 20 }], remove: [14, 20] }) }; },
  });
  // 20 is the team's own: not replaced (so the lesson is added as a new one) and not removed; 14 came from a note: removed
  assert.deepEqual(r, { added: 1, changed: 0, removed: 1 });
  const del = calls.find((c) => /^DELETE FROM ai_lessons/.test(c.sql));
  assert.deepEqual(del.params, [[14]]);
  assert.match(del.sql, /AND source = 'feedback'/);
  assert.ok(!calls.some((c) => /^UPDATE ai_lessons/.test(c.sql)), "the team's own lesson isn't rewritten");
  // the chain's own notes aren't shown again as notes on other ads
  assert.match(asked.messages[0].content, /NOTES ON OTHER ADS \(newest first\):\n- \[Concrete Drop \/ Y\] zoom in more\n\nTHE TEAM'S FEEDBACK/);

  const none = await lessons.learn(db, { feedback: 'swap the second clip', conceptName: 'Rug Drop', call: async () => ({ text: '{"lessons":[],"remove":[]}' }) });
  assert.deepEqual(none, { added: 0, changed: 0, removed: 0 });
});

test('the docs and version say what changed', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.ok(pkg.version >= '2.5.4');
  const history = JSON.parse(read('version-history.json'));
  assert.ok(history.entries.some((e) => e.version === '2.5.4'));
  assert.match(read('docs', 'ai-ads-builder.md'), /## Redo understands the note \(v2\.5\.4\)/);
});
