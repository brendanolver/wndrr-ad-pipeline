// v2.5.1 (WNDRR, 10 Dec 2026): Settings › Creative Playbook › What the AI couldn't do as one list of separate limitations: the same
// limitation asked for again is counted (Requested N times) with every original note kept; resolved ones are kept with who, when and a note
// and reopen if they come back; an email for each new engine limitation and each regression (lib/aiLimitEmail.js), never twice.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const lim = require('../src/lib/aiLimitations');
const mail = require('../src/lib/aiLimitEmail');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test("what the video maker couldn't do: its own items first, else the one sentence older ads have", () => {
  const items = lim.itemsOf({ not_done: 'a. b.', not_done_items: [
    { asked: 'zoom in', limitation: "Can't zoom.", kind: 'engine' },
    { asked: '', limitation: 'No clip of the sage tee being dropped.', kind: 'footage' },
    { asked: 'x', limitation: '   ', kind: 'engine' },
  ] });
  assert.deepEqual(items, [
    { asked: 'zoom in', limitation: "Can't zoom.", kind: 'engine' },
    { asked: null, limitation: 'No clip of the sage tee being dropped.', kind: 'footage' },
  ]);
  // an ad from before v2.5.1: Claude splits the sentence and decides the kind
  assert.deepEqual(lim.itemsOf({ not_done: "The engine can't trim the drops, zoom in, or make the text bigger." }),
    [{ asked: null, limitation: "The engine can't trim the drops, zoom in, or make the text bigger.", kind: null }]);
  assert.deepEqual(lim.itemsOf({ why: "Plan. Couldn't do: slow motion." }), [{ asked: null, limitation: 'slow motion.', kind: null }]);
  assert.deepEqual(lim.itemsOf({ why: 'All done.' }), []);
  assert.deepEqual(lim.itemsOf(null), []);
});

test("Claude's instructions: one per capability, matched only on the same part and ask, never because they share a note", () => {
  assert.match(lim.SYSTEM, /One limitation per separate capability/);
  assert.match(lim.SYSTEM, /Two different things from the same note are never the same limitation/);
  assert.match(lim.SYSTEM, /ending a drop clip when the item lands is not the same as leaving out the end of a clip/);
  assert.match(lim.SYSTEM, /A footage limitation only matches a footage one for the same product/);
  const p = lim.prompt({
    items: [{ asked: 'bigger text', limitation: "Can't make the text bigger.", kind: 'engine' }],
    note: 'make the text bigger', notes: 'FEEDBACK: make the text bigger\nEarlier notes: zoom in', lessons: ['Use bold text.'],
    conceptName: 'Rug Drop', productName: 'PANEL TEE',
    existing: [{ id: 4, kind: 'footage', status: 'resolved', summary: 'No sage tee drop', product_name: 'PANEL TEE', asked: 'drop every colour' }],
  });
  const text = p.messages[0].content;
  assert.match(text, /4\. \[footage, resolved\] No sage tee drop \(product: PANEL TEE\) \| asked: "drop every colour"/);
  assert.match(text, /- \[engine\] Can't make the text bigger\. \(asked: "bigger text"\)/);
  assert.match(text, /ALL THE NOTES THIS AD WAS MADE WITH/);
  assert.match(text, /LESSONS THIS AD FOLLOWED:\n- Use bold text\./);
});

test('reading the answer: anything unreadable is tried again (null), not recorded as nothing', () => {
  assert.equal(lim.parse('sorry'), null);
  assert.equal(lim.parse('{"nope": 1}'), null);
  assert.deepEqual(lim.parse('Here: {"limitations":[{"summary":" Zoom in on some shots ","kind":"engine","asked":"zoom","why":"no","matches":"7"},{"summary":"","matches":null}]}'),
    [{ summary: 'Zoom in on some shots', kind: 'engine', asked: 'zoom', why: 'no', matches: 7 }]);
  assert.deepEqual(lim.parse('{"limitations":[]}'), []);
});

test('deciding: a match must be real, the same kind, and (footage) the same product; repeats in one ad count once', () => {
  const existing = [
    { id: 1, summary: 'Zoom in on some shots', kind: 'engine', status: 'open', product_name: 'A' },
    { id: 2, summary: 'No clip of the sage tee being dropped', kind: 'footage', status: 'open', product_name: 'PANEL TEE' },
    { id: 3, summary: 'Slow motion', kind: 'engine', status: 'resolved', product_name: 'B' },
  ];
  const plan = lim.decide([
    { summary: null, kind: 'engine', asked: 'zoom', why: 'w', matches: 1 },
    { summary: 'Zoom in again', kind: 'engine', asked: 'zoom 2', why: 'w', matches: 1 }, // same one twice in one ad: once
    { summary: 'No sage tee drop', kind: 'footage', asked: 's', why: 'w', matches: 2 }, // footage for another product: new
    { summary: 'Slow motion', kind: 'engine', asked: 'slo', why: 'w', matches: null }, // same words as a resolved one: that one
    { summary: 'Change the music partway', kind: 'engine', asked: 'm', why: 'w', matches: 99 }, // no such id: new
    { summary: 'change the music partway.', kind: 'engine', asked: 'm', why: 'w', matches: null }, // the same new one twice: once
  ], existing, 'HOODIE');
  assert.deepEqual(plan.map((p) => [p.action, p.limitationId || p.summary]), [
    ['add', 1], ['new', 'No sage tee drop'], ['add', 3], ['new', 'Change the music partway'],
  ]);
  assert.deepEqual(lim.decide([{ summary: 'x', kind: 'engine', matches: 2 }], existing, 'PANEL TEE').map((p) => p.action), ['new'], 'engine never matches footage');
  assert.deepEqual(lim.decide([{ summary: 'x', kind: 'footage', matches: 2 }], existing, 'panel tee').map((p) => p.limitationId), [2]);
});

test("Claude couldn't answer after a few tries: each item is kept as it is (nothing lost)", () => {
  assert.equal(lim.MAX_TRIES, 4);
  assert.deepEqual(lim.fallback([{ asked: 'a', limitation: "Can't zoom.", kind: null }]),
    [{ summary: "Can't zoom.", kind: 'engine', asked: 'a', why: "Can't zoom.", matches: null }]);
});

test('recording: new engine ones and regressions email, quiet for ads before it went live, reopen on a match to a resolved one', () => {
  const src = read('src/lib/aiLimitations.js');
  assert.match(src, /if \(p\.kind === 'engine' && !quiet && !cleared\) await emails\.queue\(client, \{ limitationId: id, requestId: req\.id, kind: 'new' \}\);/);
  assert.match(src, /if \(before && before\.status === 'resolved' && !cleared\) \{/);
  assert.match(src, /action, request_id, note, at\) VALUES \(\$1, 'reopened'/);
  assert.match(src, /if \(p\.kind === 'engine' && !quiet\) await emails\.queue\(client, \{ limitationId: id, requestId: req\.id, kind: 'regression' \}\);/);
  assert.match(src, /ON CONFLICT \(limitation_id, job_id\) DO NOTHING RETURNING id/, 'one ad counts once per limitation');
  assert.match(src, /SELECT limitations_at FROM ai_builder_jobs WHERE id = \$1 FOR UPDATE/, 'an ad is recorded once, in one transaction');
  assert.match(src, /'Cleared from the old list'/, 'ones already cleared from the v2.4.5 list come in resolved');
  // after each finished cloud ad, in the background; and every few minutes (retries emails)
  assert.match(read('src/routes/aiBuilder.js'), /res\.json\(\{ ok: true \}\);\n[^\n]*\n  if \(status === 'done' && job\.runner === 'cloud'\) require\('\.\.\/lib\/aiLimitations'\)\.kick\(\);/);
  assert.match(read('src/server.js'), /require\('\.\/lib\/aiLimitations'\)\.start\(\);/);
});

test('emails: subject, every detail asked for, a link to the card, and a regression says so', () => {
  const l = { id: 12, summary: 'Change the music partway', resolved_at: '2026-12-10T01:00:00Z', resolved_by: 'Lucy', resolution_note: 'Fixed in v2.5.1' };
  const r = { asked: 'switch songs halfway', why: "The engine can't change the music partway.", concept_name: 'Rug Drop', product_name: 'PANEL TEE', drop_name: 'December Drop 1', requested_by: 'Mark', seen_at: '2026-12-10T02:18:00Z' };
  const link = mail.linkTo(12, { APP_PUBLIC_URL: 'https://pipeline.example' });
  assert.equal(link, 'https://pipeline.example/#settings/creative-playbook/limitation-12');
  const n = mail.compose({ kind: 'new', l, r, link });
  assert.equal(n.subject, 'WNDRR Pipeline — New AI Limitation Identified');
  for (const bit of ['Limitation: Change the music partway', 'What was requested: switch songs halfway', "Why the AI couldn't do it: The engine can't change the music partway.",
    'Concept: Rug Drop', 'Product and drop: PANEL TEE · drop: December Drop 1', 'Submitted by: Mark', 'When: 10 Dec 2026, 1:18 pm', `Open it: ${link}`]) {
    assert.ok(n.text.includes(bit), bit);
  }
  assert.doesNotMatch(n.text, /Resolved before/);
  assert.match(n.html, /href="https:\/\/pipeline\.example\/#settings\/creative-playbook\/limitation-12"/);
  const g = mail.compose({ kind: 'regression', l, r, link });
  assert.equal(g.subject, 'WNDRR Pipeline — Regression: Resolved AI Limitation Is Back');
  assert.match(g.text, /marked resolved has come back/);
  assert.match(g.text, /Resolved before: 10 Dec 2026, 12:00 pm by Lucy/);
  assert.match(g.text, /Resolution note: Fixed in v2\.5\.1/);
  // what people typed is escaped in the HTML
  assert.match(mail.compose({ kind: 'new', l: { summary: '<b>x</b>' }, r: { asked: '"y" & z' }, link }).html, /&lt;b&gt;x&lt;\/b&gt;[\s\S]*&quot;y&quot; &amp; z/);
});

test('recipients: up to 5 email addresses, separated by commas; anything else is refused', () => {
  assert.deepEqual(mail.recipientsOf(''), []);
  assert.deepEqual(mail.recipientsOf(' A@kohindustries.com, b@x.co ;a@kohindustries.com'), ['a@kohindustries.com', 'b@x.co']);
  assert.equal(mail.recipientsOf('not an email'), null);
  assert.equal(mail.recipientsOf('a@x.co,b@x.co,c@x.co,d@x.co,e@x.co,f@x.co'), null);
});

test('sending: through Resend with its own Idempotency-Key (a retry is never a second email); no key is a clear error', async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => { calls.push({ url, opts }); return { ok: true, status: 200, json: async () => ({ id: 'em_1' }) }; };
  const out = await mail.sendWithResend({ to: ['a@x.co'], subject: 's', html: '<p>h</p>', text: 't', idempotencyKey: 'wndrr-ai-limitation-email-5', env: { RESEND_API_KEY: 're_test' }, fetchImpl });
  assert.deepEqual(out, { id: 'em_1' });
  assert.equal(calls[0].url, 'https://api.resend.com/emails');
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer re_test');
  assert.equal(calls[0].opts.headers['Idempotency-Key'], 'wndrr-ai-limitation-email-5');
  assert.deepEqual(JSON.parse(calls[0].opts.body), { from: mail.DEFAULT_FROM, to: ['a@x.co'], subject: 's', html: '<p>h</p>', text: 't' });
  await assert.rejects(mail.sendWithResend({ to: ['a@x.co'], subject: 's', env: {}, fetchImpl }), /RESEND_API_KEY is not set/);
  const failing = async () => ({ ok: false, status: 422, json: async () => ({ message: 'The from address is not verified' }) });
  await assert.rejects(mail.sendWithResend({ to: ['a@x.co'], subject: 's', env: { RESEND_API_KEY: 're_test' }, fetchImpl: failing }), /Resend said: The from address is not verified/);
  assert.equal(mail.fromOf({ AI_LIMIT_EMAIL_FROM: 'WNDRR <x@kohindustries.com>' }), 'WNDRR <x@kohindustries.com>');
});

test('the outbox: claimed before sending, retried with a wait, given up after a few tries, skipped when off or no one to send to', () => {
  const src = read('src/lib/aiLimitEmail.js');
  assert.equal(mail.MAX_ATTEMPTS, 6);
  assert.deepEqual(mail.BACKOFF_MINUTES, [1, 5, 15, 60, 180]);
  assert.match(src, /SET status = 'sending', attempts = attempts \+ 1, updated_at = now\(\)\n\s+WHERE id = \$1 AND status IN \('pending', 'failed'\) RETURNING attempts/);
  assert.match(src, /WHERE status = 'sending' AND updated_at < now\(\) - interval/, 'a send cut off part way is tried again (same key)');
  assert.match(src, /idempotencyKey: `wndrr-ai-limitation-email-\$\{row\.id\}`/);
  assert.match(src, /'Emails were turned off'/);
  assert.match(src, /'No recipient set in Settings'/);
  assert.match(src, /next_try_at = now\(\) \+ make_interval\(mins => \$3::int\)/);
  assert.match(src, /console\.error\(`AI limitation email \$\{row\.id\} failed/, 'failures are logged');
});

test('the tables: nothing deleted, one request per ad per limitation, one email per limitation, request and kind', () => {
  const schema = read('db/schema.sql');
  assert.match(schema, /CREATE TABLE IF NOT EXISTS ai_limitations \(/);
  assert.match(schema, /status VARCHAR\(10\) NOT NULL DEFAULT 'open' CHECK \(status IN \('open', 'resolved'\)\)/);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS ai_limitation_requests \([\s\S]*UNIQUE \(limitation_id, job_id\)\n\);/);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS ai_limitation_history \(/);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS ai_limitation_emails \([\s\S]*UNIQUE \(limitation_id, kind, request_id\)\n\);/);
  assert.match(schema, /ALTER TABLE planning_settings ADD COLUMN IF NOT EXISTS ai_limit_email_to TEXT;/);
  assert.match(schema, /ALTER TABLE planning_settings ADD COLUMN IF NOT EXISTS ai_limits_since TIMESTAMPTZ DEFAULT now\(\);/, 'stamped once, when it goes live');
  const route = read('src/routes/aiLessons.js');
  assert.match(route, /router\.post\('\/limitations\/:id\/resolve'/);
  assert.match(route, /router\.post\('\/limitations\/:id\/reopen'/);
  assert.match(route, /const adminOnly = \(req\) => \{ if \(!isAdmin\(req\)\) throw bad\('Only an admin can change these emails\.', 403\); \};/);
  assert.doesNotMatch(route, /router\.delete\('\/limitations/, 'nothing is deleted');
});

test('the section: count, search, concept filter, sort, cards, Show more, Resolved, then the emails; no Add button', () => {
  const html = read('public/index.html');
  const section = html.slice(html.indexOf('<h2>What the AI couldn'), html.indexOf('<h2>Required Concepts by Stock'));
  assert.match(section, /<h2>What the AI couldn't do <span class="ail-count" id="cdo-count" hidden><\/span><\/h2>/);
  const order = ['id="cdo-search"', 'id="cdo-filter"', 'id="cdo-sort"', 'id="cdo-list" class="ail-grid"', 'id="cdo-more"', 'id="cdo-resolved"', 'id="cdo-emails"'].map((s) => section.indexOf(s));
  assert.ok(order.every((i) => i > 0), 'every part is there');
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'in that order');
  assert.match(section, /<option value="newest">Newest<\/option>\s*<option value="requested">Most requested<\/option>\s*<option value="recent">Recently encountered<\/option>/);
  assert.doesNotMatch(section, /Add limitation|\+ Add/);
  assert.match(html, /id="cdo-resolve-modal"/);

  const app = read('public/app.js');
  const js = app.slice(app.indexOf('const CDO_SORTS'), app.indexOf("document.getElementById('cdo-emails-test')"));
  assert.match(js, /api\('\/ai-lessons\/limitations'\)/);
  assert.match(js, /\(showAll \? shown : shown\.slice\(0, AIL_SHOWN\)\)\.map\(cdoCard\)/, 'six until Show more, cut only after search and filter');
  assert.match(js, /`\$\{AIL_CHEVRON_DOWN\}<span>Show \$\{hidden\} more limitation\$\{hidden === 1 \? '' : 's'\}<\/span>`/);
  assert.match(js, /Requested \$\{Number\(l\.times\)\} times/);
  assert.match(js, /original feedback/);
  assert.match(js, /Missing footage/);
  assert.match(js, /const shownResolved = resolvedRows\.filter\(\(l\) => cdoMatches\(l, filter, search\)\);/, 'search and the filter cover resolved ones too');
  assert.match(js, /<p class="ail-card-text">\$\{escapeHtml\(l\.summary\)\}<\/p>/, 'the AI\'s text is escaped');
  assert.match(js, /escapeHtml\(r\.asked\)/, "the team's words are escaped");
  assert.match(js, /escapeHtml\(r\.feedback\)/);
  assert.match(app, /if \(state\.currentUser && state\.currentUser\.role === 'admin'\) refreshCdoEmails\(\);/, 'only admins see the email settings');
  // the email's link opens the card
  assert.match(app, /const m = window\.location\.hash\.match\(\/\^#settings\\\/creative-playbook\(\?:\\\/limitation-\(\\d\+\)\)\?\$\/\);/);
  assert.match(app, /if \(hash\.startsWith\('#settings\/creative-playbook'\)\) \{ openSettingsDeepLink\(\); return; \}/);
  // the same card styles as What the AI has learnt
  assert.match(js, /<article class="ail-card cdo-card/);
  assert.match(js, /<div class="ail-card-foot">/);
});

test('routing: each request reaches its own route (a learning id is a number, so /limitation-emails is never taken for one)', () => {
  const router = require('../src/routes/aiLessons');
  const first = (method, url) => {
    const layer = router.stack.find((l) => l.route && l.route.methods[method] && l.match(url));
    return layer && layer.route.path;
  };
  assert.equal(first('put', '/limitation-emails'), '/limitation-emails');
  assert.equal(first('get', '/limitation-emails'), '/limitation-emails');
  assert.equal(first('post', '/limitation-emails/test'), '/limitation-emails/test');
  assert.equal(first('get', '/limitations'), '/limitations');
  assert.equal(first('post', '/limitations/4/resolve'), '/limitations/:id/resolve');
  assert.equal(first('post', '/limitations/4/reopen'), '/limitations/:id/reopen');
  assert.equal(first('put', '/12'), '/:id(\\d+)', 'editing a learning still works');
  assert.equal(first('delete', '/12'), '/:id(\\d+)');
  assert.equal(first('delete', '/limitation-emails'), undefined);
});
