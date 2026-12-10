// v2.4.8: swapping a Creative Playbook concept on a product (WNDRR, 10 Dec 2026: "for shorts … we will never do a rug drop, instead a
// faceless try on, for shirts again will never do it, usually do a styling GRWM").
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const swaps = require('../src/lib/conceptSwaps');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const pw = (id, name, active = true) => ({ id, name, active, default_format: 'video', default_classification: 'tested_proven' });
const PLAYBOOK = [pw(1, 'In the Wild'), pw(2, 'Concrete Flatlay'), pw(3, 'Concrete Drop'), pw(4, 'Rug Drop'), pw(5, 'Styling'), pw(6, 'Faceless Try On', false), pw(7, 'Styling GRWM', false)];
const byId = new Map(PLAYBOOK.map((p) => [p.id, p]));
const active = PLAYBOOK.filter((p) => p.active);
const names = (picks) => picks.map((x) => (x.inPlaceOf ? `${x.pw.name} (for ${x.inPlaceOf.name})` : x.pw.name));

test('no swaps: the Playbook in order, as before', () => {
  assert.deepEqual(names(swaps.pickConcepts({ candidates: active, byId, rules: new Map(), used: [], need: 4 })),
    ['In the Wild', 'Concrete Flatlay', 'Concrete Drop', 'Rug Drop']);
});

test('shorts: Faceless Try On takes Rug Drop\'s place (an Inactive concept can be the swap)', () => {
  const rules = new Map([[4, 6]]);
  assert.deepEqual(names(swaps.pickConcepts({ candidates: active, byId, rules, used: [], need: 5 })),
    ['In the Wild', 'Concrete Flatlay', 'Concrete Drop', 'Faceless Try On (for Rug Drop)', 'Styling']);
});

test('a swapped-out concept is never added back, and a replacement already there is not added twice', () => {
  const rules = new Map([[4, 6]]);
  // a top-up of a product that already has Faceless Try On in Rug Drop's place
  assert.deepEqual(names(swaps.pickConcepts({ candidates: active, byId, rules, used: [1, 2, 3, 6, 4], need: 1 })), ['Styling']);
  // the replacement is already on the product by hand: Rug Drop is left out, the next concept takes the turn
  assert.deepEqual(names(swaps.pickConcepts({ candidates: active, byId, rules, used: [1, 2, 3, 6], need: 1 })), ['Styling']);
  // the replacement was deleted from the Playbook: Rug Drop is still left out
  assert.deepEqual(names(swaps.pickConcepts({ candidates: active, byId: new Map(active.map((p) => [p.id, p])), rules, used: [1, 2, 3], need: 1 })), ['Styling']);
});

test('a swap keeps the place of the concept it replaced, and swapping back clears it', () => {
  const rug = { concept_name: 'Rug Drop', proven_winner_id: 4, in_place_of_pw_id: null, swapped_from: null };
  const toGrwm = swaps.swapFields(rug, { pw: byId.get(7) });
  assert.deepEqual(toGrwm, { concept_name: 'Styling GRWM', source: 'proven', proven_winner_id: 7, default_format: 'video', default_classification: 'tested_proven', in_place_of_pw_id: 4, swapped_from: 'Rug Drop' });
  const typed = swaps.swapFields({ ...rug, ...toGrwm }, { name: 'Mirror fit check', format: 'static' });
  assert.equal(typed.source, 'new');
  assert.equal(typed.proven_winner_id, null);
  assert.equal(typed.default_classification, 'new_experimental');
  assert.equal(typed.in_place_of_pw_id, 4, 'still in Rug Drop\'s place');
  assert.equal(typed.swapped_from, 'Rug Drop');
  const back = swaps.swapFields({ ...rug, ...typed }, { pw: byId.get(4) });
  assert.equal(back.in_place_of_pw_id, null);
  assert.equal(back.swapped_from, null);
  const handAdded = swaps.swapFields({ concept_name: 'Kmart haul', proven_winner_id: null, in_place_of_pw_id: null }, { pw: byId.get(5) });
  assert.equal(handAdded.in_place_of_pw_id, null);
  assert.equal(handAdded.swapped_from, 'Kmart haul');
});

test('a concept can be swapped until it has been filmed', () => {
  const pre = ['not_started', 'awaiting_proven_concept', 'awaiting_concept_development', 'concept_script'];
  const base = { asset_id: 9, asset_status: 'not_started', shoot_status: null, asset_edited: false, asset_has_ai_ads: false, asset_archived_at: null };
  assert.equal(swaps.whyNotSwap(base, pre), null);
  assert.equal(swaps.whyNotSwap({ ...base, asset_status: 'filming', shoot_status: 'scheduled' }, pre), null, 'on the shoot schedule but not filmed');
  assert.match(swaps.whyNotSwap({ ...base, asset_status: 'filming', shoot_status: 'shot' }, pre), /filmed/);
  assert.match(swaps.whyNotSwap({ ...base, asset_status: 'editing' }, pre), /editing/);
  assert.match(swaps.whyNotSwap({ ...base, asset_edited: true }, pre), /editing/);
  assert.match(swaps.whyNotSwap({ ...base, asset_has_ai_ads: true }, pre), /AI ads/);
  assert.match(swaps.whyNotSwap({ ...base, asset_archived_at: '2026-12-01' }, pre), /archived/);
  assert.equal(swaps.whyNotSwap({ asset_id: null }, pre), null);
});

test('product types are the team\'s list', () => {
  assert.ok(swaps.validType('shorts'));
  assert.ok(swaps.validType('SHIRTS'));
  assert.ok(!swaps.validType('pyjamas'));
  assert.equal(swaps.cleanType(' box_fit  tees '), 'BOX FIT TEES');
});

test('the routes, the table and the screens', () => {
  const schema = read('db/schema.sql');
  assert.match(schema, /CREATE TABLE IF NOT EXISTS proven_winner_swaps/);
  assert.match(schema, /ADD COLUMN IF NOT EXISTS in_place_of_pw_id/);
  const plans = read('src/routes/dropProductPlans.js');
  assert.match(plans, /router\.post\('\/:id\/slots\/:slotId\/swap'/);
  assert.match(plans, /router\.get\('\/playbook'/);
  assert.match(plans, /flatMap\(\(r\) => \[r\.proven_winner_id, r\.in_place_of_pw_id\]\)/, 'a swapped-out concept counts as used');
  assert.match(plans, /swaps\.pickConcepts\(/);
  const pwRoutes = read('src/routes/provenWinners.js');
  assert.match(pwRoutes, /router\.get\('\/swaps'/);
  assert.match(pwRoutes, /router\.post\('\/:id\/swaps'/);
  assert.match(pwRoutes, /router\.delete\('\/swaps\/:swapId'/);
  assert.ok(pwRoutes.indexOf("router.delete('/swaps/:swapId'") < pwRoutes.indexOf("router.delete('/:id'"));
  const app = read('public/app.js');
  assert.match(app, /onclick="openSwap\(\$\{s\.id\}\)"/);
  assert.match(app, /function addPwSwap\(\)/);
  const html = read('public/index.html');
  assert.match(html, /id="swap-modal"/);
  assert.match(html, /id="pw-swaps-row"/);
});
