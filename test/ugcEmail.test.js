// Email brief, the brief PDF and product photos (v2.9.6): lib/ugc/mailClient.js against a fake mail server on this machine, lib/ugc/pdf.js and
// briefPdf.js, lib/ugc/productImage.js and the parts of lib/ugc/briefEmail.js that need no database (the send flow is in ugcDb.test.js).
// No request leaves the machine and no real mailbox is used.
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('net');
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');

const mailClient = require('../src/lib/ugc/mailClient');
const pdf = require('../src/lib/ugc/pdf');
const briefPdf = require('../src/lib/ugc/briefPdf');
const productImage = require('../src/lib/ugc/productImage');
const briefEmail = require('../src/lib/ugc/briefEmail');
const B = require('../public/ugcBrief');

// ---------- a fake SMTP server ----------
// mode: 'ok' | 'badpass' | 'badrcpt' | 'refuse' (550 after the message) | 'drop' (closes after the message, without answering)
function smtpServer(mode = 'ok') {
  const got = { auth: null, from: null, to: null, data: '' };
  const server = net.createServer((sock) => {
    let buf = '';
    let inData = false;
    sock.write('220 fake.test ESMTP\r\n');
    sock.on('data', (chunk) => {
      buf += chunk.toString('latin1');
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (inData) {
          if (line === '.') {
            inData = false;
            if (mode === 'drop') { sock.destroy(); return; }
            sock.write(mode === 'refuse' ? '550 5.7.1 Message rejected\r\n' : '250 2.0.0 OK queued as ABC123\r\n');
          } else got.data += `${line.startsWith('..') ? line.slice(1) : line}\r\n`;
          continue;
        }
        if (/^EHLO/i.test(line)) sock.write('250-fake.test hello\r\n250-AUTH PLAIN LOGIN\r\n250 OK\r\n');
        else if (/^AUTH PLAIN /i.test(line)) {
          const [, user, pass] = Buffer.from(line.slice(11), 'base64').toString('utf8').split('\u0000');
          got.auth = { user, pass };
          sock.write(mode === 'badpass' || pass !== 'secret-pass' ? '535 5.7.8 Authentication failed\r\n' : '235 2.7.0 Authentication successful\r\n');
        } else if (/^MAIL FROM:/i.test(line)) { got.from = line.slice(10).replace(/[<>]/g, ''); sock.write('250 OK\r\n'); }
        else if (/^RCPT TO:/i.test(line)) { got.to = line.slice(8).replace(/[<>]/g, ''); sock.write(mode === 'badrcpt' ? '550 5.1.1 No such user\r\n' : '250 OK\r\n'); }
        else if (/^DATA/i.test(line)) { inData = true; sock.write('354 Go ahead\r\n'); }
        else if (/^QUIT/i.test(line)) { sock.write('221 Bye\r\n'); sock.end(); }
        else sock.write('500 What?\r\n');
      }
    });
    sock.on('error', () => {});
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, got, port: server.address().port })));
}

// ---------- a fake IMAP server: one Sent folder ("Sent Items", marked \Sent), and what was appended to it ----------
function imapServer() {
  const got = { appended: null, folder: null };
  const server = net.createServer((sock) => {
    let buf = '';
    let literal = null;
    sock.write('* OK fake IMAP ready\r\n');
    sock.on('data', (chunk) => {
      buf += chunk.toString('latin1');
      for (;;) {
        if (literal) {
          if (buf.length < literal.n + 2) return;
          got.appended = buf.slice(0, literal.n);
          buf = buf.slice(literal.n + 2);
          sock.write(`${literal.tag} OK APPEND completed\r\n`);
          literal = null;
          continue;
        }
        const i = buf.indexOf('\r\n');
        if (i < 0) return;
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const [tag, cmd] = line.split(' ');
        if (cmd === 'AUTHENTICATE') { sock.write('+ \r\n'); sock.authTag = tag; }
        else if (sock.authTag && !tag.startsWith('a')) { sock.write(`${sock.authTag} OK Logged in\r\n`); sock.authTag = null; }
        else if (cmd === 'LIST') sock.write(`* LIST (\\HasNoChildren) "/" "INBOX"\r\n* LIST (\\HasNoChildren \\Sent) "/" "Sent Items"\r\n${tag} OK LIST done\r\n`);
        else if (cmd === 'APPEND') {
          const m = line.match(/^(\S+) APPEND "([^"]+)" \(\\Seen\) \{(\d+)\}$/);
          got.folder = m[2];
          literal = { tag: m[1], n: Number(m[3]) };
          sock.write('+ Ready\r\n');
        } else if (cmd === 'LOGOUT') { sock.write(`* BYE\r\n${tag} OK\r\n`); sock.end(); }
        else sock.write(`${tag} BAD\r\n`);
      }
    });
    sock.on('error', () => {});
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, got, port: server.address().port })));
}

const local = (port, extra = {}) => ({ host: '127.0.0.1', port, secure: false, timeoutMs: 3000, ...extra });

test('mail client: signs in as the person, sends one message, and says accepted only on the server\'s 250', async () => {
  const s = await smtpServer('ok');
  try {
    assert.equal(await mailClient.verify({ ...local(s.port), user: 'lucy@kohindustries.com', pass: 'secret-pass' }), true);
    const r = await mailClient.send({ ...local(s.port), user: 'lucy@kohindustries.com', pass: 'secret-pass', from: 'lucy@kohindustries.com', to: 'alex@example.com', message: 'Subject: Hi\r\n\r\n.starts with a dot\r\nbody' });
    assert.equal(r.outcome, 'accepted');
    assert.match(r.reply, /^250 /);
    assert.deepEqual([s.got.auth.user, s.got.from, s.got.to], ['lucy@kohindustries.com', 'lucy@kohindustries.com', 'alex@example.com']);
    assert.match(s.got.data, /^\.starts with a dot$/m, 'a line starting with a dot arrives whole');
  } finally { s.server.close(); }
});

test('mail client: a wrong password, a refused recipient or a refused message is "failed"; a lost answer after the message is "unsure"', async () => {
  const bad = await smtpServer('badpass');
  try {
    await assert.rejects(() => mailClient.verify({ ...local(bad.port), user: 'a@kohindustries.com', pass: 'nope' }), (e) => e.code === 'auth');
    const r = await mailClient.send({ ...local(bad.port), user: 'a@kohindustries.com', pass: 'nope', from: 'a@kohindustries.com', to: 'b@example.com', message: 'x' });
    assert.deepEqual([r.outcome, r.code], ['failed', 'auth']);
  } finally { bad.server.close(); }
  const rc = await smtpServer('badrcpt');
  try {
    const r = await mailClient.send({ ...local(rc.port), user: 'a@kohindustries.com', pass: 'secret-pass', from: 'a@kohindustries.com', to: 'nobody@example.com', message: 'x' });
    assert.deepEqual([r.outcome, r.code], ['failed', 'recipient']);
    assert.match(r.error, /refused the recipient/);
  } finally { rc.server.close(); }
  const rf = await smtpServer('refuse');
  try {
    const r = await mailClient.send({ ...local(rf.port), user: 'a@kohindustries.com', pass: 'secret-pass', from: 'a@kohindustries.com', to: 'b@example.com', message: 'x' });
    assert.equal(r.outcome, 'failed');
  } finally { rf.server.close(); }
  const dr = await smtpServer('drop');
  try {
    const r = await mailClient.send({ ...local(dr.port), user: 'a@kohindustries.com', pass: 'secret-pass', from: 'a@kohindustries.com', to: 'b@example.com', message: 'x' });
    assert.equal(r.outcome, 'unsure');
    assert.match(r.error, /may have been sent/);
  } finally { dr.server.close(); }
  const closed = await mailClient.send({ ...local(1), user: 'a@kohindustries.com', pass: 'p', from: 'a@kohindustries.com', to: 'b@example.com', message: 'x' });
  assert.equal(closed.outcome, 'failed', 'no server: certainly not sent');
  await assert.rejects(() => mailClient.verify({ host: 'mail.example.com', port: 25, secure: false, user: 'a', pass: 'b' }), /encrypted/, 'never in the clear to another machine');
});

test('mail client: a copy goes to the mailbox\'s own Sent folder', async () => {
  const s = await imapServer();
  try {
    const r = await mailClient.saveToSent({ ...local(s.port), user: 'lucy@kohindustries.com', pass: 'secret-pass', message: 'Subject: Hi\r\n\r\nHello' });
    assert.deepEqual(r, { saved: true, folder: 'Sent Items' });
    assert.equal(s.got.appended, 'Subject: Hi\r\n\r\nHello');
  } finally { s.server.close(); }
  assert.equal(mailClient.sentFolder(['* LIST (\\HasNoChildren) "." "INBOX.Sent"']), 'INBOX.Sent', 'by name when no folder is marked');
});

// ---------- the PDF ----------
// The text drawn on each page, and its links, read back out of the PDF.
function readPdf(buf) {
  const s = buf.toString('latin1');
  const pages = [];
  const re = /(\d+) 0 obj\n<< \/Length (\d+) \/Filter \/FlateDecode >>\nstream\n/g;
  let m;
  while ((m = re.exec(s))) {
    const start = m.index + m[0].length;
    const ops = zlib.inflateSync(buf.subarray(start, start + Number(m[2]))).toString('latin1');
    const runs = [...ops.matchAll(/\/(F[12]) ([\d.]+) Tf [\d.]+ [\d.]+ Td <([0-9A-F]+)> Tj/g)].map((x) => ({ font: x[1], size: Number(x[2]), text: Buffer.from(x[3], 'hex').toString('latin1') }));
    pages.push({ runs, text: runs.map((r) => r.text).join(' ') });
  }
  const links = [...s.matchAll(/\/URI <([0-9A-F]+)>/g)].map((x) => Buffer.from(x[1], 'hex').toString('latin1'));
  return { pages, links, images: (s.match(/\/Subtype \/Image/g) || []).length };
}
// The cross-reference table points at each object.
function xrefOk(buf) {
  const s = buf.toString('latin1');
  const at = Number(s.match(/startxref\n(\d+)/)[1]);
  const rows = s.slice(at).split('\n').slice(2).filter((l) => / n $/.test(l));
  return rows.every((l, i) => s.slice(Number(l.slice(0, 10))).startsWith(`${i + 1} 0 obj`));
}

const JOB = {
  creator_name: 'Alex Example', creator_email: 'alex@example.com', videos_requested: 2, raw_footage: true, due_date: '2026-12-24',
  brief: { hooks: ['POV: you finally found a tee that doesn’t shrink'], dos: ['Film in natural light'], donts: ["Don't mention other brands"] },
  brief_sections: ['hooks', 'dos_donts'], mention_notes: 'The heavyweight cotton', avoid_notes: 'Pricing',
  include_references: true, reference_links: [{ url: 'https://www.instagram.com/reel/EXAMPLE123/', label: 'Pacing' }],
  include_brand_notes: false, brand_notes: 'Internal: margin is thin on this one',
  fee: 250, payment_status: 'unpaid', direction: 'PRIVATE AI INSTRUCTION do not share', internal_notes: 'secret internal note',
  address_line1: '12 Hidden St', suburb: 'Fitzroy',
  products: [{ style_code: 'TST1234567BK', product_name: 'HEAVY WEIGHT TEE', colour: 'BLACK', size: 'M', quantity: 1 }, { style_code: 'NOPE1', product_name: 'Relaxed hoodie', colour: 'Washed grey', size: 'L', quantity: 1 }],
};
const PNG = fs.readFileSync(path.join(__dirname, '../public/brand/apple-touch-icon.png'));

test('brief PDF: the creator preview\'s parts in order, the logo, clickable references, embedded photos and a tidy fallback; nothing private', async () => {
  const model = B.jobModel(JOB, { today: '2026-12-18' });
  const out = await briefPdf.render(model, { getPhoto: async (s) => (s === 'TST1234567BK' ? { type: 'image/png', bytes: PNG } : null) });
  assert.ok(out.pdf.subarray(0, 8).toString('latin1').startsWith('%PDF-1.4'));
  assert.ok(xrefOk(out.pdf), 'a well-formed file');
  const r = readPdf(out.pdf);
  const all = r.pages.map((p) => p.text).join(' ');
  for (const want of ["Alex's brief", '2 edited videos + raw footage · Due 24 Dec', 'Hooks', 'What to include', 'Things not to mention', "Do's & don'ts", 'Reference examples', 'Products', 'Heavy weight tee · Black · M · Qty 1', 'Image', 'unavailable', B.RAW_LINE]) {
    assert.ok(all.replace(/ +/g, ' ').includes(want.replace(/’/g, '\x92')), `has "${want}"`);
  }
  assert.ok(all.includes('doesn\x92t'), 'curly apostrophes kept');
  const order = ['Hooks', 'What to include', 'Things not to mention', "Do's & don'ts", 'Reference examples', 'Products'].map((h) => all.indexOf(h));
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'the same order as the preview');
  for (const no of ['250', 'unpaid', 'PRIVATE AI', 'secret internal', 'Hidden St', 'Fitzroy', 'margin', 'alex@example.com']) assert.ok(!all.includes(no), `leaves out "${no}"`);
  assert.deepEqual(r.links, ['https://www.instagram.com/reel/EXAMPLE123/'], 'the reference is a link');
  assert.equal(r.images, 2, 'the logo and the one usable photo, embedded');
  assert.deepEqual(out.photos, { shown: 1, unavailable: 1 });
  const again = await briefPdf.render(model, { getPhoto: async (s) => (s === 'TST1234567BK' ? { type: 'image/png', bytes: PNG } : null) });
  assert.ok(again.pdf.equals(out.pdf), 'the same brief gives the same file');
  assert.equal(briefPdf.fileName({ creatorName: 'Zoë O’Brien' }), "WNDRR brief - Zoe OBrien.pdf");
});

test('brief PDF: a heading never ends a page, and a point is never split across pages', async () => {
  const hooks = Array.from({ length: 70 }, (_, i) => `Hook number ${i + 1}: ${'a fairly long line of words that wraps onto a second line of the page '.repeat(i % 3 === 0 ? 2 : 1)}`);
  const model = B.jobModel({ ...JOB, brief: { ...JOB.brief, hooks }, mention_notes: Array.from({ length: 30 }, (_, i) => `Point ${i + 1}`).join('\n') }, { today: '2026-12-18' });
  const out = await briefPdf.render(model);
  const r = readPdf(out.pdf);
  assert.ok(r.pages.length >= 3);
  r.pages.slice(0, -1).forEach((p, i) => {
    const body = p.runs.filter((x) => !/^\d+ \/ \d+$/.test(x.text));
    const last = body[body.length - 1];
    assert.ok(!(last.font === 'F2' && last.size === 13), `page ${i + 1} doesn't end on a heading ("${last.text}")`);
  });
  assert.ok(r.pages.every((p, i) => p.text.includes(`${i + 1} / ${r.pages.length}`)), 'pages are numbered');
});

test('PDF pictures: JPEG kept as is, PNG decoded onto white, anything else unavailable', () => {
  const jpg = fs.readFileSync(path.join(__dirname, '../public/brand/wndrr-logo-original.jpg'));
  const j = pdf.photoImage('image/jpeg', jpg);
  assert.deepEqual([j.width, j.height, j.filter, j.colorSpace], [1080, 1080, '/DCTDecode', '/DeviceRGB']);
  const p = pdf.photoImage('image/png', PNG);
  assert.deepEqual([p.width, p.height, p.filter], [180, 180, '/FlateDecode']);
  assert.equal(pdf.photoImage('image/webp', Buffer.from('RIFF')), null);
  assert.equal(pdf.photoImage('image/jpeg', Buffer.from('not a jpeg')), null);
  const logo = pdf.inkImage(fs.readFileSync(path.join(__dirname, '../public/brand/wndrr-wordmark.png')));
  assert.deepEqual([logo.width, logo.height], [727, 241], 'the approved wordmark, at its own size');
  assert.equal(pdf.encode('Café — “quoted” • ✓').toString('latin1'), 'Caf\xe9 \x97 \x93quoted\x94 \x95 ');
});

// ---------- product photos ----------
test('product photos: the style\'s own catalogue photo (its colour), else the address saved for it; fetched without a referrer and kept', async () => {
  const fetched = [];
  const okImg = (type = 'image/jpeg') => ({ ok: true, headers: { get: (h) => (h === 'content-type' ? type : null) }, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer });
  const catalogue = new Map([['TST1234567BK', { imageUrl: 'https://cdn.example.com/tee-black.jpg' }], ['TST1234567WH', { imageUrl: 'https://cdn.example.com/tee-white.jpg' }], ['NOIMG1', { imageUrl: null }]]);
  const imgs = productImage.createImages({
    catalogue: async () => catalogue,
    storedUrl: async (s) => (s === 'NOIMG1' ? 'https://cdn.example.com/saved.png' : null),
    fetchImpl: async (url, opts) => { fetched.push({ url, opts }); return url.endsWith('.png') ? okImg('image/png') : okImg(); },
  });
  const a = await imgs.get(' tst1234567bk ');
  assert.deepEqual([a.type, a.source, a.bytes.length], ['image/jpeg', 'catalogue', 3]);
  assert.equal(fetched[0].url, 'https://cdn.example.com/tee-black.jpg', 'black, not the white one');
  assert.equal(fetched[0].opts.referrerPolicy, 'no-referrer');
  await imgs.get('TST1234567BK');
  assert.equal(fetched.length, 1, 'kept for an hour');
  assert.equal((await imgs.get('NOIMG1')).source, 'saved', 'an older product: the address saved with it');
  assert.equal(await imgs.get('UNKNOWN9'), null, 'no photo: "Image unavailable", never another product\'s');
  assert.equal(await imgs.get('../../etc'), null);
  assert.equal(fetched.length, 2);
  const html = productImage.createImages({ catalogue: async () => catalogue, fetchImpl: async () => okImg('text/html') });
  assert.equal(await html.get('TST1234567BK'), null, 'only pictures are served');
});

// ---------- the message, the address, the stored password ----------
test('email: one recipient, a plain note and the PDF attached; the mailbox password is stored sealed', () => {
  const msg = briefEmail.mimeMessage({ fromName: 'Lucy Olver', from: 'lucy@kohindustries.com', to: 'alex@example.com', subject: 'Your WNDRR content brief — Dec', intro: 'Hi Alex,\n\nAttached.', pdf: Buffer.from('%PDF-1.4 test'), pdfName: 'WNDRR brief - Alex Example.pdf', messageId: '<x@kohindustries.com>', date: new Date('2026-12-18T03:00:00Z') });
  assert.match(msg, /^From: "Lucy Olver" <lucy@kohindustries.com>\r\nTo: <alex@example.com>\r\nSubject: =\?UTF-8\?B\?/);
  assert.match(msg, /Date: Fri, 18 Dec 2026 03:00:00 \+0000/);
  assert.match(msg, /Content-Disposition: attachment; filename="WNDRR brief - Alex Example.pdf"/);
  assert.ok(msg.includes(Buffer.from('%PDF-1.4 test').toString('base64')));
  assert.ok(msg.includes(Buffer.from('Hi Alex,\n\nAttached.').toString('base64')));
  assert.equal(briefEmail.recipient(' alex@example.com '), 'alex@example.com');
  for (const bad of ['', 'alex', 'alex@example', 'a@b.com, c@d.com', 'a@b.com\r\nBcc: x@y.com', 'Alex <a@b.com>']) assert.throws(() => briefEmail.recipient(bad), (e) => e.status === 400 && e.field === 'to', bad);
  const env = { SESSION_SECRET: 'one' };
  const sealed = briefEmail.seal('my mailbox password', briefEmail.secretKey(env));
  assert.ok(!sealed.includes('my mailbox password'));
  assert.equal(briefEmail.open(sealed, briefEmail.secretKey(env)), 'my mailbox password');
  assert.throws(() => briefEmail.open(sealed, briefEmail.secretKey({ SESSION_SECRET: 'two' })), 'another key can\'t read it');
  assert.throws(() => briefEmail.secretKey({}), (e) => e.status === 503);
  const s = briefEmail.defaultSettings({});
  assert.deepEqual([s.smtp.host, s.smtp.port, s.smtp.secure, s.imap.port, s.domains], ['ventraip.email', 465, true, 993, ['kohindustries.com']]);
  assert.equal(briefEmail.defaultSettings({ UGC_MAIL_SMTP_HOST: 'mail.example.com', UGC_MAIL_TLS: 'off' }).smtp.secure, true, 'TLS can only be turned off for a server on this machine');
});

test('fingerprint: what the creator sees; the fee, payment, address and private notes don\'t change it', () => {
  const f = (j) => briefEmail.fingerprint(B.jobModel(j, { today: '2026-12-18' }));
  const base = f(JOB);
  assert.equal(f({ ...JOB, fee: 999, payment_status: 'paid', address_line1: 'Elsewhere', direction: 'other', brand_notes: 'changed but not shared' }), base);
  assert.notEqual(f({ ...JOB, mention_notes: 'Something new' }), base);
  assert.notEqual(f({ ...JOB, due_date: '2026-12-31' }), base);
  assert.notEqual(f({ ...JOB, products: JOB.products.slice(0, 1) }), base);
});
