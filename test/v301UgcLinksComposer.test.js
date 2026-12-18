'use strict';
// v3.0.1 (WNDRR, 18 Dec 2026), two UGC follow-ups.
// 1. Reference links always go to the creator: no "Share these with the creator" tick. Every complete link on a brief is in the creator
//    preview and Creator view, the copied text (label and full link) and newly made PDFs (the label is the clickable text), whatever the old
//    tick said. Empty rows are left out and never an error; a link that isn't complete gets its own message beside its row, and keeps its text.
// 2. The email composer after connecting a mailbox: it fits the window, its heading, From line and buttons stay in view and only the middle
//    scrolls; labels read From, To, Subject, Message; field text is normal weight; the draft lasts through sign-in, the PDF preview and a
//    reload of the tab. Only Send email sends.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const B = require('../public/ugcBrief');
const store = require('../src/lib/ugc/store');
const briefPdf = require('../src/lib/ugc/briefPdf');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const ugc = read('public', 'ugc.js');
const css = read('public', 'ugc.css');

const JOB = {
  creator_name: 'Robin Test', videos_requested: 1, raw_footage: false, due_date: '2026-12-24',
  brief: { hooks: ['POV: the new season just landed'] }, brief_sections: ['hooks'], mention_notes: 'The heavyweight cotton',
  include_references: false, // the old tick was off: v3.0.1 shares them anyway
  reference_links: [
    { url: 'https://www.instagram.com/reel/EXAMPLE123/', label: 'Pacing example' },
    { url: 'https://www.tiktok.com/@example/video/123', label: '' },
    { url: 'https://example', label: 'Saved before the check got stricter' }, // not a complete link: left out, not shown broken
  ],
  products: [],
};

test('one rule for a complete link, shared by the builder, the copy, the PDF and the server', () => {
  for (const ok of ['https://www.instagram.com/reel/EXAMPLE123/', 'http://example.com', ' https://www.tiktok.com/@example/video/123 ', 'https://vm.tiktok.com/ZS8abc/?x=1']) {
    assert.equal(B.refUrl(ok), ok.trim(), ok);
  }
  for (const no of ['', '   ', 'www.example.com/video', 'example.com', 'https://', 'https://example', 'https://exa mple.com', 'ftp://example.com/x', 'javascript:alert(1)', null, undefined]) {
    assert.equal(B.refUrl(no), '', String(no));
  }
});

test('what is wrong with a row: an empty row is fine; a label alone, a missing https:// or an incomplete link each say so', () => {
  for (const empty of [{ url: '', label: '' }, { url: '   ', label: '  ' }, {}, null]) assert.equal(B.refProblem(empty), null, JSON.stringify(empty));
  assert.equal(B.refProblem({ url: 'https://www.instagram.com/reel/EXAMPLE123/', label: 'Pacing' }), null);
  assert.deepEqual(B.refProblem({ url: '', label: 'Pacing' }), { field: 'url', message: 'Add the link for this label, or clear the label.' });
  assert.deepEqual(B.refProblem({ url: 'www.example.com/video', label: '' }), { field: 'url', message: 'Start the link with https://' });
  assert.match(B.refProblem({ url: 'https://example', label: '' }).message, /isn't a complete web link/);
});

test('saved links are shared whatever the old tick said, complete ones only, in the creator view and the copied text', () => {
  const model = B.jobModel(JOB, { today: '2026-12-18' });
  const refs = B.build(model).blocks.find((bl) => bl.key === 'references');
  assert.deepEqual(refs.items, [
    { url: 'https://www.instagram.com/reel/EXAMPLE123/', label: 'Pacing example' },
    { url: 'https://www.tiktok.com/@example/video/123', label: '' },
  ]);
  const text = B.toText(model);
  assert.match(text, /Reference examples\n- Pacing example: https:\/\/www\.instagram\.com\/reel\/EXAMPLE123\/\n- https:\/\/www\.tiktok\.com\/@example\/video\/123(\n|$)/, 'label and full link');
  assert.doesNotMatch(text, /https:\/\/example\b|stricter/);
  assert.deepEqual(store.creatorBriefModel({ ...JOB, mention_notes: '', brief: {} }).references, JOB.reference_links, 'the server\'s model shares them too');
  assert.equal(B.hasSpecifics(B.jobModel({ ...JOB, brief: {}, mention_notes: '' })), true, 'links alone are something to send');
  assert.deepEqual(B.build(B.jobModel({ ...JOB, reference_links: [] })).blocks.map((bl) => bl.key), ['hooks', 'include'], 'no links, no section');
});

// The PDF's drawn text and link targets (same reader as ugcEmail.test.js)
function readPdf(buf) {
  const s = buf.toString('latin1');
  const runs = [];
  const re = /(\d+) 0 obj\n<< \/Length (\d+) \/Filter \/FlateDecode >>\nstream\n/g;
  let m;
  while ((m = re.exec(s))) {
    const start = m.index + m[0].length;
    const ops = zlib.inflateSync(buf.subarray(start, start + Number(m[2]))).toString('latin1');
    for (const x of ops.matchAll(/Td <([0-9A-F]+)> Tj/g)) runs.push(Buffer.from(x[1], 'hex').toString('latin1'));
  }
  const annots = [...s.matchAll(/\/Rect \[([\d. -]+)\] \/Border \[0 0 0\] \/A << \/Type \/Action \/S \/URI \/URI <([0-9A-F]+)>/g)]
    .map((x) => ({ rect: x[1].split(' ').map(Number), url: Buffer.from(x[2], 'hex').toString('latin1') }));
  return { text: runs.join(' '), annots };
}

test('a new PDF: the label is the clickable text (across its spaces), an unlabelled link shows itself, an incomplete one is left out', async () => {
  const out = await briefPdf.render(B.jobModel(JOB, { today: '2026-12-18' }));
  const r = readPdf(out.pdf);
  assert.ok(r.text.includes('Reference examples'));
  assert.ok(r.text.includes('Pacing example'), 'the label is drawn');
  assert.ok(!r.text.includes('Pacing example:'), 'not "label: link" any more');
  assert.ok(!r.text.includes('instagram.com'), 'a labelled link shows its label, not the address');
  assert.ok(r.text.includes('https://www.tiktok.com/@example/video/123'), 'an unlabelled link shows the address');
  assert.ok(!r.text.includes('stricter') && !r.annots.some((a) => a.url === 'https://example'));
  const insta = r.annots.filter((a) => a.url === 'https://www.instagram.com/reel/EXAMPLE123/');
  assert.equal(insta.length, 2, 'one clickable area per word of the label');
  assert.equal(insta[0].rect[2], insta[1].rect[0], 'and they meet, so the space between the words is clickable and underlined too');
  assert.ok(r.annots.some((a) => a.url === 'https://www.tiktok.com/@example/video/123'));
});

test('the server: empty rows dropped, a bad row refused with its position, the same words as the builder', () => {
  assert.deepEqual(JSON.parse(store.refsJson([{ url: '', label: '' }, { url: ' https://www.instagram.com/reel/EXAMPLE123/ ', label: 'Pacing' }, { url: '  ', label: '' }])),
    [{ url: 'https://www.instagram.com/reel/EXAMPLE123/', label: 'Pacing' }]);
  const refused = (rows, index, re) => assert.throws(() => store.refsJson(rows), (e) => e.status === 400 && e.field === 'reference_links' && e.index === index && re.test(e.message));
  refused([{ url: '', label: '' }, { url: 'www.example.com', label: '' }], 1, /^Reference 2: Start the link with https:\/\/$/);
  refused([{ url: 'https://example', label: '' }], 0, /isn't a complete web link/);
  refused([{ url: '', label: 'Pacing' }], 0, /Add the link for this label/);
  assert.match(read('src', 'routes', 'ugc.js'), /\.\.\.\(err\.index != null \? \{ index: err\.index \} : \{\}\)/, 'the route passes the row on');
});

test('the builder: no share tick; each link\'s message beside its own row, kept as typed, cleared as it is fixed, moved when a row goes', () => {
  assert.doesNotMatch(ugc, /Share these with the creator|includeRefs/);
  assert.match(ugc, /references: d\.refs, \/\/ v3\.0\.1/, 'the preview shares every complete link');
  assert.match(ugc, /d\.refs\.forEach\(\(r, i\) => \{ const p = B\.refProblem\(r\); if \(p\) errs\[`ref:\$\{i\}`\] = p\.message; \}\);/);
  assert.doesNotMatch(ugc, /Reference links start with https:\/\//, 'the old catch-all message is gone');
  assert.match(ugc, /class="ugc-field-error ugc-ref-error" id="ugc-ref-err-\$\{i\}" role="alert"/);
  assert.match(ugc, /aria-invalid="true" aria-describedby="ugc-ref-err-\$\{i\}"/);
  assert.match(ugc, /if \(S\.fieldErrors && S\.fieldErrors\[`ref:\$\{i\}`\]\) showRefError\(i, false\);/, 'typing clears or updates it');
  assert.match(ugc, /showRefError\(Number\(t\.dataset\.ref\), true\); return; \} \/\/ left the box/, 'leaving the box shows a new one');
  assert.match(ugc, /errs\[`ref:\$\{n > gone \? n - 1 : n\}`\] = v/, 'removing a row moves the later rows\' messages up with them');
  assert.match(ugc, /Number\.isInteger\(err\.data\.index\) \? `ref:\$\{err\.data\.index\}`/, 'a server refusal lands beside its row');
  assert.match(ugc, /<a href="\$\{esc\(r\.url\)\}" target="_blank" rel="noopener"\$\{r\.label \? ` title="\$\{esc\(r\.url\)\}"` : ''\}>\$\{esc\(r\.label \|\| r\.url\)\}<\/a>/, 'the label is the link in the preview');
  assert.match(ugc, /Reference examples always go to the creator\./, 'the default guidelines say so');
});

test('the email composer fits the window: fixed heading and buttons, a scrolling middle, back to the top after connecting', () => {
  assert.match(css, /\.ugc-modal\.ugc-modal-email\{display:flex;flex-direction:column;overflow:hidden;max-height:calc\(100vh - 32px\);max-height:calc\(100dvh - 32px\);\}/);
  assert.match(css, /\.ugc-modal-email > \.modal-header,\.ugc-modal-email > \.ugc-modal-foot\{flex:none;\}/);
  assert.match(css, /\.ugc-modal-email > \.modal-body\{flex:0 1 auto;min-height:0;overflow-y:auto;/);
  assert.match(css, /\.ugc-mail \.ugc-label\{text-transform:none;/, 'From, To, Subject, Message in sentence case');
  assert.match(css, /\.ugc-modal \.ugc-mail :is\(input,textarea\)\{font-weight:400;\}/, 'normal-weight text in the fields');
  assert.match(ugc, /m\.prep\.mailbox = \(await call\('\/mailbox', 'POST', \{ password \}\)\)\.mailbox;\n\s+m\.toTop = true;/);
  assert.match(ugc, /const keepTop = m\.toTop \? 0 : /);
  assert.match(ugc, /if \(box\) box\.scrollTop = 0; \/\/ the box itself never scrolls now/);
  for (const label of ['From', 'To', 'Subject', 'Message']) assert.match(ugc, new RegExp(`<span class="ugc-label">${label}</span>`));
});

test('the composer\'s draft lasts through sign-in, the PDF preview and a reload of the tab; only Send email sends', () => {
  assert.match(ugc, /el\.addEventListener\('input', \(e\) => \{ if \(\/\^mail_\(to\|subject\|intro\)\$\/\.test\(e\.target\.name \|\| ''\)\) readEmailForm\(\); \}\);/);
  assert.match(ugc, /sessionStorage\.setItem\(S\.emailDraftsKey \|\| mailDraftsKey\(\), JSON\.stringify\(S\.emailDrafts \|\| \{\}\)\)/);
  assert.match(ugc, /`wndrr-ugc-mail-drafts:\$\{u && u\.id \? u\.id : 'anon'\}`/, 'per person');
  assert.match(ugc, /delete S\.emailDrafts\[m\.briefId\]; keepMailDrafts\(\);/, 'a sent email\'s draft goes');
  assert.doesNotMatch(ugc.slice(ugc.indexOf('function keepMailDrafts'), ugc.indexOf('function keepMailDrafts') + 400), /password/, 'never the password');
  assert.match(ugc, /async function connectMailbox\(\) \{\n\s+const m = S\.modal;\n\s+readEmailForm\(\);/, 'the draft is read before connecting');
  // the send stays behind its own button, with the same duplicate protection
  const sends = [...ugc.matchAll(/\/email\/send`/g)].length;
  assert.equal(sends, 1);
  assert.match(ugc, /if \(act === 'mail-send'\)/);
  assert.match(ugc, /send_key: m\.sendKey/);
});
