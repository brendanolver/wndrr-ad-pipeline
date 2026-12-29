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

// The nine recruitment stages, in order. A creator is closed out with an OUTCOME instead of a stage, so nothing is deleted and the history stays.
const STAGES = [
  { key: 'shortlisted', label: 'Shortlisted' },
  { key: 'contacted', label: 'Contacted' },
  { key: 'responded', label: 'Responded' },
  { key: 'in_discussion', label: 'In discussion' },
  { key: 'awaiting_approval', label: 'Awaiting approval' },
  { key: 'trial_commissioned', label: 'Trial commissioned' },
  { key: 'trial_completed', label: 'Trial completed' },
  { key: 'performance_review', label: 'Performance review' },
  { key: 'rebooked_retained', label: 'Rebooked or retained' },
];
const STAGE_KEYS = STAGES.map((s) => s.key);
const STAGE_LABEL = Object.fromEntries(STAGES.map((s) => [s.key, s.label]));
const OUTCOMES = ['unsuitable', 'declined', 'unresponsive'];
const OUTCOME_LABEL = { unsuitable: 'Unsuitable', declined: 'Declined', unresponsive: 'Unresponsive' };

// What a creator in each stage shows as Status when there is no brief to show instead, and the next action suggested until someone writes their own.
const STAGE_STATUS = {
  shortlisted: { label: 'To contact', tone: 'neutral', action: 'Make first contact' },
  contacted: { label: 'Awaiting reply', tone: 'neutral', action: 'Follow up' },
  responded: { label: 'Replied', tone: 'blue', action: 'Continue the conversation' },
  in_discussion: { label: 'In discussion', tone: 'blue', action: 'Confirm rates and brief' },
  awaiting_approval: { label: 'Awaiting approval', tone: 'amber', action: 'Approve or decline the trial' },
  trial_commissioned: { label: 'Trial commissioned', tone: 'purple', action: 'Send the brief' },
  trial_completed: { label: 'Trial completed', tone: 'green', action: 'Review the results' },
  performance_review: { label: 'In review', tone: 'amber', action: 'Decide: rebook, retain or stop' },
  rebooked_retained: { label: 'Rebooked', tone: 'green', action: 'Plan the next brief' },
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

// The three windows the cards count in, for the month being looked at. The weekly card is the week containing today when the month is
// the current one, otherwise the last week of that month; the monthly cards are the month; the quarterly card is the quarter it falls in.
function periodsFor({ month, today = jobLib.melbourneToday() } = {}) {
  const ym = isMonth(month) ? month : today.slice(0, 7);
  const m = monthRange(ym);
  const anchor = ym === today.slice(0, 7) ? today : m.until;
  const w = weekRange(anchor);
  const q = quarterRange(ym);
  const [y, mo] = ym.split('-').map(Number);
  return {
    month: ym,
    current: ym === today.slice(0, 7),
    weekly: { ...w, label: ym === today.slice(0, 7) ? 'This week' : `Week of ${dayLabel(w.since)}` },
    monthly: { ...m, label: ym === today.slice(0, 7) ? 'This month' : `${MONTHS[mo - 1]} ${y}` },
    quarterly: { since: q.since, until: q.until, label: q.label },
  };
}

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
//   - Stage: contacted sets first_contacted_at ONCE; a reply sets responded_at; Trial commissioned needs the trial approved first and is refused
//     for a creator who was closed out. Only a Prospect or Trial creator starts a NEW trial (trial_commissioned_at), so an existing rotational
//     or retained creator is never counted as a new trial.
//   - Type: Retained needs the person to say whether this is a NEW retainer or an existing one, so an existing retainer never counts as new.
function planChange(before, input, { now = new Date(), userId = null } = {}) {
  const set = {};
  const events = [];
  let stageRow = null;
  const nowIso = now.toISOString();
  const type = before.creator_type || (before.status === 'prospect' ? 'prospect' : 'rotational');

  if (has(input, 'next_action')) set.next_action = clean(input.next_action, 300, 'Next action');
  if (has(input, 'next_follow_up_on')) set.next_follow_up_on = dayOrNull(input.next_follow_up_on, 'Next follow-up');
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

  // ----- outcome (closing a creator out, or reopening them) -----
  if (has(input, 'recruitment_outcome')) {
    const o = input.recruitment_outcome == null || input.recruitment_outcome === '' ? null : oneOf(input.recruitment_outcome, OUTCOMES, 'Outcome');
    set.recruitment_outcome = o;
    if (has(input, 'outcome_note')) set.outcome_note = clean(input.outcome_note, 500, 'Note');
    else if (!o) set.outcome_note = null;
    if (o !== before.recruitment_outcome) {
      set.stage_changed_at = nowIso;
      stageRow = { from: before.recruitment_stage || null, to: before.recruitment_stage || null, outcome: o };
      events.push({ kind: 'tracker', message: o ? `Closed out: ${OUTCOME_LABEL[o]}${set.outcome_note ? ` (${set.outcome_note})` : ''}.` : 'Reopened: no longer closed out.' });
    }
  } else if (has(input, 'outcome_note')) set.outcome_note = clean(input.outcome_note, 500, 'Note');
  const outcome = has(set, 'recruitment_outcome') ? set.recruitment_outcome : before.recruitment_outcome;

  // ----- stage -----
  if (has(input, 'recruitment_stage')) {
    const to = input.recruitment_stage == null || input.recruitment_stage === '' ? null : oneOf(input.recruitment_stage, STAGE_KEYS, 'Stage');
    if (to !== (before.recruitment_stage || null)) {
      if (to === 'trial_commissioned') {
        if (outcome) throw new InputError(`${OUTCOME_LABEL[outcome]} creators can't be commissioned. Reopen them first.`, 409);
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
      stageRow = { from: before.recruitment_stage || null, to, outcome: outcome || null };
      events.push({ kind: 'tracker', message: `Stage: ${before.recruitment_stage ? STAGE_LABEL[before.recruitment_stage] : 'none'} → ${to ? STAGE_LABEL[to] : 'none'}.` });
    }
  } else if (input.approve_trial === true && !before.trial_approved_at) {
    if (outcome) throw new InputError(`${OUTCOME_LABEL[outcome]} creators can't be approved for a trial. Reopen them first.`, 409);
    set.trial_approved_at = nowIso;
    set.trial_approved_by_user_id = userId;
    events.push({ kind: 'tracker', message: 'Trial approved.' });
  }

  // ----- type -----
  if (has(input, 'creator_type')) {
    const to = oneOf(input.creator_type, TYPES, 'Type');
    if (to === 'retained' && type !== 'retained') {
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

// Archive / reactivate, from the tracker. Archiving only moves the creator out of the Active view and stops NEW briefs and gifts for them (the existing
// rule for an archived creator): their briefs, content, notes, stage history and ad results all stay, and none of the KPI queries look at status,
// so a month's counts are the same before and after. Reactivating also reopens anyone who was closed out (declined, unsuitable, unresponsive), because
// the Archived view lists both. A creator who has never had a brief comes back as New, anyone else as Active.
async function setArchived(db, id, archived, userId) {
  const before = await store.getCreator(db, id);
  if (typeof archived !== 'boolean') throw new InputError('Say whether to archive or reactivate.');
  if (archived) {
    if (before.status === 'archived') return before;
    await db.query("UPDATE ugc_creators SET status = 'archived', updated_at = now() WHERE id = $1", [id]);
    await store.logEvent(db, { creatorId: id, kind: 'creator_status', message: `Archived (was ${before.status}). Their history is kept.`, userId });
    return store.getCreator(db, id);
  }
  if (before.recruitment_outcome) await updateTracking(db, id, { recruitment_outcome: null }, userId);
  if (before.status === 'archived') {
    const n = (await db.query('SELECT COUNT(*)::int AS n FROM ugc_briefs WHERE creator_id = $1', [id])).rows[0].n;
    const to = n > 0 ? 'active' : 'prospect';
    await db.query('UPDATE ugc_creators SET status = $2, updated_at = now() WHERE id = $1', [id, to]);
    await store.logEvent(db, { creatorId: id, kind: 'creator_status', message: `Reactivated (${to === 'active' ? 'Active' : 'New creator'}).`, userId });
  }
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
  const followUp = has(input, 'next_follow_up_on') ? dayOrNull(input.next_follow_up_on, 'Next follow-up') : undefined;
  if (kind === 'note' && !note) throw new InputError('Write the note.');
  const set = {};
  const extra = [];
  const now = new Date().toISOString();
  if (kind === 'outreach' || kind === 'follow_up') {
    if (before.recruitment_outcome) throw new InputError(`${OUTCOME_LABEL[before.recruitment_outcome]} creators aren't contacted. Reopen them first.`, 409);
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
  const rows = (await db.query('SELECT key, target, period, note, updated_at FROM ugc_targets')).rows;
  const by = new Map(rows.map((r) => [r.key, r]));
  return TARGET_KEYS.map((k) => by.get(k) || { key: k, target: 0, period: TARGET_PERIODS[k], note: null });
}
async function saveTargets(db, input, userId) {
  const list = Array.isArray(input) ? input : input && input.targets;
  if (!Array.isArray(list) || !list.length) throw new InputError('Send the targets to change.');
  for (const t of list) {
    const key = oneOf(t && t.key, TARGET_KEYS, 'Target');
    const n = Number(t.target);
    if (!Number.isInteger(n) || n < 0 || n > 100000) throw new InputError('A target is a whole number, 0 or more.');
    const note = has(t, 'note') ? clean(t.note, 80, 'Note') : undefined;
    await db.query(
      `INSERT INTO ugc_targets (key, target, period, note, updated_by_user_id) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (key) DO UPDATE SET target = EXCLUDED.target, ${note === undefined ? '' : 'note = EXCLUDED.note, '}updated_by_user_id = EXCLUDED.updated_by_user_id, updated_at = now()`,
      [key, n, TARGET_PERIODS[key], note === undefined ? null : note, userId || null]);
  }
  return getTargets(db);
}

// ---------- the four numbers (counted from the creators and the approved content) ----------
const LOCAL = `(%s AT TIME ZONE '${TZ}')::date`;
const local = (col) => LOCAL.replace('%s', col);

// contacted: creators whose FIRST outreach was in the week. trialled: trials that were approved and commissioned in the month (a new creator's first
// trial only). delivered: edited videos approved in the month (the newest version of each deliverable, on a brief that isn't deleted or cancelled).
// retained: creators currently retained whose NEW retainer started in the quarter (existing retainers are never new).
async function kpiNumbers(db, p) {
  const [c, t, d, r] = await Promise.all([
    db.query(`SELECT COUNT(*)::int AS n FROM ugc_creators WHERE first_contacted_at IS NOT NULL AND ${local('first_contacted_at')} BETWEEN $1 AND $2`, [p.weekly.since, p.weekly.until]),
    db.query(`SELECT COUNT(*)::int AS n FROM ugc_creators WHERE trial_commissioned_at IS NOT NULL AND trial_approved_at IS NOT NULL AND ${local('trial_commissioned_at')} BETWEEN $1 AND $2`, [p.monthly.since, p.monthly.until]),
    db.query(
      `SELECT COUNT(*)::int AS n FROM (
         SELECT DISTINCT ON (x.brief_id, x.deliverable) x.status, x.reviewed_at
           FROM ugc_content x JOIN ugc_briefs b ON b.id = x.brief_id
          WHERE b.deleted_at IS NULL AND b.status <> 'cancelled' AND x.deliverable LIKE 'video-%'
          ORDER BY x.brief_id, x.deliverable, x.created_at DESC, x.id DESC) cur
        WHERE cur.status IN ('approved', 'sent_to_meta') AND cur.reviewed_at IS NOT NULL AND ${local('cur.reviewed_at')} BETWEEN $1 AND $2`, [p.monthly.since, p.monthly.until]),
    db.query("SELECT COUNT(*)::int AS n FROM ugc_creators WHERE creator_type = 'retained' AND retained_is_new AND retained_since BETWEEN $1 AND $2", [p.quarterly.since, p.quarterly.until]),
  ]);
  return { contacted: c.rows[0].n, trialled: t.rows[0].n, delivered: d.rows[0].n, retained: r.rows[0].n };
}

async function kpis(db, opts = {}) {
  const p = periodsFor(opts);
  const [targets, n] = await Promise.all([getTargets(db), kpiNumbers(db, p)]);
  const cards = targets.map((t) => {
    const win = p[t.period];
    const done = n[t.key];
    return {
      key: t.key, target: t.target, period: t.period, note: t.note || null, count: done, range: { since: win.since, until: win.until }, window_label: win.label,
      pct: t.target > 0 ? Math.min(100, Math.round((done / t.target) * 100)) : null,
    };
  });
  return { periods: { month: p.month, current: p.current, weekly: p.weekly, monthly: p.monthly, quarterly: p.quarterly }, cards };
}

// ---------- the table ----------
// One row per creator: who, type, stage, the brief they are on, deliverables, due date, status and the next action, all from what is stored.
// Retained creators with a monthly commitment show received-this-month against it, because one brief can't ask for more than 20 videos.
function rowFor(c, jobs, monthReceived, today) {
  const type = c.creator_type || (c.status === 'prospect' ? 'prospect' : 'rotational');
  const open = jobs.filter((j) => !j.state.closed);
  open.sort((a, b) => (a.state.priority - b.state.priority) || String(a.state.sort_date).localeCompare(String(b.state.sort_date)) || (b.id - a.id));
  const brief = open[0] || null;
  const outcome = c.recruitment_outcome || null;
  const stage = c.recruitment_stage || null;
  const followUp = c.next_follow_up_on ? String(c.next_follow_up_on).slice(0, 10) : null;
  const followUpDue = Boolean(followUp) && followUp <= today && !outcome;
  const chasing = open.some((j) => j.state.filters && j.state.filters.needs_chasing);
  const overdueBrief = open.find((j) => Number(j.state.overdue_days) > 0) || null;

  let status;
  if (outcome) status = { label: OUTCOME_LABEL[outcome], tone: 'neutral' };
  else if (brief) status = { label: brief.state.stage.label, tone: brief.state.stage.tone };
  else if (c.status === 'archived') status = { label: 'Archived', tone: 'neutral' };
  else if (followUpDue) status = { label: 'Needs follow-up', tone: 'amber' };
  else if (stage) status = { label: STAGE_STATUS[stage].label, tone: STAGE_STATUS[stage].tone };
  else status = { label: type === 'prospect' ? 'Not started' : 'No open brief', tone: 'neutral' };

  let deliverables = null;
  if (type === 'retained' && c.monthly_commitment) deliverables = { received: monthReceived || 0, agreed: c.monthly_commitment, basis: 'month' };
  else if (brief) deliverables = { received: brief.state.counts.videos_received != null ? brief.state.counts.videos_received : brief.state.counts.received, agreed: Number(brief.videos_requested) || brief.state.counts.videos || 0, basis: 'brief' };

  let nextAction;
  if (outcome) nextAction = { text: c.outcome_note || '', source: 'outcome' };
  else if (c.next_action) nextAction = { text: c.next_action, source: 'manual' };
  else if (brief) nextAction = { text: brief.state.next_action.label, source: 'brief', key: brief.state.next_action.key };
  else if (stage) nextAction = { text: STAGE_STATUS[stage].action, source: 'stage' };
  else nextAction = { text: '', source: 'none' };

  return {
    id: c.id, name: c.name, instagram_handle: c.instagram_handle, profile_image_url: c.profile_image_url, email: c.email,
    type, type_label: TYPE_LABEL[type], stage, stage_label: stage ? STAGE_LABEL[stage] : null, outcome, outcome_label: outcome ? OUTCOME_LABEL[outcome] : null,
    archived: c.status === 'archived', monthly_commitment: c.monthly_commitment || null, trial_approved: Boolean(c.trial_approved_at),
    current_brief: brief ? { id: brief.id, label: brief.short_label || brief.label || 'Brief', due_date: brief.due_date ? String(brief.due_date).slice(0, 10) : null } : null,
    open_briefs: open.length,
    deliverables,
    due: brief && brief.due_date ? { date: String(brief.due_date).slice(0, 10), overdue: Number(brief.state.overdue_days) > 0 } : null,
    status, next_action: nextAction,
    next_follow_up_on: followUp, follow_up_due: followUpDue,
    first_contacted_at: c.first_contacted_at, last_contacted_at: c.last_contacted_at,
    filters: { needs_follow_up: !outcome && c.status !== 'archived' && (followUpDue || chasing), overdue: !outcome && Boolean(overdueBrief) },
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

async function listRows(db, { today = jobLib.melbourneToday() } = {}) {
  const [creators, jobs, month] = await Promise.all([
    db.query('SELECT * FROM ugc_creators ORDER BY lower(name), id').then((r) => r.rows.map(store.plainDates)),
    store.listJobs(db, { includeClosed: false, today }),
    monthReceived(db, today),
  ]);
  const byCreator = new Map();
  for (const j of jobs) byCreator.set(j.creator_id, [...(byCreator.get(j.creator_id) || []), j]);
  return creators.map((c) => rowFor(c, byCreator.get(c.id) || [], month.get(c.id), today))
    .sort((a, b) => (TYPE_RANK[a.type] - TYPE_RANK[b.type]) || a.name.localeCompare(b.name));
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
     SELECT c.id, c.name, COALESCE(c.creator_type, CASE WHEN c.status = 'prospect' THEN 'prospect' ELSE 'rotational' END) AS type, c.status,
            COUNT(DISTINCT ads.meta_ad_id)::int AS ads, COUNT(DISTINCT i.meta_ad_id)::int AS ads_with_results,
            COALESCE(SUM(i.spend), 0)::float AS spend, COALESCE(SUM(i.purchases), 0)::bigint AS purchases, COALESCE(SUM(i.purchase_value), 0)::float AS purchase_value
       FROM ugc_creators c LEFT JOIN ads ON ads.creator_id = c.id
       LEFT JOIN meta_ad_insights_daily i ON i.meta_ad_id = ads.meta_ad_id AND i.insight_date >= (CURRENT_DATE - $1::int)
      GROUP BY c.id ORDER BY COALESCE(SUM(i.spend), 0) DESC, lower(c.name)`, [d])).rows;
  return { days: d, creators: rows.map((r) => ({ id: r.id, name: r.name, type: r.type, archived: r.status === 'archived', ads: r.ads, ads_with_results: r.ads_with_results, ...figures(r) })) };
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
  const row = rowFor(creator, briefs.filter((j) => !j.state.closed), (await monthReceived(db, today, id)).get(id), today);
  return {
    creator, row, briefs: briefs.map((j) => ({ id: j.id, label: j.short_label || j.label, status: j.status, due_date: j.due_date ? String(j.due_date).slice(0, 10) : null, videos_requested: j.videos_requested, fee: j.fee, state: { stage: j.state.stage, closed: j.state.closed, counts: j.state.counts } })),
    events, upcoming,
    content: content.rows.map((x) => ({ id: x.id, brief_id: x.brief_id, deliverable: x.deliverable, label: jobLib.deliverableLabel(x.deliverable) || x.title || 'Content', kind: x.kind, status: x.status, received_at: x.created_at, reviewed_at: x.reviewed_at, meta_ad_id: x.meta_ad_id || null })),
  };
}

module.exports = {
  creatorDrawer,
  TYPES, TYPE_LABEL, STAGES, STAGE_KEYS, STAGE_LABEL, OUTCOMES, OUTCOME_LABEL, STAGE_STATUS, TARGET_KEYS, TARGET_PERIODS, CHANNELS, CONTACT_KINDS,
  periodsFor, weekRange, monthRange, quarterRange, planChange, updateTracking, setArchived, logContact, getTargets, saveTargets, kpis, listRows, rowFor,
  performanceTable, creatorAds, outreachByWeek,
};
