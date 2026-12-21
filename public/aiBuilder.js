// AI Ads Builder page (v2.0.4) and Make ads on Upcoming Drops product pages (v2.0.7, the cloud ads maker). Uses api(), escapeHtml() and toast() from app.js.
// The Video Engine on a Mac does the work; this page queues jobs, shows the videos and records picks.
// See docs/ai-ads-builder.md.

const aibState = {
  data: null,
  openFolder: null, // folder whose "Make ads" form is open
  concepts: [], // team concepts for that folder, best match first
  showAllConcepts: false,
  conceptFilter: '',
  connectCode: null,
  timer: null,
  showEarlier: new Set(),
};

// For text inside an HTML attribute (escapeHtml leaves quotes alone).
function aibAttr(value) {
  return String(value == null ? '' : value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

const AIB_SOURCE_LABEL = { team_brief: 'Team concept', standard_format: 'AI', new_idea: 'New idea' };

function aibAgo(when) {
  if (!when) return 'never';
  const s = Math.max(0, Math.round((Date.now() - new Date(when).getTime()) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(when).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' });
}

async function loadAiBuilderPage() {
  const root = document.getElementById('aib-root');
  if (!aibState.data) root.innerHTML = '<div class="aib-card aib-muted">Loading…</div>';
  try {
    aibState.data = await api('/ai-builder');
  } catch (err) {
    root.innerHTML = `<div class="aib-card aib-muted">${escapeHtml(err.status === 403 ? "You don't have access to the AI Ads Builder (it's part of Editing)." : err.message)}</div>`;
    return;
  }
  renderAiBuilder();
  aibSchedule();
}

// Refresh while the page is open: quickly while something is being made, slowly otherwise.
function aibSchedule() {
  clearTimeout(aibState.timer);
  const panel = document.getElementById('tab-ai-builder');
  if (!panel || !panel.classList.contains('active')) return;
  const busy = (aibState.data.jobs || []).some((j) => j.status === 'queued' || j.status === 'working');
  aibState.timer = setTimeout(() => {
    // not while the Make ads form is open: a reload would wipe what's being typed
    if (document.getElementById('tab-ai-builder').classList.contains('active') && !document.hidden && !aibState.openFolder) loadAiBuilderPage();
    else aibSchedule();
  }, busy ? 8000 : 30000);
}

function renderAiBuilder() {
  const d = aibState.data;
  const pill = document.getElementById('aib-mac-pill');
  if (d.machine) {
    pill.className = `aib-mac ${d.machine.online ? 'on' : 'off'}`;
    pill.textContent = d.machine.online ? `${d.machine.name} online` : `${d.machine.name} offline`;
    pill.title = d.machine.online ? (d.machine.activity || 'Ready') : `Last seen ${aibAgo(d.machine.last_seen_at)}`;
  } else {
    pill.className = 'aib-mac off';
    pill.textContent = 'No Mac connected';
  }
  document.getElementById('aib-root').innerHTML = [aibMacCard(d), aibFoldersCard(d), aibAdsSection(d)].join('');
}

function aibMacCard(d) {
  if (aibState.connectCode) {
    return `<div class="aib-card aib-connect">
      <h2 class="aib-h2">Connect the Mac</h2>
      <ol class="aib-steps">
        <li>On the Mac, open the <b>Video Engine</b> folder and open <b>pipeline-key.txt</b>.</li>
        <li>Delete what's in it, paste this code and save (Cmd + S):</li>
      </ol>
      <div class="aib-code"><code id="aib-code">${escapeHtml(aibState.connectCode)}</code><button type="button" class="btn btn-ghost btn-sm" onclick="aibCopyCode()">Copy</button></div>
      <p class="aib-muted">This code is shown once. It works like a password, so only paste it into that file. Then double-click <b>7 - AI ads builder</b> on the Mac.</p>
      <button type="button" class="btn btn-primary btn-sm" onclick="aibState.connectCode = null; loadAiBuilderPage();">Done</button>
    </div>`;
  }
  if (!d.machine) {
    return `<div class="aib-card aib-connect">
      <h2 class="aib-h2">Connect the Mac that makes the videos</h2>
      <p class="aib-muted">The videos are made on a Mac with the Video Engine and Dropbox. Connect it once, then everything happens from this page.</p>
      ${d.can_connect ? '<button type="button" class="btn btn-primary btn-sm" onclick="aibConnect()">Connect a Mac</button>' : '<p class="aib-muted">Ask an admin to connect the Mac.</p>'}
    </div>`;
  }
  if (!d.machine.online) {
    return `<div class="aib-banner warn">The Mac is offline (last seen ${escapeHtml(aibAgo(d.machine.last_seen_at))}). Turn it on, then double-click <b>7 - AI ads builder</b> in the Video Engine folder. Jobs you start now will wait for it.</div>`;
  }
  return d.machine.activity ? `<div class="aib-banner">${escapeHtml(d.machine.activity)}</div>` : '';
}

function aibFoldersCard(d) {
  if (!d.machine) return '';
  const rows = d.folders.map((f) => {
    const job = d.jobs.find((j) => j.id === f.job_id);
    let state = '';
    let action = `<button type="button" class="btn btn-primary btn-sm" data-folder="${aibAttr(f.name)}" onclick="aibOpenForm(this.dataset.folder)">Make ads</button>`;
    if (f.status === 'queued') {
      state = '<span class="aib-chip wait">Waiting for the Mac</span>';
      action = `<button type="button" class="btn btn-ghost btn-sm" onclick="aibCancel(${job.id})">Cancel</button>`;
    } else if (f.status === 'working') {
      state = `<span class="aib-chip busy">Making… ${escapeHtml(job.progress || '')}</span>`;
      action = '';
    } else if (f.status === 'done') {
      state = `<span class="aib-chip done">${job.videos.length} ads ready</span>`;
      action = `<button type="button" class="btn btn-ghost btn-sm" data-folder="${aibAttr(f.name)}" onclick="aibOpenForm(this.dataset.folder)">Make again</button>`;
    } else if (f.status === 'failed') {
      state = `<span class="aib-chip fail" title="${aibAttr(job.error || '')}">Didn't work: ${escapeHtml(job.error || 'unknown problem')}</span>`;
    } else if (f.status === 'made_outside_app') {
      state = '<span class="aib-chip">Made before (in Dropbox)</span>';
      action = `<button type="button" class="btn btn-ghost btn-sm" data-folder="${aibAttr(f.name)}" onclick="aibOpenForm(this.dataset.folder)">Make again</button>`;
    }
    const form = aibState.openFolder === f.name ? aibFormHtml(f) : '';
    return `<div class="aib-folder${form ? ' open' : ''}">
      <div class="aib-folder-row">
        <div class="aib-folder-name">${escapeHtml(f.name)}<span class="aib-muted"> · ${f.videos} video${f.videos === 1 ? '' : 's'}</span></div>
        <div class="aib-folder-state">${state}</div>
        <div class="aib-folder-action">${action}</div>
      </div>${form}
    </div>`;
  }).join('');
  return `<div class="aib-card">
    <h2 class="aib-h2">Footage in Dropbox</h2>
    <p class="aib-muted">Folders in <b>WNDRR / AI ADS BUILDER / 1. FOOTAGE IN</b>. Add one folder per product, named after it, with its raw clips inside.</p>
    ${rows || '<div class="aib-empty">No footage folders yet. Make a folder for a product in Dropbox and drop the raw clips in. It shows up here within a minute.</div>'}
  </div>`;
}

function aibFormHtml(folder) {
  const filter = aibState.conceptFilter.trim().toLowerCase();
  let list = aibState.concepts;
  if (filter) list = list.filter((c) => `${c.concept_name} ${c.product_name || ''}`.toLowerCase().includes(filter));
  else if (!aibState.showAllConcepts) list = list.filter((c) => c.score >= 0.5).slice(0, 12);
  const items = list.map((c) => `<label class="aib-concept">
      <input type="checkbox" value="${c.id}" ${c.checked ? 'checked' : ''} onchange="aibToggleConcept(${c.id}, this.checked)">
      <span><b>${escapeHtml(c.concept_name)}</b><span class="aib-muted"> · ${escapeHtml(c.product_name || 'no product')}</span>
      <span class="aib-hooks">${c.hooks.map((h) => `“${escapeHtml(h)}”`).join(' · ')}</span></span>
    </label>`).join('');
  return `<div class="aib-form">
    <div class="aib-form-title">Team concepts to use <span class="aib-muted">(the AI makes these first and uses their hooks word for word)</span></div>
    <input type="search" class="aib-search" placeholder="Search all concepts…" value="${aibAttr(aibState.conceptFilter)}" oninput="aibState.conceptFilter = this.value; aibRerenderForm()">
    <div class="aib-concepts">${items || `<div class="aib-muted">${filter ? 'No concepts match.' : 'No team concepts match this product yet.'}</div>`}</div>
    ${!filter && !aibState.showAllConcepts && aibState.concepts.length ? '<button type="button" class="aib-link" onclick="aibState.showAllConcepts = true; aibRerenderForm()">Show all concepts</button>' : ''}
    <label class="aib-check"><input type="checkbox" id="aib-new-ideas" checked> Let the AI add its own concepts and one new idea</label>
    <label class="aib-notes-label"><span>Notes for the AI <span class="aib-muted">(optional)</span></span>
      <textarea id="aib-notes" rows="2" maxlength="2000" placeholder="e.g. focus on the back print, no model shots"></textarea></label>
    <div class="aib-form-actions">
      <button type="button" class="btn btn-ghost btn-sm" onclick="aibState.openFolder = null; loadAiBuilderPage()">Cancel</button>
      <button type="button" class="btn btn-primary btn-sm" id="aib-start" data-folder="${aibAttr(folder.name)}" onclick="aibStart(this.dataset.folder)">Make ads</button>
    </div>
  </div>`;
}

// Re-render just the open form, keeping what was typed in the notes.
function aibRerenderForm() {
  const notes = document.getElementById('aib-notes');
  const ideas = document.getElementById('aib-new-ideas');
  const kept = { notes: notes ? notes.value : '', ideas: ideas ? ideas.checked : true };
  const search = document.activeElement && document.activeElement.classList.contains('aib-search');
  renderAiBuilder();
  document.getElementById('aib-notes').value = kept.notes;
  document.getElementById('aib-new-ideas').checked = kept.ideas;
  if (search) {
    const el = document.querySelector('.aib-search');
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }
}

async function aibOpenForm(folderName) {
  aibState.openFolder = folderName;
  aibState.showAllConcepts = false;
  aibState.conceptFilter = '';
  aibState.concepts = [];
  renderAiBuilder();
  try {
    const { concepts } = await api(`/ai-builder/concepts?folder=${encodeURIComponent(folderName)}`);
    // Tick the clear matches for this product (at most 3) so the team's hooks are used by default.
    aibState.concepts = concepts.map((c, i) => ({ ...c, checked: c.score >= 0.75 && i < 3 }));
  } catch (err) {
    toast(err.message, true);
  }
  if (aibState.openFolder === folderName) aibRerenderForm();
}

function aibToggleConcept(id, checked) {
  const c = aibState.concepts.find((x) => x.id === id);
  if (c) c.checked = checked;
}

async function aibStart(folderName) {
  const btn = document.getElementById('aib-start');
  btn.disabled = true;
  const folder = aibState.data.folders.find((f) => f.name === folderName);
  try {
    await api('/ai-builder/jobs', {
      method: 'POST',
      body: JSON.stringify({
        folder_name: folderName,
        concept_ids: aibState.concepts.filter((c) => c.checked).map((c) => c.id),
        allow_new_ideas: document.getElementById('aib-new-ideas').checked,
        notes: document.getElementById('aib-notes').value,
        remake: Boolean(folder && folder.status !== 'new'),
      }),
    });
    aibState.openFolder = null;
    toast(aibState.data.machine && aibState.data.machine.online ? 'Started. The Mac is on it.' : 'Queued. It starts when the Mac is back online.');
    loadAiBuilderPage();
  } catch (err) {
    btn.disabled = false;
    toast(err.message, true);
  }
}

async function aibCancel(jobId) {
  try {
    await api(`/ai-builder/jobs/${jobId}/cancel`, { method: 'POST' });
    loadAiBuilderPage();
  } catch (err) {
    toast(err.message, true);
  }
}

function aibAdsSection(d) {
  const withVideos = d.jobs.filter((j) => j.videos.length || j.status === 'working');
  if (!withVideos.length) return '';
  // Newest run per folder first; earlier runs fold away.
  const seen = new Set();
  const latest = [];
  const earlier = [];
  withVideos.forEach((j) => { (seen.has(j.folder_name) ? earlier : latest).push(j); seen.add(j.folder_name); });
  const picked = d.jobs.reduce((n, j) => n + j.videos.filter((v) => v.picked).length, 0);
  return `<div class="aib-ads-head">
      <h2 class="aib-h2">Ads</h2>
      <span class="aib-muted">${picked} picked</span>
    </div>
    <div class="aib-banner">Tick the ads you want. Uploading the picked ads to Meta is the next update. Until then the full-size files are in Dropbox: <b>AI ADS BUILDER / 2. ADS OUT</b>.</div>
    ${latest.map((j) => aibJobHtml(j, earlier.filter((e) => e.folder_name === j.folder_name))).join('')}`;
}

function aibJobHtml(job, earlierRuns) {
  const groups = new Map();
  job.videos.forEach((v) => {
    if (!groups.has(v.concept_name)) groups.set(v.concept_name, []);
    groups.get(v.concept_name).push(v);
  });
  const concepts = (job.result && job.result.concepts) || [];
  const cost = job.result && job.result.ai_cost_usd != null ? ` · AI cost US$${Number(job.result.ai_cost_usd).toFixed(2)}` : '';
  const conceptHtml = [...groups.entries()].map(([name, videos]) => {
    const info = concepts.find((c) => c.name === name) || {};
    const source = videos[0].concept_source;
    return `<div class="aib-concept-block">
      <div class="aib-concept-head">
        <b>${escapeHtml(name || 'Concept')}</b>
        ${source ? `<span class="aib-badge ${aibAttr(source)}">${escapeHtml(AIB_SOURCE_LABEL[source] || source)}</span>` : ''}
        ${videos[0].concept_format ? `<span class="aib-muted">${escapeHtml(videos[0].concept_format)}</span>` : ''}
      </div>
      ${info.why ? `<div class="aib-why">${escapeHtml(info.why)}</div>` : ''}
      <div class="aib-grid">${videos.map(aibTileHtml).join('')}</div>
    </div>`;
  }).join('');
  const working = job.status === 'working' ? `<div class="aib-muted">Still making… ${escapeHtml(job.progress || '')}</div>` : '';
  // A ticked team concept the AI left out (team concepts are T1, T2… in the order they were sent).
  const made = new Set(concepts.map((c) => String(c.team_ref || '').toUpperCase()));
  const notMade = job.status === 'done' && job.result
    ? ((job.brief && job.brief.team_concepts) || []).filter((c, i) => !made.has(`T${i + 1}`)).map((c) => c.concept_name)
    : [];
  const missing = notMade.length
    ? `<div class="aib-banner warn aib-missing">Ticked but not made this time: <b>${notMade.map(escapeHtml).join(', ')}</b>. The AI's notes below say why (usually the footage doesn't have the shots it needs).</div>`
    : '';
  const showEarlier = aibState.showEarlier.has(job.folder_name);
  return `<div class="aib-card aib-job">
    <div class="aib-job-head"><h3 class="aib-h3">${escapeHtml(job.folder_name)}</h3>
      <span class="aib-muted">${escapeHtml(aibAgo(job.finished_at || job.created_at))}${job.requested_by ? ` · by ${escapeHtml(job.requested_by)}` : ''}${cost}</span></div>
    ${working}${missing}${conceptHtml}
    ${earlierRuns.length ? `<button type="button" class="aib-link" data-folder="${aibAttr(job.folder_name)}" onclick="aibToggleEarlier(this.dataset.folder)">${showEarlier ? 'Hide' : 'Show'} earlier runs (${earlierRuns.length})</button>` : ''}
    ${showEarlier ? earlierRuns.map((e) => aibJobHtml(e, [])).join('') : ''}
  </div>`;
}

// v2.1.7: ads hidden with ✕ (kept in Dropbox; "Bring back" undoes it)
const aibShown = (job) => ((job && job.videos) || []).filter((v) => !v.hidden_at);
const aibHidden = (job) => ((job && job.videos) || []).filter((v) => v.hidden_at);

// v2.1.9: every card the same size (a 9:16 picture, the hook, the song); a picked ad has the purple edge and tick,
// one in Meta (or on its way) a green "In Meta" (v2.9.7; "In Meta · paused" before) instead of Pick, so the two never look alike.
const AIB_PLAY_SVG = '<svg viewBox="0 0 24 24" width="10" height="10" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg>';
const AIB_CHECK_SVG = '<svg viewBox="0 0 24 24" width="11" height="11" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const AIB_PLUS_SVG = '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M8 3v10M3 8h10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
const AIB_MUSIC_SVG = '<svg class="ic" aria-hidden="true"><use href="#i-music"></use></svg>';

function aibTileHtml(v) {
  if (v.hidden_at) {
    return `<div class="aib-tile aib-tile-hidden"><div class="aib-muted">Hidden: ${escapeHtml(v.hook || 'ad')}</div><button type="button" class="aib-link" onclick="aibHide(${v.id}, false)">Bring back</button></div>`;
  }
  const sent = aimInMetaOrSending(v);
  const hideBtn = aimInMetaOrSending(v) ? '' : `<button type="button" class="aib-hide" onclick="aibHide(${v.id}, true)" title="Hide this ad (it stays in Dropbox)" aria-label="Hide this ad">✕</button>`;
  const thumb = v.has_thumb ? `<img src="/api/ai-builder/videos/${v.id}/thumb" alt="" loading="lazy">` : '<div class="aib-nothumb"></div>';
  const secs = v.seconds ? `<span class="aib-dur">${Number(v.seconds).toFixed(0)}s</span>` : '';
  const tick = v.picked && !sent ? `<span class="aib-picked-badge" aria-hidden="true">${AIB_CHECK_SVG}</span>` : '';
  return `<div class="aib-tile${sent ? ' in-meta' : v.picked ? ' picked' : ''}">${hideBtn}
    <button type="button" class="aib-thumb" ${v.has_preview ? `onclick="aibPlay(${v.id})"` : 'disabled'} aria-label="Play ${aibAttr(v.hook || 'video')}">${thumb}<span class="aib-play">${AIB_PLAY_SVG}</span>${secs}${tick}</button>
    <div class="aib-tile-body">
      <div class="aib-hook" title="${aibAttr(v.hook || '')}">${escapeHtml(v.hook || '')}</div>
      ${v.song ? `<div class="aib-meta" title="${aibAttr(v.song)}">${AIB_MUSIC_SVG}<span>${escapeHtml(v.song)}</span></div>` : ''}
      <div class="aib-tile-foot">${aimInMetaOrSending(v) ? aimTileChip(v) : `<label class="aib-pick"><input type="checkbox" ${v.picked ? 'checked' : ''} onchange="aibPick(${v.id}, this.checked)"><span>${v.picked ? 'Picked' : 'Pick'}</span></label>${aimTileChip(v)}`}</div>
    </div>
  </div>`;
}

// The videos are shown on the AI Ads Builder page and on Upcoming Drops product pages; redraw whichever is open.
function aibAllVideos() {
  // v2.1.4: and under Overall Drop Creative on the drop page (dropCreatives.js)
  const wholeDrop = typeof dcState !== 'undefined' ? dcState.data : null;
  return [aibState.data, aibpState.data, wholeDrop].filter(Boolean).flatMap((d) => d.jobs.flatMap((j) => j.videos));
}
function aibRedraw() {
  const page = document.getElementById('tab-ai-builder');
  if (aibState.data && page && page.classList.contains('active')) renderAiBuilder();
  if (aibpState.data && aibpVisible()) renderProductAiAds();
  if (typeof dcRedraw === 'function') dcRedraw();
}

function aibToggleEarlier(folder) {
  if (aibState.showEarlier.has(folder)) aibState.showEarlier.delete(folder);
  else aibState.showEarlier.add(folder);
  aibRedraw();
}

async function aibPick(id, picked) {
  try {
    await api(`/ai-builder/videos/${id}`, { method: 'PATCH', body: JSON.stringify({ picked }) });
    aibAllVideos().forEach((v) => { if (v.id === id) { v.picked = picked; if (picked) v.reviewed = true; } }); // v2.8.6: a pick reviews it
  } catch (err) {
    toast(err.message, true);
  }
  aibRedraw();
}

function aibPlay(id) {
  const v = aibAllVideos().find((x) => x.id === id);
  const video = document.getElementById('aib-player-video');
  video.src = `/api/ai-builder/videos/${id}/preview`;
  document.getElementById('aib-player-caption').textContent = v ? `${v.hook || ''}${v.song ? ` · ${v.song}` : ''}` : '';
  document.getElementById('aib-player').hidden = false;
  video.play().catch(() => {});
}

function aibClosePlayer() {
  const video = document.getElementById('aib-player-video');
  video.pause();
  video.removeAttribute('src');
  video.load();
  document.getElementById('aib-player').hidden = true;
}

async function aibConnect() {
  try {
    const { token } = await api('/ai-builder/machines', { method: 'POST', body: JSON.stringify({ name: 'Mac' }) });
    aibState.connectCode = `${window.location.origin}#${token}`;
    renderAiBuilder();
  } catch (err) {
    toast(err.message, true);
  }
}

function aibCopyCode() {
  navigator.clipboard.writeText(aibState.connectCode).then(() => toast('Copied'), () => toast('Select the code and copy it', true));
}

// ---------- Upcoming Drops product page: Make ads on each concept (v2.0.7, the cloud ads maker) ----------
// Each Creative Production row gets "Make ads". The app finds that concept's raw footage in Dropbox, takes
// optional songs and a hook line, and the cloud video maker makes the ad (v2.5.0: always 1),
// saved to Dropbox and shown here to watch and pick.
// The AI Ads section under Creative Production lists the ads per concept. Any laptop works: nothing runs here.

const aibpState = {
  key: null, // drop id | product code on screen
  dropId: null,
  product: null, // { product_code, product_name }
  data: null, // /ai-cloud/product
  timer: null,
  showEarlier: new Set(), // concept ids whose earlier runs are open
  open: new Set(), // v2.1.6: concept ids whose ads dropdown is open under their row
  connect: { url: null }, // Dropbox connect, step 2
  modal: null, // the Make ads panel: { assetId, footage, chosen, songs: [], notes }
  folders: {}, // drop id -> { footage_root, out_root } once its Dropbox folders are made (or 'making')
};

function aibpVisible() {
  const view = document.getElementById('planning-product-view');
  const panel = view && view.closest('.tab-panel');
  return Boolean(view && view.style.display !== 'none' && panel && panel.classList.contains('active'));
}

async function loadProductAiAds(dropId, group) {
  const section = document.getElementById('aibp-section');
  const root = document.getElementById('aibp-root');
  if (!section || !root || !group) return;
  // v2.3.9: AI ads here come with Upcoming Drops; the AI switch in Settings › Users is the sidebar page only
  if (typeof state !== 'undefined' && ['ai-builder', 'drops'].every((k) => (state.restrictedModules || []).includes(k))) { section.hidden = true; return; }
  const key = `${dropId}|${group.product_code}`;
  if (typeof prodReset === 'function') prodReset(key); // v2.6.8: nothing ticked, every concept shown, on a new product
  if (aibpState.key !== key) {
    Object.assign(aibpState, { key, data: null, showEarlier: new Set(), open: new Set(), connect: { url: null } });
    if (typeof awReset === 'function') awReset(); // v2.8.1: the View Ads workspace starts afresh on another product
    root.innerHTML = '';
    document.getElementById('aibp-count').textContent = 'Loading…';
    aicFolderInfo(document.getElementById('aibp-folder'), null);
    aimDockRender();
  }
  // v2.9.8: Refresh (top right) comes back with the same View Edits panels open, and the same ad picked in each (app.js resumeRefreshPlace)
  if (window.aibpResume && window.aibpResume.key === key) {
    const r = window.aibpResume;
    window.aibpResume = null;
    aibpState.open = new Set((Array.isArray(r.open) ? r.open : []).map(Number).filter((n) => Number.isInteger(n) && n > 0));
    if (typeof awResume === 'function') awResume(r.ws);
  }
  aibpState.dropId = dropId;
  aibpState.product = { product_code: group.product_code, product_name: group.product_name };
  let data;
  try {
    data = await api(`/ai-cloud/product?drop_id=${encodeURIComponent(dropId)}&product_code=${encodeURIComponent(group.product_code)}`);
  } catch (err) {
    if (aibpState.key !== key) return;
    section.hidden = err.status === 403; // no Editing module: no AI Ads
    root.innerHTML = '';
    document.getElementById('aibp-count').textContent = err.message;
    aibpFillChips();
    return;
  }
  if (aibpState.key !== key) return; // moved on to another product meanwhile
  section.hidden = false;
  aibpState.data = data;
  renderProductAiAds();
  if (aibpState.modal) aicRenderModal(true);
  aibpSchedule();
  if (data.dropbox.connected && data.dropbox.base_path) aicMakeFolders(dropId);
  // v2.6.8: what the page knows of the drop's footage is more than a few minutes old: look in Dropbox (production.js)
  if (typeof prodSync === 'function' && data.footage && !data.footage.fresh) prodSync(false);
}

// The drop's Dropbox folders (1. FOOTAGE IN and 2. ADS OUT › drop › style › concept), made by the app so the team
// only drops in footage and a song. Quiet: a problem here never gets in the way of the page.
async function aicMakeFolders(dropId) {
  if (aibpState.folders[dropId]) return;
  aibpState.folders[dropId] = 'making';
  try {
    aibpState.folders[dropId] = await api('/ai-cloud/folders', { method: 'POST', body: JSON.stringify({ drop_id: dropId }) });
    if (String(aibpState.dropId) === String(dropId)) renderProductAiAds();
  } catch (err) {
    delete aibpState.folders[dropId]; // try again next time
    console.warn('Could not make the Dropbox folders:', err.message);
  }
}

const aicBusy = (job) => job && (job.status === 'queued' || job.status === 'working');
const aicAssetOf = (job) => Number(job && job.brief && job.brief.team_concepts && job.brief.team_concepts[0] && job.brief.team_concepts[0].creative_asset_id) || null;
const aicJobsFor = (assetId) => ((aibpState.data && aibpState.data.jobs) || []).filter((j) => aicAssetOf(j) === assetId);
const aicConcept = (assetId) => ((aibpState.data && aibpState.data.concepts) || []).find((c) => c.id === assetId) || null;

// Refresh while the page is open: quickly while ads are being made, slowly otherwise.
function aibpSchedule() {
  clearTimeout(aibpState.timer);
  if (!aibpState.data || !aibpVisible()) return;
  const busy = aibpState.data.jobs.some(aicBusy) || aibpState.data.jobs.some((j) => j.videos.some(aimBusyVideo));
  const key = aibpState.key;
  aibpState.timer = setTimeout(() => {
    if (aibpState.key !== key || !aibpVisible()) return;
    if (document.hidden) aibpSchedule();
    else loadProductAiAds(aibpState.dropId, aibpState.product);
  }, busy ? 8000 : 30000);
}

function aicWorkerPill(el, worker) {
  if (!el) return;
  const busy = worker && worker.online && worker.activity && !/^ready/i.test(worker.activity);
  el.className = `aib-mac ${worker && worker.online ? 'on' : 'off'}`;
  el.textContent = !worker || !worker.online ? 'Video maker offline' : busy ? 'Video maker busy' : 'Video maker ready';
  el.title = worker && worker.online ? (worker.activity || 'Ready') : (worker && worker.last_seen_at ? `Last seen ${aibAgo(worker.last_seen_at)}` : 'Not set up yet');
}

// v2.1.9: no AI Ads section under the table any more. Its facts sit in the strip at the top of the Creative Production card
// (ads made / picked / in Meta, the video maker, the drop's Dropbox folder, Send to Meta), and a notice shows above the
// table only when something needs doing (connect Dropbox, video maker offline).
function renderProductAiAds() {
  const d = aibpState.data;
  const root = document.getElementById('aibp-root');
  if (!d || !root) return;
  aicWorkerPill(document.getElementById('aibp-mac'), d.worker);
  const all = aimAllProductVideos(d);
  const made = all.filter((v) => !v.hidden_at).length; // every ad made for this product (earlier batches too), less the ones hidden with ✕
  const picked = all.filter((v) => v.picked && !v.hidden_at && !aimInMetaOrSending(v)).length; // picked and not sent yet
  const inMeta = all.filter((v) => v.meta_status === 'done').length;
  document.getElementById('aibp-count').innerHTML = made
    ? `<b>${made}</b> made<span class="aibp-sep">·</span><b>${picked}</b> picked${inMeta ? `<span class="aibp-sep">·</span><b>${inMeta}</b> in Meta` : ''}`
    : 'None made yet';
  aicFolderInfo(document.getElementById('aibp-folder'), d);
  root.innerHTML = aicNoticesHtml(d);
  aibpFillChips();
  aimDockRender();
}

// Only when something needs doing: an admin connects Dropbox, or the video maker is offline while ads are waiting.
function aicNoticesHtml(d) {
  if (!d.dropbox.connected || !d.dropbox.base_path) return aicConnectHtml(d);
  if (!d.worker.online && d.jobs.some(aicBusy)) return '<div class="aib-banner quiet">The cloud video maker is offline right now. Edits you asked for are made as soon as it\'s back.</div>';
  return '';
}

// Where the drop's footage goes in Dropbox (the full how-to is in the tooltip).
function aicFolderInfo(el, d) {
  if (!el) return;
  const f = d && aibpState.folders[aibpState.dropId];
  if (!d || !d.dropbox.connected || !d.dropbox.base_path || !f || !f.footage_root) { el.innerHTML = ''; el.removeAttribute('title'); return; }
  el.innerHTML = `<svg class="ic" aria-hidden="true"><use href="#i-layers"></use></svg><span class="aibp-folder-path">AI ADS BUILDER › ${escapeHtml(f.footage_root)}</span>`;
  el.title = `Each concept has a folder in Dropbox: AI ADS BUILDER › ${f.footage_root} › style › concept. Put the footage and a song in it, then press Make ads. The ads land in ${f.out_root}.`;
}

function aicRunFolder(job) {
  const r = job.result || {};
  return r.output_folder ? String(r.output_folder).replace(/^.*?AI ADS BUILDER\//i, '').split('/').join(' › ') : '';
}

// ---------- v2.1.6: one concept's ads, in the dropdown under its row (product pages and Overall Drop Creative) ----------
const aicFeedbackDrafts = {}; // job id -> what's typed in its "what to change" box (kept while the page refreshes)

// One batch of ads: when, who, the AI's note, the tiles to watch and pick, and "Pick all".
function aicRunHtml(job, { label = 'Latest ads' } = {}) {
  let state = '';
  if (job.status === 'queued') state = '<span class="aib-chip wait">Waiting for the video maker</span>';
  else if (job.status === 'working') state = `<span class="aib-chip busy">Making… ${escapeHtml(job.progress || '')}</span>`;
  else if (job.status === 'failed') state = `<span class="aib-chip fail" title="${aibAttr(job.error || '')}">Didn't work: ${escapeHtml(job.error || 'unknown problem')}</span>`;
  else if (job.status === 'cancelled') state = '<span class="aib-chip">Stopped</span>';
  const cost = job.result && job.result.ai_cost_usd != null ? ` · AI cost US$${Number(job.result.ai_cost_usd).toFixed(2)}` : '';
  const where = aicRunFolder(job);
  const fb = job.brief && job.brief.cloud && job.brief.cloud.feedback;
  const videos = aibShown(job);
  const hidden = aibHidden(job);
  const canPick = videos.filter((v) => !v.picked && !aimInMetaOrSending(v));
  const pickAll = canPick.length > 1 ? `<button type="button" class="aic-act" onclick="aibPickAll(${job.id})">Pick all ${canPick.length}</button>` : '';
  const unhide = hidden.length ? `<button type="button" class="aic-act aic-unhide" onclick="aibUnhideJob(${job.id})" title="Show the ads hidden with ✕ again">${hidden.length} hidden · Bring back</button>` : '';
  return `<div class="aic-run">
    <div class="aic-run-head"><b>${escapeHtml(label)}</b><span class="aic-run-when">${escapeHtml(aibAgo(job.finished_at || job.created_at))}${job.requested_by ? ` · by ${escapeHtml(job.requested_by)}` : ''}${cost}</span>${state}${unhide || pickAll ? `<span class="aic-run-acts">${unhide}${pickAll}</span>` : ''}</div>
    ${fb && fb.text ? `<div class="aic-run-fb">Made again with your changes: “${escapeHtml(fb.text)}”</div>` : ''}
    ${aicRemadeLine(job)}
    ${job.result && job.result.why && !job.result.remade ? `<div class="aib-why">${escapeHtml(job.result.why)}</div>` : ''}
    ${videos.length ? `<div class="aib-grid">${videos.map(aibTileHtml).join('')}</div>` : ''}
    ${where ? `<div class="aic-from">Saved in Dropbox: <b>${escapeHtml(where)}</b></div>` : ''}
  </div>`;
}

// Edit & regenerate (beside the ads): say what to change and the same footage and songs are made again with that for the AI.
function aicFeedbackHtml(job) {
  if (!job || job.status !== 'done' || !(job.videos || []).length) return '';
  const draft = aicFeedbackDrafts[job.id] || '';
  return `<div class="aic-card aic-fb">
    <label class="aic-card-title" for="aic-fb-${job.id}">Edit &amp; regenerate</label>
    <p class="aic-card-text">Not quite right? Say what to change. The AI starts from this ad, changes what you ask and keeps the rest.</p>
    <div class="aic-compose">
      <textarea id="aic-fb-${job.id}" rows="3" maxlength="1000" placeholder="e.g. Quicker cuts at the start, show the back print more, end on the full outfit" oninput="aicFeedbackDrafts[${job.id}] = this.value">${escapeHtml(draft)}</textarea>
      <div class="aic-compose-bar"><button type="button" class="btn btn-primary btn-sm" onclick="aicRedo(${job.id}, this)">Make again with these changes</button></div>
    </div>
  </div>`;
}

// v2.1.9: Send to Meta beside a product concept's ads (instead of the black bar at the bottom of the screen). One press sends
// every picked ad on the product, from any concept, after the check window (switched on since v2.9.7).
function aicSendHtml(jobs) {
  const d = aibpState.data;
  if (!d) return '';
  const ready = (v) => v.picked && !v.hidden_at && (!v.meta_status || v.meta_status === 'failed');
  const here = jobs.reduce((n, j) => n + (j.videos || []).filter(ready).length, 0);
  const sendable = aimSendable(d).length;
  const elsewhere = Math.max(0, sendable - here);
  const sending = aimAllProductVideos(d).filter(aimBusyVideo).length;
  const inMetaHere = jobs.reduce((n, j) => n + (j.videos || []).filter((v) => v.meta_status === 'done').length, 0);
  const text = sendable
    ? `<b>${here}</b> picked here${elsewhere ? ` and <b>${elsewhere}</b> on other concepts` : ''}. They go together, switched on, and you check everything first.`
    : 'Tick <b>Pick</b> on the ads you want, here or on other concepts. They go to Meta together, switched on.';
  const status = [inMetaHere ? `${inMetaHere} from this concept in Meta` : '', sending ? `${sending} sending now` : ''].filter(Boolean).join(' · ');
  return `<div class="aic-card aic-send">
    <div class="aic-card-title">Send to Meta</div>
    <p class="aic-card-text">${text}</p>
    <div class="aic-send-row">
      <button type="button" class="btn btn-primary btn-sm" onclick="aimOpen()"${sendable ? '' : ' disabled'}>${sendable ? `Send ${sendable} ad${sendable === 1 ? '' : 's'} to Meta` : 'Send to Meta'}</button>
      ${sendable ? '<button type="button" class="aic-act" onclick="aimUnpickAll()">Clear picks</button>' : ''}
    </div>
    ${status ? `<div class="aic-card-status">${status}</div>` : ''}
  </div>`;
}

// The whole panel under a concept: the newest batch, earlier batches behind a toggle, and beside them Edit & regenerate
// (and, on a product, Send to Meta). On a narrow screen the side cards go under the ads.
function aicRunsHtml(jobs, { earlierOpen = false, toggleEarlier = '', send = false } = {}) {
  if (!jobs.length) return '';
  const [latest, ...earlier] = jobs;
  const lastDone = jobs.find((j) => j.status === 'done' && (j.videos || []).length);
  const side = (aicBusy(latest) ? '' : aicFeedbackHtml(lastDone) + aicSongHookHtml(lastDone)) + (send ? aicSendHtml(jobs) : '');
  const earlierHtml = earlier.length
    ? `<div class="aic-earlier"><button type="button" class="aic-act aic-earlier-btn${earlierOpen ? ' open' : ''}" onclick="${toggleEarlier}" aria-expanded="${earlierOpen}">${DPV_CHEVRON}${earlierOpen ? 'Hide' : 'Show'} earlier ads (${earlier.length} batch${earlier.length === 1 ? '' : 'es'})</button>
      ${earlierOpen ? earlier.map((j) => aicRunHtml(j, { label: 'Earlier ads' })).join('') : ''}</div>`
    : '';
  return `<div class="aic-panel${side ? ' has-side' : ''}">
    <div class="aic-main">${aicRunHtml(latest)}${earlierHtml}</div>
    ${side ? `<aside class="aic-side">${side}</aside>` : ''}
  </div>`;
}

function aicToggleEarlier(assetId) {
  if (aibpState.showEarlier.has(assetId)) aibpState.showEarlier.delete(assetId);
  else aibpState.showEarlier.add(assetId);
  aicFillPanels();
}

function aicToggleAds(assetId) {
  if (aibpState.open.has(assetId)) aibpState.open.delete(assetId);
  else aibpState.open.add(assetId);
  aibpFillChips();
}

// A text box, song picker or the like that someone is typing in (not a tick box or a button).
const aicTyping = (el) => Boolean(el) && (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT'
  || (el.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'submit', 'reset', 'file'].includes(String(el.type).toLowerCase())));

// Fills the dropdown under each open concept. One with the cursor in it (someone typing feedback) is left alone until they're done.
function aicFillPanels() {
  document.querySelectorAll('#product-plan-slots .dpv-ads').forEach((panel) => {
    const id = Number(panel.dataset.assetId);
    const jobs = id ? aicJobsFor(id) : [];
    const open = aibpState.open.has(id) && jobs.length > 0;
    if (!open) {
      if (typeof awState !== 'undefined' && awState.playing === id) awStopSong();
      // v2.8.3: closed, so it opens on Latest Edits again (the newest ad, Previous Edits collapsed)
      if (typeof awState !== 'undefined') awState.ws.delete(id);
      panel.hidden = true; panel.innerHTML = ''; return;
    }
    // v2.8.1: the View Ads workspace (adsWorkspace.js): library, preview, Edit & Regenerate, Upload to Meta. It keeps the player and any
    // box being typed in as they are when the ads refresh.
    if (typeof awFill === 'function') { panel.hidden = false; awFill(panel, id); return; }
    // v2.5.6: only a box someone types in counts. A ticked Pick box keeps the focus too, and skipping the redraw for it left Send to
    // Meta greyed out (and the tick saying "Pick") after picking an ad here.
    if (!panel.hidden && panel.contains(document.activeElement) && aicTyping(document.activeElement)) return;
    panel.innerHTML = aicRunsHtml(jobs, { earlierOpen: aibpState.showEarlier.has(id), toggleEarlier: `aicToggleEarlier(${id})`, send: true });
    panel.hidden = false;
  });
}

// "Make again with these changes": same footage and songs, the feedback goes to the AI. Product concepts and Overall Drop Creative alike.
async function aicRedo(jobId, btn) {
  const box = document.getElementById(`aic-fb-${jobId}`);
  const feedback = (box ? box.value : aicFeedbackDrafts[jobId] || '').trim();
  if (!feedback) { toast('Say what to change first.', true); if (box) box.focus(); return; }
  if (btn) btn.disabled = true;
  try {
    await api('/ai-cloud/redo', { method: 'POST', body: JSON.stringify({ job_id: jobId, feedback }) });
    delete aicFeedbackDrafts[jobId];
    toast('Making them again with your changes. They show here when they\'re ready (usually about 10 minutes).');
    if (box) box.blur();
    if (aibpState.data && aibpVisible()) await loadProductAiAds(aibpState.dropId, aibpState.product);
    if (typeof dcState !== 'undefined' && dcState.dropId && typeof dcVisible === 'function' && dcVisible()) await loadDropCreatives(dcState.dropId);
  } catch (err) {
    if (btn) btn.disabled = false;
    toast(err.message, true);
  }
}

// ---------- v2.5.0: Song & hook (WNDRR: "if there is no song and hook initially added, lets also have a spot where you can add it in after the
// video is made") ----------
// Beside the ad: type a hook line and/or upload a song, and that ad is made again with them. An ad made from v2.5.0 keeps the same clips,
// text style and pace (cut to the new song's beat); an older one is planned again from the same footage. POST /api/ai-cloud/remake.
const aicSongHook = {}; // job id -> { videoId, hook (typed, or null = the ad's own), song: { name, path, uploading, error } | null }
const AIC_SONG_FILES = 'audio/*,video/mp4,video/quicktime,.mp3,.m4a,.wav,.aac';

function aicRemadeLine(job) {
  const r = job.brief && job.brief.cloud && job.brief.cloud.remake;
  if (!r) return '';
  const what = [r.new_song ? `your song “${escapeHtml(r.new_song)}”` : '', r.new_hook ? `your hook line “${escapeHtml(r.new_hook)}”` : ''].filter(Boolean).join(' and ');
  // once made, what the video maker did (result.remade: same clips; otherwise it planned again, eg the footage folder had changed)
  const same = job.status === 'done' && job.result ? Boolean(job.result.remade) : r.same_clips;
  return `<div class="aic-run-fb">Made again with ${what || 'your song and hook line'}${same ? ', same clips' : ''}.</div>`;
}

function aicShState(job) {
  const videos = aibShown(job);
  const st = aicSongHook[job.id] || (aicSongHook[job.id] = { videoId: null, hook: null, song: null });
  if (!videos.some((v) => v.id === st.videoId)) st.videoId = videos.length ? videos[0].id : null;
  return { st, videos, video: videos.find((v) => v.id === st.videoId) || null };
}

// Is there something new to make it with? (a song uploaded, or a hook line that's not the ad's own)
function aicShReady(job) {
  const { st, video } = aicShState(job);
  if (!video || (st.song && (st.song.uploading || st.song.error))) return false;
  const typed = String(st.hook == null ? video.hook || '' : st.hook).replace(/\s+/g, ' ').trim();
  return Boolean(st.song && st.song.path) || (Boolean(typed) && typed.toLowerCase() !== String(video.hook || '').replace(/\s+/g, ' ').trim().toLowerCase());
}

function aicSongHookHtml(job) {
  if (!job || job.status !== 'done') return '';
  const { st, videos, video } = aicShState(job);
  if (!video) return '';
  const hook = st.hook == null ? video.hook || '' : st.hook;
  const song = st.song;
  const pickAd = videos.length > 1
    ? `<label class="aic-sh-field"><span>Ad</span><select onchange="aicShPick(${job.id}, Number(this.value))">${videos.map((v, i) => `<option value="${v.id}"${v.id === video.id ? ' selected' : ''}>${i + 1}. ${escapeHtml(String(v.hook || 'No hook line').slice(0, 48))}</option>`).join('')}</select></label>`
    : '';
  const songHtml = song
    ? `<div class="aic-song"><span class="aic-sh-file" title="${aibAttr(song.name)}">${escapeHtml(song.name)}</span>${song.uploading ? ' <span class="aib-muted">Uploading…</span>' : ''}${song.error ? ` <span class="aic-err">${escapeHtml(song.error)}</span>` : ''}${song.uploading ? '' : `<button type="button" class="aib-link aic-x" onclick="aicShSong(${job.id}, null)" aria-label="Remove the song">✕</button>`}</div>`
    : `<div class="aic-sh-song"><span class="aic-sh-now" title="${aibAttr(video.song || '')}">Now: ${escapeHtml(video.song || 'the AI\'s pick')}</span><label class="btn btn-ghost btn-sm aic-upload">Upload song<input type="file" accept="${AIC_SONG_FILES}" hidden onchange="aicShUpload(${job.id}, this.files[0]); this.value = ''"></label></div>`;
  const how = video.has_recipe
    ? 'It\'s made again with the same clips, cut to the beat of the song.'
    : 'It\'s made again from the same footage (it was made before this was added, so the clips may change).';
  return `<div class="aic-card aic-sh">
    <div class="aic-card-title">Song &amp; hook</div>
    <p class="aic-card-text">Add your own song or hook line to this ad. ${how}</p>
    ${pickAd}
    <label class="aic-sh-field"><span>Hook line</span><input type="text" class="aic-sh-hook" maxlength="150" value="${aibAttr(hook)}" placeholder="The words on screen" oninput="aicShHook(${job.id}, this.value)"></label>
    <div class="aic-sh-field"><span>Song</span>${songHtml}</div>
    <div class="aic-compose-bar"><button type="button" class="btn btn-primary btn-sm" id="aic-sh-go-${job.id}" onclick="aicShGo(${job.id}, this)"${aicShReady(job) ? '' : ' disabled'}>Make it with these</button></div>
  </div>`;
}

const aicJobById = (jobId) => {
  const all = [...((aibpState.data && aibpState.data.jobs) || []), ...((typeof dcState !== 'undefined' && dcState.data && dcState.data.jobs) || [])];
  return all.find((j) => j.id === jobId) || null;
};
// redraws whichever page the card is on
function aicShRedraw() {
  if (aibpState.data && aibpVisible()) aicFillPanels();
  if (typeof dcState !== 'undefined' && dcState.data && typeof dcVisible === 'function' && dcVisible()) dcRender();
}
function aicShPick(jobId, videoId) {
  const job = aicJobById(jobId);
  if (!job) return;
  const { st } = aicShState(job);
  Object.assign(st, { videoId, hook: null }); // the hook box shows that ad's hook
  document.activeElement.blur();
  aicShRedraw();
}
// typing: only the button changes (no redraw, so nothing typed is lost)
function aicShHook(jobId, value) {
  const job = aicJobById(jobId);
  if (!job) return;
  aicShState(job).st.hook = value;
  const btn = document.getElementById(`aic-sh-go-${jobId}`);
  if (btn) btn.disabled = !aicShReady(job);
}
function aicShSong(jobId, song) {
  const job = aicJobById(jobId);
  if (!job) return;
  aicShState(job).st.song = song;
  aicShRedraw();
}
function aicShUpload(jobId, file) {
  const job = aicJobById(jobId);
  if (!job || !file) return;
  const maxMb = (aibpState.data && aibpState.data.max_song_mb) || (typeof dcState !== 'undefined' && dcState.data && dcState.data.max_song_mb) || 60;
  const song = { name: file.name, path: null, uploading: true, error: null };
  aicShState(job).st.song = song;
  if (file.size > maxMb * 1024 * 1024) {
    Object.assign(song, { uploading: false, error: `over ${maxMb} MB` });
    aicShRedraw();
    return;
  }
  aicShRedraw();
  fetch(`/api/ai-cloud/music?file_name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file, headers: { 'Content-Type': file.type || 'application/octet-stream' }, credentials: 'same-origin' })
    .then(async (res) => {
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `Upload failed (${res.status})`);
      Object.assign(song, { uploading: false, path: body.path });
    })
    .catch((err) => Object.assign(song, { uploading: false, error: err.message }))
    .finally(() => aicShRedraw());
}
async function aicShGo(jobId, btn) {
  const job = aicJobById(jobId);
  if (!job || !aicShReady(job)) return;
  const { st, video } = aicShState(job);
  if (btn) btn.disabled = true;
  try {
    const hook = st.hook == null ? video.hook || '' : st.hook;
    const newSong = Boolean(st.song && st.song.path);
    const newHook = hook.replace(/\s+/g, ' ').trim().toLowerCase() !== String(video.hook || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const r = await api('/ai-cloud/remake', { method: 'POST', body: JSON.stringify({ video_id: video.id, hook, music_path: newSong ? st.song.path : null }) });
    delete aicSongHook[jobId];
    const what = newSong && newHook ? 'your song and hook line' : newSong ? 'your song' : 'your hook line';
    toast(`Making it again with ${what}. It shows here ${r.same_clips ? 'in a few minutes' : 'when it\'s ready (usually about 10 minutes)'}.`);
    if (document.activeElement) document.activeElement.blur();
    if (aibpState.data && aibpVisible()) await loadProductAiAds(aibpState.dropId, aibpState.product);
    if (typeof dcState !== 'undefined' && dcState.dropId && typeof dcVisible === 'function' && dcVisible()) await loadDropCreatives(dcState.dropId);
  } catch (err) {
    if (btn) btn.disabled = false;
    toast(err.message, true);
  }
}

// ---------- Connecting Dropbox (an admin, once) ----------
function aicConnectHtml(d) {
  if (!d.dropbox.can_connect) {
    return '<div class="aib-card aibp-card"><b>Dropbox isn\'t connected yet.</b><p class="aib-muted">An admin connects it once, here. Then anyone can make ads from any laptop.</p></div>';
  }
  if (d.dropbox.connected && !d.dropbox.base_path) {
    return `<div class="aib-card aibp-card aic-connect">
      <b>Dropbox is connected${d.dropbox.account_name ? ` (${escapeHtml(d.dropbox.account_name)})` : ''}, but I couldn't find the WNDRR folder.</b>
      <p class="aib-muted">Type the path of the folder that has <b>AI ADS BUILDER</b> inside, as Dropbox shows it (for example <code class="aibp-code">/KOH Industries/WNDRR</code>).</p>
      <div class="aic-inline"><input type="text" id="aic-base" class="aic-input" placeholder="/KOH Industries/WNDRR"><button type="button" class="btn btn-primary btn-sm" onclick="aicSetBase()">Save</button></div>
    </div>`;
  }
  if (aibpState.connect.url) {
    return `<div class="aib-card aibp-card aic-connect">
      <b>Connect Dropbox: last step</b>
      <ol class="aib-steps">
        <li>Dropbox opened in a new tab. <a href="${aibAttr(aibpState.connect.url)}" target="_blank" rel="noopener">Open it again</a> if it didn't.</li>
        <li>Press <b>Continue</b>, then <b>Allow</b>.</li>
        <li>Copy the code Dropbox shows and paste it here:</li>
      </ol>
      <div class="aic-inline"><input type="text" id="aic-code" class="aic-input" placeholder="Paste the code" autocomplete="off"><button type="button" class="btn btn-primary btn-sm" id="aic-finish" onclick="aicFinishConnect()">Finish</button>
      <button type="button" class="aib-link" onclick="aibpState.connect.url = null; renderProductAiAds()">Start over</button></div>
    </div>`;
  }
  return `<div class="aib-card aibp-card aic-connect">
    <b>Connect Dropbox (one time)</b>
    <p class="aib-muted">So the app can find the raw footage and save the ads. Takes about 3 minutes.</p>
    <ol class="aib-steps">
      <li>Open <a href="https://www.dropbox.com/developers/apps/create" target="_blank" rel="noopener">dropbox.com/developers/apps/create</a> (signed in as the WNDRR Dropbox).</li>
      <li>Choose <b>Scoped access</b>, then <b>Full Dropbox</b>, name it <b>WNDRR Ads Maker</b>, and press <b>Create app</b>.</li>
      <li>Open the <b>Permissions</b> tab, tick <b>files.metadata.read</b>, <b>files.content.read</b> and <b>files.content.write</b>, and press <b>Submit</b>.</li>
      <li>Back on the <b>Settings</b> tab, copy the <b>App key</b> and paste it here:</li>
    </ol>
    <div class="aic-inline"><input type="text" id="aic-app-key" class="aic-input" placeholder="App key" autocomplete="off"><button type="button" class="btn btn-primary btn-sm" onclick="aicStartConnect()">Connect Dropbox</button></div>
  </div>`;
}

async function aicStartConnect() {
  const key = document.getElementById('aic-app-key').value.trim();
  if (!key) { toast('Paste the App key first', true); return; }
  try {
    const { url } = await api('/ai-cloud/dropbox/start', { method: 'POST', body: JSON.stringify({ app_key: key }) });
    aibpState.connect.url = url;
    window.open(url, '_blank', 'noopener');
    renderProductAiAds();
  } catch (err) {
    toast(err.message, true);
  }
}

async function aicFinishConnect() {
  const code = document.getElementById('aic-code').value.trim();
  if (!code) { toast('Paste the code from Dropbox first', true); return; }
  const btn = document.getElementById('aic-finish');
  btn.disabled = true;
  try {
    const status = await api('/ai-cloud/dropbox/finish', { method: 'POST', body: JSON.stringify({ code }) });
    aibpState.connect.url = null;
    toast(status.base_path ? 'Dropbox connected' : 'Dropbox connected. One more thing: the WNDRR folder.');
    loadProductAiAds(aibpState.dropId, aibpState.product);
  } catch (err) {
    btn.disabled = false;
    toast(err.message, true);
  }
}

async function aicSetBase() {
  try {
    await api('/ai-cloud/dropbox/base', { method: 'POST', body: JSON.stringify({ base_path: document.getElementById('aic-base').value.trim() }) });
    toast('Saved');
    loadProductAiAds(aibpState.dropId, aibpState.product);
  } catch (err) {
    toast(err.message, true);
  }
}

// ---------- Make ads: the panel for one concept ----------
async function aicOpen(assetId) {
  const concept = aicConcept(assetId);
  if (!concept) return;
  aibpState.modal = { assetId, footage: null, footageError: null, loading: false, chosen: null, songs: [], notes: '', hook: '' };
  aicRenderModal();
  openModal('aic-modal');
}

function aicClose() {
  closeModal('aic-modal');
  aibpState.modal = null;
}

// v2.6.8: full: also search RAW FOOTAGE's recent weeks (the slow part). Without it, when the product page already knows the concept's own
// folder has footage, only that folder is looked at, so the window is ready straight away; "Use a different folder" does the full search.
async function aicLoadFootage(refresh, full) {
  const m = aibpState.modal;
  if (!m) return;
  const concept = aicConcept(m.assetId);
  const known = aibpState.data && aibpState.data.footage && aibpState.data.footage.concepts && aibpState.data.footage.concepts[m.assetId];
  const quick = !full && !refresh && known && known.videos > 0;
  const before = m.footage; // the concept's own folder, kept if the wider search doesn't work
  m.footage = null;
  m.footageError = null;
  m.loading = true;
  aicRenderModal();
  try {
    const q = `drop_id=${encodeURIComponent(aibpState.dropId)}&product_code=${encodeURIComponent(aibpState.product.product_code)}&product_name=${encodeURIComponent(aibpState.product.product_name || '')}&concept_name=${encodeURIComponent(concept.concept_name)}${refresh ? '&refresh=1' : ''}${quick ? '&quick=1' : ''}`;
    const data = await api(`/ai-cloud/footage?${q}`);
    if (aibpState.modal !== m) return;
    m.footage = data;
    // the concept's own folder once it has footage; else the last folder this concept used, if it's still there;
    // else the suggestion. A folder someone picked by hand in this window stays picked.
    const own = data.folders.find((f) => f.concept_folder);
    const last = aicJobsFor(m.assetId).map((j) => j.brief && j.brief.cloud && j.brief.cloud.footage_path).find((p) => p && data.folders.some((f) => f.path === p));
    if (!m.handPicked || !data.folders.some((f) => f.path === m.chosen)) m.chosen = (own && own.path) || last || data.suggested || null;
  } catch (err) {
    if (aibpState.modal !== m) return;
    if (full && before && before.quick) { m.footage = before; toast(err.message, true); } // v2.6.8: the concept's own folder still works
    else m.footageError = err.message;
  }
  m.loading = false;
  aicRenderModal();
}

// light: a data refresh while the panel is open (only the job status part changes; nothing typed is lost)
function aicRenderModal(light) {
  const m = aibpState.modal;
  const body = document.getElementById('aic-modal-body');
  if (!m || !body) return;
  const concept = aicConcept(m.assetId);
  if (!concept) { aicClose(); return; }
  document.getElementById('aic-modal-title').textContent = `Make edits · ${concept.concept_name}`;
  const job = aicJobsFor(m.assetId)[0];
  // a refresh only redraws when the job changed state or is in progress (never under someone choosing a song)
  if (light && !document.getElementById('aic-status') && !aicBusy(job)) return;
  const notes = document.getElementById('aic-notes');
  if (notes) m.notes = notes.value;
  const hook = document.getElementById('aic-hook');
  if (hook) m.hook = hook.value;
  body.innerHTML = aicModalHtml(m, concept, job);
  const dbxReady = aibpState.data.dropbox.connected && aibpState.data.dropbox.base_path;
  if (!aicBusy(job) && dbxReady && !m.footage && !m.footageError && !m.loading) aicLoadFootage(false);
}

function aicModalHtml(m, concept, job) {
  const d = aibpState.data;
  const product = escapeHtml(aibpState.product.product_name || aibpState.product.product_code);
  if (aicBusy(job)) {
    return `<div id="aic-status" data-busy="1" class="aic-status">
      <div class="aic-product">${product}</div>
      <div class="aic-big">${job.status === 'queued' ? '⏳ Waiting for the video maker…' : '🎬 Making your edits…'}</div>
      <div class="aib-muted">${escapeHtml(job.progress || '')}</div>
      ${!d.worker.online ? '<div class="aib-banner quiet">The cloud video maker is offline right now. These are made as soon as it\'s back.</div>' : ''}
      <p class="aib-muted">Usually about 10 minutes. You can close this: the edits appear under this concept.</p>
      <div class="aib-form-actions">
        ${job.status === 'queued' ? `<button type="button" class="btn btn-ghost btn-sm" onclick="aicCancel(${job.id})">Cancel</button>` : ''}
        <button type="button" class="btn btn-primary btn-sm" onclick="aicClose()">Close</button>
      </div>
    </div>`;
  }
  if (!d.dropbox.connected || !d.dropbox.base_path) {
    return `<div class="aic-product">${product}</div><p>Dropbox needs connecting first (once). ${d.dropbox.can_connect ? 'The steps are in <b>AI Ads</b> under Creative Production.' : 'Ask an admin to connect it.'}</p>
      <div class="aib-form-actions"><button type="button" class="btn btn-primary btn-sm" onclick="aicClose(); document.getElementById('aibp-section').scrollIntoView({ behavior: 'smooth' })">OK</button></div>`;
  }
  const done = job && job.status === 'done' && job.videos.length
    ? `<div class="aib-banner">Made ${job.videos.length} edit${job.videos.length === 1 ? '' : 's'} ${escapeHtml(aibAgo(job.finished_at))}. Making again keeps those and adds the new ones.</div>` : '';
  const failed = job && job.status === 'failed' ? `<div class="aib-banner warn">Last try didn't work: ${escapeHtml(job.error || 'unknown problem')}</div>` : '';
  const hooks = concept.hooks.length
    ? 'Left empty, it uses the first hook written for this concept, word for word.'
    : 'Left empty, the AI writes it.';
  const uploading = m.songs.some((s) => s.uploading);
  const ready = m.chosen && !uploading;
  const beside = aicBesideSongs(m);
  const songNote = m.songs.length || beside.length
    ? ''
    : `<div class="aib-muted">No song? It uses one from older ${escapeHtml(concept.concept_name)} ads. You can add yours after.</div>`;
  const count = { songs: aicSongCount(m), hook: m.hook };
  return `<div class="aic-product">${product}</div>
    ${failed}${done}
    <div class="aic-step"><div class="aic-num">1</div><div class="aic-step-body">
      <div class="aic-step-title">Footage</div>${aicFootageHtml(m)}
    </div></div>
    <div class="aic-step"><div class="aic-num">2</div><div class="aic-step-body">
      <div class="aic-step-title">Music <span class="aib-muted">(optional)</span></div>
      ${beside.map((s) => `<div class="aic-song">🎵 ${escapeHtml(s.name)} <span class="aib-muted">· in the folder</span></div>`).join('')}
      ${m.songs.map((s, i) => `<div class="aic-song">${s.uploading ? '⏳' : s.error ? '⚠️' : '🎵'} ${escapeHtml(s.name)}${s.error ? ` <span class="aic-err">${escapeHtml(s.error)}</span>` : ''}
        ${s.uploading ? '' : `<button type="button" class="aib-link aic-x" onclick="aicRemoveSong(${i})" aria-label="Remove">✕</button>`}</div>`).join('')}
      ${m.songs.length + beside.length < d.max_songs ? `<label class="btn btn-ghost btn-sm aic-upload">⬆ Upload song${m.songs.length ? ' (another)' : ''}<input type="file" accept="audio/*,video/mp4,video/quicktime,.mp3,.m4a,.wav,.aac" multiple hidden onchange="aicAddSongs(this.files); this.value = ''"></label>` : ''}
      ${songNote}
    </div></div>
    <div class="aic-step"><div class="aic-num">3</div><div class="aic-step-body">
      <div class="aic-step-title">Hook line <span class="aib-muted">(optional)</span></div>
      <input type="text" id="aic-hook" class="aic-hook" maxlength="150" value="${aibAttr(m.hook)}" placeholder="The words on screen, e.g. pov: you found the perfect tee" oninput="aicHookTyped(this.value)">
      <div class="aib-muted">${hooks}</div>
      <textarea id="aic-notes" rows="2" maxlength="2000" class="aic-notes" placeholder="Anything else the AI should know? (optional)">${escapeHtml(m.notes)}</textarea>
    </div></div>
    <div class="aic-count" id="aic-count">${aicCountText(count)}</div>
    <div class="aib-form-actions">
      <button type="button" class="btn btn-ghost btn-sm" onclick="aicClose()">Cancel</button>
      <button type="button" class="btn btn-primary" id="aic-generate" ${ready ? '' : 'disabled'} onclick="aicGenerate()">${aicGenerateLabel(count)}</button>
    </div>
    ${!d.worker.online ? '<div class="aib-muted aic-note">The cloud video maker is offline right now. You can still press Generate: it starts when it\'s back.</div>' : ''}`;
}

// v2.5.0 (WNDRR, 10 Dec 2026: "we only need 1 ad made always"): always 1 ad. With no song or hook line the AI picks them, and Song & hook
// beside the ad adds yours afterwards. The server decides the same way (videosFor in src/lib/aiCloud.js). Overall Drop Creative's window
// uses these too.
function aicAdCount() {
  return 1;
}
function aicCountText({ songs = 0, hook = '' } = {}) {
  const typed = String(hook || '').trim();
  if (!songs && !typed) return 'Makes 1 edit. The AI picks the song and hook line, and you can add yours after.';
  const what = songs && typed ? 'your song and hook line' : songs ? (songs === 1 ? 'your song' : 'your first song') : 'your hook line';
  return `Makes 1 edit with ${what}.`;
}
function aicGenerateLabel() {
  return 'Generate edit';
}
// songs in the concept's own folder (only known for that folder; the server adds any in another folder too)
function aicBesideSongs(m) {
  const cf = m.footage && m.footage.concept_folder;
  return cf && m.chosen === cf.path ? cf.songs : [];
}
function aicSongCount(m) {
  return m.songs.filter((s) => !s.error).length + aicBesideSongs(m).length;
}
// typing a hook line: the count and the button change as you type (no redraw, so nothing typed is lost)
function aicHookTyped(value) {
  const m = aibpState.modal;
  if (!m) return;
  m.hook = value;
  const count = { songs: aicSongCount(m), hook: value };
  const line = document.getElementById('aic-count');
  if (line) line.textContent = aicCountText(count);
  const btn = document.getElementById('aic-generate');
  if (btn) btn.textContent = aicGenerateLabel(count);
}

function aicFootageHtml(m) {
  if (m.footageError) return `<div class="aic-err">${escapeHtml(m.footageError)}</div><button type="button" class="aib-link" onclick="aicLoadFootage(true)">Try again</button>`;
  if (!m.footage) return '<div class="aib-muted">Looking in Dropbox…</div>';
  const { folders, weeks_searched: weeks, concept_folder: cf } = m.footage;
  const chosen = folders.find((f) => f.path === m.chosen);
  const matches = folders.filter((f) => f.product_match && !f.concept_folder);
  const own = folders.find((f) => f.concept_folder);
  const options = (list) => list.map((f) => `<option value="${aibAttr(f.path)}"${f.path === m.chosen ? ' selected' : ''}>${escapeHtml(f.label)} (${f.videos} video${f.videos === 1 ? '' : 's'})</option>`).join('');
  const select = `<select class="aic-select" onchange="aicChoose(this.value)">
      <option value="">${chosen ? 'Use a different folder…' : 'Choose the footage folder…'}</option>
      ${own ? `<optgroup label="This concept's folder">${options([own])}</optgroup>` : ''}
      ${matches.length ? `<optgroup label="This product">${options(matches)}</optgroup>` : ''}
      <optgroup label="Other recent shoots">${options(folders.filter((f) => !f.product_match))}</optgroup>
    </select>`;
  const refresh = '<button type="button" class="aib-link aic-refresh" onclick="aicLoadFootage(true)">Look again</button>';
  // the concept's own folder is still empty: say where it is (the RAW FOOTAGE match below is the fallback)
  const empty = cf && !cf.videos
    ? `<div class="aic-where">Put the footage${cf.songs.length ? '' : ' (and a song)'} in <b>AI ADS BUILDER › ${escapeHtml(cf.label)}</b> <button type="button" class="aib-link" onclick="aicCopyPath(this, ${aibAttr(JSON.stringify(cf.path))})">Copy path</button>, then press Look again.${chosen ? ' Or use this shoot from RAW FOOTAGE:' : ''}</div>`
    : '';
  if (chosen && m.footage.quick) {
    // v2.6.8: only the concept's own folder was looked at (it has footage); the rest of RAW FOOTAGE only when asked for
    return `<div class="aic-found">📁 <b>${escapeHtml(chosen.label)}</b> <span class="aib-muted">· ${chosen.videos} video${chosen.videos === 1 ? '' : 's'}</span></div>
      <div class="aic-inline"><button type="button" class="aib-link" onclick="aicLoadFootage(false, true)">Use a different folder…</button></div>`;
  }
  if (chosen) {
    return `${empty}<div class="aic-found">📁 <b>${escapeHtml(chosen.label)}</b> <span class="aib-muted">· ${chosen.videos} video${chosen.videos === 1 ? '' : 's'}</span></div>
      ${chosen.concept_match === 'no' ? '<div class="aib-muted">This shoot looks like a different concept. Fine if it has the shots you need.</div>' : ''}
      <div class="aic-inline">${select}${refresh}</div>`;
  }
  return `${empty || `<div class="aib-muted">I couldn't find a shoot for this concept and product in the last ${weeks} weeks of <b>RAW FOOTAGE</b>. Pick one, or add it to Dropbox and press Look again.</div>`}
    <div class="aic-inline">${select}${refresh}</div>`;
}

// The full Dropbox path, for pasting into Dropbox's search or Go to folder.
function aicCopyPath(btn, path) {
  navigator.clipboard.writeText(path).then(() => { btn.textContent = 'Copied'; setTimeout(() => { btn.textContent = 'Copy path'; }, 1500); })
    .catch(() => toast(path));
}

function aicChoose(path) {
  if (!path || !aibpState.modal) return;
  aibpState.modal.chosen = path;
  aibpState.modal.handPicked = true;
  aicRenderModal();
}

function aicAddSongs(files) {
  const m = aibpState.modal;
  const d = aibpState.data;
  [...files].slice(0, d.max_songs - m.songs.length).forEach((file) => {
    const song = { name: file.name, path: null, uploading: true, error: null };
    m.songs.push(song);
    if (file.size > d.max_song_mb * 1024 * 1024) {
      Object.assign(song, { uploading: false, error: `over ${d.max_song_mb} MB` });
      return;
    }
    fetch(`/api/ai-cloud/music?file_name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file, headers: { 'Content-Type': file.type || 'application/octet-stream' }, credentials: 'same-origin' })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || `Upload failed (${res.status})`);
        Object.assign(song, { uploading: false, path: body.path });
      })
      .catch((err) => Object.assign(song, { uploading: false, error: err.message }))
      .finally(() => { if (aibpState.modal === m) aicRenderModal(); });
  });
  aicRenderModal();
}

function aicRemoveSong(i) {
  aibpState.modal.songs.splice(i, 1);
  aicRenderModal();
}

async function aicGenerate() {
  const m = aibpState.modal;
  const btn = document.getElementById('aic-generate');
  btn.disabled = true;
  try {
    await api('/ai-cloud/jobs', {
      method: 'POST',
      body: JSON.stringify({
        drop_id: aibpState.dropId,
        product_code: aibpState.product.product_code,
        product_name: aibpState.product.product_name,
        asset_id: m.assetId,
        footage_path: m.chosen,
        music_paths: m.songs.filter((s) => s.path).map((s) => s.path),
        hook: document.getElementById('aic-hook').value,
        notes: document.getElementById('aic-notes').value,
      }),
    });
    toast(aibpState.data.worker.online ? 'Started. Your edits are being made.' : 'Queued. It starts when the video maker is back.');
    await loadProductAiAds(aibpState.dropId, aibpState.product);
    aicRenderModal();
  } catch (err) {
    btn.disabled = false;
    toast(err.message, true);
  }
}

async function aicCancel(jobId) {
  try {
    await api(`/ai-builder/jobs/${jobId}/cancel`, { method: 'POST' });
  } catch (err) {
    toast(err.message, true);
  }
  await loadProductAiAds(aibpState.dropId, aibpState.product);
  aicRenderModal();
}

// On each Creative Production row: Make ads, or what's happening, or how many ads there are (v2.1.6: a toggle for the dropdown under the row).
// v2.1.7 (WNDRR: "i want the drop down to be here"): an arrow before the concept name opens the ads under the row; the name works too.
// Only a concept with ads gets one; the others keep the space (so every name lines up).
function aicSetCaret(row, toggle, open) {
  if (!row) return;
  const caret = row.querySelector('.dpv-caret');
  const name = row.querySelector('.dpv-name');
  if (!caret) return;
  // v2.1.9: one chevron (v2.2.0: points down, up when open; the same on the N ads button and Show earlier ads); the open row is tinted
  row.classList.toggle('dpv-row-open', !!toggle && !!open);
  if (toggle) {
    caret.classList.remove('off');
    caret.classList.toggle('open', !!open);
    caret.removeAttribute('tabindex');
    caret.removeAttribute('aria-hidden');
    caret.title = `${open ? 'Hide' : 'Show'} the AI ads`;
    caret.setAttribute('aria-label', caret.title);
    caret.setAttribute('aria-expanded', String(open));
    caret.setAttribute('onclick', toggle);
    if (name) { name.classList.add('dpv-name-click'); name.setAttribute('onclick', toggle); }
  } else {
    caret.classList.add('off');
    caret.classList.remove('open');
    caret.setAttribute('tabindex', '-1');
    caret.setAttribute('aria-hidden', 'true');
    caret.removeAttribute('onclick');
    if (name) { name.classList.remove('dpv-name-click'); name.removeAttribute('onclick'); }
  }
}

// v2.2.0 (WNDRR: "separate generated ads and ad generation"): two columns on a concept row, the same on a product and on Overall Drop Creative.
// Generated Ads: "N ads" (with how many are picked) that opens the panel under the row, or "No ads yet". v2.2.1 (WNDRR: "we dont need
// the arrow under generated ads since we moved it to the left side"): no chevron in the button, the one before the concept name is it.
function aibGenHtml({ toggle, hasAds = false, open = false, shown = 0, picked = 0 }) {
  if (!hasAds) return '<span class="aib-none">No ads yet</span>';
  return `<button type="button" class="aibp-btn done${open ? ' open' : ''}" onclick="${toggle}" title="${open ? 'Hide' : 'Watch, pick and send'} the ads" aria-expanded="${open}">`
    + `<span>${shown} ad${shown === 1 ? '' : 's'}</span>${picked ? `<span class="aibp-n-picked" title="${picked} picked">${AIB_CHECK_SVG}${picked}</span>` : ''}</button>`;
}
// Action: + Make ads on every concept that can have AI ads, whether or not it has some (another batch; the earlier ones stay, under
// Show earlier ads), or Making ads… while the video maker works on it (opens the window with its progress and Cancel).
function aibMakeHtml({ make, busy = null, makeTitle = 'Make ads for this concept with AI' }) {
  if (busy) return `<button type="button" class="aibp-btn busy" onclick="${make}" title="${aibAttr(busy)}"><span class="aibp-spin" aria-hidden="true"></span>Making ads…</button>`;
  return `<button type="button" class="aibp-btn make" onclick="${make}" title="${aibAttr(makeTitle)}">${AIB_PLUS_SVG}<span>Make ads</span></button>`;
}
// A concept that can't have AI ads (a photo: the video maker only makes videos) keeps a dash in both columns.
const AIB_NO_ADS = (why) => `<span class="pw-slot-control-empty" title="${aibAttr(why)}">&mdash;</span>`;

function aibpFillChips() {
  const d = aibpState.data;
  const onScreen = typeof state !== 'undefined' && state.currentProduct ? `${state.currentDropId}|${state.currentProduct.product_code}` : null;
  document.querySelectorAll('#product-plan-slots .aib-gen-slot').forEach((slot) => {
    const id = Number(slot.dataset.assetId);
    const row = slot.closest('.dpv-row');
    const makeSlot = row ? row.querySelector('.aib-make-slot') : null;
    const fill = (gen, make) => { slot.innerHTML = gen; if (makeSlot) makeSlot.innerHTML = make; };
    const concept = d && aibpState.key === onScreen && id ? aicConcept(id) : null;
    if (!concept) { fill('', ''); aicSetCaret(row, null); return; }
    if (concept.format !== 'video') { const dash = AIB_NO_ADS('A photo concept: AI ads are videos only for now'); fill(dash, dash); aicSetCaret(row, null); return; }
    const jobs = aicJobsFor(id);
    const job = jobs[0];
    const picked = jobs.reduce((n, j) => n + j.videos.filter((v) => v.picked && !v.hidden_at && !aimInMetaOrSending(v)).length, 0);
    const lastWithVideos = jobs.find((j) => j.videos.length);
    const shownCount = lastWithVideos ? aibShown(lastWithVideos).length : 0;
    const open = aibpState.open.has(id);
    const failed = job && job.status === 'failed';
    aicSetCaret(row, lastWithVideos ? `aicToggleAds(${id})` : null, open);
    fill(
      aibGenHtml({ toggle: `aicToggleAds(${id})`, hasAds: !!lastWithVideos, open, shown: shownCount, picked }),
      aibMakeHtml({
        make: `aicOpen(${id})`, busy: aicBusy(job) ? (job.progress || 'Waiting for the video maker') : null,
        makeTitle: failed ? `The last try didn't work: ${job.error || ''}` : lastWithVideos ? 'Make more ads (the ones made already stay)' : 'Make ads for this concept with AI',
      }),
    );
  });
  // v2.6.8: a product's Creative Production rows: Footage, Ads, Meta and ⋯, the summary cards and the bulk actions (production.js)
  if (typeof prodFillRows === 'function') prodFillRows();
  aicFillPanels();
}

// v2.1.7: ✕ hides an ad (and unpicks it); Bring back shows it again. The video itself stays in Dropbox.
async function aibHide(id, hide) {
  try {
    const r = await api(`/ai-builder/videos/${id}`, { method: 'PATCH', body: JSON.stringify({ hidden: hide }) });
    aibAllVideos().forEach((v) => { if (v.id === id) { v.hidden_at = r.hidden_at; v.picked = r.picked; } });
    if (hide) toast('Ad hidden. "Bring back" at the top of the batch shows it again.');
  } catch (err) {
    toast(err.message, true);
  }
  aibRedraw();
}

async function aibUnhideJob(jobId) {
  const job = [aibState.data, aibpState.data, typeof dcState !== 'undefined' ? dcState.data : null].filter(Boolean)
    .flatMap((d) => d.jobs).find((j) => j.id === jobId);
  for (const v of aibHidden(job)) {
    try {
      const r = await api(`/ai-builder/videos/${v.id}`, { method: 'PATCH', body: JSON.stringify({ hidden: false }) });
      aibAllVideos().forEach((x) => { if (x.id === v.id) x.hidden_at = r.hidden_at; });
    } catch (err) {
      toast(err.message, true);
      break;
    }
  }
  aibRedraw();
}

// "Pick all" on a batch: every ad in it that isn't picked or in Meta yet.
async function aibPickAll(jobId) {
  const job = [aibState.data, aibpState.data, typeof dcState !== 'undefined' ? dcState.data : null].filter(Boolean)
    .flatMap((d) => d.jobs).find((j) => j.id === jobId);
  const todo = job ? aibShown(job).filter((v) => !v.picked && !aimInMetaOrSending(v)) : [];
  try {
    for (const v of todo) {
      await api(`/ai-builder/videos/${v.id}`, { method: 'PATCH', body: JSON.stringify({ picked: true }) });
      aibAllVideos().forEach((x) => { if (x.id === v.id) { x.picked = true; x.reviewed = true; } });
    }
  } catch (err) {
    toast(err.message, true);
  }
  aibRedraw();
}

document.getElementById('aib-player-close').addEventListener('click', aibClosePlayer);
document.getElementById('aib-player').addEventListener('click', (e) => { if (e.target.id === 'aib-player') aibClosePlayer(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !document.getElementById('aib-player').hidden) aibClosePlayer(); });

// ---------- v2.0.9: Send picked ads to Meta (ads in the Creative Library: switched on since v2.9.7, paused drafts before) ----------
// The bar in AI Ads opens a preview of every picked ad: its name in the team's Meta template, who's in the video (filled in
// from earlier ads of the same footage, v2.1.3, else typed by a person: red until filled), Product Type, text (shown in full, with "Write new text"), headline, description, link and
// button, all editable, and the Creative Library ad set to put them in (the drop's own one suggested). Confirm queues
// them; the app uploads each video and makes the ad, switched on (v2.9.7), so it runs once Meta has reviewed it if its ad set and the
// campaign are on. Nothing here switches on or off an ad set or campaign already in Meta: the window says when one is off.
// v2.4.6: mode 'upload' = the same window opened from the Meta Upload page (public/metaUpload.js), for videos dragged in there.
const aimState = { mode: 'drop', items: [], data: null, loading: false, error: null, errorCode: null, adset: '', newName: '', sending: false, problems: {} };
const aimBusyVideo = (v) => v.meta_status === 'queued' || v.meta_status === 'working';
const aimInMetaOrSending = (v) => v.meta_status === 'done' || aimBusyVideo(v);
const AIM_STEPS = { upload: 'Sending the video to Meta…', processing: 'Meta is processing the video…', creative: 'Making the ad…', ad: 'Making the ad…' };

function aimAllProductVideos(d) {
  return ((d && d.jobs) || []).flatMap((j) => j.videos);
}
const aimSendable = (d) => aimAllProductVideos(d).filter((v) => v.picked && (!v.meta_status || v.meta_status === 'failed'));

function aimTileChip(v) {
  if (v.meta_status === 'done') {
    const warn = Array.isArray(v.meta_warnings) && v.meta_warnings.length
      ? `<span class="aib-chip wait" title="${aibAttr(v.meta_warnings.join(' '))}">Check in Ads Manager</span>` : '';
    return `<a class="aib-chip done aim-chip" href="https://adsmanager.facebook.com/adsmanager/manage/ads?selected_ad_ids=${encodeURIComponent(v.meta_ad_id || '')}" target="_blank" rel="noopener" title="${aibAttr(`${v.meta_ad_name || ''} · ${v.meta_adset_name || ''}`)}">In Meta</a>${warn}`;
  }
  // v3.0.6: Meta's limit for the ad account is used up; it carries on by itself
  if (v.meta_status === 'queued' && v.meta_step === 'waiting') return `<span class="aib-chip wait aim-chip" title="${aibAttr(v.meta_error || '')}">Waiting for Meta's limit</span>`;
  if (v.meta_status === 'queued') return '<span class="aib-chip wait aim-chip">Waiting to send to Meta</span>';
  if (v.meta_status === 'working') return `<span class="aib-chip busy aim-chip">${escapeHtml(AIM_STEPS[v.meta_step] || 'Sending to Meta…')}</span>`;
  if (v.meta_status === 'failed') return `<span class="aib-chip fail aim-chip" title="${aibAttr(v.meta_error || '')}">Didn't reach Meta: ${escapeHtml(v.meta_error || 'unknown problem')}</span>`;
  return '';
}

// v2.1.9: Send to Meta sits on the right of the strip at the top of the Creative Production card (no more black bar at the
// bottom of the screen) and beside each concept's ads. Pick as many ads as you like, across every concept on the product:
// one press sends them all, switched on, after the check window.
function aimDockRender() {
  const dock = document.getElementById('aim-dock');
  if (!dock) return;
  const d = aibpState.data;
  const sendable = d ? aimSendable(d).length : 0;
  const sending = aimAllProductVideos(d).filter(aimBusyVideo).length;
  if (!sendable && !sending) { dock.hidden = true; dock.innerHTML = ''; return; }
  dock.innerHTML = (sending ? `<span class="aim-dock-status"><span class="aibp-spin" aria-hidden="true"></span>Sending ${sending} to Meta…</span>` : '')
    + (sendable ? `<button type="button" class="aim-dock-clear" onclick="aimUnpickAll()">Clear picks</button>
       <button type="button" class="btn btn-primary btn-sm aim-dock-send" onclick="aimOpen()" title="They go into the Creative Library switched on, and run once Meta has reviewed them. You check everything first.">Send ${sendable} picked ad${sendable === 1 ? '' : 's'} to Meta</button>` : '');
  dock.hidden = false;
}

// "Clear picks": unpicks every picked ad on this product that hasn't gone to Meta.
async function aimUnpickAll() {
  const ids = aimSendable(aibpState.data).map((v) => v.id);
  try {
    for (const id of ids) {
      await api(`/ai-builder/videos/${id}`, { method: 'PATCH', body: JSON.stringify({ picked: false }) });
      aibAllVideos().forEach((v) => { if (v.id === id) v.picked = false; });
    }
  } catch (err) {
    toast(err.message, true);
  }
  aibRedraw();
}

// v2.6.8: only: the picked ads to send (a concept's Upload, or the ticked concepts'); every picked ad on the product when it's left out.
async function aimOpen(only) {
  const ids = aimSendable(aibpState.data).map((v) => v.id).filter((id) => !Array.isArray(only) || only.includes(id));
  if (!ids.length) return;
  Object.assign(aimState, { mode: 'drop', items: [], data: null, loading: true, error: null, errorCode: null, adset: '', newName: '', sending: false, problems: {} });
  aimRender();
  openModal('aim-modal');
  try {
    const data = await api('/ai-meta/preview', {
      method: 'POST',
      body: JSON.stringify({ drop_id: aibpState.dropId, product_code: aibpState.product.product_code, video_ids: ids }),
    });
    aimState.data = data;
    aimState.items = data.items.filter((it) => !it.already).map((it) => ({ ...it }));
    aimState.adset = data.suggested_adset_id || 'new';
    aimState.newName = data.new_adset_name || '';
  } catch (err) {
    aimState.error = err.message;
    aimState.errorCode = err.data && err.data.code;
  }
  aimState.loading = false;
  aimRender();
}

function aimClose() {
  closeModal('aim-modal');
  aimState.data = null;
}

// The batch number the ad names start with: from the chosen ad set's name, or the new one's.
function aimBatch() {
  const d = aimState.data;
  if (!d) return null;
  const name = aimState.adset === 'new' ? aimState.newName : ((d.adsets.find((s) => s.id === aimState.adset) || {}).name || '');
  const m = /#\s*(\d{1,5})/.exec(name);
  return m ? Number(m[1]) : null;
}
function aimWithBatch(name, batch) {
  const s = String(name || '');
  if (!batch) return s;
  return /^#(—|\d+)(?=_|$)/.test(s) ? s.replace(/^#(—|\d+)/, `#${batch}`) : `#${batch}_${s}`;
}

function aimEdit(i, field, value) {
  if (!aimState.items[i]) return;
  aimState.items[i][field] = value;
  delete aimState.problems[aimState.items[i].video_id];
}
function aimChooseAdset(value) {
  aimState.adset = value;
  aimRender();
}
function aimTypeNewName(value) {
  aimState.newName = value;
  const batch = aimBatch();
  document.querySelectorAll('[data-aim-name]').forEach((el) => {
    const i = Number(el.dataset.aimName);
    aimState.items[i].name = aimWithBatch(aimState.items[i].name, batch);
    el.value = aimState.items[i].name;
  });
}
function aimSameTextForAll() {
  const first = aimState.items[0];
  if (!first) return;
  aimState.items.forEach((it) => { it.primary_text = first.primary_text; it.headline = it.headline || first.headline; });
  aimRender();
}

// v2.1.2: the creator and Product Type slots of the ad name follow what's typed ("?" until someone says who's in the video).
function aimNamePart(name, which, value) {
  const s = String(name || '');
  const parts = s.split('_');
  if (parts.length < 11) return s;
  parts[which === 'type' ? 4 : parts.length - 3] = String(value || '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase() || '?';
  return parts.join('_');
}
const aimMissingCreators = () => aimState.items.filter((it) => !String(it.creator || '').trim()).length;
function aimShowName(i) {
  const el = document.querySelector(`[data-aim-name="${i}"]`);
  if (el) el.value = aimState.items[i].name;
}
function aimRefreshSend() {
  const btn = document.getElementById('aim-send');
  const note = document.getElementById('aim-need-note');
  const missing = aimMissingCreators();
  if (btn) btn.disabled = aimState.sending || !aimBatch() || !aimState.items.length || missing > 0;
  if (note) note.textContent = missing ? `Type who's in ${aimState.items.length === 1 ? 'the video' : 'each video'} first (red box).` : '';
}
// Typing who's in one video also fills the other ads made from the same footage that nobody has typed in yet and that
// still say the same thing (so typing once fills them all; one typed in by hand keeps its own name).
function aimSetCreator(i, value) {
  const it = aimState.items[i];
  if (!it) return;
  const same = (o) => String(o.creator || '').trim().toUpperCase();
  const before = same(it);
  it._typed = true;
  const followers = it.footage_group == null ? []
    : aimState.items.map((o, j) => j).filter((j) => j !== i && !aimState.items[j]._typed && aimState.items[j].footage_group === it.footage_group && same(aimState.items[j]) === before);
  [i, ...followers].forEach((j) => {
    const o = aimState.items[j];
    o.creator = value;
    o.creator_from = null;
    o.name = aimNamePart(o.name, 'creator', value);
    delete aimState.problems[o.video_id];
    aimShowName(j);
    const input = document.querySelector(`[data-aim-creator="${j}"]`);
    if (input) {
      if (j !== i) input.value = value;
      input.closest('.aim-label').classList.toggle('need', !String(value).trim());
    }
    const note = document.querySelector(`[data-aim-from="${j}"]`);
    if (note) note.remove();
  });
  aimRefreshSend();
}
function aimSameCreatorForAll() {
  const first = aimState.items[0];
  if (!first || !String(first.creator || '').trim()) { toast("Type who's in the first video, then press this.", true); return; }
  aimState.items.forEach((it, i) => { if (i) { it.creator = first.creator; it.creator_from = null; it.name = aimNamePart(it.name, 'creator', first.creator); } });
  aimRender();
}
function aimSetType(i, value) {
  const it = aimState.items[i];
  if (!it) return;
  it.product_type = value;
  it.name = aimNamePart(it.name, 'type', value);
  aimShowName(i);
}
// The ad text box grows to show all of the text.
function aimFit(el) {
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight + 2}px`;
}

// "Write new text": the app's copy assistant writes three at a time; each press shows the next, then asks for three more
// that differ from every one shown. Undo goes back one.
async function aimWriteCopy(i) {
  const it = aimState.items[i];
  if (!it || it._writing) return;
  it._seen = it._seen || [];
  it._history = it._history || [];
  if (it.primary_text && !it._seen.includes(it.primary_text)) it._seen.push(it.primary_text);
  if (!(it._options && it._options.length)) {
    it._writing = true;
    it._copyError = null;
    aimRender();
    try {
      const r = aimState.mode === 'upload'
        ? await api('/meta-upload/write-copy', { method: 'POST', body: JSON.stringify({ video_id: it.video_id, previous: it._seen.slice(-9) }) })
        : await api('/ai-meta/write-copy', {
          method: 'POST',
          body: JSON.stringify({ drop_id: aibpState.dropId, product_code: aibpState.product.product_code, video_id: it.video_id, previous: it._seen.slice(-9) }),
        });
      it._options = (r.options || []).filter((t) => t && !it._seen.includes(t));
      if (!it._options.length) it._copyError = 'The AI had nothing new this time. Try again.';
    } catch (err) {
      it._copyError = err.message; // v2.1.9: stays under the button (it used to flash by in a 3-second message)
    }
    it._writing = false;
  }
  if (it._options && it._options.length) {
    const text = it._options.shift();
    it._history.push(it.primary_text || '');
    it.primary_text = text;
    it._seen.push(text);
    delete aimState.problems[it.video_id];
  }
  aimRender();
}
function aimUndoCopy(i) {
  const it = aimState.items[i];
  if (!it || !(it._history && it._history.length)) return;
  it.primary_text = it._history.pop();
  aimRender();
}

function aimSetupHtml() {
  return `<div class="aib-banner warn"><b>The app isn't allowed to make ads in Meta yet.</b></div>
    <p class="aib-muted">An admin does this once:</p>
    <ol class="aib-steps">
      <li>In <b>business.facebook.com → Settings → Users → System users</b>, open <b>WNDRR Pipeline</b>.</li>
      <li>Give it the <b>WNDRR ad account</b> (Manage campaigns), the <b>WNDRR Page</b> and the <b>Instagram account</b>.</li>
      <li><b>Generate token</b> for <b>WNDRR Creative App</b>, never expiring, with <code>ads_management</code>, <code>ads_read</code>, <code>business_management</code>, <code>pages_read_engagement</code> and <code>pages_show_list</code>. (<code>ads_management</code> is the one that matters.)</li>
      <li>At <b>developers.facebook.com → My Apps → WNDRR Creative App</b>, switch <b>App Mode</b> to <b>Live</b>. Meta won't make ads for an app in Development mode.</li>
      <li>In <b>Railway → wndrr-ad-pipeline → Variables</b>, add it as <code>META_WRITE_TOKEN</code>. Don't press “Revoke tokens”: the app's current key would stop working.</li>
    </ol>
    <div class="aib-form-actions"><button type="button" class="btn btn-primary btn-sm" onclick="aimClose()">OK</button></div>`;
}

function aimRender() {
  const body = document.getElementById('aim-modal-body');
  if (!body) return;
  const product = aimState.mode === 'upload' ? 'Meta Upload'
    : escapeHtml((aibpState.product && (aibpState.product.product_name || aibpState.product.product_code)) || '');
  if (aimState.loading) { body.innerHTML = `<div class="aic-product">${product}</div><div class="aib-muted">Getting the Creative Library from Meta…</div>`; return; }
  if (aimState.error) {
    body.innerHTML = aimState.errorCode === 'meta_write_not_configured'
      ? aimSetupHtml()
      : `<div class="aib-banner warn">${escapeHtml(aimState.error)}</div><div class="aib-form-actions"><button type="button" class="btn btn-primary btn-sm" onclick="aimClose()">Close</button></div>`;
    return;
  }
  const d = aimState.data;
  if (!d) return;
  const batch = aimBatch();
  aimState.items.forEach((it) => { it.name = aimWithBatch(it.name, batch); });
  const suggested = d.adsets.find((s) => s.id === d.suggested_adset_id);
  const others = d.adsets.filter((s) => s.id !== d.suggested_adset_id);
  const opt = (s, label = '') => `<option value="${aibAttr(s.id)}" ${aimState.adset === s.id ? 'selected' : ''}>${escapeHtml(s.name)}${s.ad_count != null ? ` (${s.ad_count} ads)` : ''}${label}</option>`;
  const already = d.items.filter((it) => it.already).length;
  // v2.9.7: ads go in switched on. They only run if their ad set and the campaign are on too; the app never switches those on.
  // v2.9.9 (WNDRR: "the ad set is to never be switched on, only the ad"): a new ad set goes in switched off, so it says so.
  const chosenSet = aimState.adset && aimState.adset !== 'new' ? d.adsets.find((s) => s.id === aimState.adset) : null;
  const offNote = [
    d.campaign.on === false ? `The campaign <b>${escapeHtml(d.campaign.name)}</b> is switched off in Meta.` : '',
    aimState.adset === 'new' ? 'The new ad set goes in <b>switched off</b>.'
      : chosenSet && chosenSet.on === false ? `The ad set <b>${escapeHtml(chosenSet.name)}</b> is switched off in Meta.` : '',
  ].filter(Boolean);
  const offText = offNote.length ? `${offNote.join(' ')} These ads won't run until someone switches ${offNote.length > 1 ? 'both' : 'it'} on in Ads Manager.` : '';
  // v2.3.8: an ad whose video has a hook starts with the hook, then the product and its colours, then www.wndrr.com.
  const hookAds = (d.hook_copy && d.hook_copy.ads) || 0;
  const allHook = hookAds > 0 && hookAds >= d.items.length;
  const hookNote = !hookAds ? ''
    : `${allHook ? (d.items.length === 1 ? 'The ad text starts with the video\'s hook' : 'Each ad\'s text starts with its video\'s hook') : `${hookAds === 1 ? 'The ad with a hook starts' : 'Ads with a hook start'} with it`}, then the product${d.hook_copy.colours ? ' and its colours' : ''}, then www.wndrr.com. Change anything in the box.${d.hook_copy.colours ? '' : ' The stock system didn\'t give the colours, so add them.'}`;
  const ownNote = allHook ? ''
    : d.copy_source === 'approved' ? `${hookAds ? 'The others use' : 'The ad text is'} this product's approved copy from Ad Setup.`
      : d.copy_source === 'written' ? `${hookAds ? 'The others use' : 'The ad text is'} this product's latest copy from Ad Setup (not approved yet).`
        : d.copy_source === 'creative_library' ? `This product has no ad text in Ad Setup yet, so the ${hookAds ? 'others\' ' : ''}text${d.link_note ? '' : ' and link'} come from its newest Creative Library ad${d.copy_from_ad ? ` (${escapeHtml(d.copy_from_ad)})` : ''}. Check they fit this video.`
          : `This product has no ad text in Ad Setup yet, so write ${hookAds ? 'the others' : 'it'} below.`;
  const copyNote = aimState.mode === 'upload' ? escapeHtml(d.note || '') : [hookNote, ownNote].filter(Boolean).join(' ');
  body.innerHTML = `
    <div class="aic-product">${product}</div>
    <div class="aim-facts">
      <div>Into <b>${escapeHtml(d.campaign.name)}</b>, every ad <b>switched on</b>: it runs once Meta has reviewed it${aimState.adset === 'new' ? ' and the new ad set is switched on' : ''}.</div>
      <div class="aib-muted">From the Page <b>${escapeHtml(d.page.name || d.page.id || '?')}</b>${d.instagram.id ? ` and Instagram <b>${escapeHtml(d.instagram.username ? `@${d.instagram.username}` : d.instagram.id)}</b>` : ' (no Instagram account found: attach it in Ads Manager)'}. Display link <b>${escapeHtml(d.display_link || 'wndrr.com')}</b>. Only <b>Relevant comments</b> on; every other Advantage+ enhancement off.</div>
    </div>
    <label class="aim-label">Ad set
      <select class="aic-input" onchange="aimChooseAdset(this.value)">
        ${suggested ? opt(suggested, ' · suggested for this drop') : ''}
        <option value="new" ${aimState.adset === 'new' ? 'selected' : ''}>➕ New ad set…</option>
        ${others.map((s) => opt(s)).join('')}
      </select>
    </label>
    ${aimState.adset === 'new' ? `<label class="aim-label">New ad set name <span class="aib-muted">(keep the #batch number: every ad name starts with it)</span>
      <input type="text" class="aic-input" value="${aibAttr(aimState.newName)}" oninput="aimTypeNewName(this.value)"></label>` : ''}
    ${offText ? `<div class="aib-banner warn">${offText}</div>` : ''}
    ${batch ? '' : '<div class="aib-banner warn">This ad set has no #batch number in its name, so pick another or add one.</div>'}
    <div class="aib-muted">${copyNote}${d.link_note ? ` Link: ${escapeHtml(d.link_note)}` : ''}${already ? ` ${already} picked ${aimState.mode === 'upload' ? 'video' : 'ad'}${already === 1 ? ' is' : 's are'} already in Meta and left out.` : ''}</div>
    <datalist id="aim-creators">${(d.creators || []).map((c) => `<option value="${aibAttr(c)}">${c === '*' ? 'no one on camera' : ''}</option>`).join('')}</datalist>
    <div class="aim-list">${aimState.items.map(aimItemHtml).join('')}</div>
    <div class="aib-form-actions">
      <span class="aim-need-note" id="aim-need-note"></span>
      <button type="button" class="btn btn-ghost btn-sm" onclick="aimClose()">Cancel</button>
      <button type="button" class="btn btn-primary btn-sm" id="aim-send" onclick="aimSend()">${aimState.sending ? 'Sending…' : `Create ${aimState.items.length} ad${aimState.items.length === 1 ? '' : 's'}, switched on`}</button>
    </div>`;
  body.querySelectorAll('textarea[data-aim-fit]').forEach(aimFit);
  aimRefreshSend();
}

function aimItemHtml(it, i) {
  const d = aimState.data || {};
  const problems = aimState.problems[it.video_id] || [];
  const thumb = it.has_thumb ? `<img src="${aibAttr(it.thumb_url || `/api/ai-builder/videos/${it.video_id}/thumb`)}" alt="" loading="lazy">` : '<div class="aib-nothumb"></div>';
  const upload = aimState.mode === 'upload';
  const many = aimState.items.length > 1;
  const types = d.product_types || [];
  const typeOptions = (it.product_type ? '' : '<option value="" selected>Pick one</option>')
    + (it.product_type && !types.includes(it.product_type) ? [it.product_type, ...types] : types)
      .map((t) => `<option value="${aibAttr(t)}" ${t === it.product_type ? 'selected' : ''}>${escapeHtml(t)}</option>`).join('');
  const ctas = d.cta_options || [{ value: 'SHOP_NOW', label: 'Shop now' }];
  const ctaOptions = ctas.map((c) => `<option value="${aibAttr(c.value)}" ${c.value === (it.cta || 'SHOP_NOW') ? 'selected' : ''}>${escapeHtml(c.label)}</option>`).join('');
  const needCreator = !String(it.creator || '').trim();
  return `<div class="aim-item${problems.length ? ' bad' : ''}">
    <button type="button" class="aim-thumb" onclick="${upload ? 'muPlay' : 'aibPlay'}(${it.video_id})" aria-label="Play">${thumb}<span class="aib-play">▶</span></button>
    <div class="aim-fields">
      ${upload ? `<div class="aim-for"><b>${escapeHtml(it.product_label || '')}</b> <span class="aib-muted">${escapeHtml(it.file_name || '')}</span></div>` : ''}
      <div class="aib-muted">${escapeHtml(it.concept_name || '')}${it.hook ? ` · “${escapeHtml(it.hook)}”` : ''}</div>
      <label class="aim-label">Ad name<input type="text" class="aic-input aim-mono" data-aim-name="${i}" value="${aibAttr(it.name)}" oninput="aimEdit(${i}, 'name', this.value)"></label>
      <div class="aim-row">
        <label class="aim-label${needCreator ? ' need' : ''}">Who's in the video?
          <input type="text" class="aic-input" list="aim-creators" autocomplete="off" placeholder="e.g. MARK, or * if no one" data-aim-creator="${i}" value="${aibAttr(it.creator || '')}" oninput="aimSetCreator(${i}, this.value)"></label>
        <label class="aim-label">Product type<select class="aic-input" onchange="aimSetType(${i}, this.value)">${typeOptions}</select></label>
      </div>
      ${it.creator_from === 'same_footage' ? `<div class="aim-from" data-aim-from="${i}">Filled in from an earlier ad made from the same footage. Change it if someone else is in this one.</div>` : ''}
      ${i === 0 && many ? '<button type="button" class="aib-link aim-left" onclick="aimSameCreatorForAll()">Same person in all the ads</button>' : ''}
      <label class="aim-label">Ad text<textarea class="aic-input aim-text" data-aim-fit rows="3" oninput="aimEdit(${i}, 'primary_text', this.value); aimFit(this)">${escapeHtml(it.primary_text || '')}</textarea></label>
      ${it.text_note ? `<div class="aim-from">${escapeHtml(it.text_note)}</div>` : ''}
      <div class="aim-actions">
        ${d.can_write_copy && it.can_write_copy !== false ? `<button type="button" class="btn btn-ghost btn-sm" onclick="aimWriteCopy(${i})" ${it._writing ? 'disabled' : ''}>${it._writing ? 'Writing…' : '✨ Write new text'}</button>` : ''}
        ${it._history && it._history.length ? `<button type="button" class="aib-link" onclick="aimUndoCopy(${i})">↩ Undo</button>` : ''}
        ${i === 0 && many ? '<button type="button" class="aib-link" onclick="aimSameTextForAll()">Use this text for all the ads</button>' : ''}
      </div>
      ${it._copyError ? `<div class="aim-copy-err" role="alert">New text didn't work: ${escapeHtml(it._copyError)}</div>` : ''}
      <div class="aim-row">
        <label class="aim-label">Headline<input type="text" class="aic-input" value="${aibAttr(it.headline)}" oninput="aimEdit(${i}, 'headline', this.value)"></label>
        <label class="aim-label">Description<input type="text" class="aic-input" value="${aibAttr(it.description || '')}" oninput="aimEdit(${i}, 'description', this.value)"></label>
      </div>
      <div class="aim-row">
        <label class="aim-label aim-grow">Link<input type="url" class="aic-input" value="${aibAttr(it.link)}" placeholder="https://www.wndrr.com/products/…" oninput="aimEdit(${i}, 'link', this.value)"></label>
        <label class="aim-label aim-cta">Button<select class="aic-input" onchange="aimEdit(${i}, 'cta', this.value)">${ctaOptions}</select></label>
      </div>
      ${problems.length ? `<div class="aib-banner warn">${problems.map(escapeHtml).join(' ')}</div>` : ''}
    </div>
  </div>`;
}

async function aimSend() {
  const d = aimState.data;
  if (!d || aimState.sending) return;
  const adset = aimState.adset === 'new' ? { name: aimState.newName } : { id: aimState.adset };
  aimState.sending = true;
  aimState.problems = {};
  aimRender();
  try {
    const ads = aimState.items.map((it) => ({
      video_id: it.video_id, name: it.name, creator: it.creator, product_type: it.product_type,
      primary_text: it.primary_text, headline: it.headline, description: it.description, link: it.link, cta: it.cta,
    }));
    const upload = aimState.mode === 'upload';
    const r = await api(upload ? '/meta-upload/send' : '/ai-meta/send', {
      method: 'POST',
      body: JSON.stringify(upload ? { adset, ads } : { drop_id: aibpState.dropId, product_code: aibpState.product.product_code, adset, ads }),
    });
    toast(`Sending ${r.queued} ad${r.queued === 1 ? '' : 's'} to Meta, into ${r.adset.new ? 'the new ad set ' : ''}“${r.adset.name}”, switched on. Each takes a minute or two, then Meta reviews it.${r.adset.new ? ' The new ad set is switched off: switch it on in Ads Manager when they should run.' : ''}`);
    aimClose();
    if (upload) muLoad();
    else loadProductAiAds(aibpState.dropId, aibpState.product);
  } catch (err) {
    aimState.sending = false;
    const problems = err.data && err.data.problems;
    if (Array.isArray(problems)) {
      problems.forEach((p) => { aimState.problems[p.video_id] = (aimState.problems[p.video_id] || []).concat(p.problems); });
      toast('Some ads need fixing first (marked in red).', true);
    } else {
      toast(err.message, true);
    }
    aimRender();
  }
}
