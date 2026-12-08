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

router.put('/:id', wrap(async (req, res) => {
  const f = fields(req.body);
  const r = await pool.query('UPDATE ai_lessons SET lesson = $1, concept_name = $2, updated_at = now() WHERE id = $3', [f.lesson, f.concept, Number(req.params.id) || 0]);
  if (!r.rowCount) throw bad("That lesson isn't there any more.", 404);
  res.json({ lessons: await list() });
}));

router.delete('/:id', wrap(async (req, res) => {
  const r = await pool.query('DELETE FROM ai_lessons WHERE id = $1', [Number(req.params.id) || 0]);
  if (!r.rowCount) throw bad("That lesson isn't there any more.", 404);
  res.json({ lessons: await list() });
}));

module.exports = router;
