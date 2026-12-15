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
  const cell = (cls, label, sub, title) => `<span class="cpd-foot ${cls}" title="${prodAttr(title || where)}"><span class="cpd-dot" aria-hidden="true"></span><span class="cpd-foot-text"><b>${label}</b>${sub ? `<small>${sub}</small>` : ''}</span></span>`;
  switch (f.status) {
    case 'not_required': return cell('grey', 'Not required', 'Static', 'A still image: no footage needed');
    case 'found': return cell('green', 'Footage found', prodPlural(r.clips, 'clip'));
    case 'incomplete': return cell('amber', 'Incomplete', `${prodPlural(r.clips, 'clip')} · ${f.unusable} not ready`,
      `${f.unusable} file${f.unusable === 1 ? " isn't" : "s aren't"} ready to use yet (still uploading, or a format the video maker can't read): ${(f.unusable_names || []).join(', ')}. ${where}`);
    case 'missing': return cell('red', 'Footage missing', '0 clips', `Nothing in the concept's folder yet. ${where}`);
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
    const picked = r.picked.length;
    return `<button type="button" class="cpd-ads-btn view${open ? ' open' : ''}" onclick="aicToggleAds(${r.id})" aria-expanded="${open}" title="${open ? 'Hide' : 'Watch, pick and send'} the ads">View Ads (${r.ads})${picked ? `<span class="aibp-n-picked" title="${picked} picked">${AIB_CHECK_SVG}${picked}</span>` : ''}</button>`;
  };
  if (r.busy) {
    const queued = r.busy.status === 'queued';
    const state = `<button type="button" class="cpd-ads-btn ${queued ? 'queued' : 'editing'}" onclick="aicOpen(${r.id})" title="${prodAttr(r.busy.progress || (queued ? 'Waiting for the video maker' : 'Editing'))}">${queued ? '' : '<span class="aibp-spin" aria-hidden="true"></span>'}${queued ? 'Queued' : 'Editing…'}</button>`;
    const progress = !queued && r.busy.progress ? `<small class="cpd-sub" title="${prodAttr(r.busy.progress)}">${escapeHtml(r.busy.progress)}</small>` : '';
    // v2.7.2: new versions being made for a concept with ads already: its ads stay in view beside them
    if (r.hasVideos) {
      const now = queued ? 'New versions queued' : `Making new versions${r.busy.progress ? ` · ${r.busy.progress}` : '…'}`;
      return `<span class="cpd-ads-line">${view()}</span><small class="cpd-sub cpd-new ${queued ? 'queued' : 'editing'}" title="${prodAttr(`${now}. The ${prodPlural(r.ads, 'ad')} made already stay.`)}">${escapeHtml(now)}</small>`;
    }
    return state + progress;
  }
  if (r.hasVideos) {
    const retry = r.failed ? `<button type="button" class="cpd-link-btn fail" onclick="prodRetry(${r.failed.id}, this)" title="${prodAttr(`The last set didn't work: ${r.failed.error || ''}`)}">Last try failed · Retry</button>` : '';
    return `<span class="cpd-ads-line">${view()}${more}</span>${retry}`;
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
  if (r.sending.length) {
    return `<span class="cpd-meta-state sending"><span class="aibp-spin" aria-hidden="true"></span>Uploading ${r.sending.length}…</span>${inMeta ? `<small class="cpd-sub">${inMeta} uploaded</small>` : ''}`;
  }
  const ready = r.picked.length + r.metaFailed.length;
  if (ready) {
    const retry = !r.picked.length;
    const title = retry ? `Didn't reach Meta: ${r.metaFailed.map((v) => v.meta_error).filter(Boolean)[0] || 'try again'}` : 'Upload the picked ads to Meta as paused drafts (you check everything first)';
    return `<button type="button" class="cpd-meta-btn${retry ? ' retry' : ''}" onclick="prodUpload([${r.id}])" title="${prodAttr(title)}">${PROD_META_SVG}${retry ? 'Retry' : `Upload (${ready})`}</button>${inMeta ? `<small class="cpd-sub">${inMeta} uploaded</small>` : ''}`;
  }
  if (inMeta || r.uploadedByHand) {
    const first = r.inMeta.find((v) => v.meta_ad_id);
    const link = first ? `https://adsmanager.facebook.com/adsmanager/manage/ads?selected_ad_ids=${encodeURIComponent(r.inMeta.map((v) => v.meta_ad_id).filter(Boolean).join(','))}` : '';
    const label = `<span class="cpd-tick">${PROD_CHECK_SVG}</span>Uploaded${inMeta ? ` (${inMeta})` : ''}`;
    return link
      ? `<a class="cpd-meta-state done" href="${prodAttr(link)}" target="_blank" rel="noopener" title="In Meta as paused drafts. Opens Ads Manager.">${label}</a>`
      : `<span class="cpd-meta-state done" title="Marked as uploaded to Meta">${label}</span>`;
  }
  const why = r.ads ? 'Pick the ads to upload first (open View Ads and tick Pick)' : 'Make ads first';
  return `<button type="button" class="cpd-meta-btn" disabled title="${prodAttr(why)}">${PROD_META_SVG}Upload</button>`;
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
}

// "1 editing · 2 queued", or "None editing" when the video maker has nothing of this product's
function cpdBusyText(rows) {
  const editing = rows.filter((r) => r.busy && r.busy.status === 'working').length;
  const queued = rows.filter((r) => r.busy && r.busy.status === 'queued').length;
  return [editing ? `${editing} editing` : '', queued ? `${queued} queued` : ''].filter(Boolean).join(' · ') || 'None editing now';
}

function prodRenderCards(rows) {
  const el = document.getElementById('cpd-cards');
  if (!el) return;
  const planned = rows.filter((r) => r.id);
  const video = planned.filter((r) => !r.isStatic);
  const has = !!prodData();
  const cards = [
    { key: 'all', label: 'Concepts Planned', n: planned.length, sub: `${prodPlural(video.length, 'video')} · ${planned.length - video.length} static` },
    { key: 'footage_ready', label: 'Footage Ready', n: has ? video.filter((r) => r.footageReady).length : '–', sub: `of ${prodPlural(video.length, 'video concept')}`, tone: 'green' },
    { key: 'edited', label: 'Edited', n: planned.filter((r) => r.edited).length, sub: has ? cpdBusyText(planned) : '', tone: 'purple' },
    { key: 'uploaded', label: 'Uploaded to Meta', n: planned.filter((r) => r.uploaded).length, sub: `of ${prodPlural(planned.length, 'concept')}`, tone: 'blue' },
  ];
  el.innerHTML = cards.map((c) => {
    const on = prodState.filter === c.key && c.key !== 'all';
    return `<button type="button" class="cpd-card${on ? ' on' : ''}${c.tone ? ` ${c.tone}` : ''}" onclick="prodSetFilter('${c.key}', true)" aria-pressed="${on}" title="${c.key === 'all' ? 'Show every concept' : `Show only: ${c.label}`}">
      <span class="cpd-card-label">${c.label}</span><span class="cpd-card-n">${c.n}</span><span class="cpd-card-sub">${c.sub}</span></button>`;
  }).join('');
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
  const toMake = selected.filter((r) => r.canMake);
  // Upload to Meta: the ticked concepts' picked ads, or every picked ad on the product when none are ticked
  const uploadFrom = selected.length ? selected : rows.filter((r) => r.id);
  const toUpload = uploadFrom.reduce((n, r) => n + r.picked.length + r.metaFailed.length, 0);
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
    readyBtn.textContent = `Select All Ready${ready.length ? ` (${ready.length})` : ''}`;
    readyBtn.title = ready.length ? 'Ticks every concept with footage and no ads yet' : 'No concept has footage and no ads yet';
  }
  const make = document.getElementById('cpd-make');
  if (make) {
    make.disabled = !toMake.length || prodState.making || !d;
    make.textContent = prodState.making ? 'Queuing…' : `Make Edits (${toMake.length})`;
    const more = toMake.filter((r) => r.ads).length;
    make.title = toMake.length ? `Queues ${prodPlural(toMake.length, 'concept')} for the video maker${more ? ` (${more === toMake.length ? 'all' : more} with ads already: they get new versions, and the ads made already stay)` : ''}. You can leave this page.`
      : selected.length ? "None of the ticked concepts can be made now (no footage in Dropbox, or being made)" : 'Tick the concepts to edit, or press Select All Ready';
  }
  const up = document.getElementById('cpd-upload');
  if (up) {
    up.disabled = !toUpload || !d;
    up.innerHTML = `${PROD_META_SVG}Upload to Meta (${toUpload})`;
    up.title = toUpload ? `Opens Send to Meta with ${prodPlural(toUpload, 'picked ad')}${selected.length ? ' from the ticked concepts' : ''}. Paused drafts; you check everything first.`
      : 'Pick ads first (View Ads › Pick)';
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

// Select All Ready: only concepts with footage and no ads yet (never one that has finished edits or is being made)
function prodSelectReady() {
  prodState.selected = new Set(prodRows().filter((r) => r.readyToEdit).map((r) => r.id));
  prodFillRows();
}

function prodClearSelection() {
  prodState.selected.clear();
  prodFillRows();
}

// Make Edits: the ticked concepts that can be made are queued for the cloud video maker, one set each (as Make my ads does). The page
// can be left: the video maker works through them, and each row shows Queued, Editing, View Ads or Retry as it goes.
// v2.7.2: a concept with ads already gets new versions beside them (the same as its + with nothing changed); none are replaced.
async function prodMakeEdits() {
  const rows = prodRows().filter((r) => r.id && prodState.selected.has(r.id) && r.canMake);
  if (!rows.length || prodState.making) return;
  const line = (r) => `• ${r.s.concept_name} (${prodPlural(r.clips, 'clip')})${r.ads ? ` – new versions; ${r.ads === 1 ? 'the ad made already stays' : `the ${r.ads} ads made already stay`}` : ''}`;
  if (!confirm(`Make edits for ${prodPlural(rows.length, 'concept')}?\n\n${rows.map(line).join('\n')}\n\nThey're queued for the video maker. You can leave this page.`)) return;
  prodState.making = true;
  prodFillRows();
  try {
    const out = await api('/ai-cloud/product-make', {
      method: 'POST',
      body: JSON.stringify({ drop_id: aibpState.dropId, product_code: aibpState.product.product_code, asset_ids: rows.map((r) => r.id) }),
    });
    const why = { busy: 'already being made', no_footage: 'no footage in Dropbox', not_on_list: 'not on this list any more' };
    const skipped = out.skipped.map((x) => `${x.concept_name || 'A concept'}: ${x.error || why[x.status] || x.status}`);
    toast(`${out.made.length ? `${prodPlural(out.made.length, 'concept')} queued for editing.` : 'Nothing was queued.'}${skipped.length ? ` Skipped ${skipped.join('; ')}.` : ''}`, !out.made.length);
    out.made.forEach((m) => prodState.selected.delete(m.asset_id));
  } catch (err) {
    toast(err.message, true);
  }
  prodState.making = false;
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
  prodUpload(prodState.selected.size ? [...prodState.selected] : null);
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
  const sel = document.getElementById('cpd-filter');
  if (sel) sel._prodHtml = '';
}

document.addEventListener('click', (e) => {
  // one ⋯ menu open at a time; a click elsewhere closes it
  document.querySelectorAll('#product-plan-slots .cpd-menu[open]').forEach((m) => { if (!m.contains(e.target)) m.removeAttribute('open'); });
  if (e.target.closest && e.target.closest('#product-plan-slots .cpd-menu .dpv-menu-item')) {
    const m = e.target.closest('.cpd-menu');
    if (m) m.removeAttribute('open');
  }
});
