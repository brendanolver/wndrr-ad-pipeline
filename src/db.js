const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
const { hashPassword } = require('./lib/passwordHash');

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is not set. Provision a Postgres instance and set it (Railway does this automatically).');
}

const useSsl = process.env.PGSSL !== 'disable' && process.env.NODE_ENV === 'production';

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: useSsl ? { rejectUnauthorized: false } : false,
});

// The real team accounts this app is seeded with (see schema.sql's Users &
// Auth comment for why this lives in JS, not schema.sql: hashing needs
// Node's crypto, not plain SQL). Runs on every boot, guarded to only ever
// insert a user once (by email) -- adding a real invite/admin flow is
// explicitly out of scope for V1, so this is the only way new accounts get
// created right now. Initial password is today's shared APP_PASSWORD, so
// nobody's access changes the moment this ships; anyone can be given a real
// distinct password later via a direct DB update (no reset flow yet).
// Round 11 added Angus/Jake/Tllestio/Ronit (the four named users who didn't
// already exist) with the roles/restrictions the brief's initial access
// matrix calls for; the five who already existed (Max/Steve/Sheridan/Mark/
// Lucy) have their role correction and Mark's module restrictions handled
// as one-time guarded migrations in schema.sql instead, since this array is
// only ever consulted for a brand-new insert, never to update an existing
// row -- these entries are kept in sync with that same target state purely
// so a from-scratch environment seeds correctly without relying on the
// schema.sql guard's "old role was creative" condition ever having applied.
// restrictedModules (optional): module_key values seeded into
// user_module_restrictions the moment this account is first created --
// never re-applied afterward (see the loop below), so an admin's later
// edit in Settings is never overwritten by a future redeploy.
//
// Production-readiness audit correction: this array previously also carried
// a `testPassword` per user plus a second migration loop that overwrote any
// account still hashing the shared APP_PASSWORD with that hardcoded numeric
// value. That was written on the mistaken assumption that this branch could
// never reach production. It can (production deploys from `main`, and this
// branch fast-forwards onto it), and `main` already has six of these exact
// accounts live with real APP_PASSWORD-derived hashes -- so that migration
// would have silently overwritten real production passwords on first boot.
// Removed entirely. Every account (existing or newly seeded) now only ever
// gets the shared APP_PASSWORD at seed time, exactly as it always did before
// Round 12 -- individual passwords are set afterward, per person, via
// Settings -> Users -> Reset Password (PATCH /users/:id/password), which
// only ever runs on an explicit admin action, never at boot.
// Angus, Jake and Ronit were removed from the team (v1.6.8): they are no longer seeded, and the one-time change at the end of schema.sql deactivates the existing accounts.
const SEED_USERS = [
  { name: 'Brendan', email: 'brendan@kohindustries.com', role: 'admin' },
  { name: 'Max', email: 'max@kohindustries.com', role: 'admin' },
  { name: 'Steve', email: 'steve@kohindustries.com', role: 'lead', restrictedModules: ['ai-builder'] },
  { name: 'Sheridan', email: 'sheridan@kohindustries.com', role: 'lead', restrictedModules: ['ai-builder'] },
  { name: 'Mark', email: 'mark@kohindustries.com', role: 'member', restrictedModules: ['planning', 'board', 'admin', 'ai-builder'] },
  { name: 'Lucy', email: 'lucy@kohindustries.com', role: 'admin' },
  { name: 'Tllestio', email: 'tllestio@kohindustries.com', role: 'member', restrictedModules: ['planning', 'board', 'admin', 'ai-builder'] },
];

async function seedUsersAndBackfill() {
  const appPassword = process.env.APP_PASSWORD;
  if (!appPassword) return; // Nothing to seed an initial password from -- skip until it's set.

  for (const u of SEED_USERS) {
    const existing = await pool.query('SELECT id FROM users WHERE email = $1', [u.email]);
    if (existing.rows.length) continue;
    const inserted = await pool.query(
      'INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id',
      [u.name, u.email, hashPassword(appPassword), u.role]
    );
    // Only reached for a row that didn't exist a moment ago -- safe to seed
    // unconditionally, this can never re-fire for this account again.
    for (const moduleKey of u.restrictedModules || []) {
      await pool.query(
        'INSERT INTO user_module_restrictions (user_id, module_key) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [inserted.rows[0].id, moduleKey]
      );
    }
  }

  // Link (or create) each seed user's content_creators row -- see
  // schema.sql's comment on content_creators.user_id. Never overwrites an
  // existing row's is_default/size defaults, only fills in the link.
  for (const u of SEED_USERS) {
    const userResult = await pool.query('SELECT id FROM users WHERE email = $1', [u.email]);
    const userId = userResult.rows[0] && userResult.rows[0].id;
    if (!userId) continue;

    const ccResult = await pool.query(
      'SELECT id, user_id FROM content_creators WHERE user_id = $1 OR LOWER(name) = LOWER($2)',
      [userId, u.name]
    );
    if (ccResult.rows.length) {
      if (!ccResult.rows[0].user_id) {
        await pool.query('UPDATE content_creators SET user_id = $1 WHERE id = $2', [userId, ccResult.rows[0].id]);
      }
      continue;
    }
    await pool.query(
      'INSERT INTO content_creators (name, user_id) VALUES ($1, $2) ON CONFLICT (name) DO NOTHING',
      [u.name, userId]
    );
  }

  // Best-effort backfill of created_by_user_id on historical shoot_plan_items
  // by matching their plain-text creator name to a user -- never overwrites
  // an already-linked row.
  await pool.query(`
    UPDATE shoot_plan_items spi SET created_by_user_id = u.id
    FROM users u WHERE spi.created_by_user_id IS NULL AND LOWER(spi.creator) = LOWER(u.name)
  `);
}

// One-time account removal (v1.6.8): Angus, Jake and Ronit are no longer part of the team. Their accounts are DEACTIVATED, never deleted, so every record that refers to them (who created or
// owned what) keeps its history: they can no longer log in (auth only accepts active users) and they drop out of every user list and the Module Access matrix. The marker row makes this
// fire exactly once, so if an admin ever re-activates one of them by hand a later deploy will not undo that. They are also removed from SEED_USERS above so a new environment does not
// create them. Reversible with: UPDATE users SET active = true WHERE email = '...'.
const ONE_TIME_CHANGES_SQL = `
CREATE TABLE IF NOT EXISTS app_one_time_changes (
  change_key TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM app_one_time_changes WHERE change_key = 'deactivate-users-angus-jake-ronit') THEN
    UPDATE users SET active = false, updated_at = now()
     WHERE email IN ('angus@kohindustries.com', 'jake@kohindustries.com', 'ronit@kohindustries.com') AND active = true;
    INSERT INTO app_one_time_changes (change_key) VALUES ('deactivate-users-angus-jake-ronit');
  END IF;
END $$;
`;

async function runMigrations() {
  const schema = fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8');
  await pool.query(schema);
  await seedUsersAndBackfill();
  await pool.query(ONE_TIME_CHANGES_SQL);
  // UGC module: its own additive, idempotent file (docs/ugc-module.md), after the users and app_one_time_changes it refers to exist.
  await pool.query(fs.readFileSync(path.join(__dirname, '..', 'db', 'ugc.sql'), 'utf8'));
  // v3.0.7, once: Genre and Avatar lines move out of creators' Notes into their own fields. A failure changes nothing, is logged, and is
  // tried again on the next boot: it never stops the app starting.
  try {
    const r = await require('./lib/ugc/creatorTags').moveFromNotesOnce(pool);
    if (r.ran) console.log(`UGC: Genre and Avatar moved out of Notes for ${r.moved} creator(s).`);
  } catch (err) {
    console.error('UGC: moving Genre and Avatar out of Notes failed; nothing changed, it runs again next boot:', err.message);
  }

  if (process.env.SEED_EXAMPLE_DATA === 'true') {
    const seed = fs.readFileSync(path.join(__dirname, '..', 'db', 'seed.sql'), 'utf8');
    await pool.query(seed);
  }
}

module.exports = { pool, runMigrations };
