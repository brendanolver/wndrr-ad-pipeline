// AI Ads Builder page (v3.1.0). Upload your own clips, say what's in them, press Make ad.
// (WNDRR, 29 Dec 2026: "its for like random uploads, so lets have it so you just upload what you want rather than the dropbox making the
// folder and finding it".) The clips go to Dropbox in pieces, the same way as Meta Upload (muSendFile in metaUpload.js), into a folder the app
// makes itself, and the cloud video maker makes 1 ad from them. The ads are shown, picked, made again and given a song or hook line with
// the same parts as Upcoming Drops (aiBuilder.js). Server: src/routes/aiUploads.js.

const caState = {
  clips: [], // the clips on the page now
  local: new Map(), // clip id -> { file, url, thumbUrl, progress, waiting, error, cancelled }
  queue: [], // clip ids waiting their turn to upload
  uploading: false,
  adding: 0, // files being looked at before they're on the list
  kind: null, // which folder inside CORE & UGC: core, ugc, collabs, brand or other
  song: null, // { name, path, uploading, error }
  making: false,
  sending: false,
  retrying: new Set(),
};
const CA_EXT = ['.mp4', '.mov', '.m4v'];
const CA_PHOTO_EXT = ['.jpg', '.jpeg', '.png', '.heic', '.heif', '.webp', '.gif'];
const CA_MAX_BYTES = 4 * 1024 * 1024 * 1024;

const caOnScreen = () => {
  const panel = document.getElementById('tab-ai-builder');
  return Boolean(panel && panel.classList.contains('active'));
};
const caPlural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// Why a file can't be a clip, or '' when it can (the server checks again).
function caFileProblem(file) {
  const ext = muExt(file.name);
  if (CA_PHOTO_EXT.includes(ext)) return `“${file.name}” is a photo. The ads are made from video clips (MP4 or MOV).`;
  if (!CA_EXT.includes(ext)) return `“${file.name}” isn't a video clip (MP4 or MOV).`;
  if (!file.size) return `“${file.name}” is empty.`;
  if (file.size > CA_MAX_BYTES) return `“${file.name}” is over 4 GB. Trim it or export a smaller one.`;
  return '';
}

// ---------- Loading ----------
async function loadAiBuilderPage() {
  const root = document.getElementById('aib-root');
  if (!aibState.data) root.innerHTML = '<div class="aib-card aib-muted">Loading…</div>';
  let data;
  try {
    data = await api('/ai-uploads');
  } catch (err) {
    if (!aibState.data) root.innerHTML = `<div class="aib-banner warn">${escapeHtml(err.status === 403 ? "You don't have access to the AI Ads Builder. An admin can switch it on in Settings › Users." : err.message)}</div>`;
    caSchedule(); // a blip while the page is open: what's on it stays, and it looks again
    return;
  }
  aibState.data = data;
  // the server's list, less any clip taken off here a moment ago
  caState.clips = data.clips.filter((c) => !(caState.local.get(c.id) || {}).cancelled);
  renderAiBuilder(true);
  caSchedule();
}

// Refresh while the page is open: quickly while an ad is being made (or on its way to Meta), slowly otherwise. Never in the middle of an upload.
function caSchedule() {
  clearTimeout(aibState.timer);
  if (!caOnScreen()) return;
  const jobs = (aibState.data && aibState.data.jobs) || [];
  const busy = jobs.some((j) => aicBusy(j) || j.videos.some(aimBusyVideo));
  aibState.timer = setTimeout(() => {
    if (!caOnScreen()) return;
    if (document.hidden || caState.uploading || caState.adding || caState.making) caSchedule();
    else loadAiBuilderPage();
  }, busy ? 8000 : 30000);
}

// ---------- Drawing ----------
// The form is drawn once and left alone, so nothing typed or picked is lost; the clips, the button and the ads under it are redrawn.
function renderAiBuilder(all = false) {
  const root = document.getElementById('aib-root');
  const d = aibState.data;
  if (!root || !d) return;
  aicWorkerPill(document.getElementById('aib-mac-pill'), d.worker);
  if (!d.dropbox.connected) {
    root.innerHTML = '<div class="aib-banner warn">Dropbox isn\'t connected yet, so clips can\'t be uploaded. An admin connects it once, from any product in Upcoming Drops.</div>';
    return;
  }
  if (!document.getElementById('ca-form')) {
    root.innerHTML = `${caFormHtml(d)}<div id="ca-ads" class="ca-ads"></div>`;
    all = true;
  }
  if (all) { caClipsRender(); caGoRender(); }
  caAdsRender();
}

function caFormHtml(d) {
  return `<div class="aib-card ca-form" id="ca-form">
    <input type="file" id="ca-file" accept="video/mp4,video/quicktime,.mp4,.mov,.m4v" multiple hidden onchange="caAddFiles(this.files); this.value = ''">
    <div class="mu-drop" id="ca-drop"><div class="mu-drop-box">
      <div class="mu-drop-title">Drag your clips here</div>
      <div class="aib-muted">or <button type="button" class="aib-link mu-choose" onclick="document.getElementById('ca-file').click()">choose files</button> · MP4 or MOV, up to ${d.max_clips} clips. They all go into one ad.</div>
    </div></div>
    <div id="ca-clips" class="ca-clips" hidden></div>
    <div class="ca-fields">
      <label class="aim-label ca-wide" for="ca-name">What's in the clips?
        <input type="text" class="aic-input" id="ca-name" maxlength="80" placeholder="e.g. Rodeo Cap, black" oninput="caGoRender()"></label>
      <div class="aim-label ca-wide" role="radiogroup" aria-labelledby="ca-kind-label"><span id="ca-kind-label">Which folder? <span class="aib-muted">(in Dropbox, in ${escapeHtml(d.folder)})</span></span>
        <div class="ca-kinds" id="ca-kinds">${d.kinds.map((k) => `<button type="button" class="ca-kind" role="radio" aria-checked="false" data-kind="${aibAttr(k.key)}" onclick="caPickKind('${aibAttr(k.key)}')">${escapeHtml(k.label)}</button>`).join('')}</div></div>
      <label class="aim-label" for="ca-style"><span>Edit style</span>
        <select class="aic-input" id="ca-style"><option value="">Let the AI pick</option>${d.styles.map((s) => `<option value="${aibAttr(s)}">${escapeHtml(s)}</option>`).join('')}</select></label>
      <label class="aim-label" for="ca-hook"><span>Hook text <span class="aib-muted">(optional)</span></span>
        <input type="text" class="aic-input" id="ca-hook" maxlength="150" placeholder="Blank = the AI writes one"></label>
      <div class="aim-label"><span>Song <span class="aib-muted">(optional)</span></span><div id="ca-song"></div></div>
      <label class="aim-label ca-wide" for="ca-notes"><span>Anything else the AI should know? <span class="aib-muted">(optional)</span></span>
        <textarea class="aic-input" id="ca-notes" rows="2" maxlength="2000" placeholder="e.g. Start on the back print, keep it quick"></textarea></label>
    </div>
    <div class="ca-go">
      <span class="aib-muted" id="ca-why"></span>
      <button type="button" class="btn btn-primary" id="ca-make" onclick="caMake()">Make ad</button>
    </div>
  </div>`;
}

// Which folder inside CORE & UGC the clips and the ad go in. One click, asked every time: a guess would file them in the wrong place.
function caPickKind(key) {
  caState.kind = key;
  document.querySelectorAll('#ca-kinds .ca-kind').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.kind === key)));
  caGoRender();
}

const caReady = (c) => c.upload_status === 'ready';

function caClipsRender() {
  const box = document.getElementById('ca-clips');
  if (!box) return;
  box.hidden = !caState.clips.length && !caState.adding;
  const total = caState.clips.reduce((n, c) => n + Number(c.size), 0);
  box.innerHTML = box.hidden ? '' : `
    <div class="ca-clips-head"><b>${caPlural(caState.clips.length, 'clip')}</b>${total ? `<span class="aib-muted">${muSize(total)}</span>` : ''}${caState.adding ? `<span class="aib-muted">Adding ${caState.adding} more…</span>` : ''}</div>
    <div class="ca-clip-grid">${caState.clips.map(caClipHtml).join('')}</div>`;
}

function caClipHtml(c) {
  const local = caState.local.get(c.id) || {};
  const pct = local.progress != null ? local.progress : Math.round((c.uploaded_bytes / Math.max(1, c.size)) * 100);
  const src = local.thumbUrl || (c.has_thumb ? `/api/ai-uploads/videos/${c.id}/thumb` : '');
  let state = '';
  if (local.error) state = `<span class="ca-clip-bad" title="${aibAttr(local.error)}">Stopped: ${escapeHtml(local.error)}</span><button type="button" class="aib-link" onclick="caRetryClip(${c.id})">Try again</button>`;
  else if (!caReady(c) && !local.file) state = '<span class="ca-clip-bad">Stopped part-way. Drag it in again to carry on.</span>';
  else if (!caReady(c)) state = `<div class="mu-progress ca-progress" aria-label="Uploading"><div class="mu-bar" id="ca-bar-${c.id}" style="width:${pct}%"></div></div><span class="aib-muted" id="ca-pct-${c.id}">${local.waiting ? 'Waiting…' : `${pct}%`}</span>`;
  else state = `<span class="aib-muted">${[muDuration(c.seconds), muSize(c.size)].filter(Boolean).join(' · ')}</span>`;
  const canPlay = Boolean(local.url) || caReady(c);
  return `<div class="ca-clip${caReady(c) ? '' : ' busy'}">
    <button type="button" class="ca-clip-thumb" onclick="caPlay(${c.id})" ${canPlay ? '' : 'disabled'} aria-label="Play ${aibAttr(c.file_name)}">${src ? `<img src="${src}" alt="">` : ''}<span class="aib-play">${AIB_PLAY_SVG}</span></button>
    <button type="button" class="ca-clip-x" onclick="caRemove(${c.id})" title="Take this clip off" aria-label="Take ${aibAttr(c.file_name)} off">✕</button>
    <div class="ca-clip-name" title="${aibAttr(c.file_name)}">${escapeHtml(c.file_name)}</div>
    <div class="ca-clip-state">${state}</div>
  </div>`;
}

function caSongRender() {
  const el = document.getElementById('ca-song');
  if (!el) return;
  const s = caState.song;
  el.innerHTML = s
    ? `<div class="aic-song ca-song"><span class="aic-sh-file" title="${aibAttr(s.name)}">${escapeHtml(s.name)}</span>${s.uploading ? '<span class="aib-muted">Uploading…</span>' : ''}${s.error ? `<span class="aic-err">${escapeHtml(s.error)}</span>` : ''}${s.uploading ? '' : '<button type="button" class="aib-link aic-x" onclick="caSetSong(null)" aria-label="Take the song off">✕</button>'}</div>`
    : `<div class="ca-song"><span class="aib-muted">Blank = the AI picks one</span><label class="btn btn-ghost btn-sm aic-upload">Upload song<input type="file" accept="${AIC_SONG_FILES}" hidden onchange="caUploadSong(this.files[0]); this.value = ''"></label></div>`;
}

// What's still needed before Make ad can be pressed, in a few words ('' = ready).
function caMissing() {
  const name = (document.getElementById('ca-name') || { value: '' }).value.trim();
  if (!caState.clips.length && !caState.adding) return 'Add your clips first.';
  const wrong = caState.clips.filter((c) => !caReady(c) && ((caState.local.get(c.id) || {}).error || !(caState.local.get(c.id) || {}).file)).length;
  if (wrong) return `${caPlural(wrong, 'clip')} didn't finish uploading. Try again, or take ${wrong === 1 ? 'it' : 'them'} off with ✕.`;
  const left = caState.clips.filter((c) => !caReady(c)).length + caState.adding;
  if (left) return `Uploading… ${caPlural(left, 'clip')} to go.`;
  if (!name) return "Say what's in the clips.";
  if (!caState.kind) return 'Pick which folder it goes in.';
  if (caState.song && caState.song.uploading) return 'Uploading the song…';
  if (caState.song && caState.song.error) return "The song didn't upload. Take it off, or try another.";
  return '';
}
function caGoRender() {
  const btn = document.getElementById('ca-make');
  if (!btn) return;
  const missing = caMissing();
  btn.disabled = Boolean(missing) || caState.making;
  btn.textContent = caState.making ? 'Starting…' : 'Make ad';
  document.getElementById('ca-why').textContent = missing || (caState.making ? '' : 'Usually ready in about 10 minutes.');
  if (!document.getElementById('ca-song').innerHTML) caSongRender();
}

// ---------- Adding clips ----------
async function caAddFiles(fileList) {
  const files = Array.from(fileList || []);
  const good = files.filter((f) => !caFileProblem(f));
  const bad = files.filter((f) => caFileProblem(f));
  if (bad.length) toast(bad.length === 1 ? caFileProblem(bad[0]) : `${bad.length} files left out: only video clips (MP4 or MOV, up to 4 GB each) can go in here.`, true);
  caState.adding += good.length;
  caClipsRender();
  caGoRender();
  for (const file of good) {
    try {
      const info = await muReadVideo(file, { stills: false });
      const { video, already } = await api('/ai-uploads/videos', { method: 'POST', body: JSON.stringify({ file_name: file.name, size: file.size, seconds: info.seconds }) });
      if (already) {
        toast(`“${file.name}” is already here.`);
        URL.revokeObjectURL(info.url);
      } else if ((caState.local.get(video.id) || {}).file && !caState.local.get(video.id).error) {
        URL.revokeObjectURL(info.url); // the same file twice in one go: it's on its way
      } else {
        const at = caState.clips.findIndex((c) => c.id === video.id);
        if (at >= 0) caState.clips[at] = video; else caState.clips.push(video);
        caState.local.set(video.id, {
          file, url: info.url, thumb: info.thumb, thumbUrl: info.thumb ? URL.createObjectURL(info.thumb) : '',
          progress: Math.round((video.uploaded_bytes / file.size) * 100), waiting: true, error: null,
        });
        caState.queue.push(video.id);
      }
    } catch (err) {
      toast(`“${file.name}”: ${err.message}`, true);
    }
    caState.adding -= 1;
    caClipsRender();
    caGoRender();
    caNextUpload();
  }
}

function caRetryClip(id) {
  const local = caState.local.get(id);
  if (!local || !local.file) return;
  Object.assign(local, { error: null, waiting: true });
  caState.queue.push(id);
  caClipsRender();
  caGoRender();
  caNextUpload();
}

// One clip at a time, in 8 MB pieces, like Meta Upload.
async function caNextUpload() {
  if (caState.uploading) return;
  const id = caState.queue.shift();
  if (id == null) return;
  const local = caState.local.get(id);
  const clip = caState.clips.find((c) => c.id === id);
  if (local && clip && !local.cancelled) {
    caState.uploading = true;
    local.waiting = false;
    try {
      if (local.thumb) { // first, so it's still there if the upload is finished another day
        await fetch(`/api/ai-uploads/videos/${id}/thumb`, { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'image/jpeg' }, body: local.thumb })
          .then((r) => { if (r.ok) clip.has_thumb = true; }).catch(() => {});
      }
      await muSendFile({
        base: '/api/ai-uploads',
        id,
        file: local.file,
        offset: Number(clip.uploaded_bytes) || 0,
        cancelled: () => local.cancelled,
        show: (done) => {
          local.progress = done;
          const bar = document.getElementById(`ca-bar-${id}`);
          const pct = document.getElementById(`ca-pct-${id}`);
          if (bar) bar.style.width = `${done}%`;
          if (pct) pct.textContent = `${done}%`;
        },
      });
      if (!local.cancelled) Object.assign(clip, { upload_status: 'ready', uploaded_bytes: clip.size });
    } catch (err) {
      if (!local.cancelled) local.error = err.message;
    }
    caState.uploading = false;
    caClipsRender();
    caGoRender();
  }
  caNextUpload();
}

async function caRemove(id) {
  const local = caState.local.get(id) || {};
  const at = caState.clips.findIndex((c) => c.id === id);
  if (at < 0) return;
  const [clip] = caState.clips.splice(at, 1);
  local.cancelled = true;
  caState.local.set(id, local);
  caState.queue = caState.queue.filter((x) => x !== id);
  caClipsRender();
  caGoRender();
  try {
    await api(`/ai-uploads/videos/${id}`, { method: 'DELETE' });
    if (local.url) URL.revokeObjectURL(local.url);
    if (local.thumbUrl) URL.revokeObjectURL(local.thumbUrl);
  } catch (err) {
    if (err.status === 404) return; // gone already
    local.cancelled = false;
    if (!caReady(clip) && local.file) { local.error = 'try again'; }
    caState.clips.splice(Math.min(at, caState.clips.length), 0, clip);
    caClipsRender();
    caGoRender();
    toast(err.message, true);
  }
}

function caPlay(id) {
  const c = caState.clips.find((x) => x.id === id);
  const local = caState.local.get(id) || {};
  const video = document.getElementById('aib-player-video');
  video.src = local.url || `/api/ai-uploads/videos/${id}/play`;
  document.getElementById('aib-player-caption').textContent = c ? c.file_name : '';
  document.getElementById('aib-player').hidden = false;
  video.play().catch(() => {});
}

// Clips dropped anywhere on the page are taken (not opened by the browser in place of the app).
const caDropOn = (e) => caOnScreen() && muHasFiles(e) && Boolean(document.getElementById('ca-form'));
const caDropShow = (on) => { const box = document.getElementById('ca-drop'); if (box) box.classList.toggle('over', on); };
document.addEventListener('dragover', (e) => { if (caDropOn(e)) { e.preventDefault(); caDropShow(true); } });
document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) caDropShow(false); });
document.addEventListener('drop', (e) => {
  if (!caDropOn(e)) return;
  e.preventDefault();
  caDropShow(false);
  if (e.dataTransfer.files && e.dataTransfer.files.length) caAddFiles(e.dataTransfer.files);
});

// ---------- The song ----------
function caSetSong(song) {
  caState.song = song;
  caSongRender();
  caGoRender();
}
async function caUploadSong(file) {
  if (!file) return;
  const maxMb = (aibState.data && aibState.data.max_song_mb) || 60;
  if (file.size > maxMb * 1024 * 1024) { caSetSong({ name: file.name, error: `over ${maxMb} MB` }); return; }
  const song = { name: file.name, path: null, uploading: true, error: null };
  caSetSong(song);
  try {
    const res = await fetch(`/api/ai-cloud/music?file_name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file, headers: { 'Content-Type': file.type || 'application/octet-stream' }, credentials: 'same-origin' });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Upload failed (${res.status})`);
    song.path = body.path;
  } catch (err) {
    song.error = err.message;
  }
  song.uploading = false;
  if (caState.song === song) caSetSong(song);
}

// ---------- Make ad ----------
async function caMake() {
  if (caState.making || caMissing()) return;
  const field = (id) => document.getElementById(id).value;
  caState.making = true;
  caGoRender();
  try {
    await api('/ai-uploads/make', {
      method: 'POST',
      body: JSON.stringify({
        name: field('ca-name'), kind: caState.kind, style: field('ca-style'), hook: field('ca-hook'), notes: field('ca-notes'), music_path: caState.song ? caState.song.path : null,
      }),
    });
    // a clean page for the next lot
    caState.local.forEach((l) => { if (l.url) URL.revokeObjectURL(l.url); if (l.thumbUrl) URL.revokeObjectURL(l.thumbUrl); });
    Object.assign(caState, { clips: [], local: new Map(), queue: [], song: null });
    ['ca-name', 'ca-style', 'ca-hook', 'ca-notes'].forEach((id) => { document.getElementById(id).value = ''; });
    caPickKind(null);
    caSongRender();
    toast("Your ad is being made. It shows here when it's ready (usually about 10 minutes).");
  } catch (err) {
    toast(err.message, true);
  }
  caState.making = false;
  await loadAiBuilderPage();
}

// ---------- The ads ----------
const caSetOf = (job) => Number(job.brief && job.brief.cloud && job.brief.cloud.upload_set) || 0;
// [[newest job, …earlier ones made from the same clips], …], the newest clips first
function caSets(jobs) {
  const sets = new Map();
  jobs.forEach((j) => { const id = caSetOf(j); if (!sets.has(id)) sets.set(id, []); sets.get(id).push(j); });
  return [...sets.entries()].map(([id, list]) => ({ id, jobs: list }));
}
const caPicked = () => ((aibState.data && aibState.data.jobs) || []).flatMap((j) => j.videos).filter((v) => v.picked && !v.hidden_at && !aimInMetaOrSending(v));
const caCanSend = () => !(typeof state !== 'undefined' && (state.restrictedModules || []).includes('meta-upload'));

function caAdsRender() {
  const box = document.getElementById('ca-ads');
  if (!box) return;
  const active = document.activeElement;
  if (box.contains(active) && aicTyping(active)) return; // someone is saying what to change: left alone until they're done
  const d = aibState.data;
  if (!d.jobs.length) { box.innerHTML = '<div class="aib-empty">Your ads show here once they\'re made.</div>'; return; }
  const picked = caPicked().length;
  const offline = !d.worker.online && d.jobs.some(aicBusy) ? '<div class="aib-banner quiet">The video maker is offline right now. Ads you asked for are made as soon as it\'s back.</div>' : '';
  const send = caCanSend()
    ? `<button type="button" class="btn btn-primary btn-sm" onclick="caSend(this)" ${picked && !caState.sending ? '' : 'disabled'} title="They open in Meta Upload, where you say what each is for and check everything before it goes.">Send ${picked || ''} to Meta</button>` : '';
  box.innerHTML = `<div class="ca-ads-head"><h2 class="aib-h2">Your ads</h2><span class="aib-muted">${send ? 'Tick Pick on the ones you want, then send them.' : ''}</span>${send}</div>${offline}
    ${caSets(d.jobs).map(caSetHtml).join('')}`;
}

function caSetHtml({ id, jobs }) {
  const latest = jobs[0];
  const c = latest.brief.cloud;
  const style = c.concept_name === 'AI Pick' ? 'AI picks the style' : c.concept_name;
  const again = ['failed', 'cancelled'].includes(latest.status)
    ? `<button type="button" class="btn btn-ghost btn-sm" onclick="caRetry(${latest.id})" ${caState.retrying.has(latest.id) ? 'disabled' : ''}>Try again</button>` : '';
  return `<div class="aib-card ca-set">
    <div class="ca-set-head"><h3 class="aib-h3">${escapeHtml(c.product_name || latest.folder_name)}</h3><span class="aib-muted">${[c.upload_kind, c.clip_count ? caPlural(c.clip_count, 'clip') : '', style].filter(Boolean).map(escapeHtml).join(' · ')}</span>${again}</div>
    ${aicRunsHtml(jobs, { earlierOpen: aibState.showEarlier.has(id), toggleEarlier: `caToggleEarlier(${id})` })}
  </div>`;
}

function caToggleEarlier(id) {
  if (aibState.showEarlier.has(id)) aibState.showEarlier.delete(id); else aibState.showEarlier.add(id);
  caAdsRender();
}

async function caRetry(jobId) {
  if (caState.retrying.has(jobId)) return;
  caState.retrying.add(jobId);
  caAdsRender();
  try {
    await api('/ai-uploads/retry', { method: 'POST', body: JSON.stringify({ job_id: jobId }) });
    toast('Trying again. It shows here when it\'s ready.');
  } catch (err) {
    toast(err.message, true);
  }
  caState.retrying.delete(jobId);
  await loadAiBuilderPage();
}

// The picked ads go on the Meta Upload page, where what each is for gets picked, and are sent from there like any other video.
async function caSend() {
  const ids = caPicked().map((v) => v.id);
  if (!ids.length || caState.sending) return;
  caState.sending = true;
  caAdsRender();
  try {
    await api('/meta-upload/from-ads', { method: 'POST', body: JSON.stringify({ video_ids: ids }) });
    switchTab('meta-upload');
    toast(`Say what ${ids.length === 1 ? "it's" : "they're"} for, then press Send.`);
  } catch (err) {
    toast(err.message, true);
  }
  caState.sending = false;
  caAdsRender();
}
