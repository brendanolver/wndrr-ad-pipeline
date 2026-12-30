// UGC page (docs/ugc-module.md): every creator brief, from the brief to Meta. A brief is one ugc_briefs row: its brief, products, gift, content
// and Meta uploads (the code still calls it a "job"; the page says "brief"). Server: src/routes/ugc.js. A brief's progress, flags and next action
// come from the server (lib/ugc/job.js), so the list, its counts and the brief page always agree. The creator-facing brief comes from public/ugcBrief.js: the preview and Copy brief use the same text.
// Everything lives inside this closure except ugcLoadPage, which app.js's switchTab calls.
(function () {
  'use strict';

  const B = window.ugcBrief;
  const CREATOR_LABEL = { prospect: 'New creator', active: 'Active', paused: 'Paused', archived: 'Archived' };
  const JOB_LABEL = { draft: 'Draft', briefed: 'Brief sent', gifting: 'Gifting', filming: 'Filming', content_received: 'Content received', approved: 'Approved', live: 'Complete', cancelled: 'Cancelled' };
  const PAYMENT_LABEL = { unpaid: 'Unpaid', approved: 'Approved to pay', paid: 'Paid', not_applicable: 'No fee' };
  const CONTENT_LABEL = { received: 'Ready to review', approved: 'Approved', changes_requested: 'Changes requested', rejected: 'Rejected', sent_to_meta: 'On Meta' };
  const CONTENT_TONE = { received: 'blue', approved: 'green', changes_requested: 'amber', rejected: 'neutral', sent_to_meta: 'purple' };
  const PICK_LABEL = { urgent: 'Urgent: pick today', no_rush: 'No rush' };
  // Shippit states that mean the warehouse printed the label (lib/ugc/tracking.js LABEL_PRINTED). A printed label is still not shipped.
  const LABEL_PRINTED = new Set(['ready_for_pickup', 'untrackable']);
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
    caption_ideas: 'e.g. New WNDRR rotation.',
  };
  // A size the list doesn't have (an imported "S-M") is added to it, so saving the creator never blanks it.
  const sizesWith = (current) => (current && !TOP_SIZES.includes(current) ? [...TOP_SIZES, current] : TOP_SIZES);
  // Where a creator lives (v3.0.7). Blank is Australia, the column's default. Only Australian addresses are gifted through the app.
  const isAu = (country) => { const t = String(country == null ? '' : country).trim(); return !t || /^(australia|au|aus)$/i.test(t); };
  const abroad = (c) => (c && !isAu(c.country) ? String(c.country).trim() : '');
  const COUNTRY_CODES = ('AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BY BZ CA CC CD CF CG CH CI CK CL '
    + 'CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK '
    + 'HN HR HT HU ID IE IL IM IN IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM '
    + 'MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD '
    + 'SE SG SH SI SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW').split(' ');
  // Australia and New Zealand first, then every other country by name (the browser's own English names).
  const OTHER_COUNTRIES = (() => {
    try {
      const dn = new Intl.DisplayNames(['en-AU'], { type: 'region' });
      return [...new Set(COUNTRY_CODES.map((code) => dn.of(code)).filter((n, i) => n && n !== COUNTRY_CODES[i]))].sort((a, b) => a.localeCompare(b));
    } catch (e) { return []; }
  })();
  function countryOptions(current) {
    const cur = isAu(current) ? 'Australia' : String(current).trim();
    const top = ['Australia', 'New Zealand'];
    if (!top.includes(cur) && !OTHER_COUNTRIES.includes(cur)) top.push(cur);
    const rest = OTHER_COUNTRIES.filter((n) => !top.includes(n));
    return `${options(top, cur)}${rest.length ? `<option disabled>──────────</option>${options(rest, cur)}` : ''}`;
  }
  // In Australia the state is one of the eight; anywhere else it's an optional region, typed in.
  const stateField = (country, value) => (isAu(country)
    ? `<label class="ux-field" data-addr="state">State<select name="state"><option value=""></option>${options(AU_STATES, value || '')}</select></label>`
    : `<label class="ux-field" data-addr="state">Region<input type="text" name="state" value="${esc(value || '')}" maxlength="60" autocomplete="off" placeholder="Optional"></label>`);
  const ABROAD_NOTE = "Outside Australia: the app can't send this creator's gifts, so the warehouse order and parcel are arranged by hand.";
  // Genre and Avatar tags (v3.0.7): type one and press Enter (or a comma), or pick one already used; × removes it. Several of each.
  const TAG_FIELDS = { genres: { label: 'Genre', placeholder: 'Type a genre, then Enter' }, avatars: { label: 'Avatar', placeholder: 'Type an avatar, then Enter' } };
  const MAX_TAGS = 20;
  const sameTag = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
  const tagChips = (field, tags) => tags.map((t) => `<span class="ugc-tag" data-tag="${esc(t)}">${esc(t)}<button type="button" class="ugc-tag-x" data-act="tag-remove" aria-label="Remove ${esc(t)}">×</button></span>`).join('');
  const tagOptions = (field, tags) => ((S.tagOptions || {})[field] || []).filter((o) => !tags.some((t) => sameTag(t, o))).map((o) => `<option value="${esc(o)}"></option>`).join('');
  function tagField(field, tags, span) {
    const f = TAG_FIELDS[field];
    return `<div class="ux-field${span ? ` ${span}` : ''}" data-tags="${field}">
      <span id="ugc-${field}-label">${f.label}</span>
      <div class="ugc-tags">${tagChips(field, tags)}<input type="text" class="ugc-tag-input" data-tag-input="${field}" list="ugc-${field}-list" placeholder="${f.placeholder}" maxlength="40" autocomplete="off" aria-labelledby="ugc-${field}-label"></div>
      <input type="hidden" name="${field}" value="${esc(tags.join('\n'))}">
      <datalist id="ugc-${field}-list">${tagOptions(field, tags)}</datalist>
    </div>`;
  }
  const tagsOf = (wrap) => [...wrap.querySelectorAll('.ugc-tag')].map((el) => el.dataset.tag);
  // Only the tags that changed are added or removed, so a × being clicked is still there when the click lands (typed text is added on blur).
  function setTags(wrap, tags) {
    const field = wrap.dataset.tags;
    const input = wrap.querySelector('[data-tag-input]');
    const have = new Map([...wrap.querySelectorAll('.ugc-tag')].map((el) => [el.dataset.tag, el]));
    have.forEach((el, t) => { if (!tags.includes(t)) el.remove(); });
    tags.filter((t) => !have.has(t)).forEach((t) => input.insertAdjacentHTML('beforebegin', tagChips(field, [t])));
    wrap.querySelector(`input[type="hidden"][name="${field}"]`).value = tags.join('\n');
    wrap.querySelector('datalist').innerHTML = tagOptions(field, tags);
  }
  // What's typed becomes tags: a comma splits it, a tag already used anywhere keeps its spelling, and one already here isn't added twice.
  function addTypedTags(wrap) {
    const input = wrap.querySelector('[data-tag-input]');
    const typed = input.value.split(',').map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean);
    input.value = '';
    if (!typed.length) return;
    const known = (S.tagOptions || {})[wrap.dataset.tags] || [];
    const tags = tagsOf(wrap);
    for (const t of typed) {
      const v = (known.find((o) => sameTag(o, t)) || t).slice(0, 40);
      if (!tags.some((x) => sameTag(x, v)) && tags.length < MAX_TAGS) tags.push(v);
    }
    setTags(wrap, tags);
  }
  function onTagKey(e) {
    const field = e.target.dataset && e.target.dataset.tagInput;
    if (!field) return;
    const wrap = e.target.closest('[data-tags]');
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTypedTags(wrap); return; }
    if (e.key === 'Backspace' && !e.target.value) { const tags = tagsOf(wrap); if (tags.length) { tags.pop(); setTags(wrap, tags); } }
  }
  async function loadTagOptions() {
    try { S.tagOptions = await call('/creator-tags'); } catch (e) { S.tagOptions = S.tagOptions || { genres: [], avatars: [] }; }
  }

  const S = {
    bound: false, view: 'tracker', home: 'tracker', status: null, jobs: null, jobsAt: null, creators: null,
    filter: 'all', search: '', owner: '', showClosed: false, page: 1,
    job: null, creator: null, people: null, concepts: null,
    draft: null, dirty: false, saveState: null, ai: null, guide: null, fieldErrors: {}, productSearch: false,
    fold: { aiNotes: false }, deleted: null,
    folderEdit: false,
    openForm: null, addFor: null, recordFor: null, editDetails: false, results: null,
    modal: null, busy: false, searchTimer: null,
  };

  // ---------- helpers ----------
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // A product's photo, by style code, from the app itself (the colour is part of the style code). The whole garment shows (never cropped); with no
  // usable picture it says "Image unavailable" ("No photo" in the small box, where the longer words were cut off). size: 'sm' | 'md' | 'lg'.
  const noPhoto = (size) => (size === 'sm' ? 'No photo' : 'Image unavailable');
  const photoUrl = (style) => (style ? `/api/ugc/products/image?style=${encodeURIComponent(String(style).trim().toUpperCase())}` : '');
  const photo = (style, size = 'md') => (style
    ? `<span class="ugc-photo ugc-photo-${size}"><img src="${esc(photoUrl(style))}" alt="" loading="lazy" decoding="async" onerror="this.parentNode.classList.add('ugc-photo-none');this.remove()"><span class="ugc-photo-na">${noPhoto(size)}</span></span>`
    : `<span class="ugc-photo ugc-photo-${size} ugc-photo-none"><span class="ugc-photo-na">${noPhoto(size)}</span></span>`);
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
    if (!navigator.clipboard || !navigator.clipboard.writeText) {
      toast("This browser won't let the page copy. Open the Creator view and copy the text from there.", true);
      return;
    }
    navigator.clipboard.writeText(text).then(() => toast("Brief copied. It isn't marked as sent."), (err) => {
      const blocked = err && (err.name === 'NotAllowedError' || /permission|denied|focus/i.test(err.message || ''));
      toast(`The brief wasn't copied: ${blocked ? 'the browser didn\'t allow it' : 'something went wrong'}. Click into the page and try again, or open the Creator view and copy the text from there.`, true);
    });
  }

  // ---------- the Tracker and Performance tabs (public/ugcTracker.js) ----------
  const T = window.ugcTracker ? window.ugcTracker.create({
    esc, chip, call, money, fmtDay, when, initials, fail,
    toast: (m, bad) => toast(m, bad), render: () => render(), confirm: (m, o) => confirmDialog(m, o),
    openJob: (id) => run(() => openJobOrDraft(id)), openCreator: (id) => run(() => openCreator(id)), newBrief: (id) => run(() => openNewBrief(id)),
  }) : null;
  const TABS = [{ key: 'tracker', label: 'Tracker' }, { key: 'creators', label: 'Creators' }, { key: 'jobs', label: 'Briefs' }, { key: 'performance', label: 'Performance' }];
  const tabsHtml = () => `<nav class="ugc-tabs" role="tablist" aria-label="UGC sections">${TABS.map((x) => `<button type="button" role="tab" class="ugc-tab${(S.view === 'deleted' ? 'jobs' : S.view) === x.key ? ' active' : ''}" aria-selected="${(S.view === 'deleted' ? 'jobs' : S.view) === x.key}" data-act="tab" data-tab="${x.key}">${x.label}</button>`).join('')}</nav>`;
  async function goTab(key) {
    S.view = key; S.home = key; S.job = null; S.pick = null; S.stock = null; S.briefMention = null;
    if (key === 'tracker') await Promise.all([loadStatus(), T.load()]);
    else if (key === 'performance') await Promise.all([loadStatus(), T.loadPerformance()]);
    else if (key === 'creators') await Promise.all([loadStatus(), loadCreators()]);
    else await Promise.all([loadStatus(), loadJobs()]);
    render();
    window.scrollTo({ top: 0 });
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

  // v2.9.8: Refresh (top right, app.js) comes back to the same view: the list, Creators, Deleted, or the brief that was open (a draft in
  // the builder; one already sent on its own page)
  let resumeTo = null;
  window.ugcPlace = () => ({ view: S.view, job: S.job && Number.isInteger(S.job.id) ? S.job.id : null });
  window.ugcResume = (place) => { resumeTo = place && typeof place === 'object' ? place : null; };
  async function ugcLoadPage() {
    const el = root();
    if (!el) return;
    bind();
    let builder = false;
    if (resumeTo) {
      const r = resumeTo;
      resumeTo = null;
      if ((r.view === 'job' || r.view === 'brief') && Number.isInteger(r.job) && r.job > 0) { S.view = 'job'; S.job = { id: r.job }; builder = r.view === 'brief'; }
      else if (['creators', 'deleted', 'tracker', 'performance', 'jobs'].includes(r.view)) S.view = r.view;
    }
    if (!S.status) el.innerHTML = '<div class="aib-card aib-muted">Loading…</div>';
    try {
      const body = S.view === 'creators' ? loadCreators() : S.view === 'tracker' && T ? T.load() : S.view === 'performance' && T ? T.loadPerformance() : loadJobs();
      await Promise.all([loadStatus(), body, S.view === 'deleted' ? loadDeleted() : null]);
      if ((S.view === 'job' || S.view === 'brief') && S.job) {
        // a brief deleted meanwhile: the list instead
        try { await openJob(S.job.id, { quiet: true, keepView: true }); } catch (err) { if (err.status !== 404) throw err; S.view = 'jobs'; S.job = null; }
      }
      if (builder && S.job && S.job.is_draft) { await openBuilder(); return; }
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
        ? '<button type="button" class="btn btn-ghost" data-act="import-creators">Import from a spreadsheet</button><button type="button" class="btn btn-primary" data-act="new-creator">+ Add creator</button>'
        : S.view === 'deleted' ? '<button type="button" class="btn btn-ghost" data-act="to-jobs">← All briefs</button>'
          : S.view === 'tracker' && T ? T.headHtml()
            : `${S.view === 'jobs' ? '<button type="button" class="btn btn-ghost" data-act="guide-open">Creator Guide</button>' : ''}<button type="button" class="btn btn-primary" data-act="new-brief">+ New brief</button>`;
    }
    const tabs = inBuilder || inJob ? '' : tabsHtml();
    el.innerHTML = tabs + (S.view === 'creators' ? renderCreators() : S.view === 'deleted' ? renderDeleted() : inBuilder ? renderBuilder() : inJob ? renderJob()
      : S.view === 'tracker' && T ? T.renderTracker() : S.view === 'performance' && T ? T.renderPerformance() : renderJobs());
    // Stock beside each product, read once a page opens (and again after every product change).
    if (inJob && !(S.stock && S.stock.key === stockKeyOf('job')) && S.job.products.length && !(S.job.shipments || []).some((x) => x.status !== 'cancelled')) loadStock('job');
    if (inBuilder && !(S.stock && S.stock.key === 'builder') && S.draft.products.length && !S.draft.locked) loadStock('builder');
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
        <td><div class="ugc-who"><span class="ugc-avatar">${esc(initials(c.name))}</span><div><strong>${esc(c.name)}</strong>${(c.genres || []).length ? `<div class="ugc-muted">${esc(c.genres.join(' · '))}</div>` : ''}${c.content_creator_name ? `<div class="ugc-muted">Films as ${esc(c.content_creator_name)}</div>` : ''}</div></div></td>
        <td>${c.instagram_handle ? `@${esc(c.instagram_handle)}` : ''}${c.tiktok_handle ? `<div class="ugc-muted">TikTok @${esc(c.tiktok_handle)}</div>` : ''}</td>
        <td>${chip(CREATOR_LABEL[c.status], c.status === 'active' ? 'green' : c.status === 'archived' ? 'neutral' : 'blue')}</td>
        <td>${esc([c.top_size, c.bottom_alpha_size, c.bottom_waist_size].filter(Boolean).join(' / '))}</td>
        <td>${esc([c.suburb, c.state, abroad(c)].filter(Boolean).join(', '))}</td>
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
  const crumbs = (j, last) => `<div class="ugc-crumbs"><a href="#" data-act="to-home">UGC</a><span>/</span><a href="#" data-act="open-creator" data-id="${j.creator_id}">${esc(j.creator_name)}</a><span>/</span>${last ? `<a href="#" data-act="to-job">${esc(j.label)}</a><span>/</span><strong>${esc(last)}</strong>` : `<strong>${esc(j.label)}</strong>`}<span class="ugc-today">Today: ${esc(fmtLong(today()))}</span></div>`;

  // The job page's main button, from the job's next action.
  function primaryAction(j) {
    const n = j.state.next_action.key;
    const products = (j.products || []).length;
    if (n === 'chase') return { act: 'chase', label: 'Chase creator' };
    if (n === 'send_gift') return { act: 'send-gift', label: 'Review warehouse order' };
    if (n === 'check_order') return { act: 'check-order-first', label: 'Check order' };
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
    if (n === 'finish_brief') return { act: 'edit-brief', label: 'View / edit brief' };
    if (n === 'fix_shipping' || n === 'record_order') return { act: 'go-gift', label: n === 'record_order' ? 'Record the order' : 'Check the parcel' };
    if (n === 'finish_job') {
      if (!j.state.has_brief) return { act: 'edit-brief', label: 'Build the brief' };
      if (!products) return { act: 'go-gift', label: 'Add products' };
      if (j.address_ok === false && S.creator) return { act: 'edit-creator', label: 'Add their address' };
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
          ${p && p.act === 'edit-brief' ? '' : '<button type="button" class="btn btn-ghost ugc-btn-outline" data-act="edit-brief">View / edit brief</button>'}
          ${!p ? '' : p.href ? `<a class="btn btn-primary" href="${esc(p.href)}" target="_blank" rel="noopener">${esc(p.label)}</a>` : `<button type="button" class="btn btn-primary" data-act="${p.act}">${esc(p.label)}</button>`}
          ${j.deleted_at ? '' : rowMenu(j)}
        </div>
      </div>
      ${j.deleted_at ? `<div class="ugc-alert ugc-alert-amber"><span class="ugc-alert-text">This brief was deleted ${esc(when(j.deleted_at))}${j.deleted_by_name ? ` by ${esc(j.deleted_by_name)}` : ''}. It's hidden from the lists until you restore it.</span><button type="button" class="btn btn-sm btn-ghost ugc-btn-outline" data-act="brief-restore" data-id="${j.id}">Restore</button></div>` : ''}
      ${renderProgress(j)}
      <div class="ugc-jobgrid">
        <div class="ugc-jobmain">${s.shipping.ordered ? `${renderContent(j)}${renderGift(j)}` : `${renderGift(j)}${renderContent(j)}`}${renderHistory(j)}</div>
        <div class="ugc-jobside">${renderCreatorCard(j)}${renderBriefCard(j)}${renderDetails(j)}</div>
      </div>`;
  }

  function renderProgress(j) {
    const s = j.state;
    const sh = s.shipping;
    const ms = s.milestones.map((m) => `<li class="ugc-ms ugc-ms-${m.status}${m.deadline ? ' ugc-ms-deadline' : ''}">
        <span class="ugc-ms-dot">${m.status === 'done' ? TICK : ''}</span>
        <span class="ugc-ms-label">${esc(m.label)}</span>
        ${m.date ? `<span class="ugc-ms-sub">${esc(fmtDay(m.date))}</span>` : ''}
        ${m.sub && (!m.date || m.key === 'content_due') ? `<span class="ugc-ms-sub${m.status === 'late' ? ' ugc-red' : ''}">${esc(m.sub)}</span>` : ''}
        ${m.tracking_url ? `<a class="ugc-ms-sub ugc-ms-link" href="${esc(m.tracking_url)}" target="_blank" rel="noopener">Track parcel ↗</a>` : ''}
      </li>`).join('');
    const refs = [];
    if (sh.any) {
      if (sh.am_order_ids.length) refs.push(`ApparelMagic #${sh.am_order_ids.map(esc).join(', #')}`);
      if (sh.tracking_number) refs.push(`Tracking ${esc(sh.tracking_number)}${sh.tracking_url ? ` · <a href="${esc(sh.tracking_url)}" target="_blank" rel="noopener">Track parcel ↗</a>` : ''}`);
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
      out.push({ tone: 'red', text: `The gift parcel needs checking: ${bad && bad.last_error ? bad.last_error : 'look at it under Products & delivery.'}`, act: '<button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="go-gift">Go to the parcel</button>' });
    }
    if (has('no_shippit')) out.push({ tone: 'amber', text: S.status.shippit.mode === 'live' ? 'Stock ordered, but the Shippit order wasn\'t made. Try that step again under Products & delivery.' : 'Stock ordered. Shippit is switched off for UGC, so create the Shippit order by hand and type its tracking number on the parcel.', act: '<button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="go-gift">Go to the parcel</button>' });
    if (has('link_problem')) out.push({ tone: 'amber', text: 'A link from the creator doesn\'t open. Replace it, or copy a message asking for access.', act: '<button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="go-content">Go to content</button>' });
    if (has('meta_failed')) out.push({ tone: 'red', text: 'A Meta upload failed. Nothing about it went live; retry it from Meta Upload.', act: '<button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="go-content">Go to content</button>' });
    return out.map((a) => `<div class="ugc-alert ugc-alert-${a.tone}"><span class="ugc-alert-icon" aria-hidden="true">!</span><span class="ugc-alert-text">${esc(a.text)}</span><span class="ugc-alert-acts">${a.act}</span></div>`).join('');
  }

  // ---------- content ----------
  function metaLine(item) {
    const m = item.meta;
    if (m.state === 'uploaded') return `<div class="ugc-metaline">${chip(m.by_hand ? 'On Meta' : 'In Meta', 'purple')}${m.ad_id ? `<span class="ugc-muted">Ad ${esc(m.ad_id)}</span>` : ''}${m.by_hand ? '<span class="ugc-muted">recorded by hand</span>' : ''}</div>`;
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
        <div class="ugc-item-main"><div class="ugc-item-title"><strong>${esc(item.label)}</strong> <span class="ugc-muted">· Not received${esc(due)}</span></div>${item.kind === 'raw' ? '<div class="ugc-muted">Raw footage: kept for editing, never sent to Meta.</div>' : ''}</div>
        <div class="ugc-item-acts">${j.content_folder_url ? `<button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="mark-received" data-deliverable="${esc(item.key)}">Mark received</button>` : ''}<button type="button" class="btn btn-ghost btn-sm" data-act="add-for" data-deliverable="${esc(item.key)}">Add link</button></div></div>`;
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

  // The creator's folder (a Google Drive folder, usually): the main place their content arrives, pasted once for the whole brief. Each video and the
  // raw footage is then marked received from it and reviewed on its own. Saving the folder doesn't mark anything received or approved.
  function folderHtml(j) {
    const f = j.content_folder_url;
    if (S.folderEdit || !f) {
      return `<form class="ugc-folder ugc-folder-edit" data-form="folder">
        <label class="ux-field ugc-folder-field"><span class="ugc-label">Creator's folder</span><input type="url" name="content_folder_url" value="${esc(f || '')}" placeholder="Paste their Google Drive folder link" maxlength="2000"></label>
        <div class="ugc-actions">${f ? '<button type="button" class="btn btn-ghost btn-sm" data-act="folder-cancel">Cancel</button>' : ''}<button type="submit" class="btn btn-primary btn-sm">Save folder</button></div></form>`;
    }
    const by = j.content_folder_set_at ? `Added${j.content_folder_set_by_name ? ` by ${j.content_folder_set_by_name}` : ''} ${when(j.content_folder_set_at)}` : '';
    return `<div class="ugc-folder">
      <div class="ugc-folder-text"><span class="ugc-label">Creator's folder</span><span>${esc(source(f) || 'Folder')}</span>${by ? `<span class="ugc-muted">${esc(by)}</span>` : ''}</div>
      <div class="ugc-folder-acts"><a class="btn btn-sm ugc-btn-black" href="${esc(f)}" target="_blank" rel="noopener">Open folder ↗</a><button type="button" class="ugc-linkbtn" data-act="folder-edit">Change link</button></div>
    </div>`;
  }

  // "0 of 1 edited videos received · Raw footage pending": edited videos and raw footage counted apart (raw footage is never an ad).
  function contentCounts(c) {
    const vids = c.items.filter((i) => i.kind !== 'raw');
    const raw = c.items.find((i) => i.kind === 'raw');
    const got = vids.filter((i) => i.current).length;
    const ok = vids.filter((i) => i.current && ['approved', 'sent_to_meta'].includes(i.current.status)).length;
    const parts = [`${got} of ${vids.length} edited ${vids.length === 1 ? 'video' : 'videos'} received${ok ? ` · ${ok} approved` : ''}`];
    if (raw) parts.push(raw.current ? `Raw footage ${['approved', 'sent_to_meta'].includes(raw.current.status) ? 'approved' : 'received'}` : 'Raw footage pending');
    return parts.join(' · ');
  }

  function renderContent(j) {
    const c = j.state.content;
    const keys = c.items.map((i) => i.key);
    const firstMissing = (c.items.find((i) => !i.current) || {}).key || '';
    const pickKey = S.addFor && keys.includes(S.addFor) ? S.addFor : firstMissing;
    const ready = c.meta_to_upload.length;
    const waiting = c.meta_ready.length - ready;
    const approvedAny = c.items.concat(c.extras).some((i) => i.for_meta !== false && i.current && ['approved', 'sent_to_meta'].includes(i.current.status));
    const metaStatus = ready ? '' : waiting ? `${plural(waiting, 'video')} in Meta Upload, waiting to be sent from there.` : approvedAny ? 'Approved videos are on Meta or on their way.' : '';
    const anything = c.items.some((i) => i.current) || c.extras.length;
    return `<section class="aib-card ugc-section${anything ? ' ugc-content-has' : ' ugc-content-empty'}" id="ugc-content">
      <div class="ugc-card-head"><h3 class="ugc-card-title">Content</h3><span class="ugc-muted">${esc(contentCounts(c))}</span></div>
      ${folderHtml(j)}
      <div class="ugc-items">${c.items.map((i) => renderItem(j, i)).join('')}</div>
      ${c.extras.length ? `<div class="ugc-label ugc-extras-head">Not matched to a deliverable</div><div class="ugc-items">${c.extras.map((i) => renderItem(j, i)).join('')}</div>` : ''}
      <details class="ugc-sep-link"${S.addFor ? ' open' : ''}><summary>Add an individual link</summary>
      <form class="ugc-add-content" data-form="content-add">
        <input type="url" name="url" placeholder="Dropbox, Drive or WeTransfer link" required aria-label="Link">
        <select name="deliverable" aria-label="Which deliverable">${c.items.map((i) => `<option value="${esc(i.key)}"${i.key === pickKey ? ' selected' : ''}>${esc(i.label)}${i.current ? ' (new version)' : ''}</option>`).join('')}<option value=""${pickKey ? '' : ' selected'}>Something extra</option></select>
        <input type="text" name="title" placeholder="Title (optional)" maxlength="255" aria-label="Title">
        <select name="kind" aria-label="Content type"><option value="video">Video</option><option value="image">Image</option></select>
        <button type="submit" class="btn btn-primary btn-sm">Add link</button>
      </form></details>
      ${ready ? `<div class="ugc-meta-bar"><button type="button" class="btn btn-primary btn-sm" data-act="meta-first">Upload to Meta</button><span class="ugc-muted">${esc(plural(ready, 'approved video'))} ready. It goes into Meta switched on, and runs once Meta has reviewed it.</span></div>` : metaStatus ? `<div class="ugc-muted ugc-meta-status">Meta: ${esc(metaStatus)}</div>` : ''}
    </section>`;
  }

  // ---------- products, delivery and the parcel ----------
  // A tracking link is offered only when it is a real web address.
  const trackUrl = (u) => (/^https:\/\/[^\s"'<>]+$/i.test(String(u || '')) ? String(u) : null);
  // Why the products can't be edited any more: said only as far as it is true (submitted to the warehouse, ordered, or just recorded).
  function productLock(shipments) {
    const live = (shipments || []).filter((s) => s.status !== 'cancelled');
    if (!live.length) return '';
    if (live.some((s) => s.tracking_number || ['shippit_created', 'in_transit', 'delivered'].includes(s.status))) return 'This order has been submitted to the warehouse. Products can no longer be edited here.';
    if (live.some((s) => s.am_order_id)) return 'This order has been placed in ApparelMagic. Products can no longer be edited here.';
    return 'A parcel is recorded for this brief, so its products can no longer be edited here.';
  }
  // A parcel's status as the page says it. Ordered only once ApparelMagic confirmed the order; a Shippit order or a printed label isn't shipped:
  // Shipped needs a dispatch date or a courier scan, Delivered a confirmed delivery.
  function shipStatus(s) {
    if (s.status === 'cancelled') return ['Cancelled', 'neutral'];
    if (s.status === 'delivered') return ['Delivered', 'green'];
    if (s.status === 'in_transit') return ['Shipped', 'blue'];
    if (s.status === 'needs_attention') return ['Needs attention', 'red'];
    if (s.am_order_id && !s.am_order_confirmed_at) return ['Checking order', 'amber'];
    if (s.status === 'shippit_created') return ['Awaiting pick & pack', 'blue'];
    if (s.status === 'am_ordered') return ['Ordered · not with the warehouse yet', 'amber'];
    return ['Not ordered · recorded only', 'neutral'];
  }
  const labelState = (s) => (!s.tracking_number ? '' : LABEL_PRINTED.has(s.tracking_state) || ['in_transit', 'delivered'].includes(s.status) ? 'Label printed. Shipped shows once the courier collects it.' : 'Label not printed yet (the warehouse prints it in Shippit)');

  function renderShipment(s) {
    const st = S.status;
    const [label, tone] = shipStatus(s);
    const confirmed = Boolean(s.am_order_id && s.am_order_confirmed_at);
    const sender = canSend();
    const acts = [];
    if (sender && st.apparelmagic.mode === 'live' && s.status === 'draft' && !s.am_order_id) {
      acts.push(`<select class="ugc-pick-select" data-pick-for="${s.id}" aria-label="How soon the warehouse picks it">${!s.pick_priority ? '<option value="">How soon to pick it?</option>' : ''}${Object.entries(PICK_LABEL).map(([k, v]) => `<option value="${k}"${s.pick_priority === k ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select>`);
      acts.push(`<button type="button" class="btn btn-primary btn-sm" data-act="ship-am" data-id="${s.id}">Place the ApparelMagic order</button>`);
    }
    if (st.apparelmagic.can_read && s.status !== 'cancelled' && !confirmed && (s.am_order_id || s.status === 'needs_attention')) acts.push(`<button type="button" class="btn btn-primary btn-sm" data-act="ship-check" data-id="${s.id}">Check order</button>`);
    if (sender && s.status === 'needs_attention' && !s.am_order_id && !s.tracking_number && s.po_checked_none_at) acts.push(`<button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="ship-release" data-id="${s.id}">No order found: allow ordering again</button>`);
    if (sender && st.shippit.mode === 'live' && confirmed && !s.tracking_number && s.status === 'am_ordered') acts.push(`<button type="button" class="btn btn-primary btn-sm" data-act="ship-shippit" data-id="${s.id}">Create the Shippit order</button>`);
    if (sender && s.status === 'needs_attention' && confirmed && !s.tracking_number) acts.push(`<button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="ship-release-shipping" data-id="${s.id}">Not in Shippit: allow the Shippit step again</button>`);
    if (trackUrl(s.tracking_url)) acts.push(`<a class="btn btn-ghost btn-sm ugc-btn-outline" href="${esc(trackUrl(s.tracking_url))}" target="_blank" rel="noopener">Track parcel ↗</a>`);
    if (s.tracking_number && st.shippit.can_track) acts.push(`<button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="ship-track" data-id="${s.id}">Refresh tracking</button>`);
    acts.push(`<button type="button" class="btn btn-ghost btn-sm" data-act="ship-record" data-id="${s.id}">${S.recordFor === s.id ? 'Close' : 'Record by hand'}</button>`);
    const maxDay = today();
    const record = S.recordFor === s.id ? `
      <form class="ugc-grid ugc-record" data-form="ship-record" data-id="${s.id}">
        <label class="ux-field">ApparelMagic order no.<input type="text" name="am_order_id" value="${esc(s.am_order_id || '')}" inputmode="numeric" maxlength="40"${confirmed ? ' readonly title="Confirmed in ApparelMagic: it can\'t be changed here"' : ''}></label>
        <label class="ux-field">Tracking number<input type="text" name="tracking_number" value="${esc(s.tracking_number || '')}" maxlength="60"></label>
        <label class="ux-field">Tracking link<input type="text" name="tracking_url" value="${esc(s.tracking_url || '')}" maxlength="2000"></label>
        <label class="ux-field">Dispatched on<input type="date" name="shipped_on" value="${esc(isoDay(s.shipped_on))}" max="${esc(maxDay)}"></label>
        <label class="ux-field">Expected arrival<input type="date" name="expected_delivery_on" value="${esc(isoDay(s.expected_delivery_on))}"></label>
        <label class="ux-field">Delivered on<input type="date" name="delivered_on" value="${esc(isoDay(s.delivered_on))}" max="${esc(maxDay)}"></label>
        <label class="ugc-check ugc-span2"><input type="checkbox" name="cancelled"${s.status === 'cancelled' ? ' checked' : ''}> This parcel was cancelled</label>
        <div class="ugc-muted ugc-span2">An order number is checked in ApparelMagic before the parcel shows as ordered. It shows as shipped only with a dispatch date or a courier scan.</div>
        <div class="ugc-actions ugc-span2"><button type="submit" class="btn btn-primary btn-sm">Save parcel</button></div>
      </form>` : '';
    const lines = (s.lines || []).map((l) => `${esc(nice(l.product_name))}${l.size ? ` (${esc(l.size)})` : ''} × ${esc(l.quantity)}`).join(', ');
    const trackingLabel = s.tracking_label || (s.tracking_state ? s.tracking_state.replace(/_/g, ' ') : '');
    const amText = s.am_order_id ? `ApparelMagic #${esc(s.am_order_id)}${confirmed ? (s.am_order_date ? ` · created ${esc(fmtDay(s.am_order_date))}` : '') : ' · not confirmed yet'}` : '';
    return `<div class="ugc-ship" id="ugc-ship-${s.id}">
      <div class="ugc-ship-head"><strong>${esc(s.customer_po)}</strong> ${chip(label, tone)}
        ${amText ? `<span class="ugc-muted">${amText}</span>` : ''}
        ${s.tracking_number ? `<span class="ugc-muted">Tracking ${esc(s.tracking_number)}${trackingLabel ? ` · ${esc(trackingLabel)}` : ''}</span>` : ''}
        ${s.delivered_on ? `<span class="ugc-muted">Delivered ${esc(fmtDay(s.delivered_on))}</span>` : s.expected_delivery_on ? `<span class="ugc-muted">Expected ${esc(fmtDay(s.expected_delivery_on))}</span>` : ''}
      </div>
      <div class="ugc-muted">${lines}${s.parcel_grams ? ` · ${(s.parcel_grams / 1000).toFixed(2)} kg` : ''}${s.pick_priority ? ` · ${esc(PICK_LABEL[s.pick_priority] || s.pick_priority)}` : ''}</div>
      ${labelState(s) && !['in_transit', 'delivered', 'cancelled'].includes(s.status) ? `<div class="ugc-muted">${esc(labelState(s))}</div>` : ''}
      ${s.status === 'am_ordered' && !s.tracking_number ? `<div class="ugc-muted">The ApparelMagic order stands. The Shippit order isn't made yet, so the warehouse can't pick it.</div>` : ''}
      ${s.status === 'draft' && !s.am_order_id ? `<div class="ugc-muted">Recorded only: nothing was sent to ApparelMagic or Shippit. ${st.apparelmagic.mode === 'live' ? 'Placing the order first checks ApparelMagic for an order with this Customer PO, so one raised by hand is never doubled.' : 'Raise the order by hand under WNDRR UGC with this Customer PO, then type its number here: it is checked in ApparelMagic.'}</div>` : ''}
      ${s.card_message ? `<div class="ugc-muted ugc-card-note">Card: ${esc(s.card_message)}</div>` : ''}
      ${s.last_error ? `<div class="ugc-warn">${esc(s.last_error)}</div>` : ''}
      ${s.tracking_error ? `<div class="ugc-caution">Couldn't refresh tracking: ${esc(s.tracking_error)}</div>` : ''}
      <div class="ugc-actions ugc-actions-left">${acts.join('')}</div>
      ${record}
    </div>`;
  }

  // Products & delivery: the products (with stock), where the parcel goes, Review warehouse order once there is something to send, then the parcel.
  function renderGift(j) {
    const live = (j.shipments || []).filter((s) => s.status !== 'cancelled');
    const locked = live.length > 0;
    const c = S.creator;
    const review = !locked && j.products.length && !j.state.closed && !j.deleted_at;
    const headPrimary = (primaryAction(j) || {}).act === 'send-gift';
    const where = c ? [[c.suburb, c.state, c.postcode].filter(Boolean).join(' '), abroad(c)].filter(Boolean).join(', ') : '';
    const delivery = locked ? '' : j.address_ok === false
      ? `<div class="ugc-pdeliver ugc-red">No delivery address yet: it's needed before the order can go to the warehouse. <button type="button" class="ugc-linkbtn" data-act="edit-creator">Add their address</button></div>`
      : `<div class="ugc-pdeliver ugc-muted">Delivers to ${esc(c && c.name ? c.name : j.creator_name)}${where ? `, ${esc(where)}` : ''} · <button type="button" class="ugc-linkbtn" data-act="edit-creator">Edit address</button>${abroad(c) ? `<div>${ABROAD_NOTE}</div>` : ''}</div>`;
    return `<section class="aib-card ugc-section" id="ugc-gift">
      <div class="ugc-card-head"><h3 class="ugc-card-title">Products & delivery</h3>${review ? `<button type="button" class="btn btn-sm ${headPrimary ? 'btn-ghost ugc-btn-outline' : 'ugc-btn-black'}" data-act="send-gift">Review warehouse order</button>` : ''}</div>
      ${mentionHtml()}
      ${productListHtml('job', { locked, empty: 'No products yet: search for them, or add them from a screenshot.' })}
      ${locked ? `<div class="ugc-muted ugc-card-help">${esc(productLock(j.shipments))}</div>` : ''}
      ${delivery}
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
        ${j.address_ok === false && !j.state.shipping.any ? '<dt>Address</dt><dd><span class="ugc-red">Missing: needed before the order can go to the warehouse</span></dd>' : ''}
      </dl>
      <button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="open-creator" data-id="${j.creator_id}">View creator</button>
    </section>`;
  }

  // The creator-facing brief for a saved brief (the brief page's Brief card and the Creator view). The builder uses draftModel, from what is on screen.
  const deliverablesText = B.deliverablesText;
  const productView = B.productView;
  const jobModel = (j) => B.jobModel(j, { today: today() });
  function draftModel(d) {
    return {
      guided: true, dueOn: d.due, audience: d.audience, concept: B.conceptText(d.angle, d.concept), creative: d.creative,
      videos: Number(d.videos) || 0, hookVariations: Number(d.hookVariations) || 0, cleanEdit: d.cleanEdit, extra: d.showExtra ? d.extra : '',
      creatorName: d.creator.name, deliverables: deliverablesText(d.videos, d.raw), due: d.due ? fmtDay(d.due) : '', raw: d.raw,
      brief: d.brief, sections: d.sections, include: d.include, avoid: d.avoid,
      references: d.refs, // v3.0.1: every complete link is shared (ugcBrief.refUrl)
      products: d.products.map(productView),
    };
  }

  // The brief in a line: its angle, what it asks for, and whether it is still a draft or was sent (sending is separate from the gift).
  function renderBriefCard(j) {
    const model = jobModel(j);
    const empty = B.isEmpty(model);
    const b = j.brief || {};
    const hooks = (b.hooks || []).filter((x) => String(x || '').trim()).length;
    const points = B.points(j.mention_notes).length;
    const scripts = B.scriptsOf(b, j.brief_sections).length;
    const parts = [hooks ? plural(hooks, 'hook') : '', points ? plural(points, 'note') : '', scripts ? plural(scripts, 'script') : ''].filter(Boolean);
    const angle = conceptLabel(j);
    const direction = String(j.creative_direction || '').replace(/\s+/g, ' ').trim();
    const state = j.brief_sent_at ? chip(`Sent ${fmtDay(isoDay(j.brief_sent_at))}`, 'green') : chip(empty ? 'Not started' : 'Draft', 'neutral');
    return `<section class="aib-card ugc-side">
      <div class="ugc-card-head"><h3 class="ugc-card-title">Brief</h3>${state}</div>
      <div class="ugc-brief-mode"><strong>${esc(angle || j.audience || (empty ? 'Nothing written yet' : 'Creative brief'))}</strong></div>
      ${direction ? `<div class="ugc-brief-dir">${esc(direction.length > 180 ? `${direction.slice(0, 180).trim()}…` : direction)}</div>` : ''}
      ${parts.length ? `<div class="ugc-muted">${esc(parts.join(' · '))}</div>` : ''}
      ${j.brief_sent_at && j.brief_sent_by_name ? `<div class="ugc-muted ugc-brief-sent">Sent by ${esc(j.brief_sent_by_name)} ${esc(when(j.brief_sent_at))}</div>` : ''}
      ${emailHistoryHtml(j.emails, j.id, { limit: 2 })}
      ${empty ? '' : `<div class="ugc-actions ugc-actions-left"><button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="view-brief">Creator view</button>${B.hasSpecifics(model) && !j.deleted_at ? '<button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="brief-email">Preview &amp; email</button>' : ''}</div>`}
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
        <dt>Deliverables</dt><dd>${esc(deliverablesText(j.videos_requested, j.raw_footage, { hooks: j.hook_variations, clean: j.clean_edit }))}</dd>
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
  // The builder holds the brief on the page until it is saved: a new brief only exists once Save draft (or Save & continue, or Preview & email) is
  // pressed. Everything on it saves in one go (PUT /briefs/:id/builder, or POST /briefs for a new one). Saving never sends the brief, orders,
  // ships or uploads anything. v3.3.1: the approved Creator Guide covers the brand, the general do's and don'ts and how to film, so the builder
  // asks only for what is personal to this creator: what they send, the products, who it is for, the concept and one creative direction. Hooks,
  // scripts, references, specific notes and other deliverables appear only when someone adds them. The agreed fee and the instructions for Claude
  // are for the team; the creator sees only what the preview shows.
  const arr = (a) => (Array.isArray(a) ? [...a] : []);
  const textOf = (b) => ({
    hooks: arr(b.hooks), scripts: arr(b.scripts).map((x) => ({ title: x.title || '', text: x.text || '' })),
    script: arr(b.script).map((x) => ({ beat: x.beat || '', line: x.line || '', shot: x.shot || '' })), // an older brief's: kept, never shown
    shots: arr(b.shots), dos: arr(b.dos), donts: arr(b.donts), caption_ideas: arr(b.caption_ideas),
  });
  const filledList = (a) => arr(a).some((x) => String((typeof x === 'string' ? x : x && x.text) || '').trim());
  const hasRate = (c) => Boolean(c) && c.rate_per_video != null && c.rate_per_video !== '';
  const suggestedFee = (c, videos) => (hasRate(c) ? Math.round(Number(c.rate_per_video) * (Number(videos) || 1) * 100) / 100 : null);
  const feeText = (n) => (n == null || n === '' ? '' : String(Number(n)));
  const creatorBits = (c) => ({ id: c.id, name: c.name, instagram_handle: c.instagram_handle || null, creator_type: c.creator_type || null, status: c.status || null, profile_image_url: c.profile_image_url || null, rate_per_video: c.rate_per_video, top_size: c.top_size, bottom_alpha_size: c.bottom_alpha_size, bottom_waist_size: c.bottom_waist_size, avatars: arr(c.avatars) });
  const withKey = (list, key, on) => B.KEYS.filter((k) => (k === key ? on : list.includes(k)));
  const PART = { hooks: 'These hooks are', captions: 'These caption ideas are' };
  const MAX_ROWS = { hooks: 12, scripts: 6, refs: 20 };

  function resetBuilderState() {
    S.dirty = false; S.ai = null; S.saveState = null; S.fieldErrors = {}; S.productSearch = false; S.pick = null; S.stock = null;
    S.fold = { aiNotes: false };
  }

  // A new brief: raw footage asked for, and the fee suggested from their rate. Nothing is saved yet.
  function newDraft(creator) {
    const fee = suggestedFee(creator, 1);
    return {
      id: null, creator: creatorBits(creator), lockedCreator: '', videos: 1, hookVariations: 0, raw: true, cleanEdit: false, extra: '', showExtra: false,
      due: '', fee: feeText(fee), feeAuto: fee != null,
      audience: '', angle: '', concept: '', creative: '', direction: '',
      brief: textOf({}), sections: ['hooks'], include: '', avoid: '', showNotes: false, showCaptions: false,
      guidelines: null, brandNotes: '', includeBrand: false, refs: [], leftovers: [],
      products: [], productsChanged: false, aiDrafted: false, locked: false, model: null, status: 'draft', sentAt: null,
    };
  }

  // What an older brief shared that the new form has no place for: its own Do's & don'ts, brand notes, shots and a script that was switched off.
  // It all stays stored; the builder says so and can copy it into Specific notes.
  function leftoversOf(j, had) {
    if (Number(j.brief_format) === 2) return [];
    const b = j.brief || {};
    const out = [];
    const add = (label, lines) => { const l = lines.map((x) => String(x || '').trim()).filter(Boolean); if (l.length) out.push({ label, lines: l }); };
    if (j.guidelines_source !== 'defaults' && had.includes('dos_donts')) add("its own Do's & don'ts", [...arr(b.dos).filter((t) => String(t).trim()).map((t) => `Do: ${t}`), ...arr(b.donts).filter((t) => String(t).trim()).map((t) => `Don't: ${t}`)]);
    if (j.include_brand_notes) add('brand notes', B.points(j.brand_notes));
    add('shots', [...arr(b.shots), ...arr(b.script).map((x) => x && x.shot)]);
    if (!had.includes('script')) add('a script that was switched off', arr(b.script).map((x) => (x && x.line ? [x.beat, x.line].filter(Boolean).join(': ') : '')));
    return out;
  }

  // A saved brief, as it is. An older brief's step-by-step script opens as one written script, and hooks or captions someone switched off stay
  // unshared, which the editor says beside them.
  function draftFrom(j, creator) {
    const shipped = (j.shipments || []).some((s) => s.status !== 'cancelled');
    const styling = B.ANGLES.find((a) => a.concept && String(j.concept || '').toUpperCase() === a.concept);
    const angle = j.angle || (styling ? styling.key : '');
    const brief = textOf(j.brief || {});
    const had = B.sectionsOf(j.brief_sections, j.brief || {});
    brief.scripts = B.scriptsOf(j.brief || {}, had);
    let sections = had.filter((k) => k !== 'script' && k !== 'shots');
    if (!B.hasText(brief, 'hooks')) sections = withKey(sections, 'hooks', true);
    return {
      id: j.id, creator: creator && creator.id === j.creator_id ? creatorBits(creator) : { id: j.creator_id, name: j.creator_name, instagram_handle: j.instagram_handle, avatars: [] },
      lockedCreator: shipped ? 'a parcel is recorded for this brief' : (j.content || []).length ? 'content has been received' : '',
      videos: j.videos_requested || 1, hookVariations: j.hook_variations || 0, raw: Boolean(j.raw_footage), cleanEdit: Boolean(j.clean_edit),
      extra: j.extra_deliverables || '', showExtra: Boolean(j.extra_deliverables), due: isoDay(j.due_date), fee: feeText(j.fee), feeAuto: false,
      audience: j.audience || '', angle, concept: angle ? '' : j.concept || '', creative: j.creative_direction || '', direction: j.direction || '',
      brief, sections, include: j.mention_notes || '', avoid: j.avoid_notes || '', showNotes: Boolean(j.mention_notes || j.avoid_notes), showCaptions: B.hasText(brief, 'captions'),
      guidelines: j.guidelines_source || null, brandNotes: j.brand_notes || '', includeBrand: Boolean(j.include_brand_notes),
      refs: arr(j.reference_links).map((r) => ({ url: r.url || '', label: r.label || '' })), leftovers: leftoversOf(j, had),
      products: (j.products || []).map((p) => ({ id: p.id, style_code: p.style_code, product_name: p.product_name, colour: p.colour, size: p.size || '', quantity: p.quantity, image_url: p.image_url || null })),
      productsChanged: Boolean(j.products_changed_at), aiDrafted: Boolean(j.brief_generated_at), locked: shipped, lockNote: productLock(j.shipments),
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

  // A number with + and − beside it. key: the draft's field; min and max as the server checks them.
  const STEP = { videos: [1, 20], hookVariations: [0, 20] };
  const stepper = (key, label, value, err) => `<div class="ugc-stat"><label class="ugc-stat-label" for="ugc-b-${key}">${label}</label>
      <span class="ugc-stepper"><input type="number" id="ugc-b-${key}" min="${STEP[key][0]}" max="${STEP[key][1]}" data-b="${key}" value="${esc(value)}"><button type="button" data-act="b-step" data-key="${key}" data-by="1" aria-label="${label}: one more">+</button><button type="button" data-act="b-step" data-key="${key}" data-by="-1" aria-label="${label}: one fewer">−</button></span>${fieldErr(err)}</div>`;
  function renderAssign() {
    const d = S.draft;
    const c = d.creator;
    const lock = d.lockedCreator;
    const menu = dotsMenu(`More for ${c.name}`, `<button type="button" data-act="b-change-creator"${lock ? ' disabled' : ''}>Change creator</button>${lock ? `<div class="ugc-menu-note">Can't change: ${esc(lock)}. Start a new brief for the other creator.</div>` : ''}`);
    const handle = c.instagram_handle ? `@${String(c.instagram_handle).replace(/^@/, '')}` : '';
    const img = c.profile_image_url ? `<img src="${esc(c.profile_image_url)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : '';
    return `<div class="ugc-assign-who"><span class="ugc-cm-avatar">${img}<span>${esc(initials(c.name))}</span></span>
        <div class="ugc-assign-name"><strong>${esc(c.name)}</strong>${handle ? `<span class="ugc-muted">${esc(handle)}</span>` : ''}</div>
        ${menu}${fieldErr('creator_id')}</div>
      ${stepper('videos', 'Edited videos', d.videos, 'videos_requested')}
      ${stepper('hookVariations', 'Extra hook variations', d.hookVariations, 'hook_variations')}
      <div class="ugc-stat"><label class="ugc-stat-label" for="ugc-b-due">Content due</label><input type="date" id="ugc-b-due" class="ugc-stat-box" data-b="due" value="${esc(d.due)}">${fieldErr('due_date')}</div>
      <div class="ugc-stat"><label class="ugc-stat-label" for="ugc-b-fee">Agreed fee (AUD) · internal</label><span class="ugc-stat-box ugc-stat-money"><span aria-hidden="true">$</span><input type="text" id="ugc-b-fee" inputmode="decimal" data-b="fee" value="${esc(d.fee)}" placeholder="Not set"></span><span class="ugc-stat-note" id="ugc-fee-hint">${esc(feeHint(d))}</span>${fieldErr('fee')}</div>`;
  }

  // What they hand over besides the edited videos and hooks above.
  function renderDeliver() {
    const d = S.draft;
    const tick = (key, label, on) => `<label class="ugc-tick"><input type="checkbox" data-b="${key}"${on ? ' checked' : ''}><span>${label}</span></label>`;
    return `<div class="ugc-ed-head"><h2 class="ugc-h2">Deliverables</h2><span class="ugc-muted">Specific to this brief</span></div>
      <div class="ugc-ticks">${tick('raw', 'Original raw footage', d.raw)}${tick('cleanEdit', 'Clean edit (no captions)', d.cleanEdit)}${tick('showExtra', 'Other', d.showExtra)}</div>
      ${d.showExtra ? `<label class="ugc-f"><span class="ugc-f-label">Additional deliverables</span><textarea data-b="extra" rows="2" maxlength="2000" placeholder="One per line, e.g. 3 still photos in the outfit.">${esc(d.extra)}</textarea>${fieldErr('extra_deliverables')}</label>` : ''}`;
  }

  // The UGC angles, then the shared concepts shown in sentence case ("IKEA store try on"). The saved value is the concept's own name.
  function angleSelect(d) {
    const concepts = (S.concepts || []).map((c) => c.name).filter((n) => n && !B.ANGLES.some((a) => a.concept && a.concept === String(n).toUpperCase()));
    if (d.concept && !concepts.includes(d.concept)) concepts.unshift(d.concept);
    const cur = d.angle ? `angle:${d.angle}` : d.concept ? `concept:${d.concept}` : '';
    const opt = (v, label) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(label)}</option>`;
    return `<select data-b="angle"><option value="">None</option>
      <optgroup label="UGC angles">${B.ANGLES.map((a) => opt(`angle:${a.key}`, a.label)).join('')}</optgroup>
      ${concepts.length ? `<optgroup label="Other concepts">${concepts.map((n) => opt(`concept:${n}`, B.sentenceCase(n))).join('')}</optgroup>` : ''}</select>`;
  }
  // Who it is for: typed, or picked from the avatars already used on creator profiles (this creator's own first). Never filled in by itself: an
  // avatar on a profile is the team's note, and this line goes to the creator.
  function audienceOptions(d) {
    const own = arr(d.creator.avatars);
    const all = [...own, ...((S.tagOptions || {}).avatars || []).filter((t) => !own.some((o) => sameTag(o, t)))];
    return all.map((t) => `<option value="${esc(t)}"></option>`).join('');
  }

  // Rows of one-line text (hooks, and an older brief's caption ideas), each with its × to remove it.
  function rowsHtml(key, items, label) {
    const ph = PLACEHOLDER[key];
    return items.map((v, i) => `<div class="ugc-listrow"><input type="text" data-list="${key}" data-i="${i}" value="${esc(v)}" placeholder="${esc(Array.isArray(ph) ? ph[i] || ph[0] : ph || '')}" maxlength="400" aria-label="${label} ${i + 1}"><button type="button" class="ugc-x" data-act="list-remove" data-list="${key}" data-i="${i}" aria-label="Remove ${label.toLowerCase()} ${i + 1}">×</button></div>`).join('');
  }
  // An older brief's part that was switched off but still has text: kept, not shared, and said so here.
  function offNote(key) {
    const d = S.draft;
    if (d.sections.includes(key) || !B.hasText(d.brief, key)) return '';
    return `<div class="ugc-offnote">${esc(PART[key])} not shared with the creator: switched off in an earlier version of this brief. <button type="button" class="ugc-linkbtn ugc-linkbtn-sm" data-act="b-share" data-key="${key}">Share with the creator</button></div>`;
  }
  function leftoverNote() {
    const d = S.draft;
    const have = new Set(B.points(d.include).map((t) => t.toLowerCase()));
    const left = d.leftovers.filter((x) => x.lines.some((l) => !have.has(l.toLowerCase())));
    if (!left.length) return '';
    const names = left.map((x) => x.label);
    return `<div class="ugc-offnote">This brief has ${esc(names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0])} from an earlier version. The Creator Guide now covers the general rules, so ${names.length > 1 || /s$|'ts$/.test(names[0]) ? "they aren't" : "it isn't"} sent. <button type="button" class="ugc-linkbtn ugc-linkbtn-sm" data-act="b-leftovers">Copy to Specific notes</button></div>`;
  }

  function hooksEditor(d) {
    if (!d.brief.hooks.length) return '';
    return `<div class="ugc-f" data-part="hooks"><span class="ugc-f-label">Suggested hook${d.brief.hooks.length > 1 ? 's' : ''}</span>${offNote('hooks')}<div class="ugc-listed">${rowsHtml('hooks', d.brief.hooks, 'Hook')}</div></div>`;
  }
  function scriptsEditor(d) {
    const many = d.brief.scripts.length > 1;
    return d.brief.scripts.map((x, i) => `<div class="ugc-f ugc-scriptbox" data-part="script">
      <div class="ugc-f-row"><span class="ugc-f-label">Script${many ? ` ${i + 1}` : ''}</span><button type="button" class="ugc-x" data-act="script-remove" data-i="${i}" aria-label="Remove script${many ? ` ${i + 1}` : ''}">×</button></div>
      <input type="text" data-script="${i}" data-field="title" value="${esc(x.title)}" maxlength="80" placeholder="Name (optional), e.g. Video 1" aria-label="Script ${i + 1} name">
      <textarea data-script="${i}" data-field="text" rows="7" maxlength="12000" placeholder="Write it as they'd say it. Put what they do in [square brackets]." aria-label="Script ${i + 1}">${esc(x.text)}</textarea></div>`).join('');
  }
  // A reference row's message, beside the box it is about. Kept in S.fieldErrors as ref:<row>.
  const refErr = (i) => { const m = S.fieldErrors && S.fieldErrors[`ref:${i}`]; return m ? `<div class="ugc-field-error ugc-ref-error" id="ugc-ref-err-${i}" role="alert">${esc(m)}</div>` : ''; };
  function refsEditor(d) {
    if (!d.refs.length) return '';
    return `<div class="ugc-f" data-part="refs"><span class="ugc-f-label">Reference videos and links</span>
      <div class="ugc-listed">${d.refs.map((r, i) => { const bad = Boolean(S.fieldErrors && S.fieldErrors[`ref:${i}`]); return `<div class="ugc-refitem"><div class="ugc-listrow ugc-refrow"><input type="text" inputmode="url" autocomplete="off" spellcheck="false" data-ref="${i}" data-field="url" value="${esc(r.url)}" placeholder="https://…" aria-label="Reference ${i + 1} link"${bad ? ` aria-invalid="true" aria-describedby="ugc-ref-err-${i}"` : ''}><input type="text" data-ref="${i}" data-field="label" value="${esc(r.label)}" placeholder="What to look at (optional)" maxlength="80" aria-label="Reference ${i + 1} label"><button type="button" class="ugc-x" data-act="b-ref-remove" data-i="${i}" aria-label="Remove reference ${i + 1}">×</button></div>${refErr(i)}</div>`; }).join('')}</div>${fieldErr('reference_links')}</div>`;
  }
  function notesEditor(d) {
    if (!d.showNotes) return '';
    return `<div class="ugc-f" data-part="notes"><div class="ugc-f-row"><span class="ugc-f-label">Specific notes</span><button type="button" class="ugc-x" data-act="notes-remove" aria-label="Remove specific notes">×</button></div>
      <textarea data-note="include" rows="3" maxlength="4000" placeholder="One per line, e.g. Show the back print in the first three seconds." aria-label="Specific instructions">${esc(d.include)}</textarea>${fieldErr('mention_notes')}</div>
      <label class="ugc-f"><span class="ugc-f-label">Things to avoid</span><textarea data-note="avoid" rows="2" maxlength="4000" placeholder="One per line, e.g. Don't mention the price.">${esc(d.avoid)}</textarea>${fieldErr('avoid_notes')}</label>`;
  }
  function captionsEditor(d) {
    if (!d.showCaptions) return '';
    return `<div class="ugc-f" data-part="captions"><span class="ugc-f-label">Caption ideas</span>${offNote('captions')}<div class="ugc-listed">${rowsHtml('caption_ideas', d.brief.caption_ideas, 'Caption')}</div></div>`;
  }

  const SUGGESTION_LABEL = { direction: 'What should they create?', hooks: 'Hooks', scripts: 'Script', include: 'Specific notes', caption_ideas: 'Caption ideas' };
  function suggestionHtml(k, v) {
    if (k === 'direction') return `<div class="ugc-ai-text">${esc(v)}</div>`;
    if (k === 'scripts') return v.map((x) => `<div class="ugc-ai-text">${esc(x.text)}</div>`).join('');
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
    const add = (act, label, off) => (off ? '' : `<button type="button" class="btn btn-sm ugc-btn-outline ugc-btn-add" data-act="${act}">+ ${label}</button>`);
    return `
      <div class="ugc-ed-head"><h2 class="ugc-h2">Creative direction</h2>
        <button type="button" class="btn btn-sm ugc-btn-soft ugc-btn-ai" data-act="brief-ai"${aiReady ? '' : ' disabled title="Claude is not set up on this server (ANTHROPIC_API_KEY)"'}${S.ai && S.ai.busy ? ' disabled' : ''}>${icon('sparkle')}Draft with AI</button></div>
      ${d.productsChanged ? '<div class="ugc-caution ugc-prod-changed"><span>The products changed after Claude\'s draft. Check the brief still fits them.</span><button type="button" class="btn btn-ghost btn-sm" data-act="b-products-ok">Checked</button></div>' : ''}
      ${renderAiPanel()}
      ${leftoverNote()}
      <div class="ugc-two ugc-ed-two">
        <label class="ugc-f"><span class="ugc-f-label">Target audience / avatar</span><input type="text" data-b="audience" list="ugc-audience-list" value="${esc(d.audience)}" maxlength="200" autocomplete="off" placeholder="Type it, or pick an avatar"><datalist id="ugc-audience-list">${audienceOptions(d)}</datalist>${fieldErr('audience')}</label>
        <label class="ugc-f"><span class="ugc-f-label">Concept or angle <span class="ugc-f-opt">(optional)</span></span>${angleSelect(d)}${fieldErr('angle')}</label>
      </div>
      <label class="ugc-f"><span class="ugc-f-label">What should they create?</span><textarea data-b="creative" rows="6" maxlength="8000" placeholder="e.g. Style both tees your own way. Show how they fit on-body and how you'd wear them day to day.">${esc(d.creative)}</textarea>${fieldErr('creative_direction')}</label>
      ${hooksEditor(d)}
      ${scriptsEditor(d)}
      ${refsEditor(d)}
      ${notesEditor(d)}
      ${captionsEditor(d)}
      <div class="ugc-ed-adds"><span class="ugc-muted">Add only if needed</span>
        ${add('b-add-hook', 'Hook', d.brief.hooks.length >= MAX_ROWS.hooks)}${add('b-add-script', 'Script', d.brief.scripts.length >= MAX_ROWS.scripts)}${add('b-ref-add', 'Reference', d.refs.length >= MAX_ROWS.refs)}${add('b-add-notes', 'Specific notes', d.showNotes)}</div>
      <details class="ugc-aiinst"${S.fold.aiNotes || d.direction.trim() ? ' open' : ''}><summary data-act="b-fold" data-fold="aiNotes"><span class="ugc-f-label">Instructions for Claude</span><span class="ugc-muted ugc-aiinst-note">${icon('lock')}Not shared with the creator</span><span class="ugc-chev" aria-hidden="true"></span></summary>
        <textarea data-b="direction" rows="2" maxlength="4000" placeholder="Used only by Draft with AI: the feeling, the moment, the must-show detail." aria-label="Instructions for Claude">${esc(d.direction)}</textarea>${fieldErr('direction')}</details>`;
  }

  // One block of the creator's brief. kind: list, lines, links, products (and, for a brief sent before v3.3.1, steps and guidelines).
  function blockHtml(bl) {
    let body;
    if (bl.kind === 'steps') body = `<ol class="ugc-cv-steps">${bl.items.map((x) => `<li>${x.beat ? `<strong>${esc(x.beat)}:</strong> ` : ''}${esc(x.line)}</li>`).join('')}</ol>`;
    else if (bl.kind === 'guidelines') {
      const col = (label, items, ic, tone) => (items.length ? `<div class="ugc-cv-dd-col"><h5 class="ugc-cv-dd-${tone}">${icon(ic)}${label}</h5><ul>${items.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div>` : '');
      body = `<div class="ugc-cv-dd">${col("Do's", bl.dos, 'checkc', 'do')}${col("Don'ts", bl.donts, 'xc', 'dont')}</div>`;
    } else if (bl.kind === 'lines') body = bl.items.map((t) => `<p>${esc(t)}</p>`).join('');
    else if (bl.kind === 'links') body = `<ul>${bl.items.map((r) => `<li><a href="${esc(r.url)}" target="_blank" rel="noopener"${r.label ? ` title="${esc(r.url)}"` : ''}>${esc(r.label || r.url)}</a></li>`).join('')}</ul>`; // v3.0.1: the label is the link's text
    else if (bl.kind === 'products') body = `<div class="ugc-cv-prods">${bl.items.map((p) => `<div class="ugc-cv-prod">${photo(p.style, 'sm')}<span>${esc(p.text)}</span></div>`).join('')}</div>`;
    else body = `<ul>${bl.items.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`;
    return `<div class="ugc-cv-block ugc-cv-${bl.key}"><h4>${esc(bl.label)}</h4>${body}</div>`;
  }

  // The creator's brief, as it will read and in the order it is copied.
  function cvBody(model, { placeholder = false } = {}) {
    const { head, blocks, foot } = B.build(model);
    const [, title, ...lines] = head;
    // Only the builder's preview carries the placeholder; it is never part of the copied, emailed or PDF brief (those are built from the model).
    const noDirection = placeholder && !B.hasSpecifics(model);
    const empty = noDirection ? '<div class="ugc-cv-block ugc-cv-direction"><h4>Creative direction</h4><div class="ugc-cv-empty ugc-cv-placeholder" data-preview-only><span>What they should create will appear here as you write it.</span></div></div>' : '';
    if (!model.guided) {
      return `<img class="ugc-cv-logo" src="/brand/wndrr-wordmark.png" alt="WNDRR" width="727" height="241">
      <h3 class="ugc-cv-title">${esc(title)}</h3>
      ${lines.map((l) => `<div class="ugc-cv-meta">${esc(l)}</div>`).join('')}
      <div class="ugc-creator-blocks">${blocks.map(blockHtml).join('')}</div>
      ${foot.length ? `<div class="ugc-cv-foot">${foot.map((l) => `<p>${esc(l)}</p>`).join('')}</div>` : ''}`;
    }
    // Who it is for and the concept sit side by side, as on the PDF.
    const pair = blocks.filter((bl) => bl.key === 'audience' || bl.key === 'concept');
    const parts = [];
    blocks.forEach((bl) => {
      if (bl === pair[0]) parts.push(`<div class="ugc-cv-pair">${pair.map(blockHtml).join('')}</div>`);
      else if (!pair.includes(bl)) { if (bl.key === 'deliverables' && empty) parts.push(empty); parts.push(blockHtml(bl)); }
    });
    return `<div class="ugc-cv-band"><img src="/brand/wndrr-wordmark.png" alt="WNDRR" width="727" height="241"><span class="ugc-cv-band-tag">WNDRR UGC</span>
        <h3>${esc(title)}</h3><span class="ugc-cv-band-due">${lines.map(esc).join(' · ')}</span></div>
      <div class="ugc-creator-blocks">${parts.join('')}</div>`;
  }

  const NOT_READY = 'Say what they should create first';
  // The one PDF that goes with the email, or what is missing before it can be made.
  function attachHtml(d) {
    const g = guideNow();
    if (S.guide && !g) {
      return `<h3 class="ugc-attach-h">Email attachment</h3><div class="ugc-caution">The Creator Guide hasn't been added yet, so the PDF can't be made. ${S.guide.can_replace ? '<button type="button" class="ugc-linkbtn" data-act="guide-open">Add the Creator Guide</button>' : 'Ask an admin to add it.'}</div>`;
    }
    return `<h3 class="ugc-attach-h">Email attachment</h3>
      <div class="ugc-mail-att"><span class="ugc-mail-pdf">PDF</span><div><strong>${esc(B.pdfName(d.creator.name))}</strong><div class="ugc-muted">The Creator Guide with ${esc(first(d.creator.name))}'s own pages inside</div></div>${chip('One PDF', 'green')}</div>
      <div class="ugc-muted ugc-attach-note">Made from this brief and attached when you email it. <button type="button" class="ugc-linkbtn ugc-linkbtn-sm" data-act="guide-open">Creator Guide${g ? ` · version ${esc(g.version)}` : ''}</button></div>`;
  }
  function previewHtml() {
    const d = S.draft;
    const model = draftModel(d);
    return `<div class="ugc-cv-top"><div><h2 class="ugc-h2">Creator preview</h2><span class="ugc-muted">Personalised creative brief</span></div><button type="button" class="btn btn-sm ugc-btn-outline ugc-btn-pdf" data-act="brief-pdf"${B.hasSpecifics(model) ? '' : ` disabled title="${NOT_READY}"`}>Preview PDF</button></div>
      <div class="ugc-cv-scroll"><div class="ugc-cv-paper">${cvBody(model, { placeholder: true })}</div></div>
      <div class="ugc-attach">${attachHtml(d)}</div>`;
  }

  function renderBuilderProducts() {
    const d = S.draft;
    return `<div class="ugc-ed-head"><h2 class="ugc-h2">Products</h2><span class="ugc-muted">From ApparelMagic</span></div>
      ${mentionHtml()}
      ${productListHtml('builder', { locked: d.locked, empty: 'No products added yet.' })}
      ${d.locked ? `<div class="ugc-muted ugc-card-help">${esc(d.lockNote || '')}</div>` : ''}
      ${fieldErr('products')}`;
  }

  // Saved or unsaved, shown once (in the bar at the bottom).
  function saveStateHtml() {
    const s = S.saveState;
    if (s && s.saving) return '<span class="ugc-muted">Saving…</span>';
    if (s && s.error) return '<span class="ugc-red">Not saved</span>';
    if (S.dirty) return '<span class="ugc-muted">Unsaved changes</span>';
    if (s && s.at) return `<span class="ugc-muted">Saved ${esc(timeOnly(s.at))}</span>`;
    return S.draft && !S.draft.id ? '<span class="ugc-muted">Not saved yet</span>' : '';
  }

  function bbarHtml() {
    const d = S.draft;
    const general = S.fieldErrors && S.fieldErrors._;
    const busy = S.saveState && S.saveState.saving;
    const ready = B.hasSpecifics(draftModel(d));
    const state = saveStateHtml();
    return `<div class="ugc-bbar-text"><span class="ugc-muted">${d.sentAt ? `Sent ${esc(fmtDay(isoDay(d.sentAt)))}` : 'Draft · Not sent'}</span>${state ? `<span class="ugc-muted" aria-hidden="true"> · </span><span class="ugc-save-state">${state}</span>` : ''}${general ? `<div class="ugc-field-error" role="alert">${esc(general)}</div>` : ''}</div>
      <div class="ugc-bbar-acts">
        <button type="button" class="btn ugc-btn-grey" data-act="brief-save"${busy ? ' disabled' : ''}>Save draft</button>
        <button type="button" class="btn ugc-btn-grey" data-act="brief-continue"${busy ? ' disabled' : ''}>Save &amp; continue</button>
        <button type="button" class="btn ugc-btn-black" data-act="brief-email"${busy || !ready ? ' disabled' : ''}${ready ? '' : ` title="${NOT_READY}"`}>Preview &amp; email</button></div>`;
  }

  function renderBuilder() {
    const d = S.draft;
    const j = S.job;
    const saved = Boolean(d.id && j);
    const status = !d.id ? chip('Draft') : d.sentAt ? chip(`Sent ${fmtDay(isoDay(d.sentAt))}`, 'green') : chip(JOB_LABEL[d.status] || 'Draft', d.status === 'draft' ? 'neutral' : 'blue');
    const menu = `<button type="button" data-act="brief-copy">Copy as text</button>${saved ? `<button type="button" data-act="brief-sent">${d.sentAt ? 'Mark as sent again' : 'Mark as sent another way'}</button><button type="button" class="ugc-danger" data-act="brief-delete" data-id="${d.id}">Delete brief</button>` : ''}`;
    return `
      <div class="ugc-bhead">
        <div><div class="ugc-crumbs"><a href="#" data-act="to-home">UGC</a><span>/</span><a href="#" data-act="to-jobs">Briefs</a><span>/</span>${saved && !j.is_draft ? `<a href="#" data-act="to-job">${esc(d.creator.name)}</a>` : `<a href="#" data-act="open-creator" data-id="${d.creator.id}">${esc(d.creator.name)}</a>`}</div>
          <h1>Build the brief ${status}</h1>
          <p class="ugc-muted ugc-bhead-sub">Personalise this collaboration. The WNDRR Creator Guide is included automatically.</p></div>
        <div class="ugc-head-actions">${dotsMenu('Brief actions', menu)}<button type="button" class="btn ugc-btn-outline ugc-btn-back" data-act="to-jobs">Back to briefs</button></div>
      </div>
      <section class="aib-card ugc-assign" id="ugc-assign" aria-label="Creator and assignment">${renderAssign()}</section>
      <div class="ugc-builder">
        <div class="ugc-builder-main">
          <section class="aib-card ugc-bcard" id="ugc-deliver" aria-label="Deliverables">${renderDeliver()}</section>
          <section class="aib-card ugc-bcard ugc-bproducts" id="ugc-bproducts" aria-label="Products">${renderBuilderProducts()}</section>
          <section class="aib-card ugc-bcard ugc-editor" id="ugc-editor" aria-label="Creative direction">${renderEditor()}</section>
        </div>
        <section class="aib-card ugc-creator-view" id="ugc-preview-pane" aria-label="Creator preview">${previewHtml()}</section>
      </div>
      <div class="ugc-bbar" id="ugc-bbar">${bbarHtml()}</div>`;
  }

  function refreshBuilderBits({ editor = false, assign = false, products = false, deliver = false } = {}) {
    if (S.view !== 'brief' || !S.draft) return;
    const set = (id, html) => { const el = document.getElementById(id); if (el) el.innerHTML = html; };
    if (editor) set('ugc-editor', renderEditor());
    if (deliver) set('ugc-deliver', renderDeliver());
    if (assign) set('ugc-assign', renderAssign());
    if (products) set('ugc-bproducts', renderBuilderProducts());
    const was = (document.querySelector('#ugc-preview-pane .ugc-cv-scroll') || {}).scrollTop || 0; // typing never jumps the preview to its top
    set('ugc-preview-pane', previewHtml());
    const now = document.querySelector('#ugc-preview-pane .ugc-cv-scroll');
    if (now && was) now.scrollTop = was;
    set('ugc-bbar', bbarHtml());
    const hint = document.getElementById('ugc-fee-hint');
    if (hint) hint.textContent = feeHint(S.draft);
  }
  function touched() {
    S.dirty = true;
    if (S.saveState && !S.saveState.saving) S.saveState = null;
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
    const h = Number(d.hookVariations);
    if (!Number.isInteger(h) || h < 0 || h > 20) errs.hook_variations = 'Between 0 and 20 extra hooks.';
    const fee = String(d.fee).replace(/[$,\s]/g, '');
    if (fee !== '' && (!Number.isFinite(Number(fee)) || Number(fee) < 0)) errs.fee = "Type the fee as a number, like 250, or 0 for gift only. Leave it empty if it isn't agreed yet.";
    // v3.0.1: each link is checked on its own row, and the message sits beside it; an empty row is left out, never an error
    d.refs.forEach((r, i) => { const p = B.refProblem(r); if (p) errs[`ref:${i}`] = p.message; });
    return errs;
  }

  function builderPayload(d) {
    const a = B.angleOf(d.angle);
    return {
      creator_id: d.creator.id, brief_format: 2, videos_requested: Number(d.videos), hook_variations: Number(d.hookVariations) || 0, raw_footage: d.raw, clean_edit: d.cleanEdit,
      extra_deliverables: d.showExtra ? d.extra : '', due_date: d.due || null, fee: String(d.fee).replace(/[$,\s]/g, ''),
      audience: d.audience, angle: d.angle || null, concept: a ? a.concept || null : d.concept || null, creative_direction: d.creative, direction: d.direction,
      brief: d.brief, sections: d.sections, mention_notes: d.include, avoid_notes: d.avoid,
      // an older brief's own Do's & don'ts and brand notes stay stored as they were (they are no longer sent); a new brief has none
      guidelines_source: d.guidelines, brand_notes: d.brandNotes, include_brand_notes: d.includeBrand, include_references: true, // v3.0.1: references are always shared
      reference_links: d.refs.filter((r) => r.url.trim() || r.label.trim()).map((r) => ({ url: r.url.trim(), label: r.label.trim() })),
      products: d.products.map((p) => ({ id: p.id || undefined, style_code: p.style_code, product_name: p.product_name, colour: p.colour, size: p.size, quantity: Number(p.quantity) || 1, image_url: p.image_url || undefined })),
      products_changed: d.productsChanged, model: d.model || undefined,
    };
  }

  // Save draft, Save & continue and Preview & email. On a problem nothing on the page changes: the message sits beside the field, or above the buttons.
  async function saveBrief() {
    const d = S.draft;
    const all = { editor: true, assign: true, products: true, deliver: true };
    const errs = checkDraft(d);
    if (Object.keys(errs).length) {
      S.fieldErrors = errs;
      S.saveState = { error: true };
      refreshBuilderBits(all);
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
      S.job = res.brief;
      S.draft = draftFrom(res.brief, d.creator);
      S.draft.leftovers = d.leftovers; // still offered after a save, until they are copied or the brief is opened again
      S.draft.products.forEach((p) => { if (sizes.has(p.style_code)) p.sizes = sizes.get(p.style_code); });
      S.dirty = false;
      S.saveState = { at: new Date() };
      render();
      return true;
    } catch (err) {
      const field = err.data && err.data.field;
      const row = field === 'reference_links' && Number.isInteger(err.data.index) ? `ref:${err.data.index}` : null; // v3.0.1: beside that link
      S.fieldErrors = { [row || field || '_']: err.message || 'Something went wrong.' };
      S.saveState = { error: true };
      refreshBuilderBits(all);
      toast(`The brief wasn't saved: ${err.message || 'something went wrong'}. Your changes are still here.`, true);
      return false;
    }
  }

  // Claude drafts "What should they create?", and the hooks, script, notes or captions when the brief has them, from what is on screen; products
  // are optional. An empty part takes the draft; a part with text gets a suggestion beside it and only changes when someone uses it.
  // On a failure nothing changes.
  const isFilled = (d, k) => (k === 'direction' ? Boolean(d.creative.trim()) : k === 'include' ? Boolean(d.include.trim()) : filledList(d.brief[k]));
  function applySuggestion(d, k, v, mode) {
    const joined = (mine, text, gap) => (mode === 'add' && mine.trim() ? `${mine.replace(/\s+$/, '')}${gap}${text}` : text);
    if (k === 'direction') { d.creative = joined(d.creative, v, '\n\n'); return; }
    if (k === 'include') { d.include = joined(d.include, v.join('\n'), '\n'); d.showNotes = true; return; }
    const mine = d.brief[k].filter((x) => filledList([x]));
    const items = k === 'scripts' ? v.map((x) => ({ title: x.title || '', text: x.text || '' })) : v;
    d.brief[k] = (mode === 'add' ? [...mine, ...items] : items).slice(0, MAX_ROWS[k] || 20);
    const part = { hooks: 'hooks', caption_ideas: 'captions' }[k];
    if (part && mode !== 'add') d.sections = withKey(d.sections, part, true);
  }
  async function draftWithAi() {
    const d = S.draft;
    const want = ['direction', d.brief.hooks.length ? 'hooks' : '', d.brief.scripts.length ? 'scripts' : '', d.showNotes ? 'include' : '', d.showCaptions ? 'captions' : ''].filter(Boolean);
    S.ai = { busy: true };
    refreshBuilderBits({ editor: true });
    try {
      const out = await call('/brief-draft', 'POST', {
        creator_id: d.creator.id, angle: d.angle || null, concept: d.concept || null, audience: d.audience, creative_direction: d.creative, direction: d.direction,
        videos_requested: Number(d.videos) || 1, hook_variations: Number(d.hookVariations) || 0, raw_footage: d.raw,
        sections: want, mention_notes: d.include, avoid_notes: d.avoid,
        products: d.products.map((p) => ({ style_code: p.style_code, product_name: p.product_name, colour: p.colour, size: p.size })),
      });
      if (!S.draft || S.draft !== d) return; // left the builder meanwhile
      const keys = Object.keys(out.suggestion || {}).filter((k) => SUGGESTION_LABEL[k] && out.suggestion[k] && out.suggestion[k].length);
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

  // An older brief's leftovers, copied into Specific notes (one point each) when someone asks. Points already there aren't added twice.
  function copyLeftovers() {
    const d = S.draft;
    const have = new Set(B.points(d.include).map((t) => t.toLowerCase()));
    const lines = d.leftovers.flatMap((x) => x.lines).filter((l) => !have.has(l.toLowerCase()));
    if (!lines.length) return;
    d.include = [d.include.replace(/\s+$/, ''), ...lines].filter(Boolean).join('\n');
    d.showNotes = true;
    touched();
    refreshBuilderBits({ editor: true });
    toast(`${plural(lines.length, 'point')} copied to Specific notes. Save to keep ${lines.length === 1 ? 'it' : 'them'}.`);
  }

  // ---------- the Creator Guide ----------
  // The approved PDF every brief goes out in (lib/ugc/guide.js): anyone here can view and download it, an admin adds the next version.
  const guideNow = () => (S.guide && S.guide.versions && S.guide.versions[0]) || null;
  async function loadGuide(force) {
    if (S.guide && !force) return;
    try { S.guide = await call('/guide'); } catch (err) { if (force) throw err; }
  }
  async function openGuide() {
    await loadGuide(true);
    S.modal = { kind: 'guide', error: null, uploading: false };
    renderGuideModal();
  }
  const guidePdf = (g, extra = '') => `/api/ugc/guide/pdf?version=${g.version}${extra}`;
  function renderGuideModal() {
    const m = S.modal;
    if (!m || m.kind !== 'guide') return;
    const [now, ...older] = S.guide.versions;
    const about = (g) => [`Version ${g.version}`, plural(g.pages, 'page'), kb(Number(g.bytes))].join(' · ');
    const added = (g) => `Added ${esc(when(g.created_at))}${g.uploaded_by_name ? ` by ${esc(g.uploaded_by_name)}` : ''}${g.note ? ` · ${esc(g.note)}` : ''}`;
    const current = now ? `<div class="ugc-mail-att"><span class="ugc-mail-pdf">PDF</span><div><strong>${esc(now.file_name)}</strong><div class="ugc-muted">${esc(about(now))}</div><div class="ugc-muted">${added(now)}</div></div>
        <a class="btn btn-ghost btn-sm ugc-btn-outline" href="${guidePdf(now)}" target="_blank" rel="noopener">View ↗</a><a class="btn btn-ghost btn-sm ugc-btn-outline" href="${guidePdf(now, '&download=1')}">Download</a></div>
      ${now.numbered_pages < now.pages ? `<div class="ugc-muted">Page numbers were found on ${now.numbered_pages} of its ${now.pages} pages. The others are numbered in the usual corner.</div>` : ''}
      <div class="ugc-muted">Every creator gets this guide as one PDF, with their name on the cover and their own pages after it. Its wording, photos and design are never changed. <a class="ugc-linkbtn" href="/api/ugc/guide/sample" target="_blank" rel="noopener">See a sample brief ↗</a></div>`
      : `<div class="ugc-caution">The Creator Guide hasn't been added yet, so briefs can't be emailed.${S.guide.can_replace ? ' Add the approved PDF below.' : ' Ask an admin to add it.'}</div>`;
    const form = S.guide.can_replace ? `<form data-form="guide" class="ugc-guideform">
        <strong>${now ? 'Replace it with a newer approved version' : 'Add the approved guide'}</strong>
        ${m.error ? `<div class="ugc-warn" role="alert">${esc(m.error)}</div>` : ''}
        <label class="ux-field">PDF, landscape, up to 20 MB<input type="file" name="file" accept="application/pdf,.pdf"${m.uploading ? ' disabled' : ''}></label>
        <label class="ux-field">What changed <span class="ux-field-opt">Optional</span><input type="text" name="note" maxlength="500" value="${esc(m.note || '')}"${m.uploading ? ' disabled' : ''}></label>
        ${now ? '<div class="ugc-muted">Briefs emailed from then on use it. Briefs already sent keep the PDF that went.</div>' : ''}
        <div class="ugc-actions"><button type="submit" class="btn btn-primary btn-sm"${m.uploading ? ' disabled' : ''}>${m.uploading ? 'Checking the PDF…' : now ? 'Use this version' : 'Add the guide'}</button></div></form>` : '';
    const past = older.length ? `<details class="ugc-guide-past"><summary>Earlier versions (${older.length})</summary><ul class="ugc-mail-history">${older.map((g) => `<li><span>${esc(about(g))}</span> <span class="ugc-muted">${added(g)}</span> <a class="ugc-linkbtn" href="${guidePdf(g)}" target="_blank" rel="noopener">View ↗</a><a class="ugc-linkbtn" href="${guidePdf(g, '&download=1')}">Download</a></li>`).join('')}</ul></details>` : '';
    showModal(`${modalHead('Creator Guide', 'The master PDF every creator brief is built from.')}<div class="modal-body ugc-guidebox">${current}${form}${past}</div>`, 'mid');
  }
  async function uploadGuide(form) {
    const m = S.modal;
    const file = form.querySelector('[name=file]').files[0];
    m.note = form.querySelector('[name=note]').value.trim();
    m.error = null;
    if (!file) { m.error = 'Choose the PDF first.'; renderGuideModal(); return; }
    if (file.size > 20 * 1024 * 1024) { m.error = 'That PDF is over 20 MB, which is too big to email to a creator. Export a smaller copy.'; renderGuideModal(); return; }
    m.uploading = true;
    renderGuideModal();
    try {
      S.guide = await api('/ugc/guide', { method: 'POST', body: file, headers: { 'Content-Type': 'application/pdf', 'X-File-Name': encodeURIComponent(file.name), 'X-Guide-Note': encodeURIComponent(m.note) } });
      m.note = '';
      toast(`The Creator Guide is now version ${guideNow().version}. New briefs use it.`);
    } catch (err) { m.error = err.message || "The PDF couldn't be added."; }
    m.uploading = false;
    if (S.modal === m) renderGuideModal();
    refreshBuilderBits();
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
      el.addEventListener('keydown', onTagKey);
      // a Genre or Avatar picked from the suggestions is added straight away, and so is everything before a comma (typed or pasted)
      el.addEventListener('input', (e) => {
        const t = e.target;
        if (!(t.dataset && t.dataset.tagInput) || !t.value) return;
        const wrap = t.closest('[data-tags]');
        if (t.value.includes(',')) {
          const rest = t.value.slice(t.value.lastIndexOf(',') + 1);
          t.value = t.value.slice(0, t.value.lastIndexOf(','));
          addTypedTags(wrap);
          t.value = rest.replace(/^\s+/, '');
          return;
        }
        if ((!e.inputType || e.inputType === 'insertReplacementText') && [...t.list.options].some((o) => o.value === t.value)) addTypedTags(wrap);
      });
      // v3.0.1: the email composer's draft is kept as it is typed, so it is there after the PDF preview or a reload of this tab
      el.addEventListener('input', (e) => { if (/^mail_(to|subject|intro)$/.test(e.target.name || '')) readEmailForm(); });
      el.addEventListener('input', (e) => creatorFormInput(e.target));
    }
    return el;
  }
  function showModal(html, size, cls) {
    const el = modalEl();
    const box = el.querySelector('.ugc-modal');
    box.className = `modal ux-modal ugc-modal${size === 'wide' ? ' ugc-modal-wide' : size === 'mid' ? ' ugc-modal-mid' : ''}${cls ? ` ${cls}` : ''}`;
    box.innerHTML = html;
    openModal('ugc-modal');
  }
  function hideModal() { S.modal = null; closeModal('ugc-modal'); }
  const modalHead = (title, sub) => `<div class="modal-header"><div><h3>${esc(title)}</h3>${sub ? `<div class="ugc-muted ugc-modal-sub">${esc(sub)}</div>` : ''}</div><button type="button" class="modal-close" data-act="modal-close" aria-label="Close">&times;</button></div>`;

  // ---------- creator ----------
  // v3.2.6 profile layout: one wide modal with a fixed header and footer, the middle scrolling. Every field, name and rule is unchanged.
  const ICONS = {
    chart: '<line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/>',
    user: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
    camera: '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>',
    wallet: '<path d="M20 12V8H6a2 2 0 0 1 0-4h12v4"/><path d="M4 6v12a2 2 0 0 0 2 2h14v-4"/><path d="M18 12a2 2 0 0 0 0 4h4v-4z"/>',
    shirt: '<path d="M20.38 3.46 16 2a4 4 0 0 1-8 0L3.62 3.46a2 2 0 0 0-1.34 2.23l.58 3.47a1 1 0 0 0 .99.84H6v10c0 1.1.9 2 2 2h8a2 2 0 0 0 2-2V10h2.15a1 1 0 0 0 .99-.84l.58-3.47a2 2 0 0 0-1.34-2.23z"/>',
    truck: '<rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/>',
    note: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>',
    layers: '<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>',
    clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
    mail: '<path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/>',
    phone: '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/>',
    instagram: '<rect x="2" y="2" width="20" height="20" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1"/>',
    tiktok: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
    external: '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>',
    down: '<polyline points="6 9 12 15 18 9"/>',
    right: '<polyline points="9 18 15 12 9 6"/>',
    trash: '<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>',
    plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
    video: '<polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2"/>',
    calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>',
    coins: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/>',
    sparkle: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 15l.7 1.8 1.8.7-1.8.7L19 20l-.7-1.8-1.8-.7 1.8-.7z"/>',
    film: '<rect x="2" y="2" width="20" height="20" rx="2.18"/><line x1="7" y1="2" x2="7" y2="22"/><line x1="17" y1="2" x2="17" y2="22"/><line x1="2" y1="12" x2="22" y2="12"/><line x1="2" y1="7" x2="7" y2="7"/><line x1="2" y1="17" x2="7" y2="17"/><line x1="17" y1="17" x2="22" y2="17"/><line x1="17" y1="7" x2="22" y2="7"/>',
    checkc: '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/>',
    xc: '<circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
    eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>',
    copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  };
  const icon = (name, cls = '') => `<svg class="ugc-ico${cls ? ` ${cls}` : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
  const TYPE_LABEL = { prospect: 'New creator', trial: 'Trial creator', rotational: 'Existing creator', retained: 'Monthly retainer' };
  const RELATIONSHIP_LABEL = { active: 'Active', inactive: 'Inactive', archived: 'Archived' };
  const creatorTypeOf = (c) => (c && (c.creator_type || (c.status === 'prospect' ? 'prospect' : 'rotational'))) || null;
  // A handle or a link becomes the profile's address; anything that isn't one gives no link.
  function socialUrl(kind, value) {
    const v = String(value || '').trim();
    if (!v) return null;
    if (/^https?:\/\/\S+$/i.test(v)) return v;
    const h = v.replace(/^@/, '');
    if (!/^[A-Za-z0-9._]{1,60}$/.test(h)) return null;
    return kind === 'tiktok' ? `https://www.tiktok.com/@${h}` : `https://www.instagram.com/${h}`;
  }
  const SHIP_NAMES = ['address_line1', 'address_line2', 'suburb', 'state', 'postcode', 'country'];
  const shipSummary = (get) => {
    const street = [get('address_line1'), get('address_line2')].map((s) => String(s || '').trim()).filter(Boolean).join(', ');
    const place = [get('suburb'), get('state'), get('postcode')].map((s) => String(s || '').trim()).filter(Boolean).join(' ');
    if (!street && !place) return ''; // a country alone isn't an address
    return [street, place, String(get('country') || '').trim()].filter(Boolean).join(', ');
  };
  const section = (ic, title, body, cls = '', head = '') => `<section class="ugc-cm-sec${cls ? ` ${cls}` : ''}"><div class="ugc-cm-sechead"><h4>${icon(ic)}${esc(title)}</h4>${head}</div>${body}</section>`;
  const socialField = (kind, label, value) => {
    const url = socialUrl(kind, value);
    return `<div class="ux-field"><label for="ugc-cm-${kind}">${label}</label>
      <span class="ugc-cm-icofield">${icon(kind, 'ugc-cm-fico')}<input type="text" id="ugc-cm-${kind}" name="${kind}_handle" value="${esc(value || '')}" maxlength="100" placeholder="@handle" data-social="${kind}" autocomplete="off">
      <a class="ugc-cm-ext" data-ext="${kind}" href="${url ? esc(url) : '#'}" target="_blank" rel="noopener"${url ? '' : ' hidden'} title="Open ${label}" aria-label="Open ${label} profile">${icon('external')}</a></span></div>`;
  };

  function creatorForm(c) {
    const v = (k) => esc(c && c[k] != null ? c[k] : '');
    const country = c ? c.country : '';
    const au = isAu(country);
    const summary = shipSummary((k) => (c ? c[k] : ''));
    const open = !summary; // nothing on file: the fields are open to fill in
    return `<form data-form="creator" id="ugc-creator-form" class="ugc-cm-form">
      <section class="ugc-cm-sec">
        <div class="ugc-cm-sechead"><h4>${icon('user')}Contact details</h4></div>
        <div class="ugc-cm-grid2">
          <label class="ux-field">Name<input type="text" name="name" value="${v('name')}" required maxlength="255"></label>
          <label class="ux-field">Status<select name="status">${options(['prospect', 'active', 'paused', 'archived'], c ? c.status : 'prospect', CREATOR_LABEL)}</select></label>
          <div class="ux-field"><label for="ugc-cm-email">Email</label><span class="ugc-cm-icofield">${icon('mail', 'ugc-cm-fico')}<input type="email" id="ugc-cm-email" name="email" value="${v('email')}" maxlength="255"></span></div>
          <div class="ux-field"><label for="ugc-cm-phone">Phone</label><span class="ugc-cm-icofield">${icon('phone', 'ugc-cm-fico')}<input type="text" id="ugc-cm-phone" name="phone" value="${v('phone')}" maxlength="50"></span></div>
          ${socialField('instagram', 'Instagram', c && c.instagram_handle)}
          ${socialField('tiktok', 'TikTok', c && c.tiktok_handle)}
        </div>
      </section>
      <div class="ugc-cm-cols">
        <section class="ugc-cm-card">
          <div class="ugc-cm-sechead"><h4>${icon('camera')}Creator information</h4></div>
          <div class="ugc-cm-stack">
            ${tagField('genres', (c && c.genres) || [])}
            ${tagField('avatars', (c && c.avatars) || [])}
          </div>
        </section>
        <section class="ugc-cm-card">
          <div class="ugc-cm-sechead"><h4>${icon('wallet')}Rates &amp; pricing</h4></div>
          <div class="ugc-cm-grid2 ugc-cm-tight">
            <label class="ux-field">UGC video rate (AUD)<input type="text" name="rate_per_video" value="${v('rate_per_video')}" inputmode="decimal" placeholder="Optional"></label>
            <label class="ux-field">Reel / post rate (AUD)<input type="text" name="reel_rate" value="${v('reel_rate')}" inputmode="decimal" placeholder="Optional"></label>
            <label class="ux-field ugc-cm-wide">Rate notes<textarea name="rate_notes" rows="2" maxlength="1000" placeholder="e.g. 3 videos for $800, or free">${v('rate_notes')}</textarea></label>
          </div>
        </section>
        <section class="ugc-cm-card">
          <div class="ugc-cm-sechead"><h4>${icon('shirt')}Clothing sizes</h4></div>
          <div class="ugc-cm-grid3">
            <label class="ux-field">Top size<select name="top_size"><option value=""></option>${options(sizesWith(c && c.top_size), c ? c.top_size : '')}</select></label>
            <label class="ux-field">Bottom size<select name="bottom_alpha_size"><option value=""></option>${options(sizesWith(c && c.bottom_alpha_size), c ? c.bottom_alpha_size : '')}</select></label>
            <label class="ux-field">Waist<input type="text" name="bottom_waist_size" value="${v('bottom_waist_size')}" maxlength="20" inputmode="numeric" placeholder="e.g. 30"></label>
          </div>
        </section>
        <section class="ugc-cm-card ugc-cm-ship" data-ship data-open="${open ? '1' : '0'}">
          <button type="button" class="ugc-cm-shiphead" data-act="ship-toggle" aria-expanded="${open ? 'true' : 'false'}" aria-controls="ugc-cm-shipfields">
            <h4>${icon('truck')}Shipping details</h4>${icon('down', 'ugc-cm-chev')}
          </button>
          <div class="ugc-cm-shipsum" data-ship-sum>${summary ? esc(summary) : '<span class="ugc-muted">No address yet</span>'}</div>
          <div class="ugc-cm-grid2 ugc-cm-shipfields" id="ugc-cm-shipfields"${open ? '' : ' hidden'}>
            <label class="ux-field ugc-cm-wide">Address<input type="text" name="address_line1" value="${v('address_line1')}" maxlength="255" autocomplete="off"></label>
            <label class="ux-field">Address line 2<input type="text" name="address_line2" value="${v('address_line2')}" maxlength="255" autocomplete="off"></label>
            <label class="ux-field" data-addr="suburb">${au ? 'Suburb' : 'Suburb or town'}<input type="text" name="suburb" value="${v('suburb')}" maxlength="120" autocomplete="off"></label>
            ${stateField(country, c ? c.state : '')}
            <label class="ux-field">Postcode<input type="text" name="postcode" value="${v('postcode')}" maxlength="12" inputmode="${au || /^new zealand$/i.test(String(country).trim()) ? 'numeric' : 'text'}" autocomplete="off"></label>
            <label class="ux-field ugc-cm-wide">Country<select name="country">${countryOptions(country)}</select></label>
            <div class="ugc-cm-wide ugc-muted ugc-addr-note" data-addr="note"${au ? ' hidden' : ''}>${ABROAD_NOTE}</div>
          </div>
        </section>
      </div>
      <section class="ugc-cm-sec">
        <div class="ugc-cm-sechead"><h4>${icon('note')}Notes</h4></div>
        <label class="ux-field ugc-cm-notes"><span class="ugc-sr">Notes</span><textarea name="notes" rows="3" maxlength="4000">${v('notes')}</textarea></label>
      </section>
    </form>`;
  }

  // The five Meta numbers over the stored data (nothing new is calculated here). Redrawn in place when they arrive, so typing isn't lost.
  function perfHtml(c, perf) {
    const cell = (value, label) => `<div class="ugc-cm-stat"><strong>${value}</strong><span>${label}</span></div>`;
    const loading = !perf;
    const p = perf || {};
    return `<div class="ugc-cm-sechead"><h4>${icon('chart')}Ad performance</h4><span class="ugc-cm-period">${loading ? '' : `Last ${esc(p.days)} days`}</span></div>
      <div class="ugc-cm-stats${loading ? ' is-loading' : ''}">
        ${cell(loading ? '–' : p.ads, 'Ads on Meta')}
        ${cell(loading ? '–' : money(p.spend) || '$0', 'Spend')}
        ${cell(loading ? '–' : p.purchases, 'Purchases')}
        ${cell(loading || p.roas == null ? '–' : `${p.roas}×`, 'ROAS')}
        ${cell(loading || p.cpa == null ? '–' : money(p.cpa), 'CPA')}
      </div>
      <div class="ugc-muted ugc-cm-note">${loading ? 'Loading Meta results…' : `From the stored Meta data: ads Ad Matching names ${esc(c.name)} as Creator, plus ads made from their content.`}</div>`;
  }

  function creatorHead(c, m) {
    if (!c) return `<div class="modal-header ugc-cm-head"><div class="ugc-cm-who"><span class="ugc-cm-avatar" aria-hidden="true">${icon('plus')}</span><div><h3>Add a UGC creator</h3><div class="ugc-cm-sub">Add their details now; rates, sizes and briefs can follow.</div></div></div><button type="button" class="modal-close ugc-cm-close" data-act="modal-close" aria-label="Close">&times;</button></div>`;
    const rel = c.relationship || (c.status === 'archived' ? 'archived' : 'active');
    const handle = c.instagram_handle ? `@${String(c.instagram_handle).replace(/^@/, '')}` : (c.tiktok_handle ? `TikTok @${String(c.tiktok_handle).replace(/^@/, '')}` : '');
    const sub = [handle, TYPE_LABEL[creatorTypeOf(c)]].filter(Boolean).join(' · ');
    const img = c.profile_image_url ? `<img src="${esc(c.profile_image_url)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : '';
    return `<div class="modal-header ugc-cm-head"><div class="ugc-cm-who"><span class="ugc-cm-avatar">${img}<span>${esc(initials(c.name))}</span></span>
      <div><h3>${esc(c.name)}</h3>${sub ? `<div class="ugc-cm-sub">${esc(sub)}</div>` : ''}</div></div>
      <div class="ugc-cm-headr"><span class="ugc-cm-state ugc-cm-state-${esc(rel)}" title="${esc(c.relationship_note || '')}"><i></i>${esc(RELATIONSHIP_LABEL[rel] || rel)}</span>
      <button type="button" class="modal-close ugc-cm-close" data-act="modal-close" aria-label="Close">&times;</button></div></div>`;
  }

  function renderCreatorModal() {
    const m = S.modal;
    const c = m.creator;
    const showMore = c && !m.thenGift;
    const jobs = (m.briefs || []).map((b) => `<a href="#" class="ugc-cm-brief" data-act="open-job" data-id="${b.id}"><i aria-hidden="true"></i><span class="ugc-cm-bname">${esc(b.short_label || b.label || b.title || 'Brief')}</span>${chip(b.state ? b.state.stage.label : JOB_LABEL[b.status], b.state ? b.state.stage.tone : 'neutral')}${icon('right', 'ugc-cm-go')}</a>`).join('');
    const newBrief = c && c.status !== 'archived' ? `<button type="button" class="btn btn-ghost btn-sm ugc-cm-newbrief" data-act="new-brief" data-creator="${c.id}">${icon('plus')}New brief</button>` : '';
    const history = showMore && (m.events || []).length
      ? `<details class="ugc-cm-sec ugc-cm-history"><summary><h4>${icon('clock')}History</h4>${icon('down', 'ugc-cm-chev')}</summary><ul class="ugc-history">${m.events.map((e) => `<li><span class="ugc-muted">${esc(when(e.created_at))}${e.user_name ? ` · ${esc(e.user_name)}` : ''}</span> ${esc(e.message)}</li>`).join('')}</ul></details>`
      : '';
    const foot = `<div class="ugc-modal-foot ugc-cm-foot">
      ${c && c.id ? `<button type="button" class="btn btn-sm ugc-cm-delete" data-act="creator-delete">${icon('trash')}Delete</button>` : '<span></span>'}
      <div class="ugc-cm-footr"><button type="button" class="btn btn-ghost btn-sm" data-act="modal-close">Cancel</button>
      <button type="submit" form="ugc-creator-form" class="btn btn-primary btn-sm">${c && c.id ? 'Save changes' : 'Add creator'}</button></div></div>`;
    showModal(`
      ${creatorHead(c, m)}
      <div class="modal-body ugc-cm-body">
        ${m.thenBrief ? `<div class="ugc-muted ugc-then-brief">${m.thenBrief.mode === 'change' ? 'Once they\'re added, they\'re put on the brief you\'re building.' : 'Once they\'re added, their brief opens.'}</div>` : ''}
        ${m.thenGift ? '<div class="ugc-muted ugc-then-brief">Saving takes you back to the gift check, with the address checked again.</div>' : ''}
        ${showMore ? `<section class="ugc-cm-sec ugc-cm-perf" id="ugc-cm-perf">${perfHtml(c, m.perf)}</section>` : ''}
        ${creatorForm(c || (m.thenBrief ? { status: 'active' } : null))}
        ${showMore ? section('layers', 'Briefs', jobs ? `<div class="ugc-cm-briefs">${jobs}</div>` : '<div class="ugc-muted">No briefs yet.</div>', '', newBrief) : ''}
        ${showMore && (m.emails || []).length ? section('mail', 'Sent briefs', emailHistoryHtml(m.emails, null, { limit: 50 })) : ''}
        ${history}
      </div>
      ${foot}`, null, 'ugc-modal-creator');
    const form = document.getElementById('ugc-creator-form');
    if (form) form.dataset.snap = creatorSnapshot(form);
  }

  // What the form holds right now, to tell whether anything was changed since it opened.
  const creatorSnapshot = (form) => JSON.stringify([...new FormData(form).entries()].map(([k, val]) => [k, typeof val === 'string' ? val : '']));
  function creatorDirty() {
    const form = document.getElementById('ugc-creator-form');
    if (!form) return false;
    return [...form.querySelectorAll('[data-tag-input]')].some((i) => i.value.trim()) || creatorSnapshot(form) !== form.dataset.snap;
  }
  // The address summary and the social links follow what is typed.
  function creatorFormInput(t) {
    const form = t.form;
    if (!form || form.dataset.form !== 'creator') return;
    if (t.dataset && t.dataset.social) {
      const a = form.querySelector(`[data-ext="${t.dataset.social}"]`);
      const url = socialUrl(t.dataset.social, t.value);
      if (a) { a.hidden = !url; a.href = url || '#'; }
    }
    if (SHIP_NAMES.includes(t.name)) {
      const sum = form.querySelector('[data-ship-sum]');
      const text = shipSummary((k) => (form.elements[k] ? form.elements[k].value : ''));
      if (sum) sum.innerHTML = text ? esc(text) : '<span class="ugc-muted">No address yet</span>';
    }
  }
  function toggleShipping(btn) {
    const card = btn.closest('[data-ship]');
    const open = card.dataset.open !== '1';
    card.dataset.open = open ? '1' : '0';
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    card.querySelector('.ugc-cm-shipfields').hidden = !open;
  }

  async function openCreator(id, extra = {}) {
    if (!S.tagOptions) await loadTagOptions();
    if (!id) { S.modal = { kind: 'creator', creator: null, ...extra }; renderCreatorModal(); return; }
    const { creator, briefs, events, emails } = await call(`/creators/${id}`);
    S.modal = { kind: 'creator', creator, briefs, events, emails, perf: null, ...extra };
    renderCreatorModal();
    if (extra.thenGift) return;
    // The results are drawn into their own block, so anything already typed in the form stays.
    const showPerf = (perf) => {
      if (!(S.modal && S.modal.creator && S.modal.creator.id === id)) return;
      S.modal.perf = perf;
      const box = document.getElementById('ugc-cm-perf');
      if (box) box.innerHTML = perfHtml(S.modal.creator, perf);
    };
    call(`/creators/${id}/performance`).then(({ performance }) => showPerf(performance)).catch(() => showPerf({ ads: 0, spend: 0, purchases: 0, roas: null, cpa: null, days: 90 }));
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
          <td>${esc(c.address_line1 || '')}<div class="ugc-muted">${esc([[c.suburb, c.state, c.postcode].filter(Boolean).join(' '), abroad(c)].filter(Boolean).join(', '))}</div></td>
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
    const [{ creator }] = await Promise.all([call(`/creators/${creatorId}`), loadConcepts(), loadTagOptions(), loadGuide()]);
    if (creator.status === 'archived') { toast(`${creator.name} is archived. Set them back to Active first.`, true); return; }
    hideModal();
    S.job = null;
    S.creator = creator;
    S.draft = newDraft(creator);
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
    refreshBuilderBits({ editor: true });
    toast(`Changed to ${creator.name}. The brief, products and fee stay as they were. Save to keep it.`);
  }

  // ---------- product picker: Search products and Add from screenshot (the builder, the brief page and the gift check) ----------
  // One selection, as on Tuesday's Ambassador Portal: a product shows every size with its available stock in warehouse 1002, the creator's saved
  // size is selected only when it is in stock (never swapped for another), and Add is only possible for stock ApparelMagic confirmed.
  // A screenshot is read into lines a person checks one by one: reading never adds, orders or sends anything.
  const normSku = (v) => String(v || '').toUpperCase().replace(/\s+/g, '');
  const skuKey = (style, size) => `${normSku(style)}${normSku(size)}`;
  const nice = (v) => (v ? B.sentenceCase(String(v)) : '');
  const nameOf = (x) => (x && x.product_name ? nice(x.product_name) : String((x && x.style_code) || ''));
  const SIZE_WORDS = { SMALL: 'S', MEDIUM: 'M', LARGE: 'L', XLARGE: 'XL', 'X-LARGE': 'XL', '2XL': 'XXL', '3XL': 'XXXL', '2XS': 'XXS', 'ONE SIZE': 'OS', ONESIZE: 'OS' };
  const sizeCanon = (v) => { const s = String(v || '').trim().toUpperCase().replace(/\s+/g, ' '); return SIZE_WORDS[s] || s.replace(/^W(?=\d)/, ''); };
  const MAX_LINE_QTY = 10;

  function pickCreator() { return S.view === 'brief' && S.draft ? S.draft.creator : S.creator; }
  function pickLines(ctx) {
    if (ctx === 'builder') return (S.draft ? S.draft.products : []).map((p, i) => ({ key: `b${i}`, i, id: p.id || null, style_code: p.style_code, size: p.size || '', quantity: Number(p.quantity) || 1, product_name: p.product_name, colour: p.colour, image_url: p.image_url }));
    return ((S.job && S.job.products) || []).map((p) => ({ key: `p${p.id}`, id: p.id, style_code: p.style_code, size: p.size || '', quantity: Number(p.quantity) || 1, product_name: p.product_name, colour: p.colour, image_url: p.image_url }));
  }
  // How many of this SKU the selection already has, leaving out the line being replaced and (for a screenshot line) the other lines being added.
  function alreadyHave(style, size, { exceptKey = null, shotLine = null } = {}) {
    let n = pickLines(S.pick.ctx).filter((l) => l.key !== exceptKey && skuKey(l.style_code, l.size) === skuKey(style, size)).reduce((a, l) => a + l.quantity, 0);
    const shot = S.pick.shot;
    if (shot && shot.lines) shot.lines.forEach((l, i) => { if (i !== shotLine && l.include && l.opt && l.size != null && skuKey(l.opt.style_code, l.size) === skuKey(style, size)) n += Number(l.qty) || 0; });
    return n;
  }
  // What can still be added of one size: its stock less what the selection already has, and ten of one product at most.
  function roomFor(o, size, opts) {
    const row = o && o.sizes.find((s) => s.size === size);
    if (!row || !row.can_add) return { row, room: 0, have: alreadyHave(o ? o.style_code : '', size, opts) };
    const have = alreadyHave(o.style_code, size, opts);
    return { row, room: Math.max(0, Math.min(row.available - have, MAX_LINE_QTY - have)), have };
  }

  function openPicker(ctx, { replaceKey = null, shot = false } = {}) {
    S.pick = { ctx, mode: replaceKey ? 'replace' : 'add', replaceKey, q: '', results: null, opt: null, size: null, qty: 1, loading: false, error: null, colours: null, shot: shot ? newShot() : null };
    if (replaceKey) {
      const line = pickLines(ctx).find((l) => l.key === replaceKey);
      if (line) { S.pick.size = line.size; S.pick.qty = line.quantity; loadOptions(line.style_code, { keepSize: line.size, keepQty: line.quantity }); }
    }
    redrawPicker(true);
    setTimeout(() => { const q = document.getElementById('ugc-product-q'); if (q && !shot) q.focus(); }, 30);
  }
  function closePicker() { S.pick = null; redrawPicker(true); }

  // Where the picker is drawn: the builder's Products card, the brief page's Products & delivery card, or the gift check.
  function redrawPicker(whole) {
    const p = S.pick;
    if (!whole) { const body = document.getElementById('ugc-pk-body'); if (body && p) { body.innerHTML = pickerBodyHtml(); return; } }
    if (S.modal && S.modal.kind === 'gift' && S.modal.step === 'check') { renderGiftModal(); return; }
    if (S.view === 'brief' && S.draft) { refreshBuilderBits({ products: true }); return; }
    if (S.view === 'job') render();
  }

  async function loadOptions(style, { fresh = false, keepSize = null, keepQty = null } = {}) {
    const p = S.pick;
    if (!p) return;
    p.loading = true; p.error = null; p.opt = null; p.colours = null; p.results = null;
    const box = document.getElementById('ugc-product-results'); if (box) box.innerHTML = '';
    redrawPicker();
    try {
      const c = pickCreator();
      const { product } = await call(`/products/options?style=${encodeURIComponent(style)}${c && c.id ? `&creator_id=${c.id}` : ''}${fresh ? '&fresh=1' : ''}`);
      if (S.pick !== p) return;
      if (p.mode === 'replace' && keepSize != null && !product.known && product.sizes.every((x) => x.state === 'not_found')) {
        p.notice = `${product.style_code} isn't in ApparelMagic, so it can't be gifted. Search for a replacement.`;
        return;
      }
      p.opt = product;
      const keepOk = keepSize != null && product.sizes.some((s) => s.size === keepSize && s.can_add);
      p.size = keepOk ? keepSize : product.preselect;
      const { room } = roomFor(product, p.size, { exceptKey: p.replaceKey });
      p.qty = Math.max(1, Math.min(keepQty || 1, room || 1));
      loadColours(product);
    } catch (err) {
      if (S.pick !== p) return;
      p.error = `Couldn't load this product: ${err.message || 'something went wrong'}.`;
    } finally {
      if (S.pick === p) { p.loading = false; redrawPicker(); }
    }
  }
  // Other colours of the same product (a WNDRR style code names one colour): the catalogue rows with the same name.
  async function loadColours(o) {
    const p = S.pick;
    if (!o.product_name) return;
    try {
      const { products } = await call(`/products?q=${encodeURIComponent(o.product_name)}`);
      if (S.pick !== p || !p.opt || p.opt.style_code !== o.style_code) return;
      p.colours = products.filter((x) => String(x.product_name || '').toLowerCase() === String(o.product_name).toLowerCase() && x.style_code !== o.style_code).slice(0, 12);
      if (p.colours.length) redrawPicker();
    } catch (_) { /* other colours are a convenience */ }
  }

  function usualNote(o, selected) {
    const u = o.usual || {};
    const who = first((pickCreator() || {}).name);
    if (!o.known && o.sizes.every((x) => x.state === 'not_found')) return '';
    if (o.one_size) return 'One size.';
    if (u.state === 'ok') return selected === u.size ? `${who}'s usual ${u.group} size, ${u.size}, is selected.` : `${who}'s usual ${u.group} size is ${u.size}.`;
    if (u.state === 'out_of_stock') return `${who}'s usual ${u.group} size, ${u.size}, is out of stock. Choose another size only if it suits them.`;
    if (u.state === 'unknown') return `Stock for ${who}'s usual ${u.group} size, ${u.size}, couldn't be checked. Retry, or choose another size.`;
    if (u.state === 'not_made') return `This product isn't made in ${who}'s usual ${u.group} size (${u.saved}). Choose a size.`;
    if (u.state === 'none_saved') return `No ${u.group} size saved for ${who}. Choose a size.`;
    return 'Choose a size.';
  }

  // The size grid with stock, the quantity and the notes, for the picker's product and for each screenshot line (line = its index).
  function sizeGridHtml(o, sel, line) {
    const data = line == null ? '' : ` data-line="${line}"`;
    const u = o.usual || {};
    const cells = o.one_size ? '' : `<div class="ugc-sizes" role="group" aria-label="Size">${o.sizes.map((s) => {
      const on = sel.size === s.size;
      const usual = u.size && u.size === s.size;
      const count = s.state === 'known' ? String(s.available) : s.state === 'not_found' ? '–' : '?';
      return `<button type="button" class="ugc-size${on ? ' on' : ''}${usual ? ' usual' : ''}${s.can_add ? '' : ' off'}" data-act="pk-size" data-size="${esc(s.size)}"${data} aria-pressed="${on}"${s.can_add ? '' : ' disabled'} title="${esc(s.label)}${usual ? ` · usual ${u.group} size` : ''}"><b>${esc(s.size)}</b><small>${esc(count)}</small>${usual ? '<i>usual</i>' : ''}</button>`;
    }).join('')}</div>`;
    return cells;
  }
  function qtyHtml(o, sel, line, opts) {
    const data = line == null ? '' : ` data-line="${line}"`;
    const { row, room, have } = roomFor(o, sel.size, opts);
    if (sel.size == null || !row) return '';
    const max = Math.max(1, room);
    const status = !row.can_add ? row.label : room <= 0 ? `${have} already in the gift: that's all ${row.available > have ? 'one product can have' : 'the stock'}.` : `${row.label}${have ? ` · ${have} already in the gift` : ''}`;
    return `<div class="ugc-qty"><span class="ugc-label">Qty</span>
      <button type="button" class="ugc-qbtn" data-act="pk-qty" data-d="-1"${data}${sel.qty <= 1 ? ' disabled' : ''} aria-label="One fewer">−</button>
      <input type="number" min="1" max="${max}" value="${esc(sel.qty)}" data-act="pk-qty-in"${data} aria-label="Quantity" class="ugc-small">
      <button type="button" class="ugc-qbtn" data-act="pk-qty" data-d="1"${data}${sel.qty >= room ? ' disabled' : ''} aria-label="One more">+</button>
      <span class="ugc-qty-note${!row.can_add || room <= 0 ? ' ugc-red' : row.available <= 3 ? ' ugc-amber' : ''}">${esc(status)}</span></div>`;
  }
  // Whether this selection can be added, and if not, why (shown beside the Add button).
  function addBlocker(o, sel, opts) {
    if (!o) return 'Choose a product.';
    if (!o.can_check) return "Stock can't be checked here (ApparelMagic isn't connected).";
    if (o.sizes.every((s) => s.state === 'unknown')) return 'Unable to check stock right now. Retry.';
    if (sel.size == null) return 'Choose a size.';
    const { row, room } = roomFor(o, sel.size, opts);
    if (!row) return 'Choose a size.';
    if (row.state === 'unknown') return 'Unable to check stock for this size. Retry.';
    if (row.state === 'not_found') return "ApparelMagic doesn't have this size.";
    if (!row.can_add) return 'Out of stock.';
    if (room <= 0) return 'Nothing more can be added of this size.';
    if (sel.qty > room) return `Only ${room} can be added.`;
    return null;
  }

  function pickerHtml() {
    const p = S.pick;
    if (!p) return '';
    const replacing = p.mode === 'replace' ? pickLines(p.ctx).find((l) => l.key === p.replaceKey) : null;
    return `<div class="ugc-picker" id="ugc-picker" data-drop="pk">
      <div class="ugc-picker-head">
        <strong>${replacing ? `Change ${esc(nameOf(replacing))}${replacing.size ? ` (${esc(replacing.size)})` : ''}` : 'Add products'}</strong>
        <div class="ugc-pk-tabs" role="tablist">
          <button type="button" role="tab" class="ugc-pk-tab${p.shot ? '' : ' on'}" aria-selected="${!p.shot}" data-act="pk-tab-search">Search products</button>
          ${replacing ? '' : `<button type="button" role="tab" class="ugc-pk-tab${p.shot ? ' on' : ''}" aria-selected="${Boolean(p.shot)}" data-act="pk-tab-shot">Add from screenshot</button>`}
        </div>
        <button type="button" class="ugc-linkbtn" data-act="pk-close">Close</button>
      </div>
      ${p.shot ? '' : `<div class="ugc-search"><input type="search" id="ugc-product-q" value="${esc(p.q || '')}" placeholder="Search by product name, colour or style code…" autocomplete="off" aria-label="Search products"><div id="ugc-product-results" class="ugc-results">${resultsHtml(p.results)}</div></div>`}
      <div id="ugc-pk-body">${pickerBodyHtml()}</div>
    </div>`;
  }
  function resultsHtml(list) {
    if (!list) return '';
    if (!list.length) return '<div class="ugc-muted ugc-result-empty">No products found. Try fewer words, or the style code.</div>';
    return list.map((r) => `<button type="button" class="ugc-result" data-act="pk-choose" data-style="${esc(r.style_code)}">
        ${photo(r.style_code, 'sm')}
        <span class="ugc-result-text"><strong>${esc(nice(r.product_name))}</strong><span class="ugc-muted">${r.colour ? `${esc(nice(r.colour))} · ` : ''}${esc(r.style_code)}</span></span></button>`).join('');
  }
  function pickerBodyHtml() {
    const p = S.pick;
    if (!p) return '';
    if (p.shot) return shotHtml();
    if (p.loading) return '<div class="ugc-muted ugc-pk-wait">Checking sizes and stock…</div>';
    if (p.error) return `<div class="ugc-warn">${esc(p.error)}</div>`;
    const o = p.opt;
    if (!o) return p.notice ? `<div class="ugc-pk-note">${esc(p.notice)}</div>` : '';
    const opts = { exceptKey: p.replaceKey };
    const block = addBlocker(o, p, opts);
    const unknown = o.sizes.some((s) => s.state === 'unknown');
    return `<div class="ugc-pk-card">
      <div class="ugc-pk-prod">${photo(o.style_code, 'md')}
        <div><strong>${esc(nameOf(o))}</strong><div class="ugc-muted">${o.colour ? `${esc(nice(o.colour))} · ` : ''}${esc(o.style_code)}</div>
        ${!o.known ? `<div class="ugc-amber">${o.sizes.some((x) => x.state !== 'not_found') ? 'Not in the ApparelMagic catalogue: check it is the right product.' : "Not in ApparelMagic, so it can't be gifted. Search for another product."}</div>` : ''}
        ${p.colours && p.colours.length ? `<div class="ugc-pk-colours"><span class="ugc-muted">Other colours:</span> ${p.colours.map((c) => `<button type="button" class="ugc-linkbtn" data-act="pk-choose" data-style="${esc(c.style_code)}">${esc(nice(c.colour) || c.style_code)}</button>`).join(' ')}</div>` : ''}</div></div>
      ${sizeGridHtml(o, p, null)}
      <div class="ugc-pk-note">${esc(usualNote(o, p.size))}</div>
      ${qtyHtml(o, p, null, opts)}
      <div class="ugc-pk-foot">
        <span class="ugc-muted">${o.can_check ? `Available stock in the gift warehouse, checked ${esc(timeOnly(o.checked_at))}.` : ''} ${unknown ? '' : `<button type="button" class="ugc-linkbtn" data-act="pk-refresh">Check again</button>`}</span>
        ${unknown ? '<button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="pk-refresh">Retry stock</button>' : ''}
        ${block ? `<span class="ugc-pk-why">${esc(block)}</span>` : ''}
        <button type="button" class="btn ugc-btn-black btn-sm" data-act="pk-add"${block || p.adding ? ' disabled' : ''}>${p.mode === 'replace' ? 'Use this instead' : p.ctx === 'builder' ? 'Add product' : 'Add to order'}</button>
      </div>
    </div>`;
  }

  // Adds (or swaps in) the picked product. The builder keeps it on the page until the brief is saved; the brief page and the gift check save it
  // straight away (the server checks stock again). A swap that changes a product named in the brief only flags the brief for a review.
  async function pickAdd() {
    const p = S.pick;
    const o = p && p.opt;
    if (!o || addBlocker(o, p, { exceptKey: p.replaceKey })) return;
    const line = { style_code: o.style_code, product_name: o.product_name || o.style_code, colour: o.colour || null, size: p.size || '', quantity: Number(p.qty) || 1, image_url: o.image_url || null };
    const old = p.mode === 'replace' ? pickLines(p.ctx).find((l) => l.key === p.replaceKey) : null;
    await addLines([line], { replace: old });
    if (old && normSku(old.style_code) !== normSku(line.style_code)) flagBriefMention(old);
    if (S.pick === p) { if (p.mode === 'replace') closePicker(); else { S.pick.opt = null; S.pick.size = null; S.pick.qty = 1; redrawPicker(true); } }
  }

  // lines: [{ style_code, product_name, colour, size, quantity, image_url }]. One line per SKU: a repeat tops up the line already there.
  async function addLines(lines, { replace = null, quiet = false } = {}) {
    const p = S.pick;
    if (p.ctx === 'builder') {
      const d = S.draft;
      if (replace) {
        const cur = d.products[replace.i];
        const sameStyle = cur && normSku(cur.style_code) === normSku(lines[0].style_code);
        d.products.splice(replace.i, 1, { ...(sameStyle ? { id: cur.id } : {}), ...lines[0] });
      } else {
        lines.forEach((l) => {
          const same = d.products.find((x) => skuKey(x.style_code, x.size) === skuKey(l.style_code, l.size));
          if (same) same.quantity = Math.min(MAX_LINE_QTY, Number(same.quantity) + Number(l.quantity));
          else d.products.push({ ...l });
        });
      }
      productsTouched();
      loadStock('builder');
      if (!quiet) toast(replace ? 'Product changed. Save the brief to keep it.' : `${plural(lines.length, 'product')} added. Save the brief to keep ${lines.length === 1 ? 'it' : 'them'}.`);
      return;
    }
    const bid = S.job.id;
    let job = null;
    if (replace) {
      if (normSku(replace.style_code) === normSku(lines[0].style_code)) {
        job = (await call(`/briefs/${bid}/products/${replace.id}`, 'PATCH', { size: lines[0].size, quantity: lines[0].quantity })).brief;
      } else {
        job = (await call(`/briefs/${bid}/products`, 'POST', lines[0])).brief;
        job = (await call(`/briefs/${bid}/products/${replace.id}`, 'DELETE')).brief;
      }
    } else {
      for (const l of lines) job = (await call(`/briefs/${bid}/products`, 'POST', l)).brief;
    }
    await afterProductChange(job);
    if (!quiet) toast(replace ? 'Product changed.' : `${plural(lines.length, 'product')} added.`);
  }
  async function afterProductChange(job) {
    if (job) S.job = job;
    if (S.modal && S.modal.kind === 'gift') { readGiftForm(); await checkGift(); }
    else render();
    loadStock('job');
  }
  // A product the brief text names was swapped out or removed: say the brief may need a look. The brief itself is never rewritten.
  function flagBriefMention(old) {
    const name = String(old.product_name || '').trim();
    if (!name) return;
    const j = S.job || {};
    const d = S.draft;
    const b = d ? d.brief : j.brief || {};
    const texts = [b.hooks, b.caption_ideas, (b.scripts || []).map((x) => x && x.text), (b.script || []).map((x) => (x && x.line) || x), d ? d.include : j.mention_notes, d ? d.creative : j.creative_direction].flat().filter(Boolean).join('\n').toLowerCase();
    if (texts.includes(name.toLowerCase())) S.briefMention = `The brief mentions ${nice(name)}, which is no longer in the gift. It may need a review.`;
  }

  // ---------- stock beside each product (read fresh; the list never waits for it) ----------
  const stockKeyOf = (ctx) => (ctx === 'builder' ? 'builder' : `job${S.job ? S.job.id : ''}`);
  async function loadStock(ctx) {
    const c = ctx === 'builder' ? 'builder' : 'job';
    const lines = pickLines(c);
    const key = stockKeyOf(c);
    if (!lines.length || (c === 'job' && !S.job)) { S.stock = { key, lines: {} }; return; }
    S.stock = { key, lines: (S.stock && S.stock.key === key ? S.stock.lines : {}), loading: true };
    paintStock(c);
    try {
      const r = c === 'builder'
        ? await call('/products/stock', 'POST', { lines: lines.map((l) => ({ style_code: l.style_code, size: l.size, quantity: l.quantity, product_name: l.product_name })) })
        : await call(`/briefs/${S.job.id}/products/stock`, 'POST', {});
      if (!S.stock || S.stock.key !== key) return;
      const map = {};
      r.lines.forEach((l, i) => { map[c === 'builder' ? `b${i}` : `p${l.id}`] = l; });
      S.stock = { key, lines: map, can_check: r.can_check, at: r.checked_at };
    } catch (err) {
      if (!S.stock || S.stock.key !== key) return;
      S.stock = { key, lines: {}, error: err.message || "Stock couldn't be checked." };
    }
    paintStock(c);
  }
  // Redraws each product row in place, so a picker or a search being typed is left alone.
  function paintStock(c) {
    const ctx = c === 'builder' ? 'builder' : 'job';
    if (ctx === 'builder' ? S.view !== 'brief' : S.view !== 'job') return;
    const locked = ctx === 'builder' ? Boolean(S.draft && S.draft.locked) : ((S.job && S.job.shipments) || []).some((x) => x.status !== 'cancelled');
    pickLines(ctx).forEach((l) => { const el = document.getElementById(`ugc-pl-${ctx}-${l.key}`); if (el) el.outerHTML = productRowHtml(ctx, l, { locked }); });
  }
  function stockFromCache(ctx, key) {
    const s = S.stock;
    if (!s || s.key !== stockKeyOf(ctx)) return null;
    if (s.lines && s.lines[key]) return s.lines[key];
    if (s.loading) return { status: 'checking' };
    if (s.error) return { status: 'unknown', message: `Unable to check stock: ${s.error}` };
    return null;
  }
  // st: a stock reading for one line ({ status, available, label, message }) as the chip beside it, and the problem that blocks it, if any.
  function stockView(st) {
    if (!st) return { cell: '', problem: null };
    if (st.status === 'ok') return { cell: `<span class="ugc-stock${st.available != null && st.available <= 3 ? ' ugc-amber' : ''}">${esc(st.label || (st.available != null ? `${st.available} available` : 'In stock'))}</span>`, problem: null };
    if (st.status === 'unchecked') return { cell: '<span class="ugc-stock">Stock not checked</span>', problem: null };
    if (st.status === 'checking') return { cell: '<span class="ugc-stock">Checking stock…</span>', problem: null };
    const label = { unknown: 'Unable to check stock', insufficient: `Only ${st.available} available`, not_found: 'Not made in this size', out_of_stock: 'Out of stock' }[st.status] || 'Check stock';
    return { cell: chip(label, st.status === 'unknown' ? 'amber' : 'red'), problem: st.message || label, unknown: st.status === 'unknown' };
  }

  // ---------- the product list: the same on the builder, the brief page and the gift check ----------
  // Image, name, colour and style code, size, quantity and stock. Change opens the picker on that line (another size, quantity, colour or
  // product); a line stock blocks says why beside it, with what can be done.
  function productRowHtml(ctx, l, { locked = false, stockOf = null } = {}) {
    const sv = stockView(stockOf ? stockOf(l) : stockFromCache(ctx, l.key));
    const btn = (act, label) => `<button type="button" class="ugc-linkbtn" data-act="${act}" data-ctx="${ctx}" data-key="${esc(l.key)}">${label}</button>`;
    const acts = locked ? '' : `${btn('pk-change', 'Change')}${btn('pline-remove', 'Remove')}`;
    const retry = sv.unknown ? `<button type="button" class="ugc-linkbtn" data-act="${ctx === 'gift' ? 'gift-refresh' : 'stock-retry'}">Retry</button>` : '';
    const fix = sv.problem && !locked ? `<span class="ugc-pline-fix">${retry}${btn('pk-change', 'Replace')}${btn('pline-remove', 'Remove')}</span>` : '';
    return `<div class="ugc-pline${sv.problem ? ' ugc-pline-bad' : ''}" id="ugc-pl-${ctx}-${esc(l.key)}">
      ${photo(l.style_code, 'md')}
      <div class="ugc-pline-main"><strong>${esc(nameOf(l))}</strong>
        <div class="ugc-muted">${l.colour ? `${esc(nice(l.colour))} · ` : ''}${esc(l.style_code)}</div>
        ${sv.problem ? `<div class="ugc-pline-problem"><span>${esc(sv.problem)}</span>${fix}</div>` : acts ? `<div class="ugc-pline-acts">${acts}</div>` : ''}</div>
      <div class="ugc-pline-size">${l.size ? `<span class="ugc-muted">Size</span> <b>${esc(l.size)}</b>` : '<span class="ugc-muted">One size</span>'}</div>
      <div class="ugc-pline-qty"><span class="ugc-muted">Qty</span> <b>${esc(l.quantity)}</b></div>
      <div class="ugc-pline-stock">${sv.cell}</div>
    </div>`;
  }
  function productListHtml(ctx, { locked = false, stockOf = null, empty = 'No products yet.' } = {}) {
    const list = pickLines(ctx);
    const picking = S.pick && S.pick.ctx === ctx;
    const adders = locked || picking ? '' : `<div class="ugc-padd"><button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="pk-open" data-ctx="${ctx}">+ Search products</button><button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="pk-open" data-ctx="${ctx}" data-shot="1">Add from screenshot</button></div>`;
    return `${list.length ? `<div class="ugc-plines">${list.map((l) => productRowHtml(ctx, l, { locked, stockOf })).join('')}</div>` : `<div class="ugc-muted ugc-pempty">${esc(empty)}</div>`}
      ${picking && !locked ? pickerHtml() : adders}`;
  }
  async function removeLine(ctx, key) {
    const line = pickLines(ctx).find((l) => l.key === key);
    if (!line) return;
    if (S.pick && S.pick.ctx === ctx && S.pick.replaceKey) S.pick = null;
    if (ctx === 'builder') {
      S.draft.products.splice(line.i, 1);
      S.stock = null;
      flagBriefMention(line);
      productsTouched();
      loadStock('builder');
      return;
    }
    if (S.busy) return;
    S.busy = true;
    try {
      const job = (await call(`/briefs/${S.job.id}/products/${line.id}`, 'DELETE')).brief;
      flagBriefMention(line);
      await afterProductChange(job);
      toast(`${nameOf(line)} removed.`);
    } catch (err) { fail(err); } finally { S.busy = false; }
  }
  const mentionHtml = () => (S.briefMention ? `<div class="ugc-caution ugc-mention"><span>${esc(S.briefMention)}</span><button type="button" class="ugc-linkbtn" data-act="mention-ok">OK</button></div>` : '');

  // ---------- Add from screenshot ----------
  function newShot() { return { step: 'input', images: [], text: '', error: null, lines: null, adding: false }; }
  function shrinkImage(file) {
    return new Promise((resolve, reject) => {
      if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) { reject(new Error('Screenshots must be PNG, JPEG, WebP or GIF images.')); return; }
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        let scale = Math.min(1, 2000 / Math.max(img.width, img.height));
        let out = null;
        for (let i = 0; i < 5; i++) {
          const c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(img.width * scale)); c.height = Math.max(1, Math.round(img.height * scale));
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          let data = c.toDataURL('image/png');
          let type = 'image/png';
          if (data.length > 1500000) { data = c.toDataURL('image/jpeg', 0.85); type = 'image/jpeg'; }
          out = { media_type: type, data: data.split(',')[1], url: data };
          if (out.data.length <= 2200000) break; // four of these stay under the server's 9 MB total
          scale *= 0.7;
        }
        URL.revokeObjectURL(url);
        resolve(out);
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("That file couldn't be opened as an image.")); };
      img.src = url;
    });
  }
  async function addShotFiles(files) {
    const p = S.pick;
    if (!p) return;
    if (!p.shot) p.shot = newShot();
    const sh = p.shot;
    sh.step = 'input';
    sh.error = null;
    for (const f of [...files].filter((x) => x && /^image\//.test(x.type))) {
      if (sh.images.length >= 4) { sh.error = 'Up to 4 screenshots at a time.'; break; }
      try { sh.images.push(await shrinkImage(f)); } catch (err) { sh.error = err.message; }
    }
    redrawPicker(true);
  }
  async function readShot() {
    const p = S.pick;
    const sh = p && p.shot;
    if (!sh || (!sh.images.length && !sh.text.trim())) { if (sh) { sh.error = 'Add a screenshot (or paste the list) first.'; redrawPicker(); } return; }
    sh.step = 'reading'; sh.error = null;
    redrawPicker();
    try {
      const r = await call('/products/read', 'POST', { images: sh.images.map((i) => ({ media_type: i.media_type, data: i.data })), text: sh.text });
      if (S.pick !== p) return;
      sh.lines = r.lines.map((l) => ({ ...l, choice: l.confidence !== 'none' && l.candidates[0] ? l.candidates[0].style_code : '', opt: null, size: null, qty: l.read.quantity || 1, include: false, loading: false, err: null, added: false }));
      sh.step = 'review';
      redrawPicker();
      const todo = sh.lines.map((l, i) => i).filter((i) => sh.lines[i].choice);
      const worker = async () => { while (todo.length) { const i = todo.shift(); await loadShotLine(i, true); } };
      await Promise.all([worker(), worker()]);
    } catch (err) {
      if (S.pick !== p) return;
      sh.step = sh.lines ? 'review' : 'input';
      sh.error = `${err.message || "The screenshot couldn't be read."}`;
      redrawPicker();
    }
  }
  // One screenshot line's chosen product: its sizes and stock, the creator's saved size selected when it is in stock. A size or quantity read from
  // the screenshot is only a suggestion: a different size is shown as a note, never selected over the saved one.
  async function loadShotLine(i, first0, fresh = false) {
    const p = S.pick;
    const sh = p && p.shot;
    const l = sh && sh.lines[i];
    if (!l || !l.choice) return;
    l.loading = true; l.err = null; l.opt = null;
    redrawPicker();
    try {
      const c = pickCreator();
      const { product } = await call(`/products/options?style=${encodeURIComponent(l.choice)}${c && c.id ? `&creator_id=${c.id}` : ''}${fresh ? '&fresh=1' : ''}`);
      if (S.pick !== p) return;
      l.opt = product;
      l.size = product.preselect;
      const { room } = roomFor(product, l.size, { shotLine: i });
      l.qty = Math.max(1, Math.min(Number(l.read.quantity) || 1, room || 1));
      if (first0) l.include = ['exact', 'likely'].includes(l.confidence) && l.size != null && room > 0;
    } catch (err) {
      l.err = `Couldn't load this product: ${err.message || 'something went wrong'}.`;
    } finally {
      l.loading = false;
      if (S.pick === p) redrawPicker();
    }
  }
  const CONF = { exact: ['Style code match', 'green'], likely: ['Likely match', 'blue'], check: ['Check this', 'amber'], none: ['No match', 'red'] };
  function shotLineHtml(l, i) {
    if (l.added) return `<div class="ugc-shot-line ugc-shot-added"><span class="ugc-muted">“${esc(l.read.text || l.read.product || '')}”</span> ${chip('Added', 'green')}</div>`;
    const o = l.opt;
    const seen = l.read.size || l.size_from_code;
    const sizeNote = o && seen && !o.one_size && sizeCanon(seen) !== sizeCanon(l.size || '')
      ? `The screenshot shows size ${seen}${o.usual && o.usual.size ? `; ${first((pickCreator() || {}).name)}'s usual ${o.usual.group} size is ${o.usual.size}` : ''}. Choose the size to send.` : '';
    const wanted = Number(l.read.quantity) || 1;
    const room = o && l.size != null ? roomFor(o, l.size, { shotLine: i }).room : null;
    const qtyNote = o && room != null && wanted > room && room > 0 ? `The screenshot asks for ${wanted}; ${room} can be added.` : '';
    const dupe = o && l.size != null ? pickLines(S.pick.ctx).filter((x) => skuKey(x.style_code, x.size) === skuKey(o.style_code, l.size)).reduce((n, x) => n + x.quantity, 0) : 0;
    const block = o ? addBlocker(o, l, { shotLine: i }) : null;
    return `<div class="ugc-shot-line${l.confidence === 'none' ? ' ugc-shot-none' : ''}">
      <label class="ugc-shot-inc"><input type="checkbox" data-act="sh-inc" data-line="${i}"${l.include ? ' checked' : ''}${!o || block ? ' disabled' : ''} aria-label="Add this line"></label>
      <div class="ugc-shot-main">
        <div class="ugc-shot-read"><span>“${esc(l.read.text || l.read.product || '')}”</span> <span class="ugc-muted">· ${esc(wanted)} wanted</span> ${chip(CONF[l.confidence][0], CONF[l.confidence][1])}</div>
        ${l.note ? `<div class="ugc-shot-note">${esc(l.note)}</div>` : ''}
        <div class="ugc-shot-pick">
          <select data-act="sh-choice" data-line="${i}" aria-label="Product for this line"><option value=""${l.choice ? '' : ' selected'}>${l.candidates.length ? 'None of these (skip)' : 'No match'}</option>${l.candidates.map((c) => `<option value="${esc(c.style_code)}"${c.style_code === l.choice ? ' selected' : ''}>${esc(nice(c.product_name))}${c.colour ? ` · ${esc(nice(c.colour))}` : ''} · ${esc(c.style_code)}</option>`).join('')}</select>
          <button type="button" class="ugc-linkbtn" data-act="sh-search" data-line="${i}">Search instead</button>
        </div>
        ${l.loading ? '<div class="ugc-muted">Checking sizes and stock…</div>' : ''}
        ${l.err ? `<div class="ugc-warn">${esc(l.err)} <button type="button" class="ugc-linkbtn" data-act="sh-retry" data-line="${i}">Retry</button></div>` : ''}
        ${o ? `<div class="ugc-shot-prod">${photo(o.style_code, 'sm')}<div><strong>${esc(nameOf(o))}</strong><div class="ugc-muted">${o.colour ? `${esc(nice(o.colour))} · ` : ''}${esc(o.style_code)}</div></div></div>
          ${sizeGridHtml(o, l, i)}
          <div class="ugc-pk-note">${esc(usualNote(o, l.size))}</div>
          ${sizeNote ? `<div class="ugc-pk-note ugc-amber">${esc(sizeNote)}</div>` : ''}
          ${qtyHtml(o, l, i, { shotLine: i })}
          ${qtyNote ? `<div class="ugc-pk-note ugc-amber">${esc(qtyNote)}</div>` : ''}
          ${dupe ? `<div class="ugc-pk-note">Already in the gift × ${dupe}: adding tops that line up.</div>` : ''}
          ${o.sizes.some((s) => s.state === 'unknown') ? `<button type="button" class="ugc-linkbtn" data-act="sh-retry" data-line="${i}">Retry stock</button>` : ''}
          ${block && l.size != null ? `<div class="ugc-pk-why">${esc(block)}</div>` : ''}` : ''}
      </div>
    </div>`;
  }
  function shotHtml() {
    const sh = S.pick.shot;
    const imgs = sh.images.map((im, i) => `<div class="ugc-shot-thumb"><img src="${esc(im.url)}" alt="Screenshot ${i + 1}">${sh.step === 'input' ? `<button type="button" class="ugc-shot-x" data-act="sh-remove" data-i="${i}" aria-label="Remove screenshot ${i + 1}">×</button>` : ''}</div>`).join('');
    if (sh.step === 'input' || sh.step === 'reading') {
      return `<div class="ugc-shot">
        <div class="ugc-shot-drop" data-drop="pk">
          <div><strong>Paste a screenshot</strong> (⌘V), drop it here, or <label class="ugc-linkbtn ugc-file">choose a file<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple data-act="sh-file" hidden></label>.</div>
          <div class="ugc-muted">A DM, a cart, a wishlist or a list: up to 4 screenshots. Each line is matched to the catalogue for you to check. Reading it never adds, orders or sends anything.</div>
          ${imgs ? `<div class="ugc-shot-thumbs">${imgs}</div>` : ''}
        </div>
        <details class="ugc-shot-textbox"${sh.text ? ' open' : ''}><summary>Or paste the list as text</summary><textarea rows="3" maxlength="8000" data-act="sh-text" placeholder="One product per line">${esc(sh.text)}</textarea></details>
        ${sh.error ? `<div class="ugc-warn">${esc(sh.error)}</div>` : ''}
        <div class="ugc-pk-foot">${sh.step === 'reading' ? '<span class="ugc-muted">Reading the screenshot and matching it to the catalogue…</span>' : ''}
          <button type="button" class="btn ugc-btn-black btn-sm" data-act="sh-read"${sh.step === 'reading' || (!sh.images.length && !sh.text.trim()) ? ' disabled' : ''}>${sh.step === 'reading' ? 'Reading…' : 'Read products'}</button></div>
      </div>`;
    }
    const lines = sh.lines || [];
    const picked = lines.filter((l) => l.include && !l.added);
    const unmatched = lines.filter((l) => !l.added && l.confidence === 'none').length;
    return `<div class="ugc-shot ugc-shot-review">
      <div class="ugc-shot-side"><div class="ugc-shot-thumbs ugc-shot-thumbs-big">${imgs || (sh.text ? `<pre class="ugc-shot-pasted">${esc(sh.text)}</pre>` : '')}</div>
        <button type="button" class="ugc-linkbtn" data-act="sh-again">Use another screenshot</button></div>
      <div class="ugc-shot-lines">
        <div class="ugc-muted">${lines.length ? `${plural(lines.length, 'line')} read${unmatched ? ` · ${unmatched} not matched` : ''}. Check each one: only ticked lines are added. Quantities and sizes in the screenshot are suggestions.` : 'No products were found in the screenshot. Search for them instead.'}</div>
        ${sh.error ? `<div class="ugc-warn">${esc(sh.error)}</div>` : ''}
        ${lines.map(shotLineHtml).join('')}
        <div class="ugc-pk-foot"><button type="button" class="btn ugc-btn-black btn-sm" data-act="sh-add"${picked.length && !sh.adding ? '' : ' disabled'}>${sh.adding ? 'Adding…' : `Add ${plural(picked.length, 'product')}`}</button></div>
      </div>
    </div>`;
  }
  async function addShotLines() {
    const p = S.pick;
    const sh = p && p.shot;
    if (!sh || sh.adding) return;
    const todo = sh.lines.map((l, i) => ({ l, i })).filter(({ l }) => l.include && !l.added && l.opt && !addBlocker(l.opt, l, { shotLine: -1 }));
    if (!todo.length) return;
    sh.adding = true; sh.error = null;
    redrawPicker();
    let added = 0;
    try {
      for (const { l } of todo) {
        await addLines([{ style_code: l.opt.style_code, product_name: l.opt.product_name || l.opt.style_code, colour: l.opt.colour || null, size: l.size || '', quantity: Number(l.qty) || 1, image_url: l.opt.image_url || null }], { quiet: true });
        l.added = true; l.include = false; added += 1;
      }
      toast(`${plural(added, 'product')} added${p.ctx === 'builder' ? '. Save the brief to keep them' : ''}.`);
    } catch (err) {
      if (added) toast(`${plural(added, 'product')} added.`);
      sh.error = `${err.message || 'A product couldn\'t be added.'} The lines not added yet are still here.`;
    } finally {
      sh.adding = false;
      if (S.pick === p) redrawPicker(true);
    }
  }

  // Picker clicks, from the page or the gift check. Returns true when it handled the click.
  function pickerClick(t, act) {
    const p = S.pick;
    if (act === 'pk-open') { openPicker(t.dataset.ctx, { shot: t.dataset.shot === '1' }); return true; }
    if (act === 'pk-change') { openPicker(t.dataset.ctx, { replaceKey: t.dataset.key }); return true; }
    if (act === 'stock-retry') { loadStock(S.view === 'brief' && S.draft ? 'builder' : 'job'); return true; }
    if (act === 'pline-remove') { removeLine(t.dataset.ctx, t.dataset.key); return true; }
    if (act === 'mention-ok') { S.briefMention = null; document.querySelectorAll('.ugc-mention').forEach((el) => el.remove()); return true; }
    if (!p) return false;
    const line = t.dataset.line != null ? Number(t.dataset.line) : null;
    const target = line != null && p.shot && p.shot.lines ? p.shot.lines[line] : p;
    switch (act) {
      case 'pk-close': closePicker(); return true;
      case 'pk-tab-search': p.shot = null; redrawPicker(true); setTimeout(() => { const q = document.getElementById('ugc-product-q'); if (q) q.focus(); }, 30); return true;
      case 'pk-tab-shot': if (!p.shot) p.shot = newShot(); redrawPicker(true); return true;
      case 'pk-choose': loadOptions(t.dataset.style); return true;
      case 'pk-refresh': if (p.opt) loadOptions(p.opt.style_code, { fresh: true, keepSize: p.size, keepQty: p.qty }); return true;
      case 'pk-size': if (target) { target.size = t.dataset.size; const o = line != null ? target.opt : p.opt; const { room } = roomFor(o, target.size, line != null ? { shotLine: line } : { exceptKey: p.replaceKey }); target.qty = Math.max(1, Math.min(Number(target.qty) || 1, room || 1)); if (line != null && room > 0) target.include = true; redrawPicker(); } return true;
      case 'pk-qty': if (target) { target.qty = Math.max(1, (Number(target.qty) || 1) + Number(t.dataset.d)); redrawPicker(); } return true;
      case 'pk-add':
        if (p.adding) return true;
        p.adding = true;
        redrawPicker();
        pickAdd().catch((err) => {
          fail(err);
          if (S.pick === p && p.opt) loadOptions(p.opt.style_code, { fresh: true, keepSize: p.size, keepQty: p.qty });
        }).finally(() => { p.adding = false; if (S.pick === p) redrawPicker(); });
        return true;
      case 'sh-read': readShot(); return true;
      case 'sh-remove': p.shot.images.splice(Number(t.dataset.i), 1); redrawPicker(); return true;
      case 'sh-again': p.shot = newShot(); redrawPicker(true); return true;
      case 'sh-retry': loadShotLine(line, false, true); return true;
      case 'sh-add': addShotLines(); return true;
      case 'sh-search': { const l = p.shot.lines[line]; p.shot = null; p.q = (l && (l.read.style_code || l.read.product)) || ''; redrawPicker(true); const q = document.getElementById('ugc-product-q'); if (q) { q.focus(); runSearch(p.q); } return true; }
      default: return false;
    }
  }
  function pickerChange(t) {
    const p = S.pick;
    if (!p) return false;
    const act = t.dataset.act;
    const line = t.dataset.line != null ? Number(t.dataset.line) : null;
    if (act === 'sh-file') { addShotFiles(t.files); return true; }
    if (act === 'sh-choice') { const l = p.shot.lines[line]; l.choice = t.value; l.opt = null; l.size = null; l.include = false; if (l.choice) loadShotLine(line, false); else redrawPicker(); return true; }
    if (act === 'sh-inc') { p.shot.lines[line].include = t.checked; redrawPicker(); return true; }
    if (act === 'pk-qty-in') { const target = line != null ? p.shot.lines[line] : p; target.qty = Math.max(1, Math.floor(Number(t.value) || 1)); redrawPicker(); return true; }
    return false;
  }
  function pickerInput(t) {
    const p = S.pick;
    if (!p) return false;
    if (t.dataset.act === 'sh-text') { p.shot.text = t.value; const b = document.querySelector('[data-act="sh-read"]'); if (b) b.disabled = !p.shot.images.length && !t.value.trim(); return true; }
    if (t.id !== 'ugc-product-q') return false;
    p.q = t.value;
    clearTimeout(S.searchTimer);
    S.searchTimer = setTimeout(() => runSearch(t.value), 250);
    return true;
  }
  async function runSearch(qIn) {
    const p = S.pick;
    const q = String(qIn || '').trim();
    const box = () => document.getElementById('ugc-product-results');
    if (q.length < 2) { p.results = null; if (box()) box().innerHTML = ''; return; }
    try {
      const { products } = await call(`/products?q=${encodeURIComponent(q)}`);
      const input = document.getElementById('ugc-product-q');
      if (S.pick !== p || !input || input.value.trim() !== q) return;
      p.results = products;
      if (box()) box().innerHTML = resultsHtml(products);
    } catch (err) { fail(err); }
  }
  // A pasted image (⌘V) anywhere while the picker is open, or one dropped on it, goes to Add from screenshot.
  function pickerPaste(e) {
    if (!S.pick || !e.clipboardData) return;
    const files = [...e.clipboardData.items].filter((i) => i.kind === 'file' && /^image\//.test(i.type)).map((i) => i.getAsFile()).filter(Boolean);
    if (!files.length) return;
    e.preventDefault();
    addShotFiles(files);
  }
  function pickerDrop(e) {
    if (!S.pick || !e.target.closest || !e.target.closest('[data-drop="pk"]')) return;
    if (e.type === 'dragover') { e.preventDefault(); return; }
    e.preventDefault();
    if (e.dataTransfer && e.dataTransfer.files.length) addShotFiles(e.dataTransfer.files);
  }

  // ---------- send gift: one check, one submission ----------
  // The gift check is where the gift is reviewed and edited (the same product list and picker as the brief), then sent by one press.
  // That press carries a key made when the check opens, so a double click, a refresh or a retry after a timeout finds the parcel it already
  // made instead of making a second order.
  const newSendKey = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID() : `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 14)}`);
  async function openGift() {
    S.pick = null;
    S.modal = { kind: 'gift', step: 'loading', pick: null, card: '', sendKey: newSendKey() };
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
      m.error = `Couldn't check the order: ${err.message || 'something went wrong'}. Nothing was sent.`;
    }
    if (S.modal === m) renderGiftModal();
  }
  function readGiftForm() {
    const m = S.modal;
    if (!m || m.kind !== 'gift') return;
    const box = document.querySelector('#ugc-modal [data-gift-form]');
    if (!box) return;
    const picked = box.querySelector('input[name="pick_priority"]:checked');
    m.pick = picked ? picked.value : m.pick;
    const card = box.querySelector('textarea[name="card_message"]');
    if (card) m.card = card.value;
  }

  function giftShell(title, sub, body, foot) {
    return `${modalHead(title, sub)}<div class="modal-body ugc-gift" data-gift-form>${body}</div>${foot ? `<div class="ugc-modal-foot">${foot}</div>` : ''}`;
  }
  // Setup for admins: why gifting only records, from the read-only setup check.
  function setupHtml(m) {
    const g = m.setup;
    if (!g) return '';
    if (g.loading) return '<div class="ugc-muted">Checking the gifting setup…</div>';
    if (g.error) return `<div class="ugc-warn">${esc(g.error)}</div>`;
    const tone = { ok: 'green', off: 'neutral', problem: 'red', unknown: 'amber' };
    const word = { ok: 'OK', off: 'Off', problem: 'Problem', unknown: 'Not proven' };
    return `<ul class="ugc-setup">${g.items.map((i) => `<li>${chip(word[i.state] || i.state, tone[i.state])}<span><strong>${esc(i.label)}</strong><span class="ugc-muted"> ${esc(i.detail || '')}</span></span></li>`).join('')}</ul>
      ${g.unproven && g.unproven.length ? `<div class="ugc-muted">Proven only by the first real send: ${esc(g.unproven.join('; '))}</div>` : ''}`;
  }

  function renderGiftModal() {
    const m = S.modal;
    if (!m || m.kind !== 'gift') return;
    const oldBody = document.querySelector('#ugc-modal .modal-body');
    const keepTop = m.lastStep === 'check' && m.step === 'check' && oldBody ? oldBody.scrollTop : 0;
    m.lastStep = m.step;
    const close = '<button type="button" class="btn btn-ghost btn-sm" data-act="modal-close">Close</button>';
    if (m.step === 'loading') { showModal(giftShell('Review warehouse order', 'Checking the address, the products and the stock…', '<div class="ugc-muted">Checking…</div>', close), 'mid', 'ugc-modal-gift'); return; }
    if (m.step === 'sending') { showModal(giftShell('Sending the gift', null, `${progressHtml(m.progress)}<div class="ugc-muted">Keep this open until it finishes.</div>`, ''), 'mid', 'ugc-modal-gift'); return; }
    if (m.step === 'unsure') {
      showModal(giftShell('Checking whether the gift was sent', null, `<div class="ugc-caution">${esc(m.unsure || "The server didn't answer, so it isn't known yet whether the gift was sent.")} Don't send it again until this is checked: the next step looks for the parcel this press made.</div>`,
        `${close}<button type="button" class="btn btn-primary btn-sm" data-act="gift-attempt">Check again</button>`), 'mid', 'ugc-modal-gift');
      return;
    }
    if (m.step === 'done') { showModal(giftDoneHtml(m), 'wide', 'ugc-modal-gift'); return; }
    const p = m.preview;
    if (!p) { showModal(giftShell('Review warehouse order', null, `<div class="ugc-warn">${esc(m.error || 'The order could not be checked.')}</div>`, `${close}<button type="button" class="btn btn-primary btn-sm" data-act="gift-refresh">Try again</button>`), 'mid', 'ugc-modal-gift'); return; }
    const amLive = p.modes.apparelmagic.mode === 'live';
    const shLive = p.modes.shippit.mode === 'live';
    const a = p.ship_to;
    const items = p.lines.reduce((n, l) => n + Number(l.quantity || 0), 0);
    const switchBlockers = [...(p.modes.apparelmagic.blockers || []), ...(p.modes.shippit.blockers || [])];
    // Stock problems sit beside their products; everything else that stops the gift is listed once at the top. Weight notes never block.
    const stockMsgs = new Set(p.lines.map((l) => l.stock_message).filter(Boolean));
    const blocking = p.problems.filter((x) => !stockMsgs.has(x));
    const stockBad = p.lines.filter((l) => l.stock_message && l.stock_status !== 'ok').length;
    const lineStock = (l) => { const x = p.lines.find((y) => y.product_id === l.id); return x ? { status: x.stock_status, available: x.available, message: x.stock_message } : { status: 'unchecked' }; };
    const offNote = !amLive
      ? `<div class="ugc-caution ugc-off"><div><strong>Sending to the warehouse is switched off.</strong> Sending now only records the parcel here: nothing reaches ApparelMagic, Shippit or the warehouse until you raise both orders by hand.</div>
          ${canSend() ? `<button type="button" class="ugc-linkbtn" data-act="gift-setup">${m.setup ? 'Check the setup again' : 'Why? Check the setup'}</button>` : ''}${setupHtml(m)}</div>`
      : !shLive ? '<div class="ugc-caution"><strong>Shippit is switched off for UGC.</strong> Sending places the ApparelMagic order; you create the Shippit order by hand.</div>' : '';
    const body = `
        ${m.error ? `<div class="ugc-warn" role="alert">${esc(m.error)}</div>` : ''}
        ${offNote}
        ${switchBlockers.length ? `<div class="ugc-warn"><strong>Gifting is switched on but not ready:</strong><ul>${switchBlockers.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
        ${blocking.length ? `<div class="ugc-warn"><strong>Before it can be sent:</strong><ul>${blocking.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
        ${mentionHtml()}
        <div class="ugc-gift-row"><span class="ugc-label">Products</span><span class="ugc-muted">${p.modes.apparelmagic.can_read ? `Available stock checked ${esc(timeOnly(p.checked_at))}` : "Stock can't be checked: ApparelMagic isn't connected"} · <button type="button" class="ugc-linkbtn" data-act="gift-refresh">Check again</button></span></div>
        ${productListHtml('gift', { stockOf: lineStock, empty: 'No products yet.' })}
        ${stockBad ? `<div class="ugc-red ugc-pk-note">${esc(plural(stockBad, 'product'))} can't be sent as ${stockBad === 1 ? 'it is' : 'they are'}: change or remove ${stockBad === 1 ? 'it' : 'them'}. Nothing is sent short or backordered.</div>` : ''}
        <div class="ugc-two">
          <div class="ugc-box"><div class="ugc-label">Delivery address</div>
            <div><strong>${esc(a.name)}</strong></div><div>${esc(a.address_line1 || '')}</div>${a.address_line2 ? `<div>${esc(a.address_line2)}</div>` : ''}
            <div>${esc([a.suburb, a.state, a.postcode].filter(Boolean).join(' '))}</div><div>${esc(a.country)}</div>
            <div class="ugc-muted">${p.email ? 'Email ✓' : 'No email'} · ${a.phone ? 'Phone ✓' : 'No phone'}</div>
            <button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="gift-address">Edit address</button></div>
          <div class="ugc-box"><div class="ugc-label">Parcel</div>
            <div><strong>${plural(items, 'item')}${p.parcel.note ? ` · ${esc(p.parcel.note)}` : ''}</strong></div>
            <div class="ugc-muted">Express · Customer PO ${esc(p.customer_po)} · ApparelMagic customer ${esc(p.modes.apparelmagic.customer || 'WNDRR UGC')}</div>
            <div class="ugc-muted">${shLive ? 'The Shippit order lands in New Orders: the warehouse confirms it there and prints the label.' : 'Shippit order made by hand.'}</div></div>
        </div>
        ${p.warnings.length ? `<ul class="ugc-notes">${p.warnings.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
        <div class="ugc-label">Warehouse priority</div>
        <div class="ugc-two ugc-radios">
          <label class="ugc-radio${m.pick === 'urgent' ? ' on' : ''}"><input type="radio" name="pick_priority" value="urgent"${m.pick === 'urgent' ? ' checked' : ''}><span><strong>Urgent: pick today</strong><span class="ugc-muted">A request, not a guaranteed dispatch date</span></span></label>
          <label class="ugc-radio${m.pick === 'no_rush' ? ' on' : ''}"><input type="radio" name="pick_priority" value="no_rush"${m.pick === 'no_rush' ? ' checked' : ''}><span><strong>No rush</strong></span></label>
        </div>
        <label class="ux-field"><span class="ugc-label">Handwritten card message (optional)</span><textarea name="card_message" rows="2" maxlength="1000" data-count="ugc-card-count">${esc(m.card || '')}</textarea></label>
        <div class="ugc-muted ugc-gift-row"><span>The priority and the card go in the order's Notes, which the warehouse picks from.</span><span id="ugc-card-count">${(m.card || '').length} / 1000</span></div>
        <details class="ugc-payloads"><summary>What would be sent</summary>
          <div class="ugc-muted">ApparelMagic (the token is added on the server and never shown)</div><pre>${esc(JSON.stringify(p.am_payload, null, 2))}</pre>
          ${p.shippit_payload ? `<div class="ugc-muted">Shippit</div><pre>${esc(JSON.stringify(p.shippit_payload, null, 2))}</pre>` : ''}
        </details>`;
    const ready = p.can_send && !(S.pick && S.pick.ctx === 'gift');
    const foot = `<span class="ugc-gift-ask">${!p.can_send ? '<span class="ugc-muted">Can\'t be sent yet</span>' : amLive ? `<strong>Send these products to the warehouse for picking, packing and dispatch?</strong><span class="ugc-muted">Creates one ApparelMagic order${shLive ? ' and one Shippit order' : ''} under WNDRR UGC.</span>` : '<span class="ugc-muted">Records the parcel only: nothing is ordered.</span>'}</span>
      <div class="ugc-actions"><button type="button" class="btn btn-ghost btn-sm" data-act="modal-close">Cancel</button>
      ${canSend() ? `<button type="button" class="btn btn-primary btn-sm" data-act="gift-send"${ready ? '' : ' disabled'}${S.pick && S.pick.ctx === 'gift' ? ' title="Finish adding products first"' : ''}>${amLive ? 'Send order to warehouse' : 'Record only (not ordered)'}</button>` : '<span class="ugc-muted">Only an admin or a lead can send orders to the warehouse.</span>'}</div>`;
    showModal(giftShell('Review warehouse order', `${p.can_send ? (amLive ? 'Ready to send' : 'Ready to record') : 'Not ready yet'} · ${esc(a.name || '')}`, body, foot), 'wide', 'ugc-modal-gift');
    if (keepTop) { const b = document.querySelector('#ugc-modal .modal-body'); if (b) b.scrollTop = keepTop; }
  }

  function progressHtml(steps) {
    return `<ol class="ugc-steps">${steps.map((s) => `<li class="ugc-step ugc-step-${s.state}"><span class="ugc-step-dot">${s.state === 'done' ? TICK : s.state === 'failed' ? '!' : ''}</span>${esc(s.label)}${s.state === 'working' ? '…' : ''}</li>`).join('')}</ol>`;
  }

  // The parcel this press made, if any. null: none. Throws when the server can't be asked either.
  async function findAttempt(m) {
    const r = await call(`/briefs/${S.job.id}/gift/attempt?key=${encodeURIComponent(m.sendKey)}`);
    S.job = r.brief;
    return r.shipment ? { brief: r.brief, shipment_id: r.shipment.id, replayed: true } : null;
  }
  async function checkAttempt() {
    const m = S.modal;
    try {
      const found = await findAttempt(m);
      if (found) { await afterSend(m, found); return; }
      m.step = 'check';
      m.unsure = null;
      await checkGift();
      m.error = 'Nothing was sent: no parcel was made by that press. You can send it now; the same press can never make two orders.';
      renderGiftModal();
    } catch (err) {
      m.unsure = `Still no answer (${err.message || 'the connection failed'}).`;
      renderGiftModal();
    }
  }

  async function sendGift() {
    readGiftForm();
    const m = S.modal;
    if (m.sending) return;
    const p = m.preview;
    const amLive = p.modes.apparelmagic.mode === 'live';
    const shLive = p.modes.shippit.mode === 'live';
    if (amLive && !m.pick) { m.error = 'Choose whether the warehouse should pick it today (Urgent) or whenever they can (No rush).'; renderGiftModal(); return; }
    m.progress = amLive
      ? [{ key: 'am', label: 'Checking stock and creating the ApparelMagic order', state: 'working' }, ...(shLive ? [{ key: 'sh', label: 'Creating the Shippit order', state: 'waiting' }] : [])]
      : [{ key: 'am', label: 'Recording the parcel (nothing is ordered)', state: 'working' }];
    m.step = 'sending';
    m.sending = true;
    renderGiftModal();
    let out;
    try {
      out = await call(`/briefs/${S.job.id}/gift/send`, 'POST', { fingerprint: p.fingerprint, pick_priority: m.pick || undefined, card_message: m.card || undefined, stop_after_am: true, send_key: m.sendKey });
    } catch (err) {
      m.sending = false;
      if (err.status && err.status < 500 && err.status !== 408) {
        // Refused, and nothing was made (a changed parcel, stock that ran out, a parcel already sent): back to the check, with what to fix.
        m.step = 'check';
        await checkGift();
        m.error = err.message || 'Something went wrong. Nothing was sent.';
        renderGiftModal();
        render();
        return;
      }
      // No clear answer (a timeout, a dropped connection, a server error). Before anything else: did this press make a parcel?
      try {
        out = await findAttempt(m);
      } catch (_) {
        m.step = 'unsure';
        m.unsure = `The server didn't answer (${err.message || 'the connection failed'}), so it isn't known yet whether the order was sent.`;
        renderGiftModal();
        return;
      }
      if (!out) {
        m.step = 'check';
        await checkGift();
        m.error = `The server didn't answer (${err.message || 'the connection failed'}), and no parcel was made by that press, so nothing was sent. You can send it again: the same press can never make two orders.`;
        renderGiftModal();
        return;
      }
    }
    await afterSend(m, out);
  }

  // After the parcel exists: the Shippit order, as its own step, so a Shippit problem never touches the ApparelMagic order.
  async function afterSend(m, out) {
    const p = m.preview;
    const amLive = p.modes.apparelmagic.mode === 'live';
    const shLive = p.modes.shippit.mode === 'live';
    m.sending = false;
    S.job = out.brief;
    m.shipmentId = out.shipment_id;
    if (!m.progress) m.progress = [{ key: 'am', label: 'ApparelMagic order', state: 'working' }, ...(shLive ? [{ key: 'sh', label: 'Shippit order', state: 'waiting' }] : [])];
    let s = (S.job.shipments || []).find((x) => x.id === out.shipment_id);
    m.progress[0].state = s && s.am_order_confirmed_at ? 'done' : !amLive && s ? 'done' : 'failed';
    if (amLive && shLive && s && s.status === 'am_ordered' && s.am_order_confirmed_at && !s.tracking_number) {
      m.progress[1].state = 'working';
      m.step = 'sending';
      renderGiftModal();
      await shippitStep(m, s);
      s = (S.job.shipments || []).find((x) => x.id === out.shipment_id);
    }
    if (m.progress[1]) m.progress[1].state = s && s.tracking_number ? 'done' : m.progress[0].state === 'done' ? 'failed' : 'waiting';
    m.step = 'done';
    renderGiftModal();
    render();
  }
  async function shippitStep(m, s) {
    try {
      S.job = (await call(`/briefs/${S.job.id}/shipments/${s.id}/shippit`, 'POST', {})).brief;
      m.shippitError = null;
    } catch (err) {
      m.shippitError = err.message;
      try { S.job = (await call(`/briefs/${S.job.id}`)).brief; } catch (_) { /* the page shows the last known state */ }
    }
  }
  // Shipping only: the ApparelMagic order is kept and never placed again.
  async function retryShippit() {
    const m = S.modal;
    const s = (S.job.shipments || []).find((x) => x.id === m.shipmentId);
    if (!s) return;
    await shippitStep(m, s);
    const now = (S.job.shipments || []).find((x) => x.id === m.shipmentId);
    if (m.progress && m.progress[1]) m.progress[1].state = now && now.tracking_number ? 'done' : 'failed';
    renderGiftModal();
    render();
  }
  async function checkGiftOrder() {
    const m = S.modal;
    const r = await call(`/briefs/${S.job.id}/shipments/${m.shipmentId}/check-order`, 'POST', {});
    S.job = r.brief;
    toast(checkOrderMessage(r.state));
    renderGiftModal();
    render();
  }

  function giftDoneHtml(m) {
    const s = (S.job.shipments || []).find((x) => x.id === m.shipmentId) || {};
    const p = m.preview;
    const amLive = p.modes.apparelmagic.mode === 'live';
    const shLive = p.modes.shippit.mode === 'live';
    const confirmed = Boolean(s.am_order_id && s.am_order_confirmed_at);
    const items = (s.lines || []).reduce((n, l) => n + Number(l.quantity || 0), 0);
    const foot = '<button type="button" class="btn btn-ghost btn-sm" data-act="gift-to-jobs">Back to all briefs</button><button type="button" class="btn btn-primary btn-sm" data-act="modal-close">View the brief</button>';
    const lines = `<div class="ugc-muted">${(s.lines || []).map((l) => `${esc(nice(l.product_name))}${l.size ? ` (${esc(l.size)})` : ''} × ${esc(l.quantity)}`).join(', ')} · to ${esc((s.ship_to || {}).name || '')}</div>`;
    let title;
    let sub;
    let tone = 'green';
    if (confirmed && s.tracking_number) { title = 'Order sent to warehouse'; sub = `ApparelMagic order #${s.am_order_id} is confirmed and the Shippit order is in New Orders. Awaiting pick & pack: it shows as shipped once dispatch is confirmed.`; }
    else if (confirmed && s.status !== 'needs_attention') { title = shLive ? 'Order created — shipping needs attention' : 'Order created'; sub = shLive ? `${m.shippitError || s.last_error || "The Shippit order wasn't made."} Retry the shipping step: the ApparelMagic order is kept and won't be placed twice.` : `Shippit is switched off for UGC: create the Shippit order by hand (reference "WNDRR UGC ${s.am_order_id}"), then type its tracking number on the parcel.`; tone = 'amber'; }
    else if (s.status === 'needs_attention') { title = 'Check before trying again'; sub = s.last_error || 'It isn\'t clear whether the order exists. Check the order before doing anything else: nothing is sent again until it is known.'; tone = 'red'; }
    else if (!amLive && s.id) { title = 'Recorded only — not ordered'; sub = `Nothing went to ApparelMagic, Shippit or the warehouse. Raise the order under WNDRR UGC with Customer PO ${s.customer_po}${s.pick_priority || s.card_message ? ' (with the priority and card in its Notes)' : ''}, create the Shippit order, then type both numbers on the parcel.`; tone = 'neutral'; }
    else { title = 'Nothing was ordered'; sub = s.last_error || 'ApparelMagic refused the order. Nothing was created.'; tone = 'red'; }
    const label = !s.tracking_number ? chip('No Shippit order yet', 'neutral') : LABEL_PRINTED.has(s.tracking_state) ? chip('Printed', 'green') : chip('Not printed yet', 'amber');
    const cards = s.am_order_id ? `<div class="ugc-four">
        <div class="ugc-box"><div class="ugc-label">ApparelMagic</div><div class="ugc-big">#${esc(s.am_order_id)}</div><div class="ugc-muted">WNDRR UGC${s.am_order_date ? ` · created ${esc(fmtDay(s.am_order_date))}` : ''}</div>${confirmed ? chip('Order confirmed', 'green') : chip('Not confirmed', 'amber')}<button type="button" class="ugc-linkbtn" data-act="copy-text" data-text="${esc(s.am_order_id)}">Copy order number</button></div>
        <div class="ugc-box"><div class="ugc-label">Shippit</div>${s.tracking_number ? `<div class="ugc-big">${esc(s.tracking_number)}</div>${chip('In New Orders', 'blue')}${trackUrl(s.tracking_url) ? `<a class="ugc-linkbtn" href="${esc(trackUrl(s.tracking_url))}" target="_blank" rel="noopener">Track parcel ↗</a>` : ''}` : `<div class="ugc-big">—</div>${chip(shLive ? 'Not made' : 'By hand', shLive ? 'red' : 'neutral')}${shLive && confirmed && canSend() && s.status === 'am_ordered' ? '<button type="button" class="btn btn-primary btn-sm" data-act="gift-retry-shippit">Retry shipping only</button>' : ''}`}</div>
        <div class="ugc-box"><div class="ugc-label">Label</div>${label}<div class="ugc-muted">The warehouse prints it in Shippit, from New Orders. It shows here once Shippit tracking says so.</div></div>
        <div class="ugc-box"><div class="ugc-label">Warehouse</div>${chip(PICK_LABEL[s.pick_priority] || 'No priority', s.pick_priority === 'urgent' ? 'amber' : 'neutral')}<div>${plural(items, 'item')}</div><div class="ugc-muted">${s.card_message ? 'Card message in the Notes' : 'No card message'}</div></div>
      </div>` : '';
    const check = s.status === 'needs_attention' && S.status.apparelmagic.can_read ? '<button type="button" class="btn btn-primary btn-sm" data-act="gift-check-order">Check order</button>' : '';
    const body = `<div class="ugc-done-head ugc-done-${tone}"><span class="ugc-done-icon">${tone === 'green' ? TICK : '!'}</span><div><div>${esc(sub)}</div>${lines}</div></div>
        ${m.progress ? progressHtml(m.progress) : ''}
        ${cards}
        ${check ? `<div class="ugc-actions ugc-actions-left">${check}</div>` : ''}
        <div class="ugc-box"><strong>Next</strong><div class="ugc-muted">${confirmed ? `The warehouse confirms the Shippit order, prints the label, then picks and packs the order. The brief shows it as shipped once the courier scans it, and delivered once that's confirmed.` : s.id && !amLive ? 'Once both orders are raised, type their numbers on the parcel (Record by hand): the order number is checked in ApparelMagic.' : 'Nothing is in the warehouse yet.'}</div></div>`;
    return giftShell(title, null, body, foot);
  }

  // What a "Check order" found, in a sentence.
  function checkOrderMessage(state) {
    return {
      confirmed: 'Order confirmed in ApparelMagic.',
      unchecked: "ApparelMagic couldn't be asked just now: the order stays unconfirmed. Try again shortly.",
      unreachable: "ApparelMagic couldn't be asked just now. Try again shortly.",
      several: 'ApparelMagic has more than one order for this parcel: see the parcel.',
      none: 'No order found in ApparelMagic for this parcel.',
    }[state] || 'Checked.';
  }
  async function checkParcelOrder(id) {
    const r = await call(`/briefs/${S.job.id}/shipments/${id}/check-order`, 'POST', {});
    await refreshJob(r.brief);
    toast(checkOrderMessage(r.state), !['confirmed'].includes(r.state));
  }
  async function checkFirstOrder() {
    const s = (S.job.shipments || []).find((x) => x.status !== 'cancelled' && ((x.am_order_id && !x.am_order_confirmed_at) || x.status === 'needs_attention'));
    if (!s) { scrollToId('ugc-gift'); return; }
    await checkParcelOrder(s.id);
    scrollToId(`ugc-ship-${s.id}`);
  }
  async function loadSetup() {
    const m = S.modal;
    m.setup = { loading: true };
    renderGiftModal();
    try { m.setup = await call('/gifting/setup'); } catch (err) { m.setup = { error: `Couldn't check the setup: ${err.message}` }; }
    if (S.modal === m) renderGiftModal();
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
        <button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="brief-email"${sendable ? '' : ` disabled title="${NOT_READY}"`}>Preview &amp; email</button>
        <button type="button" class="btn btn-ghost btn-sm" data-act="brief-sent"${sendable ? '' : ` disabled title="${NOT_READY}"`}>${j.brief_sent_at ? 'Mark as sent again' : 'Mark as sent'}</button></div>
      <div class="ugc-muted">Copying or emailing a preview doesn't mark it as sent. ${j.brief_sent_at ? `Sent ${esc(when(j.brief_sent_at))}.` : 'Not sent yet.'}</div></div>`, 'mid');
  }

  // ---------- Preview & email ----------
  // The saved brief as ONE PDF (the approved Creator Guide with the creator's own pages in it), beside the email that carries it, sent from the
  // signed-in person's own mailbox (lib/ugc/briefEmail.js). The builder saves first; the PDF is made from the saved brief, and if the brief or the
  // guide changes after the preview the attachment is refreshed to review again. Opening this, previewing the PDF or copying never marks the brief
  // sent: only Send email sends, and only an answer from the mail server marks it sent ("accepted": delivery to the creator itself is never
  // confirmed, and it never means they accepted the collaboration). A failed send keeps what was typed here.
  const EMAIL_STATUS = { accepted: ['Sent · accepted by the mail server', 'green'], confirmed: ['Sent · confirmed by checking', 'green'], failed: ['Not sent', 'red'], unsure: ['Not known if sent', 'amber'], not_sent: ['Not sent', 'neutral'], sending: ['Sending', 'blue'] };
  const kb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  const whenFull = (v) => { const d = new Date(v); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('en-AU', { timeZone: 'Australia/Melbourne', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit' }); };
  const emailPdf = (briefId, e, extra = '') => `/api/ugc/briefs/${briefId}/emails/${e.id}/pdf${extra}`;
  // view: 'compose' (the PDF and the email) or 'pdf' (only the PDF, from Preview PDF)
  async function openEmail(fromBuilder, view = 'compose') {
    if (fromBuilder && S.draft && (S.dirty || !S.draft.id)) { if (!(await saveBrief())) return; }
    const id = S.job && S.job.id;
    if (!id) return;
    if (S.emailDraftsKey !== mailDraftsKey()) { S.emailDrafts = keptMailDrafts(); S.emailDraftsKey = mailDraftsKey(); }
    S.modal = { kind: 'email', briefId: id, step: 'loading', view, sendKey: newSendKey() };
    renderEmailModal();
    try {
      const prep = await call(`/briefs/${id}/email/prepare`, 'POST', {});
      const m = S.modal;
      if (!m || m.kind !== 'email') return;
      m.prep = prep;
      m.draft = S.emailDrafts[id] || { to: prep.to, subject: prep.subject, intro: prep.intro };
      m.step = 'compose';
    } catch (err) {
      if (S.modal && S.modal.kind === 'email') { S.modal.step = 'error'; S.modal.error = err.message; S.modal.noGuide = Boolean(err.data && err.data.field === 'guide'); }
    }
    renderEmailModal();
  }
  function readEmailForm() {
    const m = S.modal;
    if (!m || m.kind !== 'email' || !m.draft) return;
    const v = (n) => { const el = document.querySelector(`#ugc-modal [name="${n}"]`); return el ? el.value : null; };
    ['to', 'subject', 'intro'].forEach((k) => { const x = v(`mail_${k}`); if (x != null) m.draft[k] = x; });
    S.emailDrafts[m.briefId] = { ...m.draft };
    keepMailDrafts();
  }
  // v3.0.1: unsent email drafts (To, Subject, Message; never the password) last for this browser tab, through a reload or the PDF preview
  // opening in the same tab. A sent email's draft is dropped.
  // Kept per signed-in person, so someone else signing in on this tab doesn't get them.
  const mailDraftsKey = () => { const u = typeof state !== 'undefined' && state && state.currentUser; return `wndrr-ugc-mail-drafts:${u && u.id ? u.id : 'anon'}`; };
  function keepMailDrafts() { try { sessionStorage.setItem(S.emailDraftsKey || mailDraftsKey(), JSON.stringify(S.emailDrafts || {})); } catch (_) { /* private mode: in memory only */ } }
  function keptMailDrafts() { try { const x = JSON.parse(sessionStorage.getItem(mailDraftsKey()) || '{}'); return x && typeof x === 'object' ? x : {}; } catch (_) { return {}; } }
  // The emails a brief went out in: who to, when, who sent it, with the email itself and the exact PDF. Briefs sent and unsent attempts alike.
  function emailHistoryHtml(emails, briefId, { limit = 3 } = {}) {
    // Once one has gone, the attempts that failed before it no longer matter here.
    const went = (emails || []).findIndex((e) => e.status === 'accepted' || e.status === 'confirmed');
    const list = (emails || []).filter((e, i) => went < 0 || i <= went || !['failed', 'not_sent'].includes(e.status)).slice(0, limit);
    if (!list.length) return '';
    return `<ul class="ugc-mail-history">${list.map((e) => {
      const [label, tone] = EMAIL_STATUS[e.status] || [e.status, 'neutral'];
      const bid = briefId || e.brief_id;
      return `<li>${chip(label, tone)} <span>To ${esc(e.to_email)}</span> <span class="ugc-muted">${esc(when(e.accepted_at || e.created_at))}${e.sent_by_name ? ` · ${esc(e.sent_by_name)}` : ''}</span>
        ${e.status === 'failed' && e.error ? `<div class="ugc-muted">${esc(e.error)}</div>` : ''}
        <button type="button" class="ugc-linkbtn" data-act="mail-view" data-brief="${bid}" data-id="${e.id}">View email</button>
        <a class="ugc-linkbtn" href="${emailPdf(bid, e, '?download=1')}">Download PDF</a></li>`;
    }).join('')}</ul>`;
  }
  const factsHtml = (rows) => `<dl class="ugc-dl ugc-mail-facts">${rows.filter(([, v]) => v).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join('')}</dl>`;
  const emailFacts = (e) => [['To', esc(e.to_email)], ['From', esc(e.from_email)], ['Sent', esc(whenFull(e.accepted_at || e.created_at))], ['By', esc(e.sent_by_name || '')],
    ['Attachment', `${esc(e.pdf_name)}${e.pdf_pages ? ` <span class="ugc-muted">${plural(e.pdf_pages, 'page')}</span>` : ''}`], ['Creator Guide', e.guide_version ? `Version ${esc(e.guide_version)}` : '']];

  // One email as it went, opened from a brief or from the creator's profile (closing goes back to the profile).
  async function openSentEmail(briefId, emailId) {
    const back = S.modal && S.modal.kind === 'creator' && S.modal.creator ? S.modal.creator.id : null;
    const { email: e } = await call(`/briefs/${briefId}/emails/${emailId}`);
    S.modal = { kind: 'sent-email', back };
    const [label, tone] = EMAIL_STATUS[e.status] || [e.status, 'neutral'];
    showModal(`${modalHead(e.subject || 'Email', `Emailed to ${e.creator_name}`)}<div class="modal-body ugc-mail">
        <div>${chip(label, tone)}</div>
        ${factsHtml(emailFacts(e))}
        ${e.error ? `<div class="ugc-caution">${esc(e.error)}</div>` : ''}
        <div class="ugc-mail-text">${esc(e.intro)}</div></div>
      <div class="ugc-modal-foot"><a class="ugc-linkbtn" href="${emailPdf(briefId, e)}" target="_blank" rel="noopener">Open the PDF that went ↗</a><div class="ugc-actions"><a class="btn btn-ghost btn-sm ugc-btn-outline" href="${emailPdf(briefId, e, '?download=1')}">Download PDF</a><button type="button" class="btn btn-primary btn-sm" data-act="modal-close">${back ? 'Back' : 'Close'}</button></div></div>`, 'mid', 'ugc-modal-email');
  }

  // The connection, the last email's problem if any, and the email itself.
  function emailSideHtml(m) {
    const p = m.prep;
    const mb = p.mailbox;
    const a = p.attachment;
    const d = m.draft;
    const j = S.job || {};
    const unsure = p.open && p.open.status === 'unsure' ? p.open : null;
    const sending = m.step === 'sending';
    const connect = !mb.connected ? `<div class="ugc-mail-connect">
        <strong>Connect email</strong>
        ${mb.can_connect ? `<div class="ugc-muted">Briefs are sent from your own mailbox, <strong>${esc(mb.email)}</strong>, so replies come straight back to you. Signing in to the Pipeline doesn't give it access to your mailbox: enter your email account's password once to connect it. The mail server checks it, it's stored encrypted, and it's only used when you press Send email.</div>
          ${mb.problem ? `<div class="ugc-caution">${esc(mb.problem)}</div>` : ''}
          <div class="ugc-mail-connect-row"><label class="ux-field">Email password for ${esc(mb.email)}<input type="password" name="mailbox_password" autocomplete="current-password" maxlength="512"></label>
          <button type="button" class="btn ugc-btn-black btn-sm" data-act="mail-connect"${m.connecting ? ' disabled' : ''}>${m.connecting ? 'Checking…' : 'Connect email'}</button></div>
          ${m.connectError ? `<div class="ugc-warn">${esc(m.connectError)}</div>` : ''}` : `<div class="ugc-warn">${esc(mb.why_not || "Your mailbox can't be connected here.")}</div>`}
      </div>` : '';
    const from = mb.connected ? `<div class="ugc-mail-row"><span class="ugc-label">From</span><span>${esc(mb.name)} &lt;${esc(mb.email)}&gt;</span><button type="button" class="ugc-linkbtn" data-act="mail-disconnect">Disconnect</button></div>` : '';
    const notice = m.notice ? `<div class="ugc-caution">${esc(m.notice)}</div>` : '';
    const error = m.sendError ? `<div class="ugc-warn" role="alert"><strong>Not sent.</strong> ${esc(m.sendError)} Your message is kept here, and the brief isn't marked as sent.</div>` : '';
    const unsureBox = unsure ? `<div class="ugc-caution ugc-mail-unsure"><div><strong>It isn't known whether the last email went.</strong> ${esc(unsure.error || '')}</div>
        <div>Ask ${esc(first(j.creator_name))} whether it arrived before sending again, so they don't get it twice.</div>
        <div class="ugc-actions ugc-actions-left"><button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="mail-resolve" data-sent="1" data-id="${unsure.id}">It arrived: mark as sent</button><button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="mail-resolve" data-sent="0" data-id="${unsure.id}">It didn't arrive: allow sending</button></div></div>` : '';
    const before = emailHistoryHtml(j.emails, m.briefId);
    return `${unsureBox}${connect}${notice}${error}
      ${from}
      <label class="ux-field"><span class="ugc-label">To</span><input type="email" name="mail_to" value="${esc(d.to)}" maxlength="254" placeholder="creator@example.com" autocomplete="off"${sending ? ' disabled' : ''}></label>
      ${!p.to ? '<div class="ugc-muted ugc-mail-hint">No email is saved for this creator: type it here.</div>' : ''}
      <label class="ux-field"><span class="ugc-label">Subject</span><input type="text" name="mail_subject" value="${esc(d.subject)}" maxlength="200"${sending ? ' disabled' : ''}></label>
      <label class="ux-field"><span class="ugc-label">Message</span><textarea name="mail_intro" rows="18" maxlength="5000"${sending ? ' disabled' : ''}>${esc(d.intro)}</textarea></label>
      <div class="ugc-mail-att"><span class="ugc-mail-pdf">PDF</span><div><strong>${esc(a.name)}</strong><div class="ugc-muted">${plural(a.pages, 'page')} · ${kb(a.bytes)} · Creator Guide version ${esc(a.guide_version)}</div></div>
        <a class="btn btn-ghost btn-sm ugc-btn-outline" href="${m.pdfSrc}" target="_blank" rel="noopener">Open ↗</a></div>
      ${before ? `<div class="ugc-label">Sent before</div>${before}` : ''}`;
  }
  function emailFootHtml(m) {
    const p = m.prep;
    const unsure = p.open && p.open.status === 'unsure';
    const sending = m.step === 'sending';
    const close = `<button type="button" class="btn btn-ghost btn-sm" data-act="modal-close"${sending ? ' disabled' : ''}>${m.view === 'pdf' ? 'Close' : 'Cancel'}</button>`;
    if (m.view === 'pdf') return `<span class="ugc-muted">This is exactly what ${esc(first((S.job || {}).creator_name))} gets. Nothing has been sent.</span><div class="ugc-actions">${close}<button type="button" class="btn btn-primary btn-sm" data-act="mail-continue">Continue to email</button></div>`;
    const why = !p.mailbox.connected ? 'Connect your email to send' : !p.sendable ? NOT_READY : unsure ? 'Settle the last email first' : '';
    return `<span class="ugc-muted">${sending ? 'Sending from your mailbox…' : 'Only Send email sends it. The brief is marked as sent once the mail server accepts it.'}</span>
      <div class="ugc-actions">${close}<button type="button" class="btn btn-primary btn-sm" data-act="mail-send"${why || sending ? ' disabled' : ''}${why ? ` title="${esc(why)}"` : ''}>${sending ? 'Sending…' : 'Send email'}</button></div>`;
  }
  function renderEmailModal() {
    const m = S.modal;
    if (!m || m.kind !== 'email') return;
    const j = S.job || {};
    if (m.step === 'loading') { showModal(`${modalHead('Preview & email', 'Saving the brief and making its PDF…')}<div class="modal-body"><div class="ugc-muted">Making the PDF…</div></div>`, 'mid', 'ugc-modal-email'); return; }
    if (m.step === 'error') {
      const guideBtn = m.noGuide ? '<button type="button" class="btn btn-primary btn-sm" data-act="guide-open">Open Creator Guide</button>' : '<button type="button" class="btn btn-primary btn-sm" data-act="mail-reload">Try again</button>';
      showModal(`${modalHead('Preview & email')}<div class="modal-body"><div class="ugc-warn">${esc(m.error || "Couldn't make the PDF.")}</div></div><div class="ugc-modal-foot"><span class="ugc-muted">Your brief is saved. Nothing was sent.</span><div class="ugc-actions"><button type="button" class="btn btn-ghost btn-sm" data-act="modal-close">Close</button>${guideBtn}</div></div>`, 'mid', 'ugc-modal-email');
      return;
    }
    if (m.step === 'done') {
      const e = m.result;
      const body = `<div class="ugc-done-head ugc-done-green"><span class="ugc-done-icon">${TICK}</span><div><div><strong>${esc(first(j.creator_name))}'s brief is on its way.</strong></div>
          <div class="ugc-muted">The mail server accepted it. Delivery to the creator isn't confirmed. ${e.saved_to_sent ? 'A copy is in your Sent folder.' : "A copy couldn't be saved to your Sent folder."}</div></div></div>
        ${factsHtml([...emailFacts(e), ['Status', chip('Brief sent', 'blue')]])}
        <div class="ugc-muted">This email and its exact PDF are kept on the brief and on ${esc(first(j.creator_name))}'s profile. Sending it doesn't mean they've accepted the collaboration.</div>`;
      showModal(`${modalHead('Email sent')}<div class="modal-body">${body}</div><div class="ugc-modal-foot"><a class="ugc-linkbtn" href="${emailPdf(m.briefId, e)}" target="_blank" rel="noopener">View the PDF that was sent ↗</a><div class="ugc-actions"><button type="button" class="btn btn-ghost btn-sm ugc-btn-outline" data-act="mail-view" data-brief="${m.briefId}" data-id="${e.id}">View email</button><button type="button" class="btn btn-primary btn-sm" data-act="modal-close">Done</button></div></div>`, 'mid', 'ugc-modal-email');
      return;
    }
    const a = m.prep.attachment;
    m.pdfSrc = `/api/ugc/briefs/${m.briefId}/email/pdf?v=${esc(a.sha256.slice(0, 12))}`;
    const side = document.getElementById('ugc-mail-side');
    const shown = document.getElementById('ugc-mail-pdf');
    // A redraw touches only the email and the buttons, so the PDF being read stays where it is. It keeps the reader's place too, except after
    // connecting a mailbox or a failed send, when it goes back to the top so the From line, or the message about what happened, is in view.
    const keepTop = m.toTop ? 0 : (side || {}).scrollTop || 0;
    m.toTop = false;
    if (side && shown && shown.dataset.src === m.pdfSrc) {
      side.innerHTML = emailSideHtml(m);
      document.getElementById('ugc-mail-foot').innerHTML = emailFootHtml(m);
    } else {
      const canShow = navigator.pdfViewerEnabled !== false;
      const viewer = `<div class="ugc-mail-view" id="ugc-mail-pdf" data-src="${m.pdfSrc}">${canShow ? `<iframe src="${m.pdfSrc}#navpanes=0&view=FitH" title="${esc(a.name)}"></iframe>` : `<div class="ugc-mail-noview"><div>This browser can't show a PDF inside the page.</div><a class="btn btn-ghost btn-sm ugc-btn-outline" href="${m.pdfSrc}" target="_blank" rel="noopener">Open the PDF ↗</a></div>`}</div>`;
      showModal(`${modalHead('Preview & email', `To ${j.creator_name || 'the creator'}: check the PDF, then the email.`)}<div class="modal-body ugc-mail-cols">${viewer}<div class="ugc-mail" id="ugc-mail-side">${emailSideHtml(m)}</div></div><div class="ugc-modal-foot" id="ugc-mail-foot">${emailFootHtml(m)}</div>`, 'wide', 'ugc-modal-email ugc-modal-preview');
    }
    const box = document.querySelector('#ugc-modal .ugc-modal');
    if (box) box.scrollTop = 0; // the box itself never scrolls now
    if (box) box.classList.toggle('ugc-pdf-only', m.view === 'pdf');
    const now = document.getElementById('ugc-mail-side'); if (now) now.scrollTop = keepTop;
  }
  async function connectMailbox() {
    const m = S.modal;
    readEmailForm();
    const el = document.querySelector('#ugc-modal [name="mailbox_password"]');
    const password = el ? el.value : '';
    if (!password) { m.connectError = 'Enter your email password.'; renderEmailModal(); return; }
    m.connecting = true; m.connectError = null;
    renderEmailModal();
    try {
      m.prep.mailbox = (await call('/mailbox', 'POST', { password })).mailbox;
      m.toTop = true; // connected: back to the top of the composer, with its From line
    } catch (err) { m.connectError = err.message; }
    m.connecting = false;
    renderEmailModal();
  }
  async function sendEmail() {
    const m = S.modal;
    readEmailForm();
    m.sendError = null; m.notice = null;
    m.step = 'sending';
    renderEmailModal();
    try {
      const a = m.prep.attachment;
      const out = await call(`/briefs/${m.briefId}/email/send`, 'POST', { ...m.draft, fingerprint: a.fingerprint, pdf_sha256: a.sha256, send_key: m.sendKey });
      S.job = out.brief;
      if (S.draft && S.draft.id === out.brief.id) { S.draft.sentAt = out.brief.brief_sent_at; S.draft.status = out.brief.status; }
      const e = out.email;
      if (e.status === 'accepted' || e.status === 'confirmed') { delete S.emailDrafts[m.briefId]; keepMailDrafts(); m.result = e; m.step = 'done'; render(); renderEmailModal(); return; }
      m.sendKey = newSendKey();
      m.step = 'compose';
      if (e.status === 'unsure') m.prep.open = e; else m.sendError = e.error || "It wasn't sent.";
    } catch (err) {
      m.step = 'compose';
      if (err.data && err.data.changed) { m.prep.attachment = err.data.attachment; m.notice = 'The brief or the Creator Guide changed since you previewed it, so nothing was sent. The PDF has been remade: check it again, then send.'; }
      else { m.sendError = err.message; if (err.data && err.data.field === 'mailbox') { try { m.prep.mailbox = (await call('/mailbox')).mailbox; } catch (_) { /* keep */ } } }
      m.sendKey = newSendKey();
    }
    m.toTop = true; // not sent: the message about it is at the top
    render();
    renderEmailModal();
  }
  async function resolveEmail(emailId, sent) {
    const m = S.modal;
    readEmailForm();
    const out = await call(`/briefs/${m.briefId}/emails/${emailId}/resolve`, 'POST', { sent });
    S.job = out.brief;
    m.prep.open = null;
    render();
    renderEmailModal();
    toast(sent ? 'Marked as sent.' : 'It can be sent again.');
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
          <li>Then finish in Meta Upload: pick the product and concept, check the copy and send it. It goes into Meta <strong>switched on</strong>, and runs once Meta has reviewed it.</li>
        </ol>
        ${m.error ? `<div class="ugc-warn">${esc(m.error)}</div>` : ''}
        <div class="ugc-actions"><button type="button" class="btn btn-ghost btn-sm" data-act="modal-close">Cancel</button></div>`
      : m.step === 'uploading' ? `<div>Uploading <strong>${esc(m.fileName)}</strong></div><div class="ugc-bar"><span style="width:${m.progress}%"></span></div><div class="ugc-muted">${m.progress}% · keep this open until it finishes.</div>`
        : `<div class="ugc-done-head ugc-done-green"><span class="ugc-done-icon">${TICK}</span><div><strong>On Meta Upload.</strong> <span class="ugc-muted">Finish it there: pick the product and concept, check the copy and send it. It goes in switched on. This brief shows when it reaches Meta.</span></div></div>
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
    if (!same) { S.openForm = null; S.addFor = null; S.recordFor = null; S.editDetails = false; S.results = null; S.briefMention = null; }
    S.pick = null; S.stock = null;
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
    await Promise.all([loadConcepts(), loadTagOptions(), loadGuide()]);
    S.draft = draftFrom(S.job, S.creator);
    resetBuilderState();
    S.view = 'brief';
    render();
    window.scrollTo({ top: 0 });
  }
  async function toJobs() {
    S.view = 'jobs'; S.job = null; S.pick = null; S.stock = null; S.briefMention = null;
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
    else if (key === 'check_order') await checkFirstOrder();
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
    if (T) T.bind(el, head);
  }

  function onInput(e) {
    const t = e.target;
    if (pickerInput(t)) return;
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
      const box = t.closest('.ux-field, .ugc-f, .ugc-stat, .ugc-aiinst, .ugc-assign-who');
      const err = box && box.querySelector('.ugc-field-error');
      if (err && t.id !== 'ugc-product-q') err.remove();
      const b = t.dataset.b;
      if (b === 'videos') { setVideos(d, t.value); return; }
      if (b === 'hookVariations') { d.hookVariations = t.value; touched(); return; }
      if (b === 'fee') { d.fee = t.value; d.feeAuto = false; touched(); return; }
      if (b === 'due') { d.due = t.value; touched(); return; }
      if (b === 'audience' || b === 'creative' || b === 'extra' || b === 'direction') { d[b] = t.value; touched(); return; }
      if (t.dataset.ref !== undefined) {
        const i = Number(t.dataset.ref);
        while (d.refs.length <= i) d.refs.push({ url: '', label: '' });
        d.refs[i][t.dataset.field] = t.value;
        if (S.fieldErrors && S.fieldErrors[`ref:${i}`]) showRefError(i, false); // fixed or emptied: the message goes as it is typed
        touched();
        return;
      }
      if (t.dataset.list) { d.brief[t.dataset.list][Number(t.dataset.i)] = t.value; touched(); return; }
      if (t.dataset.script !== undefined) { d.brief.scripts[Number(t.dataset.script)][t.dataset.field] = t.value; touched(); return; }
      if (t.dataset.note) { d[t.dataset.note] = t.value; touched(); return; }
    }
  }

  // The number of videos changes a fee that came from their rate.
  function setVideos(d, v) {
    d.videos = v;
    if (d.feeAuto) { d.fee = feeText(suggestedFee(d.creator, d.videos)); const f = root().querySelector('[data-b="fee"]'); if (f) f.value = d.fee; }
    touched();
  }
  // v3.0.1: a link row's message, shown or cleared in place (the boxes aren't redrawn, so typing and focus carry on). add: also show a new
  // problem (when the box is left); otherwise only an existing message is updated or cleared.
  function showRefError(i, add) {
    const d = S.draft;
    if (!d || !d.refs[i]) return;
    S.fieldErrors = S.fieldErrors || {};
    const p = B.refProblem(d.refs[i]);
    const key = `ref:${i}`;
    if (!p && !S.fieldErrors[key]) return;
    if (p && !add && !S.fieldErrors[key]) return;
    S.fieldErrors = { ...S.fieldErrors };
    if (p) S.fieldErrors[key] = p.message; else delete S.fieldErrors[key];
    if (!Object.keys(S.fieldErrors).length && S.saveState && S.saveState.error) S.saveState = null;
    const box = document.querySelector(`#ugc-root [data-ref="${i}"][data-field="url"]`);
    const item = box && box.closest('.ugc-refitem');
    if (!item) return;
    const old = item.querySelector('.ugc-ref-error');
    if (old) old.remove();
    if (p) { item.insertAdjacentHTML('beforeend', refErr(i)); box.setAttribute('aria-invalid', 'true'); box.setAttribute('aria-describedby', `ugc-ref-err-${i}`); } else { box.removeAttribute('aria-invalid'); box.removeAttribute('aria-describedby'); }
  }
  function onChange(e) {
    const t = e.target;
    if (pickerChange(t)) return;
    if (S.view === 'brief' && S.draft && t.dataset.ref !== undefined) { showRefError(Number(t.dataset.ref), true); return; } // left the box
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
      if (['raw', 'cleanEdit', 'showExtra'].includes(t.dataset.b)) {
        d[t.dataset.b] = t.checked;
        touched();
        if (t.dataset.b === 'showExtra') { refreshBuilderBits({ deliver: true }); const x = t.checked && document.querySelector('#ugc-deliver [data-b="extra"]'); if (x) x.focus(); }
        return;
      }
      if (t.dataset.bp !== undefined) {
        const p = d.products[Number(t.dataset.bp)];
        if (!p) return;
        p[t.dataset.field] = t.dataset.field === 'quantity' ? Math.max(1, Math.min(10, Number(t.value) || 1)) : t.value;
        productsTouched();
        return;
      }
    }
    if (act === 'match') { run(async () => refreshJob((await call(`/briefs/${S.job.id}/content/${t.dataset.id}`, 'PATCH', { deliverable: t.value })).brief)); return; }
  }

  function onClick(e) {
    const t = e.target.closest('[data-act]');
    if (!t || t.tagName === 'SELECT' || (t.tagName === 'INPUT' && t.type !== 'button')) return;
    const act = t.dataset.act;
    const id = Number(t.dataset.id);
    if (t.tagName === 'A' && !t.target) e.preventDefault();
    if (t.disabled) return;
    const d = S.draft;
    if (pickerClick(t, act)) return;
    switch (act) {
      case 'to-jobs':
        if (S.view === 'brief') { run(async () => { if (await leaveBuilder()) await toJobs(); }); break; }
        run(toJobs); break;
      case 'tab': run(() => goTab(t.dataset.tab)); break;
      case 'to-home':
        if (S.view === 'brief') { run(async () => { if (await leaveBuilder()) await goTab(S.home || 'tracker'); }); break; }
        run(() => goTab(S.home || 'tracker')); break;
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
      case 'ship-check': run(() => checkParcelOrder(id)); break;
      case 'check-order-first': run(checkFirstOrder); break;
      case 'ship-release':
        run(async () => {
          if (!(await confirmDialog('A fresh search of ApparelMagic found no order for this parcel. Allow it to be ordered again? Only do this if you also checked ApparelMagic yourself.', { okLabel: 'Allow ordering again' }))) return;
          await refreshJob((await call(`/briefs/${S.job.id}/shipments/${id}/release`, 'POST', {})).brief);
          toast('The parcel can be ordered again.');
        });
        break;
      case 'ship-release-shipping':
        run(async () => {
          if (!(await confirmDialog("Only if you checked Shippit and this parcel isn't there: allow the Shippit step to run again? The ApparelMagic order is kept.", { okLabel: 'Allow the Shippit step' }))) return;
          await refreshJob((await call(`/briefs/${S.job.id}/shipments/${id}/release-shipping`, 'POST', {})).brief);
          toast('The Shippit step can run again.');
        });
        break;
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
        if (!text) { toast('Nothing to copy yet: say what they should create first.', true); break; }
        closeMenus();
        copyBrief(text);
        break;
      }
      case 'brief-email': run(() => openEmail(S.view === 'brief')); break;
      case 'brief-pdf': run(() => openEmail(S.view === 'brief', 'pdf')); break;
      case 'mail-view': run(() => openSentEmail(Number(t.dataset.brief), id)); break;
      case 'guide-open': closeMenus(); run(openGuide); break;
      case 'brief-sent':
        closeMenus();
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
      case 'b-step': {
        if (!d) break;
        const key = t.dataset.key;
        const [min, max] = STEP[key];
        const v = Math.min(max, Math.max(min, (Number(d[key]) || 0) + Number(t.dataset.by)));
        const box = document.getElementById(`ugc-b-${key}`);
        if (box) box.value = v;
        if (key === 'videos') setVideos(d, v); else { d[key] = v; touched(); }
        break;
      }
      case 'b-fold': S.fold.aiNotes = !t.closest('details').open; break;
      case 'b-add-hook':
        if (d) { d.brief.hooks.push(''); d.sections = withKey(d.sections, 'hooks', true); touched(); refreshBuilderBits({ editor: true }); focusLast('input[data-list="hooks"]'); }
        break;
      case 'b-add-script':
        if (d) { d.brief.scripts.push({ title: '', text: '' }); touched(); refreshBuilderBits({ editor: true }); focusLast('textarea[data-script]'); }
        break;
      case 'script-remove':
        if (d) {
          run(async () => {
            const i = Number(t.dataset.i);
            if (String((d.brief.scripts[i] || {}).text || '').trim() && !(await confirmDialog('Remove this script? What is written in it goes when you save.', { okLabel: 'Remove' }))) return;
            d.brief.scripts.splice(i, 1);
            if (S.ai && S.ai.suggestion && !d.brief.scripts.length) delete S.ai.suggestion.scripts;
            touched(); refreshBuilderBits({ editor: true });
          });
        }
        break;
      case 'b-ref-add':
        if (d) { d.refs.push({ url: '', label: '' }); touched(); refreshBuilderBits({ editor: true }); focusLast('[data-ref][data-field="url"]'); }
        break;
      case 'b-add-notes':
        if (d) { d.showNotes = true; refreshBuilderBits({ editor: true }); focusLast('[data-note="include"]'); }
        break;
      case 'notes-remove':
        if (d) {
          run(async () => {
            if (`${d.include}${d.avoid}`.trim() && !(await confirmDialog('Remove the specific notes and things to avoid? They go when you save.', { okLabel: 'Remove' }))) return;
            d.include = ''; d.avoid = ''; d.showNotes = false;
            touched(); refreshBuilderBits({ editor: true });
          });
        }
        break;
      case 'b-leftovers': if (d) copyLeftovers(); break;
      case 'b-share': if (d) { d.sections = withKey(d.sections, t.dataset.key, true); touched(); refreshBuilderBits({ editor: true }); } break;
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
      case 'b-ref-remove': if (d) {
        // v3.0.1: the row's link leaves the preview and everything made after; the other rows' messages move with their rows
        const gone = Number(t.dataset.i);
        d.refs.splice(gone, 1);
        const errs = { ...S.fieldErrors };
        Object.keys(errs).filter((k) => k.startsWith('ref:')).forEach((k) => delete errs[k]);
        Object.entries(S.fieldErrors || {}).forEach(([k, v]) => { if (!k.startsWith('ref:')) return; const n = Number(k.slice(4)); if (n !== gone) errs[`ref:${n > gone ? n - 1 : n}`] = v; });
        S.fieldErrors = errs;
        touched(); refreshBuilderBits({ editor: true });
      } break;
      case 'b-product-search': openPicker('builder'); break;
      case 'b-products-ok': if (d) { d.productsChanged = false; touched(); refreshBuilderBits({ editor: true }); } break;
      case 'list-remove':
        if (d) { d.brief[t.dataset.list].splice(Number(t.dataset.i), 1); if (t.dataset.list === 'caption_ideas') d.showCaptions = d.brief.caption_ideas.length > 0; touched(); refreshBuilderBits({ editor: true }); }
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
      run(async () => {
        const box = form.querySelector('[name=cancelled]');
        data.cancelled = Boolean(box && box.checked);
        const res = await call(`/briefs/${S.job.id}/shipments/${form.dataset.id}`, 'PATCH', data);
        S.recordFor = null;
        await refreshJob(res.brief);
        const s = (res.brief.shipments || []).find((x) => String(x.id) === String(form.dataset.id));
        toast(s && s.am_order_id && !s.am_order_confirmed_at ? "Saved. The order number couldn't be confirmed in ApparelMagic yet, so the parcel shows Checking order." : 'Parcel saved.');
      });
    }
  }

  // ---------- modal events ----------
  // Closing a creator form opened from a new job goes back to that job form, as it was; one opened from the gift check goes back to the check.
  function closeModalOrBack(discard) {
    const m = S.modal;
    // A creator profile with changes that aren't saved asks before it closes (the X, Cancel, a click outside, all the same).
    if (m && m.kind === 'creator' && discard !== true && creatorDirty()) {
      run(async () => {
        if (await confirmDialog('You have unsaved changes. Close without saving them?', { okLabel: 'Discard changes', cancelLabel: 'Keep editing' })) closeModalOrBack(true);
      });
      return;
    }
    if (m && m.kind === 'gift' && m.step === 'sending') return; // never closed half way through sending
    if (m && m.kind === 'gift') { S.pick = null; hideModal(); render(); return; }
    if (m && m.kind === 'meta' && m.step === 'uploading') return;
    if (m && m.kind === 'email' && m.step === 'sending') return; // never closed half way through sending
    if (m && m.kind === 'email' && m.step === 'compose') readEmailForm();
    if (m && m.kind === 'guide' && m.uploading) return;
    if (m && m.kind === 'sent-email' && m.back) { run(() => openCreator(m.back)); return; }
    const then = m && m.kind === 'creator' && m.thenBrief;
    if (then) { run(() => openCreatorPicker(then.mode)); return; }
    if (m && m.kind === 'creator' && m.thenGift) { const g = m.thenGift; S.modal = g; g.step = 'loading'; renderGiftModal(); run(checkGift); return; }
    hideModal();
  }

  // Country changed on a creator's profile: the state becomes a region (or back), and the labels follow. A state picked before is kept
  // for when Australia is picked again, and a region the same way.
  function setAddressCountry(form, country) {
    const au = isAu(country);
    const field = form.querySelector('[data-addr="state"]');
    const input = field && field.querySelector('[name="state"]');
    if (input && au !== (input.tagName === 'SELECT')) {
      if (au) form.dataset.region = input.value; else form.dataset.auState = input.value;
      field.outerHTML = stateField(country, au ? form.dataset.auState || '' : form.dataset.region || '');
    }
    const suburb = form.querySelector('[data-addr="suburb"]');
    if (suburb && suburb.firstChild && suburb.firstChild.nodeType === 3) suburb.firstChild.nodeValue = au ? 'Suburb' : 'Suburb or town';
    const postcode = form.querySelector('[name="postcode"]');
    if (postcode) postcode.inputMode = au || /^new zealand$/i.test(String(country).trim()) ? 'numeric' : 'text';
    const note = form.querySelector('[data-addr="note"]');
    if (note) note.hidden = au;
  }

  function onModalChange(e) {
    const t = e.target;
    if (t.name === 'country' && t.form && t.form.dataset.form === 'creator') { setAddressCountry(t.form, t.value); return; }
    if (t.dataset && t.dataset.tagInput) { addTypedTags(t.closest('[data-tags]')); return; }
    if (S.modal && S.modal.kind === 'gift' && pickerChange(t)) return;
    if (t.name === 'pick_priority' && S.modal && S.modal.kind === 'gift') { readGiftForm(); document.querySelectorAll('#ugc-modal .ugc-radio').forEach((r) => r.classList.toggle('on', r.querySelector('input').checked)); return; }
    if (t.dataset.act === 'meta-file' && t.files[0]) uploadToMeta(t.files[0]);
  }

  function onModalClick(e) {
    if (e.target.id === 'ugc-modal') { closeModalOrBack(); return; }
    if (e.target.classList && e.target.classList.contains('ugc-tags')) { e.target.querySelector('[data-tag-input]').focus(); return; }
    const x = e.target.closest('[data-act="tag-remove"]');
    if (x) {
      const wrap = x.closest('[data-tags]');
      const gone = x.closest('.ugc-tag').dataset.tag;
      setTags(wrap, tagsOf(wrap).filter((t) => t !== gone));
      wrap.querySelector('[data-tag-input]').focus();
      return;
    }
    const t = e.target.closest('[data-act]');
    if (!t) return;
    if (t.tagName === 'A' && !t.target) e.preventDefault();
    if (t.disabled) return;
    const act = t.dataset.act;
    const m = S.modal;
    if (m && m.kind === 'gift' && m.step === 'check' && pickerClick(t, act)) return;
    if (act === 'ship-toggle') { toggleShipping(t); return; }
    if (act === 'modal-close') closeModalOrBack();
    if (act === 'import-back' && m && m.kind === 'import') { m.step = 'input'; renderImportModal(); }
    if (act === 'import-go' && m && m.kind === 'import') run(runImport);
    // Going to a brief from a profile with unsaved changes asks first.
    const leaveCreator = async () => !(m && m.kind === 'creator' && creatorDirty()) || confirmDialog('You have unsaved changes. Leave without saving them?', { okLabel: 'Discard changes', cancelLabel: 'Keep editing' });
    if (act === 'open-job') run(async () => { if (!(await leaveCreator())) return; hideModal(); await openJobOrDraft(Number(t.dataset.id)); });
    if (act === 'new-brief') run(async () => { if (!(await leaveCreator())) return; await openNewBrief(Number(t.dataset.creator)); });
    if (act === 'pick-creator' && m && m.kind === 'pick-creator') run(() => (m.mode === 'change' ? changeCreator(Number(t.dataset.id)) : openNewBrief(Number(t.dataset.id))));
    if (act === 'pick-new-creator' && m && m.kind === 'pick-creator') run(() => openCreator(null, { thenBrief: { mode: m.mode } }));
    if (act === 'copy-text') copyText(t.dataset.text);
    if (act === 'to-meta-upload') { hideModal(); if (typeof switchTab === 'function') switchTab('meta-upload'); }
    if (act === 'brief-copy') {
      const text = B.toText(m && m.fromBuilder && S.draft ? draftModel(S.draft) : jobModel(S.job));
      if (!text) toast('Nothing to copy yet: say what they should create first.', true);
      else copyBrief(text);
    }
    if (act === 'brief-email') { const fb = Boolean(m && m.fromBuilder); hideModal(); run(() => openEmail(fb)); }
    if (act === 'mail-view') run(async () => { if (!(await leaveCreator())) return; await openSentEmail(Number(t.dataset.brief), Number(t.dataset.id)); });
    if (act === 'guide-open') run(openGuide);
    if (m && m.kind === 'email') {
      if (act === 'mail-continue') { m.view = 'compose'; renderEmailModal(); }
      if (act === 'mail-connect') run(connectMailbox);
      if (act === 'mail-send') run(sendEmail);
      if (act === 'mail-reload') { const { view } = m; hideModal(); run(() => openEmail(false, view)); }
      if (act === 'mail-resolve') run(() => resolveEmail(Number(t.dataset.id), t.dataset.sent === '1'));
      if (act === 'mail-disconnect') run(async () => { readEmailForm(); m.prep.mailbox = (await call('/mailbox', 'DELETE')).mailbox; renderEmailModal(); });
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
    if (act === 'gift-attempt' && m && m.kind === 'gift') run(checkAttempt);
    if (act === 'gift-check-order' && m && m.kind === 'gift') run(checkGiftOrder);
    if (act === 'gift-setup' && m && m.kind === 'gift') { readGiftForm(); run(loadSetup); }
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
    if (form.dataset.form === 'guide') { run(() => uploadGuide(form)); return; }
    if (form.dataset.form === 'creator') form.querySelectorAll('[data-tags]').forEach(addTypedTags);
    const data = formData(form);
    if (form.dataset.form === 'creator') {
      const m = S.modal;
      const c = m && m.creator;
      const then = !c && m && m.thenBrief;
      run(async () => {
        const res = c ? await call(`/creators/${c.id}`, 'PATCH', data) : await call('/creators', 'POST', data);
        loadTagOptions();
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
        if (S.view === 'tracker' && T) await T.afterCreatorSaved();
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
    if (t && S.modal && S.modal.kind === 'gift' && t.closest && t.closest('#ugc-modal')) pickerInput(t);
  });
  // A screenshot pasted (⌘V) or dropped while the product picker is open goes to Add from screenshot.
  document.addEventListener('paste', pickerPaste);
  document.addEventListener('dragover', pickerDrop);
  document.addEventListener('drop', pickerDrop);
})();
