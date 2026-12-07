// v2.3.4 (WNDRR, 7 Dec 2026): Settings › Users: the password column is a plain status, and Edit User's modules sit in two neat columns.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

test('password: "Already set" / "Not set yet", never a blue "Set" pill', () => {
  const app = read('public', 'app.js');
  assert.match(app, /\? `<span class="users-access-password-ok">Already set<\/span>`\s+: `<span class="users-access-chip users-access-chip-password-needed">Not set yet<\/span>`;/);
  assert.match(app, /textContent = u\.has_password \? 'already set' : 'not set yet';/);
  assert.doesNotMatch(app, /users-access-chip-password-set">Set</);
  assert.match(read('public', 'index.html'), /Password: <strong id="user-access-password-status">already set<\/strong> <span class="hint">\(nobody can see it\)<\/span>/);
});

test('Edit User modules: two columns, each tick to the left of its name', () => {
  const css = read('public', 'styles.css');
  assert.match(css, /#user-access-modules\.user-access-modules\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\);/);
  assert.match(css, /\.modal-body \.user-access-module\{flex-direction:row;/, 'beats the shared .modal-body label column layout');
  const html = read('public', 'index.html');
  assert.match(html, /<div class="hint">Ticked = they can open it\. Unticked = it's hidden from their menu\.<\/div>/);
  assert.match(html, /Role is just a label\. What each person can open is set by their ticks in Module Access\./);
});
