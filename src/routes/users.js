const express = require('express');
const { pool } = require('../db');
const { ALL_MODULE_KEYS, requireAdmin } = require('../lib/permissions');
const { hashPassword } = require('../lib/passwordHash');
const { CONCEPT_ASSIGNEES } = require('../lib/statuses');
const { cleanAssigneeName } = require('../lib/myAds');

const router = express.Router();

// Read-only for V1 -- no invite/create/deactivate UI yet (per the brief).
// Seed accounts are managed via src/db.js's seedUsersAndBackfill(); this
// just exposes them for anything that wants a real users list (rather
// than the narrower content_creators one) later.
router.get('/', async (req, res, next) => {
  try {
    const result = await pool.query(
      'SELECT id, name, email, role, active FROM users WHERE active = true ORDER BY name ASC'
    );
    res.json(result.rows);
  } catch (err) {
    next(err);
  }
});

// Round 11 Settings "User Management" surface -- admin-only (see the
// brief, item 13: "Only Admin users should be able to manage user
// permissions"). Separate route from the plain GET / above (which any
// authenticated user can already call and which nothing currently
// restricts) rather than changing that one's contract, since exposing
// every user's module-restriction list is a bigger disclosure than a
// plain name/email/role directory.
router.get('/manage', requireAdmin, async (req, res, next) => {
  try {
    const usersResult = await pool.query(
      'SELECT id, name, email, role, active, assignee_name, makes_all_ads FROM users WHERE active = true ORDER BY name ASC'
    );
    const restrictionsResult = await pool.query('SELECT user_id, module_key FROM user_module_restrictions');
    const restrictedByUser = new Map();
    for (const row of restrictionsResult.rows) {
      if (!restrictedByUser.has(row.user_id)) restrictedByUser.set(row.user_id, []);
      restrictedByUser.get(row.user_id).push(row.module_key);
    }
    res.json({
      module_keys: ALL_MODULE_KEYS,
      assignee_roster: CONCEPT_ASSIGNEES, // v2.4.1: the Assigned To names a person can go by (Make my ads)
      // has_password is always true today (users.password_hash is NOT NULL,
      // every account is seeded with one) -- returned explicitly anyway so
      // the Settings table's Password column has a real field to read
      // rather than hardcoding "Set", and so a future invite flow that
      // creates a passwordless account has somewhere to report "Needs
      // Setup" without a frontend change.
      users: usersResult.rows.map((u) => ({ ...u, restricted_modules: restrictedByUser.get(u.id) || [], has_password: true })),
    });
  } catch (err) {
    next(err);
  }
});

// Replaces a user's whole restricted-module set (never a partial merge --
// the Settings checkbox grid always submits its full current state, same
// "the client sends the complete picture" pattern as hook_variations/
// reference_links elsewhere in this app) and optionally their role in the
// same call. Admin-only, same guard as GET /manage above.
router.patch('/:id/access', requireAdmin, async (req, res, next) => {
  // v2.4.2: the early 400s used to release the client and then finally released it again (pg-pool throws, the app stopped)
  const client = await pool.connect();
  try {
    const { role, restricted_modules } = req.body || {};
    // v2.4.1: the Assigned To name this person goes by (Make my ads on a drop); null / '' clears it
    const hasAssignee = Boolean(req.body) && Object.prototype.hasOwnProperty.call(req.body, 'assignee_name');
    const assigneeName = hasAssignee ? cleanAssigneeName(req.body.assignee_name) : undefined;
    if (hasAssignee && assigneeName === undefined) {
      return res.status(400).json({ error: `Assigned To name must be one of: ${CONCEPT_ASSIGNEES.join(', ')}` });
    }
    // v2.4.2: Make all ads on a drop (every concept with footage, not just theirs)
    const makesAllAds = req.body ? req.body.makes_all_ads : undefined;
    if (makesAllAds !== undefined && typeof makesAllAds !== 'boolean') {
      return res.status(400).json({ error: 'makes_all_ads must be true or false' });
    }
    if (role !== undefined && !['admin', 'marketing', 'creative', 'viewer', 'lead', 'member'].includes(role)) {
      return res.status(400).json({ error: 'Invalid role' });
    }
    if (restricted_modules !== undefined) {
      if (!Array.isArray(restricted_modules) || restricted_modules.some((m) => !ALL_MODULE_KEYS.includes(m))) {
        return res.status(400).json({ error: `restricted_modules must be an array of: ${ALL_MODULE_KEYS.join(', ')}` });
      }
    }

    await client.query('BEGIN');
    if (role !== undefined) {
      await client.query('UPDATE users SET role = $1, updated_at = now() WHERE id = $2', [role, req.params.id]);
    }
    if (hasAssignee) {
      // one person per name: whoever had it before loses it
      if (assigneeName) await client.query('UPDATE users SET assignee_name = NULL, updated_at = now() WHERE lower(assignee_name) = lower($1) AND id <> $2', [assigneeName, req.params.id]);
      await client.query('UPDATE users SET assignee_name = $1, updated_at = now() WHERE id = $2', [assigneeName, req.params.id]);
    }
    if (makesAllAds !== undefined) await client.query('UPDATE users SET makes_all_ads = $1, updated_at = now() WHERE id = $2', [makesAllAds, req.params.id]);
    if (restricted_modules !== undefined) {
      await client.query('DELETE FROM user_module_restrictions WHERE user_id = $1', [req.params.id]);
      for (const moduleKey of restricted_modules) {
        await client.query(
          'INSERT INTO user_module_restrictions (user_id, module_key) VALUES ($1, $2)',
          [req.params.id, moduleKey]
        );
      }
    }
    const result = await client.query('SELECT id, name, email, role, active, assignee_name, makes_all_ads FROM users WHERE id = $1', [req.params.id]);
    if (!result.rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'User not found' });
    }
    await client.query('COMMIT');
    res.json({ ...result.rows[0], restricted_modules: restricted_modules !== undefined ? restricted_modules : undefined });
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
});

// Admin-settable password reset -- lets an admin give someone a new
// password without ever reading their old one back (no route anywhere
// returns password_hash). Uses the same hashPassword() every login already
// verifies against (src/lib/passwordHash.js), so this changes who can SET a
// password, not how login itself checks one -- src/auth.js and the
// /api/auth/login flow are untouched. Admin-only, same guard as the routes
// above.
router.patch('/:id/password', requireAdmin, async (req, res, next) => {
  try {
    const { new_password } = req.body || {};
    if (typeof new_password !== 'string' || new_password.length < 4) {
      return res.status(400).json({ error: 'Password must be at least 4 characters' });
    }
    const result = await pool.query(
      'UPDATE users SET password_hash = $1, updated_at = now() WHERE id = $2 RETURNING id',
      [hashPassword(new_password), req.params.id]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'User not found' });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
