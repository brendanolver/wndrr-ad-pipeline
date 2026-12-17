// v2.9.1 (WNDRR, 17 Dec 2026, Ambassador Styling: "would be nice to have certain clips zoomed slightly (maybe 10-15%) to add variety to
// the footage"): the video maker zooms every other shot of him wearing it, and the ad's recipe keeps each shot's zoom so Song & hook
// makes it again the same way.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert');
const cloud = require('../src/lib/aiCloud');

const base = { shots: [4, 4, 9, 9], starts: [0, 1.5, 0.2, 2], lengths: [1.2, 0.8, 1, 0.9] };

test('an edit template ad keeps each shot\'s zoom', () => {
  const r = cloud.cleanRecipe({ ...base, zooms: [1, 1.12, 1, 1.1234] });
  assert.deepStrictEqual(r.zooms, [1, 1.12, 1, 1.123]);
  // ...and Song & hook gets it with the rest of the recipe
  const keep = cloud.keepFrom({ ...base, zooms: [1, 1.12, 1, 1] }, { settings: 'format: styled', footage_key: 'abcdef123456' });
  assert.deepStrictEqual(keep.zooms, [1, 1.12, 1, 1]);
});

test('no zooms unless every shot has a sensible one and some are zoomed', () => {
  assert.equal('zooms' in cloud.cleanRecipe({ ...base, zooms: [1, 1, 1, 1] }), false, 'none zoomed: the recipe keeps its shape');
  assert.equal('zooms' in cloud.cleanRecipe({ ...base, zooms: [1, 1.12] }), false, 'one zoom per shot');
  assert.equal('zooms' in cloud.cleanRecipe({ ...base, zooms: [1, 2, 1, 1] }), false, 'at most 30% closer');
  assert.equal('zooms' in cloud.cleanRecipe({ ...base, zooms: [1, 0.8, 1, 1] }), false, 'never zoomed out');
  assert.equal('zooms' in cloud.cleanRecipe({ ...base, zooms: 'x' }), false);
  const { starts, ...noStarts } = base;
  assert.equal('zooms' in cloud.cleanRecipe({ ...noStarts, zooms: [1, 1.12, 1, 1] }), false, 'only an edit template ad (with its starts)');
});
