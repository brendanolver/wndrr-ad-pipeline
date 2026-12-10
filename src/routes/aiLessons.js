// v2.4.5: also What the AI couldn't do (/api/ai-lessons/not-done), just below it.
// v2.4.1: Settings › Creative Playbook › What the AI has learnt (/api/ai-lessons). The lessons every new set of AI ads follows: learnt from
// Redo feedback (lib/aiLessons.js learn) or typed in by the team. Edit fixes a wording, Delete removes one that's wrong or out of date.
const express = require('express');
const { pool } = require('../db');
const lessons = require('../lib/aiLessons');

const router = express.Router();

const wrap = (handler) => async (req, res, next) => {
  try {
    await handler(req, res);
  } catch (err) {
    if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: err.message });
    next(err);
  }
};
const bad = (message, status = 400) => Object.assign(new Error(message), { status });

async function list() {
  return (await pool.query(
    `SELECT l.id, l.lesson, l.concept_name, l.source, l.feedback, l.created_at, l.updated_at, u.name AS created_by
       FROM ai_lessons l LEFT JOIN users u ON u.id = l.created_by_user_id
      ORDER BY l.created_at DESC, l.id DESC`
  )).rows;
}

function fields(body) {
  const b = body || {};
  const lesson = lessons.cleanLesson(b.lesson);
  if (!lesson) throw bad('Type the lesson first.');
  return { lesson, concept: lessons.cleanConcept(b.concept_name) };
}

router.get('/', wrap(async (req, res) => {
  res.json({ lessons: await list() });
}));

router.post('/', wrap(async (req, res) => {
  const f = fields(req.body);
  await pool.query(
    `INSERT INTO ai_lessons (lesson, concept_name, source, created_by_user_id) VALUES ($1, $2, 'team', $3)`,
    [f.lesson, f.concept, req.user.id]);
  res.status(201).json({ lessons: await list() });
}));

// v2.5.1: only a number is a learning's id (so PUT /limitation-emails below isn't taken for a learning)
router.put('/:id(\\d+)', wrap(async (req, res) => {
  const f = fields(req.body);
  const r = await pool.query('UPDATE ai_lessons SET lesson = $1, concept_name = $2, updated_at = now() WHERE id = $3', [f.lesson, f.concept, Number(req.params.id) || 0]);
  if (!r.rowCount) throw bad("That lesson isn't there any more.", 404);
  res.json({ lessons: await list() });
}));

router.delete('/:id(\\d+)', wrap(async (req, res) => {
  const r = await pool.query('DELETE FROM ai_lessons WHERE id = $1', [Number(req.params.id) || 0]);
  if (!r.rowCount) throw bad("That lesson isn't there any more.", 404);
  res.json({ lessons: await list() });
}));

// ---------- v2.4.5: What the AI couldn't do ----------
// AI ads whose notes asked for something the video maker can't do yet, newest first. Clear takes one off the list once it's sorted.
async function notDoneList() {
  const rows = (await pool.query(
    `SELECT j.id, j.brief, j.result, j.finished_at, u.name AS requested_by
       FROM ai_builder_jobs j LEFT JOIN users u ON u.id = j.requested_by_user_id
      WHERE j.runner = 'cloud' AND j.status = 'done' AND j.not_done_cleared_at IS NULL
        AND (COALESCE(j.result->>'not_done', '') <> '' OR j.result->>'why' LIKE '%Couldn''t do:%')
      ORDER BY j.finished_at DESC NULLS LAST, j.id DESC
      LIMIT 100`
  )).rows;
  return rows.map((j) => {
    const cloud = (j.brief && j.brief.cloud) || {};
    const whole = cloud.whole_drop && cloud.whole_drop.drop_name;
    return {
      job_id: j.id,
      not_done: lessons.notDoneOf(j.result),
      ...lessons.askedOf(j.brief),
      concept_name: cloud.concept_name || null,
      product_name: whole ? `${whole} (whole drop)` : cloud.product_name || null,
      requested_by: j.requested_by || null,
      finished_at: j.finished_at,
    };
  }).filter((x) => x.not_done);
}

router.get('/not-done', wrap(async (req, res) => {
  res.json({ items: await notDoneList() });
}));

router.post('/not-done/:id/clear', wrap(async (req, res) => {
  const r = await pool.query(
    `UPDATE ai_builder_jobs SET not_done_cleared_at = now() WHERE id = $1 AND runner = 'cloud' AND not_done_cleared_at IS NULL`,
    [Number(req.params.id) || 0]);
  if (!r.rowCount) throw bad("That one isn't on the list any more.", 404);
  res.json({ items: await notDoneList() });
}));

// ---------- v2.5.1: What the AI couldn't do, as separate limitations (lib/aiLimitations.js) ----------
// Everyone who sees Settings › Creative Playbook can resolve or reopen one (who and when are kept); the emails are an admin's to set up.
const limitations = require('../lib/aiLimitations');
const limitEmails = require('../lib/aiLimitEmail');
const isAdmin = (req) => req.user && req.user.role === 'admin';
const idParam = (req) => Number(req.params.id) || 0;

router.get('/limitations', wrap(async (req, res) => {
  res.json({ limitations: await limitations.list(pool) });
}));

router.post('/limitations/:id/resolve', wrap(async (req, res) => {
  const ok = await limitations.resolve(pool, { id: idParam(req), userId: req.user.id, note: (req.body || {}).note });
  if (!ok) throw bad("That one isn't open any more. Refresh to see the latest.", 409);
  res.json({ limitations: await limitations.list(pool) });
}));

router.post('/limitations/:id/reopen', wrap(async (req, res) => {
  const ok = await limitations.reopen(pool, { id: idParam(req), userId: req.user.id, note: (req.body || {}).note });
  if (!ok) throw bad("That one isn't resolved any more. Refresh to see the latest.", 409);
  res.json({ limitations: await limitations.list(pool) });
}));

const adminOnly = (req) => { if (!isAdmin(req)) throw bad('Only an admin can change these emails.', 403); };

router.get('/limitation-emails', wrap(async (req, res) => {
  adminOnly(req);
  res.json(await limitEmails.status(pool));
}));

router.put('/limitation-emails', wrap(async (req, res) => {
  adminOnly(req);
  const b = req.body || {};
  const sets = [];
  const vals = [];
  if (b.enabled !== undefined) { vals.push(Boolean(b.enabled)); sets.push(`ai_limit_emails_enabled = $${vals.length}`); }
  if (b.to !== undefined) {
    const list = limitEmails.recipientsOf(b.to);
    if (!list) throw bad('Type email addresses separated by commas (up to 5).');
    vals.push(list.join(', ') || null);
    sets.push(`ai_limit_email_to = $${vals.length}`);
  }
  if (!sets.length) throw bad('Nothing to save.');
  vals.push(req.user.id);
  await pool.query(`UPDATE planning_settings SET ${sets.join(', ')}, updated_by_user_id = $${vals.length} WHERE id = 1`, vals);
  res.json(await limitEmails.status(pool));
}));

router.post('/limitation-emails/test', wrap(async (req, res) => {
  adminOnly(req);
  try {
    const sent = await limitEmails.sendTest(pool, { to: (req.body || {}).to });
    res.json({ ok: true, id: sent.id });
  } catch (err) {
    if (err.status === 400) throw err;
    throw bad(err.message, 422); // shown in Settings as it is (Resend's own reason)
  }
}));

module.exports = router;
