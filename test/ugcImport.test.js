// UGC creators from a spreadsheet (src/lib/ugc/creatorImport.js): reading the sheet, matching headings, and splitting addresses and sizes.
// Pure: no database. Every person and street here is made up; the headings are the ones the team's "UGC Hub" sheet uses.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const ci = require('../src/lib/ugc/creatorImport');

const HUB_HEADINGS = 'NAME,HANDLE,GENRE,AVATAR,EMAIL,MOBILE,ADDRESS,TOP SIZE,BOTTOM SIZE,,COMMENTS,Date Sent,Posted Content';
const HUB = [
  HUB_HEADINGS,
  ',,,,,,,,,,,,',
  'sam example,samexample,Fashion,,sam@example.com,412345678,"12 Example Street, Fitzroy VIC 3065",small,"XL, 38",,$500/Reel,,',
  'Alex Sample ,@alex.sample,UGC,DJ,alex@example.com,(+64) 21 000 0000,"4 Sample Rise, Queenstown 9300",M/L,32,,,,',
  'Robin Test,robin.test,Influencer,Mum shopping for son,robin@example.com,,"7 Demo Place, Epping VIC",S-M,medium,,$200/UGC video,,',
  ',,,,,,,,,,,,',
].join('\r\n');

test('a Google Sheets CSV of the UGC Hub tab: headings found, columns read, blank rows skipped', () => {
  const { columns, body, headingLine } = ci.readSheet(HUB);
  assert.equal(headingLine, 1);
  const field = (h) => columns.find((c) => c.heading === h).field;
  assert.equal(field('NAME'), 'name');
  assert.equal(field('HANDLE'), 'instagram_handle');
  assert.equal(field('EMAIL'), 'email');
  assert.equal(field('MOBILE'), 'phone');
  assert.equal(field('ADDRESS'), 'address');
  assert.equal(field('TOP SIZE'), 'top_size');
  assert.equal(field('BOTTOM SIZE'), 'bottom_size');
  assert.equal(field('GENRE'), 'genres', 'v3.0.7: Genre has its own field, no longer the notes');
  assert.equal(columns[9].heading, 'Column J', 'a column with no heading is named by its letter');
  assert.deepEqual(body.map((r) => r.line), [3, 4, 5], 'row numbers match the sheet; empty rows are left out');
});

test('one row becomes a creator: name, handle, phone, address, sizes, rates, and the other columns kept as notes', () => {
  const { columns, body } = ci.readSheet(HUB);
  const [sam, alex, robin] = body.map((r) => ci.rowToCreator(r.cells, columns, { defaultStatus: 'active' }));
  assert.deepEqual(sam.input, {
    name: 'Sam Example', instagram_handle: 'samexample', email: 'sam@example.com', phone: '0412345678',
    address_line1: '12 Example Street', suburb: 'Fitzroy', state: 'VIC', postcode: '3065',
    top_size: 'S', bottom_alpha_size: 'XL', bottom_waist_size: '38', reel_rate: 500,
    genres: ['Fashion'], notes: 'COMMENTS: $500/Reel', status: 'active', // v3.0.7: Genre is its own field
  });
  assert.ok(sam.notes.some((n) => /leading 0/.test(n)));
  assert.ok(sam.notes.some((n) => /^Reel \/ post rate: \$500, read from the notes\.$/.test(n)), 'a Reel rate is not a UGC video rate');
  assert.equal(sam.input.rate_per_video, undefined);
  assert.equal(alex.input.name, 'Alex Sample');
  assert.equal(alex.input.instagram_handle, 'alex.sample');
  assert.equal(alex.input.phone, '(+64) 21 000 0000', 'a phone that is not an Australian mobile missing its 0 is kept as typed');
  assert.equal(alex.input.address_line1, '4 Sample Rise, Queenstown 9300');
  assert.equal(alex.input.suburb, undefined);
  assert.ok(alex.notes.some((n) => /no Australian state/.test(n)));
  assert.equal(alex.input.top_size, 'M/L');
  assert.equal(alex.input.bottom_waist_size, '32');
  assert.equal(alex.input.notes, undefined, 'v3.0.7: nothing left for the notes');
  assert.deepEqual([alex.input.genres, alex.input.avatars], [['UGC'], ['DJ']]);
  assert.equal(robin.input.postcode, null);
  assert.ok(robin.notes.some((n) => /no postcode/.test(n)));
  assert.equal(robin.input.top_size, 'S-M');
  assert.equal(robin.input.bottom_alpha_size, 'M');
  assert.equal(robin.input.rate_per_video, 200);
  assert.equal(robin.input.reel_rate, undefined);
  assert.ok(robin.notes.some((n) => /^UGC video rate: \$200, read from the notes\.$/.test(n)));
});

test('pasted cells (tab-separated) read the same, even under a one-cell title row', () => {
  const pasted = [
    'Potential Influencers',
    ['Name', 'Instagram Handle', 'Instagram Followers', 'Tik Tok Handle', 'Tik Tok Followers', 'Genre', 'Notes', 'Status'].join('\t'),
    ['Jo Demo', 'jodemo', '12k', '@jo.demo', '30k', 'Street', 'Met at a pop-up, keen', 'Contacted'].join('\t'),
  ].join('\n');
  assert.equal(ci.delimiterOf(pasted), '\t');
  const { columns, body, headingLine } = ci.readSheet(pasted);
  assert.equal(headingLine, 2);
  const { input } = ci.rowToCreator(body[0].cells, columns, { defaultStatus: 'prospect' });
  assert.equal(input.tiktok_handle, 'jo.demo');
  assert.equal(input.status, 'prospect', '"Contacted" is not a creator status, so the chosen default is used');
  assert.equal(input.notes, 'Met at a pop-up, keen\nInstagram Followers: 12k\nTik Tok Followers: 30k\nStatus: Contacted');
  assert.deepEqual(input.genres, ['Street'], 'v3.0.7: Genre is its own field');
});

test('addresses in the shapes people type them', () => {
  const cases = [
    ['12 Example Street, Fitzroy VIC 3065', { address_line1: '12 Example Street', suburb: 'Fitzroy', state: 'VIC', postcode: '3065' }],
    ['Unit 1, 24 Sample St, Footscray VIC 3011', { address_line1: 'Unit 1, 24 Sample St', suburb: 'Footscray', state: 'VIC', postcode: '3011' }],
    ['Parcel Locker 99, Midland, WA 6056', { address_line1: 'Parcel Locker 99', suburb: 'Midland', state: 'WA', postcode: '6056' }],
    ['5 Test Rd Alexandra hills, 4161. QLD', { address_line1: '5 Test Rd', suburb: 'Alexandra Hills', state: 'QLD', postcode: '4161' }],
    ['103/1483 Example Road, Glen Iris, VIC, 3146', { address_line1: '103/1483 Example Road', suburb: 'Glen Iris', state: 'VIC', postcode: '3146' }],
    ['10–12 Demo Street, Parcel Locker 5, Cairns City QLD 4870', { address_line1: '10–12 Demo Street, Parcel Locker 5', suburb: 'Cairns City', state: 'QLD', postcode: '4870' }],
    ['9 Test Lane Richmond Victoria 3121 Australia', { address_line1: '9 Test Lane', suburb: 'Richmond', state: 'VIC', postcode: '3121' }],
    ['2 Sample Ave, Victoria Point QLD 4165.', { address_line1: '2 Sample Ave', suburb: 'Victoria Point', state: 'QLD', postcode: '4165' }],
  ];
  for (const [text, fields] of cases) {
    const r = ci.splitAddress(text);
    assert.deepEqual(r.fields, fields, text);
    assert.deepEqual(r.notes, [], text);
  }
  const wrongState = ci.splitAddress('8 Sample Way, Brisbane VIC 4000');
  assert.match(wrongState.notes[0], /postcode isn't one of VIC's/);
  const noSuburb = ci.splitAddress('PO Box 12 VIC 3000');
  assert.match(noSuburb.notes[0], /couldn't tell the street from the suburb/);
  for (const r of [wrongState, noSuburb, ci.splitAddress('4 Sample Rise, Queenstown 9300')]) {
    for (const n of r.notes) assert.doesNotMatch(n, /Sample|Brisbane|Queenstown|PO Box/, 'messages never repeat the address');
  }
});

test('sizes, phones, handles and rates', () => {
  assert.deepEqual(['small', 'Medium', 'large', 'xs', 'XXL', 'S-M', 'M/L', '10'].map(ci.cleanSize), ['S', 'M', 'L', 'XS', 'XXL', 'S-M', 'M/L', '10']);
  assert.deepEqual(ci.splitBottom('XL, 38'), { bottom_alpha_size: 'XL', bottom_waist_size: '38' });
  assert.deepEqual(ci.splitBottom('32'), { bottom_alpha_size: null, bottom_waist_size: '32' });
  assert.deepEqual(ci.splitBottom('Small / 30'), { bottom_alpha_size: 'S', bottom_waist_size: '30' });
  assert.deepEqual(ci.cleanPhone('412 345 678').phone, '0412345678');
  assert.deepEqual(ci.cleanPhone('0412 345 678'), { phone: '0412 345 678' });
  assert.equal(ci.cleanHandle('https://www.instagram.com/some.one/?hl=en'), 'some.one');
  assert.equal(ci.cleanHandle('tiktok.com/@some_one'), 'some_one');
  assert.equal(ci.cleanHandle('@@some'), 'some');
  assert.equal(ci.rateFrom('$500/Reel'), 500);
  assert.equal(ci.rateFrom('$1,200 per UGC video'), 1200);
  assert.equal(ci.rateFrom('$300/UGC video, usage 3 months'), 300);
  assert.equal(ci.rateFrom('loves dogs, $20 coffee'), null);
  // What each amount is for: content made for us, or a post on their own account.
  assert.deepEqual(ci.ratesFrom('$500/Reel'), { ugc: null, reel: 500 });
  assert.deepEqual(ci.ratesFrom('$300/UGC video'), { ugc: 300, reel: null });
  assert.deepEqual(ci.ratesFrom('$1,200 per video'), { ugc: 1200, reel: null });
  assert.deepEqual(ci.ratesFrom('$300 UGC video, $500 reel, $600 reel'), { ugc: 300, reel: 500 }, 'both, the first of each');
  assert.deepEqual(ci.ratesFrom('$250/TikTok or $400 per post'), { ugc: null, reel: 250 });
  assert.deepEqual(ci.ratesFrom('loves dogs, $20 coffee'), { ugc: null, reel: null });
});

test('rate columns: a plain amount is that column\'s rate, and "$500/Reel" is a Reel rate whatever the column is called', () => {
  const sheet = ['Name,Rate,Reel rate,Rate notes,Comments',
    'Pat Demo,450,,,',
    'Lee Demo,$500/Reel,,,',
    'Max Demo,,$350,3 for $900; ads use 3 months,$200/UGC video',
    'Ash Demo,"$300/UGC video, $500/Reel, usage 6 months",,,',
  ].join('\n');
  const { columns, body } = ci.readSheet(sheet);
  assert.deepEqual(columns.map((c) => c.field), ['name', 'rate_per_video', 'reel_rate', 'rate_notes', null]);
  const [pat, lee, max, ash] = body.map((r) => ci.rowToCreator(r.cells, columns, { defaultStatus: 'active' }));
  assert.equal(pat.input.rate_per_video, '450', 'checked like an amount typed in');
  assert.deepEqual([lee.input.rate_per_video, lee.input.reel_rate, lee.input.notes], [undefined, 500, undefined], 'nothing else in the cell, so nothing kept');
  assert.deepEqual([max.input.rate_per_video, max.input.reel_rate, max.input.rate_notes], [200, '$350', '3 for $900; ads use 3 months']);
  assert.deepEqual([ash.input.rate_per_video, ash.input.reel_rate], [300, 500]);
  assert.equal(ash.input.notes, 'Rate: $300/UGC video, $500/Reel, usage 6 months', 'more than a rate in the cell: kept in the notes');
});

test('a sheet it cannot read says why, before anything is added', () => {
  assert.throws(() => ci.readSheet('  '), /Paste a Google Sheet link, choose a CSV file or paste the cells/);
  assert.throws(() => ci.readSheet([[''], []]), /That sheet is empty/);
  assert.throws(() => ci.readSheet('PK\u0003\u0004 binary'), /Excel file/);
  assert.throws(() => ci.readSheet('Foo,Bar\n1,2'), /heading row/);
  const big = ['Name,Email', ...Array.from({ length: ci.MAX_ROWS + 1 }, (_, i) => `P${i},p${i}@example.com`)].join('\n');
  assert.throws(() => ci.readSheet(big), /up to 500/);
});

test('the import never logs a row and is wired in behind the UGC permission', () => {
  const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
  const src = read('src/lib/ugc/creatorImport.js');
  assert.doesNotMatch(src, /console\.|fetch\(/, 'rows hold home addresses: nothing is logged or sent anywhere');
  assert.match(read('src/routes/ugc.js'), /router\.post\('\/creators\/import\/preview'/);
  assert.match(read('src/routes/ugc.js'), /router\.post\('\/creators\/import'/);
  assert.match(read('src/server.js'), /app\.use\('\/api\/ugc\/creators\/import', cookieParser\(\), requireAuth, express\.json\(\{ limit: '2mb' \}\)\)/);
  assert.match(read('public/ugc.js'), /data-act="import-creators"/);
});
