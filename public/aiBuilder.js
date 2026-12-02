// AI Ads Builder page (v2.0.4) and the AI Ads section on Upcoming Drops product pages (v2.0.5). Uses api(), escapeHtml() and toast() from app.js.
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
    <div class="aib-banner">Tick the ads you want. Uploading the picked ads to Meta as paused draft ads is the next update. Until then the full-size files are in Dropbox: <b>AI ADS BUILDER / 2. ADS OUT</b>.</div>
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

function aibTileHtml(v) {
  const thumb = v.has_thumb ? `<img src="/api/ai-builder/videos/${v.id}/thumb" alt="" loading="lazy">` : '<div class="aib-nothumb"></div>';
  return `<div class="aib-tile${v.picked ? ' picked' : ''}">
    <button type="button" class="aib-thumb" ${v.has_preview ? `onclick="aibPlay(${v.id})"` : 'disabled'} aria-label="Play ${aibAttr(v.hook || 'video')}">${thumb}<span class="aib-play">▶</span></button>
    <div class="aib-hook">${escapeHtml(v.hook || '')}</div>
    <div class="aib-muted aib-meta">${escapeHtml(v.song || '')}${v.seconds ? ` · ${Number(v.seconds).toFixed(0)}s` : ''}</div>
    <label class="aib-pick"><input type="checkbox" ${v.picked ? 'checked' : ''} onchange="aibPick(${v.id}, this.checked)"> Pick</label>
  </div>`;
}

// The videos are shown on the AI Ads Builder page and on Upcoming Drops product pages; redraw whichever is open.
function aibAllVideos() {
  return [aibState.data, aibpState.data].filter(Boolean).flatMap((d) => d.jobs.flatMap((j) => j.videos));
}
function aibRedraw() {
  const page = document.getElementById('tab-ai-builder');
  if (aibState.data && page && page.classList.contains('active')) renderAiBuilder();
  if (aibpState.data && aibpVisible()) renderProductAiAds();
}

function aibToggleEarlier(folder) {
  if (aibState.showEarlier.has(folder)) aibState.showEarlier.delete(folder);
  else aibState.showEarlier.add(folder);
  aibRedraw();
}

async function aibPick(id, picked) {
  try {
    await api(`/ai-builder/videos/${id}`, { method: 'PATCH', body: JSON.stringify({ picked }) });
    aibAllVideos().forEach((v) => { if (v.id === id) v.picked = picked; });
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

// ---------- Upcoming Drops product page: the "AI Ads" section (v2.0.5) ----------
// Under Creative Production: the product's Dropbox footage folder, "Make ads with AI" using the concepts above
// (their hooks word for word), and the finished videos to watch and pick. Uses the same jobs as the AI Ads Builder page.

const aibpState = {
  key: null, // drop id | product code on screen
  dropId: null,
  product: null, // { product_code, product_name }
  data: null,
  formOpen: false,
  checked: null, // concept ids ticked in the form
  folder: null, // a folder the person chose instead of the suggested one
  choosingFolder: false,
  timer: null,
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
  const key = `${dropId}|${group.product_code}`;
  if (aibpState.key !== key) {
    Object.assign(aibpState, { key, data: null, formOpen: false, checked: null, folder: null, choosingFolder: false });
    root.innerHTML = '<div class="aib-muted">Loading…</div>';
    document.getElementById('aibp-count').textContent = '';
  }
  aibpState.dropId = dropId;
  aibpState.product = { product_code: group.product_code, product_name: group.product_name };
  let data;
  try {
    data = await api(`/ai-builder/product?drop_id=${encodeURIComponent(dropId)}&product_code=${encodeURIComponent(group.product_code)}&product_name=${encodeURIComponent(group.product_name || '')}`);
  } catch (err) {
    if (aibpState.key !== key) return;
    section.hidden = err.status === 403; // no Editing module: no AI Ads section
    root.innerHTML = `<div class="aib-muted">${escapeHtml(err.message)}</div>`;
    return;
  }
  if (aibpState.key !== key) return; // moved on to another product meanwhile
  section.hidden = false;
  aibpState.data = data;
  renderProductAiAds();
  aibpSchedule();
}

// Refresh while the product page is open: quickly while ads are being made, slowly otherwise (new footage
// folders show up within a minute). Never while the Make ads form is open.
function aibpSchedule() {
  clearTimeout(aibpState.timer);
  if (!aibpState.data || !aibpVisible()) return;
  const busy = aibpState.data.jobs.some((j) => j.status === 'queued' || j.status === 'working');
  const key = aibpState.key;
  aibpState.timer = setTimeout(() => {
    if (aibpState.key !== key || !aibpVisible()) return;
    if (document.hidden || aibpState.formOpen) aibpSchedule();
    else loadProductAiAds(aibpState.dropId, aibpState.product);
  }, busy ? 8000 : 30000);
}

function aibpFolder() {
  const d = aibpState.data;
  const name = aibpState.folder || d.suggested_folder;
  return d.folders.find((f) => f.name === name) || null;
}

// A folder name the Mac accepts, from the product name.
function aibpFolderName() {
  return String((aibpState.product && aibpState.product.product_name) || '').replace(/[\/\\]+/g, ' ').replace(/^\.+/, '').replace(/\s+/g, ' ').trim().toUpperCase();
}

function aibMacPill(el, machine) {
  if (!el) return;
  if (machine) {
    el.className = `aib-mac ${machine.online ? 'on' : 'off'}`;
    el.textContent = machine.online ? `${machine.name} online` : `${machine.name} offline`;
    el.title = machine.online ? (machine.activity || 'Ready') : `Last seen ${aibAgo(machine.last_seen_at)}`;
  } else {
    el.className = 'aib-mac off';
    el.textContent = 'No Mac connected';
    el.title = '';
  }
}

function renderProductAiAds() {
  const d = aibpState.data;
  const root = document.getElementById('aibp-root');
  if (!d || !root) return;
  aibMacPill(document.getElementById('aibp-mac'), d.machine);
  const latestWithVideos = d.jobs.find((j) => j.videos.length);
  const picked = d.jobs.reduce((n, j) => n + j.videos.filter((v) => v.picked).length, 0);
  document.getElementById('aibp-count').textContent = latestWithVideos ? `${latestWithVideos.videos.length} ads · ${picked} picked` : '';
  // keep what was typed in the form across a redraw
  const notes = document.getElementById('aibp-notes');
  const ideas = document.getElementById('aibp-new-ideas');
  const kept = notes ? { notes: notes.value, ideas: ideas.checked } : null;
  root.innerHTML = aibpHtml(d);
  if (kept && document.getElementById('aibp-notes')) {
    document.getElementById('aibp-notes').value = kept.notes;
    document.getElementById('aibp-new-ideas').checked = kept.ideas;
  }
  aibpFillChips();
}

function aibpHtml(d) {
  if (!d.machine) {
    return `<div class="aib-card aibp-card">
      <p class="aib-muted">The Mac that makes the videos isn't connected yet. It's set up once on the AI Ads Builder page.</p>
      <button type="button" class="btn btn-ghost btn-sm" onclick="switchTab('ai-builder')">Open AI Ads Builder</button>
    </div>`;
  }
  const offline = d.machine.online ? '' : `<div class="aib-banner warn">The Mac is offline (last seen ${escapeHtml(aibAgo(d.machine.last_seen_at))}). Ads you ask for now are made when it's back.</div>`;
  const folder = aibpFolder();
  const job = d.jobs[0];
  const busy = job && (job.status === 'queued' || job.status === 'working') && (!folder || job.folder_name === folder.name);
  let footage;
  if (!folder || aibpState.choosingFolder) {
    footage = aibpNoFolderHtml(d, folder);
  } else {
    let chip = '';
    let action = `<button type="button" class="btn btn-primary btn-sm" onclick="aibpOpenForm()">Make ads with AI</button>`;
    const forThisFolder = job && job.folder_name === folder.name ? job : null;
    if (busy && job.status === 'queued') {
      chip = '<span class="aib-chip wait">Waiting for the Mac</span>';
      action = `<button type="button" class="btn btn-ghost btn-sm" onclick="aibpCancel(${job.id})">Cancel</button>`;
    } else if (busy) {
      chip = `<span class="aib-chip busy">Making… ${escapeHtml(job.progress || '')}</span>`;
      action = '';
    } else if (forThisFolder && forThisFolder.status === 'done') {
      chip = `<span class="aib-chip done">${forThisFolder.videos.length} ads ready</span>`;
      action = '<button type="button" class="btn btn-ghost btn-sm" onclick="aibpOpenForm()">Make again</button>';
    } else if (forThisFolder && forThisFolder.status === 'failed') {
      chip = `<span class="aib-chip fail" title="${aibAttr(forThisFolder.error || '')}">Didn't work: ${escapeHtml(forThisFolder.error || 'unknown problem')}</span>`;
    }
    if (aibpState.formOpen) action = '';
    footage = `<div class="aibp-footage">
        <div class="aibp-footage-name"><span class="aib-muted">Footage</span> <b>${escapeHtml(folder.name)}</b><span class="aib-muted"> · ${folder.videos} video${folder.videos === 1 ? '' : 's'}</span>
          ${busy ? '' : '<button type="button" class="aib-link aibp-change" onclick="aibpState.choosingFolder = true; renderProductAiAds()">Change</button>'}</div>
        <div class="aibp-footage-state">${chip}</div>
        <div class="aib-folder-action">${action}</div>
      </div>
      ${aibpState.formOpen ? aibpFormHtml(d, folder) : ''}`;
  }
  const results = latestWithVideosHtml(d);
  return `${offline}<div class="aib-card aibp-card">${footage}</div>${results}`;
}

function aibpNoFolderHtml(d, current) {
  const name = aibpFolderName();
  const others = d.folders;
  const choose = others.length ? `<label class="aibp-choose">${current ? 'Use a different folder:' : 'Already in Dropbox under another name?'}
      <select onchange="aibpChooseFolder(this.value)">
        <option value="">Choose a folder…</option>
        ${others.map((f) => `<option value="${aibAttr(f.name)}"${current && current.name === f.name ? ' selected' : ''}>${escapeHtml(f.name)} (${f.videos} video${f.videos === 1 ? '' : 's'})${f.match ? ' · looks like this product' : ''}</option>`).join('')}
      </select></label>` : '';
  if (current) {
    return `<div class="aibp-nofootage">${choose}
      <button type="button" class="aib-link" onclick="aibpState.choosingFolder = false; renderProductAiAds()">Keep ${escapeHtml(current.name)}</button></div>`;
  }
  return `<div class="aibp-nofootage">
      <b>No footage for this product yet.</b>
      <ol class="aib-steps">
        <li>In Dropbox, open <b>WNDRR › AI ADS BUILDER › 1. FOOTAGE IN</b>.</li>
        <li>Make a folder called <code class="aibp-code">${escapeHtml(name)}</code> <button type="button" class="aib-link aibp-copy" onclick="aibpCopyName()">Copy name</button></li>
        <li>Put the raw clips in. It shows up here within a minute.</li>
      </ol>
      ${choose}
    </div>`;
}

function aibpFormHtml(d, folder) {
  if (!aibpState.checked) {
    // Tick the video concepts that aren't on Meta yet (as many as one run takes).
    aibpState.checked = new Set(d.concepts.filter((c) => c.format === 'video' && c.status !== 'uploaded_live').slice(0, d.max_concepts).map((c) => c.id));
  }
  const items = d.concepts.map((c) => `<label class="aib-concept">
      <input type="checkbox" value="${c.id}" ${aibpState.checked.has(c.id) ? 'checked' : ''} onchange="aibpToggleConcept(${c.id}, this)">
      <span><b>${c.rank}. ${escapeHtml(c.concept_name)}</b>${c.proven ? ' <span class="dpv-proven">PROVEN</span>' : ''}<span class="aib-muted"> · ${escapeHtml(c.format === 'video' ? 'video' : 'photo concept')}${typeof STATUS_LABELS !== 'undefined' && STATUS_LABELS[c.status] ? ` · ${escapeHtml(STATUS_LABELS[c.status])}` : ''}</span>
      <span class="aib-hooks">${c.hooks.length ? c.hooks.map((h) => `“${escapeHtml(h)}”`).join(' · ') : 'No hooks yet: the AI writes them'}</span></span>
    </label>`).join('');
  return `<div class="aib-form aibp-form">
    <div class="aib-form-title">Concepts to make <span class="aib-muted">(from Creative Production above, up to ${d.max_concepts} at a time; their hooks are used word for word)</span></div>
    <div class="aib-concepts">${items || '<div class="aib-muted">This product has no concepts in Creative Production yet, so the AI plans its own.</div>'}</div>
    <label class="aib-check"><input type="checkbox" id="aibp-new-ideas" ${d.concepts.length ? '' : 'checked disabled'}> Let the AI add its own concepts and one new idea</label>
    <label class="aib-notes-label"><span>Notes for the AI <span class="aib-muted">(optional)</span></span>
      <textarea id="aibp-notes" rows="2" maxlength="2000" placeholder="e.g. focus on the camo colourway, no model shots"></textarea></label>
    <div class="aib-form-actions">
      <button type="button" class="btn btn-ghost btn-sm" onclick="aibpState.formOpen = false; renderProductAiAds(); aibpSchedule()">Cancel</button>
      <button type="button" class="btn btn-primary btn-sm" id="aibp-start" data-folder="${aibAttr(folder.name)}" onclick="aibpStart(this.dataset.folder)">Make ads</button>
    </div>
  </div>`;
}

// The newest run with videos (earlier runs fold away), with the usual tiles, player and Pick.
function latestWithVideosHtml(d) {
  const withVideos = d.jobs.filter((j) => j.videos.length);
  if (!withVideos.length) return '';
  const [latest, ...earlier] = withVideos;
  return `<div class="aib-banner aibp-tip">Tick <b>Pick</b> on the ads you want. The full-size files are in Dropbox: <b>AI ADS BUILDER / 2. ADS OUT / ${escapeHtml(latest.folder_name)}</b>.</div>
    ${aibJobHtml(latest, earlier)}`;
}

function aibpOpenForm() {
  aibpState.formOpen = true;
  aibpState.checked = null;
  clearTimeout(aibpState.timer);
  renderProductAiAds();
}

function aibpToggleConcept(id, input) {
  if (input.checked && aibpState.checked.size >= aibpState.data.max_concepts) {
    input.checked = false;
    toast(`Up to ${aibpState.data.max_concepts} concepts at a time. Untick one first.`, true);
    return;
  }
  if (input.checked) aibpState.checked.add(id);
  else aibpState.checked.delete(id);
}

function aibpChooseFolder(name) {
  if (!name) return;
  aibpState.folder = name;
  aibpState.choosingFolder = false;
  renderProductAiAds();
}

function aibpCopyName() {
  navigator.clipboard.writeText(aibpFolderName()).then(() => toast('Folder name copied'), () => toast('Select the name and copy it', true));
}

async function aibpStart(folderName) {
  const btn = document.getElementById('aibp-start');
  btn.disabled = true;
  const d = aibpState.data;
  try {
    await api('/ai-builder/jobs', {
      method: 'POST',
      body: JSON.stringify({
        folder_name: folderName,
        concept_ids: d.concepts.filter((c) => aibpState.checked.has(c.id)).map((c) => c.id),
        allow_new_ideas: document.getElementById('aibp-new-ideas').checked,
        notes: document.getElementById('aibp-notes').value,
        // Always plan from scratch with this product's concepts, never reuse an earlier plan for the folder.
        remake: true,
        drop_id: aibpState.dropId,
        product_code: aibpState.product.product_code,
      }),
    });
    aibpState.formOpen = false;
    aibpState.folder = folderName;
    toast(d.machine && d.machine.online ? 'Started. The Mac is on it.' : 'Queued. It starts when the Mac is back online.');
    loadProductAiAds(aibpState.dropId, aibpState.product);
  } catch (err) {
    btn.disabled = false;
    toast(err.message, true);
  }
}

async function aibpCancel(jobId) {
  try {
    await api(`/ai-builder/jobs/${jobId}/cancel`, { method: 'POST' });
  } catch (err) {
    toast(err.message, true);
  }
  loadProductAiAds(aibpState.dropId, aibpState.product);
}

// On each Creative Production row: how many AI ads that concept has (latest run) and how many are picked.
function aibpFillChips() {
  const d = aibpState.data;
  const onScreen = typeof state !== 'undefined' && state.currentProduct ? `${state.currentDropId}|${state.currentProduct.product_code}` : null;
  document.querySelectorAll('#product-plan-slots .aibp-chip-slot').forEach((slot) => {
    const id = Number(slot.dataset.assetId);
    if (!d || aibpState.key !== onScreen || !id) { slot.innerHTML = ''; return; }
    const latest = d.jobs.find((j) => j.videos.length);
    const made = latest ? latest.videos.filter((v) => v.creative_asset_id === id).length : 0;
    const picked = d.jobs.reduce((n, j) => n + j.videos.filter((v) => v.creative_asset_id === id && v.picked).length, 0);
    slot.innerHTML = made || picked
      ? `<button type="button" class="aibp-chip" onclick="document.getElementById('aibp-section').scrollIntoView({ behavior: 'smooth', block: 'start' })" title="Made with the AI Ads Builder">AI · ${made} ad${made === 1 ? '' : 's'}${picked ? ` · ${picked} picked` : ''}</button>`
      : '';
  });
}

document.getElementById('aib-player-close').addEventListener('click', aibClosePlayer);
document.getElementById('aib-player').addEventListener('click', (e) => { if (e.target.id === 'aib-player') aibClosePlayer(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !document.getElementById('aib-player').hidden) aibClosePlayer(); });
