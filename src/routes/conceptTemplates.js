// v2.5.5: Settings › Creative Playbook › Edit templates (/api/concept-templates). A concept with its edit template on is edited like its
// Creative Playbook example, shot for shot (lib/conceptTemplates.js). Here the team sees what the video maker wrote down, turns a concept's
// template on or off, types corrections in their own words, and has the example studied again. v2.5.9: and gives a product type its own
// example (a tee ad for tees).
const express = require('express');
const { pool } = require('../db');
const templates = require('../lib/conceptTemplates');

const router = express.Router();

const wrap = (handler) => async (req, res, next) => {
  try {
    await handler(req, res);
  } catch (err) {
    if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: err.message });
    next(err);
  }
};
const idOf = (req) => Number(req.params.id) || 0;

router.get('/', wrap(async (req, res) => {
  res.json(await templates.list(pool));
}));

// turn one on for a Creative Playbook concept: { concept_name }
router.post('/', wrap(async (req, res) => {
  await templates.turnOn(pool, (req.body || {}).concept_name, req.user.id);
  res.status(201).json(await templates.list(pool));
}));

// { is_on?, team_notes? }
router.put('/:id(\\d+)', wrap(async (req, res) => {
  await templates.update(pool, idOf(req), req.body || {}, req.user.id);
  res.json(await templates.list(pool));
}));

// Study again: the next ad of the concept studies the example afresh
router.post('/:id(\\d+)/restudy', wrap(async (req, res) => {
  await templates.restudy(pool, idOf(req), req.user.id);
  res.json(await templates.list(pool));
}));

// v2.5.9: a different example per product type. { product_type, meta_ad } (the ad's id or its Ads Manager link)
router.post('/:id(\\d+)/examples', wrap(async (req, res) => {
  const added = await templates.addTypeExample(pool, idOf(req), req.body || {}, req.user.id);
  res.status(201).json({ ...(await templates.list(pool)), added });
}));

// ?product_type=X takes one type off it; without, the whole example goes (those types copy the Playbook example again)
router.delete('/:id(\\d+)/examples/:exampleId(\\d+)', wrap(async (req, res) => {
  await templates.removeTypeExample(pool, idOf(req), Number(req.params.exampleId), req.query.product_type || null);
  res.json(await templates.list(pool));
}));

router.post('/:id(\\d+)/examples/:exampleId(\\d+)/restudy', wrap(async (req, res) => {
  await templates.restudyTypeExample(pool, idOf(req), Number(req.params.exampleId));
  res.json(await templates.list(pool));
}));

module.exports = router;
