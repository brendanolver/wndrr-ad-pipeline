'use strict';
// Preview & email (docs/ugc-module.md): a saved brief as ONE PDF (the approved Creator Guide with the creator's own pages in it, lib/ugc/creatorPdf.js),
// emailed to the creator from the signed-in person's OWN mailbox.
//
// The mailbox: the address the person signs in to the Pipeline with. Signing in to the Pipeline doesn't open a mailbox, so each person connects
// theirs once by entering that mailbox's own password. The mail server checks it before it is kept (encrypted, AES-256-GCM, never sent back to a
// browser), and mail goes out signed in as that mailbox, so From is always their real address: no shared sender, nobody else's account.
// The mail server is WNDRR's mail host (VentraIP, ventraip.email, SMTP 465 and IMAP 993, both TLS); UGC_MAIL_* settings can point elsewhere.
//
// Sending: the brief is saved first and the PDF is made from the saved brief. The page sends back the fingerprint of the brief it previewed and
// the PDF's checksum; if either no longer matches, nothing is sent and the page shows the refreshed attachment to review again. Opening the
// composer, previewing the PDF or copying the brief never marks it sent. Only a Send email press sends, once: each press has its own key, and a
// brief can't have a second email while one is unconfirmed. "accepted" means the mail server took the message (not that it reached the creator);
// only then is the brief marked sent. Every press is kept with the exact PDF, the guide version in it, the saved brief it came from, who, from,
// to and when. Sending says nothing about the creator accepting the collaboration: that is never recorded here.
const crypto = require('crypto');
const B = require('../../../public/ugcBrief');
const store = require('./store');
const jobLib = require('./job');
const creatorPdf = require('./creatorPdf');
const guides = require('./guide');
const { NICKNAMES } = require('../myAds');
const mailClient = require('./mailClient');

const { InputError } = store;
const SUBJECT = 'WNDRR | Your Creative Brief';
const NO_GUIDE = "The Creator Guide hasn't been added yet, so the brief can't be put together. An admin can add it from Creator Guide on the Briefs tab.";

function defaultSettings(env = process.env) {
  const host = env.UGC_MAIL_SMTP_HOST || 'ventraip.email';
  const loopback = ['127.0.0.1', 'localhost', '::1'].includes(host);
  return {
    smtp: { host, port: Number(env.UGC_MAIL_SMTP_PORT) || 465, secure: !(loopback && env.UGC_MAIL_TLS === 'off') },
    imap: { host: env.UGC_MAIL_IMAP_HOST || host, port: Number(env.UGC_MAIL_IMAP_PORT) || 993, secure: !(loopback && env.UGC_MAIL_TLS === 'off') },
    // Mailboxes on this mail server: a sign-in address elsewhere can't be connected here (its password would go to the wrong server).
    domains: String(env.UGC_MAIL_DOMAINS || 'kohindustries.com').split(',').map((d) => d.trim().toLowerCase()).filter(Boolean),
  };
}

// ---------- the stored mailbox password ----------
function secretKey(env = process.env) {
  if (env.UGC_MAILBOX_KEY) {
    const k = Buffer.from(env.UGC_MAILBOX_KEY, 'base64');
    if (k.length === 32) return k;
  }
  if (!env.SESSION_SECRET) throw new InputError("Email isn't set up on this server yet.", 503);
  return Buffer.from(crypto.hkdfSync('sha256', env.SESSION_SECRET, 'wndrr-ugc-mailbox', 'mailbox-password-v1', 32));
}
// Sealed to its owner (v2, v3.3.5): the person and their address are part of the seal, so a stored password copied onto somebody else's row can't be
// opened there. One kept before that (v1) still opens, and is sealed again the next time it is used.
const ownerOf = (user) => Buffer.from(`ugc-mailbox:${user.id}:${user.email}`, 'utf8');
function seal(text, key, user) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(ownerOf(user));
  const body = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return `v2:${Buffer.concat([iv, c.getAuthTag(), body]).toString('base64')}`;
}
const sealedToOwner = (sealed) => /^v2:/.test(String(sealed));
function open(sealed, key, user) {
  const raw = Buffer.from(String(sealed).replace(/^v[12]:/, ''), 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
  if (sealedToOwner(sealed)) d.setAAD(ownerOf(user));
  d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
}

// ---------- checks ----------
const EMAIL_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
function recipient(v) {
  const t = String(v == null ? '' : v).trim();
  if (!t) throw new InputError("Add the creator's email address.", 400, 'to');
  if (t.length > 254 || /[\r\n,;\s<>]/.test(t) || !EMAIL_RE.test(t) || !/\.[A-Za-z]{2,}$/.test(t)) throw new InputError("That isn't an email address. Check the To field (one address).", 400, 'to');
  return t;
}
function subjectOf(v) {
  const t = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  if (!t) throw new InputError('Add a subject.', 400, 'subject');
  if (t.length > 200) throw new InputError('Keep the subject under 200 characters.', 400, 'subject');
  return t;
}
function introOf(v) {
  const t = String(v == null ? '' : v).replace(/\r\n?/g, '\n').trim();
  if (t.length > 5000) throw new InputError('Keep the message under 5,000 characters.', 400, 'intro');
  return t;
}
const first = (name) => String(name || '').trim().split(/\s+/)[0] || '';
// How the sender signs off: the name the team uses for them (Sheridan is Shez), else their first name.
const signOff = (name) => { const n = first(name); return NICKNAMES[n.toLowerCase()] || n; };
// The drafted email. Everything in it can be edited before sending; the due date line is left out when there is no date.
function draftMessage({ creator, due, sender }) {
  return [
    `Hi ${first(creator) || 'there'},`,
    "We're excited to be working with you!",
    "I've attached your creative brief, which includes everything you need to know about the collaboration, along with our WNDRR content guidelines and inspiration.",
    due ? `Your content is due on ${due}.` : null,
    'If you have any questions, please let me know.',
    ['Thanks,', signOff(sender), 'WNDRR'].filter(Boolean).join('\n'),
  ].filter(Boolean).join('\n\n');
}

// What the creator sees, as a fingerprint: the same parts, words, products and due date give the same fingerprint.
// `guide` (its checksum, and its video links) is part of it, so a brief previewed with one Creator Guide is never sent with another.
const fingerprint = (model, guide = '') => crypto.createHash('sha256').update(JSON.stringify([B.creatorDoc(model), guide])).digest('hex');
const guideKey = (info) => (info.video_links && info.video_links.length ? `${info.sha256}+${JSON.stringify(info.video_links.map((v) => [v.image, v.url]))}` : info.sha256);
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

// The whole message (RFC 5322): a short note and the brief as a PDF attachment.
function mimeMessage({ fromName, from, to, subject, intro, pdf, pdfName, messageId, date }) {
  const boundary = `=_wndrr_${crypto.randomBytes(12).toString('hex')}`;
  const ascii = (s) => /^[\x20-\x7e]*$/.test(s);
  const word = (s) => (ascii(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`);
  const name = fromName ? (ascii(fromName) ? `"${fromName.replace(/["\\]/g, '\\$&')}"` : word(fromName)) : '';
  const b64 = (buf) => buf.toString('base64').replace(/.{76}/g, '$&\r\n');
  return [
    `From: ${name ? `${name} <${from}>` : from}`,
    `Reply-To: <${from}>`, // replies come back to the person who sent it
    `To: <${to}>`,
    `Subject: ${word(subject)}`,
    `Date: ${date.toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: ${messageId}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    b64(Buffer.from(intro || ' ', 'utf8')),
    `--${boundary}`,
    `Content-Type: application/pdf; name="${pdfName}"`,
    `Content-Disposition: attachment; filename="${pdfName}"`,
    'Content-Transfer-Encoding: base64',
    '',
    b64(pdf),
    `--${boundary}--`,
    '',
  ].join('\r\n');
}

function create({ mail = mailClient, settings = defaultSettings, env = process.env, now = () => new Date() } = {}) {
  const cfg = () => settings(env);
  const tries = new Map(); // user id -> [times]: wrong-password attempts
  const pdfs = new Map(); // `${briefId}:${fingerprint}` -> attachment (what was previewed is what is sent)

  // ---------- the person's mailbox ----------
  function domainOk(email) {
    const d = String(email || '').split('@')[1];
    return Boolean(d) && cfg().domains.includes(d.toLowerCase());
  }
  async function mailboxRow(db, userId) {
    return (await db.query('SELECT * FROM ugc_mailboxes WHERE user_id = $1', [userId])).rows[0] || null;
  }
  async function status(db, user) {
    const row = await mailboxRow(db, user.id);
    const ok = domainOk(user.email);
    return {
      email: user.email, name: user.name, connected: Boolean(row && row.email === user.email), can_connect: ok,
      connected_at: row ? row.connected_at : null, last_used_at: row ? row.last_used_at : null, problem: row ? row.last_error || null : null,
      server: cfg().smtp.host, why_not: ok ? null : `Briefs are sent from the address you sign in with, ${user.email}, and only ${cfg().domains.map((d) => `@${d}`).join(', ')} mailboxes are on WNDRR's mail server.`,
    };
  }
  async function connect(db, user, password) {
    if (!domainOk(user.email)) throw new InputError((await status(db, user)).why_not, 400);
    const pass = String(password == null ? '' : password);
    if (!pass || pass.length > 512) throw new InputError('Enter your mailbox password.', 400, 'password');
    const recent = (tries.get(user.id) || []).filter((t) => Date.now() - t < 15 * 60 * 1000);
    if (recent.length >= 5) throw new InputError('Too many tries. Wait 15 minutes, then try again.', 429);
    const key = secretKey(env);
    const { smtp } = cfg();
    try {
      await mail.verify({ host: smtp.host, port: smtp.port, secure: smtp.secure, user: user.email, pass });
    } catch (e) {
      if (e && e.code === 'auth') { recent.push(Date.now()); tries.set(user.id, recent); }
      throw new InputError(e && e.code === 'auth' ? `The mail server didn't accept that password for ${user.email}. Use the password for your email account (not the Pipeline's).` : `Couldn't check your mailbox just now: ${e.message}`, e && e.code === 'auth' ? 400 : 502, 'password');
    }
    tries.delete(user.id);
    await db.query(
      `INSERT INTO ugc_mailboxes (user_id, email, secret, smtp_host, smtp_port, connected_at, last_error) VALUES ($1, $2, $3, $4, $5, now(), NULL)
       ON CONFLICT (user_id) DO UPDATE SET email = EXCLUDED.email, secret = EXCLUDED.secret, smtp_host = EXCLUDED.smtp_host, smtp_port = EXCLUDED.smtp_port, connected_at = now(), last_error = NULL`,
      [user.id, user.email, seal(pass, key, user), smtp.host, smtp.port]);
    return status(db, user);
  }
  async function disconnect(db, user) {
    await db.query('DELETE FROM ugc_mailboxes WHERE user_id = $1', [user.id]);
    return status(db, user);
  }
  async function credentials(db, user) {
    const row = await mailboxRow(db, user.id);
    if (!row || row.email !== user.email) throw new InputError('Connect your email first: briefs are sent from your own mailbox.', 409, 'mailbox');
    try {
      const key = secretKey(env);
      const pass = open(row.secret, key, user);
      // sealed again to its owner; if that write fails the password still opened, and the next send tries again
      if (!sealedToOwner(row.secret)) await db.query('UPDATE ugc_mailboxes SET secret = $2 WHERE user_id = $1 AND secret = $3', [user.id, seal(pass, key, user), row.secret]).catch((err) => console.error('UGC mailbox: sealing it again failed:', err.message));
      return { user: row.email, pass };
    } catch (e) {
      await db.query('UPDATE ugc_mailboxes SET last_error = $2 WHERE user_id = $1', [user.id, 'The saved connection can no longer be read. Connect your email again.']);
      throw new InputError('Your email connection needs to be made again. Connect your email, then send.', 409, 'mailbox');
    }
  }

  // ---------- the attachment ----------
  async function attachment(db, briefId, job) {
    // Always the new form, even for a brief first sent before it (v3.3.1).
    const model = { ...B.jobModel(job, { today: jobLib.melbourneToday(now()) }), guided: true };
    const info = await guides.currentInfo(db);
    if (!info) throw new InputError(NO_GUIDE, 409, 'guide');
    const fp = fingerprint(model, guideKey(info));
    const k = `${briefId}:${fp}`;
    const hit = pdfs.get(k);
    if (hit && Date.now() - hit.at < 30 * 60 * 1000) return hit;
    const guide = await guides.byVersion(db, info.version);
    const out = await creatorPdf.render({ guide: guide.pdf, videos: info.video_links, doc: B.creatorDoc(model) });
    const att = {
      at: Date.now(), model, fingerprint: fp, pdf: out.pdf, pages: out.pages, personal: out.personal, sha256: sha256(out.pdf), name: creatorPdf.fileName(model.creatorName),
      bytes: out.pdf.length, guide: { id: guide.id, version: guide.version, name: guide.file_name },
    };
    pdfs.set(k, att);
    while (pdfs.size > 6) pdfs.delete(pdfs.keys().next().value);
    return att;
  }
  const attachmentInfo = (a) => ({ name: a.name, pages: a.pages, personal: a.personal, bytes: a.bytes, sha256: a.sha256, fingerprint: a.fingerprint, guide_version: a.guide.version });

  // A send that never finished (the server stopped mid-send) is treated as unsure after 10 minutes.
  const settle = (db, briefId) => db.query(
    "UPDATE ugc_brief_emails SET status = 'unsure', error = COALESCE(error, 'The send didn''t finish, so it isn''t known whether it went.') WHERE brief_id = $1 AND status = 'sending' AND created_at < now() - interval '10 minutes'", [briefId]);

  async function loadBrief(db, briefId) {
    const job = await store.getBrief(db, briefId);
    if (job.deleted_at) throw new InputError('This brief is deleted. Restore it from Deleted briefs first.', 409);
    return job;
  }
  async function creatorEmail(db, job) {
    const r = (await db.query('SELECT email FROM ugc_creators WHERE id = $1', [job.creator_id])).rows[0];
    return r && r.email ? String(r.email).trim() : '';
  }

  // What the composer opens with: the saved brief's PDF, the creator's saved email, the default subject and note, and the person's mailbox.
  async function prepare(db, briefId, user) {
    await settle(db, briefId);
    const job = await loadBrief(db, briefId);
    const att = await attachment(db, briefId, job);
    const open = (await db.query("SELECT id, status, to_email, created_at, error FROM ugc_brief_emails WHERE brief_id = $1 AND status IN ('sending', 'unsure') LIMIT 1", [briefId])).rows[0] || null;
    const to = await creatorEmail(db, job);
    return {
      mailbox: await status(db, user),
      to, subject: SUBJECT,
      intro: draftMessage({ creator: job.creator_name, due: B.longDay(job.due_date), sender: user.name }),
      attachment: attachmentInfo(att),
      sendable: B.hasSpecifics(att.model),
      open,
    };
  }

  // The PDF for a fingerprint (the composer's Preview PDF): only the saved brief's current PDF is served.
  async function previewPdf(db, briefId) {
    const job = await loadBrief(db, briefId);
    return attachment(db, briefId, job);
  }

  async function record(db, id) {
    return (await db.query(
      `SELECT e.id, e.brief_id, e.status, e.from_email, e.to_email, e.subject, e.created_at, e.accepted_at, e.pdf_name, e.pdf_sha256, octet_length(e.pdf) AS pdf_bytes,
              e.guide_version, e.pdf_pages, e.saved_to_sent, e.error, e.provider_response, e.resolved_at, u.name AS sent_by_name, r.name AS resolved_by_name
         FROM ugc_brief_emails e LEFT JOIN users u ON u.id = e.sent_by_user_id LEFT JOIN users r ON r.id = e.resolved_by_user_id WHERE e.id = $1`, [id])).rows[0];
  }

  async function markSent(db, job, userId, message) {
    await db.query('UPDATE ugc_briefs SET brief_sent_at = now(), brief_sent_by_user_id = $2, brief_format = 2, updated_at = now() WHERE id = $1', [job.id, userId || null]);
    await store.logEvent(db, { briefId: job.id, creatorId: job.creator_id, kind: 'brief_emailed', message, userId });
    await store.advanceStatus(db, job.id, 'briefed', userId);
  }

  // Send email. body: { to, subject, intro, fingerprint, pdf_sha256, send_key }. Returns { email, brief } (or { changed } when the brief moved on).
  async function send(db, briefId, user, body = {}) {
    const key = String(body.send_key || '');
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(key)) throw new InputError('Reload the page and try again.', 400);
    const again = (await db.query('SELECT id, brief_id FROM ugc_brief_emails WHERE send_key = $1', [key])).rows[0];
    if (again) {
      if (again.brief_id !== briefId) throw new InputError('Reload the page and try again.', 409);
      return { email: await record(db, again.id), brief: await store.getBrief(db, briefId), repeated: true };
    }
    const to = recipient(body.to);
    const subject = subjectOf(body.subject);
    const intro = introOf(body.intro);
    const login = await credentials(db, user);
    await settle(db, briefId);
    const job = await loadBrief(db, briefId);
    const att = await attachment(db, briefId, job);
    if (!B.hasSpecifics(att.model)) throw new InputError('There is nothing in this brief to send yet. Add the content direction, then save.', 409);
    if (body.fingerprint !== att.fingerprint || (body.pdf_sha256 && body.pdf_sha256 !== att.sha256)) {
      return { changed: true, attachment: attachmentInfo(att) };
    }
    const domain = user.email.split('@')[1];
    const messageId = `<${crypto.randomUUID()}@${domain}>`;
    const message = mimeMessage({ fromName: user.name, from: user.email, to, subject, intro, pdf: att.pdf, pdfName: att.name, messageId, date: now() });
    let id;
    try {
      id = (await db.query(
        `INSERT INTO ugc_brief_emails (brief_id, send_key, status, sent_by_user_id, from_email, to_email, subject, intro, brief_fingerprint, brief_snapshot, pdf, pdf_sha256, pdf_name, message_id, guide_id, guide_version, pdf_pages)
         VALUES ($1, $2, 'sending', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) RETURNING id`,
        [briefId, key, user.id, user.email, to, subject, intro, att.fingerprint, JSON.stringify({ ...B.build(att.model), doc: B.creatorDoc(att.model) }), att.pdf, att.sha256, att.name, messageId, att.guide.id, att.guide.version, att.pages])).rows[0].id;
    } catch (e) {
      if (e.code === '23505' && /open/.test(e.constraint || '')) throw new InputError("An earlier email of this brief isn't confirmed yet. Check whether it was sent before sending again.", 409);
      if (e.code === '23505') return send(db, briefId, user, body);
      throw e;
    }
    const { smtp, imap } = cfg();
    const res = await mail.send({ host: smtp.host, port: smtp.port, secure: smtp.secure, user: login.user, pass: login.pass, from: user.email, to, message });
    if (res.outcome === 'accepted') {
      await db.query("UPDATE ugc_brief_emails SET status = 'accepted', accepted_at = now(), provider_response = $2 WHERE id = $1", [id, String(res.reply || '').slice(0, 500)]);
      await markSent(db, job, user.id, `Brief emailed to ${to} from ${user.email}, with the PDF (Creator Guide version ${att.guide.version}). The mail server accepted it (delivery isn't confirmed).`);
      const copy = await mail.saveToSent({ host: imap.host, port: imap.port, secure: imap.secure, user: login.user, pass: login.pass, message }).catch((e) => ({ saved: false, error: e.message }));
      await db.query('UPDATE ugc_brief_emails SET saved_to_sent = $2 WHERE id = $1', [id, Boolean(copy && copy.saved)]);
      await db.query('UPDATE ugc_mailboxes SET last_used_at = now(), last_error = NULL WHERE user_id = $1', [user.id]);
    } else {
      await db.query('UPDATE ugc_brief_emails SET status = $2, error = $3 WHERE id = $1', [id, res.outcome === 'unsure' ? 'unsure' : 'failed', String(res.error || 'Not sent.').slice(0, 1000)]);
      if (res.code === 'auth') await db.query('UPDATE ugc_mailboxes SET last_error = $2 WHERE user_id = $1', [user.id, "The mail server no longer accepts the saved password. Connect your email again."]);
    }
    return { email: await record(db, id), brief: await store.getBrief(db, briefId) };
  }

  // After an unsure send, a person checks their Sent folder (or with the creator) and says what happened. Only then can it be sent again.
  async function resolve(db, briefId, emailId, user, sent) {
    const row = (await db.query('SELECT * FROM ugc_brief_emails WHERE id = $1 AND brief_id = $2', [emailId, briefId])).rows[0];
    if (!row) throw new InputError('Not found.', 404);
    if (row.status !== 'unsure') throw new InputError('This email is already settled.', 409);
    const job = await loadBrief(db, briefId);
    if (sent) {
      await db.query("UPDATE ugc_brief_emails SET status = 'confirmed', resolved_by_user_id = $2, resolved_at = now() WHERE id = $1", [emailId, user.id]);
      await markSent(db, job, user.id, `Brief email to ${row.to_email} confirmed as sent by ${user.name} after checking (the mail server's answer was lost).`);
    } else {
      await db.query("UPDATE ugc_brief_emails SET status = 'not_sent', resolved_by_user_id = $2, resolved_at = now() WHERE id = $1", [emailId, user.id]);
      await store.logEvent(db, { briefId, creatorId: job.creator_id, kind: 'brief_email', message: `Brief email to ${row.to_email} confirmed as not sent by ${user.name}. It can be sent again.`, userId: user.id });
    }
    return { email: await record(db, emailId), brief: await store.getBrief(db, briefId) };
  }

  // The exact PDF an email carried.
  async function sentPdf(db, briefId, emailId) {
    const r = (await db.query('SELECT pdf, pdf_name FROM ugc_brief_emails WHERE id = $1 AND brief_id = $2', [emailId, briefId])).rows[0];
    if (!r) throw new InputError('Not found.', 404);
    return { pdf: r.pdf, name: r.pdf_name };
  }

  // One sent email as it went: who, to, when, the subject and the whole message. The PDF is opened on its own (sentPdf).
  async function sentEmail(db, briefId, emailId) {
    const row = await record(db, emailId);
    if (!row || row.brief_id !== briefId) throw new InputError('Not found.', 404);
    const more = (await db.query('SELECT e.intro, c.id AS creator_id, c.name AS creator_name FROM ugc_brief_emails e JOIN ugc_briefs b ON b.id = e.brief_id JOIN ugc_creators c ON c.id = b.creator_id WHERE e.id = $1', [emailId])).rows[0];
    return { ...row, ...more };
  }

  return { status, connect, disconnect, prepare, previewPdf, send, resolve, sentPdf, sentEmail };
}

let shared = null;
const service = () => { if (!shared) shared = create(); return shared; };

module.exports = { create, service, defaultSettings, mimeMessage, fingerprint, draftMessage, signOff, SUBJECT, recipient, seal, open, secretKey };
