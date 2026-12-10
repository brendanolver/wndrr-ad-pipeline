// v2.4.9 (WNDRR, 10 Dec 2026): Settings › Creative Playbook › What the AI has learnt tidied into a compact library: cards three across with
// the text full width and its concept, source, date and Edit underneath; the six newest until Show more; a search, a concept filter and
// + Add learning above; the total by the title. Purely a display change: the AI still follows every learning.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const html = read('public/index.html');
const app = read('public/app.js');
const css = read('public/styles.css');
const section = html.slice(html.indexOf('<h2>What the AI has learnt'), html.indexOf('<h2>What the AI couldn'));
const render = app.slice(app.indexOf('const AIL_SHOWN'), app.indexOf('async function refreshAiLessonsSettings'));

test('the section: the count by the title, then search, concept filter and + Add learning, the cards, and Show more', () => {
  assert.match(section, /<h2>What the AI has learnt <span class="ail-count" id="ail-count" hidden><\/span><\/h2>/);
  const order = ['id="ail-search"', 'id="ail-filter"', 'id="ail-add-btn"', 'id="ail-list"', 'id="ail-more"'].map((s) => section.indexOf(s));
  assert.ok(order.every((i) => i > 0), 'every part is there');
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'in that order');
  assert.match(section, /<label class="cat2-search ail-search">/, 'the app\'s own search box');
  assert.match(section, /id="ail-list" class="ail-grid"/, 'its own grid, not the .pw-list rows other sections use');
  assert.doesNotMatch(section, /\+ Add lesson/);
});

test('six newest first; Show X more / Show less only when there are more; search and the filter cover every learning', () => {
  assert.match(render, /const AIL_SHOWN = 6;/);
  assert.match(render, /\.sort\(\(a, b\) => String\(b\.created_at \|\| ''\)\.localeCompare\(String\(a\.created_at \|\| ''\)\) \|\| b\.id - a\.id\)/, 'newest first');
  assert.match(render, /const shown = rows\.filter\(/, 'search and filter run over every saved learning');
  assert.match(render, /\(open \? shown : shown\.slice\(0, AIL_SHOWN\)\)\.map\(ailCard\)/, 'the six are cut only after filtering');
  assert.match(render, /if \(more && hidden > 0\) \{/, 'the button shows only when there are more');
  assert.match(render, /`\$\{AIL_CHEVRON_DOWN\}<span>Show \$\{hidden\} more learning\$\{hidden === 1 \? '' : 's'\}<\/span>`/);
  assert.match(render, /`\$\{AIL_CHEVRON_UP\}<span>Show less<\/span>`/);
  assert.match(render, /\[AIL_EVERY, `Every concept \(\$\{every\}\)`\]/, 'a filter for learnings that apply to every concept');
  assert.match(render, /No learnings match\./);
});

test('a card: the text full width, then its concept, who/where it came from, when, and Edit', () => {
  const card = render.slice(render.indexOf('function ailCard'), render.indexOf('function renderAiLessonsSettings'));
  assert.match(card, /<p class="ail-card-text">\$\{escapeHtml\(l\.lesson\)\}<\/p>\s*<div class="ail-card-foot">/);
  assert.match(card, /`\$\{who\}'s redo note` : `Added by \$\{who\}`/);
  assert.match(card, /onclick="openAiLessonModal\(\$\{Number\(l\.id\)\}\)">Edit<\/button>/);
  assert.match(css, /\.ail-card\{display:flex;flex-direction:column;/);
  assert.match(css, /\.ail-card-foot\{[^}]*margin-top:auto;/, 'footers line up along a row');
  assert.match(css, /\.ail-grid\{display:grid;grid-template-columns:repeat\(auto-fill,minmax\(min\(100%,max\(260px,calc\(\(100% - 20px\) \/ 3\)\)\),1fr\)\);/, 'three across at most, fewer when narrow');
});

test('display only: the AI still reads every learning straight from the database', () => {
  const lib = read('src/lib/aiLessons.js');
  assert.match(lib, /async function loadFor\(db, conceptName\) \{\n  const rows = \(await db\.query\('SELECT lesson, concept_name FROM ai_lessons ORDER BY created_at DESC, id DESC'\)\)\.rows;/);
  assert.doesNotMatch(render, /api\(/, 'showing, searching or filtering never calls the server');
});
