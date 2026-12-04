// Overall drop creative (v2.1.4) on the Upcoming Drops drop page, under the product cards: ads that use several or
// all of the drop's products together (roll bar talk-through, rug drop with every style, founder video, ladder climb).
// The same table as a product's Creative Production, with the same look (the dpv-* styles): #, Concept, Reference,
// AI Ads, Assigned To, Filmed, Edited, Uploaded to Meta, Action. AI Ads opens the Make ads window: the cloud video
// maker makes 5 ads from the concept's Dropbox folder, shown under the table to watch and pick.
// Uses api(), escapeHtml(), toast(), openModal(), closeModal(), confirmDialog() and dropRosterWith() from app.js, and
// the video tiles/player from aiBuilder.js. See docs/whole-drop-creatives.md.

const dcState = {
  dropId: null,
  data: null,
  adding: false, // the + Add New Concept form is open
  linkFor: null, // the concept whose reference link is being typed
  make: null, // the Make ads window: { id, footage, loading, error, songs, starting }
  adsOpen: null, // the concept whose ads are shown under the table
  showEarlier: new Set(),
  timer: null,
};

// One line, like a product concept's status: ticking a later box also ticks the earlier ones, unticking one clears the later ones.
const DC_STAGES = ['planned', 'filmed', 'edited', 'uploaded'];
const DC_MILESTONES = [
  { key: 'filmed', label: 'Filmed', back: 'planned' },
  { key: 'edited', label: 'Edited', back: 'filmed' },
  { key: 'uploaded', label: 'Uploaded to Meta', back: 'edited' },
];
const dcDone = (stage, key) => DC_STAGES.indexOf(stage) >= DC_STAGES.indexOf(key);
// v2.1.5: a still image (Static) isn't filmed or edited, so it only gets the Uploaded to Meta box, and no AI ads.
const dcIsStatic = (c) => c.format === 'static';
const dcMilestonesFor = (c) => (dcIsStatic(c) ? DC_MILESTONES.filter((m) => m.key === 'uploaded') : DC_MILESTONES);

const dcAttr = (v) => escapeHtml(String(v == null ? '' : v)).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const dcCreative = (id) => ((dcState.data && dcState.data.creatives) || []).find((c) => c.id === id) || null;
const dcJobsFor = (id) => ((dcState.data && dcState.data.jobs) || []).filter((j) => j.drop_creative_id === id);
const dcBusy = (job) => job && (job.status === 'queued' || job.status === 'working');
const DC_PLAY = '<svg viewBox="0 0 24 24" width="11" height="11" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg>';
const DC_CHECK = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg>';
const DC_BIN = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>';

function dcVisible() {
  const view = document.getElementById('planning-drop-view');
  const panel = view && view.closest('.tab-panel');
  return Boolean(view && view.style.display !== 'none' && (!panel || panel.classList.contains('active')));
}

async function loadDropCreatives(dropId) {
  const root = document.getElementById('dc-section');
  if (!root) return;
  if (dcState.dropId !== dropId) {
    Object.assign(dcState, { dropId, data: null, adding: false, linkFor: null, adsOpen: null, showEarlier: new Set() });
    root.innerHTML = '';
  }
  let data;
  try {
    data = await api(`/drop-creatives?drop_id=${encodeURIComponent(dropId)}`);
  } catch (err) {
    if (dcState.dropId !== dropId) return;
    root.innerHTML = `<div class="dpv-prod-head"><h2>Overall Drop Creative</h2><span class="admin-note">${escapeHtml(err.message)}</span></div>`;
    return;
  }
  if (dcState.dropId !== dropId) return;
  dcState.data = data;
  dcRender();
  if (dcState.make) dcRenderMake();
  dcSchedule();
}

// While ads are being made, check every 8 seconds (only while the drop page is open).
function dcSchedule() {
  clearTimeout(dcState.timer);
  if (!((dcState.data && dcState.data.jobs) || []).some(dcBusy)) return;
  dcState.timer = setTimeout(() => {
    if (dcVisible() && dcState.dropId) loadDropCreatives(dcState.dropId);
  }, 8000);
}

// aiBuilder.js calls this when an ad is picked or unpicked.
function dcRedraw() {
  if (dcState.data && dcVisible()) dcRender();
}

// ---------- The table ----------
function dcRender() {
  const root = document.getElementById('dc-section');
  const d = dcState.data;
  if (!root || !d) return;
  const list = d.creatives;
  root.innerHTML = `
    <div class="dpv-prod-head">
      <h2>Overall Drop Creative <span class="dpv-count">${list.length ? `${list.length} concept${list.length === 1 ? '' : 's'}` : ''}</span></h2>
      <span class="admin-note">Ads that use all or several of this drop's products together.</span>
    </div>
    ${list.length ? `
    <div class="dpv-row dpv-row-head">
      <span class="dpv-c-rank">#</span>
      <span class="dpv-c-concept">Concept</span>
      <span class="dpv-c-ref">Reference</span>
      <span class="dpv-c-ai">AI Ads</span>
      <span class="dpv-c-assign">Assigned To</span>
      <span class="dpv-c-ms">Filmed</span>
      <span class="dpv-c-ms">Edited</span>
      <span class="dpv-c-ms">Uploaded to Meta</span>
      <span class="dpv-c-act">Action</span>
    </div>
    <div class="dpv-list">${list.map(dcRowHtml).join('')}</div>` : '<div class="dc-empty">No overall drop concepts yet.</div>'}
    ${dcState.adding ? dcAddHtml() : '<div class="dc-add-row"><button type="button" class="btn btn-ghost btn-sm" onclick="dcShowAdd()">+ Add New Concept</button></div>'}
    ${dcAdsPanelHtml()}`;
  if (dcState.linkFor) {
    const input = document.getElementById(`dc-link-${dcState.linkFor}`);
    if (input) input.focus();
  }
}

function dcRowHtml(c, i) {
  const complete = c.stage === 'uploaded';
  const roster = typeof dropRosterWith === 'function' ? dropRosterWith(c.assignee) : ['Mark', 'Steve', 'Shez', 'Til'];
  // Like a product's concept: one already Uploaded to Meta stays.
  const remove = complete ? '' : `<button type="button" class="dpv-del" onclick="dcDelete(${c.id})" title="Remove this concept" aria-label="Remove ${dcAttr(c.concept_name)}">${DC_BIN}</button>`;
  return `
    <div class="dpv-row${complete ? ' dpv-row-complete' : ''}">
      <span class="dpv-c-rank">${i + 1}</span>
      <span class="dpv-c-concept"><span class="dpv-name" title="${dcAttr(c.concept_name)}">${escapeHtml(c.concept_name)}</span></span>
      <span class="dpv-c-ref">${dcRefHtml(c)}</span>
      <span class="dpv-c-ai"><span class="aibp-chip-slot">${dcAiHtml(c)}</span></span>
      <span class="dpv-c-assign">
        <select class="pw-slot-assignee-select dpv-assign" title="Assigned To" onchange="dcSave(${c.id}, { assignee: this.value || null })">
          <option value=""${!c.assignee ? ' selected' : ''}>Unassigned</option>
          ${roster.map((name) => `<option value="${dcAttr(name)}"${c.assignee === name ? ' selected' : ''}>${escapeHtml(name)}</option>`).join('')}
        </select>
      </span>
      ${DC_MILESTONES.map((m) => {
    if (!dcMilestonesFor(c).includes(m)) return '<span class="dpv-c-ms"></span>';
    const done = dcDone(c.stage, m.key);
    return `<span class="dpv-c-ms"><label class="dpv-ms${done ? ' done' : ''}" title="${m.label}"><input type="checkbox" aria-label="${m.label}: ${dcAttr(c.concept_name)}"${done ? ' checked' : ''} onchange="dcTick(${c.id}, '${m.key}', this.checked)"><span class="dpv-ms-box">${DC_CHECK}</span></label></span>`;
  }).join('')}
      <span class="dpv-c-act">${remove}</span>
    </div>`;
}

// A link to an example of the idea (a video, a post): View example, or + Add link to paste one.
function dcRefHtml(c) {
  if (dcState.linkFor === c.id) {
    return `<input type="url" class="dc-link-input" id="dc-link-${c.id}" placeholder="Paste a link, then Enter" value="${dcAttr(c.reference_link || '')}"
      onkeydown="if(event.key==='Enter'){event.preventDefault();this.blur();}else if(event.key==='Escape'){dcState.linkFor=null;dcRender();}"
      onblur="dcSaveLink(${c.id}, this.value)">`;
  }
  if (c.reference_link) {
    return `<span class="dc-ref"><a class="dpv-ref" href="${dcAttr(c.reference_link)}" target="_blank" rel="noopener noreferrer" title="Open the reference"><span class="dpv-ref-btn">${DC_PLAY} View example</span></a><button type="button" class="dc-ref-change" onclick="dcEditLink(${c.id})" title="Change the link" aria-label="Change the link">Change</button></span>`;
  }
  return `<button type="button" class="dpv-ref-btn dc-ref-add" onclick="dcEditLink(${c.id})">+ Add link</button>`;
}

// The same AI Ads button as on a product: Make ads, what's happening, or how many ads there are.
function dcAiHtml(c) {
  if (!dcState.data.can_make_ads) return '';
  if (dcIsStatic(c)) return '<span class="pw-slot-control-empty" title="A still image: AI ads are videos only">&mdash;</span>';
  const jobs = dcJobsFor(c.id);
  const job = jobs[0];
  if (dcBusy(job)) return `<button type="button" class="aibp-btn busy" onclick="dcOpenMake(${c.id})" title="${dcAttr(job.progress || 'Waiting for the video maker')}">⏳ Making ads…</button>`;
  const withVideos = jobs.find((j) => (j.videos || []).length);
  if (withVideos) {
    const picked = jobs.reduce((n, j) => n + (j.videos || []).filter((v) => v.picked).length, 0);
    return `<button type="button" class="aibp-btn done" onclick="dcToggleAds(${c.id})" title="Watch and pick the ads">▶ ${withVideos.videos.length} ads</button>`
      + `<button type="button" class="aibp-btn more" onclick="dcOpenMake(${c.id})" title="Make 5 more ads" aria-label="Make 5 more ads">✨</button>`
      + (picked ? `<span class="aibp-picked">${picked} picked</span>` : '');
  }
  const failed = job && job.status === 'failed';
  return `<button type="button" class="aibp-btn make" onclick="dcOpenMake(${c.id})" title="${failed ? dcAttr(`The last try didn't work: ${job.error || ''}`) : 'Make 5 ads for this concept with AI'}">✨ Make ads</button>`;
}

// Saves one change, then redraws (a failed save puts the row back the way it was).
async function dcSave(id, fields) {
  try {
    const { creative } = await api(`/drop-creatives/${id}`, { method: 'PUT', body: JSON.stringify(fields) });
    const i = dcState.data.creatives.findIndex((c) => c.id === id);
    if (i >= 0) dcState.data.creatives[i] = creative;
    dcRender();
    return true;
  } catch (err) {
    toast(err.message, true);
    dcRender();
    return false;
  }
}

async function dcTick(id, key, checked) {
  const c = dcCreative(id);
  const m = DC_MILESTONES.find((x) => x.key === key);
  if (!c || !m) return;
  // a still image only has Uploaded to Meta: unticking it goes back to the start
  const next = checked ? key : (dcIsStatic(c) ? 'planned' : m.back);
  const changed = dcMilestonesFor(c).filter((x) => x !== m && dcDone(c.stage, x.key) !== dcDone(next, x.key)).map((x) => x.label);
  if (await dcSave(id, { stage: next }) && changed.length) {
    toast(`${m.label} ${checked ? 'ticked' : 'unticked'}; ${changed.join(' and ')} ${checked ? 'also marked done' : 'also cleared'}.`);
  }
}

function dcEditLink(id) {
  dcState.linkFor = id;
  dcRender();
}

async function dcSaveLink(id, value) {
  if (dcState.linkFor !== id) return;
  dcState.linkFor = null;
  const c = dcCreative(id);
  const link = String(value || '').trim();
  if (!c || link === (c.reference_link || '')) { dcRender(); return; }
  await dcSave(id, { reference_link: link || null });
}

async function dcDelete(id) {
  const c = dcCreative(id);
  if (!c) return;
  const ads = dcJobsFor(id).some((j) => (j.videos || []).length);
  if (!(await confirmDialog(`Remove "${c.concept_name}" from this drop?${ads ? '\n\nThe AI ads already made for it stay in Dropbox.' : ''}`, { okLabel: 'Remove' }))) return;
  try {
    await api(`/drop-creatives/${id}`, { method: 'DELETE' });
    dcState.data.creatives = dcState.data.creatives.filter((x) => x.id !== id);
    if (dcState.adsOpen === id) dcState.adsOpen = null;
    toast(`"${c.concept_name}" removed`);
    dcRender();
  } catch (err) {
    toast(err.message, true);
  }
}

// ---------- + Add New Concept (the same form as on a product) ----------
function dcAddHtml() {
  return `
    <div class="add-concept-panel dc-add">
      <div class="add-concept-panel-title">Add New Concept</div>
      <div class="add-concept-panel-fields">
        <label>Concept Name
          <input type="text" id="dc-new-name" placeholder="e.g. Rug drop (all styles)" onkeydown="if(event.key==='Enter'){event.preventDefault();dcAdd();}">
        </label>
        <label>Format
          <select id="dc-new-format">
            <option value="video">Video</option>
            <option value="static">Static</option>
          </select>
        </label>
        <label>Reference link <span class="hint">(optional)</span>
          <input type="url" id="dc-new-ref" placeholder="A video or post to copy" onkeydown="if(event.key==='Enter'){event.preventDefault();dcAdd();}">
        </label>
      </div>
      <div class="add-concept-panel-actions">
        <button type="button" class="btn btn-ghost btn-sm" onclick="dcHideAdd()">Cancel</button>
        <button type="button" class="btn btn-primary btn-sm" id="dc-add-btn" onclick="dcAdd()">Add Concept</button>
      </div>
    </div>`;
}

function dcShowAdd() {
  dcState.adding = true;
  dcRender();
  const el = document.getElementById('dc-new-name');
  if (el) el.focus();
}

function dcHideAdd() {
  dcState.adding = false;
  dcRender();
}

async function dcAdd() {
  const name = document.getElementById('dc-new-name').value.trim();
  const link = document.getElementById('dc-new-ref').value.trim();
  const format = document.getElementById('dc-new-format').value;
  if (!name) { toast('Give it a name.', true); return; }
  const btn = document.getElementById('dc-add-btn');
  btn.disabled = true;
  try {
    const { creative } = await api('/drop-creatives', { method: 'POST', body: JSON.stringify({ drop_id: dcState.dropId, concept_name: name, format, reference_link: link || null }) });
    dcState.data.creatives.push(creative);
    dcState.adding = false;
    toast(`"${creative.concept_name}" added`);
    dcRender();
  } catch (err) {
    btn.disabled = false;
    toast(err.message, true);
  }
}

// ---------- ✨ Make ads ----------
async function dcOpenMake(id) {
  dcState.make = { id, footage: null, loading: true, error: null, songs: [], starting: false };
  dcRenderMake();
  openModal('dc-make-modal');
  await dcLoadFootage();
}

function dcCloseMake() {
  closeModal('dc-make-modal');
  dcState.make = null;
}

async function dcLoadFootage() {
  const m = dcState.make;
  if (!m) return;
  m.loading = true;
  m.error = null;
  dcRenderMake();
  try {
    const footage = await api(`/drop-creatives/${m.id}/footage`);
    if (dcState.make !== m) return;
    m.footage = footage;
  } catch (err) {
    if (dcState.make !== m) return;
    m.error = err.message;
  }
  m.loading = false;
  dcRenderMake();
}

function dcRenderMake() {
  const m = dcState.make;
  const body = document.getElementById('dc-make-body');
  if (!m || !body) return;
  const c = dcCreative(m.id);
  const d = dcState.data;
  if (!c) { dcCloseMake(); return; }
  document.getElementById('dc-make-title').textContent = `Make ads: ${c.concept_name}`;
  const job = dcJobsFor(c.id)[0];
  const f = m.footage;
  let folder;
  if (m.loading) folder = '<div class="dc-muted"><span class="dc-spinner"></span>Checking the Dropbox folder…</div>';
  else if (m.error) folder = `<div class="dc-failed">${escapeHtml(m.error)}</div>`;
  else {
    folder = `<div class="dc-folder">
        <code>${escapeHtml(f.label)}</code>
        <button type="button" class="btn btn-ghost btn-sm" onclick="dcCopy(this, ${dcAttr(JSON.stringify(f.path))})">Copy path</button>
        <button type="button" class="btn btn-ghost btn-sm" onclick="dcLoadFootage()">Look again</button>
      </div>
      <div class="dc-found ${f.videos ? 'ok' : ''}">${f.videos ? `✓ ${f.videos} video${f.videos === 1 ? '' : 's'} found` : 'No videos in it yet'}${f.songs.length ? ` · ${f.songs.length} song${f.songs.length === 1 ? '' : 's'}` : ''}</div>`;
  }
  const uploading = m.songs.some((s) => s.uploading);
  const canStart = f && f.videos > 0 && !m.starting && !uploading && !dcBusy(job);
  body.innerHTML = `
    <ol class="dc-steps">
      <li><strong>Put the footage in this Dropbox folder</strong> (every product in one folder is fine: the AI sorts the clips).
        ${folder}</li>
      <li><strong>Songs (optional).</strong> Upload up to ${d.max_songs}, or put them in the folder with the footage. With none, it picks one.
        <div class="dc-songs">${m.songs.map((s, i) => `<span class="dc-song">${escapeHtml(s.name)} ${s.uploading ? '(uploading…)' : s.error ? `<span class="dc-failed-inline">(${escapeHtml(s.error)})</span>` : '✓'} <button type="button" class="dc-x" onclick="dcRemoveSong(${i})" aria-label="Remove">&times;</button></span>`).join('')}
          ${m.songs.length < d.max_songs ? '<label class="btn btn-ghost btn-sm dc-upload">+ Upload songs<input type="file" accept="audio/*,video/*" multiple hidden onchange="dcAddSongs(this.files)"></label>' : ''}</div></li>
      <li><strong>Anything else for the AI? (optional)</strong>
        <textarea id="dc-make-notes" class="dc-input" rows="2" placeholder="e.g. end on all the tees laid out together"></textarea></li>
    </ol>
    <div class="dc-make-note">The AI uses clips of every product in the drop and writes the hooks. 5 ads land in ${f ? `<code>${escapeHtml(f.out_label)}</code>` : 'Dropbox'} and show on this page to watch and pick.</div>
    ${d.worker && !d.worker.online ? '<div class="dc-warn">The video maker is offline right now. Your ads start as soon as it\'s back.</div>' : ''}
    ${dcBusy(job) ? `<div class="dc-making"><span class="dc-spinner"></span>${escapeHtml(job.progress || 'Making ads')} <button type="button" class="btn btn-ghost btn-sm" onclick="dcCancel(${job.id})">Stop</button></div>` : ''}
    <div class="modal-footer">
      <button type="button" class="btn btn-ghost" onclick="dcCloseMake()">Close</button>
      <button type="button" class="btn btn-primary" onclick="dcMakeAds()" ${canStart ? '' : 'disabled'}>✨ Make 5 ads</button>
    </div>`;
}

function dcCopy(btn, path) {
  navigator.clipboard.writeText(path).then(() => { btn.textContent = 'Copied ✓'; setTimeout(() => { btn.textContent = 'Copy path'; }, 1500); }).catch(() => toast(path));
}

function dcAddSongs(files) {
  const m = dcState.make;
  const d = dcState.data;
  [...files].slice(0, d.max_songs - m.songs.length).forEach((file) => {
    const song = { name: file.name, path: null, uploading: true, error: null };
    m.songs.push(song);
    if (file.size > d.max_song_mb * 1024 * 1024) {
      Object.assign(song, { uploading: false, error: `over ${d.max_song_mb} MB` });
      return;
    }
    fetch(`/api/ai-cloud/music?file_name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file, headers: { 'Content-Type': file.type || 'application/octet-stream' }, credentials: 'same-origin' })
      .then(async (res) => {
        const out = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(out.error || `Upload failed (${res.status})`);
        Object.assign(song, { uploading: false, path: out.path });
      })
      .catch((err) => Object.assign(song, { uploading: false, error: err.message }))
      .finally(() => { if (dcState.make === m) dcRenderMake(); });
  });
  dcRenderMake();
}

function dcRemoveSong(i) {
  dcState.make.songs.splice(i, 1);
  dcRenderMake();
}

async function dcMakeAds() {
  const m = dcState.make;
  if (!m || m.starting) return;
  m.starting = true;
  const notesEl = document.getElementById('dc-make-notes');
  const notes = notesEl ? notesEl.value : '';
  dcRenderMake();
  try {
    await api(`/drop-creatives/${m.id}/make-ads`, { method: 'POST', body: JSON.stringify({ music_paths: m.songs.filter((s) => s.path).map((s) => s.path), notes }) });
    toast(dcState.data.worker && dcState.data.worker.online ? 'Started. Your ads are being made (about 5 to 10 minutes).' : 'Queued. It starts when the video maker is back.');
    m.starting = false;
    dcCloseMake();
    await loadDropCreatives(dcState.dropId);
  } catch (err) {
    m.starting = false;
    toast(err.message, true);
    dcRenderMake();
  }
}

async function dcCancel(jobId) {
  try {
    await api(`/ai-builder/jobs/${jobId}/cancel`, { method: 'POST' });
  } catch (err) {
    toast(err.message, true);
  }
  await loadDropCreatives(dcState.dropId);
}

// ---------- The ads made, under the table (opened from ▶ N ads) ----------
function dcToggleAds(id) {
  dcState.adsOpen = dcState.adsOpen === id ? null : id;
  dcRender();
  if (dcState.adsOpen) {
    const panel = document.querySelector('#dc-section .dc-ads');
    if (panel) panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
}

function dcToggleEarlier(id) {
  if (dcState.showEarlier.has(id)) dcState.showEarlier.delete(id);
  else dcState.showEarlier.add(id);
  dcRender();
}

function dcRunHtml(job) {
  const when = new Date(job.created_at).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const status = dcBusy(job) ? `<span class="dc-spinner"></span>${escapeHtml(job.progress || 'Making ads')}`
    : job.status === 'failed' ? `<span class="dc-failed-inline">Didn't work: ${escapeHtml(job.error || '')}</span>`
      : job.status === 'cancelled' ? 'Stopped' : `${(job.videos || []).length} ads${job.requested_by ? ` · by ${escapeHtml(job.requested_by)}` : ''}`;
  const tiles = (job.videos || []).length && typeof aibTileHtml === 'function' ? `<div class="aib-grid dc-tiles">${job.videos.map(aibTileHtml).join('')}</div>` : '';
  return `<div class="dc-run"><div class="dc-run-head"><strong>${when}</strong> · ${status}</div>${tiles}</div>`;
}

function dcAdsPanelHtml() {
  const id = dcState.adsOpen;
  const c = id && dcCreative(id);
  const jobs = c ? dcJobsFor(id) : [];
  if (!jobs.length) return '';
  const [latest, ...earlier] = jobs;
  const showEarlier = dcState.showEarlier.has(id);
  return `<div class="dc-ads">
    <div class="dc-ads-head"><strong>AI ads: ${escapeHtml(c.concept_name)}</strong><span class="dc-muted">Tick Pick on the ones worth keeping. The full-size files are in Dropbox.</span><button type="button" class="dc-x" onclick="dcToggleAds(${id})" aria-label="Close">&times;</button></div>
    ${dcRunHtml(latest)}
    ${earlier.length ? `<button type="button" class="dc-link" onclick="dcToggleEarlier(${id})">${showEarlier ? 'Hide' : 'Show'} ${earlier.length} earlier batch${earlier.length === 1 ? '' : 'es'}</button>${showEarlier ? earlier.map(dcRunHtml).join('') : ''}` : ''}
  </div>`;
}
