// v2.3.2 (WNDRR, 7 Dec 2026): a drop's Creatives total counts its Overall Drop Creative, and a product only counts up to what it needs.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { summarize } = require('../src/routes/drops');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const product = (target, covered, status = covered >= target ? 'green' : 'red') => ({ creative_target: target, current_coverage: covered, status, styles: [{}] });

test('January Drop 1: 4 products (6, 6, 6, 4) and 7 Overall Drop Creative = 0 / 29', () => {
  const s = summarize([product(6, 0), product(6, 0), product(6, 0), product(4, 0)], { total: 7, uploaded: 0 });
  assert.strictEqual(s.totalTarget, 29);
  assert.strictEqual(s.totalCovered, 0);
  assert.strictEqual(s.overallPct, 0);
  assert.deepStrictEqual([s.green, s.amber, s.red], [0, 0, 4], 'the dots stay one per product');
  assert.deepStrictEqual([s.productCovered, s.productTarget, s.wholeDone, s.wholeTotal], [0, 22, 0, 7]);
});

test('an Overall Drop Creative concept counts once Uploaded to Meta is ticked', () => {
  // v2.3.7: on a one-product drop it only counts because work on it has started (2 uploaded)
  const s = summarize([product(6, 3, 'amber')], { total: 7, uploaded: 2, started: 2 });
  assert.strictEqual(s.totalCovered, 5);
  assert.strictEqual(s.totalTarget, 13);
  assert.strictEqual(s.overallPct, 38);
});

test('a product with more creatives than it needs only counts up to what it needs', () => {
  const s = summarize([product(6, 12), product(6, 0)], null);
  assert.strictEqual(s.totalCovered, 6, 'not 12 / 12 = 100% while one product has nothing');
  assert.strictEqual(s.totalTarget, 12);
  assert.strictEqual(s.overallPct, 50);
});

test('no Overall Drop Creative or no stock data: as before', () => {
  assert.deepStrictEqual((({ totalCovered, totalTarget, overallPct }) => ({ totalCovered, totalTarget, overallPct }))(summarize([product(6, 2, 'red')])), { totalCovered: 2, totalTarget: 6, overallPct: 33 });
  const unknown = summarize([{ creative_target: null, current_coverage: 3, status: null, styles: [{}] }], { total: 0, uploaded: 0 });
  assert.strictEqual(unknown.totalCovered, 3);
  assert.strictEqual(unknown.overallPct, null);
});

test('both drop routes count it; the page keeps it current when a concept is ticked or added', () => {
  const routes = read('src', 'routes', 'drops.js');
  assert.strictEqual((routes.match(/summary: summarize\(coverage, wholeCounts\.get\(drop\.id\)\)/g) || []).length, 2);
  assert.match(routes, /count\(\*\) FILTER \(WHERE c\.stage = 'uploaded'\)::int AS uploaded,/);
  assert.match(routes, /FROM drop_creatives c WHERE c\.drop_id = ANY\(\$1::int\[\]\) GROUP BY c\.drop_id/);
  const app = read('public', 'app.js');
  assert.match(app, /<span class="drop-card-pct" title="\$\{escapeHtml\(dropTotalsNote\(d\.summary\)\)\}">/);
  assert.match(app, /function dropWholeCountsChanged\(dropId, done, total\)/);
  assert.match(app, /renderDropViewSummary\(drop\);\s+renderCoverageGrid\(drop\.coverage\);/);
  const dc = read('public', 'dropCreatives.js');
  assert.match(dc, /if \('stage' in fields\) dcTotalsChanged\(\);/);
  assert.match(dc, /dcRender\(\);\s+dcTotalsChanged\(\);/, 'after + Add New Concept');
});

test('v2.3.3: a drop\'s product cards keep their numbers level, at the bottom of each card; v2.3.5: no Shoot This Week button', () => {
  const app = read('public', 'app.js');
  assert.match(app, /<div class="coverage-card-stats-stack">\$\{colourwayLines\}<\/div>\s+<div class="coverage-card-foot">[\s\S]*?coverage-card-ratio[\s\S]*?coverage-card-live-meta[^\n]*\n\s+<\/div>\s+<\/div>/);
  assert.doesNotMatch(app, /shootThisWeekForCoverage/, 'drop product cards have no Shoot This Week');
  assert.match(app, /function shootThisWeekForCore\(productCode\)/, 'Core products keep theirs');
  assert.match(read('public', 'styles.css'), /\.coverage-card-foot\{margin-top:auto;display:flex;flex-direction:column;\}/);
});
