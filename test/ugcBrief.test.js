// The creator-facing brief (public/ugcBrief.js): what the preview shows is exactly what Copy brief copies. Made-up content only.
const test = require('node:test');
const assert = require('node:assert/strict');
const B = require('../public/ugcBrief');

const brief = {
  hooks: ['Okay, my parcel just arrived…', 'One tee, two ways.'],
  script: [{ beat: 'Open', line: 'Show the tee.' }, { beat: 'Close', line: 'Your favourite detail.', shot: 'Close-up' }],
  shots: ['Front and back'],
  dos: ['Natural light'],
  donts: ['Heavy filters'],
  caption_ideas: [],
};
const model = (extra = {}) => ({ title: 'December try-on', creatorName: 'Alex Sample', deliverables: '2 UGC videos + raw footage', due: '12 Dec', products: ['BOXY TEE (M) × 1'], brief, ...extra });

test('sections: a job saved before v2.7.1 (no list) shares every section with text; unknown keys are dropped', () => {
  assert.deepEqual(B.sectionsOf(null, brief), ['hooks', 'script', 'shots', 'dos_donts']);
  assert.deepEqual(B.sectionsOf(['captions', 'hooks', 'bogus'], brief), ['hooks', 'captions'], 'kept in the builder order');
  assert.equal(B.modeOf(['hooks']), 'hooks_only');
  assert.equal(B.modeOf(B.KEYS), 'full');
  assert.equal(B.modeOf(['hooks', 'script']), 'custom');
});

test('hooks only: unticked sections stay out, the notes still go in, and the copy is the preview', () => {
  const m = model({ sections: ['hooks'], mention: 'Drop: 18 Dec.\nPrice $55.', avoid: 'No discount codes.' });
  const { head, blocks } = B.build(m);
  assert.deepEqual(head, ['December try-on', 'For Alex · 2 UGC videos + raw footage · Due 12 Dec', 'Product: BOXY TEE (M) × 1']);
  assert.deepEqual(blocks.map((b) => b.key), ['hooks', 'mention', 'avoid']);
  assert.equal(B.toText(m), [
    'December try-on', 'For Alex · 2 UGC videos + raw footage · Due 12 Dec', 'Product: BOXY TEE (M) × 1',
    '', 'HOOKS', '1. Okay, my parcel just arrived…', '2. One tee, two ways.',
    '', 'THINGS TO MENTION', 'Drop: 18 Dec.', 'Price $55.',
    '', 'THINGS NOT TO MENTION', 'No discount codes.',
  ].join('\n'));
  assert.doesNotMatch(B.toText(m), /Show the tee|Natural light|Front and back/, 'the saved script, dos and shots are not shared');
});

test('full brief: script beats, shots, and dos and don\'ts in order; an empty section is left out', () => {
  const text = B.toText(model({ sections: B.KEYS }));
  assert.match(text, /\nSCRIPT\nOpen: Show the tee\.\nClose: Your favourite detail\. \(Close-up\)\n/);
  assert.match(text, /\nSHOTS\n- Front and back\n/);
  assert.match(text, /\nDO & DON'T\nDo:\n- Natural light\nDon't:\n- Heavy filters$/);
  assert.doesNotMatch(text, /CAPTIONS/, 'no captions written, so no heading');
});

test('an empty brief: nothing to copy or send', () => {
  const m = model({ brief: { hooks: ['  '] }, sections: ['hooks'], mention: '', avoid: ' ' });
  assert.equal(B.isEmpty(m), true);
  assert.equal(B.toText(m), '');
  assert.equal(B.isEmpty(model({ brief: {}, sections: [], mention: 'Drop: 18 Dec.' })), false, 'the notes alone are a brief');
});

test('summary: the job page names the mode and what is in it', () => {
  const s = B.summary(model({ sections: ['hooks'], mention: 'Drop: 18 Dec.' }));
  assert.equal(s.name, 'Hooks only');
  assert.match(s.detail, /2 hooks/);
  assert.match(s.detail, /1 mention note/);
  assert.equal(B.summary(model({ sections: ['hooks', 'script'] })).name, 'Hooks, Script');
});
