'use strict';
// A small mail client for Email brief (lib/ugc/briefEmail.js): sends one message through a person's own mailbox over SMTP (implicit TLS, signed in
// as that mailbox), and files a copy in that mailbox's Sent folder over IMAP. Built on Node's tls module; no new dependency.
//
// What a send's outcome means, so a brief is never marked sent wrongly and never sent twice by accident:
//   accepted  the mail server replied 250 to the finished message: it took it for delivery (delivery to the creator itself isn't confirmed)
//   failed    it certainly wasn't sent: something failed before the message was handed over, or the server refused it
//   unsure    the whole message was handed over but no reply came (a dropped connection or a timeout): it may or may not have gone
const net = require('net');
const tls = require('tls');

class MailError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code; // auth | recipient | sender | network | protocol | refused
  }
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);

// A socket that reads whole lines. secure=false is only for a test server on this machine.
function open({ host, port, secure = true, timeoutMs = 20000 }) {
  if (!secure && !LOOPBACK.has(host)) return Promise.reject(new MailError('Mail is only sent over an encrypted connection.', 'network'));
  return new Promise((resolve, reject) => {
    const socket = secure ? tls.connect({ host, port, servername: net.isIP(host) ? undefined : host, minVersion: 'TLSv1.2' }) : net.connect({ host, port });
    let buf = '';
    const lines = [];
    let waiter = null;
    let closed = null;
    const wake = () => { if (waiter) { const w = waiter; waiter = null; w(); } };
    socket.setEncoding('latin1');
    socket.setTimeout(timeoutMs, () => { closed = closed || new MailError('The mail server stopped answering.', 'network'); socket.destroy(); wake(); });
    socket.on('data', (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) { lines.push(buf.slice(0, i)); buf = buf.slice(i + 2); }
      wake();
    });
    socket.on('error', (e) => { closed = closed || new MailError(`Couldn't reach the mail server (${e.code || e.message}).`, 'network'); wake(); });
    socket.on('close', () => { closed = closed || new MailError('The mail server closed the connection.', 'network'); wake(); });
    const ready = secure ? 'secureConnect' : 'connect';
    socket.once(ready, () => resolve({
      async line() {
        for (;;) {
          if (lines.length) return lines.shift();
          if (closed) throw closed;
          await new Promise((r) => { waiter = r; });
        }
      },
      write(data) {
        if (closed) throw closed;
        socket.write(data);
      },
      close() { try { socket.end(); } catch (e) { /* already closed */ } socket.destroy(); },
    }));
    socket.once('error', (e) => reject(new MailError(`Couldn't reach the mail server (${e.code || e.message}).`, 'network')));
  });
}

// ---------- SMTP ----------
async function reply(c) {
  const out = [];
  for (;;) {
    const l = await c.line();
    out.push(l.slice(4));
    if (!/^\d{3}-/.test(l)) return { code: Number(l.slice(0, 3)) || 0, text: out.join(' ').trim() };
  }
}
async function expect(c, cmd, ok, fail) {
  if (cmd != null) c.write(`${cmd}\r\n`);
  const r = await reply(c);
  if (!ok.includes(r.code)) throw new MailError(fail(r), r.code >= 500 && r.code < 600 && /auth/i.test(String(cmd)) ? 'auth' : 'refused');
  return r;
}
const plainAuth = (user, pass) => Buffer.from(`\u0000${user}\u0000${pass}`, 'utf8').toString('base64');

async function signIn(c, { user, pass, helo }) {
  await expect(c, null, [220], (r) => `The mail server didn't greet us (${r.code}).`);
  await expect(c, `EHLO ${helo}`, [250], (r) => `The mail server refused the greeting (${r.code}).`);
  c.write(`AUTH PLAIN ${plainAuth(user, pass)}\r\n`);
  const r = await reply(c);
  if (r.code !== 235) throw new MailError(r.code === 535 || r.code === 534 || r.code === 530 ? "The mail server didn't accept that email address and password." : `The mail server refused the sign-in (${r.code} ${r.text}).`, r.code >= 500 ? 'auth' : 'refused');
}

// Signs in and out: checks a mailbox password before it is kept.
async function verify({ host, port, secure, user, pass, helo = 'pipeline.wndrr.local', timeoutMs }) {
  const c = await open({ host, port, secure, timeoutMs });
  try {
    await signIn(c, { user, pass, helo });
    try { c.write('QUIT\r\n'); } catch (e) { /* closing anyway */ }
    return true;
  } finally { c.close(); }
}

// Sends one message (raw RFC 5322 text, CRLF line ends). Returns { outcome, reply, error }.
async function send({ host, port, secure, user, pass, from, to, message, helo = 'pipeline.wndrr.local', timeoutMs }) {
  let handedOver = false;
  let c;
  try {
    c = await open({ host, port, secure, timeoutMs });
    await signIn(c, { user, pass, helo });
    await expect(c, `MAIL FROM:<${from}>`, [250], (r) => `The mail server refused the sender address (${r.code} ${r.text}).`);
    c.write(`RCPT TO:<${to}>\r\n`);
    const rcpt = await reply(c);
    if (rcpt.code !== 250 && rcpt.code !== 251) throw new MailError(`The mail server refused the recipient address (${rcpt.code} ${rcpt.text}).`, 'recipient');
    await expect(c, 'DATA', [354], (r) => `The mail server refused the message (${r.code} ${r.text}).`);
    const body = String(message).replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..');
    c.write(`${body}${body.endsWith('\r\n') ? '' : '\r\n'}.\r\n`);
    handedOver = true;
    const done = await reply(c);
    try { c.write('QUIT\r\n'); } catch (e) { /* closing anyway */ }
    if (done.code === 250) return { outcome: 'accepted', reply: `${done.code} ${done.text}`.trim() };
    return { outcome: 'failed', error: `The mail server refused the message (${done.code} ${done.text}).` };
  } catch (e) {
    const msg = e instanceof MailError ? e.message : `Sending failed (${e.message}).`;
    if (handedOver) return { outcome: 'unsure', error: `${msg} The whole message had been handed over, so it may have been sent.` };
    return { outcome: 'failed', error: msg, code: e.code || null };
  } finally {
    if (c) c.close();
  }
}

// ---------- IMAP: a copy in the Sent folder ----------
const quote = (s) => `"${String(s).replace(/[\\"]/g, '\\$&')}"`;
async function tagged(c, tag) {
  const untagged = [];
  for (;;) {
    const l = await c.line();
    if (l.startsWith(`${tag} `)) return { ok: /^\S+ OK/i.test(l), line: l, untagged };
    untagged.push(l);
  }
}
// The Sent folder: the one marked \Sent, else one named like it.
function sentFolder(lines) {
  const parsed = lines.map((l) => {
    const m = l.match(/^\* LIST \(([^)]*)\) (?:"(?:[^"\\]|\\.)*"|NIL) (.+)$/i);
    if (!m) return null;
    let name = m[2].trim();
    if (name.startsWith('"')) name = name.slice(1, -1).replace(/\\(.)/g, '$1');
    return { flags: m[1], name };
  }).filter(Boolean);
  const marked = parsed.find((f) => /\\Sent\b/i.test(f.flags));
  if (marked) return marked.name;
  const named = parsed.find((f) => /^(INBOX[./])?Sent( Items| Messages| Mail)?$/i.test(f.name));
  return named ? named.name : null;
}
async function saveToSent({ host, port, secure, user, pass, message, timeoutMs }) {
  let c;
  try {
    c = await open({ host, port, secure, timeoutMs });
    const hello = await c.line();
    if (!/^\* OK/i.test(hello)) return { saved: false, error: "The mailbox didn't greet us." };
    c.write('a1 AUTHENTICATE PLAIN\r\n');
    const cont = await c.line();
    if (!cont.startsWith('+')) return { saved: false, error: "The mailbox didn't accept the sign-in." };
    c.write(`${plainAuth(user, pass)}\r\n`);
    if (!(await tagged(c, 'a1')).ok) return { saved: false, error: "The mailbox didn't accept the sign-in." };
    c.write('a2 LIST "" "*"\r\n');
    const list = await tagged(c, 'a2');
    const folder = list.ok ? sentFolder(list.untagged) : null;
    if (!folder) return { saved: false, error: 'No Sent folder was found.' };
    const bytes = Buffer.byteLength(message, 'utf8');
    c.write(`a3 APPEND ${quote(folder)} (\\Seen) {${bytes}}\r\n`);
    const go = await c.line();
    if (!go.startsWith('+')) return { saved: false, error: 'The mailbox refused the copy.' };
    c.write(`${message}\r\n`);
    const done = await tagged(c, 'a3');
    try { c.write('a4 LOGOUT\r\n'); } catch (e) { /* closing anyway */ }
    return done.ok ? { saved: true, folder } : { saved: false, error: 'The mailbox refused the copy.' };
  } catch (e) {
    return { saved: false, error: e.message };
  } finally {
    if (c) c.close();
  }
}

module.exports = { MailError, verify, send, saveToSent, sentFolder };
