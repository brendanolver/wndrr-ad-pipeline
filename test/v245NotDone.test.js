// v2.4.5 (WNDRR, 9 Dec 2026: "when it comes up saying couldn't do ... add the list"): Settings › Creative Playbook › What the AI couldn't do.
// The video maker says what a note asked for that it has no setting for (result.not_done, or the end of result.why on the first day).
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const lessons = require('../src/lib/aiLessons');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test("what couldn't be done: the video maker's own field first", () => {
  assert.equal(lessons.notDoneOf({ not_done: "  The engine can't add captions.  ", why: "x. Couldn't do: something else" }), "The engine can't add captions.");
  assert.equal(lessons.notDoneOf({ not_done: 'a\n  b' }), 'a b');
});

test("ads made before the field: taken from the end of the why text", () => {
  const why = "The POV drop opens with the hook text, then pans over both tees. Couldn't do: The engine can't add a second line of text.";
  assert.equal(lessons.notDoneOf({ why }), "The engine can't add a second line of text.");
  assert.equal(lessons.notDoneOf({ not_done: '   ', why }), "The engine can't add a second line of text.");
  assert.equal(lessons.notDoneOf({ not_done: null, why }), "The engine can't add a second line of text.");
});

test('nothing to list when everything asked for was done', () => {
  assert.equal(lessons.notDoneOf({ why: 'The drop opens, then a flat lay, then a close-up.' }), '');
  assert.equal(lessons.notDoneOf({ not_done: null }), '');
  assert.equal(lessons.notDoneOf(null), '');
  assert.equal(lessons.notDoneOf('not an object'), '');
});

test('a very long one is cut to fit the list', () => {
  assert.equal(lessons.notDoneOf({ not_done: 'x'.repeat(1000) }).length, 300);
});

test('what was asked: a Redo note, else the notes typed when making the ads', () => {
  assert.deepEqual(lessons.askedOf({ notes: 'FEEDBACK ON THE LAST ADS: ...', cloud: { feedback: { text: ' Remove the text once the 2nd clip starts ' } } }),
    { asked: 'Remove the text once the 2nd clip starts', redo: true });
  assert.deepEqual(lessons.askedOf({ notes: 'Use the white tee first', cloud: {} }), { asked: 'Use the white tee first', redo: false });
  assert.deepEqual(lessons.askedOf({}), { asked: '', redo: false });
  assert.deepEqual(lessons.askedOf(null), { asked: '', redo: false });
});

test('the page: a list under What the AI has learnt, loaded with the Creative Playbook, Clear takes one off', () => {
  const html = read('public/index.html');
  assert.ok(html.indexOf('id="cdo-list"') > html.indexOf('id="ail-list"'), 'the list sits below What the AI has learnt');
  assert.match(html, /What the AI couldn't do/);
  const js = read('public/app.js');
  assert.match(js, /name === 'creative-playbook'\) \{[^}]*refreshAiNotDone\(\)/);
  assert.match(js, /\/ai-lessons\/not-done\/\$\{jobId\}\/clear`, \{ method: 'POST' \}/);
  assert.match(js, /escapeHtml\(n\.not_done\)/, 'what the AI wrote is escaped');
  assert.match(js, /escapeHtml\(n\.asked\)/, "the person's note is escaped");
});

test('the server: one more column, and only cloud jobs that are done and not cleared', () => {
  assert.match(read('db/schema.sql'), /ALTER TABLE ai_builder_jobs ADD COLUMN IF NOT EXISTS not_done_cleared_at TIMESTAMPTZ;/);
  const route = read('src/routes/aiLessons.js');
  assert.match(route, /router\.get\('\/not-done'/);
  assert.match(route, /router\.post\('\/not-done\/:id\/clear'/);
  assert.match(route, /j\.runner = 'cloud' AND j\.status = 'done' AND j\.not_done_cleared_at IS NULL/);
});
