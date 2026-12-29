// Overall drop creative (v2.1.4) on the Upcoming Drops drop page, under the product cards: ads that use several or
// all of the drop's products together (roll bar talk-through, rug drop with every style, founder video, ladder climb).
// The same table as a product's Creative Production, with the same look (the dpv-* styles): #, Concept, Reference,
// AI Ads, Assigned To, Filmed, Edited, Uploaded to Meta (v2.1.6: no Action column). AI Ads opens the Make ads window: the cloud video
// maker makes 1 ad from the concept's Dropbox folder (v2.5.0); N ads opens them in a dropdown under the concept to watch,
// pick and redo with feedback.
// v2.3.7: listed in the Settings order (Settings › Creative Playbook › Overall Drop Creative), and not shown for a drop with one product.
// Uses api(), escapeHtml(), toast(), openModal(), closeModal(), confirmDialog() and dropRosterWith() from app.js, and
// the video tiles/player from aiBuilder.js. See docs/whole-drop-creatives.md.

const dcState = {
  dropId: null,
  data: null,
  adding: false, // the + Add New Concept form is open
  make: null, // the Make ads window: { id, footage, loading, error, songs, starting }
  open: new Set(), // v2.1.6: concepts whose ads dropdown is open under their row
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
const DC_CHECK = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg>';

function dcVisible() {
  const view = document.getElementById('planning-drop-view');
  const panel = view && view.closest('.tab-panel');
  return Boolean(view && view.style.display !== 'none' && (!panel || panel.classList.contains('active')));
}

async function loadDropCreatives(dropId) {
  const root = document.getElementById('dc-section');
  if (!root) return;
  if (dcState.dropId !== dropId) {
    Object.assign(dcState, { dropId, data: null, adding: false, open: new Set(), showEarlier: new Set() });
    root.innerHTML = '';
    root.style.display = 'none'; // shown once the drop's list says it has one (v2.3.7: not for a drop with one product)
  }
  let data;
  try {
    data = await api(`/drop-creatives?drop_id=${encodeURIComponent(dropId)}`);
  } catch (err) {
    if (dcState.dropId !== dropId) return;
    root.style.display = '';
    root.innerHTML = `<div class="dpv-prod-head"><h2>Overall Drop Creative</h2><span class="admin-note">${escapeHtml(err.message)}</span></div>`;
    return;
  }
  if (dcState.dropId !== dropId) return;
  const before = dcState.data;
  dcState.data = data;
  // v3.1.0: a still that reached Meta ticks its own concept: the drop's Creatives total counts it
  const doneCount = (d) => d.creatives.filter((c) => c.stage === 'uploaded').length;
  if (before && doneCount(before) !== doneCount(data)) dcTotalsChanged();
  // someone typing feedback under an ad: don't redraw under them (the next refresh after they leave the box catches up)
  const typing = document.activeElement && document.activeElement.closest && document.activeElement.closest('#dc-section .dpv-ads');
  if (!typing) dcRender();
  if (dcState.make) dcRenderMake();
  dcSchedule();
}

// While ads are being made, check every 8 seconds (only while the drop page is open).
function dcSchedule() {
  clearTimeout(dcState.timer);
  if (!((dcState.data && dcState.data.jobs) || []).some(dcBusy) && !csBusy('drop')) return; // v3.1.0: or a still is on its way to Meta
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
  // v2.3.7: a drop with one product has no Overall Drop Creative (unless work on one of its concepts has already started)
  root.style.display = d.shown === false ? 'none' : '';
  if (d.shown === false) { root.innerHTML = ''; return; }
  const list = d.creatives;
  root.innerHTML = `
    <div class="dpv-prod-head">
      <h2>Overall Drop Creative <span class="dpv-count">${list.length ? `${list.length} concept${list.length === 1 ? '' : 's'}` : ''}</span></h2>
      <span class="admin-note">Ads that use all or several of this drop's products together.</span>
    </div>
    ${list.length ? `
    <div class="dpv-table">
    <div class="dpv-row dpv-row-head">
      <span class="dpv-c-rank">#</span>
      <span class="dpv-c-concept">Concept</span>
      <span class="dpv-c-ref">Example</span>
      <span class="dpv-c-gen">Generated Ads</span>
      <span class="dpv-c-make">Action</span>
      <span class="dpv-c-assign">Assigned To</span>
      <span class="dpv-c-ms">Filmed</span>
      <span class="dpv-c-ms">Edited</span>
      <span class="dpv-c-ms">Uploaded to Meta</span>
    </div>
    <div class="dpv-list">${list.map(dcRowHtml).join('')}</div>
    </div>` : '<div class="dc-empty">No overall drop concepts yet.</div>'}
    ${dcState.adding ? dcAddHtml() : '<div class="dc-add-row"><button type="button" class="btn btn-ghost btn-sm" onclick="dcShowAdd()">+ Add New Concept</button></div>'}`;
  if (typeof exFillAdCovers === 'function') exFillAdCovers(root); // v2.2.3: Meta ad examples get the ad's cover
}

function dcRowHtml(c, i) {
  const complete = c.stage === 'uploaded';
  const roster = typeof dropRosterWith === 'function' ? dropRosterWith(c.assignee) : ['Mark', 'Steve', 'Shez', 'Til'];
  // v2.1.6: its AI ads open in a dropdown right under the row (the same one a product concept has, from aiBuilder.js)
  const jobs = dcJobsFor(c.id);
  const open = dcState.open.has(c.id) && jobs.length > 0 && !dcIsStatic(c) && typeof aicRunsHtml === 'function';
  const panel = open ? `<div class="dpv-ads" data-dc-id="${c.id}">${aicRunsHtml(jobs, { earlierOpen: dcState.showEarlier.has(c.id), toggleEarlier: `dcToggleEarlier(${c.id})` })}</div>` : '';
  // v2.1.7: the arrow before the name opens the ads (only when there are some); the name works too
  const hasAds = !!dcState.data.can_make_ads && !dcIsStatic(c) && jobs.some((j) => (j.videos || []).length);
  const caret = hasAds
    ? `<button type="button" class="dpv-caret${open ? ' open' : ''}" onclick="dcToggleAds(${c.id})" title="${open ? 'Hide' : 'Show'} the AI ads" aria-label="${open ? 'Hide' : 'Show'} the AI ads" aria-expanded="${open}">${DPV_CHEVRON}</button>`
    : `<button type="button" class="dpv-caret off" tabindex="-1" aria-hidden="true">${DPV_CHEVRON}</button>`;
  return `
    <div class="dpv-row${complete ? ' dpv-row-complete' : ''}${open ? ' dpv-row-open' : ''}">
      <span class="dpv-c-rank">${i + 1}</span>
      <span class="dpv-c-concept">${caret}<span class="dpv-name${hasAds ? ' dpv-name-click' : ''}" title="${dcAttr(c.concept_name)}"${hasAds ? ` onclick="dcToggleAds(${c.id})"` : ''}>${escapeHtml(c.concept_name)}</span></span>
      <span class="dpv-c-ref">${dcRefHtml(c)}</span>
      ${dcAdsCellsHtml(c)}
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
    </div>${panel}`;
}

// The Example column (v2.2.0): the concept's example link as a small picture that opens it in a window (examplePreview.js), where the
// link is also changed or removed; with none, a dashed + square (the size of a picture) opens the same window to paste one. (A YouTube link gets
// YouTube's picture; others a film or picture mark.)
function dcRefHtml(c) {
  if (!c.reference_link || typeof exThumbHtml !== 'function') {
    return `<button type="button" class="dpv-ex dpv-ex-add" onclick="exOpenDcLink(${c.id})" title="Add an example: a link, or a Meta ad's name" aria-label="Add an example: ${dcAttr(c.concept_name)}">`
      + '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 3v10M3 8h10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button>';
  }
  const yt = typeof bfVideoPreviewInfo === 'function' ? bfVideoPreviewInfo(c.reference_link) : null;
  // v2.2.3: one of WNDRR's Meta ads (typed by its name): its cover is filled in after drawing (exFillAdCovers) and it plays in the window
  return exThumbHtml({ link: c.reference_link, title: c.concept_name, video: !dcIsStatic(c), thumb: (yt && yt.thumbnailUrl) || '', dcId: c.id,
    metaAdId: c.reference_meta_ad_id || '', adName: c.reference_ad_name || '' });
}

// Generated Ads and Action (v2.2.0), the same as on a product (aiBuilder.js): N ads to open them under the row, and + Make ads / Making ads….
function dcAdsCellsHtml(c) {
  const cells = (gen, make) => `<span class="dpv-c-gen">${gen}</span><span class="dpv-c-make">${make}</span>`;
  if (!dcState.data.can_make_ads || typeof aibGenHtml !== 'function') return cells('', '');
  // v3.1.0: a still image: the stills uploaded for it, and Upload still -> the check window -> Meta (stills.js)
  if (dcIsStatic(c)) {
    const dash = AIB_NO_ADS('A still image: AI ads are videos only');
    if (!Array.isArray(dcState.data.stills)) return cells(dash, dash);
    return cells(csThumbsHtml('drop', c.id, { count: false }) || dash, `<span class="cs-cell">${csActionHtml('drop', c.id, { ticked: dcDone(c.stage, 'uploaded'), compact: true })}</span>`);
  }
  const jobs = dcJobsFor(c.id);
  const job = jobs[0];
  const withVideos = jobs.find((j) => (j.videos || []).length);
  const shown = withVideos ? (typeof aibShown === 'function' ? aibShown(withVideos).length : withVideos.videos.length) : 0;
  const picked = jobs.reduce((n, j) => n + (j.videos || []).filter((v) => v.picked && !v.hidden_at).length, 0);
  const failed = job && job.status === 'failed';
  return cells(
    aibGenHtml({ toggle: `dcToggleAds(${c.id})`, hasAds: !!withVideos, open: dcState.open.has(c.id), shown, picked }),
    aibMakeHtml({
      make: `dcOpenMake(${c.id})`, busy: dcBusy(job) ? (job.progress || 'Waiting for the video maker') : null,
      makeTitle: failed ? `The last try didn't work: ${job.error || ''}` : withVideos ? 'Make more ads (the ones made already stay)' : 'Make ads for this concept with AI',
    }),
  );
}

// v2.3.2: the drop's Creatives total counts these too (each one done once Uploaded to Meta is ticked), so tell app.js after a change.
function dcTotalsChanged() {
  const list = (dcState.data && dcState.data.creatives) || [];
  if (typeof dropWholeCountsChanged === 'function') dropWholeCountsChanged(dcState.dropId, list.filter((c) => c.stage === 'uploaded').length, list.length);
}

// Saves one change, then redraws (a failed save puts the row back the way it was).
async function dcSave(id, fields) {
  try {
    const { creative } = await api(`/drop-creatives/${id}`, { method: 'PUT', body: JSON.stringify(fields) });
    const i = dcState.data.creatives.findIndex((c) => c.id === id);
    if (i >= 0) dcState.data.creatives[i] = creative;
    dcRender();
    if ('stage' in fields) dcTotalsChanged();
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

// ---------- + Add New Concept (the same form as on a product) ----------
function dcAddHtml() {
  return `
    <div class="add-concept-panel dc-add">
      <div class="add-concept-panel-title">Add New Concept</div>
      <div class="add-concept-panel-fields">
        <label><span class="acp-label">Concept Name</span>
          <input type="text" id="dc-new-name" placeholder="e.g. Rug drop (all styles)" onkeydown="if(event.key==='Enter'){event.preventDefault();dcAdd();}">
        </label>
        <label><span class="acp-label">Format</span>
          <select id="dc-new-format">
            <option value="video">Video</option>
            <option value="static">Static</option>
          </select>
        </label>
        <label><span class="acp-label">Reference link <span class="hint">(optional)</span></span>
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
    dcTotalsChanged();
  } catch (err) {
    btn.disabled = false;
    toast(err.message, true);
  }
}

// ---------- ✨ Make ads ----------
async function dcOpenMake(id) {
  dcState.make = { id, footage: null, loading: true, error: null, songs: [], starting: false, hook: '', notes: '' };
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
  const count = dcCount(m);
  body.innerHTML = `
    <ol class="dc-steps">
      <li><strong>Put the footage in this Dropbox folder</strong> (every product in one folder is fine: the AI sorts the clips).
        ${folder}</li>
      <li><strong>Songs (optional).</strong> Upload up to ${d.max_songs}, or put them in the folder with the footage. With none, it picks one.
        <div class="dc-songs">${m.songs.map((s, i) => `<span class="dc-song">${escapeHtml(s.name)} ${s.uploading ? '(uploading…)' : s.error ? `<span class="dc-failed-inline">(${escapeHtml(s.error)})</span>` : '✓'} <button type="button" class="dc-x" onclick="dcRemoveSong(${i})" aria-label="Remove">&times;</button></span>`).join('')}
          ${m.songs.length < d.max_songs ? '<label class="btn btn-ghost btn-sm dc-upload">+ Upload songs<input type="file" accept="audio/*,video/*" multiple hidden onchange="dcAddSongs(this.files)"></label>' : ''}</div></li>
      <li><strong>Hook line (optional).</strong> The words on screen, used word for word. Left empty, the AI writes the hooks.
        <input type="text" id="dc-make-hook" class="dc-input" maxlength="150" value="${dcAttr(m.hook)}" placeholder="e.g. the whole drop in 15 seconds" oninput="dcHookTyped(this.value)"></li>
      <li><strong>Anything else for the AI? (optional)</strong>
        <textarea id="dc-make-notes" class="dc-input" rows="2" placeholder="e.g. end on all the tees laid out together" oninput="dcState.make.notes = this.value">${escapeHtml(m.notes)}</textarea></li>
    </ol>
    <div class="dc-make-note">The AI uses clips of every product in the drop. The ads land in ${f ? `<code>${escapeHtml(f.out_label)}</code>` : 'Dropbox'} and show on this page to watch and pick.</div>
    <div class="aic-count" id="dc-make-count">${aicCountText(count)}</div>
    ${d.worker && !d.worker.online ? '<div class="dc-warn">The video maker is offline right now. Your ads start as soon as it\'s back.</div>' : ''}
    ${dcBusy(job) ? `<div class="dc-making"><span class="dc-spinner"></span>${escapeHtml(job.progress || 'Making ads')} <button type="button" class="btn btn-ghost btn-sm" onclick="dcCancel(${job.id})">Stop</button></div>` : ''}
    <div class="modal-footer">
      <button type="button" class="btn btn-ghost" onclick="dcCloseMake()">Close</button>
      <button type="button" class="btn btn-primary" id="dc-make-go" onclick="dcMakeAds()" ${canStart ? '' : 'disabled'}>Make ad</button>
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

// v2.5.0: always 1 ad, with the song and hook line given here, or picked by the AI (the same as a product, aicCountText).
function dcCount(m) {
  const inFolder = m.footage && m.footage.songs ? m.footage.songs.length : 0;
  return { songs: m.songs.filter((s) => !s.error).length + inFolder, hook: m.hook };
}
function dcHookTyped(value) {
  const m = dcState.make;
  if (!m) return;
  m.hook = value;
  const count = dcCount(m);
  const line = document.getElementById('dc-make-count');
  if (line) line.textContent = aicCountText(count);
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
  const notes = notesEl ? notesEl.value : m.notes;
  const hookEl = document.getElementById('dc-make-hook');
  const hook = hookEl ? hookEl.value : m.hook;
  m.notes = notes;
  m.hook = hook;
  dcRenderMake();
  try {
    await api(`/drop-creatives/${m.id}/make-ads`, { method: 'POST', body: JSON.stringify({ music_paths: m.songs.filter((s) => s.path).map((s) => s.path), hook, notes }) });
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

// ---------- The ads made, in a dropdown under the concept (opened from ▶ N ads) ----------
function dcToggleAds(id) {
  if (dcState.open.has(id)) dcState.open.delete(id);
  else dcState.open.add(id);
  dcRender();
}

function dcToggleEarlier(id) {
  if (dcState.showEarlier.has(id)) dcState.showEarlier.delete(id);
  else dcState.showEarlier.add(id);
  dcRender();
}

// ---------- v2.4.1: Make my ads ----------
// WNDRR, 9 Dec 2026: put the footage in each concept's FOOTAGE IN folder, press one button on the drop, and the AI makes every ad assigned to you
// while you do something else. The button shows when the signed-in person has video concepts on this drop (their Assigned To name is set in
// Settings › Users); the window lists what gets made (1 ad each) and what's skipped. Server: /api/ai-cloud/mine (src/routes/aiCloud.js).
const MINE_WHY = {
  ready: 'Ready',
  no_footage: 'No footage yet',
  has_ads: 'Already has ads',
  busy: 'Being made now',
  error: "Couldn't start",
};

async function loadMyAdsButton(dropId) {
  const btn = document.getElementById('drop-view-make-mine-btn');
  if (!btn) return;
  btn.hidden = true;
  if (document.body.classList.contains('no-ai-ads')) return;
  try {
    const r = await api(`/ai-cloud/mine?drop_id=${encodeURIComponent(dropId)}`);
    if (state.currentDropId !== dropId) return;
    btn.hidden = !r.items.length;
    btn.textContent = r.all ? 'Make all ads' : 'Make my ads'; // v2.4.2: Make all ads = every concept with footage (Settings › Users)
    btn.onclick = () => openMyAds(dropId);
  } catch (e) {
    // no AI ads on this login: no button
  }
}

function mineTime(n) {
  const minutes = n * 10;
  if (minutes < 60) return `about ${minutes} minutes`;
  const hours = Math.round(minutes / 30) / 2;
  return `about ${hours} hour${hours === 1 ? '' : 's'}`;
}

function mineRow(it) {
  const what = it.kind === 'whole_drop' ? `Overall Drop Creative · <strong>${escapeHtml(it.concept_name)}</strong>` : `${escapeHtml(it.product_name)} · <strong>${escapeHtml(it.concept_name)}</strong>`;
  let why = MINE_WHY[it.status] || '';
  if (it.status === 'ready') why = `${it.footage_videos} video${it.footage_videos === 1 ? '' : 's'} in its folder`;
  if (it.status === 'no_footage' && it.footage_label) why = `No footage yet in ${escapeHtml(it.footage_label)}`;
  if (it.status === 'error' && it.error) why = escapeHtml(it.error);
  return `<li class="mine-item ${it.status === 'ready' ? 'ready' : 'skip'}"><span class="mine-what">${what}</span><span class="mine-why">${why}</span></li>`;
}

async function openMyAds(dropId) {
  const body = document.getElementById('mine-body');
  body.innerHTML = '<div class="dc-make-note">Looking in the FOOTAGE IN folders…</div>';
  openModal('mine-modal');
  let r;
  try {
    r = await api(`/ai-cloud/mine?drop_id=${encodeURIComponent(dropId)}&footage=1`);
  } catch (e) {
    body.innerHTML = `<div class="dc-make-note">${escapeHtml(e.message)}</div><div class="modal-footer"><button type="button" class="btn btn-ghost" onclick="closeModal('mine-modal')">Close</button></div>`;
    return;
  }
  const button = r.all ? 'Make all ads' : 'Make my ads';
  document.getElementById('mine-title').textContent = r.all ? 'Make all ads · every concept with footage' : `Make my ads · ${r.assignee || ''}`;
  const ready = r.items.filter((it) => it.status === 'ready');
  // v2.4.2: with every concept on the drop, the ones with no footage yet fold away (they can be most of the drop)
  const empty = r.all ? r.items.filter((it) => it.status === 'no_footage') : [];
  const skip = r.items.filter((it) => it.status !== 'ready' && !empty.includes(it));
  const offline = r.worker && !r.worker.online
    ? '<div class="dc-make-note"><strong>The cloud video maker is offline right now.</strong> The ads wait in line and start when it\'s back.</div>' : '';
  body.innerHTML = `
    ${ready.length ? `<div class="mine-head">Gets ${r.videos_each === 1 ? '1 ad' : `${r.videos_each} ads`} each (${ready.length})</div><ul class="mine-list">${ready.map(mineRow).join('')}</ul>` : ''}
    ${skip.length ? `<div class="mine-head">Skipped (${skip.length})</div><ul class="mine-list">${skip.map(mineRow).join('')}</ul>` : ''}
    ${empty.length ? `<details class="mine-empty"><summary class="mine-head">No footage yet (${empty.length})</summary><ul class="mine-list">${empty.map(mineRow).join('')}</ul></details>` : ''}
    ${ready.length
    ? `<div class="dc-make-note">They're made one after another, ${mineTime(ready.length)} in all. You can close this and do something else: each ad shows under its concept when it's ready.</div>`
    : `<div class="dc-make-note">Nothing to make yet. Put the footage in each concept's FOOTAGE IN folder in Dropbox, then press ${button} again.</div>`}
    ${offline}
    <div class="modal-footer">
      <button type="button" class="btn btn-ghost" onclick="closeModal('mine-modal')">${ready.length ? 'Cancel' : 'Close'}</button>
      ${ready.length ? `<button type="button" class="btn btn-primary" id="mine-go">Make ${ready.length} ad${ready.length === 1 ? '' : 's'}</button>` : ''}
    </div>`;
  const go = document.getElementById('mine-go');
  if (go) go.onclick = () => makeMyAds(dropId, go);
}

async function makeMyAds(dropId, btn) {
  btn.disabled = true;
  btn.textContent = 'Starting…';
  try {
    const r = await api('/ai-cloud/mine', { method: 'POST', body: JSON.stringify({ drop_id: dropId }) });
    closeModal('mine-modal');
    const n = r.made.length;
    const problems = r.skipped.filter((it) => it.status === 'error');
    toast(n ? `Making ${n} ad${n === 1 ? '' : 's'}. Each one shows under its concept when it's ready.` : 'Nothing new to make.', !n);
    if (problems.length) toast(`${problems.length} couldn't start: ${problems.map((it) => `${it.product_name} ${it.concept_name}: ${it.error}`).join('; ')}`, true);
    if (typeof loadDropCreatives === 'function') loadDropCreatives(dropId);
  } catch (e) {
    btn.disabled = false;
    btn.textContent = 'Try again';
    toast(e.message, true);
  }
}
