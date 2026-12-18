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
const model = (extra = {}) => ({ creatorName: 'Alex Sample', deliverables: '2 edited videos + raw footage', due: '12 Dec', products: [{ name: 'BOXY TEE', size: 'M', quantity: 1 }], brief, ...extra });

test('sections: a brief saved before v2.7.1 (no list) shares every part with text; unknown keys are dropped', () => {
  assert.deepEqual(B.sectionsOf(null, brief), ['hooks', 'script', 'shots', 'dos_donts']);
  assert.deepEqual(B.sectionsOf(['captions', 'hooks', 'bogus'], brief), ['hooks', 'captions'], 'kept in the builder order');
  assert.deepEqual(B.DEFAULT_SECTIONS, ['hooks', 'dos_donts'], "a new brief starts with hooks and Do's & don'ts");
});

test('angles: the four UGC angles, and styling is the STYLING concept', () => {
  assert.deepEqual(B.ANGLES.map((a) => a.key), ['problem_solution', 'product_discovery', 'product_demo', 'styling']);
  assert.equal(B.angleOf('styling').concept, 'STYLING');
  assert.ok(B.ANGLES.every((a) => a.guide.length > 20));
  assert.ok(B.ANGLES.every((a) => a.label === B.sentenceCase(a.label) || /\//.test(a.label)), 'labels read in sentence case');
  assert.equal(B.angleOf('nope'), null);
});

test('concept names show in sentence case; WNDRR, UGC, IKEA and AUD stay in capitals; the saved name is untouched', () => {
  assert.equal(B.sentenceCase('TRY ON'), 'Try on');
  assert.equal(B.sentenceCase('FACELESS TRY ON'), 'Faceless try on');
  assert.equal(B.sentenceCase('FIT CHECK'), 'Fit check');
  assert.equal(B.sentenceCase('IKEA STORE TRY ON'), 'IKEA store try on');
  assert.equal(B.sentenceCase('UGC'), 'UGC');
  assert.equal(B.sentenceCase('WNDRR AUD PRICE'), 'WNDRR AUD price');
  assert.equal(B.sentenceCase(''), '');
});

test('hooks, what to include and things not to mention: in that order, as dot points; the raw footage line closes it', () => {
  const m = model({ sections: ['hooks'], include: '- Drop: 18 Dec.\n2. Price $55.\n\n', avoid: 'No discount codes.', raw: true });
  const { head, blocks, foot } = B.build(m);
  assert.deepEqual(head, ['WNDRR', "Alex's brief", '2 edited videos + raw footage · Due 12 Dec']);
  assert.deepEqual(blocks.map((b) => b.key), ['hooks', 'include', 'avoid', 'products']);
  assert.deepEqual(foot, [B.RAW_LINE]);
  assert.equal(B.RAW_LINE, 'Please supply all raw footage alongside your edited videos.');
  assert.equal(B.toText(m), [
    'WNDRR', "Alex's brief", '2 edited videos + raw footage · Due 12 Dec',
    '', 'Hooks', '- Okay, my parcel just arrived…', '- One tee, two ways.',
    '', 'What to include', '- Drop: 18 Dec.', '- Price $55.',
    '', 'Things not to mention', '- No discount codes.',
    '', 'Products', '- BOXY TEE · M · Qty 1',
    '', 'Please supply all raw footage alongside your edited videos.',
  ].join('\n'));
  assert.doesNotMatch(B.toText(m), /Show the tee|Natural light|Front and back/, 'the saved script, guidelines and shots are not shared');
  assert.doesNotMatch(B.toText({ ...m, raw: false }), /raw footage alongside/, 'no raw footage asked for, no line');
});

test('an older brief\'s "Things to mention" reads as What to include', () => {
  const { blocks } = B.build(model({ sections: ['hooks'], mention: 'Drop: 18 Dec.' }));
  assert.deepEqual(blocks.find((b) => b.key === 'include').items, ['Drop: 18 Dec.']);
});

test("script and caption ideas when included, then the Do's & don'ts; shots are never shown", () => {
  const text = B.toText(model({ sections: B.KEYS, brief: { ...brief, caption_ideas: ['Which one?'] } }));
  assert.match(text, /\nScript\n1\. Open: Show the tee\.\n2\. Close: Your favourite detail\.\n/);
  assert.match(text, /\nCaption ideas\n- Which one\?\n\nDo's & don'ts\nDo:\n- Natural light\nDon't:\n- Heavy filters\n/);
  assert.doesNotMatch(text, /Front and back|Close-up|Shots/i, 'shots stay stored but are never part of the brief');
  assert.doesNotMatch(B.toText(model({ sections: B.KEYS })), /Caption ideas/, 'no captions written, so no heading');
  const { blocks } = B.build(model({ sections: B.KEYS, include: 'One point.' }));
  assert.deepEqual(blocks.map((b) => b.key), ['hooks', 'include', 'script', 'dos_donts', 'products'], 'hooks and points before the guidelines');
});

test('internal notes stay internal: the AI instructions, the fee and the owner are never in the brief', () => {
  const text = B.toText(model({ sections: ['hooks'], direction: 'Push the heavyweight story', fee: 500, owner: 'Sam' }));
  assert.doesNotMatch(text, /heavyweight|500|Sam/);
});

test('brand notes and references: shared only when the builder includes them; links keep their labels', () => {
  const m = model({ sections: ['hooks'], brandNotes: 'Relaxed, a bit edgy.', references: [{ url: 'https://example.com/a', label: 'Fit check' }, { url: 'https://example.com/b' }] });
  const text = B.toText(m);
  assert.match(text, /\nReference examples\n- Fit check: https:\/\/example\.com\/a\n- https:\/\/example\.com\/b\n\nBrand notes\nRelaxed, a bit edgy\.\n/);
  assert.doesNotMatch(B.toText(model({ sections: ['hooks'] })), /Brand notes|Reference examples/);
});

test('an empty brief: nothing to copy or send; products alone are not a brief', () => {
  const m = model({ brief: { hooks: ['  '] }, sections: ['hooks'], include: '', avoid: ' ' });
  assert.equal(B.isEmpty(m), true, 'products alone are not a brief');
  assert.equal(B.toText(m), '');
  assert.equal(B.isEmpty(model({ brief: {}, sections: [], include: 'Drop: 18 Dec.' })), false, 'the points alone are a brief');
  const guidelinesOnly = model({ brief: { dos: ['Natural light'] }, sections: ['dos_donts'] });
  assert.equal(B.isEmpty(guidelinesOnly), false, "the standard Do's & don'ts can be copied");
  assert.equal(B.hasSpecifics(guidelinesOnly), false, 'but they are not a brief to mark as sent');
  assert.equal(B.hasSpecifics(model({ sections: ['hooks'] })), true);
});

test('summary: the brief page names the parts and what is in them', () => {
  const s = B.summary(model({ sections: ['hooks', 'dos_donts'], include: 'Drop: 18 Dec.\nPrice $55.' }));
  assert.equal(s.name, "Hooks, what to include, do's & don'ts");
  assert.equal(s.detail, '2 hooks · 2 points');
  assert.equal(B.summary(model({ brief: {}, sections: [] })).name, 'Nothing written yet');
});
