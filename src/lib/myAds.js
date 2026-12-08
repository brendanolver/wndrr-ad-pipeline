// v2.4.1: Make my ads (WNDRR, 9 Dec 2026: "the user puts the footage into the FOOTAGE IN folder, then per drop there is a button the user can press
// which generates all their ads which are assigned to them ... only worry about the ads that the sign in is assigned to").
// Who is signed in -> their Assigned To name (users.assignee_name, Settings › Users › Edit) -> every video concept on the drop assigned to that name
// (product concepts and Overall Drop Creative). Each one with footage in its own FOOTAGE IN folder and no ads yet gets 1 ad, made one after another
// by the cloud video maker. The route is routes/aiCloud.js (/mine). Pure helpers here, plus the one-time fill of the obvious names.
const { CONCEPT_ASSIGNEES } = require('./statuses');

const VIDEOS_EACH = 1; // the team's choice: 1 ad per concept (quicker, less to check); Make ads on a concept still offers 5
const NICKNAMES = { sheridan: 'Shez' };

const key = (v) => String(v == null ? '' : v).trim().toLowerCase();

// "Sheridan Licciardi" -> 'Shez'; "Mark ..." -> 'Mark'; "Steven" -> 'Steve'. null when it isn't clear.
function guessAssigneeName(userName, roster = CONCEPT_ASSIGNEES) {
  const first = key(String(userName || '').split(/\s+/)[0]);
  if (!first) return null;
  const nick = NICKNAMES[first];
  if (nick && roster.some((r) => key(r) === key(nick))) return roster.find((r) => key(r) === key(nick));
  const hits = roster.filter((r) => key(r) === first || (key(r).length >= 3 && first.startsWith(key(r))));
  return hits.length === 1 ? hits[0] : null;
}

// Each Assigned To name goes to one person at most: a name two people would get is left for an admin to set.
function fillPlan(users, roster = CONCEPT_ASSIGNEES) {
  const taken = new Set(users.map((u) => key(u.assignee_name)).filter(Boolean));
  const guesses = users.filter((u) => !u.assignee_name).map((u) => ({ id: u.id, name: guessAssigneeName(u.name, roster) })).filter((g) => g.name && !taken.has(key(g.name)));
  const count = new Map();
  guesses.forEach((g) => count.set(key(g.name), (count.get(key(g.name)) || 0) + 1));
  return guesses.filter((g) => count.get(key(g.name)) === 1);
}

const CHANGE_KEY = 'assignee-names-2026-12-09';
const LOCK_KEY = 815011;

async function fillAssigneeNames(pool) {
  const { runOnce, inTransaction } = require('./playbookRefresh');
  return runOnce(pool, CHANGE_KEY, LOCK_KEY, (client) => inTransaction(client, async () => {
    const users = (await client.query('SELECT id, name, assignee_name FROM users WHERE active = true ORDER BY id')).rows;
    const plan = fillPlan(users);
    for (const p of plan) await client.query('UPDATE users SET assignee_name = $1, updated_at = now() WHERE id = $2 AND assignee_name IS NULL', [p.name, p.id]);
    return { set: plan.map((p) => `${users.find((u) => u.id === p.id).name} = ${p.name}`) };
  }));
}

async function assigneeOf(db, userId) {
  return (await whoOf(db, userId)).assignee;
}

// v2.4.2 (WNDRR, 9 Dec 2026: "myself and max can also see the make ads button ... it will just make ads for any of the drop that has footage"):
// a person with users.makes_all_ads (Settings › Users › Edit › Make all ads on a drop) gets every video concept on the drop, whoever it's
// assigned to; everyone else gets the ones assigned to their Assigned To name. { assignee, all }
async function whoOf(db, userId) {
  const r = (await db.query('SELECT assignee_name, makes_all_ads FROM users WHERE id = $1', [userId])).rows[0] || {};
  return { assignee: r.assignee_name || null, all: r.makes_all_ads === true };
}

// Switched on once, for the two people WNDRR named (Lucy and Max), by first name. Admins change it in Settings › Users after that.
const ALL_ADS_CHANGE_KEY = 'make-all-ads-2026-12-09';
const ALL_ADS_LOCK_KEY = 815012;
const ALL_ADS_FIRST_NAMES = ['lucy', 'max'];

async function turnOnAllAds(pool) {
  const { runOnce, inTransaction } = require('./playbookRefresh');
  return runOnce(pool, ALL_ADS_CHANGE_KEY, ALL_ADS_LOCK_KEY, (client) => inTransaction(client, async () => {
    const users = (await client.query('SELECT id, name FROM users WHERE active = true ORDER BY id')).rows;
    const on = users.filter((u) => ALL_ADS_FIRST_NAMES.includes(key(String(u.name || '').split(/\s+/)[0])));
    for (const u of on) await client.query('UPDATE users SET makes_all_ads = true, updated_at = now() WHERE id = $1', [u.id]);
    return { on: on.map((u) => u.name) };
  }));
}

// One concept's footage from ONE listing of the drop's whole FOOTAGE IN folder (Dropbox entries, recursive), so a drop with many concepts
// is still one Dropbox look: { videos, songs: [{ name, path }] } for the files inside folderPath (any depth).
function footageIn(entries, folderPath, { videoFile, songFile }) {
  const inside = `${String(folderPath || '').toLowerCase().replace(/\/+$/, '')}/`;
  const files = (entries || []).filter((e) => e && e['.tag'] === 'file' && !String(e.name || '').startsWith('.')
    && String(e.path_lower || String(e.path_display || '').toLowerCase()).startsWith(inside));
  return {
    videos: files.filter((e) => videoFile.test(e.name)).length,
    songs: files.filter((e) => songFile.test(e.name)).map((e) => ({ name: e.name, path: e.path_display })),
  };
}

// A valid Assigned To name for a person ('' / null clears it); undefined when it isn't one of the roster.
function cleanAssigneeName(value, roster = CONCEPT_ASSIGNEES) {
  if (value === null || key(value) === '') return null;
  return roster.find((r) => key(r) === key(value));
}

// What happens to one concept: 'ready' (gets an ad), 'no_footage', 'has_ads' (a finished set it hasn't hidden) or 'busy' (being made).
function statusOf({ footageVideos = 0, busy = false, adsShown = 0 }) {
  if (busy) return 'busy';
  if (adsShown > 0) return 'has_ads';
  if (!footageVideos) return 'no_footage';
  return 'ready';
}

module.exports = {
  VIDEOS_EACH, NICKNAMES, CHANGE_KEY, LOCK_KEY, guessAssigneeName, fillPlan, fillAssigneeNames, assigneeOf, cleanAssigneeName, statusOf,
  whoOf, ALL_ADS_CHANGE_KEY, ALL_ADS_LOCK_KEY, ALL_ADS_FIRST_NAMES, turnOnAllAds, footageIn,
};
