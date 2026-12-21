// v2.9.0 (WNDRR, 16 Dec 2026: Ambassador Panel Heavy Weight Tee's Concrete Drop "between 5 sec- 6 sec it oddly just shows the black one"):
// the bulk Make Edits (and Make my ads) list didn't carry each concept's Creative Playbook concept, so a Concrete Drop never found its edit
// template, which is saved under the Playbook's name "Concrete Flat-Lay Drop". Every Concrete Drop made that way since 15 Dec (jobs 52, 58,
// 64, 70) was planned freely: the black tee shown twice in a row, no close-ups.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const src = read('src', 'routes', 'aiCloud.js');
const fn = (name) => {
  const start = src.indexOf(`async function ${name}(`);
  assert.ok(start >= 0, name);
  return src.slice(start, src.indexOf('\n}\n', start));
};

test('the bulk list carries the Creative Playbook concept, as the single-concept list does', () => {
  const mine = fn('myConcepts');
  assert.match(mine, /pw\.name AS playbook_name/);
  assert.match(mine, /LEFT JOIN proven_winners pw ON pw\.id = s\.proven_winner_id/);
  const one = fn('productConcepts');
  assert.match(one, /pw\.name AS playbook_name/);
});

test('a job whose concept came without its Playbook name looks it up from the plan slot', () => {
  const make = fn('createProductJob');
  assert.match(make, /conceptTemplates\.playbookNameOf\(pool, concept\.id\)/);
  // and the edit template is found under it
  assert.match(make, /templateFor\(\{ concept_name: concept\.concept_name, playbook_concept: playbookConcept, product_name: productName \}/);
  assert.match(make, /playbook_concept: playbookConcept/);
});

test('a Concrete Drop finds the Concrete Flat-Lay Drop template through the Playbook name', async () => {
  const conceptTemplates = require('../src/lib/conceptTemplates');
  const asked = [];
  const db = {
    query: async (sql, params) => {
      asked.push(params && params[0]);
      if (/FROM drop_product_plan_slots/.test(sql)) return { rows: [{ name: 'Concrete Flat-Lay Drop' }] };
      return { rows: [] };
    },
  };
  assert.equal(await conceptTemplates.playbookNameOf(db, 310), 'Concrete Flat-Lay Drop');
  assert.equal(await conceptTemplates.playbookNameOf(db, null), '');
  assert.equal(conceptTemplates.conceptKey('Concrete Flat-Lay Drop') === conceptTemplates.conceptKey('Concrete Drop'), false);
});
