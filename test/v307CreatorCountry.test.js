'use strict';
// v3.0.7 (WNDRR, 21 Dec 2026): a creator's address can be in another country (Sheridan: Nick lives in New Zealand).
// The profile has a Country choice (Australia and New Zealand first, then every other country). Outside Australia the State becomes an
// optional Region and Suburb reads "Suburb or town"; the address counts without a state. Gifting is unchanged: only Australian addresses
// go through the app, so a profile outside Australia says its gifts are arranged by hand. The database test is in ugcDb.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const address = require('../src/lib/ugc/address');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const ugc = read('public', 'ugc.js');
const css = read('public', 'ugc.css');
const storeSrc = read('src', 'lib', 'ugc', 'store.js');

test('country names: AU and NZ shorthands are saved in full; blank is Australia; anything else is kept as written', () => {
  for (const v of ['AU', 'aus', ' Australia ', '', null, undefined]) assert.equal(address.countryName(v), 'Australia', String(v));
  for (const v of ['NZ', 'nz', 'NZL', 'new zealand', 'Aotearoa', 'Aotearoa  New Zealand']) assert.equal(address.countryName(v), 'New Zealand', v);
  assert.equal(address.countryName('United Kingdom'), 'United Kingdom');
  assert.equal(address.countryName('  Fiji '), 'Fiji');
  assert.match(storeSrc, /country: \(v\) => countryName\(str\(v, 60, 'Country'\)\)/);
});

test('the address counts without a state outside Australia, and still needs one in Australia', () => {
  const sql = storeSrc.slice(storeSrc.indexOf('const ADDRESS_OK_SQL'), storeSrc.indexOf('const CONTENT_SQL'));
  assert.match(sql, /NULLIF\(btrim\(c\.postcode\), ''\) IS NOT NULL/);
  assert.match(sql, /NULLIF\(btrim\(c\.state\), ''\) IS NOT NULL OR lower\(btrim\(COALESCE\(c\.country, ''\)\)\) NOT IN \('', 'australia', 'au', 'aus'\)/);
});

test('gifting is unchanged: a parcel outside Australia is refused for the app and sent by hand', () => {
  const ship = { name: 'Kiri Test', address_line1: '4 Example Rise', suburb: 'Queenstown', postcode: '9300', country: 'New Zealand' };
  const problems = address.shipToProblems(ship, 'kiri@example.com');
  assert.equal(problems.length, 1);
  assert.match(problems[0], /New Zealand\. Only Australian addresses are sent automatically: send this one by hand\./);
});

test('the profile form: a Country choice after Postcode, a Region in place of State outside Australia, and the by-hand note', () => {
  const form = ugc.slice(ugc.indexOf('<form data-form="creator"'), ugc.indexOf('</form>', ugc.indexOf('<form data-form="creator"')));
  assert.match(form, /Postcode<input[^>]+>[\s\S]*Country<select name="country">\$\{countryOptions\(country\)\}<\/select>/);
  assert.match(form, /\$\{stateField\(country, c \? c\.state : ''\)\}/);
  assert.match(form, /\$\{au \? 'Suburb' : 'Suburb or town'\}/);
  assert.match(form, /data-addr="note"\$\{au \? ' hidden' : ''\}>\$\{ABROAD_NOTE\}/);
  assert.match(ugc, /const stateField = \(country, value\) => \(isAu\(country\)\s*\? `<label class="ux-field" data-addr="state">State<select name="state">/);
  assert.match(ugc, /data-addr="state">Region<input type="text" name="state" value="\$\{esc\(value \|\| ''\)\}" maxlength="60"/);
  assert.match(ugc, /const top = \['Australia', 'New Zealand'\];/);
  assert.match(ugc, /new Intl\.DisplayNames\(\['en-AU'\], \{ type: 'region' \}\)/);
  assert.match(ugc, /if \(t\.name === 'country' && t\.form && t\.form\.dataset\.form === 'creator'\) \{ setAddressCountry\(t\.form, t\.value\); return; \}/);
  assert.match(css, /\.ugc-addr-note\[hidden\]\{display:none;\}/);
});

test('every ISO code in the list is two capital letters, listed once, and Australia and New Zealand are in it', () => {
  const m = /const COUNTRY_CODES = \(([\s\S]*?)\)\.split\(' '\);/.exec(ugc);
  assert.ok(m);
  const codes = m[1].replace(/'\s*\+\s*'/g, '').replace(/'/g, '').trim().split(' ');
  assert.ok(codes.length > 200, String(codes.length));
  assert.ok(codes.every((c) => /^[A-Z]{2}$/.test(c)), codes.filter((c) => !/^[A-Z]{2}$/.test(c)).join(','));
  assert.equal(new Set(codes).size, codes.length);
  for (const c of ['AU', 'NZ', 'GB', 'US', 'FJ']) assert.ok(codes.includes(c), c);
  const dn = new Intl.DisplayNames(['en-AU'], { type: 'region' });
  assert.equal(dn.of('NZ'), 'New Zealand');
  assert.equal(dn.of('AU'), 'Australia', 'the names match what the server saves for AU and NZ');
});

test('where the country shows: the creators list, the job delivery line and the import preview add it outside Australia', () => {
  assert.match(ugc, /\[c\.suburb, c\.state, abroad\(c\)\]\.filter\(Boolean\)\.join\(', '\)/);
  assert.match(ugc, /const where = c \? \[\[c\.suburb, c\.state, c\.postcode\]\.filter\(Boolean\)\.join\(' '\), abroad\(c\)\]/);
  assert.match(ugc, /\$\{abroad\(c\) \? `<div>\$\{ABROAD_NOTE\}<\/div>` : ''\}/);
});
