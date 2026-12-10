// v2.5.1: Settings › Creative Playbook › What the AI couldn't do, as one list of separate limitations (WNDRR, 10 Dec 2026: the same
// thing asked for in several Redo notes showed up again and again, and one note's three asks were one entry).
//
// When the cloud video maker finishes an ad, it says what the team asked for that it couldn't do: result.not_done_items (one per separate
// thing, engine or footage), or, from ads made before 10 Dec 2026, one sentence in result.not_done. record() turns that into limitations:
// Claude splits it into separate capabilities and matches each to the list (the same underlying capability only, never two different things
// just because they came from one note; a footage one only for the same product). A match adds a request (Requested N times); a match to a
// resolved one reopens it as a regression; anything else is a new limitation. Engine ones queue an email (lib/aiLimitEmail.js); ads that
// finished before this went live (planning_settings.ai_limits_since) are recorded quietly. Nothing is deleted.
//
// Runs in the background: after each finished ad (kick) and every few minutes (start), one ad at a time, so ad making never waits on it.
const emails = require('./aiLimitEmail');
const { notDoneOf, askedOf } = require('./aiLessons');

const MAX_TRIES = 4; // Claude didn't answer this many times: each item is recorded as it is (exact wording matched)
const MAX_SUMMARY = 200;
const MAX_TEXT = 1000;
const MAX_EXISTING = 150; // the list Claude matches against: open ones first, then the most recently seen

const oneLine = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
const clip = (v, n) => oneLine(v).slice(0, n) || null;
const sameText = (a, b) => oneLine(a).toLowerCase().replace(/[.!]+$/, '') === oneLine(b).toLowerCase().replace(/[.!]+$/, '');

// What the video maker said it couldn't do: [{ asked, limitation, kind }] (kind null = not said: an older ad, Claude decides).
function itemsOf(result) {
  const r = result && typeof result === 'object' ? result : {};
  const items = (Array.isArray(r.not_done_items) ? r.not_done_items : [])
    .map((i) => ({ asked: clip(i && i.asked, 300), limitation: clip(i && i.limitation, 300), kind: i && i.kind === 'footage' ? 'footage' : i && i.kind === 'engine' ? 'engine' : null }))
    .filter((i) => i.limitation);
  if (items.length) return items;
  const text = notDoneOf(result);
  return text ? [{ asked: null, limitation: text, kind: null }] : [];
}

// ---------- Claude: split and match ----------
const SYSTEM = `You keep the list of things WNDRR's AI video maker couldn't do. WNDRR is a streetwear brand; the video maker plans short, music-only product ads (9:16 Reels) from raw footage. When an ad is made, the video maker says what the team's notes asked for that it couldn't do. You turn that into separate limitations and match each one to the list.

- One limitation per separate capability. A sentence that lists several things ("can't trim the drops, zoom in, or make the text bigger") is several limitations.
- Each capability belongs to one part of the edit: which clips and their order | which part of a clip is used (leaving out unwanted moments: walking into or out of frame, the end of a clip) | where a drop clip ends (the moment the item lands) | how long shots are | zoom and framing | how long the hook text stays on and when it goes | how the text looks (size, style, font, emoji) | other text, captions, stickers or logos | transitions, effects, speed and slow motion | colour | music | footage that wasn't filmed. Things in different parts are never the same limitation (e.g. ending a drop clip when the item lands is not the same as leaving out the end of a clip where someone walks up to the camera).
- Match a limitation to one on the list ONLY when it's the same part AND the same ask, even if it's worded differently or came from a different product, concept or person (e.g. "cut out moments where I'm out of frame" and "trim off the end where I walk into the camera" are the same: leaving out unwanted moments of a clip). Two different things from the same note are never the same limitation. When unsure, it's new.
- kind "engine": the video maker has no way to do it. kind "footage": it could, but the footage didn't have the shot (e.g. no clip of the sage tee being dropped). If the video maker already said which, keep it. A footage limitation only matches a footage one for the same product.
- A matched one can be resolved on the list; still match it (it has come back).
- summary (new ones only): under 120 characters, naming the capability, not the product, e.g. "End drop clips the moment the item lands" or "Zoom in on some shots". For footage: what shot was missing and for which product.
- asked: the team's own words that asked for this one thing, quoted from their notes or the lessons (a few words is enough). Only words about this thing: if you can't find them, null. why: the video maker's own sentence for this one thing.
- Leave out anything that isn't a limitation (e.g. something the video maker says it did do). Text may be cut off mid-sentence: use what's there.
Answer with JSON only: {"limitations":[{"summary":"...","kind":"engine"|"footage","asked":"...","why":"...","matches":<id from the list or null>}]}`;

function prompt({ items, note, notes = '', lessons = [], conceptName, productName, existing = [] }) {
  const list = existing.length
    ? existing.map((l) => `${l.id}. [${l.kind}${l.status === 'resolved' ? ', resolved' : ''}] ${oneLine(l.summary)}${l.kind === 'footage' && l.product_name ? ` (product: ${oneLine(l.product_name)})` : ''}${l.asked ? ` | asked: "${oneLine(l.asked).slice(0, 140)}"` : ''}`).join('\n')
    : '(none yet)';
  const said = items.map((i) => `- ${i.kind ? `[${i.kind}] ` : ''}${i.limitation}${i.asked ? ` (asked: "${i.asked}")` : ''}`).join('\n');
  return {
    system: SYSTEM,
    messages: [{
      role: 'user',
      content: `CONCEPT: ${oneLine(conceptName) || '(unknown)'}\nPRODUCT: ${oneLine(productName) || '(unknown)'}\n\nTHE LIST:\n${list}\n\n`
        + `WHAT THE VIDEO MAKER SAID IT COULDN'T DO:\n${said}\n\nTHE TEAM'S NOTE FOR THIS AD:\n${oneLine(note).slice(0, 2000) || '(none)'}`
        + `${oneLine(notes) ? `\n\nALL THE NOTES THIS AD WAS MADE WITH (earlier ones included):\n${String(notes).trim().slice(0, 5000)}` : ''}`
        + `${lessons.length ? `\n\nLESSONS THIS AD FOLLOWED:\n${lessons.slice(0, 40).map((l) => `- ${oneLine(l)}`).join('\n')}` : ''}`,
    }],
  };
}

// The model's answer -> [{ summary, kind, asked, why, matches }]; anything unreadable gives null (so it's tried again).
function parse(text) {
  const s = String(text || '');
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let json;
  try { json = JSON.parse(s.slice(start, end + 1)); } catch (e) { return null; }
  if (!json || !Array.isArray(json.limitations)) return null;
  return json.limitations.map((l) => ({
    summary: clip(l && l.summary, MAX_SUMMARY),
    kind: l && l.kind === 'footage' ? 'footage' : 'engine',
    asked: clip(l && l.asked, 600),
    why: clip(l && l.why, 600),
    matches: Number.isInteger(Number(l && l.matches)) && Number(l.matches) > 0 ? Number(l.matches) : null,
  })).filter((l) => l.summary || l.matches).slice(0, 10);
}

// found (parse) + the list -> what to do: [{ action: 'add' | 'new', limitationId?, summary, kind, asked, why }]. A match must be a real
// limitation of the same kind (and, for footage, the same product); otherwise it's new. Two found ones matching the same limitation are one.
function decide(found, existing, productName) {
  const byId = new Map(existing.map((l) => [l.id, l]));
  const out = [];
  const used = new Set();
  for (const f of found) {
    let m = f.matches ? byId.get(f.matches) : null;
    if (m && (m.kind !== f.kind || (f.kind === 'footage' && !sameText(m.product_name, productName)))) m = null;
    if (!m && f.summary) {
      m = existing.find((l) => l.kind === f.kind && sameText(l.summary, f.summary) && (f.kind !== 'footage' || sameText(l.product_name, productName))) || null;
    }
    if (m) {
      if (used.has(m.id)) continue;
      used.add(m.id);
      out.push({ action: 'add', limitationId: m.id, summary: m.summary, kind: f.kind, asked: f.asked, why: f.why });
    } else if (f.summary) {
      if (out.some((o) => o.action === 'new' && sameText(o.summary, f.summary))) continue;
      out.push({ action: 'new', summary: f.summary, kind: f.kind, asked: f.asked, why: f.why });
    }
  }
  return out;
}

// Claude didn't answer (MAX_TRIES times): each item as it is, matched only on the exact same wording.
function fallback(items) {
  return items.map((i) => ({ summary: clip(i.limitation, MAX_SUMMARY), kind: i.kind || 'engine', asked: i.asked, why: i.limitation, matches: null }));
}

// ---------- The database ----------
async function existingList(db) {
  return (await db.query(
    `SELECT l.id, l.summary, l.kind, l.status,
            (SELECT r.product_name FROM ai_limitation_requests r WHERE r.limitation_id = l.id ORDER BY r.seen_at DESC, r.id DESC LIMIT 1) AS product_name,
            (SELECT r.asked FROM ai_limitation_requests r WHERE r.limitation_id = l.id ORDER BY r.seen_at DESC, r.id DESC LIMIT 1) AS asked
       FROM ai_limitations l
      ORDER BY (l.status = 'open') DESC, l.last_seen_at DESC, l.id DESC
      LIMIT ${MAX_EXISTING}`
  )).rows;
}

// The ads still to record, oldest first (so first seen dates come out right).
const PENDING_SQL = `
  SELECT j.id FROM ai_builder_jobs j
   WHERE j.runner = 'cloud' AND j.status = 'done' AND j.limitations_at IS NULL
     AND (COALESCE(j.result->>'not_done', '') <> '' OR jsonb_typeof(j.result->'not_done_items') = 'array' AND jsonb_array_length(j.result->'not_done_items') > 0
          OR j.result->>'why' LIKE '%Couldn''t do:%')
   ORDER BY j.finished_at NULLS FIRST, j.id
   LIMIT $1`;

async function jobInfo(db, jobId) {
  return (await db.query(
    `SELECT j.id, j.brief, j.result, j.finished_at, j.product_code, j.drop_id, j.requested_by_user_id, j.not_done_cleared_at, j.limitations_at,
            j.limitations_tries, d.name AS drop_name, u.name AS requested_by,
            (SELECT s.ai_limits_since FROM planning_settings s WHERE s.id = 1) AS since
       FROM ai_builder_jobs j
       LEFT JOIN drops d ON d.id = j.drop_id
       LEFT JOIN users u ON u.id = j.requested_by_user_id
      WHERE j.id = $1`, [jobId])).rows[0] || null;
}

function whereFrom(job) {
  const cloud = (job.brief && job.brief.cloud) || {};
  const whole = cloud.whole_drop && cloud.whole_drop.drop_name;
  return {
    concept: clip(cloud.concept_name, 160),
    product: clip(whole ? `${whole} (whole drop)` : cloud.product_name, 200),
    drop: clip(job.drop_name || whole, 200),
  };
}

// Records one finished ad. call = copyAi.callModel (replaceable in tests). Returns { recorded, added, created, reopened } or { skipped }.
async function recordJob(db, jobId, { call, log = () => {} } = {}) {
  const job = await jobInfo(db, jobId);
  if (!job || job.limitations_at) return { skipped: 'done already' };
  const items = itemsOf(job.result);
  const where = whereFrom(job);
  const { asked: note } = askedOf(job.brief);
  if (!items.length) {
    await db.query('UPDATE ai_builder_jobs SET limitations_at = now() WHERE id = $1', [job.id]);
    return { recorded: true, added: 0, created: 0, reopened: 0 };
  }
  const existing = await existingList(db);
  let found = null;
  if (job.limitations_tries < MAX_TRIES) {
    await db.query('UPDATE ai_builder_jobs SET limitations_tries = limitations_tries + 1 WHERE id = $1', [job.id]);
    try {
      const brief = job.brief || {};
      const lessons = Array.isArray(brief.cloud && brief.cloud.lessons) ? brief.cloud.lessons : [];
      const answer = await call({ ...prompt({ items, note, notes: brief.notes, lessons, conceptName: where.concept, productName: where.product, existing }), maxTokens: 2000 });
      found = parse(answer && answer.text);
      if (!found) throw new Error('the answer was not readable');
    } catch (err) {
      log(`AI limitations: couldn't sort job ${job.id} (try ${job.limitations_tries + 1} of ${MAX_TRIES}): ${err.code || ''} ${err.message}`);
      if (job.limitations_tries + 1 < MAX_TRIES) return { skipped: 'try again later' };
      found = fallback(items);
    }
  } else {
    found = fallback(items);
  }
  const plan = decide(found, existing, where.product);
  const seenAt = job.finished_at || new Date();
  // Quiet: ads that finished before this went live (already known), and ones already cleared from the old list (resolved, below).
  const quiet = Boolean(job.since && job.finished_at && new Date(job.finished_at) < new Date(job.since));
  const cleared = Boolean(job.not_done_cleared_at);

  const client = typeof db.connect === 'function' ? await db.connect() : db;
  const out = { recorded: true, added: 0, created: 0, reopened: 0 };
  try {
    await client.query('BEGIN');
    const locked = (await client.query('SELECT limitations_at FROM ai_builder_jobs WHERE id = $1 FOR UPDATE', [job.id])).rows[0];
    if (!locked || locked.limitations_at) { await client.query('ROLLBACK'); return { skipped: 'done already' }; }
    for (const p of plan) {
      let id = p.limitationId;
      let isNew = false;
      if (p.action === 'new') {
        id = (await client.query(
          `INSERT INTO ai_limitations (summary, kind, status, first_seen_at, last_seen_at, resolved_at, resolution_note)
           VALUES ($1, $2, $3, $4, $4, $5, $6) RETURNING id`,
          [p.summary, p.kind, cleared ? 'resolved' : 'open', seenAt, cleared ? job.not_done_cleared_at : null, cleared ? 'Cleared from the old list' : null])).rows[0].id;
        isNew = true;
        out.created += 1;
      }
      const req = (await client.query(
        `INSERT INTO ai_limitation_requests (limitation_id, job_id, asked, why, feedback, concept_name, product_name, product_code, drop_id, drop_name,
                                             requested_by_user_id, requested_by, seen_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
         ON CONFLICT (limitation_id, job_id) DO NOTHING RETURNING id`,
        [id, job.id, p.asked, p.why, clip(note, MAX_TEXT), where.concept, where.product, job.product_code || null, job.drop_id || null, where.drop,
          job.requested_by_user_id || null, clip(job.requested_by, 120), seenAt])).rows[0];
      if (!req) continue; // this ad was already counted for it
      if (isNew) {
        await client.query(`INSERT INTO ai_limitation_history (limitation_id, action, request_id, at) VALUES ($1, 'opened', $2, $3)`, [id, req.id, seenAt]);
        if (cleared) await client.query(`INSERT INTO ai_limitation_history (limitation_id, action, note, at) VALUES ($1, 'resolved', 'Cleared from the old list', $2)`, [id, job.not_done_cleared_at]);
        if (p.kind === 'engine' && !quiet && !cleared) await emails.queue(client, { limitationId: id, requestId: req.id, kind: 'new' });
        continue;
      }
      out.added += 1;
      const before = (await client.query('SELECT status FROM ai_limitations WHERE id = $1 FOR UPDATE', [id])).rows[0];
      await client.query('UPDATE ai_limitations SET last_seen_at = GREATEST(last_seen_at, $2), updated_at = now() WHERE id = $1', [id, seenAt]);
      // A resolved one asked for again: it's back (a regression). An ad already cleared from the old list doesn't reopen anything.
      if (before && before.status === 'resolved' && !cleared) {
        await client.query(`UPDATE ai_limitations SET status = 'open', updated_at = now() WHERE id = $1`, [id]);
        await client.query(`INSERT INTO ai_limitation_history (limitation_id, action, request_id, note, at) VALUES ($1, 'reopened', $2, 'Asked for again after it was resolved', $3)`, [id, req.id, seenAt]);
        out.reopened += 1;
        if (p.kind === 'engine' && !quiet) await emails.queue(client, { limitationId: id, requestId: req.id, kind: 'regression' });
      }
    }
    await client.query('UPDATE ai_builder_jobs SET limitations_at = now() WHERE id = $1', [job.id]);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    if (client !== db && typeof client.release === 'function') client.release();
  }
  log(`AI limitations from job ${job.id}: ${out.created} new, ${out.added} seen again, ${out.reopened} reopened`);
  return out;
}

// Every ad still to record (a few at a time), then any emails that are due. One run at a time in this app; a kick during a run runs again after.
let running = null;
let again = false;
async function runOnce(db, { call, log, fetchImpl, env } = {}) {
  const ids = (await db.query(PENDING_SQL, [20])).rows.map((r) => r.id);
  for (const id of ids) {
    try {
      await recordJob(db, id, { call, log });
    } catch (err) {
      log(`AI limitations: job ${id} failed: ${err.message}`);
    }
  }
  try {
    await emails.sendDue(db, { log, fetchImpl, env });
  } catch (err) {
    log(`AI limitation emails: ${err.message}`);
  }
}

function run(opts = {}) {
  const db = opts.db || require('../db').pool;
  const o = { call: opts.call || require('./copyAi').callModel, log: opts.log || ((m) => console.log(m)), fetchImpl: opts.fetchImpl, env: opts.env };
  if (running) { again = true; return running; }
  running = (async () => {
    do {
      again = false;
      await runOnce(db, o).catch((err) => o.log(`AI limitations: ${err.message}`));
    } while (again);
  })().finally(() => { running = null; });
  return running;
}

// After an ad finishes (routes/aiBuilder.js): in the background, never in the way of the answer to the video maker.
function kick() {
  setImmediate(() => { run().catch(() => {}); });
}

function start() {
  setTimeout(() => kick(), 30 * 1000).unref();
  setInterval(() => kick(), 3 * 60 * 1000).unref(); // also retries emails that failed
}

// ---------- For Settings ----------
const MAX_REQUESTS_SHOWN = 50;
async function list(db) {
  const rows = (await db.query(
    `SELECT l.id, l.summary, l.kind, l.status, l.first_seen_at, l.last_seen_at, l.resolved_at, l.resolution_note, ru.name AS resolved_by,
            (SELECT count(*)::int FROM ai_limitation_requests r WHERE r.limitation_id = l.id) AS times
       FROM ai_limitations l LEFT JOIN users ru ON ru.id = l.resolved_by_user_id
      ORDER BY l.last_seen_at DESC, l.id DESC`
  )).rows;
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const requests = (await db.query(
    `SELECT r.id, r.limitation_id, r.job_id, r.asked, r.why, r.feedback, r.concept_name, r.product_name, r.drop_name, r.requested_by, r.seen_at
       FROM ai_limitation_requests r WHERE r.limitation_id = ANY($1::int[]) ORDER BY r.seen_at DESC, r.id DESC`, [ids])).rows;
  const history = (await db.query(
    `SELECT h.limitation_id, h.action, h.note, h.at, u.name AS by
       FROM ai_limitation_history h LEFT JOIN users u ON u.id = h.user_id WHERE h.limitation_id = ANY($1::int[]) ORDER BY h.at, h.id`, [ids])).rows;
  const reqBy = new Map();
  for (const r of requests) (reqBy.get(r.limitation_id) || reqBy.set(r.limitation_id, []).get(r.limitation_id)).push(r);
  const histBy = new Map();
  for (const h of history) (histBy.get(h.limitation_id) || histBy.set(h.limitation_id, []).get(h.limitation_id)).push(h);
  const uniq = (xs) => [...new Map(xs.filter(Boolean).map((x) => [oneLine(x).toLowerCase(), oneLine(x)])).values()];
  return rows.map((l) => {
    const reqs = reqBy.get(l.id) || [];
    return {
      ...l,
      concepts: uniq(reqs.map((r) => r.concept_name)),
      products: uniq(reqs.map((r) => r.product_name)),
      people: uniq(reqs.map((r) => r.requested_by)),
      requests: reqs.slice(0, MAX_REQUESTS_SHOWN).map(({ limitation_id: _l, ...r }) => r),
      history: (histBy.get(l.id) || []).map(({ limitation_id: _l, ...h }) => h),
    };
  });
}

async function resolve(db, { id, userId, note }) {
  const clean = clip(note, 600);
  const r = await db.query(
    `UPDATE ai_limitations SET status = 'resolved', resolved_at = now(), resolved_by_user_id = $2, resolution_note = $3, updated_at = now()
      WHERE id = $1 AND status = 'open' RETURNING id`, [id, userId || null, clean]);
  if (!r.rowCount) return false;
  await db.query(`INSERT INTO ai_limitation_history (limitation_id, action, user_id, note) VALUES ($1, 'resolved', $2, $3)`, [id, userId || null, clean]);
  return true;
}

async function reopen(db, { id, userId, note }) {
  const r = await db.query(`UPDATE ai_limitations SET status = 'open', updated_at = now() WHERE id = $1 AND status = 'resolved' RETURNING id`, [id]);
  if (!r.rowCount) return false;
  await db.query(`INSERT INTO ai_limitation_history (limitation_id, action, user_id, note) VALUES ($1, 'reopened', $2, $3)`, [id, userId || null, clip(note, 600) || 'Reopened by hand']);
  return true;
}

module.exports = { SYSTEM, MAX_TRIES, itemsOf, prompt, parse, decide, fallback, recordJob, runOnce, run, kick, start, list, resolve, reopen, PENDING_SQL };
