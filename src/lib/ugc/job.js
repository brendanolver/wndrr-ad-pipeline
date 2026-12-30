'use strict';
// A UGC job's state (docs/ugc-module.md): where it's up to, what's late, and the one next thing to do. Pure: the overview list, the job page and the
// tests all use this one function, so a quick-filter count and the jobs it counts always agree.
//
// Built only from recorded facts: an ApparelMagic order number, a courier scan, a delivery, content rows and their review decisions, and Meta uploads
// Meta confirmed. A step without evidence is never ticked, and a date that wasn't given (Shippit's expected arrival) is never made up.

const tracking = require('./tracking');

const TZ = 'Australia/Melbourne';
const DAY_MS = 86400000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ORDINALS = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
const trim = (v) => (v == null ? '' : String(v).trim());

// A YYYY-MM-DD day in Melbourne for a DATE ('2026-12-12') or a moment (a Date, or an ISO string from JSON).
function dayOf(v) {
  if (!v) return null;
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
const melbourneToday = (now = new Date()) => dayOf(now);
const isoOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const daysFrom = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
// "12 Dec", or "12 Dec 2027" outside today's year.
function fmtDay(day, today) {
  if (!day) return '';
  const [y, m, d] = day.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]}${today && Number(today.slice(0, 4)) !== y ? ` ${y}` : ''}`;
}
// Monday to Sunday of today's week.
function weekOf(today) {
  const t = Date.parse(`${today}T00:00:00Z`);
  const dow = (new Date(t).getUTCDay() + 6) % 7;
  return [isoOf(t - dow * DAY_MS), isoOf(t + (6 - dow) * DAY_MS)];
}
const plural = (n, one, many) => `${n} ${n === 1 ? one : many || `${one}s`}`;
const firstName = (name) => trim(name).split(/\s+/)[0] || 'there';
const maxDay = (days) => days.filter(Boolean).sort().pop() || null;
const minDay = (days) => days.filter(Boolean).sort()[0] || null;

// ---------- deliverables and content ----------
// What the creator hands over: the edited videos, and the raw footage when the job asks for it.
function expectedDeliverables(job) {
  const n = Math.max(1, Math.min(20, Number(job.videos_requested) || 1));
  const out = [];
  for (let i = 1; i <= n; i++) out.push({ key: `video-${i}`, label: `Video ${i}`, kind: 'video', for_meta: true, n: i });
  if (job.raw_footage) out.push({ key: 'raw', label: 'Raw footage', kind: 'raw', for_meta: false, n: null });
  return out;
}
const deliverableLabel = (key) => (key === 'raw' ? 'Raw footage' : /^video-(\d+)$/.test(String(key)) ? `Video ${String(key).slice(6)}` : null);

// Where a piece of content is up to in Meta: read from its Meta Upload row (mu_*), or "On Meta" as recorded by hand before v2.7.1.
function metaOf(x) {
  if (!x) return { state: 'none' };
  if (x.status === 'sent_to_meta') return { state: 'uploaded', by_hand: true, ad_id: x.meta_ad_id || null, label: 'On Meta (recorded by hand)' };
  if (!x.meta_upload_id || (x.mu_hidden && x.mu_meta_status !== 'done')) return { state: 'none' };
  if (x.mu_meta_status === 'done') return { state: 'uploaded', ad_id: x.mu_meta_ad_id || null, label: 'In Meta' };
  if (x.mu_meta_status === 'queued' || x.mu_meta_status === 'working') return { state: 'uploading', label: 'Sending to Meta' };
  if (x.mu_meta_status === 'failed') return { state: 'failed', error: x.mu_meta_error || null, label: 'Meta upload failed' };
  if (x.mu_upload_status !== 'ready') return { state: 'file_incomplete', label: "The file didn't finish uploading" };
  return { state: 'waiting', label: 'In Meta Upload, not sent yet' };
}

const byTime = (a, b) => (new Date(a.created_at) - new Date(b.created_at)) || (a.id - b.id);
const RECEIVED = (x) => Boolean(x) && x.status !== 'rejected';
const APPROVED = (x) => Boolean(x) && (x.status === 'approved' || x.status === 'sent_to_meta');

function contentState(job, content) {
  const expected = expectedDeliverables(job);
  const slots = new Map(expected.map((d) => [d.key, []]));
  const unmatched = [];
  [...(content || [])].sort(byTime).forEach((x) => {
    if (x.deliverable && slots.has(x.deliverable)) slots.get(x.deliverable).push(x);
    else unmatched.push(x);
  });
  const items = expected.map((d) => {
    const versions = slots.get(d.key);
    const current = versions[versions.length - 1] || null;
    return { ...d, current, versions: versions.length, earlier: versions.slice(0, -1).reverse(), status: current ? current.status : 'missing', meta: metaOf(current) };
  });
  const extras = unmatched.map((x) => ({ key: x.deliverable || null, label: deliverableLabel(x.deliverable) || x.title || 'Content', kind: x.kind, for_meta: x.kind === 'video', current: x, versions: 1, earlier: [], status: x.status, meta: metaOf(x), unmatched: true }));
  const total = items.length;
  // Still owed by the creator: nothing yet, rejected, or sent back for changes. The due date applies until each one is in.
  const outstanding = items.filter((i) => !i.current || ['rejected', 'changes_requested'].includes(i.current.status)).length;
  const received = items.filter((i) => RECEIVED(i.current)).length;
  const approved = items.filter((i) => APPROVED(i.current)).length;
  const videos = items.filter((i) => i.for_meta).length;
  const rawItem = items.find((i) => i.kind === 'raw') || null;
  const uploaded = items.filter((i) => i.for_meta && i.meta.state === 'uploaded').length;
  const all = [...items, ...extras].filter((i) => i.current);
  const toReview = all.filter((i) => i.current.status === 'received').length;
  const changes = all.filter((i) => i.current.status === 'changes_requested');
  const linkProblems = all.filter((i) => i.current.link_problem_at);
  // Approved videos that aren't in Meta yet and aren't on their way: what Upload to Meta is for.
  const metaReady = all.filter((i) => i.for_meta && i.current.status === 'approved' && ['none', 'waiting', 'failed', 'file_incomplete'].includes(i.meta.state));
  const metaFailed = all.filter((i) => i.meta.state === 'failed');
  return {
    items, extras, total, received, approved, videos, uploaded, missing: total - received, outstanding,
    videos_received: items.filter((i) => i.for_meta && RECEIVED(i.current)).length, videos_approved: items.filter((i) => i.for_meta && APPROVED(i.current)).length,
    raw: Boolean(rawItem), raw_received: Boolean(rawItem && RECEIVED(rawItem.current)), raw_approved: Boolean(rawItem && APPROVED(rawItem.current)),
    to_review: toReview, changes: changes.length, changes_items: changes, link_problems: linkProblems.length,
    meta_ready: metaReady.map((i) => i.current.id), meta_failed: metaFailed.length,
    // Of those, the ones with no file in Meta Upload yet (the rest are there already, waiting to be sent or retried).
    meta_to_upload: metaReady.filter((i) => ['none', 'file_incomplete'].includes(i.meta.state)).map((i) => i.current.id),
  };
}

// ---------- parcels ----------
function shippingState(shipments, today) {
  const live = (shipments || []).filter((s) => s.status !== 'cancelled');
  if (!live.length) return { any: false, parcels: 0 };
  const isDelivered = (s) => s.status === 'delivered' || Boolean(s.delivered_on);
  const isShipped = (s) => isDelivered(s) || s.status === 'in_transit' || Boolean(s.shipped_on) || tracking.hasShipped(s.tracking_state);
  const undelivered = live.filter((s) => !isDelivered(s));
  // Ordered only once ApparelMagic itself confirmed the order (read back after the app placed it, or looked up when its number was typed).
  const confirmed = (s) => Boolean(s.am_order_id) && Boolean(s.am_order_confirmed_at);
  const ordered = live.every(confirmed);
  const allShipped = live.every(isShipped);
  const allDelivered = undelivered.length === 0;
  const expected = maxDay(undelivered.map((s) => dayOf(s.expected_delivery_on)));
  const late = undelivered.some((s) => s.expected_delivery_on && dayOf(s.expected_delivery_on) < today);
  const problemParcel = undelivered.find((s) => tracking.isProblem(s.tracking_state));
  const withTracking = live.find((s) => s.tracking_number);
  return {
    any: true,
    parcels: live.length,
    ordered,
    ordered_on: ordered ? minDay(live.map((s) => dayOf(s.am_order_date) || dayOf(s.am_order_confirmed_at))) : null,
    am_order_ids: live.map((s) => s.am_order_id).filter(Boolean),
    not_raised: live.some((s) => !s.am_order_id && s.status !== 'needs_attention'),
    // An order number not confirmed by ApparelMagic yet (it couldn't be reached when it was typed): "Checking order", never Ordered.
    checking: live.some((s) => s.am_order_id && !s.am_order_confirmed_at && s.status !== 'needs_attention'),
    attention: live.some((s) => s.status === 'needs_attention'),
    no_shippit: live.some((s) => confirmed(s) && !s.tracking_number && s.status === 'am_ordered'),
    // Shippit's tracking shows the label printed (the warehouse prints it in Shippit); false until it does, null with no Shippit order.
    // null with no Shippit order, or before its tracking has been read.
    label_printed: (() => {
      const withT = live.filter((s) => s.tracking_number);
      if (!withT.length || withT.some((s) => !s.tracking_state)) return null;
      return withT.every((s) => tracking.labelPrinted(s.tracking_state));
    })(),
    all_shipped: allShipped,
    shipped_on: allShipped ? maxDay(live.map((s) => dayOf(s.shipped_on))) : null,
    in_transit: live.some((s) => isShipped(s) && !isDelivered(s)),
    all_delivered: allDelivered,
    delivered_on: allDelivered ? maxDay(live.map((s) => dayOf(s.delivered_on))) : null,
    delivered_parcels: live.filter(isDelivered).length,
    expected_on: expected,
    late,
    problem: problemParcel ? tracking.labelOf(problemParcel.tracking_state) : null,
    tracking_number: withTracking ? withTracking.tracking_number : null,
    // Only a real web address is offered as Track parcel.
    tracking_url: withTracking && /^https:\/\/[^\s]+$/i.test(String(withTracking.tracking_url || '')) ? withTracking.tracking_url : null,
    tracking_checked_at: live.map((s) => s.tracking_checked_at).filter(Boolean).sort((a, b) => new Date(b) - new Date(a))[0] || null,
    tracking_error: (live.find((s) => s.tracking_error) || {}).tracking_error || null,
  };
}

// ---------- the creator-facing chase messages ----------
function describeMissing(items) {
  const missing = items.filter((i) => !RECEIVED(i.current));
  const vids = missing.filter((i) => i.kind === 'video');
  const allVideos = items.filter((i) => i.kind === 'video');
  const parts = [];
  if (vids.length) {
    if (allVideos.length === 1) parts.push('the video');
    else if (vids.length === allVideos.length) parts.push('the videos');
    else if (vids.length === 1) parts.push(ORDINALS[vids[0].n] ? `the ${ORDINALS[vids[0].n]} video` : `video ${vids[0].n}`);
    else parts.push(`videos ${vids.slice(0, -1).map((i) => i.n).join(', ')} and ${vids[vids.length - 1].n}`);
  }
  if (missing.some((i) => i.kind === 'raw')) parts.push('the raw footage');
  return parts.join(' and ');
}
// "for the December try-on", or "for WNDRR" when the brief has no title of its own.
const forThe = (title) => (!trim(title) ? 'WNDRR' : /^the\s/i.test(trim(title)) ? trim(title) : `the ${trim(title)}`);

// A brief's name on the page: its own title, or "<creator> · Dec 2026" (with "(2)" for a second brief for them that month).
// month_seq is that number, from the store. short is the line under the creator's name in the list.
function jobLabel(job) {
  const title = trim(job.title);
  const day = dayOf(job.created_at);
  const month = day ? `${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}` : '';
  const seq = Number(job.month_seq) > 1 ? ` (${Number(job.month_seq)})` : '';
  return {
    label: title || [trim(job.creator_name), month].filter(Boolean).join(' · ') + seq || 'Brief',
    short: title || (month ? `${month} brief${seq}` : 'Brief'),
    titled: Boolean(title),
  };
}

function chaseMessages(job, c, sh, today) {
  const hi = `Hey ${firstName(job.creator_name)},`;
  const out = [];
  const due = dayOf(job.due_date);
  if (c.missing > 0 && due && due <= today) {
    const several = c.items.filter((i) => !RECEIVED(i.current)).length > 1;
    const when = due < today ? `${several ? 'They were' : 'It was'} due on ${fmtDay(due, today)}.` : `${several ? "They're" : "It's"} due today.`;
    out.push({ about: 'content', label: `Missing content: ${describeMissing(c.items)}`, text: `${hi} just checking in on ${describeMissing(c.items)} for ${forThe(job.title)}. ${when} Could you let us know when you can send ${several ? 'them' : 'it'} through?` });
  }
  c.changes_items.forEach((i) => {
    const feedback = trim(i.current.feedback);
    out.push({ about: 'changes', label: `Changes requested: ${i.label}`, text: `${hi} thanks for sending ${i.label.toLowerCase()} for ${forThe(job.title)}. Just following up on the changes we asked for${feedback ? `: ${feedback}` : ''}. Could you let us know when you can send the new version?` });
  });
  if (sh.any && !sh.all_delivered && (sh.late || sh.problem)) {
    const detail = sh.problem ? `The tracking shows "${sh.problem}".` : `It was expected around ${fmtDay(sh.expected_on, today)}.`;
    out.push({ about: 'parcel', label: sh.problem ? `Parcel: ${sh.problem}` : 'Parcel late', text: `${hi} just checking whether your WNDRR parcel has arrived yet. ${detail} If it hasn't turned up, let us know and we'll sort it out with the courier.` });
  }
  return out;
}

// ---------- the job ----------
// Whether someone has started the brief itself: written hooks, "What to include" points (mention_notes), a script, shots or captions. The WNDRR
// Do's & don'ts a new brief is filled with don't count, so a brief that only has those still says "Continue brief".
const BRIEF_KEYS = ['hooks', 'script', 'scripts', 'shots', 'caption_ideas'];
const filled = (v) => (typeof v === 'string' ? v.trim() : v && (trim(v.line) || trim(v.shot) || trim(v.text)));
const briefHasText = (b) => Boolean(b) && BRIEF_KEYS.some((k) => Array.isArray(b[k]) && b[k].some(filled));

const flag = (key, label, tone) => ({ key, label, tone });

// The brief's products against the last stock check (lib/ugc/awaiting.js): how many are still waiting for stock, and how many that were waiting are in.
function stockState(job) {
  const list = Array.isArray(job.products) ? job.products : null;
  const waiting = list ? list.filter((p) => p.awaiting_since && !p.stock_ready_at).length : Number(job.products_awaiting) || 0;
  const arrived = list ? list.filter((p) => p.stock_ready_at).length : Number(job.products_arrived) || 0;
  return { state: waiting ? 'awaiting' : arrived ? 'ready' : null, waiting, arrived };
}

// job: a ugc_briefs row with creator_name, address_ok and products (a list, or a count). shipments and content: its rows (content with the mu_* columns
// of its Meta Upload row). today: YYYY-MM-DD in Melbourne.
function jobState(job, { shipments = [], content = [], today = melbourneToday() } = {}) {
  const c = contentState(job, content);
  const sh = shippingState(shipments, today);
  const due = dayOf(job.due_date);
  const cancelled = job.status === 'cancelled';
  const complete = job.status === 'live';
  const closed = cancelled || complete;
  const products = Array.isArray(job.products) ? job.products.length : Number(job.products) || 0;
  const hasBrief = briefHasText(job.brief) || Boolean(trim(job.mention_notes)) || Boolean(trim(job.creative_direction));
  const overdueDays = due && c.outstanding > 0 && due < today ? daysFrom(due, today) : 0;
  const dueToday = Boolean(due) && c.outstanding > 0 && due === today;

  // The timeline. status: done | current | late | attention | todo. A step is only done with evidence for it; the first step not done is
  // current (never styled as done). Content due is a deadline, not a step: it is never current, and it is "met" once everything is in.
  // Until a gift is recorded or ordered, a product that is out of stock holds the order back; the moment it is all in, the brief says so.
  const stock = sh.any || closed ? { state: null, waiting: 0, arrived: 0 } : stockState(job);
  const readyToOrder = products > 0 && job.address_ok !== false;
  const m = [];
  if (stock.state === 'awaiting') m.push({ key: 'ordered', label: 'Awaiting stock', status: 'todo', sub: `${stock.waiting} of ${plural(products, 'product')}` });
  else if (!sh.any) m.push({ key: 'ordered', label: readyToOrder ? 'Ready to order' : 'Not ordered', status: 'todo', sub: readyToOrder ? null : !products ? 'No products yet' : 'Address missing' });
  else if (!sh.ordered && sh.attention) m.push({ key: 'ordered', label: 'Needs attention', status: 'attention', sub: 'Order not confirmed' });
  else if (!sh.ordered && sh.checking) m.push({ key: 'ordered', label: 'Checking order', status: 'attention', sub: 'Not confirmed by ApparelMagic yet' });
  else if (!sh.ordered) m.push({ key: 'ordered', label: 'Not ordered', status: 'attention', sub: 'Recorded only' });
  // Sent to the warehouse: ApparelMagic confirmed the order and its Shippit order exists (where the warehouse picks it from). Only part of that
  // done: the ApparelMagic order stands, and the missing step is named.
  else if (sh.attention || sh.no_shippit) m.push({ key: 'ordered', label: 'Ordered', status: 'attention', date: sh.ordered_on, sub: sh.attention ? 'Shipping needs attention' : 'Shippit order not made' });
  else m.push({ key: 'ordered', label: 'Order sent to warehouse', status: 'done', date: sh.ordered_on });
  // Pick & pack is its own step, so Shipped stays pending until dispatch is confirmed (a dispatch date or Shippit's tracking).
  const atWarehouse = sh.any && sh.ordered && !sh.attention && !sh.no_shippit;
  if (sh.all_shipped) m.push({ key: 'packed', label: 'Picked & packed', status: 'done' });
  else m.push({ key: 'packed', label: atWarehouse ? 'Awaiting pick & pack' : 'Pick & pack', status: 'todo', sub: atWarehouse && sh.label_printed === true ? 'Label printed' : null });
  m.push(sh.all_shipped
    ? { key: 'shipped', label: 'Shipped', status: 'done', date: sh.shipped_on, tracking_url: sh.tracking_url || null }
    : { key: 'shipped', label: 'Shipped', status: 'todo' });
  if (sh.any && sh.all_delivered) m.push({ key: 'delivered', label: 'Delivered', status: 'done', date: sh.delivered_on });
  else {
    const sub = !sh.any ? null : sh.expected_on ? `Expected ${fmtDay(sh.expected_on, today)}` : sh.in_transit ? 'Expected arrival not available yet' : null;
    m.push({ key: 'delivered', label: 'Delivered', status: sh.late || sh.problem ? 'late' : 'todo', sub: sh.problem || (sh.parcels > 1 && sh.delivered_parcels ? `${sh.delivered_parcels} of ${sh.parcels} parcels` : sub) });
  }
  m.push({
    key: 'content_due', label: 'Content due', date: due, deadline: true,
    status: c.outstanding === 0 ? 'done' : overdueDays ? 'late' : 'todo',
    sub: !due ? 'No date set' : c.outstanding === 0 ? 'Met' : overdueDays ? `${plural(overdueDays, 'day')} overdue` : dueToday ? 'Due today' : null,
  });
  // Edited videos are counted on their own; raw footage is said separately (it is never an edited video, and never goes to Meta).
  const vids = (n, of) => `${n} of ${plural(of, 'edited video')}`;
  const rawNote = (state) => (c.raw ? ` · Raw footage ${state}` : '');
  m.push({ key: 'received', label: 'Content received', status: c.received === c.total ? 'done' : 'todo',
    sub: `${vids(c.videos_received, c.videos)}${rawNote(c.raw_received ? 'received' : 'pending')}` });
  m.push({ key: 'approved', label: 'Approved', status: c.approved === c.total ? 'done' : 'todo',
    sub: `${vids(c.videos_approved, c.videos)}${rawNote(c.raw_approved ? 'approved' : c.raw_received ? 'to review' : 'pending')}` });
  m.push({ key: 'uploaded', label: 'Uploaded to Meta', status: c.videos && c.uploaded === c.videos ? 'done' : 'todo', sub: vids(c.uploaded, c.videos) });
  if (!closed) {
    const first = m.find((x) => x.status !== 'done' && !x.deadline);
    if (first && first.status === 'todo') first.status = 'current';
  }

  // Flags, most urgent first.
  const flags = [];
  if (!closed) {
    if (overdueDays) flags.push(flag('content_overdue', 'Content overdue', 'red'));
    if (sh.any && !sh.all_delivered && sh.late) flags.push(flag('parcel_late', 'Parcel late', 'red'));
    if (sh.any && sh.problem) flags.push(flag('parcel_problem', `Parcel: ${sh.problem}`, 'red'));
    if (sh.any && sh.attention) flags.push(flag('shipping_attention', 'Parcel needs checking', 'red'));
    if (stock.state === 'ready') flags.push(flag('stock_ready', 'Stock ready to order', 'green'));
    if (dueToday) flags.push(flag('due_today', 'Due today', 'amber'));
    if (stock.state === 'awaiting') flags.push(flag('awaiting_stock', 'Awaiting stock', 'amber'));
    if (c.changes) flags.push(flag('changes_requested', 'Changes requested', 'amber'));
    if (sh.any && sh.checking) flags.push(flag('checking_order', 'Checking order', 'amber'));
    if (sh.any && sh.not_raised) flags.push(flag('order_not_raised', 'Order not raised', 'amber'));
    if (sh.any && sh.no_shippit && !sh.attention) flags.push(flag('no_shippit', 'Shippit order not made', 'amber'));
    if (!sh.any && job.address_ok === false) flags.push(flag('address_missing', 'Address missing', 'amber'));
    if (c.link_problems) flags.push(flag('link_problem', 'Link needs attention', 'amber'));
    if (c.extras.some((i) => i.unmatched)) flags.push(flag('unmatched', 'Content to match', 'amber'));
    if (c.to_review) flags.push(flag('review_needed', 'Review needed', 'neutral'));
    if (c.meta_failed) flags.push(flag('meta_failed', 'Meta upload failed', 'red'));
    if (c.meta_ready.length) flags.push(flag('ready_for_meta', 'Ready for Meta', 'purple'));
  }

  // Where it's up to, as one chip and a line under it.
  let stage;
  if (cancelled) stage = { label: 'Cancelled', tone: 'neutral', sub: '' };
  else if (complete) stage = { label: 'Complete', tone: 'green', sub: c.uploaded ? `${c.uploaded} on Meta` : '' };
  else if (c.uploaded > 0) stage = { label: c.uploaded === c.videos ? 'On Meta' : 'Going to Meta', tone: 'purple', sub: `${c.uploaded} of ${c.videos} on Meta` };
  else if (c.received > 0 && c.missing > 0) stage = { label: 'Content due', tone: 'amber', sub: `${c.received} of ${c.total} received` };
  else if (c.to_review > 0) stage = { label: 'Content received', tone: 'blue', sub: `${plural(c.to_review, 'item')} to review` };
  else if (c.changes > 0) stage = { label: 'Changes requested', tone: 'amber', sub: 'Waiting for a new version' };
  else if (c.total && c.approved === c.total) stage = { label: 'Approved', tone: 'green', sub: `${c.approved} of ${c.total} approved` };
  else if (c.received > 0) stage = { label: 'Content received', tone: 'blue', sub: `${c.received} of ${c.total} received` };
  else if (sh.any && sh.all_delivered) stage = { label: 'Delivered', tone: 'green', sub: due ? `Content due ${fmtDay(due, today)}` : 'Waiting for content' };
  else if (sh.any && sh.in_transit) stage = { label: 'Shipped', tone: 'blue', sub: sh.tracking_number ? 'Tracking available' : 'In transit' };
  else if (sh.any && sh.ordered) stage = { label: 'Ordered', tone: 'blue', sub: sh.attention ? 'Shipping needs attention' : sh.no_shippit ? 'Shippit order not made' : sh.label_printed ? 'Label printed' : 'Waiting for the warehouse' };
  else if (sh.any && sh.attention) stage = { label: 'Needs attention', tone: 'red', sub: 'Order not confirmed' };
  else if (sh.any && sh.checking) stage = { label: 'Checking order', tone: 'amber', sub: 'Not confirmed by ApparelMagic yet' };
  else if (sh.any) stage = { label: 'Not ordered', tone: 'neutral', sub: 'Gift recorded only' };
  else if (!hasBrief) stage = { label: 'Draft brief', tone: 'neutral', sub: 'Not ordered' };
  else if (job.brief_sent_at) stage = { label: 'Brief sent', tone: 'blue', sub: stock.state === 'awaiting' ? 'Awaiting stock' : readyToOrder ? 'Ready to order' : 'Not ordered' };
  else stage = { label: 'Brief ready', tone: 'neutral', sub: 'Brief not sent yet' };

  // The one next thing to do.
  let next;
  if (closed) next = { key: 'view', label: 'View brief' };
  else if (sh.any && sh.attention) next = { key: 'fix_shipping', label: 'Check parcel' };
  else if (overdueDays) next = { key: 'chase', label: 'Chase' };
  else if (sh.any && !sh.all_delivered && (sh.late || sh.problem)) next = { key: 'track_parcel', label: 'Track parcel' };
  else if (c.to_review) next = { key: 'review', label: 'Review' };
  else if (c.meta_to_upload.length) next = { key: 'upload_meta', label: 'Upload to Meta' };
  else if (c.meta_ready.length) next = { key: 'finish_meta', label: 'Finish in Meta Upload' };
  else if (!sh.any && !hasBrief && c.received === 0) next = { key: 'finish_brief', label: 'Continue brief' };
  else if (!sh.any && (!products || job.address_ok === false)) next = { key: 'finish_job', label: 'Finish setup' };
  else if (stock.state === 'awaiting') next = { key: 'await_stock', label: 'Check stock' };
  else if (!sh.any) next = { key: 'send_gift', label: 'Send to warehouse' };
  else if (sh.checking) next = { key: 'check_order', label: 'Check order' };
  else if (sh.not_raised) next = { key: 'record_order', label: 'Record order' };
  else if (sh.no_shippit) next = { key: 'fix_shipping', label: 'Finish shipping' };
  else if (sh.in_transit) next = { key: 'track_parcel', label: 'Track parcel' };
  else if (c.total && c.approved === c.total && (!c.videos || c.uploaded === c.videos)) next = { key: 'complete', label: 'Mark complete' };
  else next = { key: 'view', label: 'View brief' };

  // The next date worth knowing.
  let nextDate = null;
  if (!closed) {
    if (sh.any && sh.ordered && !sh.all_delivered && c.received === 0) {
      nextDate = sh.expected_on
        ? { kind: 'expected', date: sh.expected_on, label: `Expected ${fmtDay(sh.expected_on, today)}`, tone: sh.late ? 'red' : null }
        : sh.in_transit ? { kind: 'expected', date: null, label: 'Expected arrival not available yet' }
          : { kind: 'ordered', date: sh.ordered_on, label: `Ordered ${fmtDay(sh.ordered_on, today)}` };
    } else if (c.outstanding > 0 && due) {
      nextDate = overdueDays ? { kind: 'due', date: due, label: fmtDay(due, today), sub: `${plural(overdueDays, 'day')} overdue`, tone: 'red' }
        : dueToday ? { kind: 'due', date: due, label: 'Due today', tone: 'amber' }
          : { kind: 'due', date: due, label: `${sh.any ? 'Due' : 'Content due'} ${fmtDay(due, today)}` };
    } else if (c.meta_ready.length) nextDate = { kind: 'ready', date: today, label: 'Ready now' };
    else if (c.to_review) nextDate = { kind: 'review', date: today, label: 'Waiting on us' };
  }

  const [monday, sunday] = weekOf(today);
  const chase = closed ? [] : chaseMessages(job, c, sh, today);
  const filters = {
    needs_chasing: !closed && (Boolean(overdueDays) || (sh.any && !sh.all_delivered && (sh.late || Boolean(sh.problem)))),
    in_transit: !closed && sh.any && sh.in_transit,
    due_this_week: !closed && c.outstanding > 0 && Boolean(due) && due >= monday && due <= sunday,
    ready_for_meta: !closed && c.meta_ready.length > 0,
  };
  const red = flags.some((f) => f.tone === 'red');
  const acting = ['review', 'upload_meta', 'finish_meta', 'send_gift', 'finish_brief', 'finish_job', 'record_order', 'check_order', 'fix_shipping', 'complete'].includes(next.key) || flags.some((f) => f.tone === 'amber');
  return {
    today,
    stage,
    milestones: m,
    flags,
    next_action: next,
    next_date: nextDate,
    filters,
    chase,
    priority: closed ? 3 : red ? 0 : acting ? 1 : 2,
    sort_date: (nextDate && nextDate.date) || due || '9999-12-31',
    content: c,
    shipping: sh,
    stock,
    closed,
    has_brief: hasBrief,
    // A saved draft reopens in the brief builder: not sent, no gift, no content yet.
    is_draft: !closed && job.status === 'draft' && !job.brief_sent_at && !sh.any && !(content || []).length,
    overdue_days: overdueDays,
  };
}

module.exports = {
  TZ, dayOf, melbourneToday, fmtDay, weekOf, firstName,
  expectedDeliverables, deliverableLabel, metaOf, contentState, shippingState, chaseMessages, describeMissing, briefHasText, jobLabel, jobState,
};
