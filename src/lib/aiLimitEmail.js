// v2.5.1: an email when the AI video maker meets a new limitation, or one that was resolved comes back (a regression).
// Sent through Resend (WNDRR's other apps already send with it), with plain fetch: RESEND_API_KEY, and AI_LIMIT_EMAIL_FROM (else
// RESEND_FROM_EMAIL) for who it's from. On or off and who gets it: Settings › Creative Playbook (planning_settings).
//
// Each email is one row in ai_limitation_emails, queued in the same transaction that records the limitation (lib/aiLimitations.js), so a
// limitation seen again never queues another. sendDue() claims a row before sending (status 'sending'), and Resend gets the row's own
// Idempotency-Key, so a retry after a crash or a timeout can't send it twice. A failure is logged on the row and tried again later
// (1, 5, 15, 60, 180 minutes), up to MAX_ATTEMPTS. Turned off, or nobody to send to: the row is marked skipped (never sent later).
const MAX_ATTEMPTS = 6;
const BACKOFF_MINUTES = [1, 5, 15, 60, 180];
const STALE_SENDING_MINUTES = 10;
const SUBJECT_NEW = 'WNDRR Pipeline — New AI Limitation Identified';
const SUBJECT_REGRESSION = 'WNDRR Pipeline — Regression: Resolved AI Limitation Is Back';
const DEFAULT_FROM = 'WNDRR Pipeline <notifications@kohindustries.com>';
const DEFAULT_APP_URL = 'https://wndrr-ad-pipeline-production.up.railway.app';
const TIME_ZONE = 'Australia/Melbourne';
const MAX_RECIPIENTS = 5;

const oneLine = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// "a@x.com, b@y.com" -> ['a@x.com', 'b@y.com'], or null when any of them isn't an email address
const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
function recipientsOf(text) {
  const list = String(text || '').split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean);
  if (!list.length) return [];
  if (list.length > MAX_RECIPIENTS || !list.every((e) => EMAIL.test(e))) return null;
  return [...new Set(list.map((e) => e.toLowerCase()))];
}

const appUrl = (env = process.env) => {
  const own = oneLine(env.APP_PUBLIC_URL).replace(/\/+$/, '');
  if (own) return /^https?:\/\//.test(own) ? own : `https://${own}`;
  const railway = oneLine(env.RAILWAY_PUBLIC_DOMAIN);
  return railway ? `https://${railway}` : DEFAULT_APP_URL;
};
const linkTo = (limitationId, env) => `${appUrl(env)}/#settings/creative-playbook/limitation-${limitationId}`;
const fromOf = (env = process.env) => oneLine(env.AI_LIMIT_EMAIL_FROM) || oneLine(env.RESEND_FROM_EMAIL) || DEFAULT_FROM;
const when = (d) => (d ? new Date(d).toLocaleString('en-AU', { timeZone: TIME_ZONE, day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');

async function settings(db) {
  const s = (await db.query('SELECT ai_limit_emails_enabled AS enabled, ai_limit_email_to AS "to" FROM planning_settings WHERE id = 1')).rows[0] || {};
  return { enabled: s.enabled !== false, to: s.to || '' };
}

// Called inside the recording transaction (client). Same limitation + request + kind = the same email: never queued twice.
async function queue(client, { limitationId, requestId, kind }) {
  await client.query(
    `INSERT INTO ai_limitation_emails (limitation_id, request_id, kind) VALUES ($1, $2, $3) ON CONFLICT (limitation_id, kind, request_id) DO NOTHING`,
    [limitationId, requestId, kind]);
}

// ---------- The email ----------
// l: the limitation (+ resolved_by name), r: the request that brought it (new) or brought it back (regression)
function compose({ kind, l, r, link }) {
  const regression = kind === 'regression';
  const subject = regression ? SUBJECT_REGRESSION : SUBJECT_NEW;
  const productLine = [r.product_name, r.drop_name && !String(r.product_name || '').includes(r.drop_name) ? `drop: ${r.drop_name}` : null].filter(Boolean).join(' · ');
  const rows = [
    ['Limitation', l.summary],
    ['What was requested', r.asked || r.feedback],
    ["Why the AI couldn't do it", r.why],
    ['Concept', r.concept_name],
    ['Product and drop', productLine],
    ['Submitted by', r.requested_by],
    ['When', when(r.seen_at)],
    ...(regression ? [
      ['Resolved before', [when(l.resolved_at), l.resolved_by ? `by ${l.resolved_by}` : null].filter(Boolean).join(' ')],
      ['Resolution note', l.resolution_note],
    ] : []),
  ].filter(([, v]) => oneLine(v));
  const intro = regression
    ? 'A limitation that was marked resolved has come back: the AI video maker couldn\'t do it again. It has been reopened.'
    : 'The AI video maker met something it can\'t do yet. It has been added to What the AI couldn\'t do.';
  const text = [intro, '', ...rows.map(([k, v]) => `${k}: ${oneLine(v)}`), '', `Open it: ${link}`].join('\n');
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f6f6f4;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#1c1c1c;">
<div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e4e4e0;border-radius:10px;padding:24px;">
<div style="font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:${regression ? '#b42318' : '#6b6b66'};font-weight:700;margin-bottom:6px;">${regression ? 'Regression' : 'New AI limitation'}</div>
<h1 style="font-size:18px;line-height:1.35;margin:0 0 12px;">${esc(l.summary)}</h1>
<p style="font-size:14px;line-height:1.5;margin:0 0 16px;color:#3d3d3a;">${esc(intro)}</p>
<table role="presentation" style="width:100%;border-collapse:collapse;font-size:14px;line-height:1.45;">
${rows.slice(1).map(([k, v]) => `<tr><td style="padding:7px 12px 7px 0;vertical-align:top;color:#6b6b66;white-space:nowrap;border-top:1px solid #eeeeea;">${esc(k)}</td><td style="padding:7px 0;vertical-align:top;border-top:1px solid #eeeeea;">${esc(oneLine(v))}</td></tr>`).join('\n')}
</table>
<p style="margin:20px 0 0;"><a href="${esc(link)}" style="display:inline-block;background:#1c1c1c;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:10px 16px;border-radius:8px;">Open in WNDRR Pipeline</a></p>
<p style="font-size:12px;color:#8a8a85;margin:18px 0 0;">Settings › Creative Playbook › What the AI couldn't do. You get these because you're set as the recipient there.</p>
</div></body></html>`;
  return { subject, text, html };
}

// One send through Resend. Returns { id } or throws with a readable message (err.permanent when trying again won't help).
async function sendWithResend({ to, subject, html, text, idempotencyKey, env = process.env, fetchImpl = fetch }) {
  const key = oneLine(env.RESEND_API_KEY);
  if (!key) throw Object.assign(new Error('RESEND_API_KEY is not set on the app, so emails can\'t be sent.'), { permanent: false });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  let res;
  try {
    res = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      signal: controller.signal,
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) },
      body: JSON.stringify({ from: fromOf(env), to, subject, html, text }),
    });
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? 'Resend took too long to answer.' : `Couldn't reach Resend: ${e.message}`);
  } finally {
    clearTimeout(timer);
  }
  let body = null;
  try { body = await res.json(); } catch (e) { /* no body */ }
  if (!res.ok) {
    const msg = oneLine(body && (body.message || body.error)) || `HTTP ${res.status}`;
    throw Object.assign(new Error(`Resend said: ${msg}`), { status: res.status });
  }
  return { id: body && body.id ? String(body.id) : null };
}

async function emailData(db, row) {
  const l = (await db.query(
    `SELECT l.id, l.summary, l.kind, l.status, l.resolved_at, l.resolution_note, u.name AS resolved_by
       FROM ai_limitations l LEFT JOIN users u ON u.id = l.resolved_by_user_id WHERE l.id = $1`, [row.limitation_id])).rows[0];
  const r = (await db.query('SELECT * FROM ai_limitation_requests WHERE id = $1', [row.request_id])).rows[0];
  // For a regression, the resolve before it came back (the limitation itself is open again now)
  if (l && row.kind === 'regression') {
    const h = (await db.query(
      `SELECT h.at, h.note, u.name AS by FROM ai_limitation_history h LEFT JOIN users u ON u.id = h.user_id
        WHERE h.limitation_id = $1 AND h.action = 'resolved' ORDER BY h.at DESC, h.id DESC LIMIT 1`, [l.id])).rows[0];
    if (h) Object.assign(l, { resolved_at: h.at, resolution_note: h.note, resolved_by: h.by });
  }
  return { l, r };
}

// Every email that's due: claimed, sent, and marked sent / failed (tried again later) / skipped.
async function sendDue(db, { log = () => {}, fetchImpl = fetch, env = process.env } = {}) {
  await db.query(
    `UPDATE ai_limitation_emails SET status = 'pending', updated_at = now()
      WHERE status = 'sending' AND updated_at < now() - interval '${STALE_SENDING_MINUTES} minutes'`);
  const due = (await db.query(
    `SELECT * FROM ai_limitation_emails WHERE status IN ('pending', 'failed') AND attempts < $1 AND next_try_at <= now() ORDER BY id LIMIT 20`,
    [MAX_ATTEMPTS])).rows;
  if (!due.length) return { sent: 0, failed: 0, skipped: 0 };
  const s = await settings(db);
  const to = recipientsOf(s.to);
  const out = { sent: 0, failed: 0, skipped: 0 };
  for (const row of due) {
    const claimed = (await db.query(
      `UPDATE ai_limitation_emails SET status = 'sending', attempts = attempts + 1, updated_at = now()
        WHERE id = $1 AND status IN ('pending', 'failed') RETURNING attempts`, [row.id])).rows[0];
    if (!claimed) continue; // someone else has it
    const skip = !s.enabled ? 'Emails were turned off' : !to || !to.length ? 'No recipient set in Settings' : null;
    if (skip) {
      await db.query(`UPDATE ai_limitation_emails SET status = 'skipped', last_error = $2, updated_at = now() WHERE id = $1`, [row.id, skip]);
      out.skipped += 1;
      continue;
    }
    try {
      const { l, r } = await emailData(db, row);
      if (!l || !r) throw Object.assign(new Error('The limitation is no longer there.'), { permanent: true });
      const mail = compose({ kind: row.kind, l, r, link: linkTo(l.id, env) });
      const sent = await sendWithResend({ to, ...mail, idempotencyKey: `wndrr-ai-limitation-email-${row.id}`, env, fetchImpl });
      await db.query(
        `UPDATE ai_limitation_emails SET status = 'sent', sent_at = now(), recipient = $2, provider_id = $3, last_error = NULL, updated_at = now() WHERE id = $1`,
        [row.id, to.join(', '), sent.id]);
      out.sent += 1;
      log(`AI limitation email ${row.id} (${row.kind}, limitation ${row.limitation_id}) sent to ${to.length} recipient(s)`);
    } catch (err) {
      const last = err.permanent || claimed.attempts >= MAX_ATTEMPTS;
      const wait = BACKOFF_MINUTES[Math.min(claimed.attempts - 1, BACKOFF_MINUTES.length - 1)];
      await db.query(
        `UPDATE ai_limitation_emails SET status = 'failed', last_error = $2, next_try_at = now() + make_interval(mins => $3::int),
                attempts = CASE WHEN $4 THEN $5 ELSE attempts END, updated_at = now() WHERE id = $1`,
        [row.id, oneLine(err.message).slice(0, 500), wait, last, MAX_ATTEMPTS]);
      out.failed += 1;
      console.error(`AI limitation email ${row.id} failed (attempt ${claimed.attempts} of ${MAX_ATTEMPTS}${last ? ', giving up' : `, next try in ${wait} min`}): ${err.message}`);
    }
  }
  return out;
}

// Settings: what's set, whether the app can send, and how the last emails went
async function status(db, env = process.env) {
  const s = await settings(db);
  const counts = (await db.query(`SELECT status, count(*)::int AS n FROM ai_limitation_emails GROUP BY status`)).rows;
  const last = (await db.query(
    `SELECT e.status, e.kind, e.last_error, e.attempts, e.sent_at, e.updated_at, l.summary
       FROM ai_limitation_emails e JOIN ai_limitations l ON l.id = e.limitation_id ORDER BY e.updated_at DESC, e.id DESC LIMIT 1`)).rows[0] || null;
  return {
    enabled: s.enabled,
    to: s.to,
    from: fromOf(env),
    can_send: Boolean(oneLine(env.RESEND_API_KEY)),
    counts: Object.fromEntries(counts.map((c) => [c.status, c.n])),
    last,
  };
}

// Settings › Send test email: an example of the email, to the recipients typed (not queued, not retried).
async function sendTest(db, { to, env = process.env, fetchImpl = fetch } = {}) {
  const list = recipientsOf(to);
  if (!list || !list.length) throw Object.assign(new Error('Type an email address first (up to 5, separated by commas).'), { status: 400 });
  const example = (await db.query(
    `SELECT l.id, l.summary FROM ai_limitations l ORDER BY (l.status = 'open') DESC, l.last_seen_at DESC LIMIT 1`)).rows[0];
  const l = { summary: example ? example.summary : 'Example: change the music partway through the ad', id: example ? example.id : 0 };
  const r = {
    asked: 'This is a test email from Settings › Creative Playbook.',
    why: 'Nothing is wrong: this only checks that emails reach you.',
    concept_name: 'Test',
    product_name: null,
    requested_by: null,
    seen_at: new Date(),
  };
  const mail = compose({ kind: 'new', l, r, link: example ? linkTo(example.id, env) : `${appUrl(env)}/#settings/creative-playbook` });
  return sendWithResend({ to: list, subject: `[Test] ${mail.subject}`, html: mail.html, text: mail.text, env, fetchImpl });
}

module.exports = {
  MAX_ATTEMPTS, BACKOFF_MINUTES, SUBJECT_NEW, SUBJECT_REGRESSION, DEFAULT_FROM, recipientsOf, appUrl, linkTo, fromOf,
  settings, queue, compose, sendWithResend, sendDue, status, sendTest,
};
