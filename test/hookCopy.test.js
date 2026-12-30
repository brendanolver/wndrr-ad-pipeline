// v2.3.8: an Upcoming Drops AI ad whose video has a hook starts, in the Send to Meta window, with the team's usual copy:
// the hook, "The <product> is available now in <colours>.", then www.wndrr.com. The text box stays editable.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const am = require('../src/lib/aiMeta');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('the team example: hook, product line, website, a blank line between each', () => {
  assert.equal(
    am.hookCopy({ hook: 'Probably the cleanest tee we’ve dropped all year', productName: 'SHODO STRIPE BASE FIT TEE', colours: ['White/Navy'] }),
    'Probably the cleanest tee we’ve dropped all year\n\nThe Shodo Stripe Base Fit Tee is available now in white/navy.\n\nwww.wndrr.com'
  );
});

test('the hook is used as written, with a capital to start', () => {
  assert.equal(am.hookLine('the back print tho'), 'The back print tho');
  assert.equal(am.hookLine('  which one are you   taking? '), 'Which one are you taking?');
  assert.equal(am.hookLine('pov: you found the perfect tee'), 'POV: you found the perfect tee');
  assert.equal(am.hookLine('Rug drop: EVERY colour'), 'Rug drop: EVERY colour');
  assert.equal(am.hookLine(''), '');
  assert.equal(am.hookLine(null), '');
});

test('product names in capitals read as a title; WNDRR and vowel-less words stay in capitals', () => {
  assert.equal(am.productTitle('STREAM PANEL BOX FIT TEE'), 'Stream Panel Box Fit Tee');
  assert.equal(am.productTitle('WNDRR STUDIOS PANEL JERSEY'), 'WNDRR Studios Panel Jersey');
  assert.equal(am.productTitle('L/S GYM TEE'), 'L/S Gym Tee');
  assert.equal(am.productTitle('Pulse Heavy Weight Tee'), 'Pulse Heavy Weight Tee');
});

test('colours: lower case, no repeats, "and" before the last', () => {
  assert.equal(am.colourList(['BLACK']), 'black');
  assert.equal(am.colourList(['Black', 'White']), 'black and white');
  assert.equal(am.colourList(['Faded Black', 'white', 'NAVY', 'Navy']), 'faded black, white and navy');
  assert.equal(am.colourList([]), '');
  assert.equal(am.colourList(null), '');
});

test('no colour known: the product line still reads right; no hook: no hook copy', () => {
  assert.equal(am.hookCopy({ hook: 'out now', productName: 'RACING CLUB BASE FIT TEE', colours: [] }),
    'Out now\n\nThe Racing Club Base Fit Tee is available now.\n\nwww.wndrr.com');
  assert.equal(am.hookCopy({ hook: 'out now', productName: '', colours: ['Black'] }), 'Out now\n\nwww.wndrr.com');
  assert.equal(am.hookCopy({ hook: '   ', productName: 'X TEE', colours: ['Black'] }), '');
  assert.equal(am.hookCopy({ hook: null, productName: 'X TEE' }), '');
});

test('the send window: hook videos get the hook copy, the others keep the product copy, and the box stays editable', () => {
  const route = read('src/routes/aiMeta.js');
  assert.match(route, /am\.hookCopy\(\{ hook: v\.hook, productName: info\.styles\.length \? info\.fullName : '', colours \}\)/);
  assert.match(route, /stockColours\(info\.catalogue, am\.inStockCodes\(info\.codes, await stockOnHand\(info\.codes\)\)\)/);
  assert.match(route, /apparelmagic\.getStockByStyle\(\)/);
  assert.match(route, /primary_text: \(mayWrite\(v\) && keptText\.get\(v\.id\)\) \|\| hookTexts\.get\(v\.id\) \|\| primaryText/); // v3.2.9: the one AI wrote, once there is one
  assert.match(route, /const copy = needCopy \? await approvedCopy\(productCode\) : null/);
  assert.match(route, /apparelmagic\.resolveColourName\(catalogue/);
  const ui = read('public/aiBuilder.js');
  assert.match(ui, /d\.hook_copy/);
  assert.match(ui, /oninput="aimEdit\(\$\{i\}, 'primary_text', this\.value\)/);
});

test('v2.4.0: only colourways with stock on hand; stock unknown or none in stock yet -> all of them', () => {
  const codes = ['W26MA002BKG', 'W26MA002CAW', 'W26MA002WMB'];
  // Stream Panel: black/grey 142, camo/white 54, white marle/blue 0 (1,019 on order) -> two colours
  assert.deepEqual(am.inStockCodes(codes, new Map([['W26MA002BKG', 142], ['W26MA002CAW', 54], ['W26MA002WMB', 0]])), ['W26MA002BKG', 'W26MA002CAW']);
  assert.deepEqual(am.inStockCodes(codes, new Map([['W26MA002BKG', 3]])), ['W26MA002BKG']); // not in the stock list = none on hand
  assert.deepEqual(am.inStockCodes(codes, new Map([['W26MA002BKG', -2], ['W26MA002CAW', 0]])), codes);
  assert.deepEqual(am.inStockCodes(codes, null), codes);
  assert.deepEqual(am.inStockCodes([], new Map()), []);
});
