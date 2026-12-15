// UGC page (docs/ugc-module.md): creators, briefs written with Claude, gifting through ApparelMagic + Shippit, and content review.
// Server: src/routes/ugc.js. Everything lives inside this closure except ugcLoadPage, which app.js's switchTab calls.
(function () {
  'use strict';

  const BRIEF_LABEL = { draft: 'Draft', briefed: 'Briefed', gifting: 'Gifting', filming: 'Filming', content_received: 'Content received', approved: 'Approved', live: 'Live', cancelled: 'Cancelled' };
  const BOARD = ['draft', 'briefed', 'gifting', 'filming', 'content_received', 'approved', 'live'];
  const CREATOR_LABEL = { prospect: 'Prospect', active: 'Active', paused: 'Paused', archived: 'Archived' };
  const PAYMENT_LABEL = { unpaid: 'Unpaid', approved: 'Approved to pay', paid: 'Paid', not_applicable: 'No fee' };
  const CONTENT_LABEL = { received: 'To review', approved: 'Approved', changes_requested: 'Changes requested', rejected: 'Rejected', sent_to_meta: 'On Meta' };
  const PICK_LABEL = { urgent: 'Urgent: pick today', no_rush: 'No rush' };
  const SHIP_LABEL = { draft: 'Recorded', am_ordered: 'ApparelMagic ordered', shippit_created: 'Shippit parcel made', in_transit: 'In transit', delivered: 'Delivered', needs_attention: 'Needs attention', cancelled: 'Cancelled' };
  const AU_STATES = ['NSW', 'VIC', 'QLD', 'SA', 'WA', 'TAS', 'NT', 'ACT'];
  const TOP_SIZES = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL'];
  // A size the list doesn't have (an imported "S-M") is added to it, so saving the creator never blanks it.
  const sizesWith = (current) => (current && !TOP_SIZES.includes(current) ? [...TOP_SIZES, current] : TOP_SIZES);

  const S = {
    bound: false, view: 'briefs', status: null, creators: null, briefs: null, showClosed: false,
    brief: null, briefCreator: null, preview: null, editing: false, concepts: null, filming: null,
    modal: null, // { kind: 'creator' | 'new-brief', id, perf, briefs, events }
    searchTimer: null, recordFor: null, busy: false,
  };

  // ---------- helpers ----------
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const call = (path, method, body) => api(`/ugc${path}`, method ? { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) } : {});
  const money = (v) => (v == null || v === '' ? '' : `$${Number(v).toLocaleString('en-AU', { maximumFractionDigits: 2 })}`);
  const dayFmt = (v) => {
    if (!v) return '';
    const d = new Date(String(v).length === 10 ? `${v}T00:00:00` : v);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short' });
  };
  const when = (v) => {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  };
  const isoDay = (v) => (v ? String(v).slice(0, 10) : '');
  const todayLocal = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const chip = (text, tone) => `<span class="ugc-chip ugc-chip-${tone || 'neutral'}">${esc(text)}</span>`;
  const options = (list, current, labels) => list.map((v) => `<option value="${esc(v)}"${v === current ? ' selected' : ''}>${esc(labels ? labels[v] || v : v)}</option>`).join('');
  const canSend = () => Boolean(S.status && S.status.can_send);
  const fail = (err) => toast(err && err.message ? err.message : 'Something went wrong.', true);
  const root = () => document.getElementById('ugc-root');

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

  // ---------- loading ----------
  async function loadStatus() { S.status = await call('/status'); }
  async function loadBriefs() { S.briefs = (await call(`/briefs${S.showClosed ? '' : '?open=1'}`)).briefs; }
  async function loadCreators() { S.creators = (await call('/creators')).creators; }
  async function loadConcepts() {
    if (S.concepts) return;
    try { S.concepts = (await call('/concepts')).concepts; } catch (_) { S.concepts = []; }
  }

  async function ugcLoadPage() {
    const el = root();
    if (!el) return;
    bind();
    if (!S.status) el.innerHTML = '<div class="aib-card aib-muted">Loading…</div>';
    try {
      await Promise.all([loadStatus(), S.view === 'creators' ? loadCreators() : loadBriefs()]);
      if (S.view === 'brief' && S.brief) await openBrief(S.brief.id, true);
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
    el.innerHTML = `${renderTop()}${S.view === 'brief' && S.brief ? renderBrief() : S.view === 'creators' ? renderCreators() : renderBoard()}`;
  }

  function renderTop() {
    const st = S.status;
    if (!st) return '';
    const m = st.summary;
    const amPill = st.apparelmagic.mode === 'live' ? chip('ApparelMagic orders: live', 'green') : chip('ApparelMagic orders: by hand', 'neutral');
    const shPill = st.shippit.mode === 'live' ? chip(`Shippit: live (${st.shippit.environment})`, 'green') : chip('Shippit: by hand', 'neutral');
    const aiPill = st.claude.configured ? chip('Claude: ready', 'green') : chip('Claude: not set up', 'amber');
    const stat = (n, label, tone) => `<div class="ugc-stat${n && tone ? ` ugc-stat-${tone}` : ''}"><div class="ugc-stat-n">${esc(n)}</div><div class="ugc-stat-l">${esc(label)}</div></div>`;
    const open = BOARD.filter((s) => s !== 'live').reduce((a, s) => a + (m.by_status[s] || 0), 0);
    const tab = (v, text) => `<button type="button" class="ugc-tab${S.view === v || (v === 'briefs' && S.view === 'brief') ? ' active' : ''}" data-act="view" data-view="${v}">${text}</button>`;
    return `
      <div class="ugc-top">
        <div class="ugc-tabs">${tab('briefs', 'Briefs')}${tab('creators', 'Creators')}</div>
        <div class="ugc-pills">${amPill}${shPill}${aiPill}</div>
      </div>
      <div class="ugc-stats">
        ${stat(m.active_creators, 'Active creators')}
        ${stat(open, 'Open briefs')}
        ${stat(m.to_review, 'Content to review', 'amber')}
        ${stat(m.overdue, 'Overdue', 'red')}
        ${stat(m.parcels_need_attention, 'Parcels to check', 'red')}
        ${stat(m.awaiting_payment ? `${m.awaiting_payment} · ${money(m.awaiting_payment_amount)}` : 0, 'Approved to pay', 'amber')}
      </div>`;
  }

  function renderBoard() {
    const briefs = S.briefs || [];
    const cols = (S.showClosed ? [...BOARD, 'cancelled'] : BOARD.filter((s) => s !== 'live'));
    const card = (b) => {
      const overdue = b.due_date && isoDay(b.due_date) < todayLocal() && !['approved', 'live', 'cancelled'].includes(b.status);
      return `<button type="button" class="ugc-card" data-act="open-brief" data-id="${b.id}">
        <div class="ugc-card-title">${esc(b.title)}</div>
        <div class="ugc-card-sub">${esc(b.creator_name)}${b.instagram_handle ? ` · @${esc(b.instagram_handle)}` : ''}</div>
        <div class="ugc-card-meta">
          ${b.due_date ? chip(`Due ${dayFmt(b.due_date)}`, overdue ? 'red' : 'neutral') : ''}
          ${b.products ? chip(`${b.products} product${b.products === 1 ? '' : 's'}`) : ''}
          ${b.shipment_status ? chip(SHIP_LABEL[b.shipment_status] || b.shipment_status, b.shipment_status === 'needs_attention' ? 'red' : b.shipment_status === 'delivered' ? 'green' : 'blue') : ''}
          ${b.content ? chip(`${b.content_approved}/${b.content} approved`, b.content_approved ? 'green' : 'amber') : ''}
          ${b.has_brief ? '' : chip('No brief yet', 'amber')}
        </div>
      </button>`;
    };
    const columns = cols.map((s) => {
      const list = briefs.filter((b) => b.status === s);
      return `<div class="ugc-col"><div class="ugc-col-head">${esc(BRIEF_LABEL[s])}<span class="ugc-col-n">${list.length}</span></div>${list.map(card).join('') || '<div class="ugc-col-empty">Nothing here</div>'}</div>`;
    }).join('');
    return `
      <div class="ugc-toolbar">
        <button type="button" class="btn btn-primary btn-sm" data-act="new-brief">+ New brief</button>
        <label class="ugc-check"><input type="checkbox" data-act="toggle-closed"${S.showClosed ? ' checked' : ''}> Show live and cancelled</label>
      </div>
      ${briefs.length ? `<div class="ugc-board">${columns}</div>` : `<div class="aib-card ugc-empty">No briefs yet. Add a creator, then start a brief for them.</div>`}`;
  }

  // A creator's rates as short lines, for the lists.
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
        <td><strong>${esc(c.name)}</strong>${c.content_creator_name ? `<div class="ugc-muted">Films as ${esc(c.content_creator_name)}</div>` : ''}</td>
        <td>${c.instagram_handle ? `@${esc(c.instagram_handle)}` : ''}${c.tiktok_handle ? `<div class="ugc-muted">TikTok @${esc(c.tiktok_handle)}</div>` : ''}</td>
        <td>${chip(CREATOR_LABEL[c.status], c.status === 'active' ? 'green' : c.status === 'archived' ? 'neutral' : 'blue')}</td>
        <td>${esc([c.top_size, c.bottom_alpha_size, c.bottom_waist_size].filter(Boolean).join(' / '))}</td>
        <td>${esc([c.suburb, c.state].filter(Boolean).join(', '))}</td>
        <td>${ratesHtml(c)}${c.rate_notes ? `<div class="ugc-muted ugc-rate-notes" title="${esc(c.rate_notes)}">${esc(c.rate_notes.length > 40 ? `${c.rate_notes.slice(0, 40)}…` : c.rate_notes)}</div>` : ''}</td>
        <td>${c.open_briefs ? `${c.open_briefs} open` : ''}${c.briefs > c.open_briefs ? `<div class="ugc-muted">${c.briefs} in all</div>` : ''}</td>
      </tr>`).join('');
    return `
      <div class="ugc-toolbar"><button type="button" class="btn btn-primary btn-sm" data-act="new-creator">+ Add creator</button><button type="button" class="btn btn-ghost btn-sm" data-act="import-creators">Import from a spreadsheet</button></div>
      ${list.length ? `<div class="aib-card ugc-table-wrap"><table class="ugc-table">
        <thead><tr><th>Creator</th><th>Socials</th><th>Status</th><th>Sizes</th><th>Location</th><th>Rates</th><th>Briefs</th></tr></thead>
        <tbody>${rows}</tbody></table></div>` : '<div class="aib-card ugc-empty">No UGC creators yet.</div>'}`;
  }

  // ---------- brief detail ----------
  function renderBrief() {
    const b = S.brief;
    const st = S.status;
    const conceptList = (S.concepts || []).map((c) => `<option value="${esc(c.name)}"></option>`).join('');
    return `
      <div class="ugc-detail">
        <div class="ugc-detail-head">
          <button type="button" class="btn btn-ghost btn-sm" data-act="back">← All briefs</button>
          <div class="ugc-detail-title">
            <h2>${esc(b.title)}</h2>
            <div class="ugc-muted">for <a href="#" data-act="open-creator" data-id="${b.creator_id}">${esc(b.creator_name)}</a>${b.created_by_name ? ` · started by ${esc(b.created_by_name)}` : ''}</div>
          </div>
          <label class="ugc-inline">Status <select data-act="brief-status">${options(st.statuses.brief, b.status, BRIEF_LABEL)}</select></label>
        </div>

        <section class="aib-card ugc-section">
          <div class="ux-section-head"><h3 class="ux-section-title">Details</h3></div>
          <form class="ugc-grid" data-form="brief-details">
            <label class="ux-field">Title<input type="text" name="title" value="${esc(b.title)}" required maxlength="255"></label>
            <label class="ux-field">Concept<input type="text" name="concept" value="${esc(b.concept || '')}" list="ugc-concepts" maxlength="255" placeholder="e.g. UGC Try On"></label>
            <datalist id="ugc-concepts">${conceptList}</datalist>
            <label class="ux-field">Videos<input type="number" name="videos_requested" min="1" max="20" value="${esc(b.videos_requested)}"></label>
            <label class="ux-field">Due<input type="date" name="due_date" value="${esc(isoDay(b.due_date))}"></label>
            <label class="ux-field">Fee (AUD)<input type="text" name="fee" inputmode="decimal" value="${esc(b.fee == null ? '' : b.fee)}"></label>
            <label class="ux-field">Payment<select name="payment_status">${options(st.statuses.payment, b.payment_status, PAYMENT_LABEL)}</select></label>
            <label class="ux-field ugc-span2">Usage rights<input type="text" name="usage_rights" value="${esc(b.usage_rights || '')}" maxlength="2000" placeholder="e.g. Paid social, 12 months, whitelisting allowed"></label>
            <label class="ux-field">Rights until<input type="date" name="usage_rights_until" value="${esc(isoDay(b.usage_rights_until))}"></label>
            <label class="ux-field ugc-span3">What we want (Claude writes the brief from this)<textarea name="direction" rows="3" maxlength="4000" placeholder="The feeling, the audience, must-show details, what to avoid…">${esc(b.direction || '')}</textarea></label>
            <div class="ugc-span3 ugc-actions"><button type="submit" class="btn btn-primary btn-sm">Save details</button></div>
          </form>
        </section>

        ${renderProducts()}
        ${renderBriefText()}
        ${renderGifting()}
        ${renderContent()}

        <section class="aib-card ugc-section">
          <div class="ux-section-head"><h3 class="ux-section-title">History</h3></div>
          ${(b.events || []).length ? `<ul class="ugc-history">${b.events.map((e) => `<li><span class="ugc-muted">${esc(when(e.created_at))}${e.user_name ? ` · ${esc(e.user_name)}` : ''}</span> ${esc(e.message)}</li>`).join('')}</ul>` : '<div class="ugc-muted">Nothing yet.</div>'}
        </section>
      </div>`;
  }

  function renderProducts() {
    const b = S.brief;
    const rows = b.products.map((p) => `
      <tr>
        <td><strong>${esc(p.product_name || p.style_code)}</strong><div class="ugc-muted">${esc(p.style_code)}${p.colour ? ` · ${esc(p.colour)}` : ''}</div></td>
        <td><input type="text" class="ugc-small" value="${esc(p.size || '')}" maxlength="20" data-act="product-size" data-id="${p.id}" placeholder="Size"></td>
        <td><input type="number" class="ugc-small" min="1" max="10" value="${esc(p.quantity)}" data-act="product-qty" data-id="${p.id}"></td>
        <td class="ugc-right"><button type="button" class="btn btn-ghost btn-sm" data-act="product-remove" data-id="${p.id}">Remove</button></td>
      </tr>`).join('');
    return `
      <section class="aib-card ugc-section">
        <div class="ux-section-head"><h3 class="ux-section-title">Products</h3><span class="ugc-muted">What the creator is sent and features</span></div>
        ${b.products.length ? `<table class="ugc-table ugc-table-tight"><thead><tr><th>Product</th><th>Size</th><th>Qty</th><th></th></tr></thead><tbody>${rows}</tbody></table>` : ''}
        <div class="ugc-search">
          <input type="search" id="ugc-product-q" placeholder="Search a product by name or style code…" autocomplete="off">
          <div id="ugc-product-results" class="ugc-results"></div>
        </div>
      </section>`;
  }

  function defaultSize(sizes) {
    const c = S.briefCreator;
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

  function briefLists(brief) {
    const lines = (arr) => (arr || []).join('\n');
    return {
      hooks: lines(brief.hooks),
      script: (brief.script || []).map((s) => [s.beat, s.line, s.shot].join(' | ')).join('\n'),
      shots: lines(brief.shots),
      dos: lines(brief.dos),
      donts: lines(brief.donts),
      caption_ideas: lines(brief.caption_ideas),
    };
  }

  function briefAsText() {
    const b = S.brief;
    const x = b.brief || {};
    const out = [`${b.title}${b.concept ? ` (${b.concept})` : ''}`, ''];
    if (b.products.length) out.push('Products:', ...b.products.map((p) => `- ${p.product_name || p.style_code}${p.colour ? `, ${p.colour}` : ''}${p.size ? `, size ${p.size}` : ''}`), '');
    if (b.due_date) out.push(`Due: ${dayFmt(b.due_date)}`, '');
    if ((x.hooks || []).length) out.push('Hooks (pick one to open with):', ...x.hooks.map((h, i) => `${i + 1}. ${h}`), '');
    if ((x.script || []).length) out.push('Script:', ...x.script.map((s) => `- ${s.beat ? `${s.beat}: ` : ''}${s.line}${s.shot ? ` [${s.shot}]` : ''}`), '');
    if ((x.shots || []).length) out.push('Shots to get:', ...x.shots.map((s) => `- ${s}`), '');
    if ((x.dos || []).length) out.push('Do:', ...x.dos.map((s) => `- ${s}`), '');
    if ((x.donts || []).length) out.push("Don't:", ...x.donts.map((s) => `- ${s}`), '');
    if ((x.caption_ideas || []).length) out.push('Caption ideas:', ...x.caption_ideas.map((s) => `- ${s}`));
    return out.join('\n').trim();
  }

  function renderBriefText() {
    const b = S.brief;
    const x = b.brief;
    const aiReady = S.status.claude.configured;
    const head = `<div class="ux-section-head"><h3 class="ux-section-title">Brief</h3>
      <div class="ugc-actions">
        ${x && !S.editing ? '<button type="button" class="btn btn-ghost btn-sm" data-act="brief-copy">Copy as text</button>' : ''}
        ${!S.editing ? `<button type="button" class="btn btn-ghost btn-sm" data-act="brief-edit">${x ? 'Edit' : 'Write it myself'}</button>` : ''}
        ${!S.editing ? `<button type="button" class="btn btn-primary btn-sm" data-act="brief-ai"${aiReady ? '' : ' disabled title="ANTHROPIC_API_KEY is not set on this server"'}>${x ? 'Rewrite with Claude' : 'Write with Claude'}</button>` : ''}
      </div></div>`;
    if (S.editing) {
      const l = briefLists(x || {});
      const area = (name, labelText, help, rows) => `<label class="ux-field">${labelText}<span class="ux-field-help">${help}</span><textarea name="${name}" rows="${rows}">${esc(l[name])}</textarea></label>`;
      return `<section class="aib-card ugc-section">${head}
        <form class="ugc-brief-edit" data-form="brief-text">
          ${area('hooks', 'Hooks', 'One per line', 5)}
          ${area('script', 'Script', 'One beat per line: Beat | what they say | what we see', 7)}
          ${area('shots', 'Shots to get', 'One per line', 4)}
          <div class="ugc-two">${area('dos', 'Do', 'One per line', 4)}${area('donts', "Don't", 'One per line', 4)}</div>
          ${area('caption_ideas', 'Caption ideas', 'One per line', 3)}
          <div class="ugc-actions"><button type="button" class="btn btn-ghost btn-sm" data-act="brief-cancel">Cancel</button><button type="submit" class="btn btn-primary btn-sm">Save brief</button></div>
        </form></section>`;
    }
    if (!x) {
      return `<section class="aib-card ugc-section">${head}<div class="ugc-muted">No brief yet. Add the products and say what you want under Details, then let Claude write a first draft${aiReady ? '' : ' (Claude is not set up on this server: ANTHROPIC_API_KEY)'}, or write it yourself.</div></section>`;
    }
    const ul = (arr) => `<ul>${(arr || []).map((v) => `<li>${esc(v)}</li>`).join('')}</ul>`;
    return `<section class="aib-card ugc-section">${head}
      ${b.brief_model ? `<div class="ugc-muted ugc-note">Written by Claude (${esc(b.brief_model)}) ${esc(when(b.brief_generated_at))}. Read it before it goes to the creator.</div>` : ''}
      <div class="ugc-brief">
        <div><h4>Hooks</h4><ol>${(x.hooks || []).map((h) => `<li>${esc(h)}</li>`).join('')}</ol></div>
        ${(x.script || []).length ? `<div class="ugc-span-all"><h4>Script</h4><table class="ugc-table ugc-table-tight"><thead><tr><th>Beat</th><th>They say</th><th>We see</th></tr></thead><tbody>
          ${x.script.map((s) => `<tr><td>${esc(s.beat)}</td><td>${esc(s.line)}</td><td>${esc(s.shot)}</td></tr>`).join('')}</tbody></table></div>` : ''}
        ${(x.shots || []).length ? `<div><h4>Shots to get</h4>${ul(x.shots)}</div>` : ''}
        ${(x.dos || []).length ? `<div><h4>Do</h4>${ul(x.dos)}</div>` : ''}
        ${(x.donts || []).length ? `<div><h4>Don't</h4>${ul(x.donts)}</div>` : ''}
        ${(x.caption_ideas || []).length ? `<div><h4>Caption ideas</h4>${ul(x.caption_ideas)}</div>` : ''}
      </div></section>`;
  }

  function renderShipment(s) {
    const st = S.status;
    const tone = s.status === 'needs_attention' ? 'red' : s.status === 'delivered' ? 'green' : 'blue';
    const acts = [];
    if (canSend() && st.apparelmagic.mode === 'live' && s.status === 'draft' && !s.am_order_id) {
      acts.push(`<select class="ugc-pick-select" name="pick_priority" data-pick-for="${s.id}" aria-label="How soon the warehouse picks it">${!s.pick_priority ? '<option value="">How soon to pick it?</option>' : ''}${Object.entries(PICK_LABEL).map(([k, v]) => `<option value="${k}"${s.pick_priority === k ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select>`);
      acts.push(`<button type="button" class="btn btn-primary btn-sm" data-act="ship-am" data-id="${s.id}">Place ApparelMagic order</button>`);
    }
    if (canSend() && st.shippit.mode === 'live' && s.am_order_id && !s.tracking_number && ['am_ordered', 'draft'].includes(s.status)) acts.push(`<button type="button" class="btn btn-primary btn-sm" data-act="ship-shippit" data-id="${s.id}">Create Shippit parcel</button>`);
    if (s.tracking_number && st.shippit.can_track) acts.push(`<button type="button" class="btn btn-ghost btn-sm" data-act="ship-track" data-id="${s.id}">Refresh tracking</button>`);
    acts.push(`<button type="button" class="btn btn-ghost btn-sm" data-act="ship-record" data-id="${s.id}">${S.recordFor === s.id ? 'Close' : 'Record by hand'}</button>`);
    const record = S.recordFor === s.id ? `
      <form class="ugc-grid ugc-record" data-form="ship-record" data-id="${s.id}">
        <label class="ux-field">ApparelMagic order no.<input type="text" name="am_order_id" value="${esc(s.am_order_id || '')}" inputmode="numeric" maxlength="40"></label>
        <label class="ux-field">Tracking number<input type="text" name="tracking_number" value="${esc(s.tracking_number || '')}" maxlength="60"></label>
        <label class="ux-field">Tracking link<input type="text" name="tracking_url" value="${esc(s.tracking_url || '')}" maxlength="2000"></label>
        <label class="ux-field">Status<select name="status">${options(st.statuses.shipment, s.status, SHIP_LABEL)}</select></label>
        <label class="ux-field">Delivered on<input type="date" name="delivered_on" value="${esc(isoDay(s.delivered_on))}"></label>
        <div class="ugc-actions ugc-span3"><button type="submit" class="btn btn-primary btn-sm">Save parcel</button></div>
      </form>` : '';
    const lines = (s.lines || []).map((l) => `${esc(l.product_name)}${l.size ? ` (${esc(l.size)})` : ''} × ${esc(l.quantity)}`).join(', ');
    return `<div class="ugc-ship">
      <div class="ugc-ship-head">
        <strong>${esc(s.customer_po)}</strong> ${chip(SHIP_LABEL[s.status] || s.status, tone)}
        ${s.am_order_id ? `<span class="ugc-muted">ApparelMagic #${esc(s.am_order_id)}</span>` : ''}
        ${s.tracking_number ? `<span class="ugc-muted">Tracking ${s.tracking_url ? `<a href="${esc(s.tracking_url)}" target="_blank" rel="noopener">${esc(s.tracking_number)}</a>` : esc(s.tracking_number)}${s.tracking_state ? ` · ${esc(s.tracking_state.replace(/_/g, ' '))}` : ''}</span>` : ''}
        ${s.delivered_on ? `<span class="ugc-muted">Delivered ${esc(dayFmt(s.delivered_on))}</span>` : ''}
      </div>
      <div class="ugc-muted">${lines}${s.parcel_grams ? ` · ${(s.parcel_grams / 1000).toFixed(2)} kg` : ''}${s.pick_priority ? ` · ${esc(PICK_LABEL[s.pick_priority] || s.pick_priority)}` : ''}</div>
      ${s.card_message ? `<div class="ugc-muted ugc-card-note">Card: ${esc(s.card_message)}</div>` : ''}
      ${s.last_error ? `<div class="ugc-warn">${esc(s.last_error)}</div>` : ''}
      <div class="ugc-actions">${acts.join('')}</div>
      ${record}
    </div>`;
  }

  function renderPreview() {
    const p = S.preview;
    if (!p) return '';
    const st = S.status;
    const amLive = p.modes.apparelmagic.mode === 'live';
    const shLive = p.modes.shippit.mode === 'live';
    const addr = p.ship_to;
    const plan = [
      amLive ? `Checks stock again, makes sure ApparelMagic has no order with Customer PO ${esc(p.customer_po)} yet, then creates the order under ${esc(p.modes.apparelmagic.customer)}: warehouse 1002, priced like WNDRR PROMO gifts with a 100% discount. It's read back to confirm $0 and Approved.`
        : `Records the parcel here. ApparelMagic orders are off for UGC, so raise the order by hand under ${esc(p.modes.apparelmagic.customer)} with Customer PO <strong>${esc(p.customer_po)}</strong> and type its number on the parcel.`,
      shLive ? `Then creates the Shippit order "WNDRR UGC &lt;order number&gt;" (${esc(p.modes.shippit.environment)}), Express, ${esc(p.parcel.satchel || '')}. It lands in Shippit's New Orders: confirm it there to print the label.`
        : 'Shippit is off for UGC: create the parcel in Shippit by hand, then type the tracking number on the parcel.',
    ];
    const blockers = [...(p.modes.apparelmagic.blockers || []), ...(p.modes.shippit.blockers || [])];
    return `<div class="ugc-preview">
      ${p.problems.length ? `<div class="ugc-warn"><strong>Can't send yet:</strong><ul>${p.problems.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
      ${p.warnings.length ? `<div class="ugc-caution"><ul>${p.warnings.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
      ${blockers.length ? `<div class="ugc-caution"><strong>A live switch is on but not ready:</strong><ul>${blockers.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
      <div class="ugc-two">
        <div><h4>Ship to</h4><div>${esc(addr.name)}</div><div>${esc(addr.address_line1)}${addr.address_line2 ? `, ${esc(addr.address_line2)}` : ''}</div>
          <div>${esc([addr.suburb, addr.state, addr.postcode].filter(Boolean).join(' '))}</div><div class="ugc-muted">${esc(addr.country)}${p.email ? ` · ${esc(p.email)}` : ''}</div></div>
        <div><h4>Parcel</h4><div>${(p.parcel.grams / 1000).toFixed(2)} kg${p.parcel.satchel ? ` · ${esc(p.parcel.satchel)}` : ''}</div><div class="ugc-muted">Customer PO ${esc(p.customer_po)}</div></div>
      </div>
      <table class="ugc-table ugc-table-tight"><thead><tr><th>Product</th><th>Size</th><th>Qty</th><th>SKU</th><th>Price</th><th>Weight</th><th>Stock</th></tr></thead><tbody>
        ${p.lines.map((l) => `<tr><td>${esc(l.product_name)}</td><td>${esc(l.size || '')}</td><td>${esc(l.quantity)}</td><td>${esc(l.sku_alt)}${l.sku_id ? ` <span class="ugc-muted">#${esc(l.sku_id)}</span>` : ''}</td><td>${l.price ? money(l.price) : ''}</td><td>${l.grams ? `${l.grams} g` : '<span class="ugc-muted">500 g est.</span>'}</td><td>${l.available == null ? '<span class="ugc-muted">unknown</span>' : l.available < l.quantity ? `<span class="ugc-bad">${esc(l.available)}</span>` : esc(l.available)}</td></tr>`).join('')}
      </tbody></table>
      <ul class="ugc-plan">${plan.map((x) => `<li>${x}</li>`).join('')}</ul>
      <form class="ugc-gift-choices" data-form="gift-choices">
        <fieldset class="ugc-pick"><legend>How soon should the warehouse pick it?${amLive ? '' : ' <span class="ugc-muted">(goes in the order\'s Notes)</span>'}</legend>
          ${(p.pick_priorities || []).map((o) => `<label><input type="radio" name="pick_priority" value="${esc(o.key)}"${S.giftPick === o.key ? ' checked' : ''}> ${esc(o.label)}</label>`).join('')}
        </fieldset>
        <label class="ux-field">Handwritten card <span class="ugc-muted">(optional: the warehouse writes it)</span><textarea name="card_message" rows="2" maxlength="1000">${esc(S.giftCard || '')}</textarea></label>
      </form>
      <details class="ugc-payloads"><summary>What would be sent</summary>
        <div class="ugc-muted">ApparelMagic (the token is added on the server and never shown)</div><pre>${esc(JSON.stringify(p.am_payload, null, 2))}</pre>
        ${p.shippit_payload ? `<div class="ugc-muted">Shippit</div><pre>${esc(JSON.stringify(p.shippit_payload, null, 2))}</pre>` : ''}
      </details>
      <div class="ugc-actions">
        <button type="button" class="btn btn-ghost btn-sm" data-act="gift-close">Close</button>
        ${canSend() ? `<button type="button" class="btn btn-primary btn-sm" data-act="gift-send"${p.can_send ? '' : ' disabled'}>${amLive ? 'Send gift' : 'Record gift'}</button>` : `<span class="ugc-muted">${esc(st && 'Only an admin or a lead can send gifts.')}</span>`}
      </div>
    </div>`;
  }

  function renderGifting() {
    const b = S.brief;
    return `<section class="aib-card ugc-section">
      <div class="ux-section-head"><h3 class="ux-section-title">Gifting</h3>
        <div class="ugc-actions">${S.preview ? '' : `<button type="button" class="btn btn-primary btn-sm" data-act="gift-preview"${b.products.length ? '' : ' disabled title="Add products first"'}>Review gift…</button>`}</div></div>
      ${renderPreview()}
      ${(b.shipments || []).map(renderShipment).join('') || (S.preview ? '' : '<div class="ugc-muted">No parcels yet. Review the gift to see the address, sizes and weight before anything is sent.</div>')}
    </section>`;
  }

  function renderContent() {
    const b = S.brief;
    const items = (b.content || []).map((x) => {
      const tone = { received: 'amber', approved: 'green', changes_requested: 'red', rejected: 'neutral', sent_to_meta: 'blue' }[x.status];
      return `<div class="ugc-content">
        <div class="ugc-ship-head"><strong>${esc(x.title || (x.kind === 'image' ? 'Image' : 'Video'))}</strong> ${chip(CONTENT_LABEL[x.status], tone)}
          <a href="${esc(x.url)}" target="_blank" rel="noopener">Open</a>
          ${x.reviewed_by_name ? `<span class="ugc-muted">${esc(x.reviewed_by_name)}, ${esc(when(x.reviewed_at))}</span>` : ''}</div>
        ${x.feedback ? `<div class="ugc-muted">“${esc(x.feedback)}”</div>` : ''}
        ${x.meta_ad_id ? `<div class="ugc-muted">Meta ad ${esc(x.meta_ad_id)}</div>` : ''}
        <form class="ugc-review" data-form="content-review" data-id="${x.id}">
          <input type="text" name="feedback" placeholder="Feedback for the creator" value="${esc(x.feedback || '')}" maxlength="4000">
          <input type="text" name="meta_ad_id" placeholder="Meta ad ID" value="${esc(x.meta_ad_id || '')}" maxlength="64" inputmode="numeric">
          <button type="submit" class="btn btn-ghost btn-sm" name="status" value="approved">Approve</button>
          <button type="submit" class="btn btn-ghost btn-sm" name="status" value="changes_requested">Request changes</button>
          <button type="submit" class="btn btn-ghost btn-sm" name="status" value="rejected">Reject</button>
          <button type="submit" class="btn btn-ghost btn-sm" name="status" value="sent_to_meta">On Meta</button>
        </form>
      </div>`;
    }).join('');
    return `<section class="aib-card ugc-section">
      <div class="ux-section-head"><h3 class="ux-section-title">Content</h3>
        <button type="button" class="btn btn-ghost btn-sm" data-act="to-meta-upload">Open Meta Upload</button></div>
      ${items || '<div class="ugc-muted">Nothing received yet.</div>'}
      <form class="ugc-add-content" data-form="content-add">
        <input type="text" name="title" placeholder="Title (optional)" maxlength="255">
        <input type="url" name="url" placeholder="Link the creator sent (Dropbox, Drive, WeTransfer…)" required>
        <select name="kind"><option value="video">Video</option><option value="image">Image</option></select>
        <button type="submit" class="btn btn-primary btn-sm">Add content</button>
      </form>
    </section>`;
  }

  // ---------- modal (creator / new brief) ----------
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

  function showModal(html, wide) {
    const el = modalEl();
    el.querySelector('.ugc-modal').classList.toggle('ugc-modal-wide', Boolean(wide));
    el.querySelector('.ugc-modal').innerHTML = html;
    openModal('ugc-modal');
  }
  function hideModal() { S.modal = null; closeModal('ugc-modal'); }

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
      <label class="ux-field">Reel / post rate (AUD)<input type="text" name="reel_rate" value="${v('reel_rate')}" inputmode="decimal" placeholder="Optional: per post on their account"></label>
      <label class="ux-field">Rate notes<input type="text" name="rate_notes" value="${v('rate_notes')}" maxlength="1000" placeholder="Optional: e.g. 3 videos for $800"></label>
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
    const perfHtml = !c ? '' : perf ? `<div class="ugc-perf">
        <div><strong>${perf.ads}</strong><span>${perf.ads === 1 ? 'ad' : 'ads'} on Meta</span></div>
        <div><strong>${money(perf.spend)}</strong><span>spend, ${perf.days} days</span></div>
        <div><strong>${perf.purchases}</strong><span>purchases</span></div>
        <div><strong>${perf.roas == null ? '–' : `${perf.roas}×`}</strong><span>ROAS</span></div>
        <div><strong>${perf.cpa == null ? '–' : money(perf.cpa)}</strong><span>cost per purchase</span></div>
      </div><div class="ugc-muted ugc-note">From the stored Meta data: ads Ad Matching names ${esc(c.name)} as Creator, plus Meta ad IDs typed on their content.</div>` : '<div class="ugc-muted">Loading Meta results…</div>';
    const briefs = (m.briefs || []).map((b) => `<li><a href="#" data-act="open-brief" data-id="${b.id}">${esc(b.title)}</a> ${chip(BRIEF_LABEL[b.status])}</li>`).join('');
    showModal(`
      <div class="modal-header"><h3>${c ? esc(c.name) : 'Add a UGC creator'}</h3><button type="button" class="modal-close" data-act="modal-close" aria-label="Close">&times;</button></div>
      <div class="modal-body">
        ${m.thenBrief ? '<div class="ugc-muted ugc-then-brief">Once they\'re added, you\'re back on your new brief with them picked.</div>' : ''}
        ${perfHtml}
        ${creatorForm(c || (m.thenBrief ? { status: 'active' } : null))}
        ${c ? `<div class="ux-section-head"><h4 class="ux-section-title">Briefs</h4><button type="button" class="btn btn-ghost btn-sm" data-act="new-brief" data-creator="${c.id}">+ New brief</button></div>
          ${briefs ? `<ul class="ugc-list">${briefs}</ul>` : '<div class="ugc-muted">No briefs yet.</div>'}` : ''}
        ${c && (m.events || []).length ? `<details><summary>History</summary><ul class="ugc-history">${m.events.map((e) => `<li><span class="ugc-muted">${esc(when(e.created_at))}${e.user_name ? ` · ${esc(e.user_name)}` : ''}</span> ${esc(e.message)}</li>`).join('')}</ul></details>` : ''}
      </div>`);
  }

  // ---------- importing creators from a spreadsheet ----------
  function renderImportModal() {
    const m = S.modal;
    if (m.step === 'input') {
      showModal(`
        <div class="modal-header"><h3>Import creators from a spreadsheet</h3><button type="button" class="modal-close" data-act="modal-close" aria-label="Close">&times;</button></div>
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
      <div class="modal-header"><h3>Check before importing</h3><button type="button" class="modal-close" data-act="modal-close" aria-label="Close">&times;</button></div>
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
      </div>`, true);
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
    S.brief = null;
    await Promise.all([loadCreators(), loadStatus()]);
    render();
    const n = res.added.length;
    toast(`Added ${n} ${n === 1 ? 'creator' : 'creators'}.${res.counts.skip ? ` Skipped ${res.counts.skip} (already here, or a repeat in the sheet).` : ''}`);
  }

  async function openCreator(id) {
    if (!S.filming) { try { S.filming = (await call('/filming-people')).people; } catch (_) { S.filming = []; } }
    if (!id) { S.modal = { kind: 'creator', creator: null }; renderCreatorModal(); return; }
    const { creator, briefs, events } = await call(`/creators/${id}`);
    S.modal = { kind: 'creator', creator, briefs, events, perf: null };
    renderCreatorModal();
    call(`/creators/${id}/performance`).then(({ performance }) => {
      if (S.modal && S.modal.creator && S.modal.creator.id === id) { S.modal.perf = performance; renderCreatorModal(); }
    }).catch(() => {
      if (S.modal && S.modal.creator && S.modal.creator.id === id) { S.modal.perf = { ads: 0, spend: 0, purchases: 0, roas: null, cpa: null, days: 90 }; renderCreatorModal(); }
    });
  }

  // The new-brief form's values, kept while a new creator is added from it.
  const BRIEF_DRAFT_FIELDS = ['title', 'concept', 'videos_requested', 'due_date', 'fee', 'direction'];
  function briefDraft(form) {
    const d = formData(form);
    const out = { creator_id: S.modal && S.modal.creatorId };
    for (const k of BRIEF_DRAFT_FIELDS) out[k] = d[k] || '';
    return out;
  }
  async function addCreatorFromBrief(form) {
    const draft = form ? briefDraft(form) : {};
    if (!S.filming) { try { S.filming = (await call('/filming-people')).people; } catch (_) { S.filming = []; } }
    S.modal = { kind: 'creator', creator: null, thenBrief: draft };
    renderCreatorModal();
    const first = document.querySelector('#ugc-modal input[name="name"]');
    if (first) first.focus();
  }

  async function openNewBrief(creatorId, draft) {
    await Promise.all([S.creators ? null : loadCreators(), loadConcepts()]);
    const list = (S.creators || []).filter((c) => c.status !== 'archived');
    if (!list.length) { await addCreatorFromBrief(null); return; }
    const d = draft || {};
    const picked = Number(creatorId || d.creator_id) || list[0].id;
    const dv = (k, dflt = '') => esc(d[k] != null && d[k] !== '' ? d[k] : dflt);
    S.modal = { kind: 'new-brief', creatorId: picked };
    showModal(`
      <div class="modal-header"><h3>New UGC brief</h3><button type="button" class="modal-close" data-act="modal-close" aria-label="Close">&times;</button></div>
      <div class="modal-body"><form data-form="new-brief" class="ugc-grid">
        <label class="ux-field ugc-span3">Creator<select name="creator_id" required data-brief-creator>${list.map((c) => `<option value="${c.id}"${picked === c.id ? ' selected' : ''}>${esc(c.name)}${c.instagram_handle ? ` (@${esc(c.instagram_handle)})` : ''}</option>`).join('')}<option disabled>──────────</option><option value="new">+ Add a new creator…</option></select></label>
        <label class="ux-field ugc-span3">Title<input type="text" name="title" required maxlength="255" placeholder="e.g. Summer drop try-on" value="${dv('title')}"></label>
        <label class="ux-field ugc-span2">Concept<input type="text" name="concept" list="ugc-concepts-new" maxlength="255" value="${dv('concept')}"></label>
        <datalist id="ugc-concepts-new">${(S.concepts || []).map((c) => `<option value="${esc(c.name)}"></option>`).join('')}</datalist>
        <label class="ux-field">Videos<input type="number" name="videos_requested" min="1" max="20" value="${dv('videos_requested', '1')}"></label>
        <label class="ux-field">Due<input type="date" name="due_date" value="${dv('due_date')}"></label>
        <label class="ux-field">Fee (AUD)<input type="text" name="fee" inputmode="decimal" placeholder="From their UGC video rate" value="${dv('fee')}"></label>
        <label class="ux-field ugc-span3">What we want<textarea name="direction" rows="3" maxlength="4000">${dv('direction')}</textarea></label>
        <div class="ugc-actions ugc-span3"><button type="button" class="btn btn-ghost btn-sm" data-act="modal-close">Cancel</button><button type="submit" class="btn btn-primary btn-sm">Create brief</button></div>
      </form></div>`);
  }

  async function openBrief(id, quiet) {
    const { brief } = await call(`/briefs/${id}`);
    const sameBrief = S.brief && S.brief.id === brief.id;
    S.brief = brief;
    S.view = 'brief';
    if (!sameBrief) { S.preview = null; S.editing = false; S.recordFor = null; }
    const [creatorRes] = await Promise.all([call(`/creators/${brief.creator_id}`).catch(() => null), loadConcepts()]);
    S.briefCreator = creatorRes ? creatorRes.creator : null;
    if (!quiet) { render(); window.scrollTo({ top: 0 }); }
  }

  async function refreshBrief(brief) {
    S.brief = brief;
    await loadStatus();
    render();
  }

  // ---------- events ----------
  function bind() {
    if (S.bound) return;
    const el = root();
    if (!el) return;
    S.bound = true;
    el.addEventListener('click', onClick);
    el.addEventListener('submit', onSubmit);
    el.addEventListener('change', onChange);
    el.addEventListener('input', onInput);
  }

  function onInput(e) {
    if (e.target.id !== 'ugc-product-q') return;
    clearTimeout(S.searchTimer);
    const q = e.target.value.trim();
    if (q.length < 2) { renderResults(null); return; }
    S.searchTimer = setTimeout(async () => {
      try {
        const { products } = await call(`/products?q=${encodeURIComponent(q)}`);
        if (document.getElementById('ugc-product-q') && document.getElementById('ugc-product-q').value.trim() === q) renderResults(products);
      } catch (err) { fail(err); }
    }, 250);
  }

  async function onChange(e) {
    const t = e.target;
    const act = t.dataset.act;
    if (act === 'toggle-closed') { S.showClosed = t.checked; run(async () => { await loadBriefs(); render(); }); return; }
    if (act === 'brief-status') run(async () => refreshBrief((await call(`/briefs/${S.brief.id}`, 'PATCH', { status: t.value })).brief));
    if (act === 'product-size') run(async () => refreshBrief((await call(`/briefs/${S.brief.id}/products/${t.dataset.id}`, 'PATCH', { size: t.value })).brief));
    if (act === 'product-qty') run(async () => refreshBrief((await call(`/briefs/${S.brief.id}/products/${t.dataset.id}`, 'PATCH', { quantity: Number(t.value) })).brief));
  }

  function onClick(e) {
    const t = e.target.closest('[data-act]');
    if (!t || !root().contains(t) || t.tagName === 'SELECT' || (t.tagName === 'INPUT' && t.type !== 'button')) return;
    const act = t.dataset.act;
    const id = Number(t.dataset.id);
    if (t.tagName === 'A') e.preventDefault();
    switch (act) {
      case 'view':
        S.view = t.dataset.view;
        S.brief = null;
        run(async () => { await (S.view === 'creators' ? loadCreators() : loadBriefs()); render(); });
        break;
      case 'back':
        S.view = 'briefs';
        S.brief = null;
        run(async () => { await Promise.all([loadBriefs(), loadStatus()]); render(); });
        break;
      case 'open-brief': run(() => openBrief(id)); break;
      case 'open-creator': run(() => openCreator(id)); break;
      case 'new-creator': run(() => openCreator(null)); break;
      case 'import-creators': S.modal = { kind: 'import', step: 'input', link: '', text: '', status: 'active', plan: null, error: null }; renderImportModal(); break;
      case 'new-brief': run(() => openNewBrief(t.dataset.creator)); break;
      case 'product-add': {
        const p = (S.results || [])[Number(t.dataset.i)];
        const sizeEl = root().querySelector(`[data-size-for="${t.dataset.i}"]`);
        if (!p) break;
        run(async () => {
          const { brief } = await call(`/briefs/${S.brief.id}/products`, 'POST', { style_code: p.style_code, product_name: p.product_name, colour: p.colour, size: sizeEl ? sizeEl.value : '', quantity: 1 });
          S.preview = null;
          await refreshBrief(brief);
        });
        break;
      }
      case 'product-remove':
        run(async () => { S.preview = null; await refreshBrief((await call(`/briefs/${S.brief.id}/products/${id}`, 'DELETE')).brief); });
        break;
      case 'brief-ai':
        run(async () => {
          if (S.brief.brief && !(await confirmDialog('Replace the current brief with a new one from Claude? Your edits to it will be lost.', { okLabel: 'Rewrite' }))) return;
          t.disabled = true;
          t.textContent = 'Claude is writing…';
          try { await refreshBrief((await call(`/briefs/${S.brief.id}/write-brief`, 'POST', {})).brief); toast('Brief written. Read it before it goes to the creator.'); } finally { t.disabled = false; }
        });
        break;
      case 'brief-edit': S.editing = true; render(); break;
      case 'brief-cancel': S.editing = false; render(); break;
      case 'brief-copy':
        navigator.clipboard.writeText(briefAsText()).then(() => toast('Brief copied.'), () => toast('Copy failed: select the text instead.', true));
        break;
      case 'gift-preview':
        run(async () => { S.preview = (await call(`/briefs/${S.brief.id}/gift/preview`, 'POST', {})).preview; render(); });
        break;
      case 'gift-close': S.preview = null; S.giftPick = null; S.giftCard = ''; render(); break;
      case 'gift-send':
        run(async () => {
          const p = S.preview;
          const live = p.modes.apparelmagic.mode === 'live';
          const form = document.querySelector('form[data-form="gift-choices"]');
          const picked = form && form.querySelector('input[name="pick_priority"]:checked');
          S.giftPick = picked ? picked.value : null;
          S.giftCard = form ? form.querySelector('textarea[name="card_message"]').value : '';
          if (live && !S.giftPick) { toast('Choose whether the warehouse should pick it today (Urgent) or whenever they can (No rush).', true); return; }
          const msg = live
            ? `Create the ApparelMagic order (${PICK_LABEL[S.giftPick]})${p.modes.shippit.mode === 'live' ? ' and the Shippit order' : ''} for ${p.ship_to.name} now? This places a real order.`
            : `Record this gift parcel (${p.customer_po})? Nothing is sent to ApparelMagic or Shippit: you raise them by hand.`;
          if (!(await confirmDialog(msg, { okLabel: live ? 'Send gift' : 'Record gift' }))) return;
          const out = await call(`/briefs/${S.brief.id}/gift/send`, 'POST', { fingerprint: p.fingerprint, pick_priority: S.giftPick || undefined, card_message: S.giftCard || undefined });
          S.preview = null; S.giftPick = null; S.giftCard = '';
          await refreshBrief(out.brief);
          toast(live ? 'Gift sent. Check the parcel below.' : 'Gift recorded.');
        });
        break;
      case 'ship-record': S.recordFor = S.recordFor === id ? null : id; render(); break;
      case 'ship-am':
        run(async () => {
          const sel = document.querySelector(`select[data-pick-for="${id}"]`);
          const pick = sel ? sel.value : '';
          if (!pick) { toast('Choose whether the warehouse should pick it today (Urgent) or whenever they can (No rush).', true); return; }
          if (!(await confirmDialog(`Create this gift order in ApparelMagic now (${PICK_LABEL[pick]})?`, { okLabel: 'Create order' }))) return;
          await refreshBrief((await call(`/briefs/${S.brief.id}/shipments/${id}/am-order`, 'POST', { pick_priority: pick })).brief);
        });
        break;
      case 'ship-shippit':
        run(async () => {
          if (!(await confirmDialog('Create this parcel in Shippit now? It lands in New Orders, where the team confirms it to print the label.', { okLabel: 'Create parcel' }))) return;
          await refreshBrief((await call(`/briefs/${S.brief.id}/shipments/${id}/shippit`, 'POST', {})).brief);
        });
        break;
      case 'ship-track':
        run(async () => { await refreshBrief((await call(`/briefs/${S.brief.id}/shipments/${id}/refresh-tracking`, 'POST', {})).brief); toast('Tracking updated.'); });
        break;
      case 'to-meta-upload':
        if (typeof switchTab === 'function') switchTab('meta-upload');
        break;
      default:
    }
  }

  function onSubmit(e) {
    const form = e.target.closest('form[data-form]');
    if (!form || !root().contains(form)) return;
    e.preventDefault();
    const kind = form.dataset.form;
    const data = formData(form);
    if (kind === 'brief-details') {
      run(async () => { await refreshBrief((await call(`/briefs/${S.brief.id}`, 'PATCH', data)).brief); toast('Saved.'); });
    } else if (kind === 'brief-text') {
      const lines = (v) => String(v || '').split('\n').map((x) => x.trim()).filter(Boolean);
      const brief = {
        hooks: lines(data.hooks),
        script: lines(data.script).map((l) => { const [beat, line, shot] = l.split('|').map((x) => x.trim()); return { beat: beat || '', line: line || '', shot: shot || '' }; }),
        shots: lines(data.shots), dos: lines(data.dos), donts: lines(data.donts), caption_ideas: lines(data.caption_ideas),
      };
      run(async () => { const res = await call(`/briefs/${S.brief.id}/brief`, 'PUT', { brief }); S.editing = false; await refreshBrief(res.brief); toast('Brief saved.'); });
    } else if (kind === 'content-add') {
      run(async () => { await refreshBrief((await call(`/briefs/${S.brief.id}/content`, 'POST', data)).brief); });
    } else if (kind === 'content-review') {
      const status = e.submitter ? e.submitter.value : null;
      run(async () => { await refreshBrief((await call(`/briefs/${S.brief.id}/content/${form.dataset.id}`, 'PATCH', { ...data, ...(status ? { status } : {}) })).brief); });
    } else if (kind === 'ship-record') {
      run(async () => {
        const res = await call(`/briefs/${S.brief.id}/shipments/${form.dataset.id}`, 'PATCH', data);
        S.recordFor = null;
        await refreshBrief(res.brief);
        toast('Parcel saved.');
      });
    }
  }

  // Closing a creator form that was opened from a new brief goes back to that brief, as it was.
  function closeModalOrBack() {
    const draft = S.modal && S.modal.kind === 'creator' && S.modal.thenBrief;
    if (draft) run(() => openNewBrief(draft.creator_id, draft));
    else hideModal();
  }

  function onModalChange(e) {
    const sel = e.target.closest('select[data-brief-creator]');
    if (!sel || !S.modal || S.modal.kind !== 'new-brief') return;
    if (sel.value === 'new') { run(() => addCreatorFromBrief(sel.form)); return; }
    S.modal.creatorId = Number(sel.value);
  }

  function onModalClick(e) {
    if (e.target.id === 'ugc-modal') { closeModalOrBack(); return; }
    const t = e.target.closest('[data-act]');
    if (!t) return;
    if (t.tagName === 'A') e.preventDefault();
    const act = t.dataset.act;
    if (act === 'modal-close') closeModalOrBack();
    if (act === 'import-back' && S.modal && S.modal.kind === 'import') { S.modal.step = 'input'; renderImportModal(); }
    if (act === 'import-go' && S.modal && S.modal.kind === 'import') run(runImport);
    if (act === 'open-brief') { hideModal(); run(() => openBrief(Number(t.dataset.id))); }
    if (act === 'new-brief') run(() => openNewBrief(t.dataset.creator));
    if (act === 'creator-delete') {
      const c = S.modal && S.modal.creator;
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
    const data = formData(form);
    if (form.dataset.form === 'creator') {
      const c = S.modal && S.modal.creator;
      const draft = !c && S.modal && S.modal.thenBrief;
      run(async () => {
        const res = c ? await call(`/creators/${c.id}`, 'PATCH', data) : await call('/creators', 'POST', data);
        if (draft) {
          // Back to the new brief, with the new creator picked and what was typed there kept.
          await Promise.all([loadCreators(), loadStatus()]);
          if (res.creator.status === 'archived') toast(`${res.creator.name} was added as archived, so can't be briefed.`, true);
          else toast(`${res.creator.name} added.`);
          await openNewBrief(res.creator.id, { ...draft, creator_id: res.creator.id });
          return;
        }
        hideModal();
        await Promise.all([loadCreators(), loadStatus()]);
        if (S.view === 'brief' && S.brief) await openBrief(S.brief.id, true);
        render();
        toast(c ? 'Creator saved.' : `${res.creator.name} added.`);
      });
    } else if (form.dataset.form === 'new-brief') {
      if (data.creator_id === 'new') { run(() => addCreatorFromBrief(form)); return; }
      run(async () => {
        const { brief } = await call('/briefs', 'POST', data);
        hideModal();
        await loadStatus();
        await openBrief(brief.id);
      });
    }
  }
})();
