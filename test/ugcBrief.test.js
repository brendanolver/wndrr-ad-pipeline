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
const model = (extra = {}) => ({ creatorName: 'Alex Sample', deliverables: '2 UGC videos + raw footage', due: '12 Dec', products: [{ name: 'BOXY TEE', size: 'M', quantity: 1 }], brief, ...extra });

test('sections: a job saved before v2.7.1 (no list) shares every section with text; unknown keys are dropped', () => {
  assert.deepEqual(B.sectionsOf(null, brief), ['hooks', 'script', 'shots', 'dos_donts']);
  assert.deepEqual(B.sectionsOf(['captions', 'hooks', 'bogus'], brief), ['hooks', 'captions'], 'kept in the builder order');
  assert.deepEqual(B.DEFAULT_SECTIONS, ['hooks', 'dos_donts'], "a new brief starts with hooks and Do's & don'ts");
  assert.equal(B.modeOf(['hooks']), 'hooks_only');
  assert.equal(B.modeOf(B.KEYS), 'full');
  assert.equal(B.modeOf(['hooks', 'script']), 'custom');
});

test('angles: the four UGC angles, and styling is the STYLING concept', () => {
  assert.deepEqual(B.ANGLES.map((a) => a.key), ['problem_solution', 'product_discovery', 'product_demo', 'styling']);
  assert.equal(B.angleOf('styling').concept, 'STYLING');
  assert.ok(B.ANGLES.every((a) => a.guide.length > 20));
  assert.equal(B.angleOf('nope'), null);
});

test('hooks only: unticked sections stay out, the notes still go in, and the copy is the preview', () => {
  const m = model({ sections: ['hooks'], mention: 'Drop: 18 Dec.\nPrice $55.', avoid: 'No discount codes.' });
  const { head, blocks } = B.build(m);
  assert.deepEqual(head, ['WNDRR', "Alex's brief", '2 UGC videos + raw footage · Due 12 Dec']);
  assert.deepEqual(blocks.map((b) => b.key), ['hooks', 'mention', 'avoid', 'products']);
  assert.equal(B.toText(m), [
    'WNDRR', "Alex's brief", '2 UGC videos + raw footage · Due 12 Dec',
    '', 'HOOKS', '1. Okay, my parcel just arrived…', '2. One tee, two ways.',
    '', 'MENTION', 'Drop: 18 Dec.', 'Price $55.',
    '', 'AVOID', 'No discount codes.',
    '', 'PRODUCT', 'BOXY TEE · M · Qty 1',
  ].join('\n'));
  assert.doesNotMatch(B.toText(m), /Show the tee|Natural light|Front and back/, 'the saved script, dos and shots are not shared');
});

test("full brief: script beats, shots, captions, then Do and Don't; an empty section is left out", () => {
  const text = B.toText(model({ sections: B.KEYS, brief: { ...brief, caption_ideas: ['Which one?'] } }));
  assert.match(text, /\nSCRIPT\nOpen: Show the tee\.\nClose: Your favourite detail\. \(Close-up\)\n/);
  assert.match(text, /\nSHOTS\n- Front and back\n/);
  assert.match(text, /\nCAPTIONS\n- Which one\?\n\nDO\n- Natural light\n\nDON'T\n- Heavy filters\n/);
  assert.doesNotMatch(B.toText(model({ sections: B.KEYS })), /CAPTIONS/, 'no captions written, so no heading');
});

test('internal notes stay internal: the direction, the fee and the owner are never in the brief', () => {
  const text = B.toText(model({ sections: ['hooks'], direction: 'Push the heavyweight story', fee: 500, owner: 'Sam' }));
  assert.doesNotMatch(text, /heavyweight|500|Sam/);
});

test('brand notes and references: shared only when the builder includes them; links keep their labels', () => {
  const m = model({ sections: ['hooks'], brandNotes: 'Relaxed, a bit edgy.', references: [{ url: 'https://example.com/a', label: 'Fit check' }, { url: 'https://example.com/b' }] });
  const text = B.toText(m);
  assert.match(text, /\nBRAND NOTES\nRelaxed, a bit edgy\.\n/);
  assert.match(text, /\nREFERENCES\nFit check: https:\/\/example\.com\/a\nhttps:\/\/example\.com\/b\n/);
  assert.doesNotMatch(B.toText(model({ sections: ['hooks'] })), /BRAND NOTES|REFERENCES/);
});

test('an empty brief: nothing to copy or send; products alone are not a brief', () => {
  const m = model({ brief: { hooks: ['  '] }, sections: ['hooks'], mention: '', avoid: ' ' });
  assert.equal(B.isEmpty(m), true, 'products alone are not a brief');
  assert.equal(B.toText(m), '');
  assert.equal(B.isEmpty(model({ brief: {}, sections: [], mention: 'Drop: 18 Dec.' })), false, 'the notes alone are a brief');
  const guidelinesOnly = model({ brief: { dos: ['Natural light'] }, sections: ['dos_donts'] });
  assert.equal(B.isEmpty(guidelinesOnly), false, "the standard Do's & don'ts can be copied");
  assert.equal(B.hasSpecifics(guidelinesOnly), false, 'but they are not a brief to mark as sent');
  assert.equal(B.hasSpecifics(model({ sections: ['hooks'] })), true);
});

test('summary: the job page names the sections and what is in them', () => {
  const s = B.summary(model({ sections: ['hooks'], mention: 'Drop: 18 Dec.' }));
  assert.equal(s.name, 'Hooks only');
  assert.match(s.detail, /2 hooks/);
  assert.match(s.detail, /1 mention note/);
  assert.equal(B.summary(model({ sections: ['hooks', 'script'] })).name, 'Hooks, Script');
});
