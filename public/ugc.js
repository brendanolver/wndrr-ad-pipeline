// UGC page (docs/ugc-module.md): every creator job, from brief to Meta. A "job" is one ugc_briefs row: its brief, products, gift, content and
// Meta uploads. Server: src/routes/ugc.js. A job's progress, flags and next action come from the server (lib/ugc/job.js), so the list, its
// counts and the job page always agree. The creator-facing brief comes from public/ugcBrief.js: the preview and Copy brief use the same text.
// Everything lives inside this closure except ugcLoadPage, which app.js's switchTab calls.
(function () {
  'use strict';

  const B = window.ugcBrief;
  const CREATOR_LABEL = { prospect: 'Prospect', active: 'Active', paused: 'Paused', archived: 'Archived' };
  const JOB_LABEL = { draft: 'Draft', briefed: 'Briefed', gifting: 'Gifting', filming: 'Filming', content_received: 'Content received', approved: 'Approved', live: 'Complete', cancelled: 'Cancelled' };
  const PAYMENT_LABEL = { unpaid: 'Unpaid', approved: 'Approved to pay', paid: 'Paid', not_applicable: 'No fee' };
  const CONTENT_LABEL = { received: 'Ready to review', approved: 'Approved', changes_requested: 'Changes requested', rejected: 'Rejected', sent_to_meta: 'On Meta' };
  const CONTENT_TONE = { received: 'blue', approved: 'green', changes_requested: 'amber', rejected: 'neutral', sent_to_meta: 'purple' };
  const PICK_LABEL = { urgent: 'Urgent: pick today', no_rush: 'No rush' };
  const SHIP_LABEL = { draft: 'Recorded, not ordered', am_ordered: 'Ordered in ApparelMagic', shippit_created: 'In Shippit, waiting for the warehouse', in_transit: 'In transit', delivered: 'Delivered', needs_attention: 'Needs checking', cancelled: 'Cancelled' };
  const SHIP_TONE = { draft: 'neutral', am_ordered: 'blue', shippit_created: 'blue', in_transit: 'blue', delivered: 'green', needs_attention: 'red', cancelled: 'neutral' };
  const AU_STATES = ['NSW', 'VIC', 'QLD', 'SA', 'WA', 'TAS', 'NT', 'ACT'];
  const TOP_SIZES = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL'];
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const PAGE_SIZE = 25;
  const FILTERS = [
    { key: 'all', label: 'All jobs' },
    { key: 'needs_chasing', label: 'Needs chasing', dot: 'red' },
    { key: 'in_transit', label: 'In transit', dot: 'blue' },
    { key: 'due_this_week', label: 'Content due this week' },
    { key: 'ready_for_meta', label: 'Ready for Meta', dot: 'purple' },
  ];
  const PLACEHOLDER = {
    hooks: ['e.g. Okay, my WNDRR parcel just arrived…', 'e.g. One tee, two ways to wear it.', 'e.g. Wait until you see the back.'],
    shots: 'e.g. Front and back fit',
    dos: 'e.g. Natural light',
    donts: 'e.g. Heavy filters',
    caption_ideas: 'e.g. New WNDRR rotation.',
  };
  // A size the list doesn't have (an imported "S-M") is added to it, so saving the creator never blanks it.
  const sizesWith = (current) => (current && !TOP_SIZES.includes(current) ? [...TOP_SIZES, current] : TOP_SIZES);

  const S = {
    bound: false, view: 'jobs', status: null, jobs: null, jobsAt: null, creators: null,
    filter: 'all', search: '', owner: '', showClosed: false, page: 1,
    job: null, creator: null, people: null, concepts: null, filming: null,
    draft: null, dirty: false, saveState: null, ai: null,
    openForm: null, addFor: null, recordFor: null, editDetails: false, results: null,
    modal: null, busy: false, searchTimer: null,
  };

  // ---------- helpers ----------
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const call = (path, method, body) => api(`/ugc${path}`, method ? { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) } : {});
  const money = (v) => (v == null || v === '' ? '' : `$${Number(v).toLocaleString('en-AU', { maximumFractionDigits: 2 })}`);
  const today = () => (S.status && S.status.today) || new Date().toISOString().slice(0, 10);
  // '2026-12-12' as "12 Dec" (with the year when it isn't this year).
  const fmtDay = (v) => {
    if (!v) return '';
    const [y, m, d] = String(v).slice(0, 10).split('-').map(Number);
    if (!y || !m || !d) return '';
    return `${d} ${MONTHS[m - 1]}${String(y) !== today().slice(0, 4) ? ` ${y}` : ''}`;
  };
  const fmtLong = (v) => { const [y, m, d] = String(v).slice(0, 10).split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };
  const when = (v) => {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('en-AU', { timeZone: 'Australia/Melbourne', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  };
  const timeOnly = (v) => { const d = new Date(v); return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('en-AU', { timeZone: 'Australia/Melbourne', hour: 'numeric', minute: '2-digit' }); };
  const isoDay = (v) => (v ? String(v).slice(0, 10) : '');
  const chip = (text, tone) => `<span class="ugc-chip ugc-chip-${tone || 'neutral'}">${esc(text)}</span>`;
  const options = (list, current, labels) => list.map((v) => `<option value="${esc(v)}"${String(v) === String(current) ? ' selected' : ''}>${esc(labels ? labels[v] || v : v)}</option>`).join('');
  const canSend = () => Boolean(S.status && S.status.can_send);
  const fail = (err) => toast(err && err.message ? err.message : 'Something went wrong.', true);
  const root = () => document.getElementById('ugc-root');
  const initials = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0] || '').join('').toUpperCase();
  const first = (name) => String(name || '').trim().split(/\s+/)[0] || 'there';
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many || `${one}s`}`;
  const deliverablesLabel = (j) => `${plural(Number(j.videos_requested) || 1, 'UGC video')}${j.raw_footage ? ' + raw footage' : ''}`;
  const source = (url) => {
    try {
      const h = new URL(url).hostname.replace(/^www\./, '');
      if (/dropbox/.test(h)) return 'Dropbox';
      if (/drive\.google|docs\.google/.test(h)) return 'Google Drive';
      if (/wetransfer|we\.tl/.test(h)) return 'WeTransfer';
      return h;
    } catch (_) { return ''; }
  };
  const PLAY = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="currentColor" opacity=".85"/><path d="M10 8l6 4-6 4z" fill="#fff"/></svg>';
  const TICK = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M5 12.5l4.2 4.2L19 7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  async function run(fn) {
    if (S.busy) return;
    S.busy = true;
    try { await fn(); } catch (err) { fail(err); } finally { S.busy = false; }
  }
  function formData(form) {
    const out = {};
    new FormData(form).forEach((v, k) => { out[k] = typeof v === 'string' ? v.trim() : v; });
    return out;
  }
  function copyText(text, done) {
    navigator.clipboard.writeText(text).then(() => toast(done || 'Copied.'), () => toast('Copy failed: select the text and copy it instead.', true));
  }

  // ---------- loading ----------
  async function loadStatus() { S.status = await call('/status'); }
  async function loadJobs() { const r = await call(`/jobs${S.showClosed ? '?closed=1' : ''}`); S.jobs = r.jobs; S.jobsAt = new Date(); }
  async function loadCreators() { S.creators = (await call('/creators')).creators; }
  async function loadConcepts() {
    if (S.concepts) return;
    try { S.concepts = (await call('/concepts')).concepts; } catch (_) { S.concepts = []; }
  }
  async function loadPeople() {
    if (S.people) return;
    try { S.people = (await call('/people')).people; } catch (_) { S.people = []; }
  }
  async function loadFilming() {
    if (S.filming) return;
    try { S.filming = (await call('/filming-people')).people; } catch (_) { S.filming = []; }
  }

  async function ugcLoadPage() {
    const el = root();
    if (!el) return;
    bind();
    if (!S.status) el.innerHTML = '<div class="aib-card aib-muted">Loading…</div>';
    try {
      await Promise.all([loadStatus(), S.view === 'creators' ? loadCreators() : loadJobs()]);
      if ((S.view === 'job' || S.view === 'brief') && S.job) await openJob(S.job.id, { quiet: true, keepView: true });
      render();
    } catch (err) {
      el.innerHTML = `<div class="aib-card ugc-error">${esc(err.message || 'The UGC page could not load.')}</div>`;
    }
  }
  window.ugcLoadPage = ugcLoadPage;

  // ---------- rendering ----------
  function render() {
    const el = root();
    if (!el) return;
    const header = document.querySelector('#tab-ugc .ux-page-header');
    const inJob = (S.view === 'job' || S.view === 'brief') && S.job;
    if (header) header.style.display = inJob ? 'none' : '';
    const actions = document.getElementById('ugc-head-actions');
    if (actions) {
      actions.innerHTML = S.view === 'creators'
        ? '<button type="button" class="btn btn-ghost" data-act="to-jobs">← All jobs</button><button type="button" class="btn btn-ghost" data-act="import-creators">Import from a spreadsheet</button><button type="button" class="btn btn-primary" data-act="new-creator">+ Add creator</button>'
        : '<button type="button" class="btn btn-ghost" data-act="to-creators">Creators</button><button type="button" class="btn btn-primary" data-act="new-job">+ New job</button>';
    }
    el.innerHTML = S.view === 'creators' ? renderCreators() : inJob && S.view === 'brief' ? renderBuilder() : inJob ? renderJob() : renderJobs();
  }

  // ===================== overview =====================
  function searchedJobs() {
    const q = S.search.trim().toLowerCase();
    return (S.jobs || []).filter((j) => (S.showClosed || !j.state.closed)
      && (!S.owner || String(j.owner_id) === S.owner)
      && (!q || [j.creator_name, j.title, j.instagram_handle, j.concept].filter(Boolean).join(' ').toLowerCase().includes(q)));
  }
  const inFilter = (j, key) => key === 'all' || Boolean(j.state.filters[key]);
  const ACTION_PRIMARY = new Set(['chase', 'upload_meta', 'finish_meta', 'send_gift']);

  function renderJobs() {
    const base = searchedJobs();
    const counts = Object.fromEntries(FILTERS.map((f) => [f.key, base.filter((j) => inFilter(j, f.key)).length]));
    const list = base.filter((j) => inFilter(j, S.filter))
      .sort((a, b) => (a.state.priority - b.state.priority) || String(a.state.sort_date).localeCompare(String(b.state.sort_date)) || (b.id - a.id));
    const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
    if (S.page > pages) S.page = pages;
    const shown = list.slice((S.page - 1) * PAGE_SIZE, S.page * PAGE_SIZE);
    const owners = new Map();
    (S.jobs || []).forEach((j) => { if (j.owner_id) owners.set(String(j.owner_id), j.owner_name || 'Someone'); });
    const st = S.status;
    const filterChips = FILTERS.map((f) => `<button type="button" class="ugc-filter${S.filter === f.key ? ' active' : ''}" data-act="filter" data-filter="${f.key}">${f.dot ? `<span class="ugc-dot ugc-dot-${f.dot}"></span>` : ''}${esc(f.label)}<span class="ugc-count">${counts[f.key]}</span></button>`).join('');
    const rows = shown.map((j) => {
      const s = j.state;
      const nd = s.next_date;
      const flags = s.flags.slice(0, 2).map((f) => chip(f.label, f.tone)).join('') + (s.flags.length > 2 ? `<span class="ugc-muted ugc-more-flags" title="${esc(s.flags.slice(2).map((f) => f.label).join(', '))}">+${s.flags.length - 2}</span>` : '');
      const act = s.next_action;
      return `<tr class="ugc-row" data-act="open-job" data-id="${j.id}">
        <td><div class="ugc-who"><span class="ugc-avatar">${esc(initials(j.creator_name))}</span><div><strong>${esc(j.creator_name)}</strong><div class="ugc-muted">${esc(j.title)}</div></div></div></td>
        <td>${chip(s.stage.label, s.stage.tone)}${s.stage.sub ? `<div class="ugc-sub">${esc(s.stage.sub)}</div>` : ''}</td>
        <td>${nd ? `<div class="${nd.tone === 'red' ? 'ugc-red' : ''}">${esc(nd.label)}</div>${nd.sub ? `<div class="ugc-sub ugc-red">${esc(nd.sub)}</div>` : ''}` : '<span class="ugc-muted">–</span>'}</td>
        <td><div class="ugc-flags">${flags || '<span class="ugc-muted">–</span>'}</div></td>
        <td class="ugc-right"><button type="button" class="btn btn-sm ${ACTION_PRIMARY.has(act.key) ? 'btn-primary' : 'btn-ghost ugc-btn-outline'}" data-act="row-action" data-id="${j.id}" data-action="${esc(act.key)}">${esc(act.label)}</button></td>
      </tr>`;
    }).join('');
    const empty = !(S.jobs || []).length
      ? `<div class="aib-card ugc-empty"><strong>No jobs yet.</strong><div>A job is one piece of work with one creator: the brief, the gift, the content and the Meta uploads.</div><button type="button" class="btn btn-primary btn-sm" data-act="new-job">+ New job</button></div>`
      : !list.length ? `<div class="aib-card ugc-empty"><strong>No jobs match these filters.</strong><button type="button" class="btn btn-ghost btn-sm" data-act="clear-filters">Clear filters</button></div>` : '';
    const modes = [
      st.apparelmagic.mode === 'live' ? 'ApparelMagic orders: live' : 'ApparelMagic orders: by hand',
      st.shippit.mode === 'live' ? `Shippit: live (${st.shippit.environment})` : 'Shippit: by hand',
      st.claude.configured ? 'Claude: ready' : 'Claude: not set up',
    ];
    return `
      <div class="ugc-filters">${filterChips}</div>
      <div class="ugc-controls">
        <label class="ugc-searchbox"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="2"/><path d="M20 20l-3.5-3.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg><input type="search" id="ugc-job-search" placeholder="Search creator or job…" value="${esc(S.search)}" autocomplete="off"></label>
        <select data-act="owner" aria-label="Owner"><option value="">Owner: Everyone</option>${[...owners].sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) => `<option value="${esc(id)}"${S.owner === id ? ' selected' : ''}>Owner: ${esc(name)}</option>`).join('')}</select>
        <label class="ugc-switch"><input type="checkbox" data-act="toggle-closed"${S.showClosed ? ' checked' : ''}><span></span>Show completed</label>
      </div>
      ${empty || `<div class="aib-card ugc-table-wrap"><table class="ugc-table ugc-jobs">
        <thead><tr><th>Creator / job</th><th>Progress</th><th>Next date</th><th>Flags</th><th class="ugc-right">Next action</th></tr></thead>
        <tbody>${rows}</tbody></table>
        <div class="ugc-pager"><span class="ugc-muted">Showing ${shown.length} of ${plural(list.length, 'job')}</span>
          ${pages > 1 ? `<div class="ugc-pages"><button type="button" class="ugc-page" data-act="page" data-page="${S.page - 1}"${S.page === 1 ? ' disabled' : ''} aria-label="Previous page">‹</button>${Array.from({ length: pages }, (_, i) => `<button type="button" class="ugc-page${S.page === i + 1 ? ' active' : ''}" data-act="page" data-page="${i + 1}">${i + 1}</button>`).join('')}<button type="button" class="ugc-page" data-act="page" data-page="${S.page + 1}"${S.page === pages ? ' disabled' : ''} aria-label="Next page">›</button></div>` : ''}
        </div></div>`}
      <div class="ugc-foot">Dates in Australian time${S.jobsAt ? ` · Last checked ${esc(timeOnly(S.jobsAt))}` : ''} · ${esc(modes.join(' · '))}</div>`;
  }

  // ===================== creators =====================
  function ratesHtml(c) {
    const has = (v) => v != null && v !== '';
    return [has(c.rate_per_video) ? `${money(c.rate_per_video)} <span class="ugc-muted">UGC video</span>` : '',
      has(c.reel_rate) ? `${money(c.reel_rate)} <span class="ugc-muted">Reel / post</span>` : '']
      .filter(Boolean).map((l) => `<div class="ugc-rate">${l}</div>`).join('');
  }

  function renderCreators() {
    const list = S.creators || [];
    const rows = list.map((c) => `
      <tr data-act="open-creator" data-id="${c.id}" class="ugc-row${c.status === 'archived' ? ' ugc-row-muted' : ''}">
        <td><div class="ugc-who"><span class="ugc-avatar">${esc(initials(c.name))}</span><div><strong>${esc(c.name)}</strong>${c.content_creator_name ? `<div class="ugc-muted">Films as ${esc(c.content_creator_name)}</div>` : ''}</div></div></td>
        <td>${c.instagram_handle ? `@${esc(c.instagram_handle)}` : ''}${c.tiktok_handle ? `<div class="ugc-muted">TikTok @${esc(c.tiktok_handle)}</div>` : ''}</td>
        <td>${chip(CREATOR_LABEL[c.status], c.status === 'active' ? 'green' : c.status === 'archived' ? 'neutral' : 'blue')}</td>
        <td>${esc([c.top_size, c.bottom_alpha_size, c.bottom_waist_size].filter(Boolean).join(' / '))}</td>
        <td>${esc([c.suburb, c.state].filter(Boolean).join(', '))}</td>
        <td>${ratesHtml(c)}${c.rate_notes ? `<div class="ugc-muted ugc-rate-notes" title="${esc(c.rate_notes)}">${esc(c.rate_notes.length > 40 ? `${c.rate_notes.slice(0, 40)}…` : c.rate_notes)}</div>` : ''}</td>
        <td>${c.open_briefs ? `${c.open_briefs} open` : ''}${c.briefs > c.open_briefs ? `<div class="ugc-muted">${c.briefs} in all</div>` : ''}</td>
      </tr>`).join('');
    return list.length
      ? `<div class="aib-card ugc-table-wrap"><table class="ugc-table">
        <thead><tr><th>Creator</th><th>Socials</th><th>Status</th><th>Sizes</th><th>Location</th><th>Rates</th><th>Jobs</th></tr></thead>
        <tbody>${rows}</tbody></table></div>`
      : '<div class="aib-card ugc-empty"><strong>No UGC creators yet.</strong><div>Add one, or import them from a Google Sheet.</div></div>';
  }

  // ===================== job page =====================
  const crumbs = (j, last) => `<div class="ugc-crumbs"><a href="#" data-act="to-jobs">UGC</a><span>/</span><a href="#" data-act="open-creator" data-id="${j.creator_id}">${esc(j.creator_name)}</a><span>/</span>${last ? `<a href="#" data-act="to-job">${esc(j.title)}</a><span>/</span><strong>${esc(last)}</strong>` : `<strong>${esc(j.title)}</strong>`}<span class="ugc-today">Today: ${esc(fmtLong(today()))}</span></div>`;

  // The job page's main button, from the job's next action.
  function primaryAction(j) {
    const n = j.state.next_action.key;
    const products = (j.products || []).length;
    if (n === 'chase') return { act: 'chase', label: 'Chase creator' };
    if (n === 'send_gift') return { act: 'send-gift', label: 'Send gift…' };
    if (n === 'review') return { act: 'go-content', label: 'Review content' };
    if (n === 'upload_meta') return { act: 'meta-first', label: 'Upload to Meta' };
    if (n === 'finish_meta') return { act: 'to-meta-upload', label: 'Finish in Meta Upload' };
    if (n === 'usage') return { act: 'details-edit', label: 'Confirm usage rights' };
    if (n === 'complete') return { act: 'complete', label: 'Mark complete' };
    if (n === 'track_parcel') {
      const sh = j.state.shipping;
      if (sh.tracking_number && S.status.shippit.can_track) return { act: 'refresh-all', label: 'Refresh tracking' };
      if (sh.tracking_url) return { href: sh.tracking_url, label: 'Track parcel ↗' };
      return { act: 'go-gift', label: 'Check the parcel' };
    }
    if (n === 'fix_shipping' || n === 'record_order') return { act: 'go-gift', label: n === 'record_order' ? 'Record the order' : 'Check the parcel' };
    if (n === 'finish_job') {
      if (!j.state.has_brief) return { act: 'edit-brief', label: 'Build the brief' };
      if (!products) return { act: 'go-gift', label: 'Add products' };
      if (j.address_ok === false) return { act: 'edit-creator', label: 'Add their address' };
    }
    return null;
  }

  function renderJob() {
    const j = S.job;
    const s = j.state;
    const p = primaryAction(j);
    const headFlag = s.flags.find((f) => f.tone === 'red');
    const owner = j.owner_name ? ` · Owner: ${esc(j.owner_name)}` : '';
    return `
      ${crumbs(j)}
      <div class="ugc-jobhead">
        <div class="ugc-jobhead-text">
          <h1>${esc(j.title)} ${headFlag ? chip(headFlag.key === 'content_overdue' ? `Content overdue · ${plural(s.overdue_days, 'day')}` : headFlag.label, 'red') : s.closed ? chip(JOB_LABEL[j.status], j.status === 'live' ? 'green' : 'neutral') : ''}</h1>
          <div class="ugc-meta">${j.instagram_handle ? `@${esc(j.instagram_handle)} · ` : ''}${esc(deliverablesLabel(j))}${owner}</div>
        </div>
        <div class="ugc-head-actions">
          <button type="button" class="btn btn-ghost ugc-btn-outline" data-act="edit-brief">Edit brief</button>
          ${!p ? '' : p.href ? `<a class="btn btn-primary" href="${esc(p.href)}" target="_blank" rel="noopener">${esc(p.label)}</a>` : `<button type="button" class="btn btn-primary" data-act="${p.act}">${esc(p.label)}</button>`}
        </div>
      </div>
      ${renderProgress(j)}
      <div class="ugc-jobgrid">
        <div class="ugc-jobmain">${renderContent(j)}${renderGift(j)}${renderHistory(j)}</div>
        <div class="ugc-jobside">${renderCreatorCard(j)}${renderBriefCard(j)}${renderDetails(j)}</div>
      </div>`;
  }

  function renderProgress(j) {
    const s = j.state;
    const sh = s.shipping;
    const ms = s.milestones.map((m) => `<li class="ugc-ms ugc-ms-${m.status}">
        <span class="ugc-ms-dot">${m.status === 'done' ? TICK : ''}</span>
        <span class="ugc-ms-label">${esc(m.label)}</span>
        ${m.date ? `<span class="ugc-ms-sub">${esc(fmtDay(m.date))}</span>` : ''}
        ${m.sub && (!m.date || m.key === 'content_due') ? `<span class="ugc-ms-sub${m.status === 'late' ? ' ugc-red' : ''}">${esc(m.sub)}</span>` : ''}
      </li>`).join('');
    const refs = [];
    if (sh.any) {
      if (sh.am_order_ids.length) refs.push(`ApparelMagic #${sh.am_order_ids.map(esc).join(', #')}`);
      if (sh.tracking_number) refs.push(`Tracking ${sh.tracking_url ? `<a href="${esc(sh.tracking_url)}" target="_blank" rel="noopener">${esc(sh.tracking_number)} ↗</a>` : esc(sh.tracking_number)}`);
      if (sh.ordered && !sh.all_delivered) refs.push(sh.expected_on ? `Expected arrival: ${esc(fmtDay(sh.expected_on))}` : 'Expected arrival not available yet');
      if (sh.delivered_on) refs.push(`Delivered: ${esc(fmtDay(sh.delivered_on))}`);
      if (sh.tracking_number) refs.push(sh.tracking_checked_at ? `Tracking checked ${esc(when(sh.tracking_checked_at))}` : 'Tracking not checked yet');
    }
    const refreshBtn = sh.any && sh.tracking_number && S.status.shippit.can_track ? '<button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="refresh-all">Refresh tracking</button>' : '';
    return `<section class="aib-card ugc-progress">
      <h3 class="ugc-card-title">Job progress</h3>
      <ol class="ugc-timeline">${ms}</ol>
      ${refs.length || refreshBtn ? `<div class="ugc-refs">${refs.map((r) => `<span>${r}</span>`).join('<span class="ugc-sep">•</span>')}${refreshBtn}</div>` : ''}
      ${sh.tracking_error ? `<div class="ugc-caution">Couldn't refresh tracking: ${esc(sh.tracking_error)}${sh.tracking_checked_at ? ` Showing the last update, from ${esc(when(sh.tracking_checked_at))}.` : ''}</div>` : ''}
      ${renderAlerts(j)}
      ${j.last_chased_at ? `<div class="ugc-muted ugc-chased">Last chased ${esc(when(j.last_chased_at))}${j.last_chased_by_name ? ` by ${esc(j.last_chased_by_name)}` : ''}.</div>` : ''}
    </section>`;
  }

  function renderAlerts(j) {
    const s = j.state;
    const out = [];
    const has = (k) => s.flags.some((f) => f.key === k);
    const missing = s.content.items.filter((i) => !i.current || ['rejected', 'changes_requested'].includes(i.current.status))
      .map((i) => (i.current && i.current.status === 'changes_requested' ? `${i.label} (a new version)` : i.label));
    const list = (a) => (a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}` : a[0]);
    if (has('content_overdue')) out.push({ tone: 'red', text: `${list(missing)} ${missing.length === 1 ? 'is' : 'are'} still missing. Content was due ${fmtDay(j.due_date)}.`, act: '<button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="chase">Copy chase message</button>' });
    else if (has('due_today')) out.push({ tone: 'amber', text: `Content is due today: ${list(missing)} still to come.`, act: '' });
    if (has('parcel_late') || has('parcel_problem')) {
      const sh = s.shipping;
      out.push({ tone: 'red', text: sh.problem ? `The parcel's tracking shows "${sh.problem}".` : `The parcel was expected ${fmtDay(sh.expected_on)} and hasn't been delivered.`, act: `${sh.tracking_url ? `<a class="btn btn-ghost btn-sm ugc-btn-outline" href="${esc(sh.tracking_url)}" target="_blank" rel="noopener">Track parcel ↗</a>` : ''}<button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="chase" data-about="parcel">Copy check-in message</button>` });
    }
    if (has('shipping_attention')) {
      const bad = (j.shipments || []).find((x) => x.status === 'needs_attention');
      out.push({ tone: 'red', text: `The gift parcel needs checking: ${bad && bad.last_error ? bad.last_error : 'look at it under Products & gift.'}`, act: '<button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="go-gift">Go to the parcel</button>' });
    }
    if (has('no_shippit')) out.push({ tone: 'amber', text: S.status.shippit.mode === 'live' ? 'Stock ordered, but the Shippit order wasn\'t made. Try that step again under Products & gift.' : 'Stock ordered. Shippit is switched off for UGC, so create the Shippit order by hand and type its tracking number on the parcel.', act: '<button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="go-gift">Go to the parcel</button>' });
    if (has('link_problem')) out.push({ tone: 'amber', text: 'A link from the creator doesn\'t open. Replace it, or copy a message asking for access.', act: '<button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="go-content">Go to content</button>' });
    if (has('meta_failed')) out.push({ tone: 'red', text: 'A Meta upload failed. Nothing about it went live; retry it from Meta Upload.', act: '<button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="go-content">Go to content</button>' });
    return out.map((a) => `<div class="ugc-alert ugc-alert-${a.tone}"><span class="ugc-alert-icon" aria-hidden="true">!</span><span class="ugc-alert-text">${esc(a.text)}</span><span class="ugc-alert-acts">${a.act}</span></div>`).join('');
  }

  // ---------- content ----------
  function metaLine(item) {
    const m = item.meta;
    if (m.state === 'uploaded') return `<div class="ugc-metaline">${chip(m.by_hand ? 'On Meta' : 'In Meta · paused draft', 'purple')}${m.ad_id ? `<span class="ugc-muted">Ad ${esc(m.ad_id)}</span>` : ''}${m.by_hand ? '<span class="ugc-muted">recorded by hand</span>' : ''}</div>`;
    if (m.state === 'uploading') return `<div class="ugc-metaline">${chip('Sending to Meta', 'blue')}</div>`;
    if (m.state === 'waiting') return `<div class="ugc-metaline">${chip('In Meta Upload, not sent yet', 'neutral')}<button type="button" class="btn btn-ghost btn-sm" data-act="to-meta-upload">Finish in Meta Upload</button></div>`;
    if (m.state === 'failed') return `<div class="ugc-metaline">${chip('Meta upload failed', 'red')}${m.error ? `<span class="ugc-red">${esc(m.error)}</span>` : ''}<button type="button" class="btn btn-ghost btn-sm" data-act="to-meta-upload">Retry in Meta Upload</button></div>`;
    if (m.state === 'file_incomplete') return `<div class="ugc-metaline">${chip("File upload didn't finish", 'amber')}</div>`;
    return '';
  }

  function contentForm(j, x) {
    const f = S.openForm;
    if (!f || f.id !== x.id) return '';
    if (f.kind === 'changes' || f.kind === 'reject') {
      return `<form class="ugc-inline-form" data-form="content-review" data-id="${x.id}" data-status="${f.kind === 'changes' ? 'changes_requested' : 'rejected'}">
        <label class="ux-field">${f.kind === 'changes' ? 'What needs to change? (the creator sees this)' : 'Why is it rejected? (kept in the history)'}<textarea name="feedback" rows="2" maxlength="4000" required>${esc(f.kind === 'changes' ? x.feedback || '' : '')}</textarea></label>
        <div class="ugc-actions"><button type="button" class="btn btn-ghost btn-sm" data-act="form-close">Cancel</button><button type="submit" class="btn btn-primary btn-sm">${f.kind === 'changes' ? 'Request changes' : 'Reject'}</button></div></form>`;
    }
    if (f.kind === 'link') {
      const label = (S.job.state.content.items.find((i) => i.current && i.current.id === x.id) || {}).label || 'the content';
      const ask = `Hey ${first(j.creator_name)}, the link you sent for ${label.toLowerCase()} isn't opening for us (it may have expired, or need access). Could you send it through again?`;
      return `<form class="ugc-inline-form" data-form="content-link" data-id="${x.id}">
        <label class="ux-field">New link<input type="url" name="url" placeholder="https://…" required></label>
        <div class="ugc-actions"><button type="button" class="btn btn-ghost btn-sm" data-act="copy-text" data-text="${esc(ask)}">Copy access request</button><button type="button" class="btn btn-ghost btn-sm" data-act="form-close">Cancel</button><button type="submit" class="btn btn-primary btn-sm">Replace link</button></div></form>`;
    }
    if (f.kind === 'ad') {
      return `<form class="ugc-inline-form" data-form="content-ad" data-id="${x.id}">
        <label class="ux-field">Meta ad ID (an ad made outside the app)<input type="text" name="meta_ad_id" inputmode="numeric" maxlength="64" value="${esc(x.meta_ad_id || '')}" required></label>
        <div class="ugc-actions"><button type="button" class="btn btn-ghost btn-sm" data-act="form-close">Cancel</button><button type="submit" class="btn btn-primary btn-sm">Record as on Meta</button></div></form>`;
    }
    return '';
  }

  function renderItem(j, item, usageOk) {
    const x = item.current;
    if (!x) {
      const due = j.due_date ? (j.state.overdue_days ? ` · was due ${fmtDay(j.due_date)}` : ` · due ${fmtDay(j.due_date)}`) : '';
      return `<div class="ugc-item ugc-item-missing"><div class="ugc-thumb ugc-thumb-empty">${PLAY}</div>
        <div class="ugc-item-main"><div class="ugc-item-title"><strong>${esc(item.label)}</strong> <span class="ugc-muted">— Waiting for creator${esc(due)}</span></div></div>
        <div class="ugc-item-acts"><button type="button" class="btn btn-ghost btn-sm" data-act="add-for" data-deliverable="${esc(item.key)}">Add it</button></div></div>`;
    }
    const st = x.status;
    const canMeta = item.for_meta && st === 'approved' && ['none', 'waiting', 'failed', 'file_incomplete'].includes(item.meta.state);
    const acts = [
      `<a class="btn btn-ghost btn-sm ugc-btn-outline" href="${esc(x.url)}" target="_blank" rel="noopener">Open link ↗</a>`,
      st !== 'approved' && st !== 'sent_to_meta' ? `<button type="button" class="btn btn-primary btn-sm" data-act="approve" data-id="${x.id}">Approve</button>` : '',
      st === 'received' || st === 'approved' ? `<button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="form" data-kind="changes" data-id="${x.id}">Request changes</button>` : '',
      canMeta && ['none', 'file_incomplete'].includes(item.meta.state) ? `<button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="meta-upload" data-id="${x.id}"${usageOk ? '' : ' disabled title="Confirm the usage rights first (Job details)"'}>Upload to Meta</button>` : '',
    ].filter(Boolean).join('');
    const more = [
      item.key ? `<button type="button" data-act="add-for" data-deliverable="${esc(item.key)}">Add a new version</button>` : '',
      st !== 'rejected' && st !== 'sent_to_meta' ? `<button type="button" data-act="form" data-kind="reject" data-id="${x.id}">Reject</button>` : '',
      `<button type="button" data-act="form" data-kind="link" data-id="${x.id}">${x.link_problem_at ? 'Replace the link' : "Link doesn't open"}</button>`,
      item.for_meta && item.meta.state === 'none' && st !== 'sent_to_meta' ? `<button type="button" data-act="form" data-kind="ad" data-id="${x.id}">Record a Meta ad by hand</button>` : '',
    ].filter(Boolean).join('');
    const match = item.unmatched ? `<label class="ugc-match">Match to <select data-act="match" data-id="${x.id}"><option value="">Not matched</option>${j.state.content.items.map((d) => `<option value="${esc(d.key)}">${esc(d.label)}${d.current ? ' (has one)' : ''}</option>`).join('')}</select></label>` : '';
    const earlier = item.earlier && item.earlier.length ? `<details class="ugc-earlier"><summary>${plural(item.earlier.length, 'earlier version')}</summary><ul>${item.earlier.map((e) => `<li><a href="${esc(e.url)}" target="_blank" rel="noopener">${esc(e.title || 'Version')}</a> · ${esc(when(e.created_at))} · ${esc(CONTENT_LABEL[e.status] || e.status)}${e.feedback ? ` · “${esc(e.feedback)}”` : ''}</li>`).join('')}</ul></details>` : '';
    return `<div class="ugc-item" id="ugc-item-${x.id}">
      <div class="ugc-thumb">${PLAY}</div>
      <div class="ugc-item-main">
        <div class="ugc-item-title"><strong>${esc(item.label)}</strong>${x.title && x.title !== item.label ? ` <span>${esc(x.title)}</span>` : ''}</div>
        <div class="ugc-muted">Received ${esc(fmtDay(isoDay(x.created_at)))}${source(x.url) ? ` · ${esc(source(x.url))}` : ''}${item.versions > 1 ? ` · version ${item.versions}` : ''}${x.kind === 'image' ? ' · image' : ''}</div>
        <div class="ugc-item-chips">${chip(CONTENT_LABEL[st] || st, CONTENT_TONE[st])}${x.link_problem_at ? chip('Link needs attention', 'amber') : ''}</div>
        ${x.feedback && (st === 'changes_requested' || st === 'rejected') ? `<div class="ugc-feedback">“${esc(x.feedback)}”${x.reviewed_by_name ? ` <span class="ugc-muted">— ${esc(x.reviewed_by_name)}</span>` : ''}</div>` : ''}
        ${metaLine(item)}
        ${match}
      </div>
      <div class="ugc-item-acts">${acts}${more ? `<details class="ugc-menu"><summary class="btn btn-ghost btn-sm" aria-label="More actions">⋯</summary><div class="ugc-menu-list">${more}</div></details>` : ''}</div>
      ${contentForm(j, x)}
      ${earlier}
    </div>`;
  }

  function renderContent(j) {
    const c = j.state.content;
    const usageOk = j.state.usage === 'ok';
    const keys = c.items.map((i) => i.key);
    const firstMissing = (c.items.find((i) => !i.current) || {}).key || '';
    const pickKey = S.addFor && keys.includes(S.addFor) ? S.addFor : firstMissing;
    const ready = c.meta_to_upload.length;
    const waiting = c.meta_ready.length - ready;
    const approvedAny = c.items.concat(c.extras).some((i) => i.current && ['approved', 'sent_to_meta'].includes(i.current.status));
    const metaReason = !approvedAny ? 'Approve content first.' : !usageOk ? 'Confirm the usage rights first (Job details).' : ready ? `${plural(ready, 'approved video')} not on Meta yet.` : waiting ? `${plural(waiting, 'video')} in Meta Upload, waiting to be sent from there.` : 'Everything approved is on its way to Meta, or already there.';
    return `<section class="aib-card ugc-section" id="ugc-content">
      <div class="ugc-card-head"><h3 class="ugc-card-title">Content</h3>${c.total ? `<span class="ugc-muted">${c.received} of ${c.total} received · ${c.approved} approved</span>` : ''}</div>
      <div class="ugc-muted ugc-card-help">Add each video separately so it can be reviewed and uploaded. A folder with several videos goes in once for each video.</div>
      <form class="ugc-add-content" data-form="content-add">
        <input type="text" name="title" placeholder="${S.addFor ? 'New version (title optional)' : 'Title'}" maxlength="255">
        <input type="url" name="url" placeholder="Dropbox, Drive or WeTransfer link" required>
        <select name="deliverable" aria-label="Which deliverable">${c.items.map((i) => `<option value="${esc(i.key)}"${i.key === pickKey ? ' selected' : ''}>${esc(i.label)}${i.current ? ' (new version)' : ''}</option>`).join('')}<option value=""${pickKey ? '' : ' selected'}>Something extra</option></select>
        <select name="kind" aria-label="Content type"><option value="video">Video</option><option value="image">Image</option></select>
        <button type="submit" class="btn btn-primary btn-sm">Add content</button>
      </form>
      <div class="ugc-items">${c.items.map((i) => renderItem(j, i, usageOk)).join('')}</div>
      ${c.extras.length ? `<div class="ugc-label ugc-extras-head">Not matched to a deliverable</div><div class="ugc-items">${c.extras.map((i) => renderItem(j, i, usageOk)).join('')}</div>` : ''}
      <div class="ugc-meta-bar"><button type="button" class="btn btn-primary btn-sm" data-act="meta-first"${ready && usageOk ? '' : ' disabled'}>Upload to Meta</button><span class="ugc-muted">${esc(metaReason)} It goes to Meta as a paused draft: nothing goes live.</span></div>
    </section>`;
  }

  // ---------- products and gift ----------
  function renderShipment(s) {
    const st = S.status;
    const acts = [];
    if (canSend() && st.apparelmagic.mode === 'live' && s.status === 'draft' && !s.am_order_id) {
      acts.push(`<select class="ugc-pick-select" data-pick-for="${s.id}" aria-label="How soon the warehouse picks it">${!s.pick_priority ? '<option value="">How soon to pick it?</option>' : ''}${Object.entries(PICK_LABEL).map(([k, v]) => `<option value="${k}"${s.pick_priority === k ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select>`);
      acts.push(`<button type="button" class="btn btn-primary btn-sm" data-act="ship-am" data-id="${s.id}">Place the ApparelMagic order</button>`);
    }
    if (canSend() && st.shippit.mode === 'live' && s.am_order_id && !s.tracking_number && ['am_ordered', 'draft'].includes(s.status)) acts.push(`<button type="button" class="btn btn-primary btn-sm" data-act="ship-shippit" data-id="${s.id}">Create the Shippit order</button>`);
    if (s.tracking_url) acts.push(`<a class="btn btn-ghost btn-sm ugc-btn-outline" href="${esc(s.tracking_url)}" target="_blank" rel="noopener">Track parcel ↗</a>`);
    if (s.tracking_number && st.shippit.can_track) acts.push(`<button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="ship-track" data-id="${s.id}">Refresh tracking</button>`);
    acts.push(`<button type="button" class="btn btn-ghost btn-sm" data-act="ship-record" data-id="${s.id}">${S.recordFor === s.id ? 'Close' : 'Record by hand'}</button>`);
    const record = S.recordFor === s.id ? `
      <form class="ugc-grid ugc-record" data-form="ship-record" data-id="${s.id}">
        <label class="ux-field">ApparelMagic order no.<input type="text" name="am_order_id" value="${esc(s.am_order_id || '')}" inputmode="numeric" maxlength="40"></label>
        <label class="ux-field">Tracking number<input type="text" name="tracking_number" value="${esc(s.tracking_number || '')}" maxlength="60"></label>
        <label class="ux-field">Tracking link<input type="text" name="tracking_url" value="${esc(s.tracking_url || '')}" maxlength="2000"></label>
        <label class="ux-field">Status<select name="status">${options(st.statuses.shipment, s.status, SHIP_LABEL)}</select></label>
        <label class="ux-field">Shipped on<input type="date" name="shipped_on" value="${esc(isoDay(s.shipped_on))}"></label>
        <label class="ux-field">Expected arrival<input type="date" name="expected_delivery_on" value="${esc(isoDay(s.expected_delivery_on))}"></label>
        <label class="ux-field">Delivered on<input type="date" name="delivered_on" value="${esc(isoDay(s.delivered_on))}"></label>
        <div class="ugc-actions ugc-span2"><button type="submit" class="btn btn-primary btn-sm">Save parcel</button></div>
      </form>` : '';
    const lines = (s.lines || []).map((l) => `${esc(l.product_name)}${l.size ? ` (${esc(l.size)})` : ''} × ${esc(l.quantity)}`).join(', ');
    const trackingLabel = s.tracking_label || (s.tracking_state ? s.tracking_state.replace(/_/g, ' ') : '');
    return `<div class="ugc-ship" id="ugc-ship-${s.id}">
      <div class="ugc-ship-head"><strong>${esc(s.customer_po)}</strong> ${chip(SHIP_LABEL[s.status] || s.status, SHIP_TONE[s.status])}
        ${s.am_order_id ? `<span class="ugc-muted">ApparelMagic #${esc(s.am_order_id)}</span>` : ''}
        ${s.tracking_number ? `<span class="ugc-muted">Tracking ${esc(s.tracking_number)}${trackingLabel ? ` · ${esc(trackingLabel)}` : ''}</span>` : ''}
        ${s.delivered_on ? `<span class="ugc-muted">Delivered ${esc(fmtDay(s.delivered_on))}</span>` : s.expected_delivery_on ? `<span class="ugc-muted">Expected ${esc(fmtDay(s.expected_delivery_on))}</span>` : ''}
      </div>
      <div class="ugc-muted">${lines}${s.parcel_grams ? ` · ${(s.parcel_grams / 1000).toFixed(2)} kg` : ''}${s.pick_priority ? ` · ${esc(PICK_LABEL[s.pick_priority] || s.pick_priority)}` : ''}</div>
      ${s.status === 'draft' && !s.am_order_id ? `<div class="ugc-muted">Recorded only: nothing was sent to ApparelMagic or Shippit. ${st.apparelmagic.mode === 'live' ? 'Placing the order first checks ApparelMagic for an order with this Customer PO, so one raised by hand is never doubled.' : 'Raise the order by hand under WNDRR UGC with this Customer PO, then type its number here.'}</div>` : ''}
      ${s.card_message ? `<div class="ugc-muted ugc-card-note">Card: ${esc(s.card_message)}</div>` : ''}
      ${s.last_error ? `<div class="ugc-warn">${esc(s.last_error)}</div>` : ''}
      ${s.tracking_error ? `<div class="ugc-caution">Couldn't refresh tracking: ${esc(s.tracking_error)}</div>` : ''}
      <div class="ugc-actions ugc-actions-left">${acts.join('')}</div>
      ${record}
    </div>`;
  }

  function renderGift(j) {
    const live = (j.shipments || []).filter((s) => s.status !== 'cancelled');
    const locked = live.length > 0;
    const rows = j.products.map((p) => `
      <tr>
        <td><strong>${esc(p.product_name || p.style_code)}</strong><div class="ugc-muted">${esc(p.style_code)}${p.colour ? ` · ${esc(p.colour)}` : ''}</div></td>
        <td>${locked ? esc(p.size || '') : `<input type="text" class="ugc-small" value="${esc(p.size || '')}" maxlength="20" data-act="product-size" data-id="${p.id}" placeholder="Size">`}</td>
        <td>${locked ? esc(p.quantity) : `<input type="number" class="ugc-small" min="1" max="10" value="${esc(p.quantity)}" data-act="product-qty" data-id="${p.id}">`}</td>
        <td class="ugc-right">${locked ? '' : `<button type="button" class="btn btn-ghost btn-sm" data-act="product-remove" data-id="${p.id}">Remove</button>`}</td>
      </tr>`).join('');
    const sendBtn = !live.length && j.products.length && !j.state.closed ? `<button type="button" class="btn btn-primary btn-sm" data-act="send-gift">Send gift…</button>` : '';
    return `<section class="aib-card ugc-section" id="ugc-gift">
      <div class="ugc-card-head"><h3 class="ugc-card-title">Products & gift</h3>${sendBtn}</div>
      ${j.products.length ? `<table class="ugc-table ugc-table-tight"><thead><tr><th>Product</th><th>Size</th><th>Qty</th><th></th></tr></thead><tbody>${rows}</tbody></table>` : '<div class="ugc-muted">No products yet. Search below for what the creator is sent and features.</div>'}
      ${locked ? '<div class="ugc-muted ugc-card-help">The gift has been sent, so its products are fixed. A second parcel can be recorded from a new job.</div>' : `<div class="ugc-search">
        <input type="search" id="ugc-product-q" placeholder="Search a product by name or style code…" autocomplete="off">
        <div id="ugc-product-results" class="ugc-results"></div></div>`}
      ${live.length ? `<div class="ugc-label ugc-parcels-head">${live.length === 1 ? 'Parcel' : 'Parcels'}</div>` : ''}
      ${(j.shipments || []).map(renderShipment).join('')}
    </section>`;
  }

  function renderHistory(j) {
    const ev = j.events || [];
    return `<details class="aib-card ugc-section ugc-history-card"><summary>History <span class="ugc-muted">(${ev.length})</span></summary>
      ${ev.length ? `<ul class="ugc-history">${ev.map((e) => `<li><span class="ugc-muted">${esc(when(e.created_at))}${e.user_name ? ` · ${esc(e.user_name)}` : ''}</span> ${esc(e.message)}</li>`).join('')}</ul>` : '<div class="ugc-muted">Nothing yet.</div>'}
    </details>`;
  }

  // ---------- side cards ----------
  function renderCreatorCard(j) {
    const c = S.creator;
    const usage = j.state.usage;
    const sizes = c ? [c.top_size ? `Top ${c.top_size}` : '', c.bottom_alpha_size ? `Bottom ${c.bottom_alpha_size}` : '', c.bottom_waist_size ? `Waist ${c.bottom_waist_size}` : ''].filter(Boolean).join(' · ') : '';
    const rates = c ? [c.rate_per_video != null ? `UGC video ${money(c.rate_per_video)}` : '', c.reel_rate != null ? `Reel ${money(c.reel_rate)}` : ''].filter(Boolean).join(' · ') : '';
    const usageBox = usage === 'ok'
      ? `<div class="ugc-usage ugc-usage-ok"><strong>Usage rights:</strong> ${esc(j.usage_rights)}${j.usage_rights_until ? ` (until ${esc(fmtDay(j.usage_rights_until))})` : ''}</div>`
      : `<div class="ugc-usage"><strong>Usage rights:</strong> ${usage === 'expired' ? `Expired ${esc(fmtDay(j.usage_rights_until))}` : 'Needs confirmation'}</div>`;
    return `<section class="aib-card ugc-side">
      <div class="ugc-who ugc-who-lg"><span class="ugc-avatar ugc-avatar-lg">${esc(initials(j.creator_name))}</span><h3>${esc(j.creator_name)}</h3></div>
      <dl class="ugc-dl">
        <dt>Sizes</dt><dd>${esc(sizes) || '<span class="ugc-muted">Not recorded</span>'}</dd>
        <dt>Rates</dt><dd>${esc(rates) || '<span class="ugc-muted">None recorded</span>'}</dd>
        ${c && c.rate_notes ? `<dt>Rate notes</dt><dd>${esc(c.rate_notes)}</dd>` : ''}
        ${j.address_ok === false && !j.state.shipping.any ? '<dt>Address</dt><dd><span class="ugc-red">Missing: needed to send the gift</span></dd>' : ''}
      </dl>
      ${usageBox}
      <button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="open-creator" data-id="${j.creator_id}">View creator</button>
    </section>`;
  }

  function briefModel(j, d) {
    const draft = d || { brief: j.brief || {}, sections: j.brief_sections, mention: j.mention_notes, avoid: j.avoid_notes };
    return {
      title: j.title, creatorName: j.creator_name, deliverables: deliverablesLabel(j), due: j.due_date ? fmtDay(j.due_date) : '',
      products: (j.products || []).map((p) => `${(p.product_name || p.style_code).toUpperCase()}${p.size ? ` (${p.size})` : ''} × ${p.quantity}`),
      brief: draft.brief, sections: draft.sections, mention: draft.mention, avoid: draft.avoid,
    };
  }

  function renderBriefCard(j) {
    const sum = B.summary(briefModel(j));
    const empty = B.isEmpty(briefModel(j));
    return `<section class="aib-card ugc-side">
      <h3 class="ugc-card-title">Brief</h3>
      <div class="ugc-brief-mode"><strong>${esc(sum.name)}</strong></div>
      <div class="ugc-muted">${esc(sum.detail || 'Nothing written yet')}</div>
      <div class="ugc-muted ugc-brief-sent">${j.brief_sent_at ? `Sent ${esc(when(j.brief_sent_at))}${j.brief_sent_by_name ? ` by ${esc(j.brief_sent_by_name)}` : ''}` : 'Not sent yet'}</div>
      <div class="ugc-actions ugc-actions-left">
        <button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="edit-brief">${empty ? 'Build the brief' : 'Edit brief'}</button>
        ${empty ? '' : '<button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="view-brief">View creator brief</button>'}
      </div>
    </section>`;
  }

  function renderDetails(j) {
    const st = S.status;
    if (S.editDetails) {
      const conceptList = (S.concepts || []).map((c) => `<option value="${esc(c.name)}"></option>`).join('');
      const people = S.people || [];
      return `<section class="aib-card ugc-side" id="ugc-details">
        <h3 class="ugc-card-title">Job details</h3>
        <form class="ugc-grid ugc-grid-2" data-form="job-details">
          <label class="ux-field ugc-span2">Title<input type="text" name="title" value="${esc(j.title)}" required maxlength="255"></label>
          <label class="ux-field ugc-span2">Concept<input type="text" name="concept" value="${esc(j.concept || '')}" list="ugc-concepts" maxlength="255" placeholder="e.g. UGC Try On"></label>
          <datalist id="ugc-concepts">${conceptList}</datalist>
          <label class="ux-field">Edited videos<input type="number" name="videos_requested" min="1" max="20" value="${esc(j.videos_requested)}"></label>
          <label class="ux-field ugc-checkfield"><span>Raw footage</span><span class="ugc-check"><input type="checkbox" name="raw_footage"${j.raw_footage ? ' checked' : ''}> They send it too</span></label>
          <label class="ux-field">Content due<input type="date" name="due_date" value="${esc(isoDay(j.due_date))}"></label>
          <label class="ux-field">Owner<select name="owner_user_id"><option value="">No one</option>${people.map((p) => `<option value="${p.id}"${String(p.id) === String(j.owner_id) ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
          <label class="ux-field">Agreed fee (AUD)<input type="text" name="fee" inputmode="decimal" value="${esc(j.fee == null ? '' : j.fee)}" placeholder="0 for gift only"></label>
          <label class="ux-field">Payment<select name="payment_status">${options(st.statuses.payment, j.payment_status, PAYMENT_LABEL)}</select></label>
          <label class="ux-field ugc-span2">Usage rights<input type="text" name="usage_rights" value="${esc(j.usage_rights || '')}" maxlength="2000" placeholder="e.g. Paid social, 12 months, whitelisting allowed"></label>
          <label class="ux-field">Usage rights until<input type="date" name="usage_rights_until" value="${esc(isoDay(j.usage_rights_until))}"></label>
          <label class="ux-field">Job status<select name="status">${options(st.statuses.brief, j.status, JOB_LABEL)}</select></label>
          <label class="ux-field ugc-span2">What we want (Claude drafts from this)<textarea name="direction" rows="3" maxlength="4000" placeholder="The feeling, the audience, must-show details…">${esc(j.direction || '')}</textarea></label>
          <div class="ugc-actions ugc-span2"><button type="button" class="btn btn-ghost btn-sm" data-act="details-cancel">Cancel</button><button type="submit" class="btn btn-primary btn-sm">Save details</button></div>
        </form>
      </section>`;
    }
    const fee = j.fee == null ? 'Not set' : Number(j.fee) === 0 ? 'Gift only (no fee)' : `${money(j.fee)} · ${PAYMENT_LABEL[j.payment_status] || j.payment_status}`;
    return `<section class="aib-card ugc-side" id="ugc-details">
      <div class="ugc-card-head"><h3 class="ugc-card-title">Job details</h3><button type="button" class="btn btn-ghost btn-sm" data-act="details-edit">Edit</button></div>
      <dl class="ugc-dl">
        <dt>Deliverables</dt><dd>${esc(`${plural(Number(j.videos_requested) || 1, 'edited video')}${j.raw_footage ? ' + raw footage' : ''}`)}</dd>
        <dt>Content due</dt><dd>${j.due_date ? esc(fmtDay(j.due_date)) : '<span class="ugc-muted">No date</span>'}</dd>
        <dt>Agreed fee</dt><dd>${esc(fee)}</dd>
        <dt>Usage</dt><dd>${j.usage_rights ? esc(j.usage_rights) : '<span class="ugc-muted">Not confirmed</span>'}</dd>
        ${j.concept ? `<dt>Concept</dt><dd>${esc(j.concept)}</dd>` : ''}
        <dt>Owner</dt><dd>${esc(j.owner_name || 'No one')}</dd>
        <dt>Status</dt><dd>${esc(JOB_LABEL[j.status] || j.status)}</dd>
      </dl>
      ${j.status !== 'cancelled' && j.status !== 'live' ? '' : '<div class="ugc-muted">Completed and cancelled jobs keep their history. Cancelling never cancels an order in ApparelMagic or Shippit.</div>'}
    </section>`;
  }

  // ===================== brief builder =====================
  function draftFrom(j) {
    const b = j.brief || {};
    const arr = (a) => (Array.isArray(a) ? [...a] : []);
    return {
      brief: { hooks: arr(b.hooks), script: (b.script || []).map((x) => ({ beat: x.beat || '', line: x.line || '', shot: x.shot || '' })), shots: arr(b.shots), dos: arr(b.dos), donts: arr(b.donts), caption_ideas: arr(b.caption_ideas) },
      sections: B.sectionsOf(j.brief_sections, b),
      mention: j.mention_notes || '',
      avoid: j.avoid_notes || '',
      model: null,
    };
  }

  function listEditor(key, items, opts = {}) {
    const rows = items.length ? items : [''];
    const ph = (i) => (Array.isArray(PLACEHOLDER[key]) ? PLACEHOLDER[key][i] || PLACEHOLDER[key][0] : PLACEHOLDER[key]) || '';
    return `<div class="ugc-listed">${rows.map((v, i) => `<div class="ugc-listrow">${opts.numbered ? `<span class="ugc-num">${i + 1}.</span>` : '<span class="ugc-bullet">•</span>'}<input type="text" data-list="${key}" data-i="${i}" value="${esc(v)}" placeholder="${esc(ph(i))}" maxlength="400"><button type="button" class="ugc-x" data-act="list-remove" data-list="${key}" data-i="${i}" aria-label="Remove">×</button></div>`).join('')}
      <button type="button" class="ugc-addline" data-act="list-add" data-list="${key}">+ ${esc(opts.add || 'Add')}</button></div>`;
  }

  function sectionEditor(key) {
    const b = S.draft.brief;
    if (key === 'hooks') return listEditor('hooks', b.hooks, { numbered: true, add: 'Add hook' });
    if (key === 'shots') return listEditor('shots', b.shots, { add: 'Add shot' });
    if (key === 'captions') return listEditor('caption_ideas', b.caption_ideas, { add: 'Add caption' });
    if (key === 'dos_donts') return `<div class="ugc-two"><div><div class="ugc-label">Do</div>${listEditor('dos', b.dos, { add: 'Add a do' })}</div><div class="ugc-split"><div class="ugc-label">Don't</div>${listEditor('donts', b.donts, { add: "Add a don't" })}</div></div>`;
    if (key === 'script') {
      const beats = b.script.length ? b.script : [{ beat: '', line: '', shot: '' }];
      const shots = b.script.some((x) => x.shot);
      const ph = [['Open', 'Show the tee to camera.'], ['Try on', 'Front, back, then your outfit.'], ['Close', 'Show your favourite detail.']];
      return `<div class="ugc-listed">${beats.map((x, i) => `<div class="ugc-beat"><input type="text" class="ugc-beat-name" data-beat="${i}" data-field="beat" value="${esc(x.beat)}" placeholder="${esc((ph[i] || ph[2])[0])}" maxlength="40"><input type="text" data-beat="${i}" data-field="line" value="${esc(x.line)}" placeholder="${esc((ph[i] || ph[2])[1])}" maxlength="400">${shots ? `<input type="text" data-beat="${i}" data-field="shot" value="${esc(x.shot)}" placeholder="What we see" maxlength="400">` : ''}<button type="button" class="ugc-x" data-act="beat-remove" data-i="${i}" aria-label="Remove">×</button></div>`).join('')}
        <button type="button" class="ugc-addline" data-act="beat-add">+ Add beat</button></div>`;
    }
    return '';
  }

  function savedCount(key) {
    const b = S.draft.brief;
    const n = { hooks: b.hooks.filter(Boolean).length, script: b.script.filter((x) => x.line || x.shot).length, shots: b.shots.filter(Boolean).length, dos_donts: b.dos.filter(Boolean).length + b.donts.filter(Boolean).length, captions: b.caption_ideas.filter(Boolean).length }[key];
    return n;
  }

  function renderAiPanel() {
    const a = S.ai;
    if (!a) return '';
    const names = (keys) => B.SECTIONS.filter((s) => keys.includes(s.key)).map((s) => s.label).join(', ');
    if (a.busy) return `<div class="ugc-ai ugc-ai-busy">Claude is drafting ${esc(names(a.sections))}…</div>`;
    if (a.error) return `<div class="ugc-ai ugc-ai-error"><div>${esc(a.error)}</div><div class="ugc-actions"><button type="button" class="btn btn-ghost btn-sm" data-act="ai-dismiss">Dismiss</button><button type="button" class="btn btn-primary btn-sm" data-act="brief-ai">Retry</button></div></div>`;
    if (a.suggestion) {
      const preview = B.build({ brief: a.suggestion, sections: a.sections });
      return `<div class="ugc-ai"><div class="ugc-ai-head"><strong>Claude's suggestion for ${esc(names(a.sections))}</strong><span class="ugc-muted">Your brief hasn't changed. Use this to replace those sections, or discard it.</span></div>
        <div class="ugc-creator-blocks">${blocksHtml(preview.blocks)}</div>
        <div class="ugc-actions"><button type="button" class="btn btn-ghost btn-sm" data-act="ai-dismiss">Discard</button><button type="button" class="btn btn-primary btn-sm" data-act="ai-accept">Use this</button></div></div>`;
    }
    return '';
  }

  function renderEditor() {
    const d = S.draft;
    const mode = B.modeOf(d.sections);
    const aiReady = S.status.claude.configured;
    const ticks = B.SECTIONS.map((s) => `<label class="ugc-tick${d.sections.includes(s.key) ? ' on' : ''}"><input type="checkbox" data-act="brief-tick" value="${s.key}"${d.sections.includes(s.key) ? ' checked' : ''}><span>${esc(s.label)}</span></label>`).join('');
    const secs = B.SECTIONS.map((s) => {
      if (d.sections.includes(s.key)) return `<div class="ugc-sec" data-sec="${s.key}"><div class="ugc-sec-label">${esc(s.label)}</div><div class="ugc-sec-body">${sectionEditor(s.key)}</div></div>`;
      const n = savedCount(s.key);
      return n ? `<div class="ugc-sec ugc-sec-off"><div class="ugc-sec-label">${esc(s.label)}</div><div class="ugc-muted">Not shared · ${n} saved. Tick it to share it again.</div></div>` : '';
    }).join('');
    return `
      <div class="ugc-editor-head"><span class="ugc-label">Include in the brief</span>
        <div class="ugc-editor-tools">
          <button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="brief-ai"${aiReady ? '' : ' disabled title="Claude is not set up on this server (ANTHROPIC_API_KEY)"'}${S.ai && S.ai.busy ? ' disabled' : ''}>✦ Draft with AI</button>
          <div class="ugc-seg"><button type="button" class="${mode === 'hooks_only' ? 'active' : ''}" data-act="brief-mode" data-mode="hooks_only">Hooks only</button><button type="button" class="${mode === 'full' ? 'active' : ''}" data-act="brief-mode" data-mode="full">Full brief</button></div>
        </div></div>
      <div class="ugc-ticks">${ticks}</div>
      <div class="ugc-muted ugc-tick-help">Unticked sections stay saved but won't be shared.</div>
      ${renderAiPanel()}
      <div class="ugc-secs">${secs || '<div class="ugc-muted ugc-sec-none">Nothing ticked: only the notes below are shared.</div>'}</div>
      <div class="ugc-notes">
        <label class="ux-field"><span class="ugc-label">Things to mention</span><textarea data-note="mention" rows="3" maxlength="4000" placeholder="e.g. Drop: 18 Dec. Price $55. Code WNDRR10.">${esc(d.mention)}</textarea></label>
        <label class="ux-field"><span class="ugc-label">Things not to mention</span><textarea data-note="avoid" rows="3" maxlength="4000" placeholder="e.g. No discounts or delivery promises.">${esc(d.avoid)}</textarea></label>
      </div>`;
  }

  function blocksHtml(blocks) {
    return blocks.map((bl) => {
      let body;
      if (bl.kind === 'numbered') body = `<ol>${bl.items.map((t) => `<li>${esc(t)}</li>`).join('')}</ol>`;
      else if (bl.kind === 'beats') body = `<div class="ugc-beats">${bl.items.map((x) => `<div>${x.beat ? `<strong>${esc(x.beat)}</strong> — ` : ''}${esc(x.line)}${x.shot ? ` <span class="ugc-muted">(${esc(x.shot)})</span>` : ''}</div>`).join('')}</div>`;
      else if (bl.kind === 'pairs') body = `<div class="ugc-two ugc-pairs">${bl.dos.length ? `<div><div class="ugc-sublabel">Do:</div><ul>${bl.dos.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div>` : '<div></div>'}${bl.donts.length ? `<div class="ugc-split"><div class="ugc-sublabel">Don't:</div><ul>${bl.donts.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div>` : ''}</div>`;
      else if (bl.kind === 'lines') body = bl.items.map((t) => `<div>${esc(t)}</div>`).join('');
      else body = `<ul class="ugc-plain">${bl.items.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`;
      return `<div class="ugc-cv-block ugc-cv-${bl.key}"><div class="ugc-label">${esc(bl.label)}</div>${body}</div>`;
    }).join('');
  }

  function creatorViewHtml(j, draft, { withActions = true } = {}) {
    const model = briefModel(j, draft);
    const { head, blocks } = B.build(model);
    const [title, ...lines] = head;
    const notes = blocks.filter((b) => b.key === 'mention' || b.key === 'avoid');
    const main = blocks.filter((b) => b.key !== 'mention' && b.key !== 'avoid');
    return `<div class="ugc-label">Creator view</div>
      <h2 class="ugc-cv-title">${esc(title)}</h2>
      ${lines.map((l, i) => `<div class="${i === 0 ? 'ugc-muted' : 'ugc-cv-products'}">${esc(l)}</div>`).join('')}
      <div class="ugc-creator-blocks">${blocks.length ? blocksHtml(main) + (notes.length ? `<div class="ugc-two ugc-cv-notes">${blocksHtml(notes)}</div>` : '') : '<div class="ugc-muted ugc-cv-empty">Nothing to share yet. Add some hooks, or tick a section that has text.</div>'}</div>
      ${withActions ? `<div class="ugc-actions ugc-actions-left ugc-cv-acts">
        <button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="brief-copy"${blocks.length ? '' : ' disabled'}>Copy brief</button>
        <button type="button" class="btn btn-ghost btn-sm" data-act="brief-sent"${blocks.length ? '' : ' disabled'}>${j.brief_sent_at ? 'Mark as sent again' : 'Mark as sent'}</button>
      </div><div class="ugc-muted">Copying doesn't mark it as sent. ${j.brief_sent_at ? `Sent ${esc(when(j.brief_sent_at))}.` : 'Not sent yet.'}</div>` : ''}`;
  }

  function saveStateHtml() {
    const s = S.saveState;
    if (s && s.error) return `<span class="ugc-red">Not saved: ${esc(s.error)}</span>`;
    if (S.dirty) return '<span class="ugc-amber">Unsaved changes</span>';
    if (s && s.at) return `<span class="ugc-muted">Saved ${esc(timeOnly(s.at))}</span>`;
    return '';
  }

  function renderBuilder() {
    const j = S.job;
    return `
      ${crumbs(j, 'Brief')}
      <div class="ugc-jobhead">
        <div class="ugc-jobhead-text"><h1>Build the brief</h1><div class="ugc-meta">Keep it short. Include only what this creator needs.</div></div>
        <div class="ugc-head-actions"><span id="ugc-save-state">${saveStateHtml()}</span>
          <button type="button" class="btn btn-ghost ugc-btn-outline" data-act="brief-save">Save draft</button>
          <button type="button" class="btn btn-primary" data-act="brief-preview">Preview & copy</button></div>
      </div>
      <div class="aib-card ugc-brief-bar">
        <strong>${esc(j.creator_name)}</strong>
        ${j.instagram_handle ? `<span>@${esc(j.instagram_handle)}</span>` : ''}
        <span>${esc(deliverablesLabel(j))}</span>
        <span>${j.due_date ? `Due ${esc(fmtDay(j.due_date))}` : 'No due date'}</span>
        ${j.brief_sent_at ? chip('Sent', 'green') : chip('Draft')}
      </div>
      <div class="ugc-builder">
        <section class="aib-card ugc-editor" id="ugc-editor">${renderEditor()}</section>
        <section class="aib-card ugc-creator-view" id="ugc-preview-pane">${creatorViewHtml(j, S.draft)}</section>
      </div>`;
  }

  function refreshBuilderBits({ editor = false } = {}) {
    if (editor) { const ed = document.getElementById('ugc-editor'); if (ed) ed.innerHTML = renderEditor(); }
    const pv = document.getElementById('ugc-preview-pane');
    if (pv) pv.innerHTML = creatorViewHtml(S.job, S.draft);
    const ss = document.getElementById('ugc-save-state');
    if (ss) ss.innerHTML = saveStateHtml();
  }
  function touched() { S.dirty = true; S.saveState = S.saveState && S.saveState.error ? { error: S.saveState.error } : null; refreshBuilderBits(); }

  async function saveDraft() {
    const d = S.draft;
    try {
      const res = await call(`/briefs/${S.job.id}/brief`, 'PUT', { brief: d.brief, sections: d.sections, mention_notes: d.mention, avoid_notes: d.avoid, model: d.model || undefined });
      S.job = res.brief;
      S.dirty = false;
      d.model = null;
      S.saveState = { at: new Date() };
      refreshBuilderBits();
      return true;
    } catch (err) {
      S.saveState = { error: err.message || 'something went wrong' };
      refreshBuilderBits();
      toast(`The brief wasn't saved: ${err.message || 'something went wrong'}. Your text is still here.`, true);
      return false;
    }
  }

  async function draftWithAi() {
    const d = S.draft;
    if (!d.sections.length) { toast('Tick at least one section for Claude to draft.', true); return; }
    S.ai = { busy: true, sections: [...d.sections] };
    refreshBuilderBits({ editor: true });
    try {
      const out = await call(`/briefs/${S.job.id}/write-brief`, 'POST', { sections: d.sections, mention_notes: d.mention, avoid_notes: d.avoid });
      // Sections that are empty take the draft straight away; anything already written is only replaced when the person says so.
      const keys = Object.keys(out.suggestion);
      const emptyNow = keys.every((k) => !(Array.isArray(d.brief[k]) && d.brief[k].some((x) => (typeof x === 'string' ? x.trim() : x && (x.line || x.shot)))));
      if (emptyNow) {
        keys.forEach((k) => { d.brief[k] = out.suggestion[k].map((x) => (typeof x === 'string' ? x : { beat: x.beat || '', line: x.line || '', shot: x.shot || '' })); });
        d.model = out.model;
        S.ai = null;
        touched();
        refreshBuilderBits({ editor: true });
        toast('Claude drafted it. Read it, then Save draft.');
      } else {
        S.ai = { suggestion: out.suggestion, sections: out.sections, model: out.model };
        refreshBuilderBits({ editor: true });
      }
    } catch (err) {
      S.ai = { error: "Couldn't draft the brief. Your saved text is unchanged.", detail: err.message, sections: d.sections };
      refreshBuilderBits({ editor: true });
    }
  }

  async function leaveBuilder(to) {
    if (S.dirty && !(await confirmDialog('Leave the brief without saving? Your changes since the last save will be lost.', { okLabel: 'Leave' }))) return false;
    S.dirty = false;
    S.ai = null;
    S.saveState = null;
    S.draft = null;
    if (to === 'job') { S.view = 'job'; render(); window.scrollTo({ top: 0 }); }
    return true;
  }

  // ===================== modals =====================
  function modalEl() {
    let el = document.getElementById('ugc-modal');
    if (!el) {
      el = document.createElement('div');
      el.className = 'modal-backdrop';
      el.id = 'ugc-modal';
      el.innerHTML = '<div class="modal ux-modal ugc-modal" role="dialog" aria-modal="true"></div>';
      document.body.appendChild(el);
      el.addEventListener('click', onModalClick);
      el.addEventListener('submit', onModalSubmit);
      el.addEventListener('change', onModalChange);
    }
    return el;
  }
  function showModal(html, size) {
    const el = modalEl();
    const box = el.querySelector('.ugc-modal');
    box.classList.toggle('ugc-modal-wide', size === 'wide');
    box.classList.toggle('ugc-modal-mid', size === 'mid');
    box.innerHTML = html;
    openModal('ugc-modal');
  }
  function hideModal() { S.modal = null; closeModal('ugc-modal'); }
  const modalHead = (title, sub) => `<div class="modal-header"><div><h3>${esc(title)}</h3>${sub ? `<div class="ugc-muted ugc-modal-sub">${esc(sub)}</div>` : ''}</div><button type="button" class="modal-close" data-act="modal-close" aria-label="Close">&times;</button></div>`;

  // ---------- creator ----------
  function creatorForm(c) {
    const v = (k) => esc(c && c[k] != null ? c[k] : '');
    const people = (S.filming || []).map((p) => `<option value="${p.id}"${c && c.content_creator_id === p.id ? ' selected' : ''}>${esc(p.name)}</option>`).join('');
    const stateOpts = `<option value=""></option>${options(AU_STATES, c ? c.state : '')}`;
    return `<form data-form="creator" class="ugc-grid">
      <label class="ux-field ugc-span2">Name<input type="text" name="name" value="${v('name')}" required maxlength="255"></label>
      <label class="ux-field">Status<select name="status">${options(['prospect', 'active', 'paused', 'archived'], c ? c.status : 'prospect', CREATOR_LABEL)}</select></label>
      <label class="ux-field">Email<input type="email" name="email" value="${v('email')}" maxlength="255"></label>
      <label class="ux-field">Phone<input type="text" name="phone" value="${v('phone')}" maxlength="50"></label>
      <label class="ux-field">Also films for us as<select name="content_creator_id"><option value="">No one</option>${people}</select></label>
      <label class="ux-field">Instagram<input type="text" name="instagram_handle" value="${v('instagram_handle')}" maxlength="100" placeholder="@handle"></label>
      <label class="ux-field">TikTok<input type="text" name="tiktok_handle" value="${v('tiktok_handle')}" maxlength="100" placeholder="@handle"></label>
      <div class="ugc-form-gap" aria-hidden="true"></div>
      <label class="ux-field">UGC video rate (AUD)<input type="text" name="rate_per_video" value="${v('rate_per_video')}" inputmode="decimal" placeholder="Optional: per video made for us"></label>
      <label class="ux-field">Reel / post rate (AUD)<input type="text" name="reel_rate" value="${v('reel_rate')}" inputmode="decimal" placeholder="Optional"></label>
      <label class="ux-field">Rate notes<input type="text" name="rate_notes" value="${v('rate_notes')}" maxlength="1000" placeholder="Optional: e.g. 3 videos for $800, or free"></label>
      <label class="ux-field">Top size<select name="top_size"><option value=""></option>${options(sizesWith(c && c.top_size), c ? c.top_size : '')}</select></label>
      <label class="ux-field">Bottom size<select name="bottom_alpha_size"><option value=""></option>${options(sizesWith(c && c.bottom_alpha_size), c ? c.bottom_alpha_size : '')}</select></label>
      <label class="ux-field">Waist<input type="text" name="bottom_waist_size" value="${v('bottom_waist_size')}" maxlength="20" inputmode="numeric" placeholder="e.g. 30"></label>
      <label class="ux-field ugc-span2">Address<input type="text" name="address_line1" value="${v('address_line1')}" maxlength="255" autocomplete="off"></label>
      <label class="ux-field">Address line 2<input type="text" name="address_line2" value="${v('address_line2')}" maxlength="255" autocomplete="off"></label>
      <label class="ux-field">Suburb<input type="text" name="suburb" value="${v('suburb')}" maxlength="120" autocomplete="off"></label>
      <label class="ux-field">State<select name="state">${stateOpts}</select></label>
      <label class="ux-field">Postcode<input type="text" name="postcode" value="${v('postcode')}" maxlength="12" inputmode="numeric" autocomplete="off"></label>
      <label class="ux-field ugc-span3">Notes<textarea name="notes" rows="2" maxlength="4000">${v('notes')}</textarea></label>
      <div class="ugc-actions ugc-span3">
        ${c && c.id ? '<button type="button" class="btn btn-danger btn-sm" data-act="creator-delete">Delete</button>' : ''}
        <button type="button" class="btn btn-ghost btn-sm" data-act="modal-close">Cancel</button>
        <button type="submit" class="btn btn-primary btn-sm">${c && c.id ? 'Save' : 'Add creator'}</button>
      </div>
    </form>`;
  }

  function renderCreatorModal() {
    const m = S.modal;
    const c = m.creator;
    const perf = m.perf;
    const perfHtml = !c || m.thenGift ? '' : perf ? `<div class="ugc-perf">
        <div><strong>${perf.ads}</strong><span>${perf.ads === 1 ? 'ad' : 'ads'} on Meta</span></div>
        <div><strong>${money(perf.spend)}</strong><span>spend, ${perf.days} days</span></div>
        <div><strong>${perf.purchases}</strong><span>purchases</span></div>
        <div><strong>${perf.roas == null ? '–' : `${perf.roas}×`}</strong><span>ROAS</span></div>
        <div><strong>${perf.cpa == null ? '–' : money(perf.cpa)}</strong><span>cost per purchase</span></div>
      </div><div class="ugc-muted ugc-note">From the stored Meta data: ads Ad Matching names ${esc(c.name)} as Creator, plus ads made from their content.</div>` : '<div class="ugc-muted">Loading Meta results…</div>';
    const jobs = (m.briefs || []).map((b) => `<li><a href="#" data-act="open-job" data-id="${b.id}">${esc(b.title)}</a> ${chip(b.state ? b.state.stage.label : JOB_LABEL[b.status], b.state ? b.state.stage.tone : 'neutral')}</li>`).join('');
    showModal(`
      ${modalHead(c ? c.name : 'Add a UGC creator')}
      <div class="modal-body">
        ${m.thenBrief ? '<div class="ugc-muted ugc-then-brief">Once they\'re added, you\'re back on your new job with them picked.</div>' : ''}
        ${m.thenGift ? '<div class="ugc-muted ugc-then-brief">Saving takes you back to the gift check, with the address checked again.</div>' : ''}
        ${perfHtml}
        ${creatorForm(c || (m.thenBrief ? { status: 'active' } : null))}
        ${c && !m.thenGift ? `<div class="ux-section-head"><h4 class="ux-section-title">Jobs</h4><button type="button" class="btn btn-ghost btn-sm" data-act="new-job" data-creator="${c.id}">+ New job</button></div>
          ${jobs ? `<ul class="ugc-list">${jobs}</ul>` : '<div class="ugc-muted">No jobs yet.</div>'}` : ''}
        ${c && !m.thenGift && (m.events || []).length ? `<details><summary>History</summary><ul class="ugc-history">${m.events.map((e) => `<li><span class="ugc-muted">${esc(when(e.created_at))}${e.user_name ? ` · ${esc(e.user_name)}` : ''}</span> ${esc(e.message)}</li>`).join('')}</ul></details>` : ''}
      </div>`);
  }

  async function openCreator(id, extra = {}) {
    await loadFilming();
    if (!id) { S.modal = { kind: 'creator', creator: null, ...extra }; renderCreatorModal(); return; }
    const { creator, briefs, events } = await call(`/creators/${id}`);
    S.modal = { kind: 'creator', creator, briefs, events, perf: null, ...extra };
    renderCreatorModal();
    if (extra.thenGift) return;
    call(`/creators/${id}/performance`).then(({ performance }) => {
      if (S.modal && S.modal.creator && S.modal.creator.id === id) { S.modal.perf = performance; renderCreatorModal(); }
    }).catch(() => {
      if (S.modal && S.modal.creator && S.modal.creator.id === id) { S.modal.perf = { ads: 0, spend: 0, purchases: 0, roas: null, cpa: null, days: 90 }; renderCreatorModal(); }
    });
  }

  // ---------- importing creators from a spreadsheet ----------
  function renderImportModal() {
    const m = S.modal;
    if (m.step === 'input') {
      showModal(`
        ${modalHead('Import creators from a spreadsheet')}
        <div class="modal-body">
          <form data-form="import-preview" class="ugc-import">
            ${m.error ? `<div class="ugc-warn">${esc(m.error)}</div>` : ''}
            <label class="ux-field">Google Sheet link<input type="text" name="sheet_url" value="${esc(m.link)}" placeholder="https://docs.google.com/spreadsheets/d/…/edit#gid=…" autocomplete="off" spellcheck="false"></label>
            <div class="ugc-muted ugc-import-hint">Open the tab you want and copy the link from the address bar. The sheet needs sharing set to “Anyone with the link” (Viewer). The Pipeline only reads it.</div>
            <details class="ugc-import-other"${m.text ? ' open' : ''}><summary>Or a CSV file, or pasted cells</summary>
              <label class="ux-field">CSV file<input type="file" name="file" accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values"></label>
              <label class="ux-field">Or paste the cells (heading row included)<textarea name="text" rows="6" placeholder="NAME&#9;HANDLE&#9;EMAIL&#9;ADDRESS&#9;TOP SIZE ...">${esc(m.text)}</textarea></label>
            </details>
            <label class="ux-field">Creators with no status in the sheet are added as<select name="status">${options(['active', 'prospect'], m.status, CREATOR_LABEL)}</select></label>
            <div class="ugc-muted">It reads Name, Handle or Instagram, TikTok, Email, Mobile or Phone, Address (one cell is fine: it's split into street, suburb, state and postcode), Top size, Bottom size, Rate, Status and Notes. Any other column is kept in the creator's notes. Nobody already here is changed: a row with the same email, Instagram or TikTok as an existing creator is skipped.</div>
            <div class="ugc-actions"><button type="button" class="btn btn-ghost btn-sm" data-act="modal-close">Cancel</button><button type="submit" class="btn btn-primary btn-sm">Preview</button></div>
          </form>
        </div>`);
      return;
    }
    const p = m.plan;
    const ACTION = { add: chip('Add', 'green'), skip: chip('Skip', 'neutral'), error: chip("Can't add", 'red') };
    const rows = p.rows.map((r) => {
      const c = r.creator || {};
      const handles = [c.instagram_handle && `@${esc(c.instagram_handle)}`, c.tiktok_handle && `TikTok @${esc(c.tiktok_handle)}`].filter(Boolean).join('<br>');
      const notes = [r.reason && `<div class="${r.action === 'error' ? 'ugc-error' : 'ugc-muted'}">${esc(r.reason)}</div>`, ...(r.notes || []).map((n) => `<div class="ugc-import-note">${esc(n)}</div>`)].filter(Boolean).join('');
      return `<tr class="${r.action === 'add' ? '' : 'ugc-row-muted'}">
          <td class="ugc-muted">${r.line}</td>
          <td>${ACTION[r.action]}</td>
          <td><strong>${esc(c.name || '(no name)')}</strong>${handles ? `<div class="ugc-muted">${handles}</div>` : ''}</td>
          <td>${esc(c.email || '')}${c.phone ? `<div class="ugc-muted">${esc(c.phone)}</div>` : ''}</td>
          <td>${esc([c.top_size, c.bottom_alpha_size, c.bottom_waist_size].filter(Boolean).join(' / '))}</td>
          <td>${esc(c.address_line1 || '')}<div class="ugc-muted">${esc([c.suburb, c.state, c.postcode].filter(Boolean).join(' '))}</div></td>
          <td>${ratesHtml(c)}</td>
          <td>${esc(CREATOR_LABEL[c.status] || '')}</td>
        </tr>${notes ? `<tr class="ugc-import-notes"><td></td><td colspan="7">${notes}</td></tr>` : ''}`;
    }).join('');
    showModal(`
      ${modalHead('Check before importing')}
      <div class="modal-body">
        ${p.source && p.source.kind === 'google_sheet' ? `<div class="ugc-muted ugc-import-from">From the Google Sheet${p.source.tab ? ` (tab “${esc(p.source.tab)}”)` : ''}. Read just now, and read again when you add.</div>` : ''}
        <div class="ugc-pills">${chip(`${p.counts.add} to add`, 'green')}${p.counts.skip ? chip(`${p.counts.skip} skipped`, 'neutral') : ''}${p.counts.error ? chip(`${p.counts.error} can't be added`, 'red') : ''}</div>
        <details class="ugc-import-cols"><summary>How the ${p.columns.length} columns were read (headings on row ${p.heading_line})</summary>
          <ul class="ugc-list">${p.columns.map((c) => `<li><strong>${esc(c.heading)}</strong> → ${esc(c.label)}</li>`).join('')}</ul></details>
        <div class="ugc-table-wrap ugc-import-wrap"><table class="ugc-table ugc-table-tight">
          <thead><tr><th>Row</th><th></th><th>Creator</th><th>Contact</th><th>Sizes</th><th>Address</th><th>Rate</th><th>Status</th></tr></thead>
          <tbody>${rows}</tbody></table></div>
        ${p.counts.error ? '<div class="ugc-muted">Rows that can’t be added are left out. Fix them in the sheet and import it again: everyone added now will be skipped next time.</div>' : ''}
        <div class="ugc-actions">
          <button type="button" class="btn btn-ghost btn-sm" data-act="import-back">← Back</button>
          <button type="button" class="btn btn-primary btn-sm" data-act="import-go"${p.counts.add ? '' : ' disabled'}>${p.counts.add ? `Add ${p.counts.add} ${p.counts.add === 1 ? 'creator' : 'creators'}` : 'Nothing to add'}</button>
        </div>
      </div>`, 'wide');
  }

  // The link wins over a file, and a file over pasted cells. Problems (sharing, a bad link) show in the dialog, not in a toast.
  async function previewImport(form) {
    const m = S.modal;
    m.link = form.querySelector('input[name=sheet_url]').value.trim();
    m.status = form.querySelector('select[name=status]').value;
    m.error = null;
    try {
      let body;
      if (m.link) {
        m.text = '';
        body = { sheet_url: m.link, status: m.status };
      } else {
        const file = form.querySelector('input[type=file]').files[0];
        let text = form.querySelector('textarea[name=text]').value;
        if (file) {
          if (/\.(xlsx?|numbers|ods)$/i.test(file.name)) throw new Error('That is a spreadsheet file, not a CSV. Paste the Google Sheet link instead, or in Google Sheets use File › Download › Comma-separated values (.csv).');
          text = await file.text();
        }
        m.text = text;
        body = { text, status: m.status };
      }
      m.plan = await call('/creators/import/preview', 'POST', body);
      m.step = 'preview';
    } catch (err) {
      m.error = err && err.message ? err.message : 'Something went wrong.';
    }
    renderImportModal();
  }

  async function runImport() {
    const m = S.modal;
    const from = m.link ? { sheet_url: m.link } : { text: m.text };
    const res = await call('/creators/import', 'POST', { ...from, status: m.status, expect_add: m.plan.counts.add });
    hideModal();
    S.view = 'creators';
    S.job = null;
    await Promise.all([loadCreators(), loadStatus()]);
    render();
    const n = res.added.length;
    toast(`Added ${n} ${n === 1 ? 'creator' : 'creators'}.${res.counts.skip ? ` Skipped ${res.counts.skip} (already here, or a repeat in the sheet).` : ''}`);
  }

  // ---------- new job ----------
  const JOB_DRAFT_FIELDS = ['title', 'concept', 'videos_requested', 'due_date', 'fee', 'direction', 'owner_user_id'];
  function jobDraft(form) {
    const d = formData(form);
    const out = { creator_id: S.modal && S.modal.creatorId, raw_footage: form.querySelector('[name=raw_footage]').checked };
    for (const k of JOB_DRAFT_FIELDS) out[k] = d[k] || '';
    return out;
  }
  async function addCreatorFromJob(form) {
    const draft = form ? jobDraft(form) : {};
    await loadFilming();
    S.modal = { kind: 'creator', creator: null, thenBrief: draft };
    renderCreatorModal();
    const f = document.querySelector('#ugc-modal input[name="name"]');
    if (f) f.focus();
  }

  async function openNewJob(creatorId, draft) {
    await Promise.all([S.creators ? null : loadCreators(), loadConcepts(), loadPeople()]);
    const list = (S.creators || []).filter((c) => c.status !== 'archived');
    if (!list.length) { await addCreatorFromJob(null); return; }
    const d = draft || {};
    const picked = Number(creatorId || d.creator_id) || list[0].id;
    const dv = (k, dflt = '') => esc(d[k] != null && d[k] !== '' ? d[k] : dflt);
    const me = S.status.me ? String(S.status.me.id) : '';
    const owner = d.owner_user_id != null && d.owner_user_id !== '' ? String(d.owner_user_id) : me;
    S.modal = { kind: 'new-job', creatorId: picked };
    showModal(`
      ${modalHead('New job', 'One piece of work with one creator: the brief, the gift, the content and the Meta uploads.')}
      <div class="modal-body"><form data-form="new-job" class="ugc-grid">
        <label class="ux-field ugc-span3">Creator<select name="creator_id" required data-job-creator>${list.map((c) => `<option value="${c.id}"${picked === c.id ? ' selected' : ''}>${esc(c.name)}${c.instagram_handle ? ` (@${esc(c.instagram_handle)})` : ''}</option>`).join('')}<option disabled>──────────</option><option value="new">+ Add a new creator…</option></select></label>
        <label class="ux-field ugc-span3">Title<input type="text" name="title" required maxlength="255" placeholder="e.g. Summer drop try-on" value="${dv('title')}"></label>
        <label class="ux-field ugc-span2">Concept<input type="text" name="concept" list="ugc-concepts-new" maxlength="255" value="${dv('concept')}"></label>
        <datalist id="ugc-concepts-new">${(S.concepts || []).map((c) => `<option value="${esc(c.name)}"></option>`).join('')}</datalist>
        <label class="ux-field">Owner<select name="owner_user_id"><option value="">No one</option>${(S.people || []).map((p) => `<option value="${p.id}"${String(p.id) === owner ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
        <label class="ux-field">Edited videos<input type="number" name="videos_requested" min="1" max="20" value="${dv('videos_requested', '1')}"></label>
        <label class="ux-field ugc-checkfield"><span>Raw footage</span><span class="ugc-check"><input type="checkbox" name="raw_footage"${d.raw_footage === false ? '' : ' checked'}> They send it too</span></label>
        <label class="ux-field">Content due<input type="date" name="due_date" value="${dv('due_date')}"></label>
        <label class="ux-field">Agreed fee (AUD)<input type="text" name="fee" inputmode="decimal" placeholder="Their rate × videos" value="${dv('fee')}"></label>
        <div class="ugc-muted ugc-span2 ugc-fee-help">Leave the fee empty to use their UGC video rate × videos. Type 0 for a gift-only job. The fee is kept as agreed, even if their rate changes later.</div>
        <label class="ux-field ugc-span3">What we want (Claude drafts from this)<textarea name="direction" rows="3" maxlength="4000">${dv('direction')}</textarea></label>
        <div class="ugc-actions ugc-span3"><button type="button" class="btn btn-ghost btn-sm" data-act="modal-close">Cancel</button><button type="submit" class="btn btn-primary btn-sm">Create job</button></div>
      </form></div>`);
  }

  // ---------- send gift: one check, one submission ----------
  async function openGift() {
    S.modal = { kind: 'gift', step: 'loading', pick: null, card: '' };
    renderGiftModal();
    await checkGift();
  }
  async function checkGift() {
    const m = S.modal;
    try {
      m.preview = (await call(`/briefs/${S.job.id}/gift/preview`, 'POST', {})).preview;
      m.error = null;
      m.step = 'check';
    } catch (err) {
      m.step = 'check';
      m.preview = null;
      m.error = `Couldn't check the gift: ${err.message || 'something went wrong'}. Nothing was sent.`;
    }
    if (S.modal === m) renderGiftModal();
  }
  function readGiftForm() {
    const m = S.modal;
    const box = document.querySelector('#ugc-modal [data-gift-form]');
    if (!box) return;
    const picked = box.querySelector('input[name="pick_priority"]:checked');
    m.pick = picked ? picked.value : m.pick;
    const card = box.querySelector('textarea[name="card_message"]');
    if (card) m.card = card.value;
  }

  function renderGiftModal() {
    const m = S.modal;
    if (!m || m.kind !== 'gift') return;
    if (m.step === 'loading') { showModal(`${modalHead('Send gift', 'Check the parcel, then send it to the warehouse.')}<div class="modal-body"><div class="ugc-muted">Checking the address, the products and the stock…</div></div>`, 'mid'); return; }
    if (m.step === 'sending') { showModal(`${modalHead('Sending the gift')}<div class="modal-body">${progressHtml(m.progress)}<div class="ugc-muted">Keep this open until it finishes.</div></div>`, 'mid'); return; }
    if (m.step === 'done') { showModal(giftDoneHtml(m), 'wide'); return; }
    const p = m.preview;
    if (!p) { showModal(`${modalHead('Send gift')}<div class="modal-body"><div class="ugc-warn">${esc(m.error || 'The gift could not be checked.')}</div><div class="ugc-actions"><button type="button" class="btn btn-ghost btn-sm" data-act="modal-close">Close</button><button type="button" class="btn btn-primary btn-sm" data-act="gift-refresh">Try again</button></div></div>`, 'mid'); return; }
    const amLive = p.modes.apparelmagic.mode === 'live';
    const shLive = p.modes.shippit.mode === 'live';
    const a = p.ship_to;
    const items = p.lines.reduce((n, l) => n + Number(l.quantity || 0), 0);
    const blockers = [...(p.modes.apparelmagic.blockers || []), ...(p.modes.shippit.blockers || [])];
    const stockCell = (l) => (l.available == null ? '<span class="ugc-chip">Not checked</span>' : l.available < l.quantity ? chip(l.available ? `Only ${l.available}` : 'None available', 'red') : chip(`${l.available} available`, 'green'));
    const offNote = !amLive
      ? `<div class="ugc-caution"><strong>Gift ordering isn't switched on yet.</strong> This only records the parcel: nothing goes to ApparelMagic or Shippit. You raise the order under WNDRR UGC (Customer PO ${esc(p.customer_po)}) and the Shippit order by hand, then type their numbers on the parcel.</div>`
      : !shLive ? '<div class="ugc-caution"><strong>Shippit isn\'t switched on yet.</strong> This places the ApparelMagic order; you create the Shippit order by hand.</div>' : '';
    showModal(`
      ${modalHead('Send gift', 'Check the parcel, then send it to the warehouse.')}
      <div class="modal-body ugc-gift" data-gift-form>
        ${m.error ? `<div class="ugc-warn">${esc(m.error)}</div>` : ''}
        ${offNote}
        <div class="ugc-gift-customer"><span><strong>ApparelMagic customer:</strong> ${esc(p.modes.apparelmagic.customer || 'WNDRR UGC')}</span>${p.can_send ? chip(amLive ? 'Ready to send' : 'Ready to record', amLive ? 'green' : 'neutral') : chip("Can't send yet", 'red')}</div>
        ${p.problems.length ? `<div class="ugc-warn"><strong>Fix these first:</strong><ul>${p.problems.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
        ${blockers.length ? `<div class="ugc-caution"><strong>A live switch is on but not ready:</strong><ul>${blockers.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
        <div class="ugc-two">
          <div class="ugc-box"><div class="ugc-label">Delivery address</div>
            <div><strong>${esc(a.name)}</strong></div><div>${esc(a.address_line1 || '')}</div>${a.address_line2 ? `<div>${esc(a.address_line2)}</div>` : ''}
            <div>${esc([a.suburb, a.state, a.postcode].filter(Boolean).join(' '))}</div><div>${esc(a.country)}</div>
            <div class="ugc-muted">${p.email ? 'Email ✓' : 'No email'} · ${a.phone ? 'Phone ✓' : 'No phone'}</div>
            <button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="gift-address">Edit address</button></div>
          <div class="ugc-box"><div class="ugc-label">Parcel</div>
            <div><strong>${plural(items, 'item')} · ${(p.parcel.grams / 1000).toFixed(2)} kg</strong></div>
            <div class="ugc-muted">${p.parcel.satchel ? `${esc(p.parcel.satchel)} satchel · ` : ''}Express</div>
            <div class="ugc-muted">${shLive ? "The Shippit order lands in New Orders: the warehouse confirms it there and prints the label." : 'Shippit order made by hand.'}</div>
            <div class="ugc-muted">Customer PO ${esc(p.customer_po)}</div></div>
        </div>
        ${p.warnings.length ? `<div class="ugc-caution"><ul>${p.warnings.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
        <div class="ugc-gift-row"><span class="ugc-label">Products</span><span class="ugc-muted">${p.modes.apparelmagic.can_read ? `Stock checked ${esc(timeOnly(p.checked_at))}` : "Stock not checked: ApparelMagic isn't connected"} · <a href="#" data-act="gift-refresh">Refresh</a></span></div>
        <table class="ugc-table ugc-table-tight ugc-box-table"><thead><tr><th>Product</th><th>SKU</th><th>Size</th><th>Qty</th><th>Available</th></tr></thead><tbody>
          ${p.lines.map((l) => `<tr><td>${esc(l.product_name)}${l.colour ? ` / ${esc(l.colour)}` : ''}</td><td class="ugc-muted">${esc(l.sku_alt)}</td><td>${esc(l.size || '')}</td><td>${esc(l.quantity)}</td><td>${stockCell(l)}</td></tr>`).join('')}
        </tbody></table>
        <div class="ugc-label">Warehouse priority</div>
        <div class="ugc-two ugc-radios">
          <label class="ugc-radio${m.pick === 'urgent' ? ' on' : ''}"><input type="radio" name="pick_priority" value="urgent"${m.pick === 'urgent' ? ' checked' : ''}><span><strong>Urgent: pick today</strong><span class="ugc-muted">A request for the warehouse</span></span></label>
          <label class="ugc-radio${m.pick === 'no_rush' ? ' on' : ''}"><input type="radio" name="pick_priority" value="no_rush"${m.pick === 'no_rush' ? ' checked' : ''}><span><strong>No rush</strong></span></label>
        </div>
        <div class="ugc-muted">Urgent is a request, not a guaranteed dispatch date. It's printed in the order's Notes, which the warehouse picks from.</div>
        <label class="ux-field"><span class="ugc-label">Handwritten card message (optional)</span><textarea name="card_message" rows="2" maxlength="1000" data-count="ugc-card-count">${esc(m.card || '')}</textarea></label>
        <div class="ugc-muted ugc-gift-row"><span>Included in the warehouse instructions so the team can handwrite it.</span><span id="ugc-card-count">${(m.card || '').length} / 1000</span></div>
        <details class="ugc-payloads"><summary>What would be sent</summary>
          <div class="ugc-muted">ApparelMagic (the token is added on the server and never shown)</div><pre>${esc(JSON.stringify(p.am_payload, null, 2))}</pre>
          ${p.shippit_payload ? `<div class="ugc-muted">Shippit</div><pre>${esc(JSON.stringify(p.shippit_payload, null, 2))}</pre>` : ''}
        </details>
        <div class="ugc-gift-foot">
          <span class="ugc-muted">${amLive ? `Creates one ApparelMagic order${shLive ? ' and one Shippit order' : ''}.` : 'Records the parcel only.'}</span>
          <div class="ugc-actions"><button type="button" class="btn btn-ghost btn-sm" data-act="modal-close">Cancel</button>
          ${canSend() ? `<button type="button" class="btn btn-primary btn-sm" data-act="gift-send"${p.can_send ? '' : ' disabled'}>${amLive ? 'Send gift' : 'Record only'}</button>` : '<span class="ugc-muted">Only an admin or a lead can send gifts.</span>'}</div>
        </div>
      </div>`, 'wide');
  }

  function progressHtml(steps) {
    return `<ol class="ugc-steps">${steps.map((s) => `<li class="ugc-step ugc-step-${s.state}"><span class="ugc-step-dot">${s.state === 'done' ? TICK : s.state === 'failed' ? '!' : ''}</span>${esc(s.label)}${s.state === 'working' ? '…' : ''}</li>`).join('')}</ol>`;
  }

  async function sendGift() {
    readGiftForm();
    const m = S.modal;
    const p = m.preview;
    const amLive = p.modes.apparelmagic.mode === 'live';
    const shLive = p.modes.shippit.mode === 'live';
    if (amLive && !m.pick) { m.error = 'Choose whether the warehouse should pick it today (Urgent) or whenever they can (No rush).'; renderGiftModal(); return; }
    m.progress = amLive
      ? [{ key: 'am', label: 'Checking stock and creating the ApparelMagic order', state: 'working' }, ...(shLive ? [{ key: 'sh', label: 'Creating the Shippit order', state: 'waiting' }] : [])]
      : [{ key: 'am', label: 'Recording the parcel', state: 'working' }];
    m.step = 'sending';
    renderGiftModal();
    let out;
    try {
      out = await call(`/briefs/${S.job.id}/gift/send`, 'POST', { fingerprint: p.fingerprint, pick_priority: m.pick || undefined, card_message: m.card || undefined, stop_after_am: true });
    } catch (err) {
      // Nothing was recorded (a changed parcel, a problem found on the final check): back to the check, with what to fix.
      m.step = 'check';
      m.error = err.message || 'Something went wrong. Nothing was sent.';
      await checkGift();
      m.error = err.message || m.error;
      renderGiftModal();
      return;
    }
    S.job = out.brief;
    m.shipmentId = out.shipment_id;
    let s = (S.job.shipments || []).find((x) => x.id === out.shipment_id);
    m.progress[0].state = s && s.am_order_id ? 'done' : !amLive && s ? 'done' : 'failed';
    if (amLive && shLive && s && s.status === 'am_ordered' && !s.tracking_number) {
      m.progress[1].state = 'working';
      renderGiftModal();
      try {
        S.job = (await call(`/briefs/${S.job.id}/shipments/${s.id}/shippit`, 'POST', {})).brief;
      } catch (err) {
        S.job = (await call(`/briefs/${S.job.id}`)).brief;
        m.shippitError = err.message;
      }
      s = (S.job.shipments || []).find((x) => x.id === out.shipment_id);
      m.progress[1].state = s && s.tracking_number ? 'done' : 'failed';
    }
    m.step = 'done';
    renderGiftModal();
    render();
  }

  async function retryShippit() {
    const m = S.modal;
    const s = (S.job.shipments || []).find((x) => x.id === m.shipmentId);
    if (!s) return;
    try {
      S.job = (await call(`/briefs/${S.job.id}/shipments/${s.id}/shippit`, 'POST', {})).brief;
      m.shippitError = null;
    } catch (err) {
      S.job = (await call(`/briefs/${S.job.id}`)).brief;
      m.shippitError = err.message;
    }
    renderGiftModal();
    render();
  }

  function giftDoneHtml(m) {
    const s = (S.job.shipments || []).find((x) => x.id === m.shipmentId) || {};
    const p = m.preview;
    const amLive = p.modes.apparelmagic.mode === 'live';
    const shLive = p.modes.shippit.mode === 'live';
    const items = (s.lines || []).reduce((n, l) => n + Number(l.quantity || 0), 0);
    const foot = '<div class="ugc-actions"><button type="button" class="btn btn-ghost btn-sm" data-act="gift-to-jobs">Back to all jobs</button><button type="button" class="btn btn-primary btn-sm" data-act="modal-close">View creator job</button></div>';
    const lines = `<div class="ugc-muted">${(s.lines || []).map((l) => `${esc(l.product_name)}${l.size ? ` (${esc(l.size)})` : ''} × ${esc(l.quantity)}`).join(', ')} · to ${esc((s.ship_to || {}).name || '')}${s.created_at ? ` · ${esc(when(s.created_at))}` : ''}</div>`;
    let title;
    let sub;
    let tone = 'green';
    if (s.tracking_number) { title = 'Gift sent to the warehouse'; sub = 'The order is ready to pick, pack and post.'; }
    else if (s.am_order_id && s.status !== 'needs_attention') { title = shLive ? 'Stock ordered — shipping needs attention' : 'Stock ordered'; sub = shLive ? (m.shippitError || s.last_error || "The Shippit order wasn't made. Try that step again: the ApparelMagic order is kept and won't be placed twice.") : `Shippit is switched off for UGC: create the Shippit order by hand (order "WNDRR UGC ${s.am_order_id}"), then type its tracking number on the parcel.`; tone = 'amber'; }
    else if (s.status === 'needs_attention') { title = 'Check before trying again'; sub = s.last_error || 'The order may or may not exist. Look for it before doing anything else.'; tone = 'red'; }
    else if (!amLive) { title = 'Recorded, not sent'; sub = `Nothing went to ApparelMagic or Shippit. Raise the order under WNDRR UGC with Customer PO ${s.customer_po}${s.pick_priority || s.card_message ? ' and put the priority and card in its Notes' : ''}, then create the Shippit order and type both numbers on the parcel.`; tone = 'neutral'; }
    else { title = 'Nothing was ordered'; sub = s.last_error || 'ApparelMagic refused the order. Nothing was created.'; tone = 'red'; }
    const cards = s.am_order_id ? `<div class="ugc-three">
        <div class="ugc-box"><div class="ugc-label">ApparelMagic</div><div class="ugc-big">#${esc(s.am_order_id)}</div><div>Customer: WNDRR UGC</div>${chip('Order created', 'green')}<button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="copy-text" data-text="${esc(s.am_order_id)}">Copy order number</button></div>
        <div class="ugc-box"><div class="ugc-label">Shippit</div>${s.tracking_number ? `<div class="ugc-big">${esc(s.tracking_number)}</div><div>Tracking number created</div>${chip('In New Orders', 'blue')}<div class="ugc-muted">The warehouse confirms it in Shippit and prints the label.</div>${s.tracking_url ? `<a class="btn btn-ghost btn-sm ugc-btn-outline" href="${esc(s.tracking_url)}" target="_blank" rel="noopener">Track parcel ↗</a>` : ''}` : `<div class="ugc-big">—</div>${chip(shLive ? 'Not made' : 'By hand', shLive ? 'red' : 'neutral')}${shLive && canSend() ? '<button type="button" class="btn btn-primary btn-sm" data-act="gift-retry-shippit">Try the Shippit order again</button>' : ''}`}</div>
        <div class="ugc-box"><div class="ugc-label">Warehouse</div><div class="ugc-big">Awaiting pick</div>${chip(PICK_LABEL[s.pick_priority] || 'No priority', s.pick_priority === 'urgent' ? 'amber' : 'neutral')}<div>${plural(items, 'item')} · ${esc((s.ship_to || {}).name || '')}</div><div class="ugc-muted">${s.card_message ? 'Card message included' : 'No card message'}</div></div>
      </div>` : '';
    return `${modalHead(title)}
      <div class="modal-body ugc-gift-done">
        <div class="ugc-done-head ugc-done-${tone}"><span class="ugc-done-icon">${tone === 'green' ? TICK : '!'}</span><div><div>${esc(sub)}</div>${lines}</div></div>
        ${m.progress ? progressHtml(m.progress) : ''}
        ${cards}
        ${s.am_order_id ? `<div class="ugc-box ugc-gift-next"><div>A label being ready doesn't mean the parcel has shipped. Tracking starts once the courier collects it.</div><div><span class="ugc-label">Expected arrival</span> <strong>Not available yet</strong></div></div>` : ''}
        <div class="ugc-box"><strong>What happens next</strong><div class="ugc-muted">${s.am_order_id ? 'The warehouse picks and packs the gift. Parcel updates show on the creator job as they come through.' : 'Once the orders are raised, type their numbers on the parcel (Record by hand) and the job follows the parcel from there.'}</div></div>
        ${foot}
      </div>`;
  }

  // ---------- chase ----------
  function openChase(about) {
    const j = S.job;
    const opts = j.state.chase.length ? j.state.chase : [{ about: 'content', label: 'A check-in', text: `Hey ${first(j.creator_name)}, just checking in on the ${j.title}. How's it going? Let us know if you need anything from us.` }];
    const i = Math.max(0, opts.findIndex((o) => o.about === about));
    S.modal = { kind: 'chase', opts, i, text: opts[i].text };
    renderChaseModal();
  }
  function renderChaseModal() {
    const m = S.modal;
    const j = S.job;
    const o = m.opts[m.i];
    const sh = j.state.shipping;
    showModal(`
      ${modalHead(`Chase ${j.creator_name}`, 'Copy the message and send it the way you usually do. Then mark it as chased.')}
      <div class="modal-body ugc-chase">
        ${m.opts.length > 1 ? `<div class="ugc-seg ugc-seg-wrap">${m.opts.map((x, k) => `<button type="button" class="${k === m.i ? 'active' : ''}" data-act="chase-pick" data-i="${k}">${esc(x.label)}</button>`).join('')}</div>` : `<div class="ugc-muted">${esc(o.label)}</div>`}
        <textarea id="ugc-chase-text" rows="5" maxlength="2000">${esc(m.text)}</textarea>
        <div class="ugc-muted">${j.last_chased_at ? `Last chased ${esc(when(j.last_chased_at))}${j.last_chased_by_name ? ` by ${esc(j.last_chased_by_name)}` : ''}.` : 'Not chased yet.'} Copying doesn't record a chase.</div>
        <div class="ugc-actions">
          ${o.about === 'parcel' && sh.tracking_url ? `<a class="btn btn-ghost btn-sm ugc-btn-outline" href="${esc(sh.tracking_url)}" target="_blank" rel="noopener">Track parcel ↗</a>` : ''}
          <button type="button" class="btn btn-ghost btn-sm" data-act="modal-close">Cancel</button>
          <button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="chase-copy">Copy message</button>
          <button type="button" class="btn btn-primary btn-sm" data-act="chase-mark">Mark as chased</button>
        </div>
      </div>`, 'mid');
  }

  // ---------- the creator brief (view) ----------
  function openBriefView(fromBuilder) {
    S.modal = { kind: 'brief-view', fromBuilder };
    showModal(`${modalHead('Creator brief', 'Exactly what is copied when you press Copy brief.')}<div class="modal-body ugc-creator-view ugc-cv-modal">${creatorViewHtml(S.job, fromBuilder ? S.draft : null)}</div>`, 'mid');
  }

  // ---------- upload to Meta ----------
  function openMetaUpload(contentId) {
    const j = S.job;
    const item = [...j.state.content.items, ...j.state.content.extras].find((i) => i.current && i.current.id === contentId);
    if (!item) return;
    if (['waiting', 'failed', 'uploading', 'uploaded'].includes(item.meta.state)) { toast(`${item.label} is already in Meta Upload: finish it there.`); if (typeof switchTab === 'function') switchTab('meta-upload'); return; }
    if (j.state.usage !== 'ok') { toast('Confirm the usage rights first (Job details), then upload.', true); return; }
    S.modal = { kind: 'meta', contentId, label: item.label, url: item.current.url, step: 'pick', progress: 0 };
    renderMetaModal();
  }
  function renderMetaModal() {
    const m = S.modal;
    const body = m.step === 'pick' ? `
        <ol class="ugc-howto">
          <li>Download the video from the creator's link. <a href="${esc(m.url)}" target="_blank" rel="noopener">Open the link ↗</a></li>
          <li>Drop the file here (MP4 or MOV, up to 1 GB).
            <label class="ugc-drop" id="ugc-drop"><input type="file" accept=".mp4,.mov,.m4v,video/mp4,video/quicktime" data-act="meta-file" hidden><span>Drop the video here, or <u>choose a file</u></span></label></li>
          <li>Then finish in Meta Upload: pick the product and concept, check the copy and send it. It goes to Meta as a <strong>paused draft</strong>: nothing goes live.</li>
        </ol>
        ${m.error ? `<div class="ugc-warn">${esc(m.error)}</div>` : ''}
        <div class="ugc-actions"><button type="button" class="btn btn-ghost btn-sm" data-act="modal-close">Cancel</button></div>`
      : m.step === 'uploading' ? `<div>Uploading <strong>${esc(m.fileName)}</strong></div><div class="ugc-bar"><span style="width:${m.progress}%"></span></div><div class="ugc-muted">${m.progress}% · keep this open until it finishes.</div>`
        : `<div class="ugc-done-head ugc-done-green"><span class="ugc-done-icon">${TICK}</span><div><strong>On Meta Upload.</strong> <span class="ugc-muted">Finish it there: pick the product and concept, check the copy and send it as a paused draft. This job shows when it reaches Meta.</span></div></div>
          <div class="ugc-actions"><button type="button" class="btn btn-ghost btn-sm" data-act="modal-close">Close</button><button type="button" class="btn btn-primary btn-sm" data-act="to-meta-upload">Open Meta Upload</button></div>`;
    showModal(`${modalHead(`Upload ${m.label} to Meta`)}<div class="modal-body ugc-meta-up">${body}</div>`, 'mid');
    const drop = document.getElementById('ugc-drop');
    if (drop) {
      drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
      drop.addEventListener('dragleave', () => drop.classList.remove('over'));
      drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f) uploadToMeta(f); });
    }
  }

  // The video goes to Meta Upload through its own API (in 8 MB pieces to Dropbox), and is linked to this content straight away, so the job shows
  // where it is even if the page closes half way. Sending it to Meta stays on the Meta Upload page, as for every other video.
  async function uploadToMeta(file) {
    const m = S.modal;
    if (!m || m.kind !== 'meta' || m.step === 'uploading') return;
    const ext = (file.name.match(/\.[^.]+$/) || [''])[0].toLowerCase();
    if (!['.mp4', '.mov', '.m4v'].includes(ext)) { m.error = `“${file.name}” isn't a video (MP4 or MOV).`; renderMetaModal(); return; }
    if (!file.size) { m.error = 'That file is empty.'; renderMetaModal(); return; }
    if (file.size > 1024 * 1024 * 1024) { m.error = 'That video is over 1 GB, which is more than Meta takes. Export a smaller one.'; renderMetaModal(); return; }
    const j = S.job;
    const name = `UGC ${j.creator_name} - ${j.title} - ${m.label}${ext}`.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').slice(-200);
    m.step = 'uploading'; m.progress = 0; m.fileName = name; m.error = null;
    renderMetaModal();
    try {
      let info = null;
      if (typeof window.muReadVideo === 'function') info = await window.muReadVideo(file).catch(() => null);
      const { video, chunk_bytes: chunk } = await api('/meta-upload/videos', { method: 'POST', body: JSON.stringify({ file_name: name, size: file.size, seconds: info && info.seconds, width: info && info.width, height: info && info.height }) });
      S.job = (await call(`/briefs/${j.id}/content/${m.contentId}/meta-upload`, 'POST', { meta_upload_id: video.id })).brief;
      let offset = Number(video.uploaded_bytes) || 0;
      let tries = 0;
      while (offset < file.size) {
        let res = null;
        let body = {};
        try {
          res = await fetch(`/api/meta-upload/videos/${video.id}/data?offset=${offset}`, { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/octet-stream' }, body: file.slice(offset, offset + (chunk || 8 * 1024 * 1024)) });
          body = await res.json().catch(() => ({}));
        } catch (_) { res = null; }
        if (res && res.ok) {
          offset = Number(body.uploaded_bytes); tries = 0;
          m.progress = Math.round((offset / file.size) * 100);
          const bar = document.querySelector('#ugc-modal .ugc-bar span');
          const pct = document.querySelector('#ugc-modal .ugc-meta-up .ugc-muted');
          if (bar) bar.style.width = `${m.progress}%`;
          if (pct) pct.textContent = `${m.progress}% · keep this open until it finishes.`;
          if (body.done) break;
          continue;
        }
        if (res && res.status === 409 && Number.isFinite(Number(body.uploaded_bytes))) offset = Number(body.uploaded_bytes);
        else if (res && res.status >= 400 && res.status < 500) throw new Error(body.error || `the app said no (${res.status})`);
        tries += 1;
        if (tries > 5) throw new Error(body.error || 'the connection keeps dropping');
        await new Promise((r) => setTimeout(r, 1000 * tries));
      }
      if (info && info.thumb) await fetch(`/api/meta-upload/videos/${video.id}/thumb`, { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'image/jpeg' }, body: info.thumb }).catch(() => {});
      if (info && info.url) URL.revokeObjectURL(info.url);
      S.job = (await call(`/briefs/${j.id}`)).brief;
      m.step = 'done';
      renderMetaModal();
      render();
    } catch (err) {
      m.step = 'pick';
      m.error = `The upload stopped: ${String(err.message || 'something went wrong').replace(/\.+$/, '')}. Drop the same file again to carry on from where it got to.`;
      try { S.job = (await call(`/briefs/${j.id}`)).brief; render(); } catch (_) { /* keep the page as it is */ }
      renderMetaModal();
    }
  }

  // ===================== opening things =====================
  async function openJob(id, { quiet = false, keepView = false } = {}) {
    const { brief } = await call(`/briefs/${id}`);
    const same = S.job && S.job.id === brief.id;
    S.job = brief;
    if (!keepView || !(S.view === 'job' || S.view === 'brief')) S.view = 'job';
    if (!same) { S.openForm = null; S.addFor = null; S.recordFor = null; S.editDetails = false; S.results = null; }
    const [creatorRes] = await Promise.all([call(`/creators/${brief.creator_id}`).catch(() => null), loadConcepts()]);
    S.creator = creatorRes ? creatorRes.creator : null;
    if (!quiet) { render(); window.scrollTo({ top: 0 }); }
  }
  async function refreshJob(job) {
    S.job = job;
    render();
  }
  function scrollToId(id) {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  async function openBuilder() {
    S.draft = draftFrom(S.job);
    S.dirty = false; S.ai = null; S.saveState = null;
    S.view = 'brief';
    render();
    window.scrollTo({ top: 0 });
  }
  async function toJobs() {
    S.view = 'jobs'; S.job = null;
    await Promise.all([loadJobs(), loadStatus()]);
    render();
    window.scrollTo({ top: 0 });
  }
  async function refreshAllTracking() {
    const ships = (S.job.shipments || []).filter((s) => s.tracking_number && s.status !== 'cancelled');
    if (!ships.length) { toast('No parcel has a tracking number yet.', true); return; }
    let problem = null;
    for (const s of ships) {
      const r = await call(`/briefs/${S.job.id}/shipments/${s.id}/refresh-tracking`, 'POST', {});
      S.job = r.brief;
      if (!r.ok) problem = r.problem;
    }
    render();
    if (problem) toast(`Couldn't refresh tracking: ${problem}`, true); else toast('Tracking updated.');
  }

  // Each next action, from the overview row or the job page.
  async function doAction(key) {
    const j = S.job;
    if (key === 'chase') openChase();
    else if (key === 'send_gift') await openGift();
    else if (key === 'track_parcel') { scrollToId('ugc-gift'); if (j.state.shipping.tracking_number && S.status.shippit.can_track) await refreshAllTracking(); }
    else if (key === 'review') scrollToId('ugc-content');
    else if (key === 'upload_meta') { const id = j.state.content.meta_to_upload[0]; if (id) openMetaUpload(id); }
    else if (key === 'finish_meta') { if (typeof switchTab === 'function') switchTab('meta-upload'); }
    else if (key === 'usage') { S.editDetails = true; await loadPeople(); render(); scrollToId('ugc-details'); }
    else if (key === 'finish_job') { const p = primaryAction(j); if (p && p.act === 'edit-brief') await openBuilder(); else if (p && p.act === 'edit-creator') await openCreator(j.creator_id); else scrollToId('ugc-gift'); }
    else if (key === 'record_order' || key === 'fix_shipping') scrollToId('ugc-gift');
  }

  // ===================== events =====================
  function bind() {
    if (S.bound) return;
    const el = root();
    if (!el) return;
    S.bound = true;
    el.addEventListener('click', onClick);
    el.addEventListener('submit', onSubmit);
    el.addEventListener('change', onChange);
    el.addEventListener('input', onInput);
    const head = document.getElementById('ugc-head-actions');
    if (head) head.addEventListener('click', onClick);
  }

  function onInput(e) {
    const t = e.target;
    if (t.id === 'ugc-job-search') {
      S.search = t.value; S.page = 1;
      clearTimeout(S.searchTimer);
      S.searchTimer = setTimeout(() => {
        const pos = t.selectionStart;
        render();
        const again = document.getElementById('ugc-job-search');
        if (again) { again.focus(); try { again.setSelectionRange(pos, pos); } catch (_) { /* fine */ } }
      }, 150);
      return;
    }
    if (S.view === 'brief' && S.draft) {
      const d = S.draft;
      if (t.dataset.list) { d.brief[t.dataset.list][Number(t.dataset.i)] = t.value; touched(); return; }
      if (t.dataset.beat !== undefined) {
        const i = Number(t.dataset.beat);
        if (!d.brief.script[i]) d.brief.script[i] = { beat: '', line: '', shot: '' };
        d.brief.script[i][t.dataset.field] = t.value;
        touched();
        return;
      }
      if (t.dataset.note) { d[t.dataset.note] = t.value; touched(); return; }
    }
    if (t.id !== 'ugc-product-q') return;
    clearTimeout(S.searchTimer);
    const q = t.value.trim();
    if (q.length < 2) { renderResults(null); return; }
    S.searchTimer = setTimeout(async () => {
      try {
        const { products } = await call(`/products?q=${encodeURIComponent(q)}`);
        if (document.getElementById('ugc-product-q') && document.getElementById('ugc-product-q').value.trim() === q) renderResults(products);
      } catch (err) { fail(err); }
    }, 250);
  }

  function defaultSize(sizes) {
    const c = S.creator;
    if (!c || !sizes || !sizes.length) return '';
    const waist = sizes.every((s) => /^\d+$/.test(s));
    const want = waist ? c.bottom_waist_size : c.top_size || c.bottom_alpha_size;
    return want && sizes.includes(want) ? want : '';
  }
  function renderResults(list) {
    const el = document.getElementById('ugc-product-results');
    if (!el) return;
    if (!list) { el.innerHTML = ''; return; }
    if (!list.length) { el.innerHTML = '<div class="ugc-muted ugc-result-empty">No products found.</div>'; return; }
    el.innerHTML = list.map((p, i) => `
      <div class="ugc-result">
        ${p.image_url ? `<img src="${esc(p.image_url)}" alt="" loading="lazy">` : '<div class="ugc-noimg"></div>'}
        <div class="ugc-result-text"><strong>${esc(p.product_name)}</strong><div class="ugc-muted">${esc(p.style_code)}${p.colour ? ` · ${esc(p.colour)}` : ''}</div></div>
        ${p.sizes && p.sizes.length
          ? `<select data-size-for="${i}"><option value="">Size…</option>${options(p.sizes, defaultSize(p.sizes))}</select>`
          : `<input type="text" class="ugc-small" data-size-for="${i}" placeholder="Size" maxlength="20">`}
        <button type="button" class="btn btn-primary btn-sm" data-act="product-add" data-i="${i}">Add</button>
      </div>`).join('');
    S.results = list;
  }

  function onChange(e) {
    const t = e.target;
    const act = t.dataset.act;
    if (act === 'toggle-closed') { S.showClosed = t.checked; S.page = 1; run(async () => { await loadJobs(); render(); }); return; }
    if (act === 'owner') { S.owner = t.value; S.page = 1; render(); return; }
    if (act === 'brief-tick' && S.draft) {
      const on = new Set(S.draft.sections);
      if (t.checked) on.add(t.value); else on.delete(t.value);
      S.draft.sections = B.KEYS.filter((k) => on.has(k));
      touched();
      refreshBuilderBits({ editor: true });
      return;
    }
    if (act === 'match') { run(async () => refreshJob((await call(`/briefs/${S.job.id}/content/${t.dataset.id}`, 'PATCH', { deliverable: t.value })).brief)); return; }
    if (act === 'product-size') run(async () => refreshJob((await call(`/briefs/${S.job.id}/products/${t.dataset.id}`, 'PATCH', { size: t.value })).brief));
    if (act === 'product-qty') run(async () => refreshJob((await call(`/briefs/${S.job.id}/products/${t.dataset.id}`, 'PATCH', { quantity: Number(t.value) })).brief));
  }

  function onClick(e) {
    const t = e.target.closest('[data-act]');
    if (!t || t.tagName === 'SELECT' || (t.tagName === 'INPUT' && t.type !== 'button')) return;
    const act = t.dataset.act;
    const id = Number(t.dataset.id);
    if (t.tagName === 'A' && !t.target) e.preventDefault();
    if (t.disabled) return;
    const d = S.draft;
    switch (act) {
      case 'to-jobs':
        if (S.view === 'brief') { run(async () => { if (await leaveBuilder()) await toJobs(); }); break; }
        run(toJobs); break;
      case 'to-creators': S.view = 'creators'; S.job = null; run(async () => { await loadCreators(); render(); }); break;
      case 'to-job': run(() => leaveBuilder('job')); break;
      case 'filter': S.filter = t.dataset.filter; S.page = 1; render(); break;
      case 'clear-filters': S.filter = 'all'; S.search = ''; S.owner = ''; S.page = 1; render(); break;
      case 'page': S.page = Math.max(1, Number(t.dataset.page) || 1); render(); break;
      case 'open-job': run(() => openJob(id)); break;
      case 'row-action':
        e.stopPropagation();
        run(async () => { await openJob(id); await doAction(t.dataset.action); });
        break;
      case 'open-creator':
        if (S.view === 'brief') { run(async () => { if (await leaveBuilder('job')) await openCreator(id); }); break; }
        run(() => openCreator(id)); break;
      case 'new-creator': run(() => openCreator(null)); break;
      case 'edit-creator': run(() => openCreator(S.job.creator_id)); break;
      case 'import-creators': S.modal = { kind: 'import', step: 'input', link: '', text: '', status: 'active', plan: null, error: null }; renderImportModal(); break;
      case 'new-job': run(() => openNewJob(t.dataset.creator)); break;
      // job page
      case 'edit-brief': run(openBuilder); break;
      case 'view-brief': openBriefView(false); break;
      case 'chase': openChase(t.dataset.about); break;
      case 'send-gift': run(openGift); break;
      case 'go-content': scrollToId('ugc-content'); break;
      case 'go-gift': scrollToId('ugc-gift'); break;
      case 'meta-first': { const first0 = S.job.state.content.meta_to_upload[0]; if (first0) openMetaUpload(first0); break; }
      case 'meta-upload': openMetaUpload(id); break;
      case 'refresh-all': run(refreshAllTracking); break;
      case 'complete':
        run(async () => {
          if (!(await confirmDialog('Mark this job complete? It moves out of the list into Show completed, with all its history.', { okLabel: 'Mark complete' }))) return;
          await refreshJob((await call(`/briefs/${S.job.id}`, 'PATCH', { status: 'live' })).brief);
          toast('Job marked complete.');
        });
        break;
      case 'details-edit': run(async () => { await loadPeople(); S.editDetails = true; render(); scrollToId('ugc-details'); }); break;
      case 'details-cancel': S.editDetails = false; render(); break;
      case 'add-for':
        S.addFor = t.dataset.deliverable;
        render();
        scrollToId('ugc-content');
        setTimeout(() => { const u = document.querySelector('#ugc-content input[name=url]'); if (u) u.focus(); }, 250);
        break;
      case 'approve': run(async () => { await refreshJob((await call(`/briefs/${S.job.id}/content/${id}`, 'PATCH', { status: 'approved' })).brief); toast('Approved.'); }); break;
      case 'form': S.openForm = { id, kind: t.dataset.kind }; t.closest('details') && t.closest('details').removeAttribute('open'); render(); break;
      case 'form-close': S.openForm = null; render(); break;
      case 'copy-text': copyText(t.dataset.text); break;
      case 'to-meta-upload': hideModal(); if (typeof switchTab === 'function') switchTab('meta-upload'); break;
      case 'product-add': {
        const p = (S.results || [])[Number(t.dataset.i)];
        const sizeEl = root().querySelector(`[data-size-for="${t.dataset.i}"]`);
        if (!p) break;
        run(async () => refreshJob((await call(`/briefs/${S.job.id}/products`, 'POST', { style_code: p.style_code, product_name: p.product_name, colour: p.colour, size: sizeEl ? sizeEl.value : '', quantity: 1 })).brief));
        break;
      }
      case 'product-remove': run(async () => refreshJob((await call(`/briefs/${S.job.id}/products/${id}`, 'DELETE')).brief)); break;
      case 'ship-record': S.recordFor = S.recordFor === id ? null : id; render(); break;
      case 'ship-am':
        run(async () => {
          const sel = document.querySelector(`select[data-pick-for="${id}"]`);
          const pick = sel ? sel.value : '';
          if (!pick) { toast('Choose whether the warehouse should pick it today (Urgent) or whenever they can (No rush).', true); return; }
          if (!(await confirmDialog(`Create this gift order in ApparelMagic now (${PICK_LABEL[pick]})? It first checks ApparelMagic for an order with this Customer PO, so one raised by hand isn't doubled.`, { okLabel: 'Create order' }))) return;
          await refreshJob((await call(`/briefs/${S.job.id}/shipments/${id}/am-order`, 'POST', { pick_priority: pick })).brief);
        });
        break;
      case 'ship-shippit':
        run(async () => {
          if (!(await confirmDialog('Create this parcel in Shippit now? It lands in New Orders, where the warehouse confirms it and prints the label.', { okLabel: 'Create Shippit order' }))) return;
          await refreshJob((await call(`/briefs/${S.job.id}/shipments/${id}/shippit`, 'POST', {})).brief);
        });
        break;
      case 'ship-track':
        run(async () => {
          const r = await call(`/briefs/${S.job.id}/shipments/${id}/refresh-tracking`, 'POST', {});
          await refreshJob(r.brief);
          if (r.ok) toast('Tracking updated.'); else toast(`Couldn't refresh tracking: ${r.problem}`, true);
        });
        break;
      // brief builder
      case 'brief-save': run(async () => { if (await saveDraft()) toast('Brief saved.'); }); break;
      case 'brief-preview': openBriefView(true); break;
      case 'brief-copy': {
        const text = B.toText(briefModel(S.job, S.view === 'brief' ? d : null));
        if (!text) { toast('Nothing to copy yet: add some hooks, or tick a section that has text.', true); break; }
        copyText(text, 'Brief copied. It isn\'t marked as sent until you press Mark as sent.');
        break;
      }
      case 'brief-sent':
        run(async () => {
          if (S.view === 'brief' && S.dirty && !(await saveDraft())) return;
          await refreshJob((await call(`/briefs/${S.job.id}/brief-sent`, 'POST', {})).brief);
          if (S.view === 'brief') refreshBuilderBits();
          toast('Marked as sent.');
        });
        break;
      case 'brief-mode':
        if (!d) break;
        d.sections = t.dataset.mode === 'full' ? [...B.KEYS] : [...B.HOOKS_ONLY];
        touched();
        refreshBuilderBits({ editor: true });
        break;
      case 'brief-ai': if (d) draftWithAi(); break;
      case 'ai-dismiss': S.ai = null; refreshBuilderBits({ editor: true }); break;
      case 'ai-accept':
        if (d && S.ai && S.ai.suggestion) {
          Object.entries(S.ai.suggestion).forEach(([k, v]) => { d.brief[k] = v.map((x) => (typeof x === 'string' ? x : { beat: x.beat || '', line: x.line || '', shot: x.shot || '' })); });
          d.model = S.ai.model;
          S.ai = null;
          touched();
          refreshBuilderBits({ editor: true });
          toast("Claude's draft is in. Read it, then Save draft.");
        }
        break;
      case 'list-add':
        if (d) { d.brief[t.dataset.list] = [...d.brief[t.dataset.list].filter((x, i, a) => x || i < a.length), '']; if (d.brief[t.dataset.list].length === 1) d.brief[t.dataset.list].push(''); touched(); refreshBuilderBits({ editor: true }); focusLast(`[data-list="${t.dataset.list}"]`); }
        break;
      case 'list-remove':
        if (d) { d.brief[t.dataset.list].splice(Number(t.dataset.i), 1); touched(); refreshBuilderBits({ editor: true }); }
        break;
      case 'beat-add':
        if (d) { if (!d.brief.script.length) d.brief.script.push({ beat: '', line: '', shot: '' }); d.brief.script.push({ beat: '', line: '', shot: '' }); touched(); refreshBuilderBits({ editor: true }); focusLast('[data-field="beat"]'); }
        break;
      case 'beat-remove':
        if (d) { d.brief.script.splice(Number(t.dataset.i), 1); touched(); refreshBuilderBits({ editor: true }); }
        break;
      default:
    }
  }
  function focusLast(sel) {
    const all = document.querySelectorAll(`#ugc-editor ${sel}`);
    if (all.length) all[all.length - 1].focus();
  }

  function onSubmit(e) {
    const form = e.target.closest('form[data-form]');
    if (!form || !root().contains(form)) return;
    e.preventDefault();
    const kind = form.dataset.form;
    const data = formData(form);
    if (kind === 'job-details') {
      data.raw_footage = form.querySelector('[name=raw_footage]').checked;
      run(async () => { const res = await call(`/briefs/${S.job.id}`, 'PATCH', data); S.editDetails = false; await refreshJob(res.brief); toast('Saved.'); });
    } else if (kind === 'content-add') {
      run(async () => { const res = await call(`/briefs/${S.job.id}/content`, 'POST', data); S.addFor = null; await refreshJob(res.brief); toast('Content added.'); });
    } else if (kind === 'content-review') {
      run(async () => { const res = await call(`/briefs/${S.job.id}/content/${form.dataset.id}`, 'PATCH', { status: form.dataset.status, feedback: data.feedback }); S.openForm = null; await refreshJob(res.brief); });
    } else if (kind === 'content-link') {
      run(async () => { const res = await call(`/briefs/${S.job.id}/content/${form.dataset.id}`, 'PATCH', { url: data.url }); S.openForm = null; await refreshJob(res.brief); toast('Link replaced.'); });
    } else if (kind === 'content-ad') {
      run(async () => { const res = await call(`/briefs/${S.job.id}/content/${form.dataset.id}`, 'PATCH', { meta_ad_id: data.meta_ad_id, status: 'sent_to_meta' }); S.openForm = null; await refreshJob(res.brief); });
    } else if (kind === 'ship-record') {
      run(async () => { const res = await call(`/briefs/${S.job.id}/shipments/${form.dataset.id}`, 'PATCH', data); S.recordFor = null; await refreshJob(res.brief); toast('Parcel saved.'); });
    }
  }

  // ---------- modal events ----------
  // Closing a creator form opened from a new job goes back to that job form, as it was; one opened from the gift check goes back to the check.
  function closeModalOrBack() {
    const m = S.modal;
    if (m && m.kind === 'gift' && m.step === 'sending') return; // never closed half way through sending
    if (m && m.kind === 'meta' && m.step === 'uploading') return;
    const draft = m && m.kind === 'creator' && m.thenBrief;
    if (draft) { run(() => openNewJob(draft.creator_id, draft)); return; }
    if (m && m.kind === 'creator' && m.thenGift) { const g = m.thenGift; S.modal = g; g.step = 'loading'; renderGiftModal(); run(checkGift); return; }
    hideModal();
  }

  function onModalChange(e) {
    const t = e.target;
    const sel = t.closest('select[data-job-creator]');
    if (sel && S.modal && S.modal.kind === 'new-job') {
      if (sel.value === 'new') { run(() => addCreatorFromJob(sel.form)); return; }
      S.modal.creatorId = Number(sel.value);
      return;
    }
    if (t.name === 'pick_priority' && S.modal && S.modal.kind === 'gift') { readGiftForm(); document.querySelectorAll('#ugc-modal .ugc-radio').forEach((r) => r.classList.toggle('on', r.querySelector('input').checked)); return; }
    if (t.dataset.act === 'meta-file' && t.files[0]) uploadToMeta(t.files[0]);
  }

  function onModalClick(e) {
    if (e.target.id === 'ugc-modal') { closeModalOrBack(); return; }
    const t = e.target.closest('[data-act]');
    if (!t) return;
    if (t.tagName === 'A' && !t.target) e.preventDefault();
    if (t.disabled) return;
    const act = t.dataset.act;
    const m = S.modal;
    if (act === 'modal-close') closeModalOrBack();
    if (act === 'import-back' && m && m.kind === 'import') { m.step = 'input'; renderImportModal(); }
    if (act === 'import-go' && m && m.kind === 'import') run(runImport);
    if (act === 'open-job') { hideModal(); run(() => openJob(Number(t.dataset.id))); }
    if (act === 'new-job') run(() => openNewJob(t.dataset.creator));
    if (act === 'copy-text') copyText(t.dataset.text);
    if (act === 'to-meta-upload') { hideModal(); if (typeof switchTab === 'function') switchTab('meta-upload'); }
    if (act === 'brief-copy') {
      const text = B.toText(briefModel(S.job, m && m.fromBuilder ? S.draft : null));
      if (!text) toast('Nothing to copy yet: add some hooks, or tick a section that has text.', true);
      else copyText(text, 'Brief copied. It isn\'t marked as sent until you press Mark as sent.');
    }
    if (act === 'brief-sent') {
      run(async () => {
        if (m && m.fromBuilder && S.dirty && !(await saveDraft())) return;
        S.job = (await call(`/briefs/${S.job.id}/brief-sent`, 'POST', {})).brief;
        hideModal();
        render();
        toast('Marked as sent.');
      });
    }
    if (act === 'gift-refresh' && m && m.kind === 'gift') { readGiftForm(); run(checkGift); }
    if (act === 'gift-send' && m && m.kind === 'gift') run(sendGift);
    if (act === 'gift-retry-shippit' && m && m.kind === 'gift') run(retryShippit);
    if (act === 'gift-to-jobs') { hideModal(); run(toJobs); }
    if (act === 'gift-address' && m && m.kind === 'gift') { readGiftForm(); run(() => openCreator(S.job.creator_id, { thenGift: m })); }
    if (act === 'chase-pick' && m && m.kind === 'chase') { m.i = Number(t.dataset.i); m.text = m.opts[m.i].text; renderChaseModal(); }
    if (act === 'chase-copy' && m && m.kind === 'chase') { m.text = document.getElementById('ugc-chase-text').value; copyText(m.text, 'Message copied. Mark it as chased once it\'s sent.'); }
    if (act === 'chase-mark' && m && m.kind === 'chase') {
      run(async () => {
        S.job = (await call(`/briefs/${S.job.id}/chased`, 'POST', { about: m.opts[m.i].about })).brief;
        hideModal();
        render();
        toast('Recorded as chased.');
      });
    }
    if (act === 'creator-delete') {
      const c = m && m.creator;
      if (!c) return;
      run(async () => {
        if (!(await confirmDialog(`Delete ${c.name}? This can't be undone. A creator with jobs can only be archived.`))) return;
        await call(`/creators/${c.id}`, 'DELETE');
        hideModal();
        await Promise.all([loadCreators(), loadStatus()]);
        render();
        toast('Creator deleted.');
      });
    }
  }

  function onModalSubmit(e) {
    const form = e.target.closest('form[data-form]');
    if (!form) return;
    e.preventDefault();
    if (form.dataset.form === 'import-preview') { run(() => previewImport(form)); return; }
    const data = formData(form);
    if (form.dataset.form === 'creator') {
      const m = S.modal;
      const c = m && m.creator;
      const draft = !c && m && m.thenBrief;
      run(async () => {
        const res = c ? await call(`/creators/${c.id}`, 'PATCH', data) : await call('/creators', 'POST', data);
        if (draft) {
          // Back to the new job, with the new creator picked and what was typed there kept.
          await Promise.all([loadCreators(), loadStatus()]);
          if (res.creator.status === 'archived') toast(`${res.creator.name} was added as archived, so can't have a job.`, true);
          else toast(`${res.creator.name} added.`);
          await openNewJob(res.creator.id, { ...draft, creator_id: res.creator.id });
          return;
        }
        if (m.thenGift) {
          S.creator = res.creator;
          const g = m.thenGift;
          S.modal = g; g.step = 'loading'; renderGiftModal();
          S.job = (await call(`/briefs/${S.job.id}`)).brief;
          await checkGift();
          toast('Address saved.');
          return;
        }
        hideModal();
        if (S.view === 'creators') { await Promise.all([loadCreators(), loadStatus()]); }
        if ((S.view === 'job' || S.view === 'brief') && S.job) await openJob(S.job.id, { quiet: true, keepView: true });
        render();
        toast(c ? 'Creator saved.' : `${res.creator.name} added.`);
      });
    } else if (form.dataset.form === 'new-job') {
      if (data.creator_id === 'new') { run(() => addCreatorFromJob(form)); return; }
      data.raw_footage = form.querySelector('[name=raw_footage]').checked;
      run(async () => {
        const { brief } = await call('/briefs', 'POST', data);
        hideModal();
        S.creators = null;
        await openJob(brief.id);
        toast('Job created. Next: build the brief and add the products.');
      });
    }
  }

  // The card message counter in the gift check.
  document.addEventListener('input', (e) => {
    const t = e.target;
    if (t && t.dataset && t.dataset.count) { const el = document.getElementById(t.dataset.count); if (el) el.textContent = `${t.value.length} / 1000`; }
    if (t && t.id === 'ugc-chase-text' && S.modal && S.modal.kind === 'chase') S.modal.text = t.value;
  });
})();
