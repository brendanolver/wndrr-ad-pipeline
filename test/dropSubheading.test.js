// v2.3.6 (WNDRR, 7 Dec 2026, Sheridan's request): a drop's optional sub-heading, e.g. "Summer Del. 2.1" under "January Drop 1".
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { cleanSubheading } = require('../src/routes/drops');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

test('the sub-heading is trimmed, blank means none, at most 120 characters', () => {
  assert.strictEqual(cleanSubheading('  Summer   Del. 2.1 '), 'Summer Del. 2.1');
  assert.strictEqual(cleanSubheading('   '), null);
  assert.strictEqual(cleanSubheading(null), null);
  assert.strictEqual(cleanSubheading('x'.repeat(200)).length, 120);
});

test('saved on create, from a suggestion and on edit; notes and sub-heading only change when sent', () => {
  assert.match(read('db', 'schema.sql'), /ALTER TABLE drops ADD COLUMN IF NOT EXISTS subheading VARCHAR\(120\);/);
  const r = read('src', 'routes', 'drops.js');
  assert.strictEqual((r.match(/INSERT INTO drops \(name, launch_date, notes, subheading\) VALUES \(\$1, \$2, \$3, \$4\)/g) || []).length, 2);
  assert.match(r, /notes = CASE WHEN \$6 THEN \$4 ELSE notes END,\s+subheading = CASE WHEN \$7 THEN \$8 ELSE subheading END/, 'renaming on the card no longer wipes the notes');
  assert.match(r, /has\(req\.body, 'notes'\), has\(req\.body, 'subheading'\), cleanSubheading\(subheading\)\]/);
});

test('the Edit window has it; the drop card and drop page show it under the name', () => {
  const html = read('public', 'index.html');
  assert.match(html, /<input type="text" id="drop-subheading" maxlength="120" placeholder="e\.g\. Summer Del\. 2\.1">/);
  assert.match(html, /<div class="drop-view-title-block">[\s\S]*?id="drop-view-title"[\s\S]*?<div id="drop-view-subheading" class="drop-view-subheading" style="display:none"><\/div>\s+<\/div>/);
  const app = read('public', 'app.js');
  assert.match(app, /JSON\.stringify\(\{ name, launch_date, notes, subheading \}\)/);
  assert.match(app, /\$\{d\.subheading \? `<div class="drop-card-subheading">\$\{escapeHtml\(d\.subheading\)\}<\/div>` : ''\}\s+<div class="drop-card-date">/);
  assert.match(app, /subEl\.textContent = drop\.subheading \|\| '';/);
  assert.match(read('public', 'styles.css'), /\.drop-card-subheading\{[^}]*color:var\(--accent\)/);
});
