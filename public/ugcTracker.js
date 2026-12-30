// UGC Tracker (docs/ugc-module.md, "UGC Tracker"): the Tracker tab (four target cards and the creator table), the creator drawer and the Performance tab.
// It shows what src/lib/ugc/tracker.js works out from the stored creators, briefs and content, and edits it in place through /api/ugc/creators/:id/tracking,
// /contact and /targets. It owns no data of its own. ugc.js creates it with the page's helpers (`host`) and calls it for the Tracker and Performance views.
(function () {
  'use strict';

  const ICONS = {
    contacted: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 3 3 10.5l7 2.5 2.5 7z"/><path d="M21 3 10 13"/></svg>',
    trialled: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 3h6M10 3v6l-5.5 9.5A1.5 1.5 0 0 0 5.8 21h12.4a1.5 1.5 0 0 0 1.3-2.5L14 9V3"/><path d="M7.5 15h9"/></svg>',
    delivered: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M10 9l5 3-5 3z"/></svg>',
    retained: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.5 6.6 19.5l1.2-6L3.3 9.3l6.1-.7z"/></svg>',
  };
  const CARD = {
    contacted: { title: 'New creators contacted', hint: 'Unique new creators reached for the first time in the week shown. Follow-ups and creators already in the network are not counted.' },
    trialled: { title: 'New creators trialled', hint: 'Trials that were approved and commissioned in the month shown. Existing creators are not counted.' },
    delivered: { title: 'UGC ads delivered', hint: 'Edited videos approved in the month shown (the newest version of each video).' },
    retained: { title: 'New retained creators', hint: 'Creators who became monthly retainers in the quarter shown. Existing retainers are not counted.' },
  };
  const PERIOD_WORD = { weekly: 'weekly', monthly: 'monthly', quarterly: 'quarterly' };
  const CARD_KEYS = ['contacted', 'trialled', 'delivered', 'retained'];
  // The view: one main category (default Active creators), then Needs follow-up, Overdue and Needs review on top of it, any combination.
  // Active / Inactive / Archived is the creator's relationship (separate from their type). The type filters only show Active creators.
  const rel = (r) => r.relationship || 'active';
  const CATEGORIES = [
    { key: 'active', label: 'Active creators', test: (r) => rel(r) === 'active' },
    { key: 'new', label: 'New creators', test: (r) => rel(r) === 'active' && r.type === 'prospect' },
    { key: 'trial', label: 'Trial creators', test: (r) => rel(r) === 'active' && r.type === 'trial' },
    { key: 'existing', label: 'Existing creators', test: (r) => rel(r) === 'active' && r.type === 'rotational' },
    { key: 'retainers', label: 'Monthly retainers', test: (r) => rel(r) === 'active' && r.type === 'retained' },
    { key: 'inactive', label: 'Inactive', test: (r) => rel(r) === 'inactive' },
    { key: 'archived', label: 'Archived', test: (r) => rel(r) === 'archived' },
  ];
  const SECONDARY = [
    { key: 'needs_follow_up', label: 'Needs follow-up', dot: 'amber', hint: 'The next action is due today or earlier, or a brief needs chasing' },
    { key: 'overdue', label: 'Overdue', dot: 'red', hint: 'Content is past its due date, or the next action is past its due date' },
    { key: 'needs_review', label: 'Needs review', dot: 'grey', hint: 'Active creators with no activity for the review period (set under Edit targets)' },
  ];
  const CLASSIFY = {
    inactive: { verb: 'Make inactive', title: (n) => `Make ${n} inactive?`, sub: 'Not pursuing them for now, but may revisit: no reply, or temporarily unavailable. Their type, briefs, content and history are kept.', ok: 'Make inactive', placeholder: 'e.g. No reply after two follow-ups, back in the new year' },
    archived: { verb: 'Archive', title: (n) => `Archive ${n}?`, sub: "No current intention of working with them again. They can't be given new briefs until reactivated. Their type, briefs, content and history are kept.", ok: 'Archive', placeholder: 'e.g. Content quality below expectations' },
    active: { verb: 'Reactivate', title: (n) => `Reactivate ${n}?`, sub: 'Back on the working list as an active creator.', ok: 'Reactivate', placeholder: 'Optional note' },
  };
  const KIND_LABEL = { outreach: 'Reached out', follow_up: 'Followed up', reply: 'Heard back', note: 'Note' };
  const CONTENT_LABEL = { received: 'Ready to review', approved: 'Approved', changes_requested: 'Changes requested', rejected: 'Rejected', sent_to_meta: 'On Meta', missing: 'Not received' };
  const CONTENT_TONE = { received: 'blue', approved: 'green', changes_requested: 'amber', rejected: 'neutral', sent_to_meta: 'purple', missing: 'neutral' };
  const HISTORY_KINDS = new Set(['contact', 'note', 'tracker', 'creator_added', 'creator_status', 'relationship']);
  const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

  function create(host) {
    const { esc, chip, call } = host;
    const T = {
      data: null, offsets: { contacted: 0, trialled: 0, delivered: 0, retained: 0 }, sort: { key: null, dir: 1 }, filter: 'active', sub: {}, search: '', loading: false, error: null,
      drawer: null, perf: null, perfDays: 90, perfOpen: null, bound: false, busy: false,
    };

    // ---------- loading ----------
    async function load({ quiet = false } = {}) {
      T.loading = !quiet;
      try {
        T.data = await call(`/tracker?${offsetQuery()}`);
        T.error = null;
        for (const c of T.data.kpis.cards) T.offsets[c.key] = c.offset;
      } catch (err) { T.error = err.message || 'The Tracker could not load.'; }
      T.loading = false;
    }
    // Each card is at its own period. The server returns the offset it actually used (a card can't go back past where its target starts).
    const offsetQuery = () => CARD_KEYS.map((k) => `${k}=${T.offsets[k] || 0}`).join('&');
    async function moveCard(key, step) {
      const next = step === 0 ? 0 : (T.offsets[key] || 0) + step;
      if (next > 0) return;
      const before = T.offsets[key];
      T.offsets[key] = next;
      try {
        const k = await call(`/tracker/kpis?${offsetQuery()}`);
        T.data.kpis = k;
        for (const c of k.cards) T.offsets[c.key] = c.offset;
      } catch (err) { T.offsets[key] = before; host.fail(err); }
      host.render();
    }
    async function loadPerformance() {
      try { T.perf = await call(`/performance?days=${T.perfDays}`); T.perfError = null; } catch (err) { T.perfError = err.message || 'Performance could not load.'; }
    }
    const rowById = (id) => (T.data ? T.data.rows.find((r) => r.id === Number(id)) : null);
    const vocab = () => (T.data && T.data.vocab) || { types: [], stages: [], channels: [] };

    // ---------- the cards ----------
    function cardHtml(c) {
      const meta = CARD[c.key];
      const pct = c.pct == null ? 0 : c.pct;
      const done = c.target > 0 && c.count >= c.target;
      const arrow = (dir, ok) => `<button type="button" class="tk-nav" data-tk="kpi-${dir}" data-key="${c.key}"${ok ? '' : ' disabled'} aria-label="${dir === 'prev' ? 'Previous' : 'Next'} ${esc(c.noun)} for ${esc(meta.title)}" title="${dir === 'prev' ? 'Previous' : 'Next'} ${esc(c.noun)}">${dir === 'prev' ? '‹' : '›'}</button>`;
      const lead = c.period === 'weekly' && c.is_current && !c.starts_note ? 'This week · ' : '';
      return `<article class="tk-card tk-kpi" data-kpi="${c.key}">
        <div class="tk-kpi-icon" aria-hidden="true">${ICONS[c.key]}</div>
        <div class="tk-kpi-body">
          <div class="tk-kpi-top"><div class="tk-kpi-title">${esc(meta.title)} <span class="tk-info" title="${esc(meta.hint)}" aria-label="${esc(meta.hint)}" tabindex="0">i</span></div>
            <div class="tk-navs">${arrow('prev', c.can_prev)}${arrow('next', c.can_next)}</div></div>
          <div class="tk-kpi-num"><b data-count>${c.count}</b><span class="tk-kpi-of"> / ${c.target}</span></div>
          <div class="tk-kpi-sub"><span data-period>${lead}${esc(c.period_text)}</span>${c.note ? ` <span class="tk-muted">· ${esc(c.note)}</span>` : ''}${c.is_current ? '' : ` <button type="button" class="tk-nowlink" data-tk="kpi-now" data-key="${c.key}">Back to current</button>`}</div>${c.starts_note ? `<div class="tk-muted tk-range">${esc(c.starts_note)}</div>` : ''}
          <div class="tk-barrow"><div class="tk-bar${done ? ' tk-bar-done' : ''}" role="progressbar" aria-valuemin="0" aria-valuemax="${c.target}" aria-valuenow="${c.count}" aria-label="${esc(meta.title)}"><i style="width:${pct}%"></i></div><span class="tk-pct" data-pct>${c.pct_actual == null ? '–' : `${c.pct_actual}%`}</span></div>
        </div>
      </article>`;
    }
    function kpisHtml() {
      const cards = T.data.kpis.cards;
      return `<div class="tk-kpis">${cards.map(cardHtml).join('')}</div>
        <div class="tk-kpi-foot"><button type="button" class="ugc-linkbtn" data-tk="edit-targets">Edit targets</button></div>`;
    }

    // ---------- the table ----------
    function searched() {
      const q = T.search.trim().toLowerCase();
      return T.data.rows.filter((r) => !q || [r.name, r.instagram_handle, r.current_brief && r.current_brief.label, r.status.label, r.next_action.text, r.relationship_note].filter(Boolean).join(' ').toLowerCase().includes(q));
    }
    const inCategory = (r, key) => (CATEGORIES.find((c) => c.key === key) || CATEGORIES[0]).test(r);
    const passesSub = (r) => SECONDARY.every((f) => !T.sub[f.key] || Boolean(r.filters[f.key]));
    function avatarHtml(r, size = '') {
      return r.profile_image_url
        ? `<span class="tk-avatar${size}"><img src="${esc(r.profile_image_url)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()"><span>${esc(host.initials(r.name))}</span></span>`
        : `<span class="tk-avatar${size}"><span>${esc(host.initials(r.name))}</span></span>`;
    }
    const typeLabel = (key) => (vocab().types.find((t) => t.key === key) || {}).label || key;
    function typeSelect(r, where) {
      return `<select class="tk-select tk-type tk-type-${r.type}" data-tk="type" data-id="${r.id}" data-where="${where}" aria-label="Type for ${esc(r.name)}">${vocab().types.map((t) => `<option value="${t.key}"${t.key === r.type ? ' selected' : ''}>${esc(t.label)}</option>`).join('')}</select>`;
    }
    // Status: one column. With an open brief it is the brief's own status (set on the brief); otherwise it is chosen here from the statuses that fit the
    // creator's type. An inactive or archived creator shows that instead, with the status they were at.
    function statusCell(r) {
      const s = r.status;
      if (s.source === 'relationship') {
        const why = r.relationship_note ? ` title="${esc(r.relationship_note)}"` : '';
        return `<span class="tk-stat tk-stat-plain"${why}><i class="tk-dot tk-dot-neutral" aria-hidden="true"></i>${esc(s.label)}</span>${s.was ? `<div class="tk-muted tk-cap">Was: ${esc(s.was)}</div>` : ''}`;
      }
      if (s.source === 'brief') return `<span class="tk-stat tk-stat-plain" title="The status of their current brief. It follows the brief, so change it there."><i class="tk-dot tk-dot-${esc(s.tone)}" aria-hidden="true"></i>${esc(s.label)}</span>`;
      return statusSelect(r, 'row');
    }
    // A status dropdown with a small coloured dot. The empty option is Not contacted (new creators) or No content planned (everyone else).
    function statusSelect(r, where) {
      const opts = r.status_options.slice();
      if (r.stage && !opts.some((o) => o.key === r.stage)) opts.push({ key: r.stage, label: r.stage_label });
      const tone = r.status.source === 'brief' ? 'neutral' : r.status.tone;
      return `<span class="tk-stagewrap"><i class="tk-dot tk-dot-${esc(tone)}" aria-hidden="true"></i><select class="tk-select tk-stage" data-tk="stage" data-id="${r.id}" data-where="${where}" aria-label="Status for ${esc(r.name)}" title="${esc(r.status.label)}">
        <option value=""${!r.stage ? ' selected' : ''}>${esc(r.status_none_label)}</option>${opts.map((o) => `<option value="${o.key}"${r.stage === o.key ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select></span>`;
    }
    // Ads delivered: a retainer's videos this month against the agreed monthly commitment (with a small bar), otherwise videos received on the brief.
    function deliverablesHtml(r) {
      const d = r.deliverables;
      if (!d) {
        return r.type === 'retained' && rel(r) === 'active'
          ? `<button type="button" class="tk-link tk-muted" data-tk="open" data-id="${r.id}" title="Record how many ads a month were agreed">Set monthly commitment</button>` : '<span class="tk-muted">–</span>';
      }
      if (d.basis === 'month') {
        const pct = d.agreed > 0 ? Math.min(100, Math.round((d.received / d.agreed) * 100)) : 0;
        return `<div class="tk-deliv" title="Videos received this month against their agreed monthly commitment"><span>${d.received} / ${d.agreed}</span><span class="tk-bar tk-bar-sm${d.received >= d.agreed ? ' tk-bar-done' : ''}"><i style="width:${pct}%"></i></span></div>`;
      }
      return `<div class="tk-deliv" title="Edited videos received against the number asked for on the brief. The Ads delivered card counts approved videos only."><span>${d.received} / ${d.agreed}</span></div>`;
    }
    // Content due: the brief's content deadline (editable here, it changes the brief). Separate from Action due, the date the next action is due.
    function contentDueHtml(r) {
      if (!r.content_due) return '<span class="tk-muted">–</span>';
      return `<input type="date" class="tk-date${r.content_due.overdue ? ' tk-red' : ''}" data-tk="due" data-brief="${r.content_due.brief_id}" value="${esc(r.content_due.date)}" aria-label="Content due date for ${esc(r.name)}" title="When the content is due${r.content_due.overdue ? ' (overdue)' : ''}">`;
    }
    // Action due: overdue is a soft red pill, due today amber, upcoming plain, and no date is a quiet picker.
    const ACTION_TITLE = { overdue: 'Overdue', today: 'Due today', upcoming: 'When the next action is due', none: 'Add a date for the next action' };
    function actionDueHtml(r, label = 'Action due date') {
      if (rel(r) === 'archived') return '<span class="tk-muted">–</span>';
      const st = r.action_state || (r.action_due ? 'upcoming' : 'none');
      return `<input type="date" class="tk-date tk-act-${st}" data-tk="follow_up" data-id="${r.id}" value="${esc(r.action_due || '')}" aria-label="${esc(label)} for ${esc(r.name)}" title="${esc(ACTION_TITLE[st])}">`;
    }
    // Next action: the suggestion for the status (quiet text) until someone types their own. Their own stays until it is marked done or they change it.
    function nextActionHtml(r) {
      if (rel(r) === 'archived') return `<span class="tk-muted">${esc(r.relationship_note || '')}</span>`;
      const na = r.next_action;
      const derived = na.source !== 'manual';
      const hint = derived ? (na.text ? 'Suggested for this status. Type to write your own.' : 'Write the next action') : `Your action. ${na.suggested && na.suggested !== na.text ? `Suggested for this status: ${na.suggested}.` : ''}`;
      const done = !derived || r.action_due ? `<button type="button" class="tk-done" data-tk="done-action" data-id="${r.id}" title="Mark this action done" aria-label="Mark the action for ${esc(r.name)} done">✓</button>` : '';
      return `<div class="tk-actwrap"><textarea class="tk-text${derived ? ' tk-derived' : ''}" data-tk="next_action" data-id="${r.id}" data-derived="${derived ? esc(na.text) : ''}" rows="${na.text.length > 18 ? 2 : 1}" maxlength="300" placeholder="Next action" aria-label="Next action for ${esc(r.name)}" title="${esc(na.text ? `${na.text}\n${hint}` : hint)}">${esc(na.text)}</textarea>${done}</div>`;
    }
    // The menu: view, log contact, new brief, and the classification changes. A monthly retainer stays Active while the agreement is in place.
    function classifyMenu(r) {
      if (rel(r) !== 'active') return `<button type="button" data-tk="classify" data-to="active" data-id="${r.id}">Reactivate</button>${rel(r) === 'inactive' ? `<button type="button" data-tk="classify" data-to="archived" data-id="${r.id}">Archive…</button>` : '<button type="button" data-tk="classify" data-to="inactive" data-id="' + r.id + '">Make inactive…</button>'}`;
      if (r.type === 'retained') return '<div class="ugc-menu-note">Monthly retainers stay active while the agreement is in place. End the retainer (change their type) first to make them inactive or archive them.</div>';
      return `<button type="button" data-tk="classify" data-to="inactive" data-id="${r.id}">Make inactive…</button><button type="button" data-tk="classify" data-to="archived" data-id="${r.id}">Archive…</button>`;
    }
    // Products picked before the drop landed: waiting for stock, or in and ready to order (checked in ApparelMagic every half hour; nothing is ordered).
    const stockHtml = (state) => (state === 'awaiting' ? '<div class="tk-stock tk-stock-wait" title="Some products on this brief have no stock yet, so they can\'t be picked. Checked automatically.">Awaiting stock</div>' : state === 'ready' ? '<div class="tk-stock tk-stock-ready" title="The stock this brief was waiting for is in. Open the brief to order it.">Stock ready to order</div>' : '');
    function rowHtml(r) {
      const menu = `<details class="ugc-menu tk-menu"><summary class="ugc-dots" aria-label="More for ${esc(r.name)}">⋯</summary><div class="ugc-menu-list">
        <button type="button" data-tk="open" data-id="${r.id}">View profile</button><button type="button" data-tk="contact" data-id="${r.id}">Log contact</button>
        ${rel(r) === 'archived' ? '' : `<button type="button" data-tk="new-brief" data-id="${r.id}">New brief</button>`}
        ${classifyMenu(r)}</div></details>`;
      const review = r.needs_review ? `<div class="tk-review" title="No calls, notes, briefs or content for ${r.idle_days} days. Review whether to keep them active. Nothing changes automatically.">No activity ${r.idle_days} days</div>` : '';
      return `<tr class="tk-row${rel(r) !== 'active' ? ' tk-row-closed' : ''}" data-row="${r.id}">
        <td><div class="tk-who">${avatarHtml(r)}<div><button type="button" class="tk-name" data-tk="open" data-id="${r.id}" title="${esc(r.name)}">${esc(r.name)}</button>${r.instagram_handle ? `<div class="tk-muted tk-handle">@${esc(r.instagram_handle)}</div>` : ''}${review}</div></div></td>
        <td>${typeSelect(r, 'row')}</td>
        <td>${statusCell(r)}</td>
        <td>${r.current_brief ? `<button type="button" class="tk-link" data-tk="open-brief" data-id="${r.current_brief.id}" title="${esc(r.current_brief.label)}">${esc(r.current_brief.label)}</button>${stockHtml(r.current_brief.stock)}${r.open_briefs > 1 ? `<div class="tk-muted">+${r.open_briefs - 1} more</div>` : ''}` : '<span class="tk-muted">–</span>'}</td>
        <td>${deliverablesHtml(r)}</td>
        <td>${contentDueHtml(r)}</td>
        <td class="tk-next">${nextActionHtml(r)}</td>
        <td>${actionDueHtml(r)}</td>
        <td class="tk-right">${menu}</td>
      </tr>`;
    }
    // Sorting: by default the creators who need attention come first (overdue, then due today, then scheduled, then nothing scheduled: the server's order).
    // Clicking a column heading sorts by it, again reverses it, a third click goes back to the default.
    const dateKey = (v) => v || '9999-12-31';
    const COLUMNS = [
      { key: 'creator', label: 'Creator', get: (r) => r.name.toLowerCase() },
      { key: 'type', label: 'Creator type', get: (r) => ['retained', 'rotational', 'trial', 'prospect'].indexOf(r.type) },
      { key: 'status', label: 'Status', get: (r) => r.status.label.toLowerCase() },
      { key: 'brief', label: 'Current brief', get: (r) => (r.current_brief ? r.current_brief.label.toLowerCase() : '\uffff') },
      { key: 'ads', label: 'Ads delivered', get: (r) => (r.deliverables && r.deliverables.agreed ? r.deliverables.received / r.deliverables.agreed : -1) },
      { key: 'content_due', label: 'Content due', get: (r) => dateKey(r.content_due && r.content_due.date) },
      { key: 'next_action', label: 'Next action', get: (r) => (r.next_action.text ? r.next_action.text.toLowerCase() : '\uffff') },
      { key: 'action_due', label: 'Action due', get: (r) => dateKey(r.action_due) },
    ];
    function thHtml(c) {
      const on = T.sort.key === c.key;
      return `<th aria-sort="${on ? (T.sort.dir > 0 ? 'ascending' : 'descending') : 'none'}"><button type="button" class="tk-sortbtn${on ? ' on' : ''}" data-tk="sort" data-col="${c.key}" title="Sort by ${esc(c.label.toLowerCase())}">${esc(c.label)}<span class="tk-arrow" aria-hidden="true">${on ? (T.sort.dir > 0 ? '▲' : '▼') : ''}</span></button></th>`;
    }
    function sortRows(list) {
      const col = COLUMNS.find((c) => c.key === T.sort.key);
      if (!col) return list; // the server's attention order
      const dir = T.sort.dir;
      return list.slice().sort((a, b) => {
        const x = col.get(a); const y = col.get(b);
        return (x < y ? -dir : x > y ? dir : 0) || a.name.localeCompare(b.name);
      });
    }
    function tableHtml() {
      const base = searched();
      const counts = Object.fromEntries(CATEGORIES.map((c) => [c.key, base.filter(c.test).length]));
      const inView = base.filter((r) => inCategory(r, T.filter));
      const subCounts = Object.fromEntries(SECONDARY.map((f) => [f.key, inView.filter((r) => r.filters[f.key]).length]));
      const list = sortRows(inView.filter(passesSub));
      const chips = CATEGORIES.map((c) => `<button type="button" class="ugc-filter${T.filter === c.key ? ' active' : ''}" data-tk="filter" data-filter="${c.key}" aria-pressed="${T.filter === c.key}">${esc(c.label)} <span class="ugc-count">${counts[c.key]}</span></button>`).join('');
      const subs = SECONDARY.map((f) => `<button type="button" class="ugc-filter tk-sub${T.sub[f.key] ? ' active' : ''}" title="${esc(f.hint)}" data-tk="sub" data-sub="${f.key}" aria-pressed="${Boolean(T.sub[f.key])}"><span class="ugc-dot ugc-dot-${f.dot}"></span>${esc(f.label)} <span class="ugc-count">${subCounts[f.key]}</span></button>`).join('');
      const body = list.length ? list.map(rowHtml).join('') : `<tr><td colspan="9" class="tk-empty">${T.data.rows.length ? (T.search || Object.values(T.sub).some(Boolean) ? 'No creators match these filters.' : ({ archived: 'No archived creators.', inactive: 'No inactive creators.' })[T.filter] || 'No creators match these filters.') : 'No creators yet. Add one, or import them from a spreadsheet on the Creators tab.'}</td></tr>`;
      return `<section class="aib-card tk-tablecard">
        <div class="tk-tablehead"><h2 class="tk-h2">Creator Tracker</h2>
          <label class="ugc-searchbox tk-search"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="2"/><path d="M20 20l-3.5-3.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg><input type="search" id="tk-search" value="${esc(T.search)}" placeholder="Search creators…" aria-label="Search creators"></label>
          <button type="button" class="btn btn-primary btn-sm" data-tk="add-creator">+ Add creator</button></div>
        <div class="tk-filters"><div class="ugc-filters">${chips}</div><div class="ugc-filters tk-subrow" role="group" aria-label="Narrow down"><span class="tk-sublabel">Narrow down</span>${subs}</div></div>
        <div class="tk-scroll tk-fit"><table class="ugc-table tk-table tk-main">
          <colgroup>${COLUMNS.map((c) => `<col class="tk-c-${c.key}">`).join('')}<col class="tk-c-menu"></colgroup>
          <thead><tr>${COLUMNS.map(thHtml).join('')}<th></th></tr></thead>
          <tbody>${body}</tbody></table></div>
        <div class="tk-foot">Showing ${list.length} of ${counts[T.filter]} ${esc(CATEGORIES.find((c) => c.key === T.filter).label.toLowerCase())} · Dates in Australian time</div>
      </section>`;
    }
    function renderTracker() {
      if (T.error && !T.data) return `<div class="aib-card ugc-error">${esc(T.error)} <button type="button" class="btn btn-ghost btn-sm" data-tk="retry">Try again</button></div>`;
      if (!T.data) return '<div class="aib-card aib-muted">Loading…</div>';
      return `${T.error ? `<div class="aib-card ugc-error">${esc(T.error)}</div>` : ''}${kpisHtml()}${tableHtml()}`;
    }
    // "New brief", top right of the page on the Tracker. (Each card now has its own period arrows, so there is no page-wide month.)
    function headHtml() { return '<button type="button" class="btn btn-primary" data-act="new-brief">+ New brief</button>'; }

    // ---------- saving edits in place ----------
    async function patchTracking(id, body, { ok } = {}) {
      if (T.busy) return;
      T.busy = true;
      try {
        await call(`/creators/${id}/tracking`, 'PATCH', body);
        if (ok) host.toast(ok);
        await load({ quiet: true });
        if (T.drawer && T.drawer.id === Number(id)) await loadDrawer(id, { quiet: true });
      } catch (err) { host.fail(err); await load({ quiet: true }); }
      T.busy = false;
      redraw();
    }
    function redraw() { host.render(); if (T.drawer) paintDrawer(); }

    // ---------- small dialogs (own backdrop, so they never clash with the page's other modals) ----------
    function dialog(html, { wide = false } = {}) {
      let el = document.getElementById('ugc-tk-modal');
      if (!el) {
        el = document.createElement('div');
        el.className = 'modal-backdrop'; el.id = 'ugc-tk-modal';
        el.innerHTML = '<div class="modal ux-modal ugc-modal" role="dialog" aria-modal="true"></div>';
        document.body.appendChild(el);
        el.addEventListener('click', (e) => { if (e.target === el || e.target.closest('[data-tkm="close"]')) closeDialog(); });
        el.addEventListener('submit', onDialogSubmit);
        el.addEventListener('change', onDialogChange);
      }
      const box = el.querySelector('.ugc-modal');
      box.className = `modal ux-modal ugc-modal${wide ? ' ugc-modal-mid' : ''}`;
      box.innerHTML = html;
      openModal('ugc-tk-modal');
    }
    function closeDialog() { closeModal('ugc-tk-modal'); T.dialog = null; }
    const head = (title, sub) => `<div class="modal-header"><div><h3>${esc(title)}</h3>${sub ? `<div class="ugc-muted ugc-modal-sub">${esc(sub)}</div>` : ''}</div><button type="button" class="modal-close" data-tkm="close" aria-label="Close">&times;</button></div>`;

    function targetsDialog() {
      T.dialog = { kind: 'targets' };
      const rows = T.data.kpis.cards.map((c) => `<label class="ux-field">${esc(CARD[c.key].title)} <span class="tk-muted">(${esc(PERIOD_WORD[c.period])} target)</span>
        <input type="number" name="t_${c.key}" min="0" max="100000" step="1" value="${c.target}" required></label>${c.key === 'delivered' ? `<label class="ux-field">Note on the delivered target<input type="text" name="n_delivered" maxlength="80" value="${esc(c.note || '')}" placeholder="e.g. by March"></label>` : ''}${c.key === 'retained' ? `<label class="ux-field">Retained target counts from<input type="date" name="s_retained" value="${esc(c.starts_on || '')}"><span class="tk-muted">Earlier periods show the first period it applies to instead. Leave blank to count from any date.</span></label>` : ''}`).join('');
      const days = (T.data.settings && T.data.settings.review_days) || 30;
      dialog(`${head('Edit targets', 'The cards count against these. A change applies to the current and past periods alike.')}<form data-tkm="targets"><div class="modal-body tk-form">${rows}
        <label class="ux-field tk-wide">Flag active creators for review after this many days with no activity<input type="number" name="review_days" min="1" max="3650" step="1" value="${days}" required><span class="tk-muted">A flag only. Nobody is made inactive automatically.</span></label></div>
        <div class="ugc-actions"><button type="button" class="btn btn-ghost btn-sm" data-tkm="close">Cancel</button><button type="submit" class="btn btn-primary btn-sm">Save targets</button></div></form>`);
    }
    function retainedDialog(id) {
      const r = rowById(id) || (T.drawer && T.drawer.data && T.drawer.data.row);
      T.dialog = { kind: 'retained', id: Number(id) };
      dialog(`${head(`Make ${r.name} a monthly retainer`, 'A monthly retainer has a standing monthly commitment.')}<form data-tkm="retained"><div class="modal-body tk-form">
        <fieldset class="tk-radios"><legend>Is this a new retainer?</legend>
          <label><input type="radio" name="is_new" value="true" required> <b>New retainer</b> <span class="tk-muted">won now: it counts towards the quarter's new retained creators</span></label>
          <label><input type="radio" name="is_new" value="false"> <b>Existing retainer</b> <span class="tk-muted">already retained: not counted as new</span></label></fieldset>
        <label class="ux-field">Retainer since<input type="date" name="since" value="${esc(T.data.today)}"></label>
        <label class="ux-field">Monthly commitment (ads per month)<input type="number" name="commitment" min="1" max="1000" step="1" value="${esc(r.monthly_commitment || '')}" placeholder="e.g. 50"></label></div>
        <div class="ugc-actions"><button type="button" class="btn btn-ghost btn-sm" data-tkm="close">Cancel</button><button type="submit" class="btn btn-primary btn-sm">Save</button></div></form>`);
    }
    // Make a creator Active, Inactive or Archived, with an optional reason. Everything they have on record is kept and no card count changes.
    function classifyDialog(id, to) {
      const r = rowById(id) || (T.drawer && T.drawer.data && T.drawer.data.row);
      if (!r) return;
      const c = CLASSIFY[to];
      T.dialog = { kind: 'classify', id: Number(id), to };
      const open = r.open_briefs || 0;
      const warn = to !== 'active' && open ? `<div class="tk-note tk-note-closed">${esc(r.name)} has ${open} open ${open === 1 ? 'brief' : 'briefs'}. ${open === 1 ? 'It carries' : 'They carry'} on as ${open === 1 ? 'it is' : 'they are'}: nothing is cancelled.</div>` : '';
      dialog(`${head(c.title(r.name), c.sub)}<form data-tkm="classify"><div class="modal-body tk-form">${warn}
        <label class="ux-field tk-wide">Reason (optional)<textarea name="note" rows="3" maxlength="500" placeholder="${esc(c.placeholder)}">${to === 'active' ? '' : esc(r.relationship_note || '')}</textarea></label></div>
        <div class="ugc-actions"><button type="button" class="btn btn-ghost btn-sm" data-tkm="close">Cancel</button><button type="submit" class="btn btn-primary btn-sm">${esc(c.ok)}</button></div></form>`);
    }
    function contactDialog(id) {
      const r = rowById(id) || (T.drawer && T.drawer.data && T.drawer.data.row);
      T.dialog = { kind: 'contact', id: Number(id) };
      const v = vocab();
      const kind = r && r.first_contacted_at ? 'follow_up' : 'outreach';
      dialog(`${head(`Log contact with ${r ? r.name : 'creator'}`, 'Reaching out for the first time counts once towards new creators contacted. Follow-ups never do.')}<form data-tkm="contact"><div class="modal-body tk-form">
        <label class="ux-field">What happened<select name="kind">${Object.entries(KIND_LABEL).map(([k, l]) => `<option value="${k}"${k === kind ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
        <label class="ux-field">How<select name="channel"><option value="">–</option>${v.channels.map((c) => `<option value="${c}">${esc(c[0].toUpperCase() + c.slice(1))}</option>`).join('')}</select></label>
        <label class="ux-field tk-wide">Note<textarea name="note" rows="3" maxlength="1000" placeholder="What was said or agreed"></textarea></label>
        <label class="ux-field">Action due<input type="date" name="follow_up" value="${esc(addDays(T.data.today, 3))}"></label></div>
        <div class="ugc-actions"><button type="button" class="btn btn-ghost btn-sm" data-tkm="close">Cancel</button><button type="submit" class="btn btn-primary btn-sm">Save</button></div></form>`);
    }
    function onDialogChange(e) {
      const f = e.target.closest('form[data-tkm="contact"]');
      if (!f || e.target.name !== 'kind') return;
      const fu = f.querySelector('[name="follow_up"]');
      if (e.target.value === 'reply' || e.target.value === 'note') fu.value = '';
      else if (!fu.value) fu.value = addDays(T.data.today, 3);
    }
    async function onDialogSubmit(e) {
      const form = e.target.closest('form[data-tkm]');
      if (!form) return;
      e.preventDefault();
      const kind = form.dataset.tkm;
      const fd = Object.fromEntries(new FormData(form).entries());
      const dlg = T.dialog || {};
      try {
        if (kind === 'targets') {
          const targets = T.data.kpis.cards.map((c) => ({ key: c.key, target: Number(fd[`t_${c.key}`]), ...(c.key === 'delivered' ? { note: fd.n_delivered || '' } : {}), ...(c.key === 'retained' ? { starts_on: fd.s_retained || null } : {}) }));
          await call('/targets', 'PUT', { targets });
          await call('/tracker-settings', 'PUT', { review_days: Number(fd.review_days) });
          host.toast('Targets saved.');
        } else if (kind === 'retained') {
          if (fd.is_new !== 'true' && fd.is_new !== 'false') { host.toast('Say whether this is a new retainer or an existing one.', true); return; }
          await call(`/creators/${dlg.id}/tracking`, 'PATCH', { creator_type: 'retained', retained_is_new: fd.is_new === 'true', retained_since: fd.since || null, monthly_commitment: fd.commitment || null });
          host.toast('Saved.');
        } else if (kind === 'classify') {
          const r = rowById(dlg.id) || (T.drawer && T.drawer.data && T.drawer.data.row);
          await call(`/creators/${dlg.id}/classification`, 'POST', { relationship: dlg.to, note: fd.note || null });
          host.toast(dlg.to === 'active' ? `${r ? r.name : 'Creator'} reactivated.` : `${r ? r.name : 'Creator'} ${dlg.to === 'archived' ? 'archived' : 'made inactive'}. Their history is kept.`);
        } else if (kind === 'contact') {
          await call(`/creators/${dlg.id}/contact`, 'POST', { kind: fd.kind, channel: fd.channel || null, note: fd.note || null, ...(fd.follow_up !== undefined ? { next_follow_up_on: fd.follow_up || null } : {}) });
          host.toast('Contact logged.');
        }
        closeModal('ugc-tk-modal'); T.dialog = null;
        await load({ quiet: true });
        if (T.drawer) await loadDrawer(T.drawer.id, { quiet: true });
        redraw();
      } catch (err) { host.fail(err); }
    }

    // ---------- the creator drawer ----------
    async function loadDrawer(id, { quiet = false } = {}) {
      const cur = T.drawer && T.drawer.id === Number(id) ? T.drawer : null;
      T.drawer = { id: Number(id), data: cur ? cur.data : null, perf: cur ? cur.perf : null, ads: cur ? cur.ads : null, error: null, loading: !quiet };
      if (!quiet) paintDrawer();
      try {
        T.drawer.data = await call(`/creators/${id}/drawer`);
        T.drawer.loading = false;
      } catch (err) { T.drawer.error = err.message; T.drawer.loading = false; }
      paintDrawer();
      call(`/creators/${id}/performance`).then(({ performance }) => { if (T.drawer && T.drawer.id === Number(id)) { T.drawer.perf = performance; paintDrawer(); } }).catch(() => {});
      call(`/creators/${id}/ads`).then((ads) => { if (T.drawer && T.drawer.id === Number(id)) { T.drawer.ads = ads; paintDrawer(); } }).catch(() => {});
    }
    function drawerEl() {
      let el = document.getElementById('ugc-tk-drawer');
      if (!el) {
        el = document.createElement('div');
        el.id = 'ugc-tk-drawer'; el.className = 'tk-drawer-wrap';
        el.innerHTML = '<div class="tk-scrim" data-tk="close-drawer"></div><aside class="tk-drawer" role="dialog" aria-modal="true" aria-label="Creator profile"></aside>';
        document.body.appendChild(el);
        el.addEventListener('click', onClick);
        el.addEventListener('change', onChange);
        el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('textarea[data-tk="next_action"]')) { e.preventDefault(); e.target.blur(); } });
      }
      return el;
    }
    const mdy = (v) => (v ? host.fmtDay(String(v).slice(0, 10)) : '');
    const ago = (v) => (v ? host.when(v) : '');
    function drawerBody() {
      const d = T.drawer;
      if (d.error) return `<div class="tk-pad ugc-error">${esc(d.error)}</div>`;
      if (!d.data) return '<div class="tk-pad aib-muted">Loading…</div>';
      const { creator: c, row, briefs, events, upcoming, content } = d.data;
      const links = [
        c.instagram_handle ? `<a href="https://instagram.com/${encodeURIComponent(c.instagram_handle)}" target="_blank" rel="noopener">Instagram @${esc(c.instagram_handle)}</a>` : '',
        c.tiktok_handle ? `<a href="https://tiktok.com/@${encodeURIComponent(c.tiktok_handle)}" target="_blank" rel="noopener">TikTok @${esc(c.tiktok_handle)}</a>` : '',
        c.portfolio_url ? `<a href="${esc(c.portfolio_url)}" target="_blank" rel="noopener">Portfolio</a>` : '',
        c.email ? `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : '', c.phone ? `<a href="tel:${esc(c.phone)}">${esc(c.phone)}</a>` : '',
      ].filter(Boolean);
      const commit = row.type === 'retained' ? `<div class="tk-sec"><h4>Monthly commitment</h4>
        ${c.monthly_commitment ? `<div class="tk-commit"><b>${row.deliverables ? row.deliverables.received : 0} / ${c.monthly_commitment}</b> ads received this month ${row.deliverables ? `<span class="tk-bar"><i style="width:${Math.min(100, Math.round((row.deliverables.received / c.monthly_commitment) * 100))}%"></i></span>` : ''}</div>` : '<div class="tk-muted">No monthly commitment set.</div>'}
        <label class="tk-inline">Ads per month <input type="number" min="1" max="1000" step="1" data-tk="commitment" data-id="${c.id}" value="${esc(c.monthly_commitment || '')}" placeholder="e.g. 50"></label>
        <div class="tk-muted">${c.retained_since ? `Retainer since ${esc(mdy(c.retained_since))} · ${c.retained_is_new ? 'a new retainer' : 'an existing retainer'}` : ''}</div></div>` : '';
      const rates = [c.rate_per_video != null ? `${host.money(c.rate_per_video)} per UGC video` : '', c.reel_rate != null ? `${host.money(c.reel_rate)} per Reel / post` : '', c.rate_notes || ''].filter(Boolean);
      const comms = events.filter((e) => HISTORY_KINDS.has(e.kind));
      const perf = d.perf;
      const perfHtml = perf ? `<div class="tk-perf"><div><b>${perf.ads}</b><span>${perf.ads === 1 ? 'ad' : 'ads'} on Meta</span></div><div><b>${host.money(perf.spend)}</b><span>spend, ${perf.days} days</span></div><div><b>${perf.purchases}</b><span>purchases</span></div><div><b>${perf.roas == null ? '–' : `${perf.roas}×`}</b><span>ROAS</span></div><div><b>${perf.cpa == null ? '–' : host.money(perf.cpa)}</b><span>cost per purchase</span></div></div>
        ${d.ads && d.ads.ads.length ? `<table class="ugc-table tk-mini"><thead><tr><th>Ad</th><th>Concept</th><th>Spend</th><th>ROAS</th></tr></thead><tbody>${d.ads.ads.slice(0, 8).map((a) => `<tr><td>${esc(a.name || a.meta_ad_id)}</td><td>${esc(a.concept || '–')}</td><td>${host.money(a.spend)}</td><td>${a.roas == null ? '–' : `${a.roas}×`}</td></tr>`).join('')}</tbody></table>` : ''}
        <div class="tk-muted">Only ads known to be theirs are counted: ads Ad Matching names them as Creator, ads typed on their content, and ads made from it through Meta Upload.</div>` : '<div class="tk-muted">Loading Meta results…</div>';
      return `
        <div class="tk-dhead"><div class="tk-who">${avatarHtml(row, ' tk-avatar-lg')}<div><h3>${esc(c.name)}</h3><div class="tk-muted">${esc([row.type_label, row.relationship_label].filter(Boolean).join(' · '))}</div></div></div>
          <div class="tk-dacts"><button type="button" class="btn btn-ghost btn-sm" data-tk="edit-details" data-id="${c.id}">Edit details</button><button type="button" class="tk-x" data-tk="close-drawer" aria-label="Close">&times;</button></div></div>
        <div class="tk-pad">
          <div class="tk-selects"><label>Creator type ${typeSelect(row, 'drawer')}</label><label>Status ${statusSelect(row, 'drawer')}</label></div>
          ${row.status.source === 'brief' ? `<div class="tk-muted tk-cap">The table shows their brief's status (${esc(row.status.label)}). This is their own status for when there is no open brief.</div>` : ''}
          <div class="tk-sec"><h4>Classification</h4><div class="tk-class"><span class="tk-class-chip tk-class-${esc(row.relationship)}">${esc(row.relationship_label)}</span>
            ${row.relationship_note ? `<span class="tk-muted">${esc(row.relationship_note)}</span>` : ''}
            ${row.needs_review ? `<span class="tk-review">No activity ${row.idle_days} days</span>` : ''}</div>
            <div class="tk-class-btns">${rel(row) !== 'active' ? '<button type="button" class="btn btn-ghost btn-sm" data-tk="classify" data-to="active" data-id="' + c.id + '">Reactivate</button>' : ''}${rel(row) === 'active' && row.type !== 'retained' ? `<button type="button" class="btn btn-ghost btn-sm" data-tk="classify" data-to="inactive" data-id="${c.id}">Make inactive…</button>` : ''}${rel(row) !== 'archived' && row.type !== 'retained' ? `<button type="button" class="btn btn-ghost btn-sm" data-tk="classify" data-to="archived" data-id="${c.id}">Archive…</button>` : ''}</div>
            <div class="tk-muted">${row.type === 'retained' ? 'Monthly retainers stay active while the agreement is in place. ' : ''}Classification is separate from their type. Changing it keeps their briefs, content and history, and never changes the card counts.</div></div>
          <div class="tk-sec"><h4>Next action</h4>${nextActionHtml(row)}<div class="tk-kv"><span>Action due</span><b>${actionDueHtml(row)}</b></div></div>
          <div class="tk-sec"><h4>Outreach</h4><div class="tk-kv"><span>First contacted</span><b>${c.first_contacted_at ? esc(mdy(c.first_contacted_at)) : '–'}</b><span>Latest communication</span><b>${c.last_contacted_at ? esc(ago(c.last_contacted_at)) : '–'}</b></div>
            <button type="button" class="btn btn-ghost btn-sm" data-tk="contact" data-id="${c.id}">Log contact</button>
            ${['awaiting_approval', 'in_discussion'].includes(row.stage) && !c.trial_approved_at && rel(row) === 'active' ? `<button type="button" class="btn btn-ghost btn-sm" data-tk="approve-trial" data-id="${c.id}">Approve trial</button>` : ''}
            ${c.trial_approved_at ? `<div class="tk-muted">Trial approved ${esc(ago(c.trial_approved_at))}${c.trial_commissioned_at ? ` · commissioned ${esc(mdy(c.trial_commissioned_at))}` : ''}</div>` : ''}</div>
          <div class="tk-sec"><h4>Contact</h4>${links.length ? `<div class="tk-links">${links.join('')}</div>` : '<div class="tk-muted">No contact details yet. Use Edit details.</div>'}
            <label class="tk-inline">Profile image link <input type="url" data-tk="profile_image_url" data-id="${c.id}" value="${esc(c.profile_image_url || '')}" placeholder="https://…" maxlength="500"></label>
            <label class="tk-inline">Portfolio link <input type="url" data-tk="portfolio_url" data-id="${c.id}" value="${esc(c.portfolio_url || '')}" placeholder="https://…" maxlength="500"></label></div>
          <div class="tk-sec"><h4>Rates</h4>${rates.length ? rates.map((x) => `<div>${esc(x)}</div>`).join('') : '<div class="tk-muted">No rates recorded.</div>'}</div>
          ${commit}
          <div class="tk-sec"><h4>Briefs</h4>${briefs.length ? `<ul class="tk-list">${briefs.map((b) => `<li><button type="button" class="tk-link" data-tk="open-brief" data-id="${b.id}">${esc(b.label || 'Brief')}</button> ${chip(b.state.stage.label, b.state.stage.tone)} <span class="tk-muted">${b.due_date ? `due ${esc(mdy(b.due_date))} · ` : ''}${b.state.counts.videos_received || 0} of ${b.videos_requested} videos${b.fee != null ? ` · ${esc(host.money(b.fee))}` : ''}</span></li>`).join('')}</ul>` : '<div class="tk-muted">No briefs yet.</div>'}
            <button type="button" class="btn btn-ghost btn-sm" data-tk="new-brief" data-id="${c.id}">+ New brief</button></div>
          <div class="tk-sec"><h4>Upcoming deliverables</h4>${upcoming.length ? `<ul class="tk-list">${upcoming.map((u) => `<li>${esc(u.label)} <span class="tk-muted">· ${esc(u.brief_label)}${u.due_date ? ` · due ${esc(mdy(u.due_date))}` : ''}</span> ${chip(CONTENT_LABEL[u.status] || u.status, CONTENT_TONE[u.status] || 'neutral')}</li>`).join('')}</ul>` : '<div class="tk-muted">Nothing outstanding.</div>'}</div>
          <div class="tk-sec"><h4>Content history</h4>${content.length ? `<ul class="tk-list">${content.slice(0, 20).map((x) => `<li>${esc(x.label)} ${chip(CONTENT_LABEL[x.status] || x.status, CONTENT_TONE[x.status] || 'neutral')} <span class="tk-muted">received ${esc(mdy(x.received_at))}${x.meta_ad_id ? ` · Meta ad ${esc(x.meta_ad_id)}` : ''}</span></li>`).join('')}</ul>` : '<div class="tk-muted">No content yet.</div>'}</div>
          <div class="tk-sec"><h4>Ad performance</h4>${perfHtml}</div>
          <div class="tk-sec"><h4>Communication and notes</h4><div class="tk-addnote"><input type="text" id="tk-note" placeholder="Add a note…" maxlength="1000"><button type="button" class="btn btn-ghost btn-sm" data-tk="add-note" data-id="${c.id}">Add</button></div>
            ${comms.length ? `<ul class="tk-history">${comms.slice(0, 40).map((e) => `<li><span class="tk-muted">${esc(ago(e.created_at))}${e.user_name ? ` · ${esc(e.user_name)}` : ''}</span> ${esc(e.message)}</li>`).join('')}</ul>` : '<div class="tk-muted">Nothing logged yet.</div>'}</div>
        </div>`;
    }
    function paintDrawer() {
      const el = drawerEl();
      if (!T.drawer) { el.classList.remove('open'); return; }
      el.querySelector('.tk-drawer').innerHTML = drawerBody();
      el.classList.add('open');
    }
    function openDrawer(id) { loadDrawer(id); }
    function closeDrawer() { T.drawer = null; const el = document.getElementById('ugc-tk-drawer'); if (el) el.classList.remove('open'); }

    // ---------- Performance tab ----------
    const roas = (v) => (v == null ? '–' : `${v}×`);
    function renderPerformance() {
      if (T.perfError && !T.perf) return `<div class="aib-card ugc-error">${esc(T.perfError)}</div>`;
      if (!T.perf) return '<div class="aib-card aib-muted">Loading…</div>';
      const p = T.perf;
      const withAds = p.creators.filter((c) => c.ads > 0);
      const rows = withAds.map((c) => `<tr class="tk-row" data-perf="${c.id}"><td><button type="button" class="tk-name" data-tk="perf-open" data-id="${c.id}">${esc(c.name)}</button></td><td>${chip(typeLabel(c.type), 'neutral')}</td>
        <td>${c.ads}${c.ads_with_results < c.ads ? `<div class="tk-muted">${c.ads_with_results} with results</div>` : ''}</td><td>${host.money(c.spend)}</td><td>${c.purchases}</td><td>${roas(c.roas)}</td><td>${c.cpa == null ? '–' : host.money(c.cpa)}</td></tr>
        ${T.perfOpen === c.id ? `<tr class="tk-expand"><td colspan="7">${perfDetail(c.id)}</td></tr>` : ''}`).join('');
      const none = p.creators.length - withAds.length;
      const out = p.outreach.map((w) => `<tr><td>${esc(w.label)}</td><td>${w.contacted}</td><td>${w.responded}</td><td>${w.trials}</td></tr>`).join('');
      return `<section class="aib-card tk-tablecard"><div class="tk-tablehead"><h2 class="tk-h2">Creator performance</h2>
          <label class="tk-inline">Period <select data-tk="perf-days">${[30, 90, 180, 365].map((n) => `<option value="${n}"${p.days === n ? ' selected' : ''}>Last ${n} days</option>`).join('')}</select></label></div>
        ${rows ? `<div class="tk-scroll"><table class="ugc-table tk-table"><thead><tr><th>Creator</th><th>Type</th><th>Ads</th><th>Spend</th><th>Purchases</th><th>ROAS</th><th>Cost per purchase</th></tr></thead><tbody>${rows}</tbody></table></div>` : '<div class="tk-empty">No creator has ads linked to them yet.</div>'}
        <div class="tk-foot">From the stored Meta data. Counts only ads known to be a creator's: ads Ad Matching names them as Creator, ads typed on their content, and ads made from it through Meta Upload.${none ? ` ${none} ${none === 1 ? 'creator has' : 'creators have'} no linked ads yet, so ${none === 1 ? 'they are' : 'they are'} not shown.` : ''}</div></section>
        <section class="aib-card tk-tablecard"><div class="tk-tablehead"><h2 class="tk-h2">Outreach, week by week</h2></div>
          <div class="tk-scroll"><table class="ugc-table tk-table"><thead><tr><th>First contacted in</th><th>New creators contacted</th><th>Replied</th><th>Trial commissioned</th></tr></thead><tbody>${out}</tbody></table></div>
          <div class="tk-foot">Each creator is counted in the week they were first contacted, whatever happened to them later, so a recent week's trials keep growing.</div></section>`;
    }
    function perfDetail(id) {
      const a = T.perfAds && T.perfAds.id === id ? T.perfAds.data : null;
      if (!a) return '<span class="tk-muted">Loading…</span>';
      if (!a.ads.length) return '<span class="tk-muted">No ads linked.</span>';
      return `<div class="tk-split"><div><h5>By concept</h5><table class="ugc-table tk-mini"><thead><tr><th>Concept</th><th>Ads</th><th>Spend</th><th>ROAS</th></tr></thead><tbody>${a.concepts.map((c) => `<tr><td>${esc(c.concept)}</td><td>${c.ads}</td><td>${host.money(c.spend)}</td><td>${roas(c.roas)}</td></tr>`).join('')}</tbody></table></div>
        <div><h5>By ad</h5><table class="ugc-table tk-mini"><thead><tr><th>Ad</th><th>Spend</th><th>Purchases</th><th>ROAS</th></tr></thead><tbody>${a.ads.slice(0, 12).map((x) => `<tr><td>${esc(x.name || x.meta_ad_id)}</td><td>${host.money(x.spend)}</td><td>${x.purchases}</td><td>${roas(x.roas)}</td></tr>`).join('')}</tbody></table></div></div>`;
    }
    async function openPerf(id) {
      T.perfOpen = T.perfOpen === id ? null : id;
      host.render();
      if (T.perfOpen === id) {
        try { T.perfAds = { id, data: await call(`/creators/${id}/ads?days=${T.perfDays}`) }; } catch (err) { T.perfAds = { id, data: { ads: [], concepts: [] } }; host.fail(err); }
        host.render();
      }
    }

    // ---------- events ----------
    // A status change never replaces an action someone wrote. If there is one, ask whether to swap it for the new status's suggestion.
    async function stageChange(id, value) {
      const r = rowById(id) || (T.drawer && T.drawer.data && T.drawer.data.row);
      if (!r) return;
      const hadOwn = r.next_action && r.next_action.source === 'manual';
      const ownText = hadOwn ? r.next_action.text : '';
      if (value === 'trial_commissioned' && !r.trial_approved && rel(r) === 'active') {
        const yes = await host.confirm(`Approve ${r.name} for a trial and commission it? Approving records you as the person who approved it, and it then counts towards the monthly trial target.`, { okLabel: 'Approve and commission' });
        if (!yes) { redraw(); return; }
        await patchTracking(id, { recruitment_stage: value, approve_trial: true });
      } else {
        await patchTracking(id, { recruitment_stage: value || null });
      }
      if (!hadOwn) return;
      const now = rowById(id);
      const sug = now && now.next_action.suggested;
      if (!now || !sug || now.next_action.source !== 'manual' || now.next_action.text !== ownText || sug === ownText) return;
      const swap = await host.confirm(`${r.name} is now "${now.status.label}". Replace your action "${ownText}" with the suggested "${sug}"? Its date is cleared too.`, { okLabel: 'Use suggestion', cancelLabel: 'Keep mine' });
      if (swap) await patchTracking(id, { next_action: null, next_follow_up_on: null });
    }
    function onChange(e) {
      const t = e.target.closest('[data-tk]');
      if (!t) return;
      const id = Number(t.dataset.id);
      switch (t.dataset.tk) {
        case 'type':
          if (t.value === 'retained' && ((rowById(id) || (T.drawer && T.drawer.data && T.drawer.data.row) || {}).type) !== 'retained') { redraw(); retainedDialog(id); } else patchTracking(id, { creator_type: t.value });
          break;
        case 'stage': stageChange(id, t.value); break;
        case 'next_action': {
          const v = t.value.replace(/\s+/g, ' ').trim(); // one line, however it wraps
          if (t.dataset.derived !== '' && v === t.dataset.derived) return; // the suggestion, left alone, is not saved as a typed action
          patchTracking(id, { next_action: v });
          break;
        }
        case 'follow_up': patchTracking(id, { next_follow_up_on: t.value || null }); break;
        case 'due': {
          call(`/briefs/${t.dataset.brief}`, 'PATCH', { due_date: t.value || null }).then(() => load({ quiet: true })).then(redraw).catch((err) => { host.fail(err); load({ quiet: true }).then(redraw); });
          break;
        }
        case 'commitment': patchTracking(id, { monthly_commitment: t.value || null }, { ok: 'Saved.' }); break;
        case 'profile_image_url': patchTracking(id, { profile_image_url: t.value.trim() || null }, { ok: 'Saved.' }); break;
        case 'portfolio_url': patchTracking(id, { portfolio_url: t.value.trim() || null }, { ok: 'Saved.' }); break;
        case 'perf-days': T.perfDays = Number(t.value); T.perfOpen = null; loadPerformance().then(() => host.render()); break;
        default:
      }
    }
    function onClick(e) {
      const t = e.target.closest('[data-tk]');
      if (!t || t.tagName === 'SELECT' || t.tagName === 'INPUT') return;
      const id = Number(t.dataset.id);
      switch (t.dataset.tk) {
        case 'filter': T.filter = t.dataset.filter; host.render(); break;
        case 'sort': {
          const k = t.dataset.col;
          if (T.sort.key !== k) T.sort = { key: k, dir: 1 };
          else if (T.sort.dir > 0) T.sort.dir = -1;
          else T.sort = { key: null, dir: 1 };
          host.render();
          break;
        }
        case 'kpi-prev': moveCard(t.dataset.key, -1); break;
        case 'kpi-next': moveCard(t.dataset.key, 1); break;
        case 'kpi-now': moveCard(t.dataset.key, 0); break;
        case 'done-action': patchTracking(id, { complete_action: true }, { ok: 'Action done.' }); break;
        case 'sub': T.sub[t.dataset.sub] = !T.sub[t.dataset.sub]; host.render(); break;
        case 'classify': classifyDialog(id, t.dataset.to); break;
        case 'open': openDrawer(id); break;
        case 'open-brief': closeDrawer(); host.openJob(id); break;
        case 'new-brief': closeDrawer(); host.newBrief(id); break;
        case 'add-creator': host.openCreator(null); break;
        case 'edit-details': host.openCreator(id); break;
        case 'contact': contactDialog(id); break;
        case 'edit-targets': targetsDialog(); break;
        case 'close-drawer': closeDrawer(); break;
        case 'retry': load().then(() => host.render()); break;
        case 'perf-open': openPerf(id); break;
        case 'approve-trial':
          host.confirm('Approve this trial? It records you as the approver. It counts once the trial is commissioned.', { okLabel: 'Approve trial' }).then((yes) => { if (yes) patchTracking(id, { approve_trial: true }, { ok: 'Trial approved.' }); });
          break;
        case 'add-note': {
          const input = document.getElementById('tk-note');
          const note = input ? input.value.trim() : '';
          if (!note) { host.toast('Write the note first.', true); return; }
          call(`/creators/${id}/contact`, 'POST', { kind: 'note', note }).then(() => loadDrawer(id, { quiet: true })).catch(host.fail);
          break;
        }
        default:
      }
      const det = t.closest('details.ugc-menu'); if (det) det.removeAttribute('open');
    }
    function onInput(e) {
      if (e.target.id !== 'tk-search') return;
      T.search = e.target.value;
      clearTimeout(T.searchTimer);
      T.searchTimer = setTimeout(() => {
        const pos = e.target.selectionStart;
        host.render();
        const again = document.getElementById('tk-search');
        if (again) { again.focus(); try { again.setSelectionRange(pos, pos); } catch (_) { /* fine */ } }
      }, 150);
    }
    function onKey(e) {
      if (e.key === 'Enter' && e.target.matches && e.target.matches('textarea[data-tk="next_action"]')) { e.preventDefault(); e.target.blur(); }
      if (e.key === 'Escape' && T.drawer && !document.querySelector('#ugc-tk-modal.show, #ugc-modal.show')) closeDrawer();
    }
    function bind(el, headEl) {
      if (T.bound) return;
      T.bound = true;
      el.addEventListener('click', onClick);
      el.addEventListener('change', onChange);
      el.addEventListener('input', onInput);
      el.addEventListener('keydown', onKey);
      if (headEl) headEl.addEventListener('click', onClick);
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && T.drawer && !document.querySelector('.modal-backdrop.show')) closeDrawer(); });
    }

    return {
      state: T, load, loadPerformance, renderTracker, renderPerformance, headHtml, bind, openDrawer, closeDrawer,
      // a creator was added or edited elsewhere on the page: read the table again
      afterCreatorSaved: async () => { await load({ quiet: true }); if (T.drawer) await loadDrawer(T.drawer.id, { quiet: true }); },
      isTrackerData: () => Boolean(T.data),
    };
  }

  window.ugcTracker = { create };
})();
