// v2.6.8 (WNDRR, 15 Dec 2026: "Upcoming Drops – Product-Level Creative Production Improvements"): a product's Creative Production table
// works like a production dashboard. Every status here comes from real data, never typed in:
//   Footage: the concept's own Dropbox folder (AI ADS BUILDER › 1. FOOTAGE IN › drop › product › concept), from the drop's listing the app
//            keeps (src/lib/footageIndex.js; looked at every 10 minutes, on Sync now, and just before Make edits).
//   Ads:     the cloud video maker's sets for the concept (queued, editing, made, failed), the same ones the panel under the row shows.
//   Meta:    the concept's ads that were picked and sent to Meta (paused drafts), as Send to Meta records them.
// Above the table: four summary cards (click one to show only those concepts), a filter, tick boxes with Select all ready, Make edits
// (the drop's Make my ads, for the ticked concepts) and Upload to Meta (the existing Send to Meta window, for the ticked concepts' picked
// ads). Filmed, Edited and Uploaded to Meta move on by themselves (src/lib/productionStatus.js); a still image keeps its Uploaded tick.
// Ads already made are never removed or replaced: + and Remake ads make another set beside them.
// v2.7.2 (WNDRR, 15 Dec 2026: "I should be able to make new versions?"): Make Edits also makes a new set for a ticked concept that has ads
// already, beside them. Select All Ready still ticks only the ones with no ads yet.
// v2.7.3 (WNDRR, 15 Dec 2026, refinements): Ads shows "N picked · N generated" under View Ads; Meta says why there's nothing to upload (No ads
// generated / No ads picked) and counts only picked ads not in Meta yet, with Partially uploaded (X of Y); Select Ready to Edit and Select Ready
// to Upload; the cards show X / Y with a thin bar; the footage status opens a small panel (folder, clips, what's missing, Open in Dropbox,
// Refresh Footage); a row is green only once every picked ad is in Meta.

const prodState = { key: null, selected: new Set(), filter: 'all', syncAt: 0, syncing: false, making: false };

const PROD_FILTERS = [
  ['all', 'All Concepts'],
  ['mine', 'Assigned to Me'],
  ['footage_missing', 'Footage Missing'],
  ['ready_edit', 'Ready to Edit'],
  ['editing', 'Editing'],
  ['review', 'Ready to Review'],
  ['ready_upload', 'Ready to Upload'],
  ['uploaded', 'Uploaded to Meta'],
  // the summary cards' own two
  ['footage_ready', 'Footage Ready'],
  ['edited', 'Edited'],
];

// Meta's infinity mark, drawn simply (the Meta column and Upload to Meta)
const PROD_META_SVG = '<svg class="cpd-meta-ic" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M3 12c0-2.8 1.6-4.6 3.6-4.6 3.3 0 5.4 9.2 10.8 9.2C19.5 16.6 21 14.8 21 12s-1.5-4.6-3.6-4.6c-5.4 0-7.5 9.2-10.8 9.2C4.6 16.6 3 14.8 3 12z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const PROD_CHECK_SVG = '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const PROD_SYNC_SVG = '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.5 2.5v3h-3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const prodAttr = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const prodPlural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const prodAtLeast = (status, target) => typeof STATUSES !== 'undefined' && STATUSES.indexOf(status) >= STATUSES.indexOf(target);

// The AI ads data is for the product on screen (and not an older one still loading).
function prodData() {
  const d = typeof aibpState !== 'undefined' ? aibpState.data : null;
  const onScreen = typeof state !== 'undefined' && state.currentProduct ? `${state.currentDropId}|${state.currentProduct.product_code}` : null;
  return d && aibpState.key === onScreen ? d : null;
}

// One concept row, as it really is.
function prodRow(s) {
  const d = prodData();
  const id = Number(s.asset_id) || null;
  const isStatic = typeof dropSlotIsStatic === 'function' ? dropSlotIsStatic(s) : (s.asset_format || s.default_format) === 'static';
  const footage = isStatic ? { status: 'not_required' } : (d && d.footage && id && d.footage.concepts[id]) || { status: d ? 'checking' : 'unknown' };
  const jobs = d && id ? aicJobsFor(id) : [];
  const latest = jobs[0] || null;
  const videos = jobs.flatMap((j) => j.videos || []);
  const shown = videos.filter((v) => !v.hidden_at);
  const picked = shown.filter((v) => v.picked && !v.meta_status);
  const metaFailed = shown.filter((v) => v.picked && v.meta_status === 'failed');
  const sending = videos.filter((v) => v.meta_status === 'queued' || v.meta_status === 'working');
  const inMeta = videos.filter((v) => v.meta_status === 'done');
  const busy = latest && (latest.status === 'queued' || latest.status === 'working') ? latest : null;
  const r = {
    s, id, isStatic, footage, jobs, latest, busy,
    failed: latest && latest.status === 'failed' ? latest : null,
    ads: shown.length, hasVideos: videos.length > 0, picked, metaFailed, sending, inMeta,
    clips: Number(footage.videos) || 0,
    uploadedByHand: prodAtLeast(s.asset_status, 'uploaded_live'),
  };
  r.footageReady = !isStatic && r.clips > 0;
  r.canMake = !isStatic && !!id && r.footageReady && !busy; // Make Edits: a first set, or new versions beside the ads made already
  r.readyToEdit = r.canMake && !r.ads;
  r.edited = !isStatic ? r.ads > 0 || prodAtLeast(s.asset_status, 'qc') : prodAtLeast(s.asset_status, 'qc');
  r.review = !isStatic && r.ads > 0 && !busy && !picked.length && !metaFailed.length && !sending.length && !inMeta.length;
  r.readyUpload = !isStatic && (picked.length > 0 || metaFailed.length > 0);
  r.uploaded = inMeta.length > 0 || r.uploadedByHand;
  // v2.7.3: every ad picked so far (sent or not), and the picked ads Meta knows about or will (for Partially uploaded X of Y)
  r.pickedCount = shown.filter((v) => v.picked).length;
  r.metaTotal = new Set([...picked, ...metaFailed, ...sending, ...inMeta].map((v) => v.id)).size;
  r.fullyUploaded = isStatic ? r.uploadedByHand : r.uploaded && !picked.length && !metaFailed.length && !sending.length;
  return r;
}

function prodMatches(r, filter) {
  const me = prodData() && prodData().me && prodData().me.assignee;
  switch (filter) {
    case 'mine': return !!me && String(r.s.asset_concept_assignee || '').trim().toLowerCase() === me.trim().toLowerCase();
    case 'footage_missing': return !r.isStatic && r.footage.status === 'missing';
    case 'ready_edit': return r.readyToEdit;
    case 'editing': return !!r.busy;
    case 'review': return r.review;
    case 'ready_upload': return r.readyUpload;
    case 'uploaded': return r.uploaded;
    case 'footage_ready': return r.footageReady;
    case 'edited': return r.edited;
    default: return true;
  }
}

// ---------- The cells ----------
function prodFootageHtml(r) {
  const f = r.footage;
  const where = f.label ? `Dropbox: AI ADS BUILDER › ${f.label}` : '';
  // v2.7.3: found / incomplete / missing open the footage panel (prodFootagePop): the folder, the clips, what's missing, Open in Dropbox
  const cell = (cls, label, sub, title) => (r.id && f.path
    ? `<button type="button" class="cpd-foot cpd-foot-btn ${cls}" onclick="prodFootagePop(${r.id}, this)" aria-haspopup="dialog" title="${prodAttr(`${title || where}${title ? '' : '. '}Click for the clips and the folder.`)}">`
    : `<span class="cpd-foot ${cls}" title="${prodAttr(title || where)}">`)
    + `<span class="cpd-dot" aria-hidden="true"></span><span class="cpd-foot-text"><b>${label}</b>${sub ? `<small>${sub}</small>` : ''}</span>${r.id && f.path ? '</button>' : '</span>'}`;
  switch (f.status) {
    case 'not_required': return `<span class="cpd-foot grey" title="A still image: no footage needed"><span class="cpd-dot" aria-hidden="true"></span><span class="cpd-foot-text"><b>Not required</b><small>Static</small></span></span>`;
    case 'found': return cell('green', 'Footage found', prodPlural(r.clips, 'clip'));
    case 'incomplete': return cell('amber', 'Incomplete', `${prodPlural(r.clips, 'clip')} · ${f.unusable} not ready`,
      `${f.unusable} file${f.unusable === 1 ? " isn't" : "s aren't"} ready to use yet (still uploading, or a format the video maker can't read): ${(f.unusable_names || []).join(', ')}. ${where}. `);
    case 'missing': return cell('red', 'Footage missing', '0 clips', `Nothing in the concept's folder yet. ${where}. `);
    case 'checking': return `<span class="cpd-foot checking" title="Looking in Dropbox"><span class="aibp-spin" aria-hidden="true"></span><span class="cpd-foot-text"><b>Checking…</b></span></span>`;
    default: return '<span class="pw-slot-control-empty" title="Dropbox isn\'t connected">&mdash;</span>';
  }
}

function prodAdsHtml(r) {
  if (r.isStatic) return '<span class="cpd-na" title="A still image: the video maker makes videos">Not applicable</span>';
  if (!r.id || !prodData()) return '';
  const more = `<button type="button" class="cpd-more-btn" onclick="aicOpen(${r.id})" title="Make more variations (the ones made already stay)" aria-label="Make more variations">${AIB_PLUS_SVG}</button>`;
  const view = () => {
    const open = aibpState.open.has(r.id);
    return `<button type="button" class="cpd-ads-btn view${open ? ' open' : ''}" onclick="aicToggleAds(${r.id})" aria-expanded="${open}" title="${open ? 'Hide' : 'Watch, pick and send'} the ads">View Ads (${r.ads})</button>`;
  };
  // v2.7.3: "N picked · N generated" under View Ads (green once one is picked), from the same ads the panel shows: a new set, a pick, an
  // unpick or a hidden ad changes it straight away
  const counts = () => `<small class="cpd-sub cpd-counts" title="${prodAttr(`${prodPlural(r.pickedCount, 'ad')} picked of the ${prodPlural(r.ads, 'ad')} made (hidden ones not counted)`)}"><b class="${r.pickedCount ? 'yes' : 'none'}">${r.pickedCount} picked</b> · ${r.ads} generated</small>`;
  if (r.busy) {
    const queued = r.busy.status === 'queued';
    const tip = r.busy.progress || (queued ? 'Waiting for the video maker' : 'Editing');
    // v2.7.2/2.7.3: new versions being made for a concept with ads already: its ads and counts stay in view, the + is the set's state while it's made
    if (r.hasVideos) {
      const chip = `<span class="cpd-busy-chip ${queued ? 'queued' : 'editing'}" title="${prodAttr(`New versions ${queued ? 'queued' : 'being made'}: ${tip}. The ${prodPlural(r.ads, 'ad')} made already stay.`)}">${queued ? 'Queued' : '<span class="aibp-spin" aria-hidden="true"></span>Editing…'}</span>`;
      return `<span class="cpd-ads-line">${view()}${chip}</span>${counts()}`;
    }
    const state = `<button type="button" class="cpd-ads-btn ${queued ? 'queued' : 'editing'}" onclick="aicOpen(${r.id})" title="${prodAttr(tip)}">${queued ? '' : '<span class="aibp-spin" aria-hidden="true"></span>'}${queued ? 'Queued' : 'Editing…'}</button>`;
    return state + (!queued && r.busy.progress ? `<small class="cpd-sub" title="${prodAttr(r.busy.progress)}">${escapeHtml(r.busy.progress)}</small>` : '');
  }
  if (r.hasVideos) {
    const retry = r.failed ? `<button type="button" class="cpd-link-btn fail" onclick="prodRetry(${r.failed.id}, this)" title="${prodAttr(`The last set didn't work: ${r.failed.error || ''}`)}">Last try failed · Retry</button>` : '';
    return `<span class="cpd-ads-line">${view()}${more}</span>${counts()}${retry}`;
  }
  if (r.failed) {
    return `<button type="button" class="cpd-ads-btn retry" onclick="prodRetry(${r.failed.id}, this)" title="${prodAttr(r.failed.error || '')}">Retry</button><small class="cpd-sub fail" title="${prodAttr(r.failed.error || '')}">Didn't work: ${escapeHtml(r.failed.error || 'unknown problem')}</small>`;
  }
  const f = r.footage.status;
  if (f === 'missing') return '<button type="button" class="cpd-ads-btn make" disabled title="Add footage to the concept\'s Dropbox folder first">Make Ads</button>';
  if (f === 'checking') return '<button type="button" class="cpd-ads-btn make" disabled title="Looking in Dropbox for the footage">Make Ads</button>';
  return `<button type="button" class="cpd-ads-btn make" onclick="aicOpen(${r.id})" title="Make ads for this concept with AI">Make Ads</button>`;
}

function prodMetaHtml(r) {
  const s = r.s;
  if (r.isStatic) {
    // a still image keeps its own tick (the same Uploaded to Meta box as before)
    if (!s.asset_id) return '';
    const done = r.uploadedByHand;
    return `<label class="dpv-ms cpd-static-ms${done ? ' done' : ''}" title="Uploaded to Meta (ticked by hand for a still image)"><input type="checkbox" data-asset-id="${s.asset_id}" data-ms="uploaded" aria-label="Uploaded to Meta: ${prodAttr(s.concept_name)}"${done ? ' checked' : ''} onchange="toggleDropMilestone(this)"><span class="dpv-ms-box">${PROD_CHECK_SVG}</span></label><small class="cpd-sub">${done ? 'Uploaded' : 'Tick when uploaded'}</small>`;
  }
  if (!r.id || !prodData()) return '';
  const inMeta = r.inMeta.length;
  // v2.7.3: X of Y: the picked ads in Meta, of every picked ad that's in Meta, going, failed or waiting
  const partly = inMeta && r.metaTotal > inMeta ? `<small class="cpd-sub cpd-partial" title="Some picked ads are in Meta; the rest aren't yet">Partially uploaded (${inMeta} of ${r.metaTotal})</small>` : '';
  if (r.sending.length) {
    return `<span class="cpd-meta-state sending" title="${prodAttr(`Sending ${prodPlural(r.sending.length, 'ad')} to Meta as paused drafts`)}"><span class="aibp-spin" aria-hidden="true"></span>Uploading…</span>${partly || `<small class="cpd-sub">${prodPlural(r.sending.length, 'ad')}</small>`}`;
  }
  if (r.metaFailed.length) {
    const why = r.metaFailed.map((v) => v.meta_error).filter(Boolean)[0] || 'try again';
    const n = r.picked.length + r.metaFailed.length;
    return `<button type="button" class="cpd-meta-btn retry" onclick="prodUpload([${r.id}])" title="${prodAttr(`Didn't reach Meta: ${why}. Retry opens Send to Meta with ${prodPlural(n, 'ad')} not in Meta yet.`)}">${PROD_META_SVG}Upload failed – Retry</button>${partly || `<small class="cpd-sub fail" title="${prodAttr(why)}">${escapeHtml(why)}</small>`}`;
  }
  if (r.picked.length) {
    // only picked ads that aren't in Meta yet: the ones already there are never sent twice
    return `<button type="button" class="cpd-meta-btn" onclick="prodUpload([${r.id}])" title="Upload the picked ads that aren't in Meta yet, as paused drafts (you check everything first)">${PROD_META_SVG}Upload to Meta (${r.picked.length})</button>${partly}`;
  }
  if (inMeta || r.uploadedByHand) {
    const first = r.inMeta.find((v) => v.meta_ad_id);
    const link = first ? `https://adsmanager.facebook.com/adsmanager/manage/ads?selected_ad_ids=${encodeURIComponent(r.inMeta.map((v) => v.meta_ad_id).filter(Boolean).join(','))}` : '';
    const label = `<span class="cpd-tick">${PROD_CHECK_SVG}</span>Uploaded${inMeta ? ` (${inMeta})` : ''}`;
    return link
      ? `<a class="cpd-meta-state done" href="${prodAttr(link)}" target="_blank" rel="noopener" title="In Meta as paused drafts. Opens Ads Manager.">${label}</a>`
      : `<span class="cpd-meta-state done" title="Marked as uploaded to Meta">${label}</span>`;
  }
  // v2.7.3: says why there's nothing to upload yet
  if (r.ads) return `<span class="cpd-meta-none" title="Open View Ads and press Pick on the ads to upload">${PROD_META_SVG}No ads picked</span><small class="cpd-sub">Pick in View Ads</small>`;
  return `<span class="cpd-meta-none" title="Make the ads first">${PROD_META_SVG}No ads generated</span>`;
}

function prodMenuHtml(r) {
  const s = r.s;
  if (!s.asset_id) return '';
  const items = [];
  if (!r.isStatic && prodData()) {
    if (r.failed && !r.busy) items.push(`<button type="button" class="dpv-menu-item" onclick="prodRetry(${r.failed.id}, this)">Retry the last set</button>`);
    if (!r.busy && (r.ads || r.failed)) items.push(`<button type="button" class="dpv-menu-item" onclick="aicOpen(${r.id})" title="A new set from the footage. The ads made already stay.">Remake ads</button>`);
    if (r.footage.path) items.push(`<button type="button" class="dpv-menu-item" onclick="prodCopyPath(${prodAttr(JSON.stringify(r.footage.path))})">Copy footage folder path</button>`);
    if (!r.uploaded) items.push(`<button type="button" class="dpv-menu-item" onclick="prodMarkUploaded(${r.id})" title="For ads of this concept put in Meta another way">Mark as uploaded to Meta</button>`);
  }
  if (!items.length) return '';
  return `<details class="dpv-menu cpd-menu"><summary class="btn btn-ghost btn-sm" aria-label="More for ${prodAttr(s.concept_name)}" title="More">&middot;&middot;&middot;</summary><div class="dpv-menu-pop">${items.join('')}</div></details>`;
}

// ---------- Filling the table (every time the AI ads data refreshes) ----------
function prodRows() {
  const slots = (typeof currentProductPlan !== 'undefined' && currentProductPlan && currentProductPlan.slots) || [];
  return slots.map(prodRow);
}

function prodFillRows() {
  const list = document.getElementById('product-plan-slots');
  if (!list) return;
  const rows = prodRows();
  const byAsset = new Map(rows.filter((r) => r.id).map((r) => [r.id, r]));
  // a concept that's gone, or can't be ticked any more, comes off the selection
  [...prodState.selected].forEach((id) => { const r = byAsset.get(id); if (!r || r.isStatic) prodState.selected.delete(id); });
  list.querySelectorAll('.dpv-row[data-slot-id]').forEach((row) => {
    const r = rows.find((x) => String(x.s.id) === row.dataset.slotId);
    if (!r) return;
    const set = (sel, html) => {
      const el = row.querySelector(sel);
      if (!el || el._prodHtml === html) return;
      // never redrawn under someone using it: an open ⋯ menu, a tick box being saved
      if (el.querySelector('details[open], .saving')) return;
      el.innerHTML = html;
      el._prodHtml = html;
    };
    set('.dpv-c-foot', prodFootageHtml(r));
    set('.dpv-c-ads', prodAdsHtml(r));
    set('.dpv-c-meta', prodMetaHtml(r));
    set('.dpv-c-more', prodMenuHtml(r));
    const box = row.querySelector('.cpd-sel');
    if (box) {
      box.disabled = !r.id || r.isStatic;
      box.checked = !!r.id && prodState.selected.has(r.id);
      box.title = r.isStatic ? 'A still image keeps its own workflow' : 'Select';
    }
    row.classList.toggle('cpd-selected', !!r.id && prodState.selected.has(r.id));
    // v2.7.3: the green row is a concept fully in Meta (every picked ad uploaded; a still image ticked)
    if (r.id) row.classList.toggle('dpv-row-complete', r.fullyUploaded);
    // the arrow before the name opens the ads under the row (aiBuilder.js), once there are some
    if (typeof aicSetCaret === 'function') aicSetCaret(row, !r.isStatic && r.hasVideos ? `aicToggleAds(${r.id})` : null, aibpState.open.has(r.id));
    const hide = !prodMatches(r, prodState.filter);
    row.classList.toggle('cpd-hidden', hide);
    const panel = row.nextElementSibling;
    if (panel && panel.classList.contains('dpv-ads')) panel.classList.toggle('cpd-hidden', hide);
  });
  // the rows still to be named (concept needed) only show with All Concepts
  list.querySelectorAll('.dpv-row-needed').forEach((row) => row.classList.toggle('cpd-hidden', prodState.filter !== 'all'));
  prodRenderCards(rows);
  prodRenderBar(rows);
  prodFootageRedraw();
}

// "1 editing · 2 queued", or "None editing" when the video maker has nothing of this product's
function cpdBusyText(rows) {
  const editing = rows.filter((r) => r.busy && r.busy.status === 'working').length;
  const queued = rows.filter((r) => r.busy && r.busy.status === 'queued').length;
  return [editing ? `${editing} editing` : '', queued ? `${queued} queued` : ''].filter(Boolean).join(' · ') || 'None editing now';
}

// v2.7.3: X / Y with a thin bar. Footage Ready and Edited are of the video concepts; Uploaded to Meta of every concept (videos and stills).
function cpdCardFigures(rows, hasData) {
  const planned = rows.filter((r) => r.id);
  const video = planned.filter((r) => !r.isStatic);
  const busy = cpdBusyText(planned);
  const part = (done, of) => ({ done, of, left: of - done });
  return [
    { key: 'all', label: 'Concepts Planned', n: prodPlural(planned.length, 'concept'), sub: `${video.length} video · ${planned.length - video.length} static` },
    { key: 'footage_ready', label: 'Footage Ready', tone: 'green', wait: !hasData, ...part(video.filter((r) => r.footageReady).length, video.length) },
    { key: 'edited', label: 'Edited', tone: 'purple', ...part(video.filter((r) => r.edited).length, video.length), busy: hasData && busy !== 'None editing now' ? busy : '' },
    { key: 'uploaded', label: 'Uploaded to Meta', tone: 'blue', ...part(planned.filter((r) => r.uploaded).length, planned.length) },
  ];
}

function prodRenderCards(rows) {
  const el = document.getElementById('cpd-cards');
  if (!el) return;
  const html = cpdCardFigures(rows, !!prodData()).map((c) => {
    const on = prodState.filter === c.key && c.key !== 'all';
    let n = c.n;
    let sub = c.sub;
    let bar = '';
    if (c.of !== undefined) {
      n = c.wait ? '–' : `${c.done} <span class="cpd-card-of">/ ${c.of}</span>`;
      sub = c.wait ? 'Checking Dropbox…' : [c.of && !c.left ? 'All done' : `${c.left} outstanding`, c.busy].filter(Boolean).join(' · ');
      const pct = c.wait || !c.of ? 0 : Math.round((c.done / c.of) * 100);
      bar = `<span class="cpd-card-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${c.of}" aria-valuenow="${c.wait ? 0 : c.done}" aria-label="${c.label}"><span style="width:${pct}%"></span></span>`;
    }
    return `<button type="button" class="cpd-card${on ? ' on' : ''}${c.tone ? ` ${c.tone}` : ''}" onclick="prodSetFilter('${c.key}', true)" aria-pressed="${on}" title="${c.key === 'all' ? 'Show every concept' : on ? 'Show every concept again' : `Show only: ${c.label}`}">
      <span class="cpd-card-label">${c.label}</span><span class="cpd-card-n">${n}</span><span class="cpd-card-sub">${sub}</span>${bar}</button>`;
  }).join('');
  if (el._prodHtml !== html) { el.innerHTML = html; el._prodHtml = html; }
}

function prodRenderBar(rows) {
  const bar = document.getElementById('cpd-bar');
  if (!bar) return;
  const d = prodData();
  const filter = document.getElementById('cpd-filter');
  if (filter) {
    const count = (key) => rows.filter((r) => r.id && prodMatches(r, key)).length;
    const html = PROD_FILTERS.map(([k, label]) => `<option value="${k}"${prodState.filter === k ? ' selected' : ''}>${label} (${count(k)})</option>`).join('');
    if (filter._prodHtml !== html && document.activeElement !== filter) { filter.innerHTML = html; filter._prodHtml = html; }
  }
  const selected = rows.filter((r) => r.id && prodState.selected.has(r.id));
  const ready = rows.filter((r) => r.readyToEdit);
  const readyUp = rows.filter((r) => r.id && r.readyUpload);
  const toMake = selected.filter((r) => r.canMake);
  // v2.7.3: Upload to Meta counts the ticked concepts' picked ads that aren't in Meta yet (and ones that failed), nothing else
  const toUpload = selected.reduce((n, r) => n + r.picked.length + r.metaFailed.length, 0);
  const allBox = document.getElementById('cpd-select-all');
  const tickable = rows.filter((r) => r.id && !r.isStatic && prodMatches(r, prodState.filter));
  if (allBox) {
    allBox.disabled = !tickable.length;
    allBox.checked = tickable.length > 0 && tickable.every((r) => prodState.selected.has(r.id));
    allBox.indeterminate = !allBox.checked && tickable.some((r) => prodState.selected.has(r.id));
  }
  const readyBtn = document.getElementById('cpd-select-ready');
  if (readyBtn) {
    readyBtn.disabled = !ready.length;
    readyBtn.textContent = `Select Ready to Edit${ready.length ? ` (${ready.length})` : ''}`;
    readyBtn.title = ready.length ? 'Ticks every concept with footage and no edits yet' : 'No concept has footage and no edits yet';
  }
  const upBtn = document.getElementById('cpd-select-upload');
  if (upBtn) {
    upBtn.disabled = !readyUp.length;
    upBtn.textContent = `Select Ready to Upload${readyUp.length ? ` (${readyUp.length})` : ''}`;
    upBtn.title = readyUp.length ? 'Ticks every concept with picked ads not in Meta yet' : 'No concept has picked ads waiting for Meta';
  }
  const make = document.getElementById('cpd-make');
  if (make) {
    make.disabled = !toMake.length || prodState.making || !d;
    make.textContent = prodState.making ? 'Queuing…' : `Make Edits (${toMake.length})`;
    const more = toMake.filter((r) => r.ads).length;
    make.title = toMake.length ? `Queues ${prodPlural(toMake.length, 'concept')} for the video maker${more ? ` (${more === toMake.length ? 'all' : more} with ads already: they get new versions, and the ads made already stay)` : ''}. You can leave this page.`
      : selected.length ? "None of the ticked concepts can be made now (no footage in Dropbox, or being made)" : 'Tick the concepts to edit, or press Select Ready to Edit';
  }
  const up = document.getElementById('cpd-upload');
  if (up) {
    up.disabled = !toUpload || !d;
    up.innerHTML = `${PROD_META_SVG}Upload to Meta (${toUpload})`;
    up.title = toUpload ? `Opens Send to Meta with ${prodPlural(toUpload, 'picked ad')} from the ticked concepts (none already in Meta). Paused drafts; you check everything first.`
      : selected.length ? 'The ticked concepts have no picked ads waiting for Meta' : 'Tick the concepts to upload, or press Select Ready to Upload';
  }
  const clear = document.getElementById('cpd-clear');
  if (clear) { clear.hidden = !selected.length; clear.textContent = `Clear ${selected.length} selected`; }
  prodRenderSync(d);
}

function prodRenderSync(d) {
  const el = document.getElementById('cpd-sync');
  if (!el) return;
  if (!d || !d.dropbox || !d.dropbox.connected || !d.dropbox.base_path) { el.innerHTML = ''; return; }
  const f = d.footage || {};
  const folder = typeof aibpState !== 'undefined' && aibpState.folders[aibpState.dropId];
  const where = folder && folder.footage_root ? `Footage goes in Dropbox: AI ADS BUILDER › ${folder.footage_root} › product › concept.` : '';
  let text;
  let cls = 'ok';
  if (prodState.syncing || f.syncing) { text = '<span class="aibp-spin" aria-hidden="true"></span>Checking Dropbox…'; cls = 'busy'; }
  else if (f.error) { text = `<span class="cpd-dot" aria-hidden="true"></span>Couldn't reach Dropbox${f.checked_at ? ` · last checked ${escapeHtml(aibAgo(f.checked_at))}` : ''}`; cls = 'warn'; }
  else if (!f.checked_at) { text = '<span class="aibp-spin" aria-hidden="true"></span>Checking Dropbox…'; cls = 'busy'; }
  else text = `<span class="cpd-dot" aria-hidden="true"></span>Dropbox synced · Updated ${escapeHtml(aibAgo(f.checked_at))}`;
  const html = `<span class="cpd-sync-state ${cls}" title="${prodAttr(`${f.error ? `${f.error} ` : ''}${where}`)}">${text}</span><button type="button" class="cpd-sync-btn" onclick="prodSync(true)" title="Look in Dropbox now"${prodState.syncing ? ' disabled' : ''}>${PROD_SYNC_SVG}<span>Sync now</span></button>`;
  if (el._prodHtml !== html) { el.innerHTML = html; el._prodHtml = html; }
}

// ---------- Actions ----------
function prodSetFilter(key, fromCard) {
  // a card pressed again shows everything again
  prodState.filter = fromCard && prodState.filter === key ? 'all' : key;
  const sel = document.getElementById('cpd-filter');
  if (sel) { sel.value = prodState.filter; sel._prodHtml = ''; }
  prodFillRows();
}

function prodToggle(assetId, on) {
  if (!assetId) return;
  if (on) prodState.selected.add(assetId);
  else prodState.selected.delete(assetId);
  prodFillRows();
}

function prodToggleAll(on) {
  prodRows().filter((r) => r.id && !r.isStatic && prodMatches(r, prodState.filter)).forEach((r) => {
    if (on) prodState.selected.add(r.id);
    else prodState.selected.delete(r.id);
  });
  prodFillRows();
}

// Select Ready to Edit: only concepts with footage and no ads yet (never one that has finished edits or is being made). Concepts with ads can
// still be ticked by hand for new versions.
function prodSelectReady() {
  prodState.selected = new Set(prodRows().filter((r) => r.readyToEdit).map((r) => r.id));
  prodFillRows();
}

// v2.7.3: Select Ready to Upload: concepts with picked ads that aren't in Meta yet (or didn't get there)
function prodSelectUpload() {
  prodState.selected = new Set(prodRows().filter((r) => r.id && r.readyUpload).map((r) => r.id));
  prodFillRows();
}

function prodClearSelection() {
  prodState.selected.clear();
  prodFillRows();
}

// Make Edits: the ticked concepts that can be made are queued for the cloud video maker, one set each (as Make my ads does). The page
// can be left: the video maker works through them, and each row shows Queued, Editing, View Ads or Retry as it goes.
// v2.7.2: a concept with ads already gets new versions beside them (the same as its + with nothing changed); none are replaced.
// v2.7.4 (WNDRR, 15 Dec 2026: "Should it pop up with each concept and you add a text or can generate one and then add music?"): a window
// first, one line per concept: the on-screen text (the next Concept Dev hook not used yet, typed, or ✨ written by Claude) and the song
// (Automatic as before, a song in its footage folder, a proven library song for its type, or one uploaded), each with ▶ to listen.
const prodMake = { open: false, ids: [], plan: null, lines: new Map(), loading: false, error: null, sending: false, audio: null, playing: null };

async function prodMakeEdits() {
  const rows = prodRows().filter((r) => r.id && prodState.selected.has(r.id) && r.canMake);
  if (!rows.length || prodState.making) return;
  Object.assign(prodMake, { open: true, ids: rows.map((r) => r.id), plan: null, lines: new Map(), loading: true, error: null, sending: false });
  prodMakeStop();
  if (typeof openModal === 'function') openModal('cpd-make-modal');
  prodMakeRender();
  try {
    const q = new URLSearchParams({ drop_id: aibpState.dropId, product_code: aibpState.product.product_code, asset_ids: prodMake.ids.join(',') });
    const plan = await api(`/ai-cloud/make-plan?${q}`);
    if (!prodMake.open) return;
    prodMake.plan = plan;
    plan.concepts.forEach((c) => { const r = rows.find((x) => x.id === c.asset_id); if (r) c.row_clips = r.clips; }); // the count the table shows
    plan.concepts.forEach((c) => prodMake.lines.set(c.asset_id, { hook: c.suggested_hook || '', from: c.suggested_hook ? 'next' : '', song: { kind: 'auto' }, writing: false }));
  } catch (err) {
    prodMake.error = err.message;
  }
  prodMake.loading = false;
  prodMakeRender();
}

function prodMakeClose() {
  prodMakeStop();
  prodMake.open = false;
  if (typeof closeModal === 'function') closeModal('cpd-make-modal');
}

// The concepts that will be made, and the ones that will be skipped (being made, or no footage now).
function prodMakeSplit(plan) {
  const concepts = (plan && plan.concepts) || [];
  return { go: concepts.filter((c) => c.status !== 'busy' && c.clips > 0), skip: concepts.filter((c) => c.status === 'busy' || !(c.clips > 0)) };
}

// What Automatic will use, as the video maker picks it: a song in the footage folder, else the example ad's (an edit template's cuts are
// timed to it), else an example ad's song or a proven song for the type.
function prodMakeAutoLabel(c) {
  if (c.folder_songs && c.folder_songs.length) return `Automatic: ${c.folder_songs[0].name} (in the footage folder)`;
  if (c.template) return 'Automatic: the example ad\'s song (cuts timed to it)';
  return `Automatic: an example ad's song, else a proven${c.format_label ? ` ${c.format_label}` : ''} song`;
}

const prodMakeSongValue = (song) => (song.kind === 'folder' ? `folder:${song.path}` : song.kind === 'library' ? `library:${song.id}` : song.kind === 'upload' ? 'upload' : 'auto');

function prodMakeSongOptions(c, line) {
  const value = prodMakeSongValue(line.song);
  const opt = (v, label, extra = '') => `<option value="${prodAttr(v)}"${v === value ? ' selected' : ''}${extra}>${prodAttr(label)}</option>`;
  const proven = c.songs.filter((s) => s.for_format > 0);
  const rest = c.songs.filter((s) => !(s.for_format > 0));
  const songOpt = (s) => opt(`library:${s.id}`, `${s.label}${s.used_before ? ' · used for this concept before' : ''}`);
  return [
    opt('auto', prodMakeAutoLabel(c)),
    c.folder_songs.length ? `<optgroup label="In the footage folder">${c.folder_songs.map((f) => opt(`folder:${f.path}`, f.name)).join('')}</optgroup>` : '',
    proven.length ? `<optgroup label="Proven for ${prodAttr(c.format_label || 'this type')} (most used first)">${proven.map(songOpt).join('')}</optgroup>` : '',
    rest.length ? `<optgroup label="${proven.length ? 'Other songs from past ads' : 'Songs from past ads (most used first)'}">${rest.map(songOpt).join('')}</optgroup>` : '',
    `<optgroup label="Your own">${opt('upload', line.song.kind === 'upload' && line.song.name ? `Uploaded: ${line.song.name}` : 'Upload a song…')}</optgroup>`,
  ].join('');
}

// Can ▶ play this choice? (Automatic without a folder song is picked by the video maker, so there's nothing to play yet.)
function prodMakePlayable(c, song) {
  if (song.kind === 'auto') return c.folder_songs.length > 0;
  if (song.kind === 'upload') return Boolean(song.url);
  return song.kind === 'folder' || song.kind === 'library';
}

function prodMakeHookHint(c, line) {
  const n = c.hooks.length;
  const typed = line.hook.replace(/\s+/g, ' ').trim();
  const usedBefore = typed && c.used_hooks.some((h) => h.replace(/\s+/g, ' ').trim().toLowerCase() === typed.toLowerCase());
  const long = typed.length > 45 ? ' <span class="cpd-mk-warn">Long: under 45 characters reads best.</span>' : '';
  if (line.writing) return 'Claude is writing one…';
  if (!typed) {
    if (c.all_hooks_used) return `All ${prodPlural(n, 'Concept Dev hook')} have been used. Type one or press ✨ Write one. Left empty, it uses the first Concept Dev hook again.`;
    return n ? 'Left empty, it uses the first Concept Dev hook.' : 'No Concept Dev hooks. Type one or press ✨ Write one. Left empty, the video maker writes one.';
  }
  if (usedBefore) return `Used on this concept's ads before.${long}`;
  if (line.from === 'next') return `The next Concept Dev hook not used yet (${c.hooks.findIndex((h) => h.toLowerCase() === typed.toLowerCase()) + 1} of ${n}).${long}`;
  if (line.from === 'claude') return `Written by Claude.${long}`;
  if (line.from === 'dev') return `A Concept Dev hook.${long}`;
  return `Typed.${long}`;
}

function prodMakeLineHtml(c, line, many) {
  const id = c.asset_id;
  const used = new Set(c.used_hooks.map((h) => h.toLowerCase()));
  const chips = c.hooks.length > 1 || (c.hooks.length && !line.hook) ? `<div class="cpd-mk-chips">${c.hooks.map((h, i) => `<button type="button" class="cpd-mk-chip${used.has(h.toLowerCase()) ? ' used' : ''}" title="${used.has(h.toLowerCase()) ? 'Used before. ' : ''}Use this hook" onclick="prodMakeUseHook(${id}, ${i})">${prodAttr(h)}</button>`).join('')}</div>` : '';
  const song = line.song;
  const playing = prodMake.playing === id;
  // the example ad's song is used only by Automatic with no song in the footage folder; any other song may not fit its cuts
  const otherSong = song.kind !== 'auto' || c.folder_songs.length > 0;
  const templateWarn = c.template && otherSong ? `<p class="cpd-mk-warn">⚠ ${prodAttr(c.concept_name)} is edited like its example ad, and the cuts are timed to that ad's song. This song may not line up as well.</p>` : '';
  const uploadRow = song.kind === 'upload'
    ? `<div class="cpd-mk-upload">${song.uploading ? `<span class="cpd-sub">Uploading ${prodAttr(song.name)}…</span>` : song.error ? `<span class="cpd-mk-warn">${prodAttr(song.error)}</span>` : song.path ? `<span class="cpd-sub">✓ ${prodAttr(song.name)}</span>` : ''}
        <label class="btn btn-ghost btn-sm">${song.path ? 'Change song' : '⬆ Choose a song'}<input type="file" accept="audio/*,video/mp4,video/quicktime,.mp3,.m4a,.wav,.aac" hidden onchange="prodMakeUpload(${id}, this.files[0]); this.value = ''"></label></div>`
    : '';
  const more = c.ads ? ` · new versions; ${c.ads === 1 ? 'the ad made already stays' : `the ${c.ads} ads made already stay`}` : '';
  return `<div class="cpd-mk-line" data-asset="${id}">
    <div class="cpd-mk-head"><b>${prodAttr(c.concept_name)}</b><span class="cpd-sub">${prodPlural(c.row_clips != null ? c.row_clips : c.clips, 'clip')}${more}</span>${c.template ? '<span class="cpd-mk-tag" title="Edited like its example ad">Example ad edit</span>' : ''}</div>
    <label class="cpd-mk-label" for="cpd-mk-hook-${id}">Text on screen</label>
    <div class="cpd-mk-row">
      <input id="cpd-mk-hook-${id}" type="text" maxlength="150" value="${prodAttr(line.hook)}" placeholder="${c.hooks.length ? prodAttr(c.hooks[0]) : 'Type the hook, or press ✨ Write one'}" oninput="prodMakeTyped(${id}, this.value)"${line.writing ? ' disabled' : ''}>
      <button type="button" class="btn btn-ghost btn-sm" onclick="prodMakeWrite(${id})"${line.writing ? ' disabled' : ''}>${line.writing ? 'Writing…' : '✨ Write one'}</button>
    </div>
    <p class="cpd-mk-hint" id="cpd-mk-hint-${id}">${prodMakeHookHint(c, line)}</p>
    ${chips}
    <label class="cpd-mk-label" for="cpd-mk-song-${id}">Song</label>
    <div class="cpd-mk-row">
      <select id="cpd-mk-song-${id}" onchange="prodMakeSong(${id}, this.value)">${prodMakeSongOptions(c, line)}</select>
      <button type="button" class="btn btn-ghost btn-sm cpd-mk-play" onclick="prodMakePlay(${id})"${prodMakePlayable(c, song) ? '' : ' disabled title="The video maker picks it when it makes the ad"'} aria-label="${playing ? 'Stop' : 'Play'}">${playing ? '■ Stop' : '▶ Play'}</button>
      ${many ? `<button type="button" class="btn btn-ghost btn-sm" onclick="prodMakeSameSong(${id})" title="Use this song for every concept here">Same song for all</button>` : ''}
    </div>
    ${uploadRow}${templateWarn}
  </div>`;
}

function prodMakeRender() {
  const body = document.getElementById('cpd-make-body');
  if (!body) return;
  if (prodMake.loading) { body.innerHTML = '<p class="cpd-sub">Looking in Dropbox and Concept Dev…</p>'; return; }
  if (prodMake.error) { body.innerHTML = `<p class="cpd-mk-warn">${prodAttr(prodMake.error)}</p><div class="cpd-mk-foot"><button type="button" class="btn btn-ghost btn-sm" onclick="prodMakeClose()">Close</button></div>`; return; }
  const { go, skip } = prodMakeSplit(prodMake.plan);
  const why = (c) => (c.status === 'busy' ? 'already being made' : 'no footage in Dropbox now');
  const busy = [...prodMake.lines.values()].some((l) => l.writing || (l.song.kind === 'upload' && (l.song.uploading || !l.song.path)));
  body.innerHTML = `<p class="cpd-sub">Pick the text and song for each one. They're queued for the video maker, and you can leave this page.</p>
    ${go.map((c) => prodMakeLineHtml(c, prodMake.lines.get(c.asset_id), go.length > 1)).join('')}
    ${skip.length ? `<p class="cpd-sub">Skipped: ${skip.map((c) => `${prodAttr(c.concept_name)} (${why(c)})`).join(', ')}.</p>` : ''}
    <div class="cpd-mk-foot">
      <button type="button" class="btn btn-ghost btn-sm" onclick="prodMakeClose()">Cancel</button>
      <button type="button" class="btn btn-primary btn-sm" id="cpd-mk-go" onclick="prodMakeGo()"${!go.length || busy || prodMake.sending ? ' disabled' : ''}>${prodMake.sending ? 'Queuing…' : `Make ${prodPlural(go.length, 'edit')}`}</button>
    </div>`;
}

const prodMakeConcept = (id) => ((prodMake.plan && prodMake.plan.concepts) || []).find((c) => c.asset_id === id);

function prodMakeTyped(id, value) {
  const line = prodMake.lines.get(id);
  if (!line) return;
  line.hook = value;
  line.from = '';
  const hint = document.getElementById(`cpd-mk-hint-${id}`);
  if (hint) hint.innerHTML = prodMakeHookHint(prodMakeConcept(id), line); // just the hint, so typing keeps its place
}

function prodMakeUseHook(id, i) {
  const c = prodMakeConcept(id);
  const line = prodMake.lines.get(id);
  if (!c || !line || !c.hooks[i]) return;
  line.hook = c.hooks[i];
  line.from = 'dev';
  prodMakeRender();
}

async function prodMakeWrite(id) {
  const line = prodMake.lines.get(id);
  if (!line || line.writing) return;
  line.writing = true;
  prodMakeRender();
  try {
    const avoid = [...prodMake.lines.entries()].filter(([k]) => k !== id).map(([, l]) => l.hook).filter(Boolean);
    const out = await api('/ai-cloud/write-hook', {
      method: 'POST',
      body: JSON.stringify({ drop_id: aibpState.dropId, product_code: aibpState.product.product_code, asset_id: id, current: line.hook, avoid }),
    });
    line.hook = out.hook;
    line.from = 'claude';
  } catch (err) {
    toast(err.message, true);
  }
  line.writing = false;
  if (prodMake.open) prodMakeRender();
}

function prodMakeSong(id, value) {
  const line = prodMake.lines.get(id);
  if (!line) return;
  if (prodMake.playing === id) prodMakeStop();
  if (value === 'auto') line.song = { kind: 'auto' };
  else if (value.startsWith('folder:')) line.song = { kind: 'folder', path: value.slice(7) };
  else if (value.startsWith('library:')) line.song = { kind: 'library', id: Number(value.slice(8)) };
  else if (value === 'upload') line.song = line.song.kind === 'upload' ? line.song : { kind: 'upload' };
  prodMakeRender();
}

// Same song for all: this concept's song for every concept in the window. A footage-folder song is that concept's own, so it can't be.
function prodMakeSameSong(id) {
  const line = prodMake.lines.get(id);
  if (!line) return;
  if (line.song.kind === 'folder') { toast('A footage-folder song belongs to its own concept. Pick a library song, or upload one, to use it for all.', true); return; }
  if (line.song.kind === 'upload' && !line.song.path) { toast('Upload the song first.', true); return; }
  prodMake.lines.forEach((l) => { l.song = { ...line.song }; });
  prodMakeRender();
}

function prodMakeUpload(id, file) {
  const line = prodMake.lines.get(id);
  if (!line || !file) return;
  const maxMb = (prodMake.plan && prodMake.plan.max_upload_mb) || 60;
  if (prodMake.playing === id) prodMakeStop();
  if (line.song.url) URL.revokeObjectURL(line.song.url);
  line.song = { kind: 'upload', name: file.name, uploading: true, url: URL.createObjectURL(file) };
  const song = line.song;
  if (file.size > maxMb * 1024 * 1024) {
    Object.assign(song, { uploading: false, error: `${file.name} is over ${maxMb} MB.` });
    prodMakeRender();
    return;
  }
  prodMakeRender();
  fetch(`/api/ai-cloud/music?file_name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file, headers: { 'Content-Type': file.type || 'application/octet-stream' }, credentials: 'same-origin' })
    .then(async (res) => {
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `Upload failed (${res.status})`);
      Object.assign(song, { uploading: false, path: body.path });
    })
    .catch((err) => Object.assign(song, { uploading: false, error: err.message }))
    .finally(() => { if (prodMake.open) prodMakeRender(); });
}

// ▶ one song at a time
function prodMakeSrc(c, song) {
  if (song.kind === 'library') return `/api/ai-cloud/library-song/${song.id}`;
  if (song.kind === 'upload') return song.url || null;
  const p = song.kind === 'folder' ? song.path : (c.folder_songs[0] || {}).path;
  return p ? `/api/ai-cloud/song-preview?path=${encodeURIComponent(p)}` : null;
}
function prodMakePlay(id) {
  const c = prodMakeConcept(id);
  const line = prodMake.lines.get(id);
  if (!c || !line) return;
  if (prodMake.playing === id) { prodMakeStop(); prodMakeRender(); return; }
  prodMakeStop();
  const src = prodMakeSrc(c, line.song);
  if (!src) return;
  const audio = new Audio(src);
  prodMake.audio = audio;
  prodMake.playing = id;
  audio.addEventListener('ended', () => { if (prodMake.audio === audio) { prodMakeStop(); prodMakeRender(); } });
  audio.play().catch(() => { if (prodMake.audio === audio) { prodMakeStop(); toast("That song couldn't be played here.", true); prodMakeRender(); } });
  prodMakeRender();
}
function prodMakeStop() {
  if (prodMake.audio) { try { prodMake.audio.pause(); } catch (e) { /* already stopped */ } }
  prodMake.audio = null;
  prodMake.playing = null;
}

// What's sent for each concept: { asset_id: { hook, song } }; the server checks every song against what it found for that concept.
function prodMakeChoices() {
  const out = {};
  prodMake.lines.forEach((line, id) => {
    const s = line.song;
    const song = s.kind === 'folder' ? { kind: 'folder', path: s.path } : s.kind === 'library' ? { kind: 'library', id: s.id } : s.kind === 'upload' ? { kind: 'upload', path: s.path } : { kind: 'auto' };
    out[id] = { hook: line.hook.replace(/\s+/g, ' ').trim(), song };
  });
  return out;
}

async function prodMakeGo() {
  const { go } = prodMakeSplit(prodMake.plan);
  if (!go.length || prodMake.sending || prodState.making) return;
  prodMake.sending = true;
  prodState.making = true;
  prodMakeStop();
  prodMakeRender();
  prodFillRows();
  try {
    const out = await api('/ai-cloud/product-make', {
      method: 'POST',
      body: JSON.stringify({ drop_id: aibpState.dropId, product_code: aibpState.product.product_code, asset_ids: go.map((c) => c.asset_id), choices: prodMakeChoices() }),
    });
    const why = { busy: 'already being made', no_footage: 'no footage in Dropbox', not_on_list: 'not on this list any more' };
    const skipped = out.skipped.map((x) => `${x.concept_name || 'A concept'}: ${x.error || why[x.status] || x.status}`);
    toast(`${out.made.length ? `${prodPlural(out.made.length, 'concept')} queued for editing.` : 'Nothing was queued.'}${skipped.length ? ` Skipped ${skipped.join('; ')}.` : ''}`, !out.made.length);
    out.made.forEach((m) => prodState.selected.delete(m.asset_id));
    prodMakeClose();
  } catch (err) {
    toast(err.message, true); // the window stays open, so the choice can be changed
  }
  prodMake.sending = false;
  prodState.making = false;
  if (prodMake.open) prodMakeRender();
  await loadProductAiAds(aibpState.dropId, aibpState.product);
}

// Retry: the one set that didn't work, made again as it was asked for. Nothing else in the batch is touched.
async function prodRetry(jobId, btn) {
  if (btn) btn.disabled = true;
  try {
    await api('/ai-cloud/retry', { method: 'POST', body: JSON.stringify({ job_id: jobId }) });
    toast('Trying again. It\'s queued for the video maker.');
  } catch (err) {
    toast(err.message, true);
    if (btn) btn.disabled = false;
  }
  await loadProductAiAds(aibpState.dropId, aibpState.product);
}

// Upload to Meta: the existing Send to Meta window (campaign, ad set, names and text checked there), for these concepts' picked ads.
function prodUpload(assetIds) {
  const ids = (assetIds && assetIds.length ? assetIds : null);
  const videoIds = prodRows().filter((r) => r.id && (!ids || ids.includes(r.id))).flatMap((r) => [...r.picked, ...r.metaFailed]).map((v) => v.id);
  if (!videoIds.length) return;
  aimOpen(videoIds);
}
function prodUploadSelected() {
  if (prodState.selected.size) prodUpload([...prodState.selected]);
}

// A concept whose ads went into Meta another way (Meta Upload, or by hand): moves it on to Uploaded to Meta, as the old tick box did.
async function prodMarkUploaded(assetId) {
  const r = prodRows().find((x) => x.id === assetId);
  if (!r || !confirm(`Mark "${r.s.concept_name}" as uploaded to Meta?\n\nUse this only for ads of this concept that went into Meta another way. Ads sent from here are marked by themselves.`)) return;
  try {
    await api(`/creative-assets/${assetId}/status`, { method: 'PATCH', body: JSON.stringify({ status: 'uploaded_live' }) });
    await loadProductView(state.currentDropId, state.currentProduct.product_code);
    if (typeof refreshDropsRow === 'function') refreshDropsRow();
  } catch (err) {
    toast(err.message, true);
  }
}

function prodCopyPath(path) {
  navigator.clipboard.writeText(path).then(() => toast('Footage folder path copied. Paste it in Dropbox › Go to folder.')).catch(() => toast(path));
}

// ---------- v2.7.3: the footage panel ----------
// WNDRR: "make it easier to troubleshoot whether the app is detecting the correct footage without having to manually search through Dropbox".
// From the kept listing (nothing new is asked of Dropbox until Refresh Footage): the folder, the clips it counts, the files it can't use and
// why, the songs, Open in Dropbox and Refresh Footage.
const prodFootState = { id: null };

// The folder on dropbox.com (the app's paths start at the team's root, as the website's do)
const prodDropboxUrl = (path) => `https://www.dropbox.com/home${String(path || '').split('/').map(encodeURIComponent).join('/')}`;
const prodSize = (bytes) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : bytes >= 1e6 ? `${Math.round(bytes / 1e6)} MB` : `${Math.max(1, Math.round((bytes || 0) / 1e3))} KB`);

function prodFootagePopHtml(r) {
  const f = r.footage;
  const d = prodData();
  const ff = (d && d.footage) || {};
  const list = (items, cls) => `<ul class="cpd-fp-list${cls ? ` ${cls}` : ''}">${items.join('')}</ul>`;
  const clips = (f.clip_list || []).map((c) => `<li><span class="cpd-fp-name" title="${prodAttr(c.name)}">${escapeHtml(c.name)}</span><span class="cpd-fp-size">${prodSize(c.size)}</span></li>`);
  const unusable = (f.unusable_list || []).map((c) => `<li><span class="cpd-fp-name" title="${prodAttr(c.name)}">${escapeHtml(c.name)}</span><span class="cpd-fp-why">${escapeHtml(c.why)}</span></li>`);
  const songs = (f.song_names || []).map((n) => `<li><span class="cpd-fp-name" title="${prodAttr(n)}">${escapeHtml(n)}</span></li>`);
  const more = (shown, all) => (all > shown ? `<p class="cpd-fp-more">and ${all - shown} more</p>` : '');
  const status = { found: ['green', 'Footage found'], incomplete: ['amber', 'Incomplete'], missing: ['red', 'Footage missing'], checking: ['', 'Checking…'] }[f.status] || ['', 'Not known'];
  const needs = [];
  if (f.status === 'missing') needs.push("No usable videos in this folder yet. Add the concept's clips here (MP4, MOV or M4V, over 200 KB each).");
  if (f.unusable) needs.push(`${prodPlural(f.unusable, 'file')} in the folder can't be used yet (listed under Not used, with why).`);
  if (ff.error) needs.push(`Dropbox had a problem on the last look (${ff.error}), so this is what it found before.`);
  return `<div class="cpd-fp-head"><span class="cpd-foot ${status[0]}"><span class="cpd-dot" aria-hidden="true"></span></span><b>${escapeHtml(r.s.concept_name)}</b><span class="cpd-fp-state ${status[0]}">${status[1]}</span>
      <button type="button" class="cpd-fp-x" onclick="prodFootageClose()" aria-label="Close">&times;</button></div>
    <div class="cpd-fp-sec"><span class="cpd-fp-label">Dropbox folder</span><span class="cpd-fp-path" title="${prodAttr(f.path)}">AI ADS BUILDER › ${escapeHtml(f.label || '')}</span></div>
    ${needs.length ? `<div class="cpd-fp-sec cpd-fp-needs">${needs.map((n) => `<p>${escapeHtml(n)}</p>`).join('')}</div>` : ''}
    <div class="cpd-fp-sec"><span class="cpd-fp-label">${prodPlural(f.videos || 0, 'clip')} detected</span>${clips.length ? list(clips) + more(clips.length, f.videos || 0) : '<p class="cpd-fp-empty">None</p>'}</div>
    ${unusable.length ? `<div class="cpd-fp-sec"><span class="cpd-fp-label">Not used (${f.unusable})</span>${list(unusable, 'warn')}${more(unusable.length, f.unusable)}</div>` : ''}
    ${songs.length ? `<div class="cpd-fp-sec"><span class="cpd-fp-label">${prodPlural(songs.length, 'song')} for the edits</span>${list(songs)}</div>` : ''}
    <div class="cpd-fp-foot"><span class="cpd-fp-when">${prodState.syncing || ff.syncing ? 'Checking Dropbox…' : ff.checked_at ? `Checked ${escapeHtml(aibAgo(ff.checked_at))}` : ''}</span>
      <button type="button" class="cpd-sync-btn" onclick="prodFootageRefresh()"${prodState.syncing ? ' disabled' : ''}>${PROD_SYNC_SVG}<span>Refresh Footage</span></button>
      <button type="button" class="cpd-sync-btn" onclick="prodCopyPath(${prodAttr(JSON.stringify(f.path))})" title="Copy the folder path">Copy path</button>
      <a class="btn btn-primary btn-sm cpd-fp-open" href="${prodAttr(prodDropboxUrl(f.path))}" target="_blank" rel="noopener">Open in Dropbox</a></div>`;
}

function prodFootagePop(assetId, btn) {
  const pop = document.getElementById('cpd-foot-pop') || Object.assign(document.body.appendChild(document.createElement('div')), { id: 'cpd-foot-pop' });
  if (prodFootState.id === assetId && !pop.hidden) { prodFootageClose(); return; }
  const r = prodRows().find((x) => x.id === assetId);
  if (!r || !r.footage.path) return;
  prodFootState.id = assetId;
  pop.className = 'cpd-foot-pop';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', `Footage for ${r.s.concept_name}`);
  pop.innerHTML = prodFootagePopHtml(r);
  pop.hidden = false;
  prodFootagePlace(btn);
}

// under the status (above it when there's no room below), kept on screen
function prodFootagePlace(btn) {
  const pop = document.getElementById('cpd-foot-pop');
  if (!pop || pop.hidden || !btn) return;
  const b = btn.getBoundingClientRect();
  const w = pop.offsetWidth;
  const h = pop.offsetHeight;
  const left = Math.max(8, Math.min(b.left, window.innerWidth - w - 8));
  const below = b.bottom + 6 + h <= window.innerHeight - 8 || b.top - 6 - h < 8;
  pop.style.left = `${left + window.scrollX}px`;
  pop.style.top = `${(below ? b.bottom + 6 : b.top - 6 - h) + window.scrollY}px`;
}

function prodFootageClose() {
  const pop = document.getElementById('cpd-foot-pop');
  if (pop) pop.hidden = true;
  prodFootState.id = null;
}

// redrawn with the newest listing (after Refresh Footage, or the page's own refresh), where it is
function prodFootageRedraw() {
  const pop = document.getElementById('cpd-foot-pop');
  if (!pop || pop.hidden || !prodFootState.id) return;
  const r = prodRows().find((x) => x.id === prodFootState.id);
  if (!r) { prodFootageClose(); return; } // the concept isn't on the list any more
  if (!r.footage.path) return; // the page is fetching again: what's shown stays until it's back
  const html = prodFootagePopHtml(r);
  if (pop._prodHtml !== html) { pop.innerHTML = html; pop._prodHtml = html; }
}

async function prodFootageRefresh() {
  const p = prodSync(true);
  prodFootageRedraw();
  await p;
  prodFootageRedraw();
}

// Looks in Dropbox for the drop's footage when what the page has is more than a few minutes old (force: Sync now).
async function prodSync(force) {
  const d = prodData();
  if (!d || !d.dropbox || !d.dropbox.connected || !d.dropbox.base_path || prodState.syncing) return;
  const f = d.footage || {};
  if (!force && (f.fresh || f.syncing || Date.now() - prodState.syncAt < 60 * 1000)) return;
  prodState.syncing = true;
  prodState.syncAt = Date.now();
  const key = aibpState.key;
  prodRenderSync(d);
  try {
    await api('/ai-cloud/footage-sync', { method: 'POST', body: JSON.stringify({ drop_id: aibpState.dropId, force: !!force }) });
  } catch (err) {
    if (force) toast(`Couldn't look in Dropbox: ${err.message}`, true);
  }
  prodState.syncing = false;
  if (aibpState.key === key) await loadProductAiAds(aibpState.dropId, aibpState.product);
}

// A new product on screen starts with nothing ticked and every concept shown.
function prodReset(key) {
  if (prodState.key === key) return;
  Object.assign(prodState, { key, selected: new Set(), filter: 'all', syncAt: 0, syncing: false, making: false });
  prodFootageClose();
  const sel = document.getElementById('cpd-filter');
  if (sel) sel._prodHtml = '';
}

document.addEventListener('click', (e) => {
  // the footage panel closes on a click outside it (its own status button toggles it)
  const pop = document.getElementById('cpd-foot-pop');
  // (the path as it was clicked: a button inside the panel may have been redrawn by then, e.g. Refresh Footage)
  const path = e.composedPath ? e.composedPath() : [e.target];
  if (pop && !pop.hidden && !path.includes(pop) && !path.some((el) => el.classList && el.classList.contains('cpd-foot-btn'))) prodFootageClose();
  // one ⋯ menu open at a time; a click elsewhere closes it
  document.querySelectorAll('#product-plan-slots .cpd-menu[open]').forEach((m) => { if (!m.contains(e.target)) m.removeAttribute('open'); });
  if (e.target.closest && e.target.closest('#product-plan-slots .cpd-menu .dpv-menu-item')) {
    const m = e.target.closest('.cpd-menu');
    if (m) m.removeAttribute('open');
  }
});

document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { prodFootageClose(); if (prodMake.open && !prodMake.sending) prodMakeClose(); } });
if (typeof window !== 'undefined') window.addEventListener('hashchange', prodFootageClose);
