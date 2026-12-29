// UGC Tracker rules (src/lib/ugc/tracker.js): the periods the four targets count in, what a stage or type change does, and the rows. Pure: no database.
// Every name and date here is made up.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const t = require('../src/lib/ugc/tracker');
const { InputError } = require('../src/lib/ugc/store');

const NOW = new Date('2027-01-12T01:00:00Z'); // Tuesday 12 Jan 2027, 12:00 in Melbourne
const base = (extra = {}) => ({ id: 1, name: 'Alex Sample', status: 'active', creator_type: 'prospect', recruitment_stage: null, recruitment_outcome: null,
  first_contacted_at: null, responded_at: null, trial_approved_at: null, trial_commissioned_at: null, ...extra });
const plan = (before, input) => t.planChange(before, input, { now: NOW, userId: 7 });
const throwsInput = (fn, re) => assert.throws(fn, (e) => e instanceof InputError && re.test(e.message));

const win = (period, today, offset = 0, starts_on = null) => t.windowFor({ period, starts_on }, today, offset);

test('card periods: the weekly card is Monday to Sunday, the monthly cards the month, the quarterly card the quarter', () => {
  assert.deepEqual([win('weekly', '2027-01-12').win.since, win('weekly', '2027-01-12').win.until], ['2027-01-11', '2027-01-17']);
  assert.deepEqual([win('monthly', '2027-01-12').win.since, win('monthly', '2027-01-12').win.until], ['2027-01-01', '2027-01-31']);
  const q = win('quarterly', '2027-01-12').win;
  assert.deepEqual([q.since, q.until, q.label], ['2027-01-01', '2027-03-31', 'Q1 2027']);
  assert.equal(win('monthly', '2027-01-12').offset, 0);
});

test('card periods: each card moves on its own by weeks, months or quarters, across year ends, and never into the future', () => {
  assert.deepEqual([win('weekly', '2027-01-12', -1).win.since, win('weekly', '2027-01-12', -1).win.until], ['2027-01-04', '2027-01-10']);
  assert.deepEqual([win('weekly', '2027-01-12', -3).win.since, win('weekly', '2027-01-12', -3).win.until], ['2026-12-21', '2026-12-27'], 'across the new year');
  assert.deepEqual([win('monthly', '2027-01-12', -1).win.since, win('monthly', '2027-01-12', -1).win.until], ['2026-12-01', '2026-12-31']);
  assert.deepEqual([win('monthly', '2027-03-31', -13).win.since, win('monthly', '2027-03-31', -13).win.until], ['2026-02-01', '2026-02-28']);
  assert.equal(win('quarterly', '2027-01-12', -1).win.label, 'Q4 2026'); assert.equal(win('quarterly', '2027-05-01', 0).win.label, 'Q2 2027');
  assert.equal(win('quarterly', '2027-01-12', -5).win.label, 'Q4 2025');
  assert.equal(win('monthly', '2027-01-12', 0).can_next, false, 'the current period has nothing after it'); assert.equal(win('monthly', '2027-01-12', -1).can_next, true);
  assert.equal(win('monthly', '2027-01-12', 5).offset, 0, 'a request into the future is held at the current period');
  assert.equal(win('monthly', '2027-01-12', 'x').offset, 0);
});

test('card periods: a target that starts on a date cannot be moved back past it, and shows its first period until then', () => {
  const dec = win('quarterly', '2026-12-29', 0, '2027-01-01');
  assert.equal(dec.win.label, 'Q1 2027'); assert.equal(dec.clamped, true); assert.equal(dec.can_prev, false, 'Q4 2026 is before the target starts');
  const jan = win('quarterly', '2027-01-12', 0, '2027-01-01');
  assert.equal(jan.win.label, 'Q1 2027'); assert.equal(jan.clamped, false); assert.equal(jan.can_prev, false);
  const apr = win('quarterly', '2027-05-03', 0, '2027-01-01');
  assert.equal(apr.win.label, 'Q2 2027'); assert.equal(apr.can_prev, true); assert.equal(win('quarterly', '2027-05-03', -1, '2027-01-01').can_prev, false);
  assert.equal(win('quarterly', '2027-05-03', -4, '2027-01-01').win.label, 'Q2 2026', 'a request past the start is still computed (the page keeps the arrow off)');
});

test('stage: Contacted sets first_contacted_at once; a later move back and forward never resets it', () => {
  let r = plan(base(), { recruitment_stage: 'contacted' });
  assert.equal(r.set.recruitment_stage, 'contacted'); assert.ok(r.set.first_contacted_at && r.set.last_contacted_at);
  assert.deepEqual(r.stageRow, { from: null, to: 'contacted', outcome: null });
  const already = base({ recruitment_stage: 'responded', first_contacted_at: '2027-01-05T00:00:00Z' });
  r = plan(already, { recruitment_stage: 'contacted' });
  assert.ok(!('first_contacted_at' in r.set), 'the first contact date is kept');
});

test('stage: a creator moved on without being contacted by us is never counted as new outreach', () => {
  const r = plan(base({ creator_type: 'rotational' }), { recruitment_stage: 'in_discussion' });
  assert.ok(!r.set.first_contacted_at, 'an existing creator keeps no first-contact date');
  assert.ok(r.set.responded_at, 'but the reply is recorded');
});

test('trial: it needs approval first, and an inactive or archived creator cannot be commissioned', () => {
  throwsInput(() => plan(base({ recruitment_stage: 'awaiting_approval' }), { recruitment_stage: 'trial_commissioned' }), /Approve this trial/);
  const ok = plan(base({ recruitment_stage: 'awaiting_approval' }), { recruitment_stage: 'trial_commissioned', approve_trial: true });
  assert.ok(ok.set.trial_approved_at && ok.set.trial_commissioned_at, 'approved and commissioned together');
  assert.equal(ok.set.trial_approved_by_user_id, 7); assert.equal(ok.set.creator_type, 'trial', 'a prospect becomes a trial creator');
  throwsInput(() => plan(base({ relationship: 'archived' }), { recruitment_stage: 'trial_commissioned', approve_trial: true }), /Archived creators can't be commissioned\. Reactivate them first/);
  throwsInput(() => plan(base({ relationship: 'inactive' }), { approve_trial: true }), /Inactive creators can't be approved/);
  assert.ok(plan(base({ relationship: 'active', recruitment_stage: 'awaiting_approval' }), { recruitment_stage: 'trial_commissioned', approve_trial: true }).set.trial_commissioned_at);
  const approved = plan(base({ trial_approved_at: '2027-01-10T00:00:00Z' }), { recruitment_stage: 'trial_commissioned' });
  assert.ok(approved.set.trial_commissioned_at && !approved.set.trial_approved_at, 'an earlier approval is kept, not redone');
});

test('trial: only a first trial for a prospect or trial creator counts as a new trial; rotational and retained creators never do', () => {
  for (const type of ['rotational', 'retained']) {
    const r = plan(base({ creator_type: type }), { recruitment_stage: 'trial_commissioned', approve_trial: true });
    assert.ok(!r.set.trial_commissioned_at, `${type}: not a new trial`); assert.ok(!r.set.creator_type, `${type} stays ${type}`);
  }
  const again = plan(base({ creator_type: 'trial', trial_commissioned_at: '2027-01-02T00:00:00Z', trial_approved_at: '2027-01-01T00:00:00Z' }), { recruitment_stage: 'trial_commissioned' });
  assert.ok(!again.set.trial_commissioned_at, 'the original commissioning date stands');
});

test('the old close-out is no longer set from the page: a creator is Active, Inactive or Archived instead, and a replied-to creator can still be recorded', () => {
  const r = plan(base({ relationship: 'inactive', recruitment_stage: 'responded' }), { next_action: 'Check in after the holidays', next_follow_up_on: '2027-02-01' });
  assert.equal(r.set.next_action, 'Check in after the holidays'); assert.equal(r.set.next_follow_up_on, '2027-02-01');
  throwsInput(() => plan(base({ relationship: 'archived' }), { creator_type: 'retained', retained_is_new: true }), /Reactivate them first/);
  assert.equal(plan(base({ relationship: 'active' }), { creator_type: 'retained', retained_is_new: true }).set.creator_type, 'retained');
});

test('type: Retained must say new or existing, so an existing retainer never counts as new', () => {
  throwsInput(() => plan(base({ creator_type: 'rotational' }), { creator_type: 'retained' }), /new retainer or an existing one/);
  const fresh = plan(base({ creator_type: 'trial' }), { creator_type: 'retained', retained_is_new: true });
  assert.equal(fresh.set.retained_is_new, true); assert.equal(fresh.set.retained_since, '2027-01-12');
  const existing = plan(base({ creator_type: 'rotational' }), { creator_type: 'retained', retained_is_new: false, retained_since: '2025-06-01' });
  assert.equal(existing.set.retained_is_new, false); assert.equal(existing.set.retained_since, '2025-06-01');
  throwsInput(() => plan(base(), { creator_type: 'vip' }), /Type isn't one of/);
});

test('fields: a monthly commitment is a whole number, links must be web links, dates real dates', () => {
  assert.equal(plan(base(), { monthly_commitment: '50' }).set.monthly_commitment, 50);
  assert.equal(plan(base(), { monthly_commitment: '' }).set.monthly_commitment, null);
  throwsInput(() => plan(base(), { monthly_commitment: 2.5 }), /whole number/);
  throwsInput(() => plan(base(), { profile_image_url: 'javascript:alert(1)' }), /web link/);
  throwsInput(() => plan(base(), { next_follow_up_on: '12/01/2027' }), /YYYY-MM-DD/);
  assert.equal(plan(base(), { next_follow_up_on: '2027-01-15', next_action: '  Send the rates  ' }).set.next_action, 'Send the rates');
  throwsInput(() => plan(base(), { next_action: 'x'.repeat(301) }), /too long/);
});

// ---------- the table rows ----------
const job = (extra = {}) => ({ id: 11, creator_id: 1, label: 'Jan Content Pack', short_label: 'Jan Content Pack', due_date: '2027-01-18', videos_requested: 6, status: 'filming',
  state: { closed: false, priority: 5, sort_date: '2027-01-18', overdue_days: 0, stage: { label: 'Shooting', tone: 'blue' }, next_action: { key: 'view', label: 'View brief' },
    filters: {}, counts: { total: 7, received: 3, approved: 1, videos: 6, videos_received: 3, videos_approved: 1, uploaded: 0, to_review: 0 } }, ...extra });
const TODAY = '2027-01-12';

test('rows: a brief shows its deliverables, due date, status and its own next action', () => {
  const r = t.rowFor(base({ creator_type: 'trial', recruitment_stage: 'trial_commissioned' }), [job()], 0, TODAY);
  assert.equal(r.type, 'trial'); assert.equal(r.current_brief.label, 'Jan Content Pack');
  assert.deepEqual(r.deliverables, { received: 3, agreed: 6, basis: 'brief' });
  assert.deepEqual(r.content_due, { date: '2027-01-18', overdue: false, brief_id: 11 });
  assert.equal(r.status.label, 'Shooting'); assert.equal(r.status.source, 'brief'); assert.equal(r.status.editable, false, 'with a brief open the status is the brief\'s own');
  assert.deepEqual(r.next_action, { text: 'View brief', source: 'brief', suggested: 'View brief' });
});

test('rows: a retained creator shows this month against their monthly commitment', () => {
  const r = t.rowFor(base({ creator_type: 'retained', monthly_commitment: 50 }), [job()], 25, TODAY);
  assert.deepEqual(r.deliverables, { received: 25, agreed: 50, basis: 'month' });
});

test('rows: a typed next action wins over the brief and the stage; a prospect with no brief shows the stage', () => {
  const typed = t.rowFor(base({ next_action: 'Send contract' }), [job()], 0, TODAY);
  assert.deepEqual(typed.next_action, { text: 'Send contract', source: 'manual', suggested: 'View brief' });
  const stage = t.rowFor(base({ recruitment_stage: 'contacted', first_contacted_at: '2027-01-05T00:00:00Z' }), [], 0, TODAY);
  assert.equal(stage.status.label, 'Awaiting reply'); assert.equal(stage.status.source, 'stage'); assert.equal(stage.status.editable, true); assert.equal(stage.next_action.text, 'Follow up');
  assert.equal(stage.deliverables, null); assert.equal(stage.current_brief, null);
});

test('rows: needs follow-up and overdue come from the action date and the content date, separately', () => {
  const due = t.rowFor(base({ recruitment_stage: 'contacted', next_follow_up_on: '2027-01-12' }), [], 0, TODAY);
  assert.equal(due.filters.needs_follow_up, true, 'the next action is due today'); assert.equal(due.filters.overdue, false, 'due today is not overdue'); assert.equal(due.action_due, '2027-01-12');
  const later = t.rowFor(base({ recruitment_stage: 'contacted', next_follow_up_on: '2027-01-13' }), [], 0, TODAY);
  assert.equal(later.filters.needs_follow_up, false); assert.equal(later.filters.overdue, false);
  const pastAction = t.rowFor(base({ recruitment_stage: 'contacted', next_follow_up_on: '2027-01-10' }), [], 0, TODAY);
  assert.equal(pastAction.filters.overdue, true, 'an action date that has passed is overdue'); assert.equal(pastAction.action_overdue, true);
  const late = t.rowFor(base({ creator_type: 'rotational' }), [job({ state: { ...job().state, overdue_days: 3 } })], 0, TODAY);
  assert.equal(late.filters.overdue, true); assert.equal(late.content_due.overdue, true, 'content past its due date is overdue');
  assert.equal(late.filters.needs_follow_up, false, 'late content alone is not a follow-up');
  const chase = t.rowFor(base({ creator_type: 'rotational' }), [job({ state: { ...job().state, filters: { needs_chasing: true } } })], 0, TODAY);
  assert.equal(chase.filters.needs_follow_up, true, 'a brief that needs chasing needs a follow-up');
  // The example from the brief: content due 20 Jan, but a follow-up needed on 15 Jan. They are two separate dates.
  const two = t.rowFor(base({ creator_type: 'rotational', next_follow_up_on: '2027-01-15' }), [job({ due_date: '2027-01-20' })], 0, '2027-01-16');
  assert.equal(two.action_due, '2027-01-15'); assert.equal(two.content_due.date, '2027-01-20');
  assert.equal(two.filters.needs_follow_up, true); assert.equal(two.filters.overdue, true, 'the action is past its date even though the content is not');
  assert.equal(two.content_due.overdue, false);
  const inactive = t.rowFor(base({ relationship: 'inactive', recruitment_stage: 'contacted', next_follow_up_on: '2027-01-01' }), [], 0, TODAY);
  assert.equal(inactive.status.label, 'Inactive'); assert.equal(inactive.status.was, 'Awaiting reply'); assert.equal(inactive.filters.needs_follow_up, true, 'a date someone set still counts');
  const archived = t.rowFor(base({ relationship: 'archived', recruitment_stage: 'contacted', next_follow_up_on: '2027-01-01', relationship_note: 'Not a fit' }), [], 0, TODAY);
  assert.deepEqual(archived.filters, { needs_follow_up: false, overdue: false, needs_review: false }); assert.equal(archived.status.label, 'Archived'); assert.equal(archived.relationship_note, 'Not a fit');
});

test('rows: the 30-day review flag is only for active creators, uses the threshold given, and changes nothing', () => {
  const idle = (extra, days, reviewDays = 30) => t.rowFor(base(extra), [], 0, '2027-01-12', { reviewDays, lastActivity: new Date(Date.parse('2027-01-12T00:00:00Z') - days * 86400000).toISOString() });
  assert.equal(idle({}, 29).needs_review, false); assert.equal(idle({}, 30).needs_review, true); assert.equal(idle({}, 30).idle_days, 30);
  assert.equal(idle({}, 30, 45).needs_review, false, 'the threshold can be changed'); assert.equal(idle({}, 45, 45).needs_review, true);
  assert.equal(idle({ relationship: 'inactive' }, 90).needs_review, false, 'only active creators are flagged'); assert.equal(idle({ relationship: 'archived' }, 90).needs_review, false);
  const flagged = idle({ creator_type: 'rotational' }, 60);
  assert.equal(flagged.relationship, 'active', 'flagged, never reclassified'); assert.equal(flagged.filters.needs_review, true);
  assert.equal(t.rowFor(base(), [], 0, '2027-01-12').needs_review, false, 'no activity date on record, nothing to flag');
  assert.equal(t.DEFAULT_REVIEW_DAYS, 30);
});

test('rows: the statuses on offer fit the creator\'s type', () => {
  const keys = (type) => t.rowFor(base({ creator_type: type }), [], 0, TODAY).status_options.map((o) => o.key);
  assert.deepEqual(keys('prospect'), ['contacted', 'responded', 'in_discussion', 'awaiting_approval', 'trial_commissioned']);
  assert.deepEqual(keys('trial'), ['trial_commissioned', 'trial_completed', 'performance_review', 'rebooked_retained']);
  assert.deepEqual(keys('rotational'), ['in_discussion', 'performance_review']);
  assert.deepEqual(keys('retained'), ['renewal_due', 'performance_review']);
  for (const type of t.TYPES) for (const k of t.STATUSES_BY_TYPE[type]) assert.ok(t.STAGE_KEYS.includes(k) && t.STAGE_STATUS[k], `${type}: ${k} is a known status with a label and a suggested action`);
  const noBrief = (type) => t.rowFor(base({ creator_type: type }), [], 0, TODAY).status;
  assert.equal(noBrief('prospect').label, 'Not contacted'); assert.equal(noBrief('rotational').label, 'No content planned');
  assert.equal(noBrief('retained').label, 'No content planned'); assert.equal(noBrief('trial').label, 'No content planned');
  assert.equal(t.rowFor(base({ creator_type: 'prospect' }), [], 0, TODAY).status_none_label, 'Not contacted');
});

test('rows: a creator without a type is a prospect, or rotational once active; closed briefs are not the current brief', () => {
  assert.equal(t.rowFor(base({ creator_type: null, status: 'prospect' }), [], 0, TODAY).type, 'prospect');
  assert.equal(t.rowFor(base({ creator_type: null, status: 'active' }), [], 0, TODAY).type, 'rotational');
  const done = job({ state: { ...job().state, closed: true } });
  assert.equal(t.rowFor(base(), [done], 0, TODAY).current_brief, null);
  const two = t.rowFor(base(), [job({ id: 1, state: { ...job().state, priority: 9 } }), job({ id: 2, state: { ...job().state, priority: 2 } })], 0, TODAY);
  assert.equal(two.current_brief.id, 2, 'the most urgent open brief is the current one'); assert.equal(two.open_briefs, 2);
});

test('the stored statuses keep their keys and order; the three that mean "nothing set" are shown as Not contacted / No content planned; Active, Inactive, Archived are the classifications', () => {
  assert.deepEqual(t.STAGES.map((x) => x.key), ['shortlisted', 'contacted', 'responded', 'in_discussion', 'awaiting_approval', 'trial_commissioned', 'trial_completed', 'performance_review', 'rebooked_retained', 'planning_brief', 'retainer_ongoing', 'renewal_due']);
  assert.deepEqual(t.STAGES.map((x) => x.label), ['Not contacted', 'Awaiting reply', 'Replied', 'In discussion', 'Awaiting approval', 'Trial commissioned', 'Trial completed', 'In review', 'Rebooked or retained', 'No content planned', 'No content planned', 'Renewal due']);
  assert.deepEqual(t.NO_STATUS, ['shortlisted', 'planning_brief', 'retainer_ongoing']);
  assert.deepEqual(t.RELATIONSHIPS, ['active', 'inactive', 'archived']);
  assert.deepEqual(t.TYPES, ['prospect', 'trial', 'rotational', 'retained']);
  const stored = (type, stage) => t.rowFor(base({ creator_type: type, recruitment_stage: stage }), [], 0, TODAY);
  assert.equal(stored('prospect', 'shortlisted').status.label, 'Not contacted'); assert.equal(stored('prospect', 'shortlisted').stage, null, 'shown as the empty option');
  assert.equal(stored('rotational', 'planning_brief').status.label, 'No content planned'); assert.equal(stored('retained', 'retainer_ongoing').status.label, 'No content planned');
});

test('suggested actions: every status has the action from the brief, and the order of the statuses is unchanged', () => {
  const sug = (type, stage) => t.rowFor(base({ creator_type: type, recruitment_stage: stage }), [], 0, TODAY).next_action;
  assert.equal(sug('prospect', null).text, 'Send introduction'); assert.equal(sug('prospect', 'shortlisted').text, 'Send introduction');
  assert.equal(sug('prospect', 'contacted').text, 'Follow up');
  assert.equal(sug('prospect', 'in_discussion').text, 'Confirm rates and deliverables');
  assert.equal(sug('prospect', 'awaiting_approval').text, 'Approve trial');
  assert.equal(sug('rotational', null).text, 'Plan next brief'); assert.equal(sug('retained', null).text, 'Plan next brief'); assert.equal(sug('trial', null).text, 'Plan next brief');
  assert.equal(sug('trial', 'trial_completed').text, 'Evaluate performance');
  assert.equal(sug('prospect', 'contacted').source, 'suggested');
  const briefAt = (label) => t.rowFor(base({ creator_type: 'rotational' }), [job({ state: { ...job().state, stage: { label, tone: 'neutral' } } })], 0, TODAY);
  const want = { 'Draft brief': ['Brief in progress', 'Finalise brief'], 'Brief ready': ['Brief in progress', 'Finalise brief'], Briefed: ['Awaiting content', 'Check delivery progress'],
    Shipped: ['Stock in transit', 'Confirm stock received'], Ordered: ['Stock in transit', 'Confirm stock received'], Delivered: ['Awaiting content', 'Check delivery progress'],
    'Content due': ['In production', 'Check production progress'], 'Content received': ['Content received', 'Review content'] };
  for (const [label, [status, action]] of Object.entries(want)) { const r = briefAt(label); assert.equal(r.status.label, status, label); assert.equal(r.next_action.text, action, label); assert.equal(r.next_action.source, 'suggested'); }
  const other = briefAt('Approved');
  assert.equal(other.status.label, 'Approved', 'a brief status with no tracker wording keeps its own'); assert.equal(other.next_action.text, 'View brief');
  assert.equal(t.rowFor(base({ relationship: 'inactive' }), [], 0, TODAY).next_action.text, '', 'nothing is suggested for someone who is not active');
});

test('suggested actions: they follow the status, but an action someone wrote is never replaced, and marking it done brings the suggestion back', () => {
  const own = (stage) => t.rowFor(base({ recruitment_stage: stage, next_action: 'Call their agent' }), [], 0, TODAY).next_action;
  assert.deepEqual([own('contacted').text, own('contacted').source, own('contacted').suggested], ['Call their agent', 'manual', 'Follow up']);
  assert.deepEqual([own('in_discussion').text, own('in_discussion').suggested], ['Call their agent', 'Confirm rates and deliverables'], 'the status moved on; the typed action stays and the suggestion is on offer');
  const bare = (stage) => t.rowFor(base({ recruitment_stage: stage }), [], 0, TODAY).next_action.text;
  assert.equal(bare('contacted'), 'Follow up'); assert.equal(bare('in_discussion'), 'Confirm rates and deliverables');
  // the write: a status change leaves next_action alone
  const moved = plan(base({ next_action: 'Call their agent', recruitment_stage: 'contacted' }), { recruitment_stage: 'in_discussion' });
  assert.ok(!('next_action' in moved.set), 'changing the status never touches the action');
  // done: clears the action and its date (so it is no longer due or overdue) and goes on record
  const done = plan(base({ next_action: 'Call their agent', next_follow_up_on: '2027-01-05' }), { complete_action: true });
  assert.equal(done.set.next_action, null); assert.equal(done.set.next_follow_up_on, null); assert.match(done.events[0].message, /Action done: Call their agent/);
  const after = t.rowFor(base({ recruitment_stage: 'contacted', next_action: null, next_follow_up_on: null }), [], 0, TODAY);
  assert.equal(after.action_state, 'none'); assert.equal(after.filters.overdue, false); assert.equal(after.filters.needs_follow_up, false); assert.equal(after.next_action.text, 'Follow up');
});

test('action dates: overdue, due today, upcoming and unscheduled are told apart, and content dates stay separate', () => {
  const state = (d) => t.rowFor(base({ recruitment_stage: 'contacted', next_follow_up_on: d }), [], 0, TODAY).action_state;
  assert.equal(state('2027-01-10'), 'overdue'); assert.equal(state('2027-01-12'), 'today'); assert.equal(state('2027-01-13'), 'upcoming'); assert.equal(state(null), 'none');
  const r = t.rowFor(base({ creator_type: 'rotational', next_follow_up_on: '2027-01-15' }), [job({ due_date: '2027-01-20' })], 0, TODAY);
  assert.equal(r.action_state, 'upcoming'); assert.equal(r.content_due.date, '2027-01-20');
});

test('default order: overdue first, then due today, then scheduled, then nothing scheduled; oldest overdue and soonest first', () => {
  const row = (name, extra, jobs = []) => ({ ...t.rowFor(base({ id: name.length, name, creator_type: 'rotational', ...extra }), jobs, 0, TODAY) });
  const rows = [
    row('Zed none', {}),
    row('Amy soon', { next_follow_up_on: '2027-01-14' }),
    row('Bea today', { next_follow_up_on: '2027-01-12' }),
    row('Cal late content', {}, [job({ due_date: '2027-01-08', state: { ...job().state, overdue_days: 4 } })]),
    row('Dee late action', { next_follow_up_on: '2027-01-10' }),
    row('Eve later', { next_follow_up_on: '2027-02-01' }),
    row('Fay content today', {}, [job({ due_date: '2027-01-12' })]),
    row('Gus none', {}),
  ];
  const order = rows.sort((a, b) => (a.attention.bucket - b.attention.bucket) || a.attention.date.localeCompare(b.attention.date) || a.name.localeCompare(b.name)).map((r) => r.name);
  assert.deepEqual(order, ['Cal late content', 'Dee late action', 'Bea today', 'Fay content today', 'Amy soon', 'Eve later', 'Gus none', 'Zed none']);
  assert.deepEqual(t.attentionOf(null, null, false, TODAY), { bucket: 4, date: '9999-12-31' });
});

test('quarterly target: a target that starts on 1 Jan 2027 shows Q1 2027 while it is still December 2026, and the period is written under each card', async () => {
  const targets = [
    { key: 'contacted', target: 40, period: 'weekly', note: null, starts_on: null },
    { key: 'trialled', target: 8, period: 'monthly', note: null, starts_on: null },
    { key: 'delivered', target: 150, period: 'monthly', note: 'by March', starts_on: null },
    { key: 'retained', target: 2, period: 'quarterly', note: null, starts_on: '2027-01-01' },
  ];
  const seen = [];
  const db = { query: async (sql, params) => {
    if (/FROM ugc_targets/.test(sql)) return { rows: targets };
    seen.push(params); return { rows: [{ n: 0 }] };
  } };
  const dec = await t.kpis(db, { today: '2026-12-29' });
  const ret = dec.cards.find((c) => c.key === 'retained');
  assert.deepEqual(ret.range, { since: '2027-01-01', until: '2027-03-31' }); assert.equal(ret.period_text, 'Q1 2027 · Jan – Mar'); assert.equal(ret.starts_note, 'Target starts 1 Jan 2027');
  assert.equal(dec.cards.find((c) => c.key === 'trialled').period_text, 'December 2026'); assert.equal(dec.cards.find((c) => c.key === 'trialled').starts_note, null);
  assert.equal(dec.cards.find((c) => c.key === 'contacted').period_text, '28 Dec – 3 Jan 2027');
  const jan = await t.kpis(db, { today: '2027-01-12' });
  const ret2 = jan.cards.find((c) => c.key === 'retained');
  assert.equal(ret2.period_text, 'Q1 2027 · Jan – Mar'); assert.equal(ret2.starts_note, null, 'from January the quarter is simply the current one');
  const later = await t.kpis(db, { today: '2027-05-03' });
  assert.equal(later.cards.find((c) => c.key === 'retained').period_text, 'Q2 2027 · Apr – Jun');
  assert.ok(seen.some((p) => p && p[0] === '2027-01-01' && p[1] === '2027-03-31'), 'the retained count is queried over Q1 2027, not Q4 2026');
  assert.ok(!seen.some((p) => p && p[0] === '2026-10-01'), 'nothing is counted against Q4 2026');
});

test('classification: reactivating, making inactive and archiving keep the type and history, and a retainer cannot be made inactive or archived', async () => {
  const store = require('../src/lib/ugc/store');
  const calls = []; let row;
  const mk = (extra) => ({ id: 5, name: 'Sam Sample', status: 'active', creator_type: 'rotational', relationship: 'active', ...extra });
  const db = { query: async (sql, params) => { calls.push({ sql, params }); if (/SELECT c\.\*, cc\.name/.test(sql)) return { rows: [row] }; if (/COUNT\(\*\)/.test(sql)) return { rows: [{ n: 2 }] }; return { rows: [] }; } };
  row = mk();
  await t.setRelationship(db, 5, { relationship: 'inactive', note: ' No reply after two follow-ups ' }, 9);
  const upd = calls.find((c) => /UPDATE ugc_creators SET relationship/.test(c.sql));
  assert.deepEqual(upd.params.slice(1, 4), ['inactive', 'No reply after two follow-ups', 9]); assert.equal(upd.params[4], 'active', 'the creator status is left alone');
  assert.ok(!/creator_type|recruitment_stage|DELETE/.test(upd.sql), 'type, status and history are untouched');
  assert.ok(calls.some((c) => /INSERT INTO ugc_events/.test(c.sql) && /Made inactive: No reply/.test(c.params[3])), 'the change and its reason are in the history');
  calls.length = 0; row = mk();
  await t.setRelationship(db, 5, { relationship: 'archived' }, 9);
  assert.equal(calls.find((c) => /UPDATE ugc_creators SET relationship/.test(c.sql)).params[4], 'archived', 'archiving mirrors the creator status, so new briefs and gifts stay blocked');
  calls.length = 0; row = mk({ relationship: 'archived', status: 'archived' });
  await t.setRelationship(db, 5, { relationship: 'active' }, 9);
  assert.equal(calls.find((c) => /UPDATE ugc_creators SET relationship/.test(c.sql)).params[4], 'active', 'reactivating a creator with briefs makes them active again');
  calls.length = 0; row = mk({ creator_type: 'retained' });
  await assert.rejects(() => t.setRelationship(db, 5, { relationship: 'inactive' }, 9), (e) => e instanceof store.InputError && e.status === 409 && /monthly retainer/.test(e.message));
  await assert.rejects(() => t.setRelationship(db, 5, { relationship: 'archived' }, 9), /End the retainer first/);
  assert.ok(!calls.some((c) => /UPDATE ugc_creators/.test(c.sql)), 'nothing written when refused');
  await assert.rejects(() => t.setRelationship(db, 5, { relationship: 'gone' }, 9), /Classification isn't one of/);
  await assert.rejects(() => t.setRelationship(db, 5, { relationship: 'inactive', note: 'x'.repeat(501) }, 9), /too long/);
});

test('contract: the target counts use first contact, approved + commissioned trials, new retainers and approved videos; nothing is hardcoded', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'lib', 'ugc', 'tracker.js'), 'utf8');
  const k = src.slice(src.indexOf('async function kpiNumbers'), src.indexOf('async function kpis'));
  assert.match(k, /first_contacted_at IS NOT NULL AND/); assert.match(k, /trial_commissioned_at IS NOT NULL AND trial_approved_at IS NOT NULL/);
  assert.match(k, /creator_type = 'retained' AND retained_is_new/); assert.match(k, /x\.deliverable LIKE 'video-%'/); assert.match(k, /cur\.status IN \('approved', 'sent_to_meta'\)/);
  assert.match(k, /DISTINCT ON \(x\.brief_id, x\.deliverable\)/, 'only the newest version of each deliverable counts');
  assert.ok(!/\b(28|112|\b40\b)\b/.test(k), 'no example figures in the counting code');
  const sql = fs.readFileSync(path.join(__dirname, '..', 'db', 'ugc.sql'), 'utf8');
  assert.match(sql, /\('contacted', 40, 'weekly', NULL\)/); assert.match(sql, /\('delivered', 150, 'monthly', 'by March'\)/);
  assert.match(sql, /ON CONFLICT \(key\) DO NOTHING/, 'a deploy never resets an edited target');
});

// ---------- the page (source contracts: the browser journey runs against a real database outside this suite) ----------
const readSrc = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

test('the UGC page has the four tabs, opens on the Tracker, and the tracker module loads before ugc.js', () => {
  const ugc = readSrc('public', 'ugc.js');
  const html = readSrc('public', 'index.html');
  assert.match(ugc, /\{ key: 'tracker', label: 'Tracker' \}, \{ key: 'creators', label: 'Creators' \}, \{ key: 'jobs', label: 'Briefs' \}, \{ key: 'performance', label: 'Performance' \}/);
  assert.match(ugc, /view: 'tracker', home: 'tracker'/);
  assert.ok(html.indexOf('ugcTracker.js') > -1 && html.indexOf('ugcTracker.js') < html.indexOf('src="ugc.js"'), 'ugcTracker.js is loaded before ugc.js');
  assert.match(html, /UGC Tracker/);
  assert.match(html, /Creator pipeline, briefs, deliverables and performance in one place\./);
  assert.doesNotMatch(ugc, /data-act="to-tracker"/);
});

test('the existing screens are still there: briefs list, creators list with import and add, the builder and the job page', () => {
  const ugc = readSrc('public', 'ugc.js');
  for (const a of ['import-creators', 'new-creator', 'new-brief', 'to-jobs', 'open-creator']) assert.ok(ugc.includes(`data-act="${a}"`), `${a} still exists`);
  for (const fn of ['renderJobs', 'renderCreators', 'renderBuilder', 'renderJob', 'renderDeleted']) assert.match(ugc, new RegExp(`function ${fn}\\b|const ${fn} =`), `${fn} still exists`);
});

test('the tracker page edits the one set of records: every control saves through the tracker or brief routes, nothing is stored in the page', () => {
  const tk = readSrc('public', 'ugcTracker.js');
  for (const route of ['/tracker', '/targets', '/tracking', '/contact', '/drawer', '/performance']) assert.ok(tk.includes(route), `uses ${route}`);
  assert.match(tk, /\/briefs\/\$\{[^}]+\}/, 'the due date edits the brief itself');
  assert.doesNotMatch(tk, /localStorage|sessionStorage/, 'nothing is kept in the browser');
  const cols = tk.slice(tk.indexOf('const COLUMNS = ['), tk.indexOf('function thHtml'));
  assert.deepEqual([...cols.matchAll(/label: '([^']+)'/g)].map((m) => m[1]), ['Creator', 'Creator type', 'Status', 'Current brief', 'Ads delivered', 'Content due', 'Next action', 'Action due'], 'the columns, in order');
  const cats = [...tk.matchAll(/\{ key: '(\w+)', label: '([^']+)', test:/g)].map((m) => `${m[1]}:${m[2]}`);
  assert.deepEqual(cats, ['active:Active creators', 'new:New creators', 'trial:Trial creators', 'existing:Existing creators', 'retainers:Monthly retainers', 'inactive:Inactive', 'archived:Archived'], 'the main filters, in order');
  for (const k of ['new', 'trial', 'existing', 'retainers']) assert.match(tk, new RegExp(`key: '${k}'[^\\n]*rel\\(r\\) === 'active'`), `${k} only shows active creators`);
  assert.match(tk, /filter: 'active'/, 'Active creators is the default view');
  assert.match(tk, /key: 'needs_follow_up', label: 'Needs follow-up'[\s\S]*key: 'overdue', label: 'Overdue'/, 'Needs follow-up and Overdue are secondary');
});

test('the page never shows the mockup\'s figures and says what it cannot know', () => {
  const tk = readSrc('public', 'ugcTracker.js');
  assert.doesNotMatch(tk, /\b(36|7|132|1)\s*\/\s*(40|8|150|2)\b/, 'no hard-coded sample numbers');
  assert.match(tk, /Dates in Australian time/);
  assert.match(tk, /ads known to be (theirs|a creator's)/i, 'performance says which ads it counts');
  assert.doesNotMatch(tk, /instagram\.com\/[^'"`$ ]*\/?\?.*(scrape|fetch)|unavatar|picsum|placeholder\.com/i, 'no scraped or invented profile images');
});

test('the types read New creator, Trial creator, Existing creator and Monthly retainer, while the stored keys stay as they were', () => {
  assert.deepEqual(t.TYPES, ['prospect', 'trial', 'rotational', 'retained']);
  assert.deepEqual(t.TYPE_LABEL, { prospect: 'New creator', trial: 'Trial creator', rotational: 'Existing creator', retained: 'Monthly retainer' });
  const row = t.rowFor({ id: 1, name: 'A', status: 'active', creator_type: 'rotational' }, [], 0, '2026-12-29');
  assert.equal(row.type, 'rotational');
  assert.equal(row.type_label, 'Existing creator');
});

test('an archived creator keeps their row, is flagged archived, and is not asked to follow up', () => {
  const active = t.rowFor({ id: 1, name: 'A', status: 'active', creator_type: 'trial', next_follow_up_on: '2026-12-01', recruitment_stage: 'contacted' }, [], 0, '2026-12-29');
  assert.equal(active.archived, false); assert.equal(active.relationship, 'active');
  assert.equal(active.filters.needs_follow_up, true);
  const archived = t.rowFor({ id: 1, name: 'A', status: 'archived', relationship: 'archived', creator_type: 'trial', next_follow_up_on: '2026-12-01', recruitment_stage: 'contacted' }, [], 0, '2026-12-29');
  assert.equal(archived.archived, true);
  assert.equal(archived.type, 'trial', 'archiving keeps the type');
  assert.equal(archived.stage, 'contacted', 'and the stage');
  assert.equal(archived.filters.needs_follow_up, false);
});

test('the tracker page: no coloured period labels on the cards, the period sits under each KPI, the page is full width, classification has a reason box', () => {
  const tk = readSrc('public', 'ugcTracker.js'); const css = readSrc('public', 'ugc.css');
  const card = tk.slice(tk.indexOf('function cardHtml'), tk.indexOf('function kpisHtml'));
  assert.doesNotMatch(card, /tk-period|PERIOD_LABEL/, 'no coloured Weekly / Monthly / Quarterly label'); assert.match(card, /c\.period_text/); assert.match(card, /tk-info/); assert.match(card, /role="progressbar"/);
  assert.match(css, /\.aib-root\.ugc-root\{max-width:none;\}/, 'the Tracker spans the available width');
  assert.match(tk, /name="note"[^>]*maxlength="500"/); assert.match(tk, /\/classification/);
  for (const to of ['inactive', 'archived', 'active']) assert.match(tk, new RegExp(`data-to="${to}"`));
  assert.doesNotMatch(tk, /Close out \(keeps their history\)|recruitment_outcome/, 'the stage list no longer closes creators out');
});

test('no KPI query looks at a creator\'s status, so archiving can never change a count', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'lib', 'ugc', 'tracker.js'), 'utf8');
  const kpi = src.slice(src.indexOf('async function kpiNumbers'), src.indexOf('async function kpis'));
  assert.ok(kpi.length > 200);
  assert.doesNotMatch(kpi, /\bstatus\s*(<>|!=|=)\s*'archived'|c\.status|creators? WHERE[^`]*status/i);
  assert.match(src, /async function setRelationship/);
  assert.doesNotMatch(kpi, /relationship/, 'nor does the classification');
});

test('the tracker page: each card has its own arrows and % of target, there is no page-wide month, headings sort, and a typed action is never replaced without asking', () => {
  const tk = readSrc('public', 'ugcTracker.js'); const css = readSrc('public', 'ugc.css'); const routes = readSrc('src', 'routes', 'ugc.js');
  const card = tk.slice(tk.indexOf('function cardHtml'), tk.indexOf('function kpisHtml'));
  assert.match(card, /data-tk="kpi-\$\{dir\}"/); assert.match(card, /can_prev/); assert.match(card, /can_next/); assert.match(card, /data-pct/); assert.match(card, /pct_actual/);
  assert.doesNotMatch(tk, /month-prev|month-next|monthName|shiftMonth|T\.month/, 'the shared month selector is gone from the Tracker');
  assert.match(tk, /\/tracker\/kpis\?/, 'moving one card reads only the cards');
  assert.match(routes, /router\.get\('\/tracker\/kpis'/); assert.match(routes, /cardOffsets/);
  assert.match(tk, /data-tk="sort"/); assert.match(tk, /aria-sort/);
  assert.match(tk, /Replace your action/, 'a status change asks before replacing a typed action'); assert.match(tk, /complete_action: true/);
  assert.match(css, /\.tk-act-overdue/); assert.match(css, /\.tk-act-today/); assert.match(css, /\.tk-act-none/); assert.match(css, /\.tk-dot-amber/);
});
