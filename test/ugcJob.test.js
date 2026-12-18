// The UGC job state (src/lib/ugc/job.js): progress, flags, next action, quick filters and chase messages, from the job's own rows only.
// Pure: no database. Every name, date and number here is made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const { jobState, jobLabel, weekOf, fmtDay, expectedDeliverables } = require('../src/lib/ugc/job');

const TODAY = '2026-12-15'; // a Tuesday
const job = (extra = {}) => ({ id: 1, title: 'December try-on', creator_name: 'Alex Sample', status: 'briefed', videos_requested: 2, raw_footage: true,
  due_date: '2026-12-22', brief: { hooks: ['One tee, two ways.'] }, products: 1, address_ok: true, ...extra });
const parcel = (extra = {}) => ({ id: 1, status: 'shippit_created', am_order_id: '900101', tracking_number: 'PPTEST1', created_at: '2026-12-03T00:00:00Z', ordered_at: '2026-12-03T00:00:00Z',
  am_order_confirmed_at: '2026-12-03T00:00:00Z', am_order_date: '2026-12-03', ...extra });
const item = (deliverable, status = 'received', extra = {}) => ({ id: Math.floor(Math.random() * 1e6), deliverable, kind: 'video', status, url: 'https://example.com/v.mp4', created_at: '2026-12-10T00:00:00Z', ...extra });
const ms = (st, key) => st.milestones.find((m) => m.key === key);

test('deliverables: edited videos, plus raw footage when they send it', () => {
  assert.deepEqual(expectedDeliverables(job()).map((d) => d.key), ['video-1', 'video-2', 'raw']);
  assert.deepEqual(expectedDeliverables(job({ raw_footage: false, videos_requested: 1 })).map((d) => d.label), ['Video 1']);
  assert.deepEqual(weekOf(TODAY), ['2026-12-14', '2026-12-20'], 'Monday to Sunday');
  assert.equal(fmtDay('2026-12-12', TODAY), '12 Dec');
  assert.equal(fmtDay('2027-01-15', TODAY), '15 Jan 2027');
});

test('a new brief: nothing invented on the timeline, and the next step is to finish it', () => {
  const st = jobState(job({ status: 'draft', brief: { dos: ['Natural light'], donts: ['Filters'] }, products: 0 }), { today: TODAY });
  assert.equal(ms(st, 'ordered').status, 'current');
  assert.equal(ms(st, 'ordered').label, 'Not ordered', 'never "Ordered" before ApparelMagic confirms an order');
  assert.equal(ms(st, 'ordered').sub, 'No products yet');
  assert.equal(ms(st, 'shipped').date, undefined, 'no shipped date without a real one');
  assert.equal(ms(st, 'delivered').status, 'todo');
  assert.equal(st.next_action.key, 'finish_brief', "only the standard Do's & don'ts: the brief still needs writing");
  assert.equal(st.next_action.label, 'Continue brief');
  assert.equal(st.is_draft, true);
  assert.equal(st.stage.label, 'Draft brief');
  assert.deepEqual(st.flags, []);
  assert.equal(jobState(job({ products: 0 }), { today: TODAY }).next_action.key, 'finish_job', 'a written brief with no products still needs finishing');
  assert.equal(jobState(job({ products: 0 }), { today: TODAY }).next_action.label, 'Finish setup');
  const pointsOnly = jobState(job({ status: 'draft', brief: { dos: ['Natural light'] }, mention_notes: 'Show the fit.', products: 0 }), { today: TODAY });
  assert.equal(pointsOnly.next_action.key, 'finish_job', '"What to include" alone is a written brief');
  assert.equal(jobState(job({ status: 'cancelled' }), { today: TODAY }).next_action.label, 'View brief');
  const ready = jobState(job(), { today: TODAY });
  assert.equal(ready.next_action.key, 'send_gift');
  assert.equal(ready.next_action.label, 'Send to warehouse');
  assert.equal(ms(ready, 'ordered').label, 'Ready to order');
  assert.equal(ms(ready, 'ordered').status, 'current', 'current, not done');
  assert.equal(jobState(job({ brief_sent_at: '2026-12-10T00:00:00Z' }), { today: TODAY }).stage.sub, 'Ready to order', 'the brief was sent; the gift is a separate thing');
  assert.equal(ready.is_draft, false, 'a brief that has been sent is no longer a draft');
  assert.equal(jobState(job({ status: 'draft' }), { shipments: [parcel()], today: TODAY }).is_draft, false, 'nor is one with a gift');
});

test('names: no title needed; the creator and the month, numbered when they have more than one that month', () => {
  const j = { title: null, creator_name: 'Alex Sample', created_at: '2026-12-03T00:00:00Z' };
  assert.deepEqual(jobLabel(j), { label: 'Alex Sample · Dec 2026', short: 'Dec 2026 brief', titled: false });
  assert.deepEqual(jobLabel({ ...j, month_seq: 2 }), { label: 'Alex Sample · Dec 2026 (2)', short: 'Dec 2026 brief (2)', titled: false });
  assert.deepEqual(jobLabel({ ...j, title: 'December try-on' }), { label: 'December try-on', short: 'December try-on', titled: true }, 'an existing title is kept');
});

test('in transit: shipped on the first courier scan; no expected date is shown as not available yet', () => {
  const st = jobState(job(), { shipments: [parcel({ status: 'in_transit', shipped_on: '2026-12-05', tracking_state: 'in_transit' })], today: TODAY });
  assert.equal(ms(st, 'ordered').status, 'done');
  assert.equal(ms(st, 'ordered').date, '2026-12-03');
  assert.equal(ms(st, 'shipped').date, '2026-12-05');
  assert.equal(ms(st, 'delivered').sub, 'Expected arrival not available yet');
  assert.equal(st.next_date.label, 'Expected arrival not available yet');
  assert.equal(st.filters.in_transit, true);
  assert.equal(st.filters.needs_chasing, false);
  const waiting = jobState(job(), { shipments: [parcel()], today: TODAY });
  assert.equal(ms(waiting, 'ordered').label, 'Order sent to warehouse');
  assert.equal(ms(waiting, 'packed').status, 'current', 'sent to the warehouse is not shipped');
  assert.equal(ms(waiting, 'packed').label, 'Awaiting pick & pack');
  assert.equal(ms(waiting, 'shipped').status, 'todo', 'Shipped waits for dispatch');
  assert.equal(waiting.filters.in_transit, false);
});

test('a late parcel: expected before today and not delivered is flagged, chased, and has a check-in message', () => {
  const st = jobState(job(), { shipments: [parcel({ status: 'in_transit', shipped_on: '2026-12-08', expected_delivery_on: '2026-12-11' })], today: TODAY });
  assert.deepEqual(st.flags.map((f) => f.key), ['parcel_late']);
  assert.equal(ms(st, 'delivered').status, 'late');
  assert.equal(st.filters.needs_chasing, true);
  assert.equal(st.next_action.key, 'track_parcel');
  assert.equal(st.next_date.tone, 'red');
  const msg = st.chase.find((c) => c.about === 'parcel');
  assert.match(msg.text, /^Hey Alex, just checking whether your WNDRR parcel has arrived yet\. It was expected around 11 Dec\./);
});

test('content overdue: the missing pieces are named, chased, and counted under Needs chasing', () => {
  const st = jobState(job({ due_date: '2026-12-12' }), {
    shipments: [parcel({ status: 'delivered', shipped_on: '2026-12-05', delivered_on: '2026-12-09' })],
    content: [item('video-1', 'approved')], today: TODAY,
  });
  assert.equal(st.overdue_days, 3);
  assert.equal(st.flags[0].key, 'content_overdue');
  assert.equal(ms(st, 'content_due').status, 'late');
  assert.equal(ms(st, 'content_due').sub, '3 days overdue');
  assert.equal(ms(st, 'received').sub, '1 of 2 edited videos · Raw footage pending', 'raw footage is said apart from the edited videos');
  assert.equal(ms(st, 'approved').sub, '1 of 2 edited videos · Raw footage pending');
  assert.equal(ms(st, 'uploaded').sub, '0 of 2 edited videos');
  assert.equal(st.next_action.key, 'chase');
  assert.equal(st.filters.needs_chasing, true);
  assert.equal(st.filters.due_this_week, false, 'due last week');
  assert.equal(st.chase[0].text, 'Hey Alex, just checking in on the second video and the raw footage for the December try-on. They were due on 12 Dec. Could you let us know when you can send them through?');
  const one = jobState(job({ due_date: '2026-12-12', raw_footage: false, videos_requested: 1 }), { shipments: [parcel({ status: 'delivered', delivered_on: '2026-12-09' })], today: TODAY });
  assert.match(one.chase[0].text, /on the video for the December try-on\. It was due on 12 Dec\. Could you let us know when you can send it through\?$/);
});

test('due this week and due today', () => {
  const week = jobState(job({ due_date: '2026-12-18' }), { shipments: [parcel({ status: 'delivered', delivered_on: '2026-12-09' })], today: TODAY });
  assert.equal(week.filters.due_this_week, true);
  assert.equal(week.next_date.label, 'Due 18 Dec');
  const today = jobState(job({ due_date: TODAY }), { shipments: [parcel({ status: 'delivered', delivered_on: '2026-12-09' })], today: TODAY });
  assert.ok(today.flags.some((f) => f.key === 'due_today'));
  assert.equal(today.next_date.label, 'Due today');
  assert.equal(today.overdue_days, 0);
});

test('versions: the newest one per deliverable counts; content added before deliverables is kept, to be matched', () => {
  const st = jobState(job(), {
    content: [
      item('video-1', 'changes_requested', { id: 1, created_at: '2026-12-10T00:00:00Z', feedback: 'Brighter light' }),
      item('video-1', 'received', { id: 2, created_at: '2026-12-12T00:00:00Z' }),
      item(null, 'approved', { id: 3, title: 'Old upload' }),
    ],
    today: TODAY,
  });
  const v1 = st.content.items.find((i) => i.key === 'video-1');
  assert.equal(v1.current.id, 2);
  assert.equal(v1.versions, 2);
  assert.equal(v1.earlier[0].feedback, 'Brighter light');
  assert.equal(st.content.changes, 0, 'the change request was answered by the new version');
  assert.equal(st.content.extras.length, 1);
  assert.ok(st.flags.some((f) => f.key === 'unmatched'));
  assert.ok(st.flags.some((f) => f.key === 'review_needed'));
});

test('Meta: approved videos are ready to upload; one already in Meta Upload is finished there; uploaded only once Meta confirms', () => {
  const base = { shipments: [parcel({ status: 'delivered', delivered_on: '2026-12-09' })], today: TODAY };
  const j = job({ raw_footage: false, videos_requested: 1 });
  const ready = jobState(j, { ...base, content: [item('video-1', 'approved', { id: 7 })] });
  assert.equal(ready.next_action.key, 'upload_meta');
  assert.deepEqual(ready.content.meta_to_upload, [7]);
  assert.equal(ready.filters.ready_for_meta, true);
  const noUsage = jobState({ ...j, usage_rights: null }, { ...base, content: [item('video-1', 'approved')] });
  assert.equal(noUsage.next_action.key, 'upload_meta', 'usage rights no longer hold up Meta');
  assert.equal(noUsage.usage, undefined);
  const waiting = jobState(j, { ...base, content: [item('video-1', 'approved', { meta_upload_id: 3, mu_upload_status: 'ready', mu_meta_status: null })] });
  assert.equal(waiting.next_action.key, 'finish_meta');
  assert.deepEqual(waiting.content.meta_to_upload, []);
  const sending = jobState(j, { ...base, content: [item('video-1', 'approved', { meta_upload_id: 3, mu_upload_status: 'ready', mu_meta_status: 'working' })] });
  assert.equal(sending.content.items[0].meta.state, 'uploading');
  assert.equal(ms(sending, 'uploaded').status, 'current', 'not uploaded until Meta says so');
  const failed = jobState(j, { ...base, content: [item('video-1', 'approved', { meta_upload_id: 3, mu_upload_status: 'ready', mu_meta_status: 'failed', mu_meta_error: 'Too short' })] });
  assert.ok(failed.flags.some((f) => f.key === 'meta_failed'));
  const done = jobState(j, { ...base, content: [item('video-1', 'approved', { meta_upload_id: 3, mu_upload_status: 'ready', mu_meta_status: 'done', mu_meta_ad_id: '1202' })] });
  assert.equal(ms(done, 'uploaded').status, 'done');
  assert.equal(done.next_action.key, 'complete');
  assert.equal(done.filters.ready_for_meta, false);
});

test('a gift that was only recorded stays apart from a real order', () => {
  const st = jobState(job(), { shipments: [parcel({ status: 'draft', am_order_id: null, tracking_number: null })], today: TODAY });
  assert.equal(ms(st, 'ordered').status, 'attention');
  assert.equal(ms(st, 'ordered').label, 'Not ordered');
  assert.equal(ms(st, 'ordered').sub, 'Recorded only');
  assert.equal(st.stage.label, 'Not ordered');
  assert.equal(st.shipping.ordered, false);
  assert.equal(st.next_action.key, 'record_order');
  assert.ok(st.flags.some((f) => f.key === 'order_not_raised'));
  const noShippit = jobState(job(), { shipments: [parcel({ status: 'am_ordered', tracking_number: null })], today: TODAY });
  assert.ok(noShippit.flags.some((f) => f.key === 'no_shippit'));
  assert.equal(noShippit.next_action.key, 'fix_shipping');
});

test('completed and cancelled jobs carry no flags, filters or chases, and sort last', () => {
  for (const status of ['live', 'cancelled']) {
    const st = jobState(job({ status, due_date: '2026-12-01' }), { shipments: [parcel({ status: 'in_transit', expected_delivery_on: '2026-12-02' })], today: TODAY });
    assert.deepEqual(st.flags, []);
    assert.deepEqual(st.chase, []);
    assert.ok(Object.values(st.filters).every((v) => v === false));
    assert.equal(st.priority, 3);
    assert.equal(st.closed, true);
  }
});

test('a video sent back for changes is still owed: the due date, due this week and overdue still apply', () => {
  const base = { shipments: [parcel({ status: 'delivered', delivered_on: '2026-12-09' })], today: TODAY };
  const j = job({ raw_footage: false, videos_requested: 1, due_date: '2026-12-18' });
  const st = jobState(j, { ...base, content: [item('video-1', 'changes_requested', { feedback: 'Brighter light' })] });
  assert.equal(st.content.missing, 0);
  assert.equal(st.content.outstanding, 1);
  assert.equal(st.next_date.label, 'Due 18 Dec');
  assert.equal(st.filters.due_this_week, true);
  const late = jobState({ ...j, due_date: '2026-12-12' }, { ...base, content: [item('video-1', 'changes_requested', { feedback: 'Brighter light' })] });
  assert.equal(late.overdue_days, 3);
  assert.equal(late.next_action.key, 'chase');
  assert.deepEqual(late.chase.map((c) => c.about), ['changes'], 'the message is about the changes, not missing content');
  const done = jobState(j, { ...base, content: [item('video-1', 'approved')] });
  assert.equal(ms(done, 'content_due').status, 'done');
  assert.equal(done.filters.due_this_week, false);
});

test('Ordered needs ApparelMagic to confirm the order: a typed number that was not checked yet is "Checking order"', () => {
  const typed = jobState(job(), { shipments: [parcel({ status: 'draft', am_order_confirmed_at: null, am_order_date: null, tracking_number: null })], today: TODAY });
  assert.equal(typed.shipping.ordered, false);
  assert.equal(typed.shipping.checking, true);
  assert.equal(ms(typed, 'ordered').label, 'Checking order');
  assert.equal(ms(typed, 'ordered').status, 'attention');
  assert.equal(typed.next_action.key, 'check_order');
  assert.ok(typed.flags.some((f) => f.key === 'checking_order'));
  assert.equal(typed.stage.label, 'Checking order');
  const confirmed = jobState(job(), { shipments: [parcel({ status: 'am_ordered', tracking_number: null, am_order_date: '2026-12-02' })], today: TODAY });
  assert.equal(ms(confirmed, 'ordered').label, 'Ordered');
  assert.equal(ms(confirmed, 'ordered').date, '2026-12-02', "ApparelMagic's own date for the order");
  const unclear = jobState(job(), { shipments: [parcel({ status: 'needs_attention', am_order_id: null, am_order_confirmed_at: null, tracking_number: null })], today: TODAY });
  assert.equal(ms(unclear, 'ordered').label, 'Needs attention');
  assert.equal(unclear.stage.label, 'Needs attention');
});

test('a Shippit order or a printed label is not shipped; dispatch or a courier scan is', () => {
  const inShippit = jobState(job(), { shipments: [parcel({ tracking_state: 'order_placed' })], today: TODAY });
  assert.equal(ms(inShippit, 'packed').status, 'current');
  assert.equal(ms(inShippit, 'packed').label, 'Awaiting pick & pack');
  assert.equal(ms(inShippit, 'shipped').status, 'todo');
  assert.equal(inShippit.shipping.label_printed, false);
  const labelled = jobState(job(), { shipments: [parcel({ tracking_state: 'ready_for_pickup' })], today: TODAY });
  assert.equal(ms(labelled, 'packed').sub, 'Label printed');
  assert.equal(ms(labelled, 'shipped').status, 'todo', 'a printed label is still not shipped');
  assert.equal(labelled.shipping.label_printed, true);
  const dispatched = jobState(job(), { shipments: [parcel({ status: 'in_transit', shipped_on: '2026-12-05' })], today: TODAY });
  assert.equal(ms(dispatched, 'shipped').status, 'done');
  assert.equal(ms(dispatched, 'packed').label, 'Picked & packed');
  assert.equal(ms(dispatched, 'shipped').tracking_url, null, 'no real tracking address, no Track parcel');
  const tracked = jobState(job(), { shipments: [parcel({ status: 'in_transit', shipped_on: '2026-12-05', tracking_url: 'https://app.shippit.com/tracking/PPX1' })], today: TODAY });
  assert.equal(ms(tracked, 'shipped').tracking_url, 'https://app.shippit.com/tracking/PPX1');
  const partial = jobState(job(), { shipments: [parcel({ tracking_number: null, status: 'am_ordered' })], today: TODAY });
  assert.deepEqual([ms(partial, 'ordered').label, ms(partial, 'ordered').sub, ms(partial, 'packed').label], ['Ordered', 'Shippit order not made', 'Pick & pack'], 'only part sent: the missing step is named');
  const notYet = jobState(job(), { shipments: [parcel({ tracking_number: null, status: 'am_ordered' })], today: TODAY });
  assert.equal(notYet.shipping.label_printed, null, 'no Shippit order: nothing to say about a label');
  assert.equal(jobState(job(), { shipments: [parcel()], today: TODAY }).shipping.label_printed, null, 'tracking not read yet: not known');
});

test('content due is a deadline: never the current step, and met once everything is in', () => {
  const delivered = jobState(job({ raw_footage: false, videos_requested: 1 }), { shipments: [parcel({ status: 'delivered', delivered_on: '2026-12-09' })], today: TODAY });
  assert.equal(ms(delivered, 'content_due').deadline, true);
  assert.notEqual(ms(delivered, 'content_due').status, 'current');
  assert.equal(ms(delivered, 'received').status, 'current', 'the next real step is the content arriving');
  const met = jobState(job({ raw_footage: false, videos_requested: 1 }), { shipments: [parcel({ status: 'delivered', delivered_on: '2026-12-09' })], content: [item('video-1', 'received')], today: TODAY });
  assert.equal(ms(met, 'content_due').status, 'done');
  assert.equal(ms(met, 'content_due').sub, 'Met');
});
