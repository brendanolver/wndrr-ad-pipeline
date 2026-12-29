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

test('periods: the weekly card is Monday to Sunday, the monthly cards the month, the quarterly card the quarter', () => {
  const p = t.periodsFor({ month: '2027-01', today: '2027-01-12' });
  assert.deepEqual([p.weekly.since, p.weekly.until], ['2027-01-11', '2027-01-17']);
  assert.deepEqual([p.monthly.since, p.monthly.until], ['2027-01-01', '2027-01-31']);
  assert.deepEqual([p.quarterly.since, p.quarterly.until, p.quarterly.label], ['2027-01-01', '2027-03-31', 'Q1 2027']);
  assert.equal(p.weekly.label, 'This week'); assert.equal(p.monthly.label, 'This month'); assert.ok(p.current);
});

test('periods: a month that is not the current one uses its last week; the default is the current month; quarters roll over', () => {
  const p = t.periodsFor({ month: '2026-12', today: '2027-01-12' });
  assert.deepEqual([p.weekly.since, p.weekly.until], ['2026-12-28', '2027-01-03'], 'the week holding 31 Dec');
  assert.equal(p.monthly.label, 'Dec 2026'); assert.equal(p.quarterly.label, 'Q4 2026'); assert.ok(!p.current);
  assert.equal(t.periodsFor({ today: '2027-02-10' }).month, '2027-02');
  assert.equal(t.periodsFor({ month: 'junk', today: '2027-02-10' }).month, '2027-02', 'a bad month falls back to the current one');
  assert.equal(t.periodsFor({ month: '2027-04', today: '2027-04-02' }).quarterly.label, 'Q2 2027');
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

test('trial: it needs approval first, and a closed-out creator cannot be commissioned', () => {
  throwsInput(() => plan(base({ recruitment_stage: 'awaiting_approval' }), { recruitment_stage: 'trial_commissioned' }), /Approve this trial/);
  const ok = plan(base({ recruitment_stage: 'awaiting_approval' }), { recruitment_stage: 'trial_commissioned', approve_trial: true });
  assert.ok(ok.set.trial_approved_at && ok.set.trial_commissioned_at, 'approved and commissioned together');
  assert.equal(ok.set.trial_approved_by_user_id, 7); assert.equal(ok.set.creator_type, 'trial', 'a prospect becomes a trial creator');
  throwsInput(() => plan(base({ recruitment_outcome: 'unsuitable' }), { recruitment_stage: 'trial_commissioned', approve_trial: true }), /Reopen them first/);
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

test('closing a creator out keeps everything, and reopening clears only the outcome', () => {
  const closed = plan(base({ recruitment_stage: 'responded' }), { recruitment_outcome: 'unsuitable', outcome_note: 'Not our look' });
  assert.equal(closed.set.recruitment_outcome, 'unsuitable'); assert.equal(closed.set.outcome_note, 'Not our look');
  assert.ok(!('recruitment_stage' in closed.set), 'the stage they reached stays');
  assert.match(closed.events[0].message, /Closed out: Unsuitable \(Not our look\)/);
  const reopened = plan(base({ recruitment_stage: 'responded', recruitment_outcome: 'unsuitable', outcome_note: 'x' }), { recruitment_outcome: null });
  assert.equal(reopened.set.recruitment_outcome, null); assert.equal(reopened.set.outcome_note, null);
  throwsInput(() => plan(base(), { recruitment_outcome: 'banned' }), /Outcome isn't one of/);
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
  assert.deepEqual(r.due, { date: '2027-01-18', overdue: false }); assert.deepEqual(r.status, { label: 'Shooting', tone: 'blue' });
  assert.deepEqual(r.next_action, { text: 'View brief', source: 'brief', key: 'view' });
});

test('rows: a retained creator shows this month against their monthly commitment', () => {
  const r = t.rowFor(base({ creator_type: 'retained', monthly_commitment: 50 }), [job()], 25, TODAY);
  assert.deepEqual(r.deliverables, { received: 25, agreed: 50, basis: 'month' });
});

test('rows: a typed next action wins over the brief and the stage; a prospect with no brief shows the stage', () => {
  const typed = t.rowFor(base({ next_action: 'Send contract' }), [job()], 0, TODAY);
  assert.deepEqual(typed.next_action, { text: 'Send contract', source: 'manual' });
  const stage = t.rowFor(base({ recruitment_stage: 'contacted', first_contacted_at: '2027-01-05T00:00:00Z' }), [], 0, TODAY);
  assert.deepEqual(stage.status, { label: 'Awaiting reply', tone: 'neutral' }); assert.equal(stage.next_action.text, 'Follow up');
  assert.equal(stage.deliverables, null); assert.equal(stage.current_brief, null);
});

test('rows: needs follow-up and overdue come from real dates and real briefs, and a closed-out creator is in neither', () => {
  const due = t.rowFor(base({ recruitment_stage: 'contacted', next_follow_up_on: '2027-01-12' }), [], 0, TODAY);
  assert.equal(due.filters.needs_follow_up, true); assert.deepEqual(due.status, { label: 'Needs follow-up', tone: 'amber' });
  const later = t.rowFor(base({ recruitment_stage: 'contacted', next_follow_up_on: '2027-01-13' }), [], 0, TODAY);
  assert.equal(later.filters.needs_follow_up, false);
  const late = t.rowFor(base({ creator_type: 'rotational' }), [job({ state: { ...job().state, overdue_days: 3 } })], 0, TODAY);
  assert.equal(late.filters.overdue, true); assert.equal(late.due.overdue, true);
  const chase = t.rowFor(base({ creator_type: 'rotational' }), [job({ state: { ...job().state, filters: { needs_chasing: true } } })], 0, TODAY);
  assert.equal(chase.filters.needs_follow_up, true, 'a brief that needs chasing needs a follow-up');
  const closed = t.rowFor(base({ recruitment_stage: 'contacted', next_follow_up_on: '2027-01-01', recruitment_outcome: 'declined', outcome_note: 'Too busy' }), [], 0, TODAY);
  assert.deepEqual(closed.filters, { needs_follow_up: false, overdue: false }); assert.deepEqual(closed.status, { label: 'Declined', tone: 'neutral' });
  assert.equal(closed.next_action.text, 'Too busy');
});

test('rows: a creator without a type is a prospect, or rotational once active; closed briefs are not the current brief', () => {
  assert.equal(t.rowFor(base({ creator_type: null, status: 'prospect' }), [], 0, TODAY).type, 'prospect');
  assert.equal(t.rowFor(base({ creator_type: null, status: 'active' }), [], 0, TODAY).type, 'rotational');
  const done = job({ state: { ...job().state, closed: true } });
  assert.equal(t.rowFor(base(), [done], 0, TODAY).current_brief, null);
  const two = t.rowFor(base(), [job({ id: 1, state: { ...job().state, priority: 9 } }), job({ id: 2, state: { ...job().state, priority: 2 } })], 0, TODAY);
  assert.equal(two.current_brief.id, 2, 'the most urgent open brief is the current one'); assert.equal(two.open_briefs, 2);
});

test('the nine stages, in the agreed order, and three ways to close a creator out', () => {
  assert.deepEqual(t.STAGES.map((s) => s.label), ['Shortlisted', 'Contacted', 'Responded', 'In discussion', 'Awaiting approval', 'Trial commissioned', 'Trial completed', 'Performance review', 'Rebooked or retained']);
  assert.deepEqual(t.OUTCOMES, ['unsuitable', 'declined', 'unresponsive']);
  assert.deepEqual(t.TYPES, ['prospect', 'trial', 'rotational', 'retained']);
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
  for (const col of ['Creator', 'Type', 'Stage', 'Current brief', 'Deliverables', 'Due', 'Status', 'Next action']) assert.ok(tk.includes(`>${col}<`) || tk.includes(`'${col}'`) || tk.includes(`"${col}"`), `column ${col}`);
  const cats = [...tk.matchAll(/\{ key: '(\w+)', label: '([^']+)', test:/g)].map((m) => `${m[1]}:${m[2]}`);
  assert.deepEqual(cats, ['active:Active creators', 'new:New creators', 'trial:Trial creators', 'existing:Existing creators', 'retainers:Monthly retainers', 'archived:Archived'], 'the main filters, in order');
  assert.match(tk, /filter: 'active'/, 'Active creators is the default view');
  assert.match(tk, /SECONDARY = \[\{ key: 'needs_follow_up', label: 'Needs follow-up'.*key: 'overdue', label: 'Overdue'/, 'Needs follow-up and Overdue are secondary');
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
  assert.equal(active.archived, false);
  assert.equal(active.filters.needs_follow_up, true);
  const archived = t.rowFor({ id: 1, name: 'A', status: 'archived', creator_type: 'trial', next_follow_up_on: '2026-12-01', recruitment_stage: 'contacted' }, [], 0, '2026-12-29');
  assert.equal(archived.archived, true);
  assert.equal(archived.type, 'trial', 'archiving keeps the type');
  assert.equal(archived.stage, 'contacted', 'and the stage');
  assert.equal(archived.filters.needs_follow_up, false);
});

test('no KPI query looks at a creator\'s status, so archiving can never change a count', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'lib', 'ugc', 'tracker.js'), 'utf8');
  const kpi = src.slice(src.indexOf('async function kpiNumbers'), src.indexOf('async function kpis'));
  assert.ok(kpi.length > 200);
  assert.doesNotMatch(kpi, /\bstatus\s*(<>|!=|=)\s*'archived'|c\.status|creators? WHERE[^`]*status/i);
  assert.match(src, /async function setArchived/);
});
