// UGC page (docs/ugc-module.md): every creator brief, from the brief to Meta. A brief is one ugc_briefs row: its brief, products, gift, content
// and Meta uploads (the code still calls it a "job"; the page says "brief"). Server: src/routes/ugc.js. A brief's progress, flags and next action
// come from the server (lib/ugc/job.js), so the list, its counts and the brief page always agree. The creator-facing brief comes from public/ugcBrief.js: the preview and Copy brief use the same text.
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
    { key: 'all', label: 'All briefs' },
    { key: 'needs_chasing', label: 'Needs chasing', dot: 'red' },
    { key: 'in_transit', label: 'In transit', dot: 'blue' },
    { key: 'due_this_week', label: 'Content due this week' },
    { key: 'ready_for_meta', label: 'Ready for Meta', dot: 'purple' },
  ];
  const PLACEHOLDER = {
    hooks: ['e.g. One tee, two ways I\'d wear it.', 'e.g. Here\'s how this WNDRR tee fits on me.', 'e.g. Wait until you see the back.'],
    dos: 'e.g. Natural light',
    donts: 'e.g. Heavy filters',
    caption_ideas: 'e.g. New WNDRR rotation.',
  };
  // A size the list doesn't have (an imported "S-M") is added to it, so saving the creator never blanks it.
  const sizesWith = (current) => (current && !TOP_SIZES.includes(current) ? [...TOP_SIZES, current] : TOP_SIZES);

  const S = {
    bound: false, view: 'jobs', status: null, jobs: null, jobsAt: null, creators: null,
    filter: 'all', search: '', owner: '', showClosed: false, page: 1,
    job: null, creator: null, people: null, concepts: null,
    draft: null, dirty: false, saveState: null, ai: null, defaults: null, fieldErrors: {}, productSearch: false, copyNote: null,
    fold: { guide: false, refs: false, aiNotes: false }, deleted: null,
    folderEdit: false,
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
  const deliverablesLabel = (j) => `${plural(Number(j.videos_requested) || 1, 'edited video')}${j.raw_footage ? ' + raw footage' : ''}`;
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
  // Copy brief: says when it worked (and that it isn't marked as sent), or why it didn't.
  function copyBrief(text) {
    const note = (msg) => { S.copyNote = msg; const el = document.getElementById('ugc-copy-note'); if (el) el.textContent = msg; };
    if (!navigator.clipboard || !navigator.clipboard.writeText) {
      toast("This browser won't let the page copy. Open the Creator view and copy the text from there.", true);
      return;
    }
    navigator.clipboard.writeText(text).then(() => {
      note(`Copied ${timeOnly(new Date())}`);
      toast("Brief copied. It isn't marked as sent.");
    }, (err) => {
      const blocked = err && (err.name === 'NotAllowedError' || /permission|denied|focus/i.test(err.message || ''));
      toast(`The brief wasn't copied: ${blocked ? 'the browser didn\'t allow it' : 'something went wrong'}. Click into the page and try again, or open the Creator view and copy the text from there.`, true);
    });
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

  async function ugcLoadPage() {
    const el = root();
    if (!el) return;
    bind();
    if (!S.status) el.innerHTML = '<div class="aib-card aib-muted">Loading…</div>';
    try {
      await Promise.all([loadStatus(), S.view === 'creators' ? loadCreators() : loadJobs()]);
      if ((S.view === 'job' || S.view === 'brief') && S.job) await openJob(S.job.id, { quiet: true, keepView: true });
      if (S.view === 'brief' && !S.draft) S.view = S.job ? 'job' : 'jobs';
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
    const inBuilder = S.view === 'brief' && S.draft;
    const inJob = S.view === 'job' && S.job;
    if (header) header.style.display = inBuilder || inJob ? 'none' : '';
    const actions = document.getElementById('ugc-head-actions');
    if (actions) {
      actions.innerHTML = S.view === 'creators'
        ? '<button type="button" class="btn btn-ghost" data-act="to-jobs">← All briefs</button><button type="button" class="btn btn-ghost" data-act="import-creators">Import from a spreadsheet</button><button type="button" class="btn btn-primary" data-act="new-creator">+ Add creator</button>'
        : S.view === 'deleted' ? '<button type="button" class="btn btn-ghost" data-act="to-jobs">← All briefs</button>'
          : '<button type="button" class="btn btn-ghost" data-act="to-creators">Creators</button><button type="button" class="btn btn-primary" data-act="new-brief">+ New brief</button>';
    }
    el.innerHTML = S.view === 'creators' ? renderCreators() : S.view === 'deleted' ? renderDeleted() : inBuilder ? renderBuilder() : inJob ? renderJob() : renderJobs();
  }

  // ===================== overview =====================
  function searchedJobs() {
    const q = S.search.trim().toLowerCase();
    return (S.jobs || []).filter((j) => (S.showClosed || !j.state.closed)
      && (!S.owner || String(j.owner_id) === S.owner)
      && (!q || [j.creator_name, j.label, j.instagram_handle, j.concept].filter(Boolean).join(' ').toLowerCase().includes(q)));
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
        <td><div class="ugc-who"><span class="ugc-avatar">${esc(initials(j.creator_name))}</span><div><strong>${esc(j.creator_name)}</strong><div class="ugc-muted">${esc(j.short_label || j.label || '')}</div></div></div></td>
        <td>${chip(s.stage.label, s.stage.tone)}${s.stage.sub ? `<div class="ugc-sub">${esc(s.stage.sub)}</div>` : ''}</td>
        <td>${nd ? `<div class="${nd.tone === 'red' ? 'ugc-red' : ''}">${esc(nd.label)}</div>${nd.sub ? `<div class="ugc-sub ugc-red">${esc(nd.sub)}</div>` : ''}` : '<span class="ugc-muted">–</span>'}</td>
        <td><div class="ugc-flags">${flags || '<span class="ugc-muted">–</span>'}</div></td>
        <td class="ugc-right"><div class="ugc-rowacts"><button type="button" class="btn btn-sm ${ACTION_PRIMARY.has(act.key) ? 'btn-primary' : 'btn-ghost ugc-btn-outline'}" data-act="row-action" data-id="${j.id}" data-action="${esc(act.key)}">${esc(act.label)}</button>${rowMenu(j)}</div></td>
      </tr>`;
    }).join('');
    const empty = !(S.jobs || []).length
      ? `<div class="aib-card ugc-empty"><strong>No briefs yet.</strong><div>Each brief is one piece of work with one creator: the brief, the gift, the content and the Meta uploads.</div><button type="button" class="btn btn-primary btn-sm" data-act="new-brief">+ New brief</button></div>`
      : !list.length ? `<div class="aib-card ugc-empty"><strong>No briefs match these filters.</strong><button type="button" class="btn btn-ghost btn-sm" data-act="clear-filters">Clear filters</button></div>` : '';
    const modes = [
      st.apparelmagic.mode === 'live' ? 'ApparelMagic orders: live' : 'ApparelMagic orders: by hand',
      st.shippit.mode === 'live' ? `Shippit: live (${st.shippit.environment})` : 'Shippit: by hand',
      st.claude.configured ? 'Claude: ready' : 'Claude: not set up',
    ];
    return `
      <div class="ugc-filters">${filterChips}</div>
      <div class="ugc-controls">
        <label class="ugc-searchbox"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="2"/><path d="M20 20l-3.5-3.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg><input type="search" id="ugc-job-search" placeholder="Search creator or brief…" value="${esc(S.search)}" autocomplete="off"></label>
        <select data-act="owner" aria-label="Owner"><option value="">Owner: Everyone</option>${[...owners].sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) => `<option value="${esc(id)}"${S.owner === id ? ' selected' : ''}>Owner: ${esc(name)}</option>`).join('')}</select>
        <label class="ugc-switch"><input type="checkbox" data-act="toggle-closed"${S.showClosed ? ' checked' : ''}><span></span>Show completed</label>
        ${st.summary && st.summary.deleted_briefs ? `<button type="button" class="ugc-linkbtn ugc-linkbtn-muted" data-act="to-deleted">Deleted briefs (${st.summary.deleted_briefs})</button>` : ''}
      </div>
      ${empty || `<div class="aib-card ugc-table-wrap"><table class="ugc-table ugc-jobs">
        <thead><tr><th>Creator / brief</th><th>Progress</th><th>Next date</th><th>Flags</th><th class="ugc-right">Next action</th></tr></thead>
        <tbody>${rows}</tbody></table>
        <div class="ugc-pager"><span class="ugc-muted">Showing ${shown.length} of ${plural(list.length, 'brief')}</span>
          ${pages > 1 ? `<div class="ugc-pages"><button type="button" class="ugc-page" data-act="page" data-page="${S.page - 1}"${S.page === 1 ? ' disabled' : ''} aria-label="Previous page">‹</button>${Array.from({ length: pages }, (_, i) => `<button type="button" class="ugc-page${S.page === i + 1 ? ' active' : ''}" data-act="page" data-page="${i + 1}">${i + 1}</button>`).join('')}<button type="button" class="ugc-page" data-act="page" data-page="${S.page + 1}"${S.page === pages ? ' disabled' : ''} aria-label="Next page">›</button></div>` : ''}
        </div></div>`}
      <div class="ugc-foot">Dates in Australian time${S.jobsAt ? ` · Last checked ${esc(timeOnly(S.jobsAt))}` : ''} · ${esc(modes.join(' · '))}</div>`;
  }

  // The ⋯ beside a row's next action: Delete brief (recoverable, from Deleted briefs).
  const rowMenu = (j) => `<details class="ugc-menu"><summary class="ugc-dots" data-act="menu" aria-label="More for ${esc(j.creator_name)}'s brief">⋯</summary><div class="ugc-menu-list" data-act="menu"><button type="button" class="ugc-danger" data-act="brief-delete" data-id="${j.id}">Delete brief</button></div></details>`;

  // ===================== deleted briefs =====================
  async function loadDeleted() { S.deleted = (await call('/jobs?deleted=1')).jobs; }
  function renderDeleted() {
    const list = (S.deleted || []).slice().sort((a, b) => String(b.deleted_at).localeCompare(String(a.deleted_at)));
    const rows = list.map((j) => `<tr>
        <td><div class="ugc-who"><span class="ugc-avatar">${esc(initials(j.creator_name))}</span><div><strong>${esc(j.creator_name)}</strong><div class="ugc-muted">${esc(j.short_label || j.label || '')}</div></div></div></td>
        <td>${esc(when(j.deleted_at))}${j.deleted_by_name ? `<div class="ugc-muted">by ${esc(j.deleted_by_name)}</div>` : ''}</td>
        <td class="ugc-right"><button type="button" class="btn btn-sm btn-ghost ugc-btn-outline" data-act="brief-restore" data-id="${j.id}">Restore</button></td>
      </tr>`).join('');
    return `<div class="ugc-deleted-head"><h2 class="ugc-h2">Deleted briefs</h2><span class="ugc-muted">Hidden from the lists and counts, with everything they had. Restore puts a brief back as it was.</span></div>
      ${list.length ? `<div class="aib-card ugc-table-wrap"><table class="ugc-table"><thead><tr><th>Creator / brief</th><th>Deleted</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
        : '<div class="aib-card ugc-empty"><strong>No deleted briefs.</strong></div>'}`;
  }
  // Delete brief, from a row's ⋯, the brief page or the builder: confirms with the creator and the brief's name, and says what isn't cancelled.
  async function deleteBriefFlow(id) {
    const [{ brief: j }, { linked }] = await Promise.all([call(`/briefs/${id}`), call(`/briefs/${id}/linked`)]);
    const ext = [linked.orders ? plural(linked.orders, 'gift order') : '', linked.parcels ? plural(linked.parcels, 'parcel') : '', linked.meta_uploads ? plural(linked.meta_uploads, 'Meta upload') : ''].filter(Boolean);
    const sys = [linked.orders ? 'ApparelMagic' : '', linked.parcels ? 'Shippit' : '', linked.meta_uploads ? 'Meta' : ''].filter(Boolean);
    const systems = sys.length > 1 ? `${sys.slice(0, -1).join(', ')} or ${sys[sys.length - 1]}` : sys[0] || '';
    const extText = ext.length ? `\n\nIt has ${ext.length > 1 ? `${ext.slice(0, -1).join(', ')} and ${ext[ext.length - 1]}` : ext[0]}. Deleting the brief doesn't cancel or delete ${ext.length === 1 && /^1 /.test(ext[0]) ? 'it' : 'them'} in ${systems}.` : '';
    const ok = await confirmDialog(`Delete ${j.creator_name}'s brief “${j.short_label || j.label}”?\n\nIt moves to Deleted briefs, where you can restore it. ${j.creator_name}'s creator profile stays.${extText}`, { okLabel: 'Delete brief' });
    if (!ok) return false;
    await call(`/briefs/${id}/delete`, 'POST', {});
    return true;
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
        <thead><tr><th>Creator</th><th>Socials</th><th>Status</th><th>Sizes</th><th>Location</th><th>Rates</th><th>Briefs</th></tr></thead>
        <tbody>${rows}</tbody></table></div>`
      : '<div class="aib-card ugc-empty"><strong>No UGC creators yet.</strong><div>Add one, or import them from a Google Sheet.</div></div>';
  }

  // ===================== brief page =====================
  const crumbs = (j, last) => `<div class="ugc-crumbs"><a href="#" data-act="to-jobs">UGC</a><span>/</span><a href="#" data-act="open-creator" data-id="${j.creator_id}">${esc(j.creator_name)}</a><span>/</span>${last ? `<a href="#" data-act="to-job">${esc(j.label)}</a><span>/</span><strong>${esc(last)}</strong>` : `<strong>${esc(j.label)}</strong>`}<span class="ugc-today">Today: ${esc(fmtLong(today()))}</span></div>`;

  // The job page's main button, from the job's next action.
  function primaryAction(j) {
    const n = j.state.next_action.key;
    const products = (j.products || []).length;
    if (n === 'chase') return { act: 'chase', label: 'Chase creator' };
    if (n === 'send_gift') return { act: 'send-gift', label: 'Send gift…' };
    if (n === 'review') return { act: 'go-content', label: 'Review content' };
    if (n === 'upload_meta') return { act: 'meta-first', label: 'Upload to Meta' };
    if (n === 'finish_meta') return { act: 'to-meta-upload', label: 'Finish in Meta Upload' };
    if (n === 'complete') return { act: 'complete', label: 'Mark complete' };
    if (n === 'track_parcel') {
      const sh = j.state.shipping;
      if (sh.tracking_number && S.status.shippit.can_track) return { act: 'refresh-all', label: 'Refresh tracking' };
      if (sh.tracking_url) return { href: sh.tracking_url, label: 'Track parcel ↗' };
      return { act: 'go-gift', label: 'Check the parcel' };
    }
    if (n === 'finish_brief') return { act: 'edit-brief', label: 'Continue brief' };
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
    const p = j.deleted_at ? null : primaryAction(j);
    const headFlag = s.flags.find((f) => f.tone === 'red');
    const owner = j.owner_name ? ` · Owner: ${esc(j.owner_name)}` : '';
    return `
      ${crumbs(j)}
      <div class="ugc-jobhead">
        <div class="ugc-jobhead-text">
          <h1>${esc(j.label)} ${headFlag ? chip(headFlag.key === 'content_overdue' ? `Content overdue · ${plural(s.overdue_days, 'day')}` : headFlag.label, 'red') : s.closed ? chip(JOB_LABEL[j.status], j.status === 'live' ? 'green' : 'neutral') : ''}</h1>
          <div class="ugc-meta">${j.instagram_handle ? `@${esc(j.instagram_handle)} · ` : ''}${esc(deliverablesLabel(j))}${owner}</div>
        </div>
        <div class="ugc-head-actions">
          <button type="button" class="btn ugc-btn-strong" data-act="edit-brief">View / edit brief</button>
          ${!p ? '' : p.href ? `<a class="btn btn-primary" href="${esc(p.href)}" target="_blank" rel="noopener">${esc(p.label)}</a>` : `<button type="button" class="btn btn-primary" data-act="${p.act}">${esc(p.label)}</button>`}
          ${j.deleted_at ? '' : rowMenu(j)}
        </div>
      </div>
      ${j.deleted_at ? `<div class="ugc-alert ugc-alert-amber"><span class="ugc-alert-text">This brief was deleted ${esc(when(j.deleted_at))}${j.deleted_by_name ? ` by ${esc(j.deleted_by_name)}` : ''}. It's hidden from the lists until you restore it.</span><button type="button" class="btn btn-sm btn-ghost ugc-btn-outline" data-act="brief-restore" data-id="${j.id}">Restore</button></div>` : ''}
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
      <h3 class="ugc-card-title">Progress</h3>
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

  function renderItem(j, item) {
    const x = item.current;
    if (!x) {
      const due = j.due_date ? (j.state.overdue_days ? ` · was due ${fmtDay(j.due_date)}` : ` · due ${fmtDay(j.due_date)}`) : '';
      return `<div class="ugc-item ugc-item-missing"><div class="ugc-thumb ugc-thumb-empty">${PLAY}</div>
        <div class="ugc-item-main"><div class="ugc-item-title"><strong>${esc(item.label)}</strong> <span class="ugc-muted">— Waiting for creator${esc(due)}</span></div></div>
        <div class="ugc-item-acts">${j.content_folder_url ? `<button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="mark-received" data-deliverable="${esc(item.key)}">Mark received</button><button type="button" class="btn btn-ghost btn-sm" data-act="add-for" data-deliverable="${esc(item.key)}">Add a link</button>` : `<button type="button" class="btn btn-ghost btn-sm" data-act="add-for" data-deliverable="${esc(item.key)}">Add it</button>`}</div></div>`;
    }
    const st = x.status;
    const canMeta = item.for_meta && st === 'approved' && ['none', 'waiting', 'failed', 'file_incomplete'].includes(item.meta.state);
    const open = x.url || j.content_folder_url;
    const acts = [
      open ? `<a class="btn btn-ghost btn-sm ugc-btn-outline" href="${esc(open)}" target="_blank" rel="noopener">${x.url ? 'Open link' : 'Open folder'} ↗</a>` : '',
      st !== 'approved' && st !== 'sent_to_meta' ? `<button type="button" class="btn btn-primary btn-sm" data-act="approve" data-id="${x.id}">Approve</button>` : '',
      st === 'received' || st === 'approved' ? `<button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="form" data-kind="changes" data-id="${x.id}">Request changes</button>` : '',
      canMeta && ['none', 'file_incomplete'].includes(item.meta.state) ? `<button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="meta-upload" data-id="${x.id}">Upload to Meta</button>` : '',
    ].filter(Boolean).join('');
    const more = [
      item.key ? `<button type="button" data-act="add-for" data-deliverable="${esc(item.key)}">Add a new version</button>` : '',
      st !== 'rejected' && st !== 'sent_to_meta' ? `<button type="button" data-act="form" data-kind="reject" data-id="${x.id}">Reject</button>` : '',
      `<button type="button" data-act="form" data-kind="link" data-id="${x.id}">${!x.url ? 'Give it its own link' : x.link_problem_at ? 'Replace the link' : "Link doesn't open"}</button>`,
      item.for_meta && item.meta.state === 'none' && st !== 'sent_to_meta' ? `<button type="button" data-act="form" data-kind="ad" data-id="${x.id}">Record a Meta ad by hand</button>` : '',
    ].filter(Boolean).join('');
    const match = item.unmatched ? `<label class="ugc-match">Match to <select data-act="match" data-id="${x.id}"><option value="">Not matched</option>${j.state.content.items.map((d) => `<option value="${esc(d.key)}">${esc(d.label)}${d.current ? ' (has one)' : ''}</option>`).join('')}</select></label>` : '';
    const earlier = item.earlier && item.earlier.length ? `<details class="ugc-earlier"><summary>${plural(item.earlier.length, 'earlier version')}</summary><ul>${item.earlier.map((e) => `<li>${e.url ? `<a href="${esc(e.url)}" target="_blank" rel="noopener">${esc(e.title || 'Version')}</a>` : esc(e.title || "Version (in the creator's folder)")} · ${esc(when(e.created_at))} · ${esc(CONTENT_LABEL[e.status] || e.status)}${e.feedback ? ` · “${esc(e.feedback)}”` : ''}</li>`).join('')}</ul></details>` : '';
    return `<div class="ugc-item" id="ugc-item-${x.id}">
      <div class="ugc-thumb">${PLAY}</div>
      <div class="ugc-item-main">
        <div class="ugc-item-title"><strong>${esc(item.label)}</strong>${x.title && x.title !== item.label ? ` <span>${esc(x.title)}</span>` : ''}</div>
        <div class="ugc-muted">Received ${esc(fmtDay(isoDay(x.created_at)))}${x.url ? (source(x.url) ? ` · ${esc(source(x.url))}` : '') : " · in the creator's folder"}${item.versions > 1 ? ` · version ${item.versions}` : ''}${x.kind === 'image' ? ' · image' : ''}</div>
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

  // The creator's folder (a Google Drive folder, usually): pasted once for the whole job. Each video and the raw footage is then marked received
  // from it and reviewed on its own. Saving the folder doesn't receive or approve anything.
  function folderHtml(j) {
    const f = j.content_folder_url;
    if (S.folderEdit || !f) {
      return `<form class="ugc-folder ugc-folder-edit" data-form="folder">
        <label class="ux-field ugc-folder-field"><span class="ugc-label">Creator's folder</span><input type="url" name="content_folder_url" value="${esc(f || '')}" placeholder="Paste their Google Drive folder link" maxlength="2000"></label>
        <div class="ugc-actions">${f ? '<button type="button" class="btn btn-ghost btn-sm" data-act="folder-cancel">Cancel</button>' : ''}<button type="submit" class="btn btn-primary btn-sm">Save folder</button></div>
        <div class="ugc-muted ugc-folder-help">Paste it once. Then mark each video and the raw footage received as it lands there: each one is still reviewed on its own.</div></form>`;
    }
    return `<div class="ugc-folder"><span class="ugc-label">Creator's folder</span><a href="${esc(f)}" target="_blank" rel="noopener">Open ${esc(source(f) || 'folder')} ↗</a><button type="button" class="ugc-linkbtn" data-act="folder-edit">Change</button>
      <span class="ugc-muted ugc-folder-help">Mark each one received as it lands, then review it.</span></div>`;
  }

  function renderContent(j) {
    const c = j.state.content;
    const keys = c.items.map((i) => i.key);
    const firstMissing = (c.items.find((i) => !i.current) || {}).key || '';
    const pickKey = S.addFor && keys.includes(S.addFor) ? S.addFor : firstMissing;
    const ready = c.meta_to_upload.length;
    const waiting = c.meta_ready.length - ready;
    const approvedAny = c.items.concat(c.extras).some((i) => i.current && ['approved', 'sent_to_meta'].includes(i.current.status));
    const metaReason = !approvedAny ? 'Approve content first.' : ready ? `${plural(ready, 'approved video')} not on Meta yet.` : waiting ? `${plural(waiting, 'video')} in Meta Upload, waiting to be sent from there.` : 'Everything approved is on its way to Meta, or already there.';
    return `<section class="aib-card ugc-section" id="ugc-content">
      <div class="ugc-card-head"><h3 class="ugc-card-title">Content</h3>${c.total ? `<span class="ugc-muted">${c.received} of ${c.total} received · ${c.approved} approved</span>` : ''}</div>
      ${folderHtml(j)}
      ${j.content_folder_url ? `<details class="ugc-sep-link"${S.addFor ? ' open' : ''}><summary>Got a separate link for one of them?</summary>` : '<div class="ugc-muted ugc-card-help">Or add each video with its own link:</div>'}
      <form class="ugc-add-content" data-form="content-add">
        <input type="text" name="title" placeholder="${S.addFor ? 'New version (title optional)' : 'Title'}" maxlength="255">
        <input type="url" name="url" placeholder="Dropbox, Drive or WeTransfer link" required>
        <select name="deliverable" aria-label="Which deliverable">${c.items.map((i) => `<option value="${esc(i.key)}"${i.key === pickKey ? ' selected' : ''}>${esc(i.label)}${i.current ? ' (new version)' : ''}</option>`).join('')}<option value=""${pickKey ? '' : ' selected'}>Something extra</option></select>
        <select name="kind" aria-label="Content type"><option value="video">Video</option><option value="image">Image</option></select>
        <button type="submit" class="btn btn-primary btn-sm">Add content</button>
      </form>${j.content_folder_url ? '</details>' : ''}
      <div class="ugc-items">${c.items.map((i) => renderItem(j, i)).join('')}</div>
      ${c.extras.length ? `<div class="ugc-label ugc-extras-head">Not matched to a deliverable</div><div class="ugc-items">${c.extras.map((i) => renderItem(j, i)).join('')}</div>` : ''}
      <div class="ugc-meta-bar"><button type="button" class="btn btn-primary btn-sm" data-act="meta-first"${ready ? '' : ' disabled'}>Upload to Meta</button><span class="ugc-muted">${esc(metaReason)} It goes to Meta as a paused draft: nothing goes live.</span></div>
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
      ${locked ? '<div class="ugc-muted ugc-card-help">The gift has been sent, so its products are fixed. A second parcel can be recorded from a new brief.</div>' : `<div class="ugc-search">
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
    const sizes = c ? [c.top_size ? `Top ${c.top_size}` : '', c.bottom_alpha_size ? `Bottom ${c.bottom_alpha_size}` : '', c.bottom_waist_size ? `Waist ${c.bottom_waist_size}` : ''].filter(Boolean).join(' · ') : '';
    const rates = c ? [c.rate_per_video != null ? `UGC video ${money(c.rate_per_video)}` : '', c.reel_rate != null ? `Reel ${money(c.reel_rate)}` : ''].filter(Boolean).join(' · ') : '';
    return `<section class="aib-card ugc-side">
      <div class="ugc-who ugc-who-lg"><span class="ugc-avatar ugc-avatar-lg">${esc(initials(j.creator_name))}</span><h3>${esc(j.creator_name)}</h3></div>
      <dl class="ugc-dl">
        <dt>Sizes</dt><dd>${esc(sizes) || '<span class="ugc-muted">Not recorded</span>'}</dd>
        <dt>Rates</dt><dd>${esc(rates) || '<span class="ugc-muted">None recorded</span>'}</dd>
        ${c && c.rate_notes ? `<dt>Rate notes</dt><dd>${esc(c.rate_notes)}</dd>` : ''}
        ${j.address_ok === false && !j.state.shipping.any ? '<dt>Address</dt><dd><span class="ugc-red">Missing: needed to send the gift</span></dd>' : ''}
      </dl>
      <button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="open-creator" data-id="${j.creator_id}">View creator</button>
    </section>`;
  }

  // The creator-facing brief for a saved brief (the brief page's Brief card and the Creator view). The builder uses draftModel, from what is on screen.
  const deliverablesText = (videos, raw) => `${plural(Number(videos) || 1, 'edited video')}${raw ? ' + raw footage' : ''}`;
  const productView = (p) => ({ name: p.product_name || p.style_code, colour: p.colour, size: p.size, quantity: p.quantity, image: p.image_url || null });
  function jobModel(j) {
    return {
      creatorName: j.creator_name, deliverables: deliverablesText(j.videos_requested, j.raw_footage), due: j.due_date ? fmtDay(j.due_date) : '', raw: Boolean(j.raw_footage),
      brief: j.brief || {}, sections: j.brief_sections, include: j.mention_notes, avoid: j.avoid_notes,
      brandNotes: j.include_brand_notes ? j.brand_notes : '', references: j.include_references ? j.reference_links : [],
      products: (j.products || []).map(productView),
    };
  }
  function draftModel(d) {
    return {
      creatorName: d.creator.name, deliverables: deliverablesText(d.videos, d.raw), due: d.due ? fmtDay(d.due) : '', raw: d.raw,
      brief: d.brief, sections: d.sections, include: d.include, avoid: d.avoid,
      brandNotes: d.includeBrand ? d.brandNotes : '', references: d.includeRefs ? d.refs : [],
      products: d.products.map(productView),
    };
  }

  function renderBriefCard(j) {
    const model = jobModel(j);
    const sum = B.summary(model);
    const empty = B.isEmpty(model);
    return `<section class="aib-card ugc-side">
      <h3 class="ugc-card-title">Brief</h3>
      <div class="ugc-brief-mode"><strong>${esc(sum.name)}</strong></div>
      ${sum.detail ? `<div class="ugc-muted">${esc(sum.detail)}</div>` : ''}
      <div class="ugc-muted ugc-brief-sent">${j.brief_sent_at ? `Sent ${esc(when(j.brief_sent_at))}${j.brief_sent_by_name ? ` by ${esc(j.brief_sent_by_name)}` : ''}` : 'Not sent yet'}</div>
      <div class="ugc-actions ugc-actions-left">
        <button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="edit-brief">${empty ? 'Build the brief' : 'View / edit brief'}</button>
        ${empty ? '' : '<button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="view-brief">Creator view</button>'}
      </div>
    </section>`;
  }

  const conceptLabel = (j) => { const a = B.angleOf(j.angle); return a ? a.label : j.concept ? B.sentenceCase(j.concept) : ''; };
  function renderDetails(j) {
    const st = S.status;
    const angle = conceptLabel(j);
    if (S.editDetails) {
      const people = S.people || [];
      return `<section class="aib-card ugc-side" id="ugc-details">
        <h3 class="ugc-card-title">Brief details</h3>
        <form class="ugc-grid ugc-grid-2" data-form="job-details">
          <label class="ux-field ugc-span2">Name <span class="ux-field-opt">Optional</span><input type="text" name="title" value="${esc(j.title || '')}" maxlength="255" placeholder="Leave empty to use “${esc(j.title ? `${j.creator_name} · month` : j.label)}”"></label>
          <label class="ux-field">Edited videos<input type="number" name="videos_requested" min="1" max="20" value="${esc(j.videos_requested)}"></label>
          <label class="ux-field">Content due<input type="date" name="due_date" value="${esc(isoDay(j.due_date))}"></label>
          <label class="ux-field">Owner<select name="owner_user_id"><option value="">No one</option>${people.map((p) => `<option value="${p.id}"${String(p.id) === String(j.owner_id) ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
          <label class="ux-field">Agreed fee (AUD)<input type="text" name="fee" inputmode="decimal" value="${esc(j.fee == null ? '' : j.fee)}" placeholder="Not set (0 for gift only)"></label>
          <label class="ux-field">Payment<select name="payment_status">${options(st.statuses.payment, j.payment_status, PAYMENT_LABEL)}</select></label>
          <label class="ux-field">Status<select name="status">${options(st.statuses.brief, j.status, JOB_LABEL)}</select></label>
          <div class="ugc-actions ugc-span2"><button type="button" class="btn btn-ghost btn-sm" data-act="details-cancel">Cancel</button><button type="submit" class="btn btn-primary btn-sm">Save details</button></div>
        </form>
      </section>`;
    }
    const fee = j.fee == null ? 'Not set' : Number(j.fee) === 0 ? 'Gift only (no fee)' : `${money(j.fee)} · ${PAYMENT_LABEL[j.payment_status] || j.payment_status}`;
    return `<section class="aib-card ugc-side" id="ugc-details">
      <div class="ugc-card-head"><h3 class="ugc-card-title">Brief details</h3><button type="button" class="btn btn-ghost btn-sm" data-act="details-edit">Edit</button></div>
      <dl class="ugc-dl">
        <dt>Deliverables</dt><dd>${esc(deliverablesText(j.videos_requested, j.raw_footage))}</dd>
        <dt>Content due</dt><dd>${j.due_date ? esc(fmtDay(j.due_date)) : '<span class="ugc-muted">No date</span>'}</dd>
        <dt>Agreed fee</dt><dd>${esc(fee)}</dd>
        ${angle ? `<dt>Angle</dt><dd>${esc(angle)}</dd>` : ''}
        <dt>Owner</dt><dd>${esc(j.owner_name || 'No one')}</dd>
        <dt>Status</dt><dd>${esc(JOB_LABEL[j.status] || j.status)}</dd>
      </dl>
      ${j.status !== 'cancelled' && j.status !== 'live' ? '' : '<div class="ugc-muted">Completed and cancelled briefs keep their history. Cancelling never cancels an order in ApparelMagic or Shippit.</div>'}
    </section>`;
  }

  // ===================== brief builder =====================
  // The builder holds the brief on the page until it is saved: a new brief only exists once Save draft (or Save and continue) is pressed.
  // Everything on it saves in one go (PUT /briefs/:id/builder, or POST /briefs for a new one). Saving never sends the brief, orders, ships or
  // uploads anything. v2.9.4: hooks, "What to include" (stored as mention_notes) and "Things not to mention", with a script and caption ideas only
  // when someone adds them. The angle and the AI instructions are for the team and Claude; the creator sees only what the preview shows.
  const arr = (a) => (Array.isArray(a) ? [...a] : []);
  const textOf = (b) => ({
    hooks: arr(b.hooks), script: (b.script || []).map((x) => ({ beat: x.beat || '', line: x.line || '', shot: x.shot || '' })),
    shots: arr(b.shots), dos: arr(b.dos), donts: arr(b.donts), caption_ideas: arr(b.caption_ideas),
  });
  const filledList = (a) => arr(a).some((x) => (typeof x === 'string' ? x.trim() : x && (String(x.line || '').trim() || String(x.shot || '').trim())));
  const tidy = (a) => arr(a).map((x) => String(x).trim()).filter(Boolean).join('\n');
  const sameList = (a, b) => tidy(a) === tidy(b);
  const hasRate = (c) => Boolean(c) && c.rate_per_video != null && c.rate_per_video !== '';
  const suggestedFee = (c, videos) => (hasRate(c) ? Math.round(Number(c.rate_per_video) * (Number(videos) || 1) * 100) / 100 : null);
  const feeText = (n) => (n == null || n === '' ? '' : String(Number(n)));
  const creatorBits = (c) => ({ id: c.id, name: c.name, instagram_handle: c.instagram_handle || null, rate_per_video: c.rate_per_video, top_size: c.top_size, bottom_alpha_size: c.bottom_alpha_size, bottom_waist_size: c.bottom_waist_size });
  const withKey = (list, key, on) => B.KEYS.filter((k) => (k === key ? on : list.includes(k)));
  const PART = { hooks: 'These hooks are', script: 'This script is', captions: 'These caption ideas are', dos_donts: "These Do's & don'ts are" };

  async function loadDefaults(force) {
    if (S.defaults && !force) return;
    S.defaults = (await call('/brief-defaults')).defaults;
  }
  function resetBuilderState() {
    S.dirty = false; S.ai = null; S.saveState = null; S.fieldErrors = {}; S.productSearch = false; S.copyNote = null;
    S.fold = { guide: false, refs: false, aiNotes: false };
  }

  // A new brief: the WNDRR defaults copied in, hooks and Do's & don'ts shared, raw footage asked for, the fee suggested from their rate.
  // Nothing is saved yet.
  function newDraft(creator, defaults) {
    const fee = suggestedFee(creator, 1);
    return {
      id: null, creator: creatorBits(creator), lockedCreator: '', videos: 1, raw: true, due: '', fee: feeText(fee), feeAuto: fee != null,
      angle: '', concept: '', direction: '',
      brief: textOf({ dos: defaults.dos, donts: defaults.donts }), sections: [...B.DEFAULT_SECTIONS], include: '', avoid: '',
      guidelines: 'defaults', brandNotes: defaults.brand_notes || '', includeBrand: false, showBrand: false,
      refs: arr(defaults.reference_links).map((r) => ({ url: r.url || '', label: r.label || '' })), includeRefs: false,
      showScript: false, showCaptions: false,
      products: [], productsChanged: false, aiDrafted: false, locked: false, model: null, status: 'draft', sentAt: null,
    };
  }

  // A saved brief, as it is. Older briefs keep their own guidelines (guidelines null) and whatever they shared: a part someone switched off with
  // text in it stays unshared, and the editor says so beside it. An empty part that was off is simply on again (there's nothing to expose).
  function draftFrom(j, creator) {
    const shipped = (j.shipments || []).some((s) => s.status !== 'cancelled');
    const styling = B.ANGLES.find((a) => a.concept && String(j.concept || '').toUpperCase() === a.concept);
    const angle = j.angle || (styling ? styling.key : '');
    const brief = textOf(j.brief || {});
    let sections = B.sectionsOf(j.brief_sections, j.brief || {});
    if (!B.hasText(brief, 'hooks')) sections = withKey(sections, 'hooks', true);
    if (!B.hasText(brief, 'dos_donts')) sections = withKey(sections, 'dos_donts', true);
    sections = withKey(sections, 'shots', false);
    return {
      id: j.id, creator: creator && creator.id === j.creator_id ? creatorBits(creator) : { id: j.creator_id, name: j.creator_name, instagram_handle: j.instagram_handle },
      lockedCreator: shipped ? 'a gift has been sent' : (j.content || []).length ? 'content has been received' : '',
      videos: j.videos_requested || 1, raw: Boolean(j.raw_footage), due: isoDay(j.due_date), fee: feeText(j.fee), feeAuto: false,
      angle, concept: angle ? '' : j.concept || '', direction: j.direction || '',
      brief, sections, include: j.mention_notes || '', avoid: j.avoid_notes || '',
      guidelines: j.guidelines_source || null, brandNotes: j.brand_notes || '', includeBrand: Boolean(j.include_brand_notes), showBrand: Boolean(j.include_brand_notes),
      refs: arr(j.reference_links).map((r) => ({ url: r.url || '', label: r.label || '' })), includeRefs: Boolean(j.include_references),
      showScript: sections.includes('script') || B.hasText(brief, 'script'), showCaptions: sections.includes('captions') || B.hasText(brief, 'captions'),
      products: (j.products || []).map((p) => ({ id: p.id, style_code: p.style_code, product_name: p.product_name, colour: p.colour, size: p.size || '', quantity: p.quantity, image_url: p.image_url || null })),
      productsChanged: Boolean(j.products_changed_at), aiDrafted: Boolean(j.brief_generated_at), locked: shipped,
      model: null, status: j.status, sentAt: j.brief_sent_at,
    };
  }

  const fieldErr = (k) => { const m = S.fieldErrors && S.fieldErrors[k]; return m ? `<div class="ugc-field-error" role="alert">${esc(m)}</div>` : ''; };

  // One short line under the fee, only when their rate says something useful.
  function feeHint(d) {
    const s = suggestedFee(d.creator, d.videos);
    const times = Number(d.videos) || 1;
    if (s == null) return d.fee === '' ? 'No rate on file' : '';
    if (d.feeAuto && d.fee !== '') return `From their rate × ${times}`;
    if (d.fee === '' || Number(String(d.fee).replace(/[$,\s]/g, '')) !== s) return `Their rate × ${times}: ${money(s)}`;
    return '';
  }

  const dotsMenu = (label, items) => `<details class="ugc-menu"><summary class="ugc-dots" data-act="menu" aria-label="${esc(label)}">⋯</summary><div class="ugc-menu-list" data-act="menu">${items}</div></details>`;

  function renderAssign() {
    const d = S.draft;
    const c = d.creator;
    const lock = d.lockedCreator;
    const menu = dotsMenu(`More for ${c.name}`, `<button type="button" data-act="b-change-creator"${lock ? ' disabled' : ''}>Change creator</button>${lock ? `<div class="ugc-menu-note">Can't change: ${esc(lock)}. Start a new brief for the other creator.</div>` : ''}`);
    const raw = d.raw ? 'Raw footage included' : `No raw footage${d.sentAt ? '' : ' · <button type="button" class="ugc-linkbtn ugc-linkbtn-sm" data-act="b-raw-on">Request it</button>'}`;
    return `<div class="ugc-assign-who"><span class="ugc-avatar ugc-avatar-lg">${esc(initials(c.name))}</span>
        <div class="ugc-assign-name"><strong>${esc(c.name)}</strong>${c.instagram_handle ? `<span class="ugc-muted">@${esc(c.instagram_handle)}</span>` : ''}</div>
        ${menu}${fieldErr('creator_id')}</div>
      <label class="ugc-stat"><span class="ugc-stat-label">Edited videos</span><input type="number" min="1" max="20" class="ugc-stat-input ugc-stat-num" data-b="videos" value="${esc(d.videos)}"><span class="ugc-stat-note">${raw}</span>${fieldErr('videos_requested')}</label>
      <label class="ugc-stat"><span class="ugc-stat-label">Content due</span><input type="date" class="ugc-stat-input" data-b="due" value="${esc(d.due)}">${fieldErr('due_date')}</label>
      <label class="ugc-stat"><span class="ugc-stat-label">Agreed fee (AUD)</span><span class="ugc-stat-money"><span aria-hidden="true">$</span><input type="text" inputmode="decimal" class="ugc-stat-input" data-b="fee" value="${esc(d.fee)}" placeholder="Not set" aria-label="Agreed fee in AUD"></span><span class="ugc-stat-note" id="ugc-fee-hint">${esc(feeHint(d))}</span>${fieldErr('fee')}</label>`;
  }

  // The UGC angles, then the shared concepts shown in sentence case ("IKEA store try on"). The saved value is the concept's own name.
  function angleSelect(d) {
    const concepts = (S.concepts || []).map((c) => c.name).filter((n) => n && !B.ANGLES.some((a) => a.concept && a.concept === String(n).toUpperCase()));
    if (d.concept && !concepts.includes(d.concept)) concepts.unshift(d.concept);
    const cur = d.angle ? `angle:${d.angle}` : d.concept ? `concept:${d.concept}` : '';
    const opt = (v, label) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(label)}</option>`;
    return `<select data-b="angle" aria-label="Creative angle"><option value="">Choose an angle…</option>
      <optgroup label="UGC angles">${B.ANGLES.map((a) => opt(`angle:${a.key}`, a.label)).join('')}</optgroup>
      ${concepts.length ? `<optgroup label="Other concepts">${concepts.map((n) => opt(`concept:${n}`, B.sentenceCase(n))).join('')}</optgroup>` : ''}</select>`;
  }

  function listEditor(key, items, opts = {}) {
    const rows = items.length ? items : [''];
    const ph = (i) => (Array.isArray(PLACEHOLDER[key]) ? PLACEHOLDER[key][i] || PLACEHOLDER[key][0] : PLACEHOLDER[key]) || '';
    return `<div class="ugc-listed">${rows.map((v, i) => `<div class="ugc-listrow"><input type="text" data-list="${key}" data-i="${i}" value="${esc(v)}" placeholder="${esc(ph(i))}" maxlength="400" aria-label="${esc(opts.label || key)} ${i + 1}"><button type="button" class="ugc-x" data-act="list-remove" data-list="${key}" data-i="${i}" aria-label="Remove ${esc((opts.label || key).toLowerCase())} ${i + 1}">×</button></div>`).join('')}
      <button type="button" class="ugc-addline" data-act="list-add" data-list="${key}">+ ${esc(opts.add || 'Add')}</button></div>`;
  }

  // An older brief's part that was switched off but still has text: kept, not shared, and said so here.
  function offNote(key) {
    const d = S.draft;
    if (d.sections.includes(key) || !B.hasText(d.brief, key)) return '';
    return `<div class="ugc-offnote">${esc(PART[key])} not shared with the creator: switched off in an earlier version of this brief. <button type="button" class="ugc-linkbtn ugc-linkbtn-sm" data-act="b-share" data-key="${key}">Share with the creator</button></div>`;
  }
  // Shots are no longer part of a brief. An older brief's shots are kept, never shown to the creator, and can be moved into What to include.
  function shotsNote() {
    const d = S.draft;
    const n = arr(d.brief.shots).filter((x) => String(x).trim()).length + d.brief.script.filter((x) => String(x.shot || '').trim()).length;
    if (!n) return '';
    return `<div class="ugc-offnote">This brief has ${esc(plural(n, 'shot'))} from an earlier version. Shots are no longer part of a brief, so ${n === 1 ? "it isn't" : "they aren't"} shown to the creator. <button type="button" class="ugc-linkbtn ugc-linkbtn-sm" data-act="b-shots-move">Move to What to include</button></div>`;
  }

  function scriptEditor() {
    const d = S.draft;
    const steps = d.brief.script.length ? d.brief.script : [{ beat: '', line: '', shot: '' }];
    const ph = [['Open', 'Hold the tee up to camera.'], ['Try on', 'Front, back, then your outfit.'], ['Close', 'Show your favourite detail.']];
    return `<div class="ugc-f" data-part="script">
      <div class="ugc-f-row"><span class="ugc-f-label">Script</span><button type="button" class="ugc-quiet" data-act="b-remove-part" data-key="script">Remove script</button></div>
      <span class="ugc-f-help">Step by step, loosely: they say it in their own words.</span>${offNote('script')}
      <div class="ugc-listed">${steps.map((x, i) => `<div class="ugc-listrow ugc-steprow"><span class="ugc-num">${i + 1}.</span><input type="text" class="ugc-step-name" data-beat="${i}" data-field="beat" value="${esc(x.beat)}" placeholder="${esc((ph[i] || ph[2])[0])}" maxlength="40" aria-label="Step ${i + 1} name (optional)"><input type="text" data-beat="${i}" data-field="line" value="${esc(x.line)}" placeholder="${esc((ph[i] || ph[2])[1])}" maxlength="400" aria-label="Step ${i + 1}: what they do or say"><button type="button" class="ugc-x" data-act="beat-remove" data-i="${i}" aria-label="Remove step ${i + 1}">×</button></div>`).join('')}
        <button type="button" class="ugc-addline" data-act="beat-add">+ Add step</button></div></div>`;
  }
  function captionsEditor() {
    return `<div class="ugc-f" data-part="captions">
      <div class="ugc-f-row"><span class="ugc-f-label">Caption ideas</span><button type="button" class="ugc-quiet" data-act="b-remove-part" data-key="captions">Remove</button></div>
      ${offNote('captions')}${listEditor('caption_ideas', S.draft.brief.caption_ideas, { add: 'Add caption', label: 'Caption' })}</div>`;
  }
  function brandEditor() {
    const d = S.draft;
    return `<div class="ugc-f" data-part="brand">
      <div class="ugc-f-row"><span class="ugc-f-label">Brand notes</span><label class="ugc-check"><input type="checkbox" data-b="includeBrand"${d.includeBrand ? ' checked' : ''}> Share with the creator</label></div>
      <textarea data-b="brandNotes" rows="4" maxlength="4000" aria-label="Brand notes">${esc(d.brandNotes)}</textarea>${fieldErr('brand_notes')}</div>`;
  }

  const SUGGESTION_LABEL = { hooks: 'Hooks', include: 'What to include', script: 'Script', caption_ideas: 'Caption ideas' };
  function suggestionHtml(k, v) {
    if (k === 'script') return `<ol class="ugc-plain-ol">${v.map((x) => `<li>${x.beat ? `<strong>${esc(x.beat)}:</strong> ` : ''}${esc(x.line)}</li>`).join('')}</ol>`;
    return `<ul class="ugc-plain">${v.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`;
  }
  function renderAiPanel() {
    const a = S.ai;
    if (!a) return '';
    if (a.busy) return '<div class="ugc-ai ugc-ai-busy" role="status">Claude is drafting…</div>';
    if (a.error) return `<div class="ugc-ai ugc-ai-error" role="alert"><div>${esc(a.error)}</div><div class="ugc-actions ugc-actions-left"><button type="button" class="btn btn-ghost btn-sm" data-act="ai-dismiss">Dismiss</button><button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="brief-ai">Try again</button></div></div>`;
    const keys = Object.keys(a.suggestion || {});
    if (!keys.length) return '';
    const parts = keys.map((k) => `<div class="ugc-ai-sec"><div class="ugc-ai-sec-head"><strong>${esc(SUGGESTION_LABEL[k] || k)}</strong>
        <span class="ugc-ai-acts"><button type="button" class="ugc-linkbtn ugc-linkbtn-sm" data-act="ai-use" data-key="${esc(k)}" data-mode="add">Add to mine</button><button type="button" class="ugc-linkbtn ugc-linkbtn-sm" data-act="ai-use" data-key="${esc(k)}" data-mode="replace">Replace mine</button></span></div>
        ${suggestionHtml(k, a.suggestion[k])}</div>`).join('');
    return `<div class="ugc-ai"><div class="ugc-ai-head"><strong>✦ Suggestions</strong><span class="ugc-muted">${a.filled && a.filled.length ? 'Empty parts were filled in. ' : ''}Your text hasn't changed.</span></div>
      ${parts}
      <div class="ugc-actions ugc-actions-left"><button type="button" class="btn btn-ghost btn-sm" data-act="ai-dismiss">Discard</button></div></div>`;
  }

  function renderEditor() {
    const d = S.draft;
    const aiReady = S.status.claude.configured;
    const more = [d.showCaptions ? '' : '<button type="button" data-act="b-add-captions">Caption ideas</button>', d.showBrand ? '' : '<button type="button" data-act="b-add-brand">Brand notes</button>'].join('');
    return `
      <div class="ugc-ed-head"><h2 class="ugc-h2">Your brief</h2>
        <button type="button" class="btn btn-sm ugc-btn-soft" data-act="brief-ai"${aiReady ? '' : ' disabled title="Claude is not set up on this server (ANTHROPIC_API_KEY)"'}${S.ai && S.ai.busy ? ' disabled' : ''}>✦ Draft with AI</button></div>
      ${d.productsChanged ? '<div class="ugc-caution ugc-prod-changed"><span>The products changed after Claude\'s draft. Check the brief still fits them.</span><button type="button" class="btn btn-ghost btn-sm" data-act="b-products-ok">Checked</button></div>' : ''}
      ${renderAiPanel()}
      <label class="ugc-f"><span class="ugc-f-label">Creative angle</span>${angleSelect(d)}${fieldErr('angle')}</label>
      <div class="ugc-f" data-part="hooks"><span class="ugc-f-label">Hooks</span><span class="ugc-f-help">A couple of opening lines.</span>${offNote('hooks')}${listEditor('hooks', d.brief.hooks, { add: 'Add hook', label: 'Hook' })}</div>
      <label class="ugc-f"><span class="ugc-f-label">What to include</span><textarea data-note="include" rows="3" maxlength="4000" placeholder="One point per line, e.g. Show the fit from the front and back.">${esc(d.include)}</textarea>${fieldErr('mention_notes')}</label>
      <label class="ugc-f"><span class="ugc-f-label">Things not to mention</span><textarea data-note="avoid" rows="1" maxlength="4000" placeholder="e.g. No prices or discount codes.">${esc(d.avoid)}</textarea>${fieldErr('avoid_notes')}</label>
      ${d.showScript ? scriptEditor() : ''}
      ${d.showCaptions ? captionsEditor() : ''}
      ${d.showBrand ? brandEditor() : ''}
      ${shotsNote()}
      <div class="ugc-ed-adds">
        ${d.showScript ? '' : '<button type="button" class="btn btn-sm ugc-btn-outline ugc-btn-add" data-act="b-add-script">+ Add a script</button>'}
        ${more ? `<details class="ugc-menu ugc-more"><summary class="ugc-quiet" data-act="menu">Add more detail</summary><div class="ugc-menu-list ugc-menu-left" data-act="menu">${more}</div></details>` : ''}
      </div>
      <details class="ugc-aiinst"${S.fold.aiNotes || d.direction.trim() ? ' open' : ''}><summary data-act="b-fold" data-fold="aiNotes"><span class="ugc-f-label">AI instructions</span><span class="ugc-muted">Not shared with the creator</span></summary>
        <textarea data-b="direction" rows="2" maxlength="4000" placeholder="For Claude only: the feeling, the moment, the must-show detail." aria-label="AI instructions">${esc(d.direction)}</textarea>${fieldErr('direction')}</details>`;
  }

  // The Do's & don'ts: one compact row, opened with Edit. The preview and Copy brief always include them, open or not.
  function guideSummary(d) {
    const has = filledList(d.brief.dos) || filledList(d.brief.donts);
    if (has && !d.sections.includes('dos_donts')) return 'Not shared';
    if (!has) return 'None added';
    return d.guidelines === 'defaults' ? 'WNDRR guidelines included' : d.guidelines === 'edited' ? 'Edited for this brief' : "This brief's own guidelines";
  }
  function renderGuideCard() {
    const d = S.draft;
    const open = S.fold.guide;
    return `<div class="ugc-fold-row" data-act="b-fold" data-fold="guide" role="button" tabindex="0" aria-expanded="${open}"><strong>Do's & don'ts</strong><span class="ugc-muted" id="ugc-guide-sum">${esc(guideSummary(d))}</span>
        <span class="ugc-fold-acts"><button type="button" class="ugc-linkbtn ugc-linkbtn-plain" data-act="b-fold" data-fold="guide">${open ? 'Done' : 'Edit'}</button><span class="ugc-chev${open ? ' open' : ''}" aria-hidden="true"></span></span></div>
      ${open ? `<div class="ugc-fold-body">${offNote('dos_donts')}
        <div class="ugc-two ugc-guide-boxes">
          <label class="ux-field"><span class="ugc-sublabel">Do</span><textarea data-guide="dos" rows="6" placeholder="One per line">${esc(d.brief.dos.join('\n'))}</textarea></label>
          <label class="ux-field"><span class="ugc-sublabel">Don't</span><textarea data-guide="donts" rows="6" placeholder="One per line">${esc(d.brief.donts.join('\n'))}</textarea></label>
        </div>
        <div class="ugc-guide-acts"><span class="ugc-muted">Changes here apply to this brief only.</span><button type="button" class="ugc-linkbtn ugc-linkbtn-sm" data-act="b-guide-reset">${d.guidelines ? 'Reset to defaults' : 'Fill from WNDRR defaults'}</button><button type="button" class="ugc-linkbtn ugc-linkbtn-sm" data-act="b-guide-defaults">Edit default guidelines</button></div>
      </div>` : ''}`;
  }

  function refsSummary(d) {
    const n = d.refs.filter((r) => r.url.trim()).length;
    if (!n) return 'No links added';
    return `${plural(n, 'link')} · ${d.includeRefs ? 'shared' : 'not shared'}`;
  }
  function renderRefsCard() {
    const d = S.draft;
    const open = S.fold.refs;
    const refs = d.refs.length ? d.refs : [{ url: '', label: '' }];
    return `<div class="ugc-fold-row" data-act="b-fold" data-fold="refs" role="button" tabindex="0" aria-expanded="${open}"><strong>Reference examples</strong><span class="ugc-muted" id="ugc-refs-sum">${esc(refsSummary(d))}</span>
        <span class="ugc-fold-acts"><button type="button" class="ugc-linkbtn ugc-linkbtn-plain" data-act="b-ref-add">+ Add</button><span class="ugc-chev${open ? ' open' : ''}" aria-hidden="true"></span></span></div>
      ${open ? `<div class="ugc-fold-body">
        <div class="ugc-listed">${refs.map((r, i) => `<div class="ugc-listrow ugc-refrow"><input type="url" data-ref="${i}" data-field="url" value="${esc(r.url)}" placeholder="https://…" aria-label="Reference ${i + 1} link"><input type="text" data-ref="${i}" data-field="label" value="${esc(r.label)}" placeholder="Label (optional)" maxlength="80" aria-label="Reference ${i + 1} label"><button type="button" class="ugc-x" data-act="b-ref-remove" data-i="${i}" aria-label="Remove reference ${i + 1}">×</button></div>`).join('')}
          <button type="button" class="ugc-addline" data-act="b-ref-add">+ Add link</button></div>${fieldErr('reference_links')}
        <label class="ugc-check"><input type="checkbox" data-b="includeRefs"${d.includeRefs ? ' checked' : ''}> Share these with the creator</label>
      </div>` : ''}`;
  }

  function blocksHtml(blocks) {
    return blocks.map((bl) => {
      let body;
      if (bl.kind === 'steps') body = `<ol class="ugc-cv-steps">${bl.items.map((x) => `<li>${x.beat ? `<strong>${esc(x.beat)}:</strong> ` : ''}${esc(x.line)}</li>`).join('')}</ol>`;
      else if (bl.kind === 'guidelines') {
        const col = (tone, label, items) => (items.length ? `<div class="ugc-cv-dd-col"><span class="ugc-pill ugc-pill-${tone}">${label}</span><ul>${items.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div>` : '');
        body = `<div class="ugc-cv-dd">${col('green', 'Do', bl.dos)}${col('red', "Don't", bl.donts)}</div>`;
      } else if (bl.kind === 'lines') body = bl.items.map((t) => `<p>${esc(t)}</p>`).join('');
      else if (bl.kind === 'links') body = `<ul>${bl.items.map((r) => `<li>${r.label ? `${esc(r.label)}: ` : ''}<a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.url)}</a></li>`).join('')}</ul>`;
      else if (bl.kind === 'products') body = `<div class="ugc-cv-prods">${bl.items.map((p) => `<div class="ugc-cv-prod">${p.image ? `<img src="${esc(p.image)}" alt="" loading="lazy">` : '<div class="ugc-noimg"></div>'}<span>${esc(p.text)}</span></div>`).join('')}</div>`;
      else body = `<ul>${bl.items.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`;
      return `<div class="ugc-cv-block ugc-cv-${bl.key}"><h4>${esc(bl.label)}</h4>${body}</div>`;
    }).join('');
  }

  // The creator's brief, as it will read and in the order it is copied.
  function cvBody(model) {
    const { head, blocks, foot } = B.build(model);
    const [brand, title, ...lines] = head;
    const empty = B.isEmpty(model);
    return `<div class="ugc-cv-brand">${esc(brand)}</div>
      <h3 class="ugc-cv-title">${esc(title)}</h3>
      ${lines.map((l) => `<div class="ugc-cv-meta">${esc(l)}</div>`).join('')}
      <div class="ugc-creator-blocks">${empty ? `<div class="ugc-muted ugc-cv-empty">Nothing to share yet. Add some hooks or points to include.</div>${blocksHtml(blocks.filter((bl) => bl.key === 'products'))}` : blocksHtml(blocks)}</div>
      ${!empty && foot.length ? `<div class="ugc-cv-foot">${foot.map((l) => `<p>${esc(l)}</p>`).join('')}</div>` : ''}`;
  }

  function previewHtml() {
    const d = S.draft;
    const model = draftModel(d);
    const empty = B.isEmpty(model);
    const sendable = B.hasSpecifics(model);
    return `<div class="ugc-cv-top"><h2 class="ugc-h2">Creator preview</h2><span class="ugc-muted">What ${esc(first(d.creator.name))} sees</span></div>
      <div class="ugc-cv-paper">${cvBody(model)}</div>
      <div class="ugc-actions ugc-actions-left ugc-cv-acts">
        <button type="button" class="btn btn-sm ugc-btn-grey" data-act="brief-copy"${empty ? ' disabled' : ''}>⧉ Copy brief</button>
        ${d.id ? `<button type="button" class="btn btn-ghost btn-sm" data-act="brief-sent"${sendable ? '' : ' disabled title="Add some hooks or points to include first"'}>${d.sentAt ? 'Mark as sent again' : 'Mark as sent'}</button>` : ''}
        <span class="ugc-muted" id="ugc-copy-note" role="status">${esc(S.copyNote || '')}</span>
      </div>`;
  }

  function renderBuilderProducts() {
    const d = S.draft;
    const rows = d.products.map((p, i) => `<tr>
        <td><div class="ugc-prod">${p.image_url ? `<img src="${esc(p.image_url)}" alt="" loading="lazy">` : '<div class="ugc-noimg"></div>'}<div><strong>${esc(p.product_name || p.style_code)}</strong><div class="ugc-muted">${esc(p.style_code)}</div></div></div></td>
        <td>${esc(p.colour || '–')}</td>
        <td>${d.locked ? esc(p.size || '') : p.sizes && p.sizes.length ? `<select data-bp="${i}" data-field="size" aria-label="Size"><option value="">Size…</option>${options(p.sizes.includes(p.size) || !p.size ? p.sizes : [...p.sizes, p.size], p.size)}</select>` : `<input type="text" class="ugc-small" data-bp="${i}" data-field="size" value="${esc(p.size || '')}" maxlength="20" placeholder="Size" aria-label="Size">`}</td>
        <td>${d.locked ? esc(p.quantity) : `<input type="number" class="ugc-small" min="1" max="10" data-bp="${i}" data-field="quantity" value="${esc(p.quantity)}" aria-label="Quantity">`}</td>
        <td class="ugc-right">${d.locked ? '' : `<button type="button" class="btn btn-ghost btn-sm" data-act="b-product-remove" data-i="${i}">Remove</button>`}</td>
      </tr>`).join('');
    return `<div class="ugc-card-head"><h2 class="ugc-h2">Products</h2>
        ${d.locked ? '' : '<button type="button" class="ugc-linkbtn ugc-linkbtn-plain" data-act="b-product-search">+ Add product</button>'}</div>
      ${d.products.length ? `<table class="ugc-table ugc-table-tight"><thead><tr><th>Product</th><th>Colour</th><th>Size</th><th>Qty</th><th></th></tr></thead><tbody>${rows}</tbody></table>` : '<div class="ugc-muted ugc-bprod-empty">No products added yet.</div>'}
      ${d.locked ? '<div class="ugc-muted ugc-card-help">The gift has been sent, so the products can\'t change.</div>' : S.productSearch ? '<div class="ugc-search"><input type="search" id="ugc-product-q" placeholder="Search a product by name or style code…" autocomplete="off" aria-label="Search products"><div id="ugc-product-results" class="ugc-results"></div></div>' : ''}
      ${fieldErr('products')}`;
  }

  // Saved or unsaved, shown once (top right).
  function saveStateHtml() {
    const s = S.saveState;
    if (s && s.saving) return '<span class="ugc-muted">Saving…</span>';
    if (s && s.error) return '<span class="ugc-red">Not saved</span>';
    if (S.dirty) return '<span class="ugc-muted">Unsaved changes</span>';
    if (s && s.at) return `<span class="ugc-muted">Saved ${esc(timeOnly(s.at))}</span>`;
    return S.draft && !S.draft.id ? '<span class="ugc-muted">Not saved yet</span>' : '';
  }

  function bbarHtml() {
    const general = S.fieldErrors && S.fieldErrors._;
    const busy = S.saveState && S.saveState.saving;
    return `<div class="ugc-bbar-text"><strong>Next: products & delivery</strong>${general ? `<div class="ugc-field-error" role="alert">${esc(general)}</div>` : ''}</div>
      <div class="ugc-bbar-acts">
        <button type="button" class="btn ugc-btn-grey" data-act="brief-save"${busy ? ' disabled' : ''}>Save draft</button>
        <button type="button" class="btn ugc-btn-black" data-act="brief-continue"${busy ? ' disabled' : ''}>Save and continue →</button></div>`;
  }

  function renderBuilder() {
    const d = S.draft;
    const j = S.job;
    const saved = Boolean(d.id && j);
    const status = !d.id ? chip('Draft') : d.sentAt ? chip(`Sent ${fmtDay(isoDay(d.sentAt))}`, 'green') : chip(JOB_LABEL[d.status] || 'Draft', d.status === 'draft' ? 'neutral' : 'blue');
    return `
      <div class="ugc-bhead">
        <div><div class="ugc-crumbs"><a href="#" data-act="to-jobs">UGC</a><span>/</span><a href="#" data-act="open-creator" data-id="${d.creator.id}">${esc(d.creator.name)}</a>${saved && !j.is_draft ? `<span>/</span><a href="#" data-act="to-job">${esc(j.short_label || j.label)}</a>` : ''}</div>
          <h1>Build the brief ${status}</h1></div>
        <div class="ugc-head-actions"><span class="ugc-save-state">${saveStateHtml()}</span>${saved ? dotsMenu('Brief actions', `<button type="button" class="ugc-danger" data-act="brief-delete" data-id="${d.id}">Delete brief</button>`) : ''}</div>
      </div>
      <section class="aib-card ugc-assign" id="ugc-assign" aria-label="Creator and assignment">${renderAssign()}</section>
      <div class="ugc-builder">
        <div class="ugc-builder-main">
          <section class="aib-card ugc-editor" id="ugc-editor" aria-label="Your brief">${renderEditor()}</section>
          <section class="aib-card ugc-fold" id="ugc-guide" aria-label="Do's and don'ts">${renderGuideCard()}</section>
          <section class="aib-card ugc-fold" id="ugc-refs" aria-label="Reference examples">${renderRefsCard()}</section>
          <section class="aib-card ugc-bproducts" id="ugc-bproducts" aria-label="Products">${renderBuilderProducts()}</section>
        </div>
        <section class="aib-card ugc-creator-view" id="ugc-preview-pane" aria-label="Creator preview">${previewHtml()}</section>
      </div>
      <div class="ugc-bbar" id="ugc-bbar">${bbarHtml()}</div>`;
  }

  function refreshBuilderBits({ editor = false, assign = false, products = false } = {}) {
    if (S.view !== 'brief' || !S.draft) return;
    const set = (id, html) => { const el = document.getElementById(id); if (el) el.innerHTML = html; };
    if (editor) { set('ugc-editor', renderEditor()); set('ugc-guide', renderGuideCard()); set('ugc-refs', renderRefsCard()); }
    if (assign) set('ugc-assign', renderAssign());
    if (products) set('ugc-bproducts', renderBuilderProducts());
    set('ugc-preview-pane', previewHtml());
    set('ugc-bbar', bbarHtml());
    document.querySelectorAll('#ugc-root .ugc-save-state').forEach((el) => { el.innerHTML = saveStateHtml(); });
    const hint = document.getElementById('ugc-fee-hint');
    if (hint) hint.textContent = feeHint(S.draft);
    const gs = document.getElementById('ugc-guide-sum');
    if (gs) gs.textContent = guideSummary(S.draft);
    const rs = document.getElementById('ugc-refs-sum');
    if (rs) rs.textContent = refsSummary(S.draft);
  }
  function touched() {
    S.dirty = true;
    if (S.saveState && !S.saveState.saving) S.saveState = null;
    S.copyNote = null;
    refreshBuilderBits();
  }
  function productsTouched() {
    if (S.draft.aiDrafted) S.draft.productsChanged = true;
    touched();
    refreshBuilderBits({ editor: true, products: true });
  }

  // Checks what can be checked here, so a mistake shows beside its field before anything is sent.
  function checkDraft(d) {
    const errs = {};
    const v = Number(d.videos);
    if (!Number.isInteger(v) || v < 1 || v > 20) errs.videos_requested = 'Between 1 and 20 edited videos.';
    const fee = String(d.fee).replace(/[$,\s]/g, '');
    if (fee !== '' && (!Number.isFinite(Number(fee)) || Number(fee) < 0)) errs.fee = "Type the fee as a number, like 250, or 0 for gift only. Leave it empty if it isn't agreed yet.";
    d.refs.forEach((r) => {
      const url = r.url.trim();
      if (!url && r.label.trim()) errs.reference_links = 'Each reference needs a link.';
      else if (url && !/^https?:\/\/\S+$/i.test(url)) errs.reference_links = 'Reference links start with https://';
    });
    if (errs.reference_links) S.fold.refs = true;
    return errs;
  }

  function builderPayload(d) {
    const a = B.angleOf(d.angle);
    return {
      creator_id: d.creator.id, videos_requested: Number(d.videos), raw_footage: d.raw, due_date: d.due || null, fee: String(d.fee).replace(/[$,\s]/g, ''),
      angle: d.angle || null, concept: a ? a.concept || null : d.concept || null, direction: d.direction,
      brief: d.brief, sections: d.sections, mention_notes: d.include, avoid_notes: d.avoid, guidelines_source: d.guidelines,
      brand_notes: d.brandNotes, include_brand_notes: d.includeBrand, include_references: d.includeRefs,
      reference_links: d.refs.filter((r) => r.url.trim() || r.label.trim()).map((r) => ({ url: r.url.trim(), label: r.label.trim() })),
      products: d.products.map((p) => ({ id: p.id || undefined, style_code: p.style_code, product_name: p.product_name, colour: p.colour, size: p.size, quantity: Number(p.quantity) || 1, image_url: p.image_url || undefined })),
      products_changed: d.productsChanged, model: d.model || undefined,
    };
  }

  // Save draft and Save and continue. On a problem nothing on the page changes: the message sits beside the field, or above the buttons.
  async function saveBrief() {
    const d = S.draft;
    const errs = checkDraft(d);
    if (Object.keys(errs).length) {
      S.fieldErrors = errs;
      S.saveState = { error: true };
      refreshBuilderBits({ editor: true, assign: true, products: true });
      const el = document.querySelector('#ugc-root .ugc-field-error');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return false;
    }
    S.fieldErrors = {};
    S.saveState = { saving: true };
    refreshBuilderBits();
    try {
      const res = d.id ? await call(`/briefs/${d.id}/builder`, 'PUT', builderPayload(d)) : await call('/briefs', 'POST', builderPayload(d));
      const sizes = new Map(d.products.filter((p) => p.sizes).map((p) => [p.style_code, p.sizes]));
      const keep = { showScript: d.showScript, showCaptions: d.showCaptions, showBrand: d.showBrand };
      S.job = res.brief;
      S.draft = draftFrom(res.brief, d.creator);
      S.draft.showScript = S.draft.showScript || keep.showScript;
      S.draft.showCaptions = S.draft.showCaptions || keep.showCaptions;
      S.draft.showBrand = S.draft.showBrand || keep.showBrand;
      S.draft.products.forEach((p) => { if (sizes.has(p.style_code)) p.sizes = sizes.get(p.style_code); });
      S.dirty = false;
      S.saveState = { at: new Date() };
      render();
      return true;
    } catch (err) {
      const field = err.data && err.data.field;
      S.fieldErrors = { [field || '_']: err.message || 'Something went wrong.' };
      S.saveState = { error: true };
      refreshBuilderBits({ editor: true, assign: true, products: true });
      toast(`The brief wasn't saved: ${err.message || 'something went wrong'}. Your changes are still here.`, true);
      return false;
    }
  }

  // Claude drafts hooks and "What to include" points (and the script or captions, when the brief has them) from what is on screen; products
  // are optional. An empty part takes the draft; a part with text gets a suggestion beside it and only changes when someone uses it.
  // On a failure nothing changes.
  const isFilled = (d, k) => (k === 'include' ? Boolean(String(d.include || '').trim()) : filledList(d.brief[k]));
  function applySuggestion(d, k, v, mode) {
    if (k === 'include') {
      const add = v.join('\n');
      d.include = mode === 'add' && d.include.trim() ? `${d.include.replace(/\s+$/, '')}\n${add}` : add;
      return;
    }
    const items = v.map((x) => (typeof x === 'string' ? x : { beat: x.beat || '', line: x.line || '', shot: '' }));
    const mine = d.brief[k].filter((x) => (typeof x === 'string' ? x.trim() : x && (String(x.line || '').trim() || String(x.shot || '').trim())));
    d.brief[k] = mode === 'add' ? [...mine, ...items] : items;
    const part = { hooks: 'hooks', script: 'script', caption_ideas: 'captions' }[k];
    if (part && mode !== 'add') d.sections = withKey(d.sections, part, true);
  }
  async function draftWithAi() {
    const d = S.draft;
    const want = ['hooks', 'include', d.showScript ? 'script' : '', d.showCaptions ? 'captions' : ''].filter(Boolean);
    S.ai = { busy: true };
    refreshBuilderBits({ editor: true });
    try {
      const out = await call('/brief-draft', 'POST', {
        creator_id: d.creator.id, angle: d.angle || null, concept: d.concept || null, direction: d.direction, videos_requested: Number(d.videos) || 1, raw_footage: d.raw,
        sections: want, mention_notes: d.include, avoid_notes: d.avoid, dos: d.brief.dos, donts: d.brief.donts,
        products: d.products.map((p) => ({ style_code: p.style_code, product_name: p.product_name, colour: p.colour, size: p.size })),
      });
      if (!S.draft || S.draft !== d) return; // left the builder meanwhile
      const keys = Object.keys(out.suggestion || {}).filter((k) => Array.isArray(out.suggestion[k]) && out.suggestion[k].length);
      const filled = keys.filter((k) => !isFilled(d, k));
      const pending = keys.filter((k) => isFilled(d, k));
      filled.forEach((k) => applySuggestion(d, k, out.suggestion[k], 'replace'));
      if (filled.length) { d.model = out.model; d.aiDrafted = true; d.productsChanged = false; }
      S.ai = pending.length ? { suggestion: Object.fromEntries(pending.map((k) => [k, out.suggestion[k]])), model: out.model, filled } : null;
      if (filled.length) touched();
      refreshBuilderBits({ editor: true });
      if (!pending.length) toast('Claude drafted it. Read it through, then save.');
    } catch (err) {
      S.ai = { error: `Claude couldn't draft it: ${String(err.message || 'something went wrong').replace(/\.+$/, '')}. Your brief hasn't changed.` };
      refreshBuilderBits({ editor: true });
    }
  }
  function useSuggestion(key, mode) {
    const d = S.draft;
    const a = S.ai;
    if (!d || !a || !a.suggestion || !a.suggestion[key]) return;
    applySuggestion(d, key, a.suggestion[key], mode);
    delete a.suggestion[key];
    d.model = a.model;
    d.aiDrafted = true;
    d.productsChanged = false;
    if (!Object.keys(a.suggestion).length) S.ai = null;
    touched();
    refreshBuilderBits({ editor: true });
  }

  // Shots are gone from briefs: an older brief's shots move into What to include, as one point each, when someone asks.
  function moveShots() {
    const d = S.draft;
    const lines = [...arr(d.brief.shots), ...d.brief.script.map((x) => x.shot || '')].map((x) => String(x).trim()).filter(Boolean);
    if (!lines.length) return;
    d.include = [d.include.replace(/\s+$/, ''), ...lines].filter(Boolean).join('\n');
    d.brief.shots = [];
    d.brief.script = d.brief.script.map((x) => ({ ...x, shot: '' })).filter((x) => String(x.line || '').trim() || String(x.beat || '').trim());
    touched();
    refreshBuilderBits({ editor: true });
    toast(`${plural(lines.length, 'shot')} moved to What to include. Save to keep it.`);
  }
  async function removePart(key) {
    const d = S.draft;
    const listKey = key === 'captions' ? 'caption_ideas' : 'script';
    if (filledList(d.brief[listKey]) && !(await confirmDialog(key === 'script' ? 'Remove the script from this brief? Its steps are deleted when you save.' : 'Remove the caption ideas from this brief? They are deleted when you save.', { okLabel: 'Remove' }))) return;
    d.brief[listKey] = listKey === 'script' ? d.brief.script.filter((x) => String(x.shot || '').trim()).map((x) => ({ beat: '', line: '', shot: x.shot })) : [];
    d.sections = withKey(d.sections, key, false);
    if (key === 'script') d.showScript = false; else d.showCaptions = false;
    if (S.ai && S.ai.suggestion) { delete S.ai.suggestion[listKey]; if (!Object.keys(S.ai.suggestion).length) S.ai = null; }
    touched();
    refreshBuilderBits({ editor: true });
  }

  async function resetGuidelines() {
    const d = S.draft;
    await loadDefaults(true);
    const def = S.defaults;
    if (sameList(d.brief.dos, def.dos) && sameList(d.brief.donts, def.donts)) {
      d.guidelines = 'defaults';
      refreshBuilderBits({ editor: true });
      toast('These already match the WNDRR defaults.');
      return;
    }
    const has = filledList(d.brief.dos) || filledList(d.brief.donts);
    if (has && !(await confirmDialog("Replace this brief's Do's & don'ts with the WNDRR defaults? What's written here now will be lost.", { okLabel: 'Use the defaults' }))) return;
    d.brief.dos = [...def.dos];
    d.brief.donts = [...def.donts];
    d.guidelines = 'defaults';
    touched();
    refreshBuilderBits({ editor: true });
  }

  // The default guidelines editor: what future briefs are filled with. Saving never changes a brief already made, including the one open.
  async function openDefaults() {
    await loadDefaults(true);
    const x = S.defaults;
    S.modal = { kind: 'defaults', d: { dos: [...x.dos], donts: [...x.donts], brand_notes: x.brand_notes || '', reference_links: arr(x.reference_links).map((r) => ({ ...r })), updated_at: x.updated_at, updated_by_name: x.updated_by_name }, error: null };
    renderDefaultsModal();
  }
  function renderDefaultsModal() {
    const m = S.modal;
    const x = m.d;
    const refs = x.reference_links.length ? x.reference_links : [{ url: '', label: '' }];
    showModal(`${modalHead('Default WNDRR guidelines', 'Copied into each new brief. Saving here never changes a brief already made, including any you have open.')}
      <div class="modal-body"><form data-form="defaults" class="ugc-defaults">
        ${m.error ? `<div class="ugc-warn" role="alert">${esc(m.error)}</div>` : ''}
        <div class="ugc-two"><label class="ux-field">Do<textarea name="dos" rows="7" placeholder="One per line">${esc(x.dos.join('\n'))}</textarea></label><label class="ux-field">Don't<textarea name="donts" rows="7" placeholder="One per line">${esc(x.donts.join('\n'))}</textarea></label></div>
        <label class="ux-field">Brand notes<textarea name="brand_notes" rows="4" maxlength="4000">${esc(x.brand_notes)}</textarea></label>
        <div class="ux-field"><span class="ugc-field-name">Reference examples</span><div class="ugc-listed">${refs.map((r, i) => `<div class="ugc-listrow ugc-refrow"><input type="url" name="ref_url" value="${esc(r.url)}" placeholder="https://…" aria-label="Reference ${i + 1} link"><input type="text" name="ref_label" value="${esc(r.label)}" placeholder="Label (optional)" maxlength="80" aria-label="Reference ${i + 1} label"><button type="button" class="ugc-x" data-act="def-ref-remove" data-i="${i}" aria-label="Remove">×</button></div>`).join('')}
          <button type="button" class="ugc-addline" data-act="def-ref-add">+ Add reference</button></div></div>
        <div class="ugc-muted">${x.updated_by_name ? `Last saved ${esc(when(x.updated_at))} by ${esc(x.updated_by_name)}.` : "WNDRR's starting guidelines, from the Content Creation Brief."} A new brief shares the brand notes and references only when someone ticks them.</div>
        <div class="ugc-actions"><button type="button" class="btn btn-ghost btn-sm" data-act="modal-close">Cancel</button><button type="submit" class="btn ugc-btn-black btn-sm">Save defaults</button></div>
      </form></div>`, 'mid');
  }
  function readDefaultsForm(form) {
    const m = S.modal;
    const urls = [...form.querySelectorAll('input[name=ref_url]')].map((i) => i.value.trim());
    const labels = [...form.querySelectorAll('input[name=ref_label]')].map((i) => i.value.trim());
    m.d.dos = form.querySelector('[name=dos]').value.split('\n');
    m.d.donts = form.querySelector('[name=donts]').value.split('\n');
    m.d.brand_notes = form.querySelector('[name=brand_notes]').value;
    m.d.reference_links = urls.map((url, i) => ({ url, label: labels[i] || '' }));
  }
  async function saveDefaults(form) {
    const m = S.modal;
    readDefaultsForm(form);
    try {
      const { defaults } = await call('/brief-defaults', 'PUT', { dos: m.d.dos, donts: m.d.donts, brand_notes: m.d.brand_notes, reference_links: m.d.reference_links.filter((r) => r.url || r.label) });
      S.defaults = defaults;
      hideModal();
      toast('Default guidelines saved. Briefs already made keep their own.');
    } catch (err) {
      m.error = err.message || 'Something went wrong.';
      renderDefaultsModal();
    }
  }

  async function leaveBuilder(to) {
    if (S.dirty && !(await confirmDialog(S.draft && !S.draft.id ? "Leave without saving? This new brief hasn't been saved, so it won't be kept." : 'Leave the brief without saving? Your changes since the last save will be lost.', { okLabel: 'Leave' }))) return false;
    const saved = S.draft && S.draft.id;
    resetBuilderState();
    S.draft = null;
    if (to === 'job' && saved) { S.view = 'job'; render(); window.scrollTo({ top: 0 }); }
    else if (to === 'job') await toJobs();
    return true;
  }
  // Leaving the page (closing the tab, reloading) with unsaved changes asks first.
  window.addEventListener('beforeunload', (e) => {
    if (S.view === 'brief' && S.dirty) { e.preventDefault(); e.returnValue = ''; }
  });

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
    const stateOpts = `<option value=""></option>${options(AU_STATES, c ? c.state : '')}`;
    return `<form data-form="creator" class="ugc-grid">
      <label class="ux-field ugc-span2">Name<input type="text" name="name" value="${v('name')}" required maxlength="255"></label>
      <label class="ux-field">Status<select name="status">${options(['prospect', 'active', 'paused', 'archived'], c ? c.status : 'prospect', CREATOR_LABEL)}</select></label>
      <label class="ux-field">Email<input type="email" name="email" value="${v('email')}" maxlength="255"></label>
      <label class="ux-field">Phone<input type="text" name="phone" value="${v('phone')}" maxlength="50"></label>
      <div class="ugc-form-gap" aria-hidden="true"></div>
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
    const jobs = (m.briefs || []).map((b) => `<li><a href="#" data-act="open-job" data-id="${b.id}">${esc(b.short_label || b.label || b.title || 'Brief')}</a> ${chip(b.state ? b.state.stage.label : JOB_LABEL[b.status], b.state ? b.state.stage.tone : 'neutral')}</li>`).join('');
    showModal(`
      ${modalHead(c ? c.name : 'Add a UGC creator')}
      <div class="modal-body">
        ${m.thenBrief ? `<div class="ugc-muted ugc-then-brief">${m.thenBrief.mode === 'change' ? 'Once they\'re added, they\'re put on the brief you\'re building.' : 'Once they\'re added, their brief opens.'}</div>` : ''}
        ${m.thenGift ? '<div class="ugc-muted ugc-then-brief">Saving takes you back to the gift check, with the address checked again.</div>' : ''}
        ${perfHtml}
        ${creatorForm(c || (m.thenBrief ? { status: 'active' } : null))}
        ${c && !m.thenGift ? `<div class="ux-section-head"><h4 class="ux-section-title">Briefs</h4>${c.status === 'archived' ? '' : `<button type="button" class="btn btn-ghost btn-sm" data-act="new-brief" data-creator="${c.id}">+ New brief</button>`}</div>
          ${jobs ? `<ul class="ugc-list">${jobs}</ul>` : '<div class="ugc-muted">No briefs yet.</div>'}` : ''}
        ${c && !m.thenGift && (m.events || []).length ? `<details><summary>History</summary><ul class="ugc-history">${m.events.map((e) => `<li><span class="ugc-muted">${esc(when(e.created_at))}${e.user_name ? ` · ${esc(e.user_name)}` : ''}</span> ${esc(e.message)}</li>`).join('')}</ul></details>` : ''}
      </div>`);
  }

  async function openCreator(id, extra = {}) {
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

  // ---------- new brief: pick the creator, then straight into the builder ----------
  // mode 'new' starts a brief; 'change' swaps the creator on the brief being built.
  async function openCreatorPicker(mode = 'new') {
    if (!S.creators) await loadCreators();
    const list = (S.creators || []).filter((c) => c.status !== 'archived');
    if (!list.length && mode === 'new') { await openCreator(null, { thenBrief: { mode } }); return; }
    S.modal = { kind: 'pick-creator', mode, q: '' };
    showModal(`${modalHead(mode === 'change' ? 'Change creator' : 'New brief', mode === 'change' ? 'The brief, its products and sizes, and the agreed fee stay as they are.' : 'Pick the creator. The brief builder opens straight away.')}
      <div class="modal-body ugc-picker">
        <input type="search" id="ugc-pick-q" placeholder="Search creators…" autocomplete="off" aria-label="Search creators">
        <div class="ugc-pick-list" id="ugc-pick-list">${pickerRows()}</div>
        <div class="ugc-actions ugc-actions-left"><button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="pick-new-creator">+ Add a new creator</button></div>
      </div>`, 'mid');
    const q = document.getElementById('ugc-pick-q');
    if (q) q.focus();
  }
  function pickerRows() {
    const m = S.modal;
    const q = (m.q || '').trim().toLowerCase();
    const current = m.mode === 'change' && S.draft ? S.draft.creator.id : null;
    const list = (S.creators || []).filter((c) => c.status !== 'archived' && c.id !== current
      && (!q || [c.name, c.instagram_handle, c.content_creator_name].filter(Boolean).join(' ').toLowerCase().includes(q)));
    return list.map((c) => `<button type="button" class="ugc-pick" data-act="pick-creator" data-id="${c.id}"><span class="ugc-avatar">${esc(initials(c.name))}</span><span class="ugc-pick-text"><strong>${esc(c.name)}</strong><span class="ugc-muted">${esc([c.instagram_handle ? `@${c.instagram_handle}` : '', c.rate_per_video != null ? `UGC video ${money(c.rate_per_video)}` : 'No UGC rate', c.open_briefs ? `${c.open_briefs} open` : ''].filter(Boolean).join(' · '))}</span></span></button>`).join('')
      || `<div class="ugc-muted ugc-pick-none">${q ? 'No creators match.' : 'No other active creators.'}</div>`;
  }

  async function openNewBrief(creatorId) {
    const [{ creator }] = await Promise.all([call(`/creators/${creatorId}`), loadDefaults(true), loadConcepts()]);
    if (creator.status === 'archived') { toast(`${creator.name} is archived. Set them back to Active first.`, true); return; }
    hideModal();
    S.job = null;
    S.creator = creator;
    S.draft = newDraft(creator, S.defaults);
    resetBuilderState();
    S.view = 'brief';
    render();
    window.scrollTo({ top: 0 });
  }

  async function changeCreator(id) {
    const { creator } = await call(`/creators/${id}`);
    hideModal();
    const d = S.draft;
    if (!d || d.creator.id === creator.id) return;
    if (creator.status === 'archived') { toast(`${creator.name} is archived. Set them back to Active first.`, true); return; }
    d.creator = creatorBits(creator);
    S.creator = creator;
    // The brief, products, sizes and the fee stay. Only an empty fee takes the new creator's rate; a fee already there is never replaced.
    if (d.fee === '') { const s = suggestedFee(d.creator, d.videos); d.fee = feeText(s); d.feeAuto = s != null; } else d.feeAuto = false;
    touched();
    refreshBuilderBits({ assign: true });
    toast(`Changed to ${creator.name}. The brief, products and fee stay as they were. Save to keep it.`);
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
    const foot = '<div class="ugc-actions"><button type="button" class="btn btn-ghost btn-sm" data-act="gift-to-jobs">Back to all briefs</button><button type="button" class="btn btn-primary btn-sm" data-act="modal-close">View the brief</button></div>';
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
        <div class="ugc-box"><strong>What happens next</strong><div class="ugc-muted">${s.am_order_id ? 'The warehouse picks and packs the gift. Parcel updates show on the brief as they come through.' : 'Once the orders are raised, type their numbers on the parcel (Record by hand) and the brief follows the parcel from there.'}</div></div>
        ${foot}
      </div>`;
  }

  // ---------- chase ----------
  function openChase(about) {
    const j = S.job;
    const opts = j.state.chase.length ? j.state.chase : [{ about: 'content', label: 'A check-in', text: `Hey ${first(j.creator_name)}, just checking in on ${j.title ? `the ${j.title}` : 'your WNDRR content'}. How's it going? Let us know if you need anything from us.` }];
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
    const j = S.job;
    const model = fromBuilder && S.draft ? draftModel(S.draft) : jobModel(j);
    const empty = B.isEmpty(model);
    const sendable = B.hasSpecifics(model);
    showModal(`${modalHead('Creator view', 'Exactly what is copied when you press Copy brief.')}<div class="modal-body ugc-creator-view ugc-cv-modal">
      <div class="ugc-cv-paper">${cvBody(model)}</div>
      <div class="ugc-actions ugc-actions-left ugc-cv-acts"><button type="button" class="btn ugc-btn-black btn-sm" data-act="brief-copy"${empty ? ' disabled' : ''}>Copy brief</button>
        <button type="button" class="btn btn-ghost btn-sm" data-act="brief-sent"${sendable ? '' : ' disabled title="Add some hooks or points to include first"'}>${j.brief_sent_at ? 'Mark as sent again' : 'Mark as sent'}</button></div>
      <div class="ugc-muted">Copying doesn't mark it as sent. ${j.brief_sent_at ? `Sent ${esc(when(j.brief_sent_at))}.` : 'Not sent yet.'}</div></div>`, 'mid');
  }

  // ---------- upload to Meta ----------
  function openMetaUpload(contentId) {
    const j = S.job;
    const item = [...j.state.content.items, ...j.state.content.extras].find((i) => i.current && i.current.id === contentId);
    if (!item) return;
    if (['waiting', 'failed', 'uploading', 'uploaded'].includes(item.meta.state)) { toast(`${item.label} is already in Meta Upload: finish it there.`); if (typeof switchTab === 'function') switchTab('meta-upload'); return; }
    S.modal = { kind: 'meta', contentId, label: item.label, url: item.current.url || j.content_folder_url, fromFolder: !item.current.url, step: 'pick', progress: 0 };
    renderMetaModal();
  }
  function renderMetaModal() {
    const m = S.modal;
    const body = m.step === 'pick' ? `
        <ol class="ugc-howto">
          <li>Download the video from the creator's ${m.fromFolder ? 'folder' : 'link'}.${m.url ? ` <a href="${esc(m.url)}" target="_blank" rel="noopener">Open the ${m.fromFolder ? 'folder' : 'link'} ↗</a>` : ''}</li>
          <li>Drop the file here (MP4 or MOV, up to 1 GB).
            <label class="ugc-drop" id="ugc-drop"><input type="file" accept=".mp4,.mov,.m4v,video/mp4,video/quicktime" data-act="meta-file" hidden><span>Drop the video here, or <u>choose a file</u></span></label></li>
          <li>Then finish in Meta Upload: pick the product and concept, check the copy and send it. It goes to Meta as a <strong>paused draft</strong>: nothing goes live.</li>
        </ol>
        ${m.error ? `<div class="ugc-warn">${esc(m.error)}</div>` : ''}
        <div class="ugc-actions"><button type="button" class="btn btn-ghost btn-sm" data-act="modal-close">Cancel</button></div>`
      : m.step === 'uploading' ? `<div>Uploading <strong>${esc(m.fileName)}</strong></div><div class="ugc-bar"><span style="width:${m.progress}%"></span></div><div class="ugc-muted">${m.progress}% · keep this open until it finishes.</div>`
        : `<div class="ugc-done-head ugc-done-green"><span class="ugc-done-icon">${TICK}</span><div><strong>On Meta Upload.</strong> <span class="ugc-muted">Finish it there: pick the product and concept, check the copy and send it as a paused draft. This brief shows when it reaches Meta.</span></div></div>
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
    const name = `UGC ${j.label} - ${m.label}${ext}`.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').slice(-200);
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
  // A saved draft (not sent, no gift, no content) opens in the builder; anything further along opens on its job page.
  async function openJobOrDraft(id) {
    await openJob(id, { quiet: true });
    if (S.job.is_draft) { await openBuilder(); return; }
    render();
    window.scrollTo({ top: 0 });
  }
  async function openBuilder() {
    await Promise.all([loadDefaults(), loadConcepts()]);
    S.draft = draftFrom(S.job, S.creator);
    resetBuilderState();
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
    else if (key === 'finish_brief') await openBuilder();
    else if (key === 'finish_job') { const p = primaryAction(j); if (p && p.act === 'edit-brief') await openBuilder(); else if (p && p.act === 'edit-creator') await openCreator(j.creator_id); else scrollToId('ugc-gift'); }
    else if (key === 'record_order' || key === 'fix_shipping') scrollToId('ugc-gift');
  }

  // ===================== events =====================
  function bind() {
    if (S.bound) return;
    const el = root();
    if (!el) return;
    S.bound = true;
    // A ⋯ menu closes when someone clicks anywhere else.
    document.addEventListener('click', (e) => { closeMenus(e.target.closest && e.target.closest('details.ugc-menu')); });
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
      const box = t.closest('.ux-field, .ugc-f, .ugc-stat, .ugc-fold-body, .ugc-aiinst, .ugc-assign-who');
      const err = box && box.querySelector('.ugc-field-error');
      if (err && t.id !== 'ugc-product-q') err.remove();
      const b = t.dataset.b;
      if (b === 'videos') {
        d.videos = t.value;
        if (d.feeAuto) { const s = suggestedFee(d.creator, d.videos); d.fee = feeText(s); const f = root().querySelector('[data-b="fee"]'); if (f) f.value = d.fee; }
        touched();
        return;
      }
      if (b === 'fee') { d.fee = t.value; d.feeAuto = false; touched(); return; }
      if (b === 'due') { d.due = t.value; touched(); return; }
      if (b === 'direction' || b === 'brandNotes') { d[b] = t.value; touched(); return; }
      if (t.dataset.guide) {
        d.brief[t.dataset.guide] = t.value.split('\n');
        d.guidelines = S.defaults && sameList(d.brief.dos, S.defaults.dos) && sameList(d.brief.donts, S.defaults.donts) ? 'defaults' : 'edited';
        touched();
        return;
      }
      if (t.dataset.ref !== undefined) {
        const i = Number(t.dataset.ref);
        while (d.refs.length <= i) d.refs.push({ url: '', label: '' });
        d.refs[i][t.dataset.field] = t.value;
        touched();
        return;
      }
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
    const c = S.view === 'brief' && S.draft ? S.draft.creator : S.creator;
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
    if (S.view === 'brief' && S.draft) {
      const d = S.draft;
      if (t.dataset.b === 'angle') {
        const [kind, ...rest] = t.value.split(':');
        const v = rest.join(':');
        d.angle = kind === 'angle' ? v : '';
        d.concept = kind === 'concept' ? v : '';
        touched();
        refreshBuilderBits({ editor: true });
        return;
      }
      if (t.dataset.b === 'includeBrand' || t.dataset.b === 'includeRefs') { d[t.dataset.b] = t.checked; touched(); refreshBuilderBits({ editor: true }); return; }
      if (t.dataset.bp !== undefined) {
        const p = d.products[Number(t.dataset.bp)];
        if (!p) return;
        p[t.dataset.field] = t.dataset.field === 'quantity' ? Math.max(1, Math.min(10, Number(t.value) || 1)) : t.value;
        productsTouched();
        return;
      }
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
      case 'open-job': run(() => openJobOrDraft(id)); break;
      case 'row-action':
        e.stopPropagation();
        if (t.dataset.action === 'finish_brief') { run(async () => { await openJob(id, { quiet: true }); await openBuilder(); }); break; }
        run(async () => { await openJob(id); await doAction(t.dataset.action); });
        break;
      case 'open-creator':
        if (S.view === 'brief') { run(async () => { if (await leaveBuilder('job')) await openCreator(id); }); break; }
        run(() => openCreator(id)); break;
      case 'new-creator': run(() => openCreator(null)); break;
      case 'edit-creator': run(() => openCreator(S.job.creator_id)); break;
      case 'import-creators': S.modal = { kind: 'import', step: 'input', link: '', text: '', status: 'active', plan: null, error: null }; renderImportModal(); break;
      case 'new-brief': run(() => openCreatorPicker('new')); break;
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
          if (!(await confirmDialog('Mark this brief complete? It moves out of the list into Show completed, with all its history.', { okLabel: 'Mark complete' }))) return;
          await refreshJob((await call(`/briefs/${S.job.id}`, 'PATCH', { status: 'live' })).brief);
          toast('Brief marked complete.');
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
      case 'mark-received':
        run(async () => {
          await refreshJob((await call(`/briefs/${S.job.id}/content`, 'POST', { deliverable: t.dataset.deliverable, from_folder: true, kind: 'video' })).brief);
          toast('Marked received. Review it when you\'re ready.');
        });
        break;
      case 'folder-edit': S.folderEdit = true; render(); setTimeout(() => { const u = document.querySelector('#ugc-content input[name=content_folder_url]'); if (u) u.focus(); }, 50); break;
      case 'folder-cancel': S.folderEdit = false; render(); break;
      case 'approve': run(async () => { await refreshJob((await call(`/briefs/${S.job.id}/content/${id}`, 'PATCH', { status: 'approved' })).brief); toast('Approved.'); }); break;
      case 'form': S.openForm = { id, kind: t.dataset.kind }; t.closest('details') && t.closest('details').removeAttribute('open'); render(); break;
      case 'form-close': S.openForm = null; render(); break;
      case 'copy-text': copyText(t.dataset.text); break;
      case 'to-meta-upload': hideModal(); if (typeof switchTab === 'function') switchTab('meta-upload'); break;
      case 'product-add': {
        const p = (S.results || [])[Number(t.dataset.i)];
        const sizeEl = root().querySelector(`[data-size-for="${t.dataset.i}"]`);
        if (!p) break;
        if (S.view === 'brief' && d) {
          d.products.push({ style_code: p.style_code, product_name: p.product_name, colour: p.colour, size: sizeEl ? sizeEl.value : '', quantity: 1, image_url: p.image_url || null, sizes: p.sizes || null });
          S.productSearch = false; S.results = null;
          productsTouched();
          break;
        }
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
      case 'brief-save': run(async () => { if (await saveBrief()) toast('Draft saved. Nothing was sent.'); }); break;
      case 'brief-continue':
        run(async () => {
          if (!(await saveBrief())) return;
          S.draft = null; S.ai = null; S.saveState = null;
          await openJob(S.job.id);
          toast('Brief saved. Next: send the gift and track the content.');
        });
        break;
      case 'brief-copy': {
        const text = B.toText(S.view === 'brief' && d ? draftModel(d) : jobModel(S.job));
        if (!text) { toast('Nothing to copy yet: add some hooks or points to include.', true); break; }
        copyBrief(text);
        break;
      }
      case 'brief-sent':
        run(async () => {
          if (S.view === 'brief' && S.dirty && !(await saveBrief())) return;
          const job = (await call(`/briefs/${S.job.id}/brief-sent`, 'POST', {})).brief;
          S.job = job;
          if (S.view === 'brief' && S.draft) { S.draft.sentAt = job.brief_sent_at; S.draft.status = job.status; render(); } else render();
          toast('Marked as sent.');
        });
        break;
      case 'brief-ai': if (d) draftWithAi(); break;
      case 'ai-dismiss': S.ai = null; refreshBuilderBits({ editor: true }); break;
      case 'ai-use': useSuggestion(t.dataset.key, t.dataset.mode === 'add' ? 'add' : 'replace'); break;
      case 'menu': break; // a ⋯ menu opening or closing (a <details>): nothing else happens
      case 'b-change-creator': closeMenus(); run(() => openCreatorPicker('change')); break;
      case 'b-raw-on': if (d) { d.raw = true; touched(); refreshBuilderBits({ assign: true }); } break;
      case 'b-guide-reset': run(resetGuidelines); break;
      case 'b-guide-defaults': run(openDefaults); break;
      case 'b-fold': {
        const key = t.dataset.fold || (t.closest('[data-fold]') || {}).dataset.fold;
        if (key === 'aiNotes') { S.fold.aiNotes = !t.closest('details').open; break; }
        if (key) { S.fold[key] = !S.fold[key]; refreshBuilderBits({ editor: true }); }
        break;
      }
      case 'b-ref-add':
        if (d) {
          e.stopPropagation();
          if (!S.fold.refs) { S.fold.refs = true; if (!d.refs.some((r) => r.url || r.label)) { d.includeRefs = true; refreshBuilderBits({ editor: true }); focusLast('[data-ref][data-field="url"]'); break; } }
          if (!d.refs.length) d.refs.push({ url: '', label: '' });
          d.refs.push({ url: '', label: '' });
          d.includeRefs = true;
          touched(); refreshBuilderBits({ editor: true }); focusLast('[data-ref][data-field="url"]');
        }
        break;
      case 'b-add-script':
        if (d) { d.showScript = true; d.sections = withKey(d.sections, 'script', true); touched(); refreshBuilderBits({ editor: true }); const f = document.querySelector('#ugc-editor [data-beat="0"][data-field="line"]'); if (f) f.focus(); }
        break;
      case 'b-add-captions':
        closeMenus();
        if (d) { d.showCaptions = true; d.sections = withKey(d.sections, 'captions', true); touched(); refreshBuilderBits({ editor: true }); focusLast('input[data-list="caption_ideas"]'); }
        break;
      case 'b-add-brand':
        closeMenus();
        if (d) { d.showBrand = true; d.includeBrand = true; touched(); refreshBuilderBits({ editor: true }); const f = document.querySelector('#ugc-editor [data-b="brandNotes"]'); if (f) f.focus(); }
        break;
      case 'b-remove-part': if (d) run(() => removePart(t.dataset.key)); break;
      case 'b-share': if (d) { d.sections = withKey(d.sections, t.dataset.key, true); touched(); refreshBuilderBits({ editor: true }); } break;
      case 'b-shots-move': if (d) moveShots(); break;
      case 'to-deleted': run(async () => { S.view = 'deleted'; S.job = null; await loadDeleted(); render(); window.scrollTo({ top: 0 }); }); break;
      case 'brief-delete':
        e.stopPropagation();
        closeMenus();
        run(async () => {
          if (!(await deleteBriefFlow(id))) return;
          if (S.view === 'brief' || S.view === 'job') { resetBuilderState(); S.draft = null; await toJobs(); } else { await Promise.all([loadJobs(), loadStatus()]); render(); }
          toast('Brief deleted. You can restore it from Deleted briefs.');
        });
        break;
      case 'brief-restore':
        run(async () => {
          await call(`/briefs/${id}/restore`, 'POST', {});
          if (S.view === 'deleted') { await Promise.all([loadDeleted(), loadStatus()]); if (S.deleted.length) render(); else await toJobs(); } else await openJob(id);
          toast('Brief restored.');
        });
        break;
      case 'b-ref-remove': if (d) { d.refs.splice(Number(t.dataset.i), 1); touched(); refreshBuilderBits({ editor: true }); } break;
      case 'b-product-search': { S.productSearch = true; refreshBuilderBits({ products: true }); const q = document.getElementById('ugc-product-q'); if (q) q.focus(); break; }
      case 'b-product-remove': if (d) { d.products.splice(Number(t.dataset.i), 1); productsTouched(); } break;
      case 'b-products-ok': if (d) { d.productsChanged = false; touched(); refreshBuilderBits({ editor: true }); } break;
      case 'list-add':
        if (d) { d.brief[t.dataset.list] = [...d.brief[t.dataset.list].filter((x, i, a) => x || i < a.length), '']; if (d.brief[t.dataset.list].length === 1) d.brief[t.dataset.list].push(''); touched(); refreshBuilderBits({ editor: true }); focusLast(`input[data-list="${t.dataset.list}"]`); }
        break;
      case 'list-remove':
        if (d) { d.brief[t.dataset.list].splice(Number(t.dataset.i), 1); touched(); refreshBuilderBits({ editor: true }); }
        break;
      case 'beat-add':
        if (d) { if (!d.brief.script.length) d.brief.script.push({ beat: '', line: '', shot: '' }); d.brief.script.push({ beat: '', line: '', shot: '' }); touched(); refreshBuilderBits({ editor: true }); focusLast('[data-field="line"]'); }
        break;
      case 'beat-remove':
        if (d) { d.brief.script.splice(Number(t.dataset.i), 1); touched(); refreshBuilderBits({ editor: true }); }
        break;
      default:
    }
  }
  function closeMenus(except) {
    document.querySelectorAll('#ugc-root details.ugc-menu[open]').forEach((m) => { if (m !== except) m.removeAttribute('open'); });
  }
  function focusLast(sel) {
    const all = document.querySelectorAll(`#ugc-root .ugc-builder ${sel}`);
    if (all.length) all[all.length - 1].focus();
  }

  function onSubmit(e) {
    const form = e.target.closest('form[data-form]');
    if (!form || !root().contains(form)) return;
    e.preventDefault();
    const kind = form.dataset.form;
    const data = formData(form);
    if (kind === 'job-details') {
      run(async () => { const res = await call(`/briefs/${S.job.id}`, 'PATCH', data); S.editDetails = false; await refreshJob(res.brief); toast('Saved.'); });
    } else if (kind === 'content-add') {
      run(async () => { const res = await call(`/briefs/${S.job.id}/content`, 'POST', data); S.addFor = null; await refreshJob(res.brief); toast('Content added.'); });
    } else if (kind === 'content-review') {
      run(async () => { const res = await call(`/briefs/${S.job.id}/content/${form.dataset.id}`, 'PATCH', { status: form.dataset.status, feedback: data.feedback }); S.openForm = null; await refreshJob(res.brief); });
    } else if (kind === 'content-link') {
      run(async () => { const res = await call(`/briefs/${S.job.id}/content/${form.dataset.id}`, 'PATCH', { url: data.url }); S.openForm = null; await refreshJob(res.brief); toast('Link replaced.'); });
    } else if (kind === 'content-ad') {
      run(async () => { const res = await call(`/briefs/${S.job.id}/content/${form.dataset.id}`, 'PATCH', { meta_ad_id: data.meta_ad_id, status: 'sent_to_meta' }); S.openForm = null; await refreshJob(res.brief); });
    } else if (kind === 'folder') {
      run(async () => {
        const res = await call(`/briefs/${S.job.id}`, 'PATCH', { content_folder_url: data.content_folder_url || null });
        S.folderEdit = false;
        await refreshJob(res.brief);
        toast(res.brief.content_folder_url ? 'Folder saved. Nothing is marked received or approved until you do it.' : 'Folder removed.');
      });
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
    const then = m && m.kind === 'creator' && m.thenBrief;
    if (then) { run(() => openCreatorPicker(then.mode)); return; }
    if (m && m.kind === 'creator' && m.thenGift) { const g = m.thenGift; S.modal = g; g.step = 'loading'; renderGiftModal(); run(checkGift); return; }
    hideModal();
  }

  function onModalChange(e) {
    const t = e.target;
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
    if (act === 'open-job') { hideModal(); run(() => openJobOrDraft(Number(t.dataset.id))); }
    if (act === 'new-brief') run(() => openNewBrief(Number(t.dataset.creator)));
    if (act === 'pick-creator' && m && m.kind === 'pick-creator') run(() => (m.mode === 'change' ? changeCreator(Number(t.dataset.id)) : openNewBrief(Number(t.dataset.id))));
    if (act === 'pick-new-creator' && m && m.kind === 'pick-creator') run(() => openCreator(null, { thenBrief: { mode: m.mode } }));
    if ((act === 'def-ref-add' || act === 'def-ref-remove') && m && m.kind === 'defaults') {
      readDefaultsForm(t.closest('form'));
      if (act === 'def-ref-add') m.d.reference_links.push({ url: '', label: '' }); else m.d.reference_links.splice(Number(t.dataset.i), 1);
      renderDefaultsModal();
    }
    if (act === 'copy-text') copyText(t.dataset.text);
    if (act === 'to-meta-upload') { hideModal(); if (typeof switchTab === 'function') switchTab('meta-upload'); }
    if (act === 'brief-copy') {
      const text = B.toText(m && m.fromBuilder && S.draft ? draftModel(S.draft) : jobModel(S.job));
      if (!text) toast('Nothing to copy yet: write some hooks, or switch on a section that has text.', true);
      else copyBrief(text);
    }
    if (act === 'brief-sent') {
      run(async () => {
        if (m && m.fromBuilder && S.dirty && !(await saveBrief())) return;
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
        if (!(await confirmDialog(`Delete ${c.name}? This can't be undone. A creator with briefs can only be archived.`))) return;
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
    if (form.dataset.form === 'defaults') { run(() => saveDefaults(form)); return; }
    const data = formData(form);
    if (form.dataset.form === 'creator') {
      const m = S.modal;
      const c = m && m.creator;
      const then = !c && m && m.thenBrief;
      run(async () => {
        const res = c ? await call(`/creators/${c.id}`, 'PATCH', data) : await call('/creators', 'POST', data);
        if (then) {
          // Straight into their brief (or onto the brief being built).
          await Promise.all([loadCreators(), loadStatus()]);
          if (res.creator.status === 'archived') { toast(`${res.creator.name} was added as archived, so can't have a brief.`, true); hideModal(); return; }
          toast(`${res.creator.name} added.`);
          if (then.mode === 'change') await changeCreator(res.creator.id); else await openNewBrief(res.creator.id);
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
    }
  }

  // The card message counter in the gift check.
  document.addEventListener('input', (e) => {
    const t = e.target;
    if (t && t.dataset && t.dataset.count) { const el = document.getElementById(t.dataset.count); if (el) el.textContent = `${t.value.length} / 1000`; }
    if (t && t.id === 'ugc-chase-text' && S.modal && S.modal.kind === 'chase') S.modal.text = t.value;
    if (t && t.id === 'ugc-pick-q' && S.modal && S.modal.kind === 'pick-creator') { S.modal.q = t.value; const l = document.getElementById('ugc-pick-list'); if (l) l.innerHTML = pickerRows(); }
  });
})();
