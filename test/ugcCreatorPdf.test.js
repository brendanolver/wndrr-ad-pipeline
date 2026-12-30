// The creator's one document (v3.3.1): lib/ugc/creatorPdf.js puts the creator's own pages inside the approved Creator Guide and numbers it as one.
// The guide here is made up (test/_ugcGuide.js). No database and no network.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const creatorPdf = require('../src/lib/ugc/creatorPdf');
const B = require('../public/ugcBrief');
const { makeGuide, readPdf, two } = require('./_ugcGuide');

const JOB = {
  creator_name: 'Alex Example', creator_email: 'alex@example.com', videos_requested: 2, hook_variations: 2, raw_footage: true, clean_edit: true, due_date: '2027-01-15',
  audience: 'Everyday streetwear shopper', angle: 'styling', creative_direction: 'Style both tees your own way.\n\nKeep it relaxed, and don’t rush.', extra_deliverables: 'Three stills',
  brief: { hooks: ['Two tees, two ways I’d style them.'], dos: ['OLD DO'], donts: ["OLD DON'T"], shots: ['OLD SHOT'] }, brief_sections: ['hooks', 'dos_donts'],
  mention_notes: 'The heavyweight cotton', avoid_notes: 'Other brands',
  reference_links: [{ url: 'https://www.instagram.com/reel/EXAMPLE123/', label: 'Pacing' }, { url: 'https://example', label: 'Not a whole link' }],
  include_brand_notes: true, brand_notes: 'OLD BRAND NOTE',
  fee: 987, payment_status: 'unpaid', direction: 'PRIVATE AI INSTRUCTION', internal_notes: 'secret internal note', address_line1: '12 Hidden St', suburb: 'Fitzroy',
  products: [{ style_code: 'TST1234567BK', product_name: 'HEAVY WEIGHT TEE', colour: 'BLACK', size: 'L', quantity: 1 }, { style_code: 'TST2', product_name: 'BOX FIT TEE', colour: 'WHITE', size: 'L', quantity: 2 }],
};
const docOf = (job) => B.creatorDoc(B.jobModel(job, { today: '2026-12-30' }));
const numbers = (pages) => pages.map((p) => p.runs.map((r) => r.text).filter((t) => /^\d\d \/ \d\d$/.test(t)));
const right = (n) => Array.from({ length: n }, (_, i) => [`${two(i + 1)} / ${two(n)}`]);

test('a short brief: the cover with their name, one page of their own, then the rest of the guide, numbered as one document', async () => {
  const guide = await makeGuide({ pages: 8 });
  const out = await creatorPdf.render({ guide, doc: docOf(JOB) });
  const pages = await readPdf(out.pdf);
  assert.deepEqual([out.pages, out.guide_pages, pages.length], [8 + out.personal, 8, out.pages]);
  assert.match(pages[0].text, /Made-up cover/);
  assert.match(pages[0].text, /PREPARED FOR ALEX EXAMPLE/);
  assert.match(pages[1].text, /YOUR CREATIVE BRIEF/);
  assert.deepEqual(pages.slice(1 + out.personal).map((p) => p.text.match(/Guide page \d/)[0]), [2, 3, 4, 5, 6, 7, 8].map((n) => `Guide page ${n}`), 'every guide page, in order');
  assert.deepEqual(numbers(pages), right(out.pages), 'one number a page, with the guide\'s old numbers gone');
  assert.ok(pages.every((p) => p.width === 1440 && p.height === 810), 'landscape, the guide\'s own size');
});

test('what is on their pages: everything filled in, and nothing private or from the old form', async () => {
  const out = await creatorPdf.render({ guide: await makeGuide(), doc: docOf(JOB) });
  const pages = await readPdf(out.pdf);
  const mine = pages.slice(1, 1 + out.personal).map((p) => p.text).join(' ');
  for (const want of ['ALEX EXAMPLE', '15 JANUARY 2027', 'Everyday streetwear shopper', 'Styling / outfit inspiration', 'Style both tees your own way.', 'don’t rush', '2 edited vertical videos', '2 additional hook variations',
    'Original raw footage', 'Clean edits without captions', 'Three stills', 'Heavy Weight Tee', 'Box Fit Tee', 'Qty 2', 'two ways I’d', 'The heavyweight cotton', 'Other brands', 'Pacing']) assert.ok(mine.includes(want), `has "${want}": ${mine}`);
  const all = pages.map((p) => p.text).join(' ');
  for (const no of ['987', '$', 'unpaid', 'PRIVATE AI', 'secret internal', 'Hidden St', 'Fitzroy', 'alex@example.com', 'OLD DO', 'OLD SHOT', 'OLD BRAND', 'Not a whole link', 'TST1234567BK']) assert.ok(!all.includes(no), `leaves out "${no}"`);
  assert.deepEqual([...new Set(pages.flatMap((p) => p.links))], ['https://www.instagram.com/reel/EXAMPLE123/'], 'a reference can be clicked');
});

test('empty parts leave no heading behind', async () => {
  const doc = docOf({ creator_name: 'Al Vo', videos_requested: 1, raw_footage: false, creative_direction: 'Show how you style the tee.', brief: {}, brief_sections: ['hooks'], products: [] });
  const out = await creatorPdf.render({ guide: await makeGuide(), doc });
  assert.equal(out.personal, 1);
  const mine = (await readPdf(out.pdf))[1].text;
  assert.match(mine, /WHAT TO CREATE.*Show how you style the tee\./);
  for (const no of ['CONTENT DUE', 'TARGET AUDIENCE', 'CONCEPT', 'HOOK', 'PRODUCTS', 'SCRIPT', 'SPECIFIC NOTES', 'THINGS TO AVOID', 'REFERENCES', 'raw footage', 'undefined', 'null']) assert.ok(!mine.includes(no), no);
});

test('a long brief takes more pages: every line is there, in order, no smaller than the design allows, and the numbers follow', async () => {
  const lines = (tag, n) => Array.from({ length: n }, (_, i) => `${tag}${i + 1}: walk towards the camera, stop close, and say what you like about the piece you have on.`);
  const job = { ...JOB, creative_direction: lines('D', 14).join('\n\n'), brief_sections: ['hooks'],
    brief: { hooks: ['One', 'Two', 'Three', 'Four'], scripts: [{ title: 'Talking to camera', text: lines('A', 24).join('\n') }, { title: '', text: lines('B', 20).join('\n') }] },
    reference_links: Array.from({ length: 10 }, (_, i) => ({ url: `https://www.instagram.com/reel/EXAMPLE${i}/?igsh=${'x'.repeat(i * 25)}`, label: i % 2 ? `Example ${i}` : '' })),
    products: Array.from({ length: 9 }, (_, i) => ({ style_code: `T${i}`, product_name: `Made Up Product Number ${i + 1}`, colour: 'Washed Black', size: 'L', quantity: 1 })) };
  const out = await creatorPdf.render({ guide: await makeGuide({ pages: 8 }), doc: docOf(job) });
  assert.ok(out.personal >= 5, `${out.personal} pages of their own`);
  const pages = await readPdf(out.pdf);
  assert.deepEqual(numbers(pages), right(out.pages));
  const mine = pages.slice(1, 1 + out.personal);
  const all = mine.map((p) => p.text).join(' ');
  for (const [tag, n] of [['D', 14], ['A', 24], ['B', 20]]) {
    const at = Array.from({ length: n }, (_, i) => all.indexOf(`${tag}${i + 1}: `));
    assert.ok(at.every((x) => x >= 0), `every ${tag} line`);
    assert.deepEqual([...at].sort((x, y) => x - y), at, `${tag} lines in order`);
  }
  for (let i = 1; i <= 9; i += 1) assert.ok(all.includes(`Made Up Product Number ${i}`), `product ${i}`);
  assert.equal(new Set(mine.flatMap((p) => p.links)).size, 10, 'every reference is a link');
  const script = mine.flatMap((p) => p.runs).filter((r) => /walk towards/.test(r.text));
  assert.ok(script.length > 50 && script.every((r) => r.size >= 24), `scripts and direction stay readable: ${Math.min(...script.map((r) => r.size))}`);
});

test('the same brief and guide always give the very same file; any change gives another', async () => {
  const guide = await makeGuide();
  const a = await creatorPdf.render({ guide, doc: docOf(JOB) });
  assert.ok((await creatorPdf.render({ guide, doc: docOf(JOB) })).pdf.equals(a.pdf));
  assert.ok(!(await creatorPdf.render({ guide, doc: docOf({ ...JOB, audience: 'Someone else' }) })).pdf.equals(a.pdf));
});

test('a guide whose numbers can\'t be read still gets one number on every page', async () => {
  const guide = await makeGuide({ numbered: false });
  assert.equal((await creatorPdf.inspect(guide)).numbered, 0);
  assert.equal((await creatorPdf.inspect(await makeGuide())).numbered, 4);
  const out = await creatorPdf.render({ guide, doc: docOf(JOB) });
  assert.deepEqual(numbers(await readPdf(out.pdf)), right(out.pages));
});

test('a file that can\'t be the guide is refused in plain words', async () => {
  const no = async (buf, re) => assert.rejects(async () => creatorPdf.inspect(buf), (e) => e instanceof creatorPdf.GuideError && re.test(e.message));
  await no(Buffer.from('not a pdf at all, just some words'.repeat(10)), /isn't a PDF/);
  await no(Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(400, 65)]), /couldn't be read|isn't a PDF/);
  await no(await makeGuide({ pages: 1 }), /at least two pages/);
  await no(await makeGuide({ portrait: true }), /landscape/);
});

test('names: any creator\'s name fits the cover and the file name; characters the fonts don\'t have are left out, not shown as boxes', async () => {
  assert.equal(creatorPdf.fileName('Ben Henaway'), 'WNDRR Creative Brief - Ben Henaway.pdf');
  assert.equal(creatorPdf.fileName('Zoë O’Brien / "Zo"'), 'WNDRR Creative Brief - Zoe O Brien Zo.pdf');
  assert.equal(creatorPdf.fileName('  '), 'WNDRR Creative Brief.pdf');
  assert.equal(creatorPdf.fileName, B.pdfName, 'the page shows the same name');
  const out = await creatorPdf.render({ guide: await makeGuide(), doc: { ...docOf(JOB), name: 'Maximiliana Featherstonehaugh-Vandenberghe of Somewhere Very Far Away Indeed 🎉' } });
  const cover = (await readPdf(out.pdf))[0].text;
  assert.match(cover, /PREPARED FOR MAXIMILIANA FEATHERSTONEHAUGH-VANDENBERGHE/);
  assert.doesNotMatch(cover, /🎉|\?/);
});

test('the real guide is never in the repository', () => {
  const root = path.join(__dirname, '..');
  const pdfs = [];
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => {
    if (['node_modules', '.git', '.claude', 'tmp'].includes(e.name)) return;
    if (e.isDirectory()) walk(path.join(d, e.name)); else if (/\.pdf$/i.test(e.name)) pdfs.push(path.relative(root, path.join(d, e.name)));
  });
  ['src', 'public', 'test', 'docs', 'db'].forEach((d) => walk(path.join(root, d)));
  assert.deepEqual(pdfs, []);
});
