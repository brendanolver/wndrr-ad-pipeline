'use strict';
// UGC Tracker (docs/ugc-module.md, "UGC Tracker"): the creator pipeline, the four targets and the rows the Tracker table shows.
// Everything the page shows is worked out here from the creator, brief, content and Meta rows already stored: nothing is typed in twice and
// nothing is estimated. Reads and writes ugc_* tables only (the Performance numbers read the stored Meta data).

const jobLib = require('./job');
const store = require('./store');

const { InputError } = store;
const TZ = 'Australia/Melbourne';
const DAY_MS = 86400000;

// ---------- vocabularies ----------
const TYPES = ['prospect', 'trial', 'rotational', 'retained'];
// The stored keys never change (they are in the KPI queries and the history); only what people read does.
const TYPE_LABEL = { prospect: 'New creator', trial: 'Trial creator', rotational: 'Existing creator', retained: 'Monthly retainer' };
const TYPE_RANK = { retained: 0, rotational: 1, trial: 2, prospect: 3 };

// The statuses a creator can be given by hand (stored in recruitment_stage), in order. Which ones are offered depends on the creator's type
// (STATUSES_BY_TYPE below). While a creator has an open brief the brief's own status is shown instead, so the two never disagree.
const STAGES = [
  { key: 'shortlisted', label: 'Not contacted' },
  { key: 'contacted', label: 'Awaiting reply' },
  { key: 'responded', label: 'Replied' },
  { key: 'in_discussion', label: 'In discussion' },
  { key: 'awaiting_approval', label: 'Awaiting approval' },
  { key: 'trial_commissioned', label: 'Trial commissioned' },
  { key: 'trial_completed', label: 'Trial completed' },
  { key: 'performance_review', label: 'In review' },
  { key: 'rebooked_retained', label: 'Rebooked or retained' },
  { key: 'planning_brief', label: 'No content planned' },
  { key: 'retainer_ongoing', label: 'No content planned' },
  { key: 'renewal_due', label: 'Renewal due' },
];
// Three stored stages mean "nothing set": Shortlisted (a new creator we haven't contacted), Planning next brief and Retainer in place (an existing creator or
// retainer with no open brief). They are shown, and offered, as the empty status (Not contacted / No content planned) and stay valid so nothing stored is lost.
const NO_STATUS = ['shortlisted', 'planning_brief', 'retainer_ongoing'];
// What each type of creator can be set to by hand besides the empty status: new creators work through outreach to a trial; a trial runs to its
// evaluation; existing creators and retainers are mostly driven by their briefs, so they only need the in-between states.
const STATUSES_BY_TYPE = {
  prospect: ['contacted', 'responded', 'in_discussion', 'awaiting_approval', 'trial_commissioned'],
  trial: ['trial_commissioned', 'trial_completed', 'performance_review', 'rebooked_retained'],
  rotational: ['in_discussion', 'performance_review'],
  retained: ['renewal_due', 'performance_review'],
};
const STAGE_KEYS = STAGES.map((s) => s.key);
const STAGE_LABEL = Object.fromEntries(STAGES.map((s) => [s.key, s.label]));
// Relationship: whether they are on the working list. Separate from the type, so an existing creator can go inactive and keep being an existing creator.
const RELATIONSHIPS = ['active', 'inactive', 'archived'];
const RELATIONSHIP_LABEL = { active: 'Active', inactive: 'Inactive', archived: 'Archived' };
const DEFAULT_REVIEW_DAYS = 30;

// What a creator in each stage shows as Status when there is no brief to show instead, and the next action suggested until someone writes their own.
const STAGE_STATUS = {
  shortlisted: { tone: 'neutral', action: 'Send introduction' },
  contacted: { tone: 'amber', action: 'Follow up' },
  responded: { tone: 'blue', action: 'Continue the conversation' },
  in_discussion: { tone: 'blue', action: 'Confirm rates and deliverables' },
  awaiting_approval: { tone: 'amber', action: 'Approve trial' },
  trial_commissioned: { tone: 'purple', action: 'Send the brief' },
  trial_completed: { tone: 'green', action: 'Evaluate performance' },
  performance_review: { tone: 'amber', action: 'Decide: rebook, retain or stop' },
  rebooked_retained: { tone: 'green', action: 'Plan next brief' },
  planning_brief: { tone: 'neutral', action: 'Plan next brief' },
  retainer_ongoing: { tone: 'neutral', action: 'Plan next brief' },
  renewal_due: { tone: 'amber', action: 'Discuss the renewal' },
};
// No status set: a new creator we haven't contacted, or anyone else with nothing planned.
const NONE = {
  prospect: { label: 'Not contacted', tone: 'neutral', action: 'Send introduction' },
  other: { label: 'No content planned', tone: 'neutral', action: 'Plan next brief' },
};
// While a creator has an open brief the Status is the brief's own (it follows the brief, so the two can't disagree), worded for the tracker. Each has a
// suggested next action. A brief status not listed (Approved, Changes requested, Needs attention...) keeps its own wording and the brief's own next action.
const BRIEF_STATUS = {
  'Draft brief': { label: 'Brief in progress', tone: 'amber', action: 'Finalise brief' },
  'Brief ready': { label: 'Brief in progress', tone: 'amber', action: 'Finalise brief' },
  'Brief sent': { label: 'Brief sent', tone: 'blue', action: 'Check delivery progress' },
  Ordered: { label: 'Stock in transit', tone: 'blue', action: 'Confirm stock received' },
  Shipped: { label: 'Stock in transit', tone: 'blue', action: 'Confirm stock received' },
  Delivered: { label: 'Awaiting content', tone: 'blue', action: 'Check delivery progress' },
  'Content due': { label: 'In production', tone: 'green', action: 'Check production progress' },
  'Content received': { label: 'Content received', tone: 'purple', action: 'Review content' },
};

// The four targets on the Tracker. period says how often they reset.
const TARGET_KEYS = ['contacted', 'trialled', 'delivered', 'retained'];
const TARGET_PERIODS = { contacted: 'weekly', trialled: 'monthly', delivered: 'monthly', retained: 'quarterly' };

// ---------- dates (Melbourne, whole days as YYYY-MM-DD) ----------
const pad = (n) => String(n).padStart(2, '0');
const isoOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const ms = (day) => Date.parse(`${day}T00:00:00Z`);
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && Number.isFinite(ms(v));
const isMonth = (v) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(v || ''));
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function monthRange(ym) {
  const [y, m] = ym.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { since: `${y}-${pad(m)}-01`, until: `${y}-${pad(m)}-${pad(last)}` };
}
function quarterRange(ym) {
  const [y, m] = ym.split('-').map(Number);
  const q = Math.floor((m - 1) / 3);
  return { since: `${y}-${pad(q * 3 + 1)}-01`, until: monthRange(`${y}-${pad(q * 3 + 3)}`).until, label: `Q${q + 1} ${y}` };
}
// Monday to Sunday around a day.
function weekRange(day) {
  const dow = (new Date(ms(day)).getUTCDay() + 6) % 7;
  return { since: isoOf(ms(day) - dow * DAY_MS), until: isoOf(ms(day) + (6 - dow) * DAY_MS) };
}
const dayLabel = (day) => { const [, m, d] = day.split('-').map(Number); return `${d} ${MONTHS[m - 1]}`; };

// ---------- the rules for changing a creator's pipeline fields (pure) ----------
const has = (o, k) => o != null && Object.prototype.hasOwnProperty.call(o, k);
const clean = (v, max, label) => {
  if (v == null) return null;
  const t = String(v).trim();
  if (t.length > max) throw new InputError(`${label} is too long (${max} characters at most).`);
  return t || null;
};
const oneOf = (v, list, label) => {
  if (!list.includes(v)) throw new InputError(`${label} isn't one of: ${list.join(', ')}.`);
  return v;
};
const dayOrNull = (v, label) => {
  if (v == null || v === '') return null;
  if (!isDay(v)) throw new InputError(`${label} must be a date (YYYY-MM-DD).`);
  return String(v);
};
const urlOrNull = (v, label) => {
  const t = clean(v, 500, label);
  if (!t) return null;
  if (!/^https?:\/\/\S+$/i.test(t)) throw new InputError(`${label} must be a web link starting with https://`);
  return t;
};

// What changing a creator's tracking fields does. `before` is the creator row, `input` the request; returns the columns to set, the history
// lines to write and a stage-history row (or null). Throws an InputError for a change the rules don't allow. Pure: the caller writes it.
//   - Status (stage): contacted sets first_contacted_at ONCE; a reply sets responded_at; Trial commissioned needs the trial approved first and is refused
//     for a creator who is not Active (inactive or archived: reactivate first). Only a Prospect or Trial creator starts a NEW trial (trial_commissioned_at), so an existing rotational
//     or retained creator is never counted as a new trial.
//   - Type: Retained needs the person to say whether this is a NEW retainer or an existing one, so an existing retainer never counts as new.
function planChange(before, input, { now = new Date(), userId = null } = {}) {
  const set = {};
  const events = [];
  let stageRow = null;
  const nowIso = now.toISOString();
  const type = before.creator_type || (before.status === 'prospect' ? 'prospect' : 'rotational');

  if (has(input, 'next_action')) set.next_action = clean(input.next_action, 300, 'Next action');
  if (has(input, 'next_follow_up_on')) set.next_follow_up_on = dayOrNull(input.next_follow_up_on, 'Action due');
  // Marking the action done clears it and its date (so it is no longer overdue or due) and goes on record. The suggestion for the status shows again.
  if (input.complete_action === true) {
    if (before.next_action || before.next_follow_up_on) events.push({ kind: 'tracker', message: `Action done${before.next_action ? `: ${before.next_action}` : ''}.` });
    set.next_action = null;
    set.next_follow_up_on = null;
  }
  if (has(input, 'profile_image_url')) set.profile_image_url = urlOrNull(input.profile_image_url, 'Profile image link');
  if (has(input, 'portfolio_url')) set.portfolio_url = urlOrNull(input.portfolio_url, 'Portfolio link');
  if (has(input, 'monthly_commitment')) {
    const v = input.monthly_commitment;
    if (v == null || v === '') set.monthly_commitment = null;
    else {
      const n = Number(v);
      if (!Number.isInteger(n) || n < 1 || n > 1000) throw new InputError('The monthly commitment is a whole number of ads, 1 to 1000.');
      set.monthly_commitment = n;
    }
  }
  if (has(input, 'first_contacted_on')) {
    const d = dayOrNull(input.first_contacted_on, 'First contacted');
    set.first_contacted_at = d ? `${d}T12:00:00+10:00` : null;
    events.push({ kind: 'tracker', message: d ? `First contacted: ${dayLabel(d)}.` : 'First contacted date cleared.' });
  }

  // Whether they are on the working list is the creator's relationship (setRelationship), not a field changed here. A trial is only for an Active creator.
  const relationship = before.relationship || 'active';
  const notActive = () => `${RELATIONSHIP_LABEL[relationship]} creators can't be commissioned. Reactivate them first.`;

  // ----- stage -----
  if (has(input, 'recruitment_stage')) {
    const to = input.recruitment_stage == null || input.recruitment_stage === '' ? null : oneOf(input.recruitment_stage, STAGE_KEYS, 'Status');
    if (to !== (before.recruitment_stage || null)) {
      if (to === 'trial_commissioned') {
        if (relationship !== 'active') throw new InputError(notActive(), 409);
        const approved = Boolean(before.trial_approved_at) || input.approve_trial === true;
        if (!approved) throw new InputError('Approve this trial before commissioning it.', 409);
        if (!before.trial_approved_at) {
          set.trial_approved_at = nowIso;
          set.trial_approved_by_user_id = userId;
          events.push({ kind: 'tracker', message: 'Trial approved.' });
        }
        // Only a creator we are trialling for the first time starts a counted trial.
        if (['prospect', 'trial'].includes(type) && !before.trial_commissioned_at) set.trial_commissioned_at = nowIso;
        if (type === 'prospect') set.creator_type = 'trial';
      }
      set.recruitment_stage = to;
      set.stage_changed_at = nowIso;
      if (to === 'contacted') {
        if (!before.first_contacted_at && !has(set, 'first_contacted_at')) set.first_contacted_at = nowIso;
        set.last_contacted_at = nowIso;
      }
      if (['responded', 'in_discussion', 'awaiting_approval'].includes(to) && !before.responded_at) set.responded_at = nowIso;
      if (to === 'trial_completed' && !before.trial_completed_at) set.trial_completed_at = nowIso;
      stageRow = { from: before.recruitment_stage || null, to, outcome: null };
      const none = (type === 'prospect' ? NONE.prospect : NONE.other).label;
      events.push({ kind: 'tracker', message: `Status: ${before.recruitment_stage ? STAGE_LABEL[before.recruitment_stage] : none} → ${to ? STAGE_LABEL[to] : none}.` });
    }
  } else if (input.approve_trial === true && !before.trial_approved_at) {
    if (relationship !== 'active') throw new InputError(`${RELATIONSHIP_LABEL[relationship]} creators can't be approved for a trial. Reactivate them first.`, 409);
    set.trial_approved_at = nowIso;
    set.trial_approved_by_user_id = userId;
    events.push({ kind: 'tracker', message: 'Trial approved.' });
  }

  // ----- type -----
  if (has(input, 'creator_type')) {
    const to = oneOf(input.creator_type, TYPES, 'Type');
    if (to === 'retained' && type !== 'retained') {
      if (relationship !== 'active') throw new InputError(`${RELATIONSHIP_LABEL[relationship]} creators can't be made monthly retainers. Reactivate them first.`, 409);
      if (typeof input.retained_is_new !== 'boolean') throw new InputError('Say whether this is a new retainer or an existing one, so existing retainers are not counted as new.');
      const since = dayOrNull(input.retained_since, 'Retained since') || (input.retained_is_new ? jobLib.melbourneToday(now) : null);
      set.creator_type = 'retained';
      set.retained_is_new = input.retained_is_new;
      set.retained_since = since;
      events.push({ kind: 'tracker', message: `Type: ${TYPE_LABEL[type]} → ${TYPE_LABEL.retained}${input.retained_is_new ? ' (new retainer)' : ' (existing retainer)'}.` });
    } else if (to !== (before.creator_type || null)) {
      set.creator_type = to;
      if (to !== type) events.push({ kind: 'tracker', message: `Type: ${TYPE_LABEL[type]} → ${TYPE_LABEL[to]}.` });
    }
  } else if (type === 'retained' && (has(input, 'retained_since') || typeof input.retained_is_new === 'boolean')) {
    if (has(input, 'retained_since')) set.retained_since = dayOrNull(input.retained_since, 'Retained since');
    if (typeof input.retained_is_new === 'boolean') set.retained_is_new = input.retained_is_new;
  }
  return { set, events, stageRow };
}

// The write behind planChange. Returns the creator as the Tracker shows it.
async function updateTracking(db, id, input, userId) {
  const before = await store.getCreator(db, id);
  const plan = planChange(before, input || {}, { userId });
  const keys = Object.keys(plan.set);
  if (keys.length) {
    await db.query(`UPDATE ugc_creators SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`, [id, ...Object.values(plan.set)]);
  }
  if (plan.stageRow) {
    await db.query('INSERT INTO ugc_stage_history (creator_id, from_stage, to_stage, outcome, user_id) VALUES ($1, $2, $3, $4, $5)',
      [id, plan.stageRow.from, plan.stageRow.to, plan.stageRow.outcome, userId || null]);
  }
  for (const e of plan.events) await store.logEvent(db, { creatorId: id, kind: e.kind, message: e.message, userId });
  return store.getCreator(db, id);
}

// Change whether a creator is on the working list: Active, Inactive (not pursuing now, may revisit: no reply, temporarily unavailable) or Archived (no
// intention of working with them again). An optional reason is kept as the note and in their history. Nothing is deleted, the type and stage are left
// alone, and no KPI query looks at the relationship, so a count is the same before and after. A monthly retainer stays Active while the agreement is in
// place: end it first by changing their type. Archived also sets the creator status to Archived (the existing rule that stops new briefs and gifts);
// leaving Archived brings them back as Active (or as a new creator if they have never had a brief).
async function setRelationship(db, id, input, userId) {
  const before = await store.getCreator(db, id);
  const to = oneOf(input && input.relationship, RELATIONSHIPS, 'Classification');
  const note = clean(input && input.note, 500, 'Reason');
  const from = before.relationship || 'active';
  const type = before.creator_type || (before.status === 'prospect' ? 'prospect' : 'rotational');
  if (to === from) {
    if (note !== null && has(input, 'note') && note !== (before.relationship_note || null)) await db.query('UPDATE ugc_creators SET relationship_note = $2, updated_at = now() WHERE id = $1', [id, note]);
    return store.getCreator(db, id);
  }
  if (type === 'retained' && to !== 'active') {
    throw new InputError(`${before.name} is a monthly retainer, so they stay Active while the agreement is in place. End the retainer first (change their type), then make them ${RELATIONSHIP_LABEL[to].toLowerCase()}.`, 409);
  }
  let status = before.status;
  if (to === 'archived') status = 'archived';
  else if (before.status === 'archived') {
    const n = (await db.query('SELECT COUNT(*)::int AS n FROM ugc_briefs WHERE creator_id = $1', [id])).rows[0].n;
    status = n > 0 ? 'active' : 'prospect';
  }
  await db.query(
    `UPDATE ugc_creators SET relationship = $2, relationship_note = $3, relationship_changed_at = now(), relationship_changed_by_user_id = $4, status = $5, updated_at = now() WHERE id = $1`,
    [id, to, note, userId || null, status]);
  const verb = to === 'active' ? 'Reactivated' : to === 'inactive' ? 'Made inactive' : 'Archived';
  await store.logEvent(db, { creatorId: id, kind: 'relationship', message: `${verb}${note ? `: ${note}` : '.'} Their history is kept.`, userId });
  return store.getCreator(db, id);
}

// A message sent to, or received from, a creator. Outreach and follow-ups move last_contacted_at; only the FIRST outreach sets first_contacted_at,
// so a follow-up is never counted as a new creator contacted. A reply marks them as responded. A note records history and changes no date.
const CHANNELS = ['email', 'instagram', 'tiktok', 'phone', 'other'];
const CONTACT_KINDS = ['outreach', 'follow_up', 'reply', 'note'];
const CONTACT_LABEL = { outreach: 'Reached out', follow_up: 'Followed up', reply: 'Heard back', note: 'Note' };
async function logContact(db, id, input, userId) {
  const before = await store.getCreator(db, id);
  const kind = oneOf(input && input.kind, CONTACT_KINDS, 'Kind');
  const channel = input.channel ? oneOf(input.channel, CHANNELS, 'Channel') : null;
  const note = clean(input.note, 1000, 'Note');
  const followUp = has(input, 'next_follow_up_on') ? dayOrNull(input.next_follow_up_on, 'Action due') : undefined;
  if (kind === 'note' && !note) throw new InputError('Write the note.');
  const set = {};
  const extra = [];
  const now = new Date().toISOString();
  if (kind === 'outreach' || kind === 'follow_up') {
    if (before.relationship === 'archived') throw new InputError('Archived creators aren\'t contacted. Reactivate them first.', 409);
    set.last_contacted_at = now;
    if (kind === 'outreach' && !before.first_contacted_at) set.first_contacted_at = now;
    else if (kind === 'outreach') extra.push('Already contacted before: not counted as new outreach.');
    if (!before.recruitment_stage || before.recruitment_stage === 'shortlisted') { set.recruitment_stage = 'contacted'; set.stage_changed_at = now; }
  } else if (kind === 'reply') {
    set.last_contacted_at = now;
    if (!before.responded_at) set.responded_at = now;
    if (!before.recruitment_stage || ['shortlisted', 'contacted'].includes(before.recruitment_stage)) { set.recruitment_stage = 'responded'; set.stage_changed_at = now; }
  }
  if (followUp !== undefined) set.next_follow_up_on = followUp;
  const keys = Object.keys(set);
  if (keys.length) await db.query(`UPDATE ugc_creators SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`, [id, ...Object.values(set)]);
  if (set.recruitment_stage && set.recruitment_stage !== before.recruitment_stage) {
    await db.query('INSERT INTO ugc_stage_history (creator_id, from_stage, to_stage, outcome, user_id) VALUES ($1, $2, $3, NULL, $4)', [id, before.recruitment_stage || null, set.recruitment_stage, userId || null]);
  }
  const text = `${CONTACT_LABEL[kind]}${channel ? ` by ${channel}` : ''}${note ? `: ${note}` : '.'}`;
  await store.logEvent(db, { creatorId: id, kind: kind === 'note' ? 'note' : 'contact', message: text, userId });
  return { creator: await store.getCreator(db, id), notes: extra };
}

// ---------- the targets ----------
async function getTargets(db) {
  const rows = (await db.query('SELECT key, target, period, note, starts_on, updated_at FROM ugc_targets')).rows.map(store.plainDates);
  const by = new Map(rows.map((r) => [r.key, r]));
  return TARGET_KEYS.map((k) => by.get(k) || { key: k, target: 0, period: TARGET_PERIODS[k], note: null, starts_on: null });
}
async function saveTargets(db, input, userId) {
  const list = Array.isArray(input) ? input : input && input.targets;
  if (!Array.isArray(list) || !list.length) throw new InputError('Send the targets to change.');
  for (const t of list) {
    const key = oneOf(t && t.key, TARGET_KEYS, 'Target');
    const n = Number(t.target);
    if (!Number.isInteger(n) || n < 0 || n > 100000) throw new InputError('A target is a whole number, 0 or more.');
    const note = has(t, 'note') ? clean(t.note, 80, 'Note') : undefined;
    const startsOn = has(t, 'starts_on') ? dayOrNull(t.starts_on, 'Target starts') : undefined;
    await db.query(
      `INSERT INTO ugc_targets (key, target, period, note, starts_on, updated_by_user_id) VALUES ($1, $2, $3, $4, $6, $5)
       ON CONFLICT (key) DO UPDATE SET target = EXCLUDED.target, ${note === undefined ? '' : 'note = EXCLUDED.note, '}${startsOn === undefined ? '' : 'starts_on = EXCLUDED.starts_on, '}updated_by_user_id = EXCLUDED.updated_by_user_id, updated_at = now()`,
      [key, n, TARGET_PERIODS[key], note === undefined ? null : note, userId || null, startsOn === undefined ? null : startsOn]);
  }
  return getTargets(db);
}

// How many days without activity before an active creator is flagged for review (never changes anyone's classification by itself).
async function getSettings(db) {
  const r = (await db.query("SELECT value FROM ugc_tracker_settings WHERE key = 'review_days'")).rows[0];
  return { review_days: r ? r.value : DEFAULT_REVIEW_DAYS };
}
async function saveSettings(db, input, userId) {
  const n = Number(input && input.review_days);
  if (!Number.isInteger(n) || n < 1 || n > 3650) throw new InputError('Review after is a whole number of days, 1 to 3650.');
  await db.query(
    `INSERT INTO ugc_tracker_settings (key, value, updated_by_user_id) VALUES ('review_days', $1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by_user_id = EXCLUDED.updated_by_user_id, updated_at = now()`, [n, userId || null]);
  return getSettings(db);
}

// ---------- the four numbers (counted from the creators and the approved content) ----------
const LOCAL = `(%s AT TIME ZONE '${TZ}')::date`;
const local = (col) => LOCAL.replace('%s', col);

// contacted: creators whose FIRST outreach was in the week. trialled: trials that were approved and commissioned in the month (a new creator's first
// trial only). delivered: edited videos approved in the month (the newest version of each deliverable, on a brief that isn't deleted or cancelled).
// retained: creators currently retained whose NEW retainer started in the quarter (existing retainers are never new).
async function kpiNumbers(db, w) {
  const [c, t, d, r] = await Promise.all([
    db.query(`SELECT COUNT(*)::int AS n FROM ugc_creators WHERE first_contacted_at IS NOT NULL AND ${local('first_contacted_at')} BETWEEN $1 AND $2`, [w.contacted.since, w.contacted.until]),
    db.query(`SELECT COUNT(*)::int AS n FROM ugc_creators WHERE trial_commissioned_at IS NOT NULL AND trial_approved_at IS NOT NULL AND ${local('trial_commissioned_at')} BETWEEN $1 AND $2`, [w.trialled.since, w.trialled.until]),
    db.query(
      `SELECT COUNT(*)::int AS n FROM (
         SELECT DISTINCT ON (x.brief_id, x.deliverable) x.status, x.reviewed_at
           FROM ugc_content x JOIN ugc_briefs b ON b.id = x.brief_id
          WHERE b.deleted_at IS NULL AND b.status <> 'cancelled' AND x.deliverable LIKE 'video-%'
          ORDER BY x.brief_id, x.deliverable, x.created_at DESC, x.id DESC) cur
        WHERE cur.status IN ('approved', 'sent_to_meta') AND cur.reviewed_at IS NOT NULL AND ${local('cur.reviewed_at')} BETWEEN $1 AND $2`, [w.delivered.since, w.delivered.until]),
    db.query("SELECT COUNT(*)::int AS n FROM ugc_creators WHERE creator_type = 'retained' AND retained_is_new AND retained_since BETWEEN $1 AND $2", [w.retained.since, w.retained.until]),
  ]);
  return { contacted: c.rows[0].n, trialled: t.rows[0].n, delivered: d.rows[0].n, retained: r.rows[0].n };
}

// Each card has its own period and its own position in time, so the four cards never depend on one another. offset is how many periods back from the
// card's current one (0 = current, -1 = the one before). A target can start on a date (the retained target starts in Q1 2027): until then the card's
// current period is the first one it applies to (Q1 2027 while it is still December 2026), and it can't be moved back past the start.
const MAX_BACK = 520;
function shiftWindow(period, anchor, n) {
  if (period === 'weekly') return weekRange(isoOf(ms(anchor) + n * 7 * DAY_MS));
  const [y, m] = anchor.slice(0, 7).split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + (period === 'monthly' ? n : 3 * n), 1));
  const ym = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
  return period === 'monthly' ? monthRange(ym) : quarterRange(ym);
}
function windowFor(target, today, offset = 0) {
  const start = target.starts_on ? String(target.starts_on).slice(0, 10) : null;
  let anchor = today;
  let clamped = false;
  if (start && shiftWindow(target.period, anchor, 0).until < start) { anchor = start; clamped = true; }
  const n = Number.isInteger(offset) ? Math.max(-MAX_BACK, Math.min(0, offset)) : 0;
  const win = shiftWindow(target.period, anchor, n);
  const prev = shiftWindow(target.period, anchor, n - 1);
  return { win, offset: n, clamped: clamped && n === 0, can_prev: n > -MAX_BACK && (!start || prev.until >= start), can_next: n < 0 };
}
const yearOf = (day) => day.slice(0, 4);
// The period written out under a card: "29 Dec – 4 Jan 2027", "December 2026", "Q1 2027 · Jan – Mar".
function periodText(period, win) {
  if (period === 'weekly') return `${dayLabel(win.since)} – ${dayLabel(win.until)} ${yearOf(win.until)}`;
  if (period === 'monthly') return `${MONTH_NAMES[Number(win.since.slice(5, 7)) - 1]} ${yearOf(win.since)}`;
  return `${win.label || quarterRange(win.since.slice(0, 7)).label} · ${MONTHS[Number(win.since.slice(5, 7)) - 1]} – ${MONTHS[Number(win.until.slice(5, 7)) - 1]}`;
}
const PERIOD_NOUN = { weekly: 'week', monthly: 'month', quarterly: 'quarter' };

// opts.offsets: { contacted: -1, ... } moves each card on its own (the page has no shared month any more).
async function kpis(db, opts = {}) {
  const today = opts.today || jobLib.melbourneToday();
  const targets = await getTargets(db);
  const offs = opts.offsets || {};
  const wins = Object.fromEntries(targets.map((t) => [t.key, windowFor(t, today, Number(offs[t.key]) || 0)]));
  const n = await kpiNumbers(db, Object.fromEntries(targets.map((t) => [t.key, wins[t.key].win])));
  const cards = targets.map((t) => {
    const w = wins[t.key];
    const done = n[t.key];
    const win = w.win;
    return {
      key: t.key, target: t.target, period: t.period, note: t.note || null, starts_on: t.starts_on || null, count: done, range: { since: win.since, until: win.until },
      period_text: periodText(t.period, win), starts_note: w.clamped ? `Target starts ${dayLabel(String(t.starts_on).slice(0, 10))} ${yearOf(String(t.starts_on))}` : null,
      window_label: win.label || null, offset: w.offset, is_current: w.offset === 0, can_prev: w.can_prev, can_next: w.can_next, noun: PERIOD_NOUN[t.period],
      pct: t.target > 0 ? Math.min(100, Math.round((done / t.target) * 100)) : null,
      pct_actual: t.target > 0 ? Math.round((done / t.target) * 100) : null,
    };
  });
  return { today, cards };
}

// ---------- the table ----------
// Where a creator sits in the default order, so the ones needing attention come first: 1 something overdue (an action or a content delivery), 2 something
// due today, 3 something scheduled ahead, 4 nothing scheduled. `date` orders within a group (the oldest overdue date first, then the soonest).
function attentionOf(actionDue, contentDate, contentOverdue, today) {
  const dates = [actionDue, contentDate].filter(Boolean);
  const overdue = dates.filter((d) => d < today);
  if (overdue.length || contentOverdue) return { bucket: 1, date: overdue.sort()[0] || contentDate || today };
  if (dates.includes(today)) return { bucket: 2, date: today };
  const ahead = dates.filter((d) => d > today).sort();
  if (ahead.length) return { bucket: 3, date: ahead[0] };
  return { bucket: 4, date: '9999-12-31' };
}
const byAttention = (a, b) => (a.attention.bucket - b.attention.bucket) || a.attention.date.localeCompare(b.attention.date) || a.name.localeCompare(b.name);

// One row per creator: who, type, the one Status, the brief they are on, ads delivered, content due, the next action and when it is due, all from
// what is stored. Monthly retainers with a commitment show received-this-month against it, because one brief can't ask for more than 20 videos.
//   Status: while a creator has an open brief, the brief's own status (set on the brief, so it can't disagree); otherwise the status chosen by hand for
//   their type (STATUSES_BY_TYPE); a creator who is Inactive or Archived shows that, with the status they were at kept in `was`.
//   Needs follow-up: the next action is due today or earlier, or an open brief needs chasing. Overdue: content is past its due date, or the action's due
//   date has passed. Needs review: an Active creator with no activity for `reviewDays` (only a flag, nothing is reclassified).
function rowFor(c, jobs, monthReceived, today, { reviewDays = DEFAULT_REVIEW_DAYS, lastActivity = null } = {}) {
  const type = c.creator_type || (c.status === 'prospect' ? 'prospect' : 'rotational');
  const relationship = c.relationship || 'active';
  const open = jobs.filter((j) => !j.state.closed);
  open.sort((a, b) => (a.state.priority - b.state.priority) || String(a.state.sort_date).localeCompare(String(b.state.sort_date)) || (b.id - a.id));
  const brief = open[0] || null;
  const stage = c.recruitment_stage || null;
  const actionDue = c.next_follow_up_on ? String(c.next_follow_up_on).slice(0, 10) : null;
  const chasing = open.some((j) => j.state.filters && j.state.filters.needs_chasing);
  const contentOverdue = open.some((j) => Number(j.state.overdue_days) > 0);

  // The status set by hand. Shortlisted, Planning next brief and Retainer in place are the empty status (see NO_STATUS).
  const stageKey = stage && !NO_STATUS.includes(stage) ? stage : null;
  const none = type === 'prospect' ? NONE.prospect : NONE.other;
  const briefMap = brief ? BRIEF_STATUS[brief.state.stage.label] || null : null;
  let status;
  if (relationship !== 'active') status = { key: relationship, label: RELATIONSHIP_LABEL[relationship], tone: 'neutral', source: 'relationship', editable: false, was: stageKey ? STAGE_LABEL[stageKey] : none.label };
  else if (brief) status = { key: stageKey, label: briefMap ? briefMap.label : brief.state.stage.label, tone: briefMap ? briefMap.tone : brief.state.stage.tone, source: 'brief', editable: false };
  else if (stageKey) status = { key: stageKey, label: STAGE_LABEL[stageKey], tone: STAGE_STATUS[stageKey].tone, source: 'stage', editable: true };
  else status = { key: null, label: none.label, tone: none.tone, source: 'default', editable: true };

  let deliverables = null;
  if (type === 'retained' && c.monthly_commitment) deliverables = { received: monthReceived || 0, agreed: c.monthly_commitment, basis: 'month' };
  else if (brief) deliverables = { received: brief.state.counts.videos_received != null ? brief.state.counts.videos_received : brief.state.counts.received, agreed: Number(brief.videos_requested) || brief.state.counts.videos || 0, basis: 'brief' };

  // The action suggested for the status. It follows the status as it changes, and only shows while nobody has written an action of their own: a typed action
  // is never replaced by it (the page asks first when the status changes under one). Marking an action done clears it, and the suggestion shows again.
  // A finished brief that only waits for its gift says whether the stock is in yet; one still being written says that first.
  let suggested = '';
  const stock = brief && brief.state.stock ? brief.state.stock.state : null;
  const toOrder = Boolean(stock) && ['send_gift', 'await_stock'].includes((brief.state.next_action || {}).key);
  if (relationship === 'active' && toOrder) suggested = stock === 'ready' ? 'Order the stock: it is in' : 'Wait for the stock to arrive';
  else if (relationship === 'active') suggested = brief ? (briefMap ? briefMap.action : brief.state.next_action.label) : stageKey ? STAGE_STATUS[stageKey].action : none.action;
  let nextAction;
  if (c.next_action) nextAction = { text: c.next_action, source: 'manual', suggested };
  else if (!suggested) nextAction = { text: '', source: 'none', suggested };
  else nextAction = { text: suggested, source: brief && !briefMap ? 'brief' : 'suggested', suggested };

  const actionOverdue = Boolean(actionDue) && actionDue < today;
  const actionToday = Boolean(actionDue) && actionDue <= today;
  const actionState = !actionDue ? 'none' : actionDue < today ? 'overdue' : actionDue === today ? 'today' : 'upcoming';
  // The latest activity as a Melbourne calendar day (lastActivity() hands it over as YYYY-MM-DD; an ISO timestamp is read by its date).
  const lastDay = lastActivity ? (lastActivity instanceof Date ? lastActivity.toISOString() : String(lastActivity)).slice(0, 10) : null;
  const idleDays = lastDay && isDay(lastDay) ? Math.max(0, Math.round((ms(today) - ms(lastDay)) / DAY_MS)) : null;
  const archived = relationship === 'archived';
  const contentDate = brief && brief.due_date ? String(brief.due_date).slice(0, 10) : null;

  return {
    id: c.id, name: c.name, instagram_handle: c.instagram_handle, profile_image_url: c.profile_image_url, email: c.email,
    type, type_label: TYPE_LABEL[type], stage: stageKey, stage_label: stageKey ? STAGE_LABEL[stageKey] : null, status_none_label: none.label,
    relationship, relationship_label: RELATIONSHIP_LABEL[relationship], relationship_note: c.relationship_note || null, relationship_changed_at: c.relationship_changed_at || null,
    archived, monthly_commitment: c.monthly_commitment || null, trial_approved: Boolean(c.trial_approved_at),
    current_brief: brief ? { id: brief.id, label: brief.short_label || brief.label || 'Brief', due_date: brief.due_date ? String(brief.due_date).slice(0, 10) : null, stock } : null,
    open_briefs: open.length,
    deliverables,
    content_due: brief && brief.due_date ? { date: String(brief.due_date).slice(0, 10), overdue: Number(brief.state.overdue_days) > 0, brief_id: brief.id } : null,
    status, status_options: STATUSES_BY_TYPE[type].map((k) => ({ key: k, label: STAGE_LABEL[k] })),
    next_action: nextAction, action_due: actionDue, action_overdue: actionOverdue, action_state: actionState,
    attention: attentionOf(actionDue, contentDate, contentOverdue, today),
    first_contacted_at: c.first_contacted_at, last_contacted_at: c.last_contacted_at,
    last_activity_at: lastActivity, idle_days: idleDays,
    needs_review: relationship === 'active' && idleDays != null && idleDays >= reviewDays,
    filters: {
      needs_follow_up: !archived && (actionToday || chasing),
      overdue: !archived && (actionOverdue || contentOverdue),
      needs_review: relationship === 'active' && idleDays != null && idleDays >= reviewDays,
    },
  };
}

// Videos received this month (the newest version of each deliverable, unless rejected), per creator: what a retained creator's
// monthly commitment is measured against. One query for the table and the drawer, so they can never disagree.
async function monthReceived(db, today, creatorId = null) {
  const rows = (await db.query(
    `SELECT b.creator_id, COUNT(*)::int AS n FROM (
       SELECT DISTINCT ON (x.brief_id, x.deliverable) x.brief_id, x.status, x.created_at
         FROM ugc_content x JOIN ugc_briefs bb ON bb.id = x.brief_id
        WHERE bb.deleted_at IS NULL AND bb.status <> 'cancelled' AND x.deliverable LIKE 'video-%'
        ORDER BY x.brief_id, x.deliverable, x.created_at DESC, x.id DESC) cur
       JOIN ugc_briefs b ON b.id = cur.brief_id
      WHERE cur.status <> 'rejected' AND to_char(cur.created_at AT TIME ZONE '${TZ}', 'YYYY-MM') = $1 AND ($2::int IS NULL OR b.creator_id = $2)
      GROUP BY b.creator_id`, [today.slice(0, 7), creatorId])).rows;
  return new Map(rows.map((r) => [r.creator_id, r.n]));
}

// The latest thing recorded for each creator, for the review flag: their own history (calls, notes, status changes, briefs sent, content, shipments),
// their briefs' history, content received, outreach and status changes, or being added. Changing a creator's classification is itself recorded.
async function lastActivity(db) {
  const rows = (await db.query(
    `SELECT c.id, to_char((GREATEST(c.created_at, c.last_contacted_at, c.stage_changed_at, c.relationship_changed_at,
        (SELECT MAX(e.created_at) FROM ugc_events e WHERE e.creator_id = c.id OR e.brief_id IN (SELECT b.id FROM ugc_briefs b WHERE b.creator_id = c.id)),
        (SELECT MAX(x.created_at) FROM ugc_content x JOIN ugc_briefs b ON b.id = x.brief_id WHERE b.creator_id = c.id),
        (SELECT MAX(b.created_at) FROM ugc_briefs b WHERE b.creator_id = c.id)) AT TIME ZONE '${TZ}')::date, 'YYYY-MM-DD') AS at
       FROM ugc_creators c`)).rows;
  return new Map(rows.map((r) => [r.id, r.at]));
}

async function listRows(db, { today = jobLib.melbourneToday() } = {}) {
  const [creators, jobs, month, settings, activity] = await Promise.all([
    db.query('SELECT * FROM ugc_creators ORDER BY lower(name), id').then((r) => r.rows.map(store.plainDates)),
    store.listJobs(db, { includeClosed: false, today }),
    monthReceived(db, today),
    getSettings(db),
    lastActivity(db),
  ]);
  const byCreator = new Map();
  for (const j of jobs) byCreator.set(j.creator_id, [...(byCreator.get(j.creator_id) || []), j]);
  return creators.map((c) => rowFor(c, byCreator.get(c.id) || [], month.get(c.id), today, { reviewDays: settings.review_days, lastActivity: activity.get(c.id) }))
    .sort(byAttention);
}

// ---------- Performance (stored Meta data only) ----------
// A creator's ads: those Ad Matching named them as Creator, ads typed on their content, and ads their content became through Meta Upload.
const CREATOR_ADS_SQL = `
  SELECT c.id AS creator_id, m.meta_ad_id FROM ugc_creators c
    JOIN meta_ad_classifications m ON m.creator_name IS NOT NULL AND lower(regexp_replace(btrim(m.creator_name), '\\s+', ' ', 'g')) = lower(regexp_replace(btrim(c.name), '\\s+', ' ', 'g'))
  UNION SELECT b.creator_id, x.meta_ad_id FROM ugc_content x JOIN ugc_briefs b ON b.id = x.brief_id WHERE x.meta_ad_id IS NOT NULL
  UNION SELECT b.creator_id, mu.meta_ad_id FROM ugc_content x JOIN ugc_briefs b ON b.id = x.brief_id JOIN meta_uploads mu ON mu.id = x.meta_upload_id WHERE mu.meta_ad_id IS NOT NULL`;
const round2 = (n) => Math.round(n * 100) / 100;
function figures(r) {
  const spend = Number(r.spend) || 0;
  const purchases = Number(r.purchases) || 0;
  const value = Number(r.purchase_value) || 0;
  return { spend, purchases, purchase_value: value, roas: spend > 0 ? round2(value / spend) : null, cpa: purchases > 0 ? round2(spend / purchases) : null };
}
async function performanceTable(db, days = 90) {
  const d = Number.isInteger(Number(days)) ? Math.max(7, Math.min(730, Number(days))) : 90;
  const rows = (await db.query(
    `WITH ads AS (${CREATOR_ADS_SQL})
     SELECT c.id, c.name, COALESCE(c.creator_type, CASE WHEN c.status = 'prospect' THEN 'prospect' ELSE 'rotational' END) AS type, c.status, c.relationship,
            COUNT(DISTINCT ads.meta_ad_id)::int AS ads, COUNT(DISTINCT i.meta_ad_id)::int AS ads_with_results,
            COALESCE(SUM(i.spend), 0)::float AS spend, COALESCE(SUM(i.purchases), 0)::bigint AS purchases, COALESCE(SUM(i.purchase_value), 0)::float AS purchase_value
       FROM ugc_creators c LEFT JOIN ads ON ads.creator_id = c.id
       LEFT JOIN meta_ad_insights_daily i ON i.meta_ad_id = ads.meta_ad_id AND i.insight_date >= (CURRENT_DATE - $1::int)
      GROUP BY c.id ORDER BY COALESCE(SUM(i.spend), 0) DESC, lower(c.name)`, [d])).rows;
  return { days: d, creators: rows.map((r) => ({ id: r.id, name: r.name, type: r.type, archived: r.relationship === 'archived', ads: r.ads, ads_with_results: r.ads_with_results, ...figures(r) })) };
}
// One creator's ads, with the concept Ad Matching gave each, and their results. Only ads that are known to be theirs are listed.
async function creatorAds(db, creatorId, days = 90) {
  const d = Number.isInteger(Number(days)) ? Math.max(7, Math.min(730, Number(days))) : 90;
  const rows = (await db.query(
    `WITH ads AS (SELECT meta_ad_id FROM (${CREATOR_ADS_SQL}) a WHERE creator_id = $1)
     SELECT a.meta_ad_id, m.ad_name, m.effective_status, cl.concept_label,
            COALESCE(SUM(i.spend), 0)::float AS spend, COALESCE(SUM(i.purchases), 0)::bigint AS purchases, COALESCE(SUM(i.purchase_value), 0)::float AS purchase_value
       FROM ads a JOIN meta_ads m ON m.meta_ad_id = a.meta_ad_id LEFT JOIN meta_ad_classifications cl ON cl.meta_ad_id = a.meta_ad_id
       LEFT JOIN meta_ad_insights_daily i ON i.meta_ad_id = a.meta_ad_id AND i.insight_date >= (CURRENT_DATE - $2::int)
      GROUP BY a.meta_ad_id, m.ad_name, m.effective_status, cl.concept_label ORDER BY COALESCE(SUM(i.spend), 0) DESC, a.meta_ad_id`, [creatorId, d])).rows;
  const ads = rows.map((r) => ({ meta_ad_id: r.meta_ad_id, name: r.ad_name, status: r.effective_status, concept: r.concept_label || null, ...figures(r) }));
  const byConcept = new Map();
  for (const a of ads) {
    const k = a.concept || 'No concept yet';
    const e = byConcept.get(k) || { concept: k, ads: 0, spend: 0, purchases: 0, purchase_value: 0 };
    e.ads += 1; e.spend += a.spend; e.purchases += a.purchases; e.purchase_value += a.purchase_value;
    byConcept.set(k, e);
  }
  return { days: d, ads, concepts: [...byConcept.values()].map((e) => ({ ...e, ...figures(e) })).sort((a, b) => b.spend - a.spend) };
}

// Is outreach steady, and is it turning into trials? By the week of FIRST contact: how many were reached, how many replied, how many went on to an approved,
// commissioned trial. (Counted from the dates on the creators, so a creator is in the week they were first contacted, whatever happened later.)
async function outreachByWeek(db, { weeks = 8, today = jobLib.melbourneToday() } = {}) {
  const n = Math.max(1, Math.min(26, Number(weeks) || 8));
  const first = weekRange(today).since;
  const since = isoOf(ms(first) - (n - 1) * 7 * DAY_MS);
  const rows = (await db.query(
    `SELECT to_char(date_trunc('week', first_contacted_at AT TIME ZONE '${TZ}'), 'YYYY-MM-DD') AS week,
            COUNT(*)::int AS contacted, COUNT(responded_at)::int AS responded,
            COUNT(*) FILTER (WHERE trial_commissioned_at IS NOT NULL AND trial_approved_at IS NOT NULL)::int AS trials
       FROM ugc_creators WHERE first_contacted_at IS NOT NULL AND ${local('first_contacted_at')} >= $1 GROUP BY 1`, [since])).rows;
  const by = new Map(rows.map((r) => [r.week, r]));
  const out = [];
  for (let i = 0; i < n; i++) {
    const w = isoOf(ms(since) + i * 7 * DAY_MS);
    const r = by.get(w);
    out.push({ week: w, label: `Week of ${dayLabel(w)}`, contacted: r ? r.contacted : 0, responded: r ? r.responded : 0, trials: r ? r.trials : 0 });
  }
  return out.reverse();
}

// Everything the creator drawer shows beyond the profile fields: their briefs (with state), what each has delivered, what is still to come, and the history.
async function creatorDrawer(db, id, { today = jobLib.melbourneToday() } = {}) {
  const creator = await store.getCreator(db, id);
  const [briefs, events, content] = await Promise.all([
    store.listJobs(db, { creatorId: id, includeClosed: true, today }),
    store.creatorEvents(db, id),
    db.query(
      `SELECT x.id, x.brief_id, x.deliverable, x.title, x.kind, x.status, x.created_at, x.reviewed_at, x.meta_ad_id, b.due_date
         FROM ugc_content x JOIN ugc_briefs b ON b.id = x.brief_id WHERE b.creator_id = $1 AND b.deleted_at IS NULL ORDER BY x.created_at DESC, x.id DESC LIMIT 100`, [id]),
  ]);
  // What is still to come: each open brief's deliverables that have nothing received (or were sent back).
  const upcoming = [];
  for (const b of briefs.filter((j) => !j.state.closed && !j.is_draft)) {
    const full = await store.getBrief(db, b.id, { today });
    for (const item of full.state.content.items || []) {
      const cur = item.current;
      if (!cur || ['rejected', 'changes_requested'].includes(cur.status)) {
        upcoming.push({ brief_id: b.id, brief_label: b.short_label || b.label, label: item.label, due_date: b.due_date ? String(b.due_date).slice(0, 10) : null, status: cur ? cur.status : 'missing' });
      }
    }
  }
  const settings = await getSettings(db);
  const row = rowFor(creator, briefs.filter((j) => !j.state.closed), (await monthReceived(db, today, id)).get(id), today, { reviewDays: settings.review_days, lastActivity: (await lastActivity(db)).get(id) });
  return {
    creator, row, briefs: briefs.map((j) => ({ id: j.id, label: j.short_label || j.label, status: j.status, due_date: j.due_date ? String(j.due_date).slice(0, 10) : null, videos_requested: j.videos_requested, fee: j.fee, state: { stage: j.state.stage, closed: j.state.closed, counts: j.state.counts } })),
    events, upcoming,
    content: content.rows.map((x) => ({ id: x.id, brief_id: x.brief_id, deliverable: x.deliverable, label: jobLib.deliverableLabel(x.deliverable) || x.title || 'Content', kind: x.kind, status: x.status, received_at: x.created_at, reviewed_at: x.reviewed_at, meta_ad_id: x.meta_ad_id || null })),
  };
}

module.exports = {
  creatorDrawer, windowFor, attentionOf,
  TYPES, TYPE_LABEL, TYPE_RANK, STAGES, STAGE_KEYS, STAGE_LABEL, STATUSES_BY_TYPE, NO_STATUS, NONE, BRIEF_STATUS, RELATIONSHIPS, RELATIONSHIP_LABEL, DEFAULT_REVIEW_DAYS, STAGE_STATUS, TARGET_KEYS, TARGET_PERIODS, CHANNELS, CONTACT_KINDS,
  weekRange, monthRange, quarterRange, planChange, updateTracking, setRelationship, getSettings, saveSettings, lastActivity, logContact, getTargets, saveTargets, kpis, listRows, rowFor,
  performanceTable, creatorAds, outreachByWeek,
};
