// AI Ads Builder page (v3.1.0; several ads at once since v3.1.1). Upload your own clips, say what's in them, press Make ads.
// (WNDRR, 29 Dec 2026: "its for like random uploads, so lets have it so you just upload what you want rather than the dropbox making the
// folder and finding it", then "would be good if i can upload footage and put the in for on for more than one video i need to make, press make
// ads and it makes all 10 ... and then i can send my edits for all of them and press edit ads and it does them all".)
// Each ad being set up is a card with its own clips and details (a set on the server, src/routes/aiUploads.js). The clips go to Dropbox in
// pieces, the same way as Meta Upload (muSendFile in metaUpload.js), and the cloud video maker makes 1 ad from each card. The ads are shown,
// picked and made again with the same parts as Upcoming Drops (aiBuilder.js), except that everything written for them goes with one Edit ads.

const caState = {
  ads: [], // the ads being set up (caNewAd)
  nextKey: 1,
  loaded: false,
  rev: 0, // goes up with every change made here, so an older answer from the server never undoes one
  local: new Map(), // clip id -> { file, url, thumbUrl, progress, waiting, error, cancelled }
  queue: [], // clip ids waiting their turn to upload
  uploading: 0, // how many are on their way (CA_LANES at most)
  adding: 0, // files being looked at before they're on a card
  turn: null, // files are looked at one lot after another (a folder fills several cards at once)
  fileFor: null, // the card "choose files" was pressed on
  making: false,
  editing: null, // { at, of } while Edit ads is sending
  sending: false,
  retrying: new Set(),
};
const CA_EXT = ['.mp4', '.mov', '.m4v'];
const CA_PHOTO_EXT = ['.jpg', '.jpeg', '.png', '.heic', '.heif', '.webp', '.gif'];
const CA_MAX_BYTES = 4 * 1024 * 1024 * 1024;
const CA_LANES = 2; // clips sent at once (v3.1.4): a short clip doesn't wait for a long one, and there's always one on its way
const CA_GOING_KEY = 'wndrr-clip-ads-going'; // the ads asked for while their clips were uploading, so a refresh doesn't forget them
const CA_GOING_MS = 12 * 60 * 60 * 1000;
const CA_MINUTES_EACH = 3; // how long the video maker takes over one ad (they're made one after another)
const CA_MINUTES_MIXED = 6; // v3.3.0: a mixed edit looks at its own work before it's made
const caMinutes = (mixed) => (mixed ? CA_MINUTES_MIXED : CA_MINUTES_EACH);
const caIsMixed = (style) => Boolean(style && aibState.data && style === aibState.data.mixed_style);

const caOnScreen = () => {
  const panel = document.getElementById('tab-ai-builder');
  return Boolean(panel && panel.classList.contains('active'));
};
const caPlural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const caEl = (id) => document.getElementById(id);

// One ad being set up. id: its set on the server, once there's something to keep. going: Make ads was pressed, and it starts as soon as its
// clips are in. starting: being asked for right now.
const caNewAd = (more = {}) => ({
  key: `n${caState.nextKey++}`, id: null, open: true, clips: [], adding: 0, name: '', kind: null, style: '', count: 1, hook: '', notes: '', song: null,
  going: false, starting: false, gone: false, error: '', ...more,
});
const caAd = (key) => caState.ads.find((a) => a.key === key) || null;
const caAdOfClip = (id) => caState.ads.find((a) => a.clips.some((c) => c.id === id)) || null;
const caClip = (id) => caState.ads.flatMap((a) => a.clips).find((c) => c.id === id) || null;
const caMaxAds = () => (aibState.data && aibState.data.max_ads) || 20;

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
  const root = caEl('aib-root');
  if (!aibState.data) root.innerHTML = '<div class="aib-card aib-muted">Loading…</div>';
  const rev = caState.rev;
  let data;
  let kept = [];
  try {
    if (!caState.loaded) kept = await upFiles.list(); // v3.1.4: what was uploading before a refresh (uploads.js)
    data = await api('/ai-uploads');
  } catch (err) {
    if (!aibState.data) root.innerHTML = `<div class="aib-banner warn">${escapeHtml(err.status === 403 ? "You don't have access to the AI Ads Builder. An admin can switch it on in Settings › Users." : err.message)}</div>`;
    caSchedule(); // a blip while the page is open: what's on it stays, and it looks again
    return;
  }
  aibState.data = data;
  const idle = !caState.uploading && !caState.queue.length && !caState.adding && !caState.making && rev === caState.rev;
  if (!caState.loaded) caPickUp(data.ads, kept);
  if (!caState.loaded || idle) caMerge(data.ads);
  if (!caState.loaded) { caGoingAgain(); caEditsRestore(data.jobs); }
  caState.loaded = true;
  renderAiBuilder();
  caSchedule();
  caNextUpload();
  caPump();
}

// v3.1.4: after a refresh, the clips that were still uploading carry on from where they were, and the ads asked for still start when they're in.
function caPickUp(list, kept) {
  const clips = list.flatMap((s) => s.clips).filter((c) => c.upload_status !== 'ready');
  upWanted(kept, 'clip-', new Map(clips.map((c) => [`clip-${c.id}`, Number(c.size)]))).forEach((file, key) => {
    const id = Number(key.slice(5));
    if (!caState.local.has(id)) caAttach(clips.find((c) => c.id === id), file);
  });
}
function caGoingAgain() {
  let asked = {};
  try { asked = JSON.parse(localStorage.getItem(CA_GOING_KEY) || '{}') || {}; } catch { /* private mode */ }
  caState.ads.forEach((ad) => { if (ad.id && Date.now() - Number(asked[ad.id] || 0) < CA_GOING_MS && !caNeed(ad)) Object.assign(ad, { going: true, open: false }); });
  caGoingKeep();
}
function caGoingKeep() {
  const ids = caState.ads.filter((a) => a.id && (a.going || a.starting)).map((a) => [a.id, Date.now()]);
  try { localStorage.setItem(CA_GOING_KEY, JSON.stringify(Object.fromEntries(ids))); } catch { /* private mode */ }
}

// The server's list of the ads being set up, joined with what's on the page. Anything typed here stays as it is; only the clips are taken over,
// and ads made or taken off in another window go.
function caMerge(list) {
  const there = new Set(list.map((s) => s.id));
  caState.ads = caState.ads.filter((a) => !a.id || there.has(a.id));
  list.forEach((s) => {
    const clips = s.clips.filter((c) => !(caState.local.get(c.id) || {}).cancelled);
    const ad = caState.ads.find((a) => a.id === s.id);
    if (ad) { ad.clips = clips; return; }
    const fresh = caNewAd({ id: s.id, ...s.details, clips });
    if (caBlank(fresh) && caState.ads.some(caBlank)) return;
    fresh.open = Boolean(caNeed(fresh));
    caState.ads.push(fresh);
  });
  if (!caState.ads.length) caState.ads.push(caNewAd());
}

// Refresh while the page is open: quickly while an ad is being made (or on its way to Meta), slowly otherwise.
function caSchedule() {
  clearTimeout(aibState.timer);
  if (!caOnScreen()) return;
  const jobs = (aibState.data && aibState.data.jobs) || [];
  const busy = jobs.some((j) => aicBusy(j) || j.videos.some(aimBusyVideo));
  aibState.timer = setTimeout(() => {
    if (!caOnScreen()) return;
    if (document.hidden || caState.making || caState.editing) caSchedule();
    else loadAiBuilderPage();
  }, busy ? 8000 : 30000);
}

// What's typed and picked for an ad is kept on the server a moment after it changes, so a refresh doesn't lose ten ads' worth of typing.
const caDetails = (ad) => ({ name: ad.name, kind: ad.kind, style: ad.style, count: ad.count, hook: ad.hook, notes: ad.notes, song: ad.song && ad.song.path ? { name: ad.song.name, path: ad.song.path } : null });
function caEnsure(ad) {
  if (ad.id) return Promise.resolve(ad.id);
  if (!ad.creating) {
    ad.creating = api('/ai-uploads/ads', { method: 'POST', body: JSON.stringify(caDetails(ad)) })
      .then((r) => { ad.id = r.id; return r.id; })
      .finally(() => { ad.creating = null; });
  }
  return ad.creating;
}
function caChanged(ad) {
  caState.rev += 1;
  ad.error = '';
  caHeadRender(ad);
  caGoRender();
  clearTimeout(ad.timer);
  ad.timer = setTimeout(async () => {
    if (ad.gone || ad.starting) return;
    try {
      if (!ad.id) await caEnsure(ad);
      else await api(`/ai-uploads/ads/${ad.id}`, { method: 'PUT', body: JSON.stringify(caDetails(ad)) });
    } catch { /* still on the page, and Make ads sends it all again */ }
  }, 700);
}

// ---------- Drawing ----------
// Each card is drawn once and left alone, so nothing typed or picked is lost; its heading, clips and song, the buttons and the ads are redrawn.
function renderAiBuilder() {
  const root = caEl('aib-root');
  const d = aibState.data;
  if (!root || !d) return;
  aicWorkerPill(caEl('aib-mac-pill'), d.worker);
  if (!d.dropbox.connected) {
    root.innerHTML = '<div class="aib-banner warn">Dropbox isn\'t connected yet, so clips can\'t be uploaded. An admin connects it once, from any product in Upcoming Drops.</div>';
    return;
  }
  if (!document.getElementById('ca-form')) {
    root.innerHTML = `<div class="ca-form" id="ca-form">
        <input type="file" id="ca-file" accept="video/mp4,video/quicktime,.mp4,.mov,.m4v" multiple hidden onchange="caAddFiles(this.files, caAd(caState.fileFor)); this.value = ''">
        <input type="file" id="ca-folder" webkitdirectory hidden onchange="caFolderPicked(this.files); this.value = ''">
        <div id="ca-stopped" class="aib-banner warn ca-stopped" hidden></div>
        <div id="ca-cards" class="ca-cards"></div>
        <div class="ca-go">
          <button type="button" class="btn btn-ghost ca-add" id="ca-add" onclick="caAddAd()">+ Add another ad</button>
          <span class="aib-muted" id="ca-why"></span>
          <button type="button" class="btn btn-primary" id="ca-make" onclick="caMakeAll()">Make ad</button>
        </div>
      </div>
      <div id="ca-bar" class="ca-bar"></div>
      <div id="ca-ads" class="ca-ads"></div>`;
  }
  caCardsRender();
  caAdsRender();
  caBarRender();
}

function caCardsRender() {
  const box = caEl('ca-cards');
  if (!box) return;
  [...box.children].forEach((el) => { if (!caAd(el.dataset.key)) el.remove(); });
  caState.ads.forEach((ad, i) => {
    let el = caEl(`ca-ad-${ad.key}`);
    if (!el) {
      box.insertAdjacentHTML('beforeend', caCardHtml(ad));
      el = caEl(`ca-ad-${ad.key}`);
      caSongRender(ad);
    }
    if (box.children[i] !== el) box.insertBefore(el, box.children[i]);
    caHeadRender(ad);
    caClipsRender(ad);
  });
  box.classList.toggle('one', caState.ads.length === 1); // one ad: just the form, no heading to fold it with
  caGoRender();
}

function caCardHtml(ad) {
  const d = aibState.data;
  const k = ad.key;
  const style = ad.style === d.mixed_style || d.styles.includes(ad.style) ? ad.style : (ad.style = '');
  const counts = Array.from({ length: d.max_takes || 1 }, (_, i) => i + 1);
  return `<section class="aib-card ca-ad" id="ca-ad-${k}" data-key="${k}">
    <div class="ca-ad-head" id="ca-head-${k}"></div>
    <div class="ca-ad-body">
    <div class="mu-drop"><div class="mu-drop-box">
      <div class="mu-drop-title">Drag your clips or a whole folder here</div>
      <div class="aib-muted">or <button type="button" class="aib-link mu-choose" onclick="caChoose('${k}')">choose clips</button> or <button type="button" class="aib-link mu-choose" onclick="caChooseFolder('${k}')">choose a folder</button> · MP4 or MOV, up to ${d.max_clips} clips an ad.</div>
      <div class="aib-muted">A folder sorted by video type (In the Wild, Styling, Concrete Drop…) sets up an ad for each type.</div>
    </div></div>
    <div id="ca-clips-${k}" class="ca-clips" hidden></div>
    <div class="ca-fields">
      <label class="aim-label ca-wide" for="ca-name-${k}">What's in the clips?
        <input type="text" class="aic-input" id="ca-name-${k}" maxlength="80" value="${aibAttr(ad.name)}" placeholder="e.g. Rodeo Cap, black" oninput="caField('${k}', 'name', this.value)"></label>
      <div class="aim-label ca-wide" role="radiogroup" aria-labelledby="ca-kind-label-${k}"><span id="ca-kind-label-${k}">Which folder? <span class="aib-muted">(in Dropbox, in ${escapeHtml(d.folder)})</span></span>
        <div class="ca-kinds" id="ca-kinds-${k}">${d.kinds.map((x) => `<button type="button" class="ca-kind" role="radio" aria-checked="${x.key === ad.kind}" data-kind="${aibAttr(x.key)}" onclick="caPickKind('${k}', '${aibAttr(x.key)}')">${escapeHtml(x.label)}</button>`).join('')}</div></div>
      <label class="aim-label" for="ca-style-${k}"><span>Edit style</span>
        <select class="aic-input" id="ca-style-${k}" onchange="caField('${k}', 'style', this.value)"><option value="">Let the AI pick</option>${d.mixed_style ? `<option value="${aibAttr(d.mixed_style)}"${style === d.mixed_style ? ' selected' : ''}>Mixed: different kinds of clips</option>` : ''}${d.styles.map((s) => `<option value="${aibAttr(s)}"${s === style ? ' selected' : ''}>${escapeHtml(s)}</option>`).join('')}</select></label>
      <div class="aim-label" role="radiogroup" aria-labelledby="ca-count-label-${k}"><span id="ca-count-label-${k}">How many videos? <span class="aib-muted">(each one different)</span></span>
        <div class="ca-kinds" id="ca-count-${k}">${counts.map((n) => `<button type="button" class="ca-kind" role="radio" aria-checked="${n === ad.count}" data-count="${n}" onclick="caPickCount('${k}', ${n})">${n}</button>`).join('')}</div></div>
      <label class="aim-label" for="ca-hook-${k}"><span>Hook text <span class="aib-muted">(optional)</span></span>
        <input type="text" class="aic-input" id="ca-hook-${k}" maxlength="150" value="${aibAttr(ad.hook)}" placeholder="Blank = one from your best ads" oninput="caField('${k}', 'hook', this.value)"></label>
      <div class="aim-label"><span>Song <span class="aib-muted">(optional)</span></span><div id="ca-song-${k}"></div></div>
      <div class="aib-muted ca-wide ca-first" id="ca-first-${k}" hidden></div>
      <label class="aim-label ca-wide" for="ca-notes-${k}"><span>Anything else the AI should know? <span class="aib-muted">(optional)</span></span>
        <textarea class="aic-input" id="ca-notes-${k}" rows="2" maxlength="2000" placeholder="Say it like you would to a person, e.g. start with the camo pair, use a harder rap song, don't show the back" oninput="caField('${k}', 'notes', this.value)">${escapeHtml(ad.notes)}</textarea></label>
    </div>
    </div>
  </section>`;
}

function caField(key, field, value) {
  const ad = caAd(key);
  if (!ad) return;
  ad[field] = value;
  caChanged(ad);
}

// Which folder inside CORE & UGC the clips and the ad go in. Asked for the first ad; one added after it starts with the same folder.
function caPickKind(key, kind) {
  document.querySelectorAll(`#ca-kinds-${key} .ca-kind`).forEach((b) => b.setAttribute('aria-checked', String(b.dataset.kind === kind)));
  caField(key, 'kind', kind);
}

// v3.3.0: how many different videos to make from the clips.
function caPickCount(key, count) {
  document.querySelectorAll(`#ca-count-${key} .ca-kind`).forEach((b) => b.setAttribute('aria-checked', String(Number(b.dataset.count) === count)));
  caField(key, 'count', count);
}
const caVideos = (ad) => Math.max(1, Number(ad.count) || 1);
// A hook line or song given goes on the first video only, so it says so when there are more.
function caFirstRender(ad) {
  const box = caEl(`ca-first-${ad.key}`);
  if (!box) return;
  const given = [ad.hook.trim() ? 'hook text' : '', ad.song ? 'song' : ''].filter(Boolean);
  box.hidden = caVideos(ad) < 2 || !given.length;
  box.textContent = box.hidden ? '' : `Your ${given.join(' and ')} ${given.length > 1 ? 'go' : 'goes'} on the first video. The other${caVideos(ad) > 2 ? 's get their' : ' gets its'} own.`;
}

// The heading: which ad it is and what it still needs. Pressing it folds the card away, or opens it.
function caHeadRender(ad) {
  const box = caEl(`ca-head-${ad.key}`);
  const card = caEl(`ca-ad-${ad.key}`);
  if (!box || !card) return;
  caFirstRender(ad);
  const n = caState.ads.indexOf(ad) + 1;
  const only = caState.ads.length === 1;
  const need = caNeed(ad);
  const wait = caWait(ad);
  const state = ad.starting ? ['busy', 'Starting…']
    : ad.going ? ['busy', 'Starts when its clips are in']
      : caBlank(ad) ? ['', 'Empty']
        : ad.error ? ['fail', "Didn't start"] : need ? ['wait', need]
          : wait ? ['busy', wait] : ['done', 'Ready'];
  const kind = ((aibState.data && aibState.data.kinds) || []).find((x) => x.key === ad.kind);
  const about = [caIsMixed(ad.style) ? 'Mixed' : ad.style, kind ? kind.label : '', ad.clips.length ? caPlural(ad.clips.length, 'clip') : '', caVideos(ad) > 1 ? caPlural(caVideos(ad), 'video') : ''].filter(Boolean).join(' · ');
  const pics = ad.open ? '' : ad.clips.slice(0, 5).map((c) => { const src = caThumb(c); return src ? `<img src="${src}" alt="">` : ''; }).join('');
  card.classList.toggle('shut', !ad.open && !only);
  box.innerHTML = `<button type="button" class="ca-ad-fold" onclick="caFold('${ad.key}')" aria-expanded="${ad.open}" ${only ? 'hidden' : ''}>
      ${DPV_CHEVRON}<b>Ad ${n}</b><span class="ca-ad-name">${escapeHtml(ad.name.trim())}</span><span class="aib-muted">${escapeHtml(about)}</span><span class="ca-ad-pics">${pics}</span></button>
    ${only ? '' : `<span class="aib-chip ${state[0]}">${escapeHtml(state[1])}</span><button type="button" class="aib-link ca-ad-x" onclick="caRemoveAd('${ad.key}')" ${ad.starting ? 'disabled' : ''} aria-label="Take ad ${n} off">✕</button>`}
    ${ad.error ? `<div class="ca-ad-err">${escapeHtml(ad.error)}</div>` : ''}`;
}

function caFold(key) {
  const ad = caAd(key);
  if (!ad) return;
  ad.open = !ad.open;
  caHeadRender(ad);
}

// One more ad to set up. The finished ones fold away, so there's one to look at.
function caAddAd() {
  if (caState.ads.length >= caMaxAds()) { toast(`Up to ${caMaxAds()} ads at once. Make these first, then add more.`, true); return null; }
  const last = caState.ads[caState.ads.length - 1];
  caState.ads.forEach((a) => { if (!caBlank(a) && !caNeed(a)) a.open = false; });
  const ad = caNewAd({ kind: last ? last.kind : null });
  caState.ads.push(ad);
  caState.rev += 1;
  caCardsRender();
  const el = caEl(`ca-ad-${ad.key}`);
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  return ad;
}

async function caRemoveAd(key) {
  const ad = caAd(key);
  if (!ad || ad.starting) return;
  const n = ad.clips.length;
  if (n && !(await confirmDialog(`Take “${ad.name.trim() || `Ad ${caState.ads.indexOf(ad) + 1}`}” off this page? ${n === 1 ? 'Its clip stays' : `Its ${n} clips stay`} in Dropbox, in NOT USED.`, { okLabel: 'Take it off' }))) return;
  if (ad.starting || !caAd(key)) return; // it started, or went, while that was being asked
  caLetGo(ad);
  caCardsRender();
  try {
    if (ad.creating) await ad.creating.catch(() => {});
    if (ad.id) await api(`/ai-uploads/ads/${ad.id}`, { method: 'DELETE' });
  } catch (err) {
    if (err.status !== 404) toast(err.message, true);
  }
}

// Off the page: its uploads stop and its pictures are let go of.
function caLetGo(ad) {
  ad.gone = true;
  clearTimeout(ad.timer);
  caState.rev += 1;
  caState.ads = caState.ads.filter((a) => a !== ad);
  const ids = new Set(ad.clips.map((c) => c.id));
  caState.queue = caState.queue.filter((id) => !ids.has(id));
  ad.clips.forEach((c) => {
    const local = caState.local.get(c.id) || {};
    local.cancelled = true;
    upFiles.drop(`clip-${c.id}`);
    caState.local.set(c.id, local);
    if (local.url) URL.revokeObjectURL(local.url);
    if (local.thumbUrl) URL.revokeObjectURL(local.thumbUrl);
  });
  if (!caState.ads.length) caState.ads.push(caNewAd());
  if (caState.ads.length === 1) caState.ads[0].open = true;
}

const caReady = (c) => c.upload_status === 'ready';
const caThumb = (c) => (caState.local.get(c.id) || {}).thumbUrl || (c.has_thumb ? `/api/ai-uploads/videos/${c.id}/thumb` : '');

function caClipsRender(ad) {
  const box = caEl(`ca-clips-${ad.key}`);
  if (!box) return;
  box.hidden = !ad.clips.length && !ad.adding;
  const total = ad.clips.reduce((n, c) => n + Number(c.size), 0);
  box.innerHTML = box.hidden ? '' : `
    <div class="ca-clips-head"><b>${caPlural(ad.clips.length, 'clip')}</b>${total ? `<span class="aib-muted">${muSize(total)}</span>` : ''}${ad.adding ? `<span class="aib-muted">Adding ${ad.adding} more…</span>` : ''}</div>
    <div class="ca-clip-grid">${ad.clips.map(caClipHtml).join('')}</div>`;
}

function caClipHtml(c) {
  const local = caState.local.get(c.id) || {};
  const pct = local.progress != null ? local.progress : Math.round((c.uploaded_bytes / Math.max(1, c.size)) * 100);
  const src = caThumb(c);
  let state = '';
  if (local.error) state = `<span class="ca-clip-bad" title="${aibAttr(local.error)}">Stopped: ${escapeHtml(local.error)}</span><button type="button" class="aib-link" onclick="caRetryClip(${c.id})">Try again</button>`;
  else if (!caReady(c) && !local.file) state = '<span class="ca-clip-bad">Stopped part-way. Drag it in again to carry on.</span>';
  else if (!caReady(c) && local.elsewhere) state = '<span class="aib-muted">Uploading in another window of the app</span>';
  else if (!caReady(c)) state = `<div class="mu-progress ca-progress" aria-label="Uploading"><div class="mu-bar" id="ca-bar-${c.id}" style="width:${pct}%"></div></div><span class="aib-muted" id="ca-pct-${c.id}">${local.offline ? 'No connection. It carries on by itself.' : local.waiting ? 'Waiting…' : `${pct}%`}</span>`;
  else state = `<span class="aib-muted">${[muDuration(c.seconds), muSize(c.size)].filter(Boolean).join(' · ')}</span>`;
  const canPlay = Boolean(local.url) || caReady(c);
  return `<div class="ca-clip${caReady(c) ? '' : ' busy'}">
    <button type="button" class="ca-clip-thumb" onclick="caPlay(${c.id})" ${canPlay ? '' : 'disabled'} aria-label="Play ${aibAttr(c.file_name)}">${src ? `<img src="${src}" alt="">` : ''}<span class="aib-play">${AIB_PLAY_SVG}</span></button>
    <button type="button" class="ca-clip-x" onclick="caRemove(${c.id})" title="Take this clip off" aria-label="Take ${aibAttr(c.file_name)} off">✕</button>
    <div class="ca-clip-name" title="${aibAttr(c.file_name)}">${escapeHtml(c.file_name)}</div>
    <div class="ca-clip-state">${state}</div>
  </div>`;
}

function caSongRender(ad) {
  const el = caEl(`ca-song-${ad.key}`);
  if (!el) return;
  const s = ad.song;
  el.innerHTML = s
    ? `<div class="aic-song ca-song"><span class="aic-sh-file" title="${aibAttr(s.name)}">${escapeHtml(s.name)}</span>${s.uploading ? '<span class="aib-muted">Uploading…</span>' : ''}${s.error ? `<span class="aic-err">${escapeHtml(s.error)}</span>` : ''}${s.uploading ? '' : `<button type="button" class="aib-link aic-x" onclick="caSetSong('${ad.key}', null)" aria-label="Take the song off">✕</button>`}</div>`
    : `<div class="ca-song"><span class="aib-muted">Blank = the AI picks one</span><label class="btn btn-ghost btn-sm aic-upload">Upload song<input type="file" accept="${AIC_SONG_FILES}" hidden onchange="caUploadSong('${ad.key}', this.files[0]); this.value = ''"></label></div>`;
}

// Nothing on it yet: it's left out of Make ads and nobody is told off for it.
const caBlank = (ad) => !ad.clips.length && !ad.adding && !ad.name.trim() && !ad.hook.trim() && !ad.notes.trim() && !ad.song;
const caStuck = (c) => !caReady(c) && Boolean((caState.local.get(c.id) || {}).error || !(caState.local.get(c.id) || {}).file);

// What someone still has to do before this ad can be made, in a few words ('' = nothing).
function caNeed(ad) {
  if (!ad.clips.length && !ad.adding) return 'Add its clips';
  const wrong = ad.clips.filter(caStuck).length;
  if (wrong) return `${caPlural(wrong, 'clip')} didn't finish uploading`;
  if (!ad.name.trim()) return "Say what's in the clips";
  if (!ad.kind) return 'Pick which folder it goes in';
  if (ad.song && ad.song.error) return "The song didn't upload";
  return '';
}
// What it's waiting for by itself ('' = nothing).
function caWait(ad) {
  const left = ad.clips.filter((c) => !caReady(c) && !caStuck(c)).length + ad.adding;
  if (left) return `Uploading ${caPlural(left, 'clip')}…`;
  return ad.song && ad.song.uploading ? 'Uploading the song…' : '';
}

const caAbout = (minutes) => `${Math.max(5, Math.ceil(minutes / 5) * 5)} minutes`;
// "Ad 2" / "Ads 2 and 5" / "Ads 2, 5 and 7"
function caNumbers(ads) {
  const n = ads.map((a) => caState.ads.indexOf(a) + 1);
  return n.length === 1 ? `Ad ${n[0]}` : `Ads ${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
}

function caGoRender() {
  caStoppedRender();
  const btn = caEl('ca-make');
  if (!btn) return;
  const asked = caState.ads.filter((a) => a.going || a.starting);
  const here = caState.ads.filter((a) => !a.going && !a.starting && !caBlank(a));
  const can = here.filter((a) => !caNeed(a));
  const short = here.filter(caNeed);
  btn.disabled = !can.length;
  const total = can.reduce((n, a) => n + caVideos(a), 0); // v3.3.0: one card can ask for several videos
  btn.textContent = total > 1 ? `Make ${total} ads` : 'Make ad';
  const mins = can.reduce((n, a) => n + caVideos(a) * caMinutes(caIsMixed(a.style)), ((aibState.data && aibState.data.jobs) || []).filter(aicBusy).length * CA_MINUTES_EACH);
  let why = '';
  if (asked.length) why = `${caPlural(asked.length, 'ad')} ${asked.length === 1 ? 'starts by itself when its' : 'start by themselves when their'} clips are in. Keep the app open.`;
  else if (!here.length) why = 'Add your clips first.';
  else if (short.length && caState.ads.length === 1) why = `${caNeed(short[0])}.`;
  else if (short.length) why = short.length === 1 ? `${caNumbers(short)}: ${caNeed(short[0])}.` : `${short.length > 4 ? `${short.length} ads` : caNumbers(short)} aren't finished yet.`;
  else if (total === 1) why = `Usually ready in about ${caAbout(mins)}.`;
  else why = `Made one after another, about ${caAbout(mins)} for all ${total}.`;
  caEl('ca-why').textContent = why;
  caEl('ca-add').disabled = caState.ads.length >= caMaxAds();
}

// ---------- Adding clips ----------
function caChoose(key) {
  caState.fileFor = key;
  caEl('ca-file').click();
}

// v3.1.4: clips that stopped part-way (the browser had no copy of them) can all be dropped in at once, anywhere: each goes back to its own ad.
const caStopped = () => caState.ads.flatMap((a) => a.clips).filter((c) => !caReady(c) && !(caState.local.get(c.id) || {}).file);
function caStoppedRender() {
  const box = caEl('ca-stopped');
  if (!box) return;
  const n = caStopped().length;
  box.hidden = !n;
  box.innerHTML = n ? `<span><b>${n === 1 ? '1 clip' : `${n} clips`} stopped part-way.</b> ${n === 1 ? 'Drag it in here again and it carries on.' : 'Drag them all in here at once: each one goes back to its own ad and carries on.'}</span><button type="button" class="btn btn-ghost btn-sm" onclick="caChoose(null)">Choose ${n === 1 ? 'it' : 'them'}</button>` : '';
}
function caAttach(clip, file) {
  caState.local.set(clip.id, { file, url: URL.createObjectURL(file), thumb: null, thumbUrl: '', progress: Math.round((Number(clip.uploaded_bytes) / Math.max(1, file.size)) * 100), waiting: true, error: null });
  caState.queue.push(clip.id);
  upFiles.keep(`clip-${clip.id}`, file);
}
// -> the files that aren't one of the stopped clips. ad: the card they were dropped on, if any: its own clip comes first when two ads have the same one.
function caPutBack(files, ad = null) {
  const stopped = caStopped();
  let back = 0;
  const rest = files.filter((f) => {
    const same = stopped.filter((c) => c.file_name === f.name.trim().slice(0, 200) && Number(c.size) === f.size);
    if (!same.length || (ad && !same.some((c) => ad.clips.includes(c)) && ad.clips.some((c) => c.file_name === f.name && Number(c.size) === f.size))) return true;
    same.forEach((c) => { if (!(caState.local.get(c.id) || {}).file) { caAttach(c, f); back += 1; } });
    return false;
  });
  if (!back) return rest;
  caState.rev += 1;
  caCardsRender();
  caNextUpload();
  const left = caStopped().length;
  toast(`${caPlural(back, 'clip')} carrying on.${left ? ` ${left} still to drag in.` : ''}`);
  return rest;
}

async function caAddFiles(fileList, ad) {
  const files = caPutBack(Array.from(fileList || []), ad);
  if (!ad && files.length) toast(`${caPlural(files.length, 'file')} left out: not one of the clips that stopped. Add ${files.length === 1 ? 'it' : 'them'} to an ad instead.`, true);
  if (!ad || ad.starting) return;
  const good = files.filter((f) => !caFileProblem(f));
  const bad = files.filter((f) => caFileProblem(f));
  if (bad.length) toast(bad.length === 1 ? caFileProblem(bad[0]) : `${bad.length} files left out: only video clips (MP4 or MOV, up to 4 GB each) can go in here.`, true);
  if (!good.length) return;
  caState.adding += good.length;
  ad.adding += good.length;
  const before = caState.turn;
  let done;
  caState.turn = new Promise((r) => { done = r; });
  upKeepAwake('clips', true); // asked as they're dropped in: a moment later Safari says no
  const redraw = () => { caState.rev += 1; if (!ad.gone) { caHeadRender(ad); caClipsRender(ad); } caGoRender(); };
  redraw();
  await before;
  for (const file of good) {
    try {
      if (ad.gone) throw new Error('that ad was taken off.');
      const setId = await caEnsure(ad);
      const info = await muReadVideo(file, { stills: false });
      const { video, already } = await api('/ai-uploads/videos', { method: 'POST', body: JSON.stringify({ set_id: setId, file_name: file.name, size: file.size, seconds: info.seconds }) });
      const local = caState.local.get(video.id) || {};
      if (already) {
        toast(`“${file.name}” is already here.`);
        URL.revokeObjectURL(info.url);
      } else if ((local.file && !local.error) || ad.gone) {
        URL.revokeObjectURL(info.url); // the same file twice in one go: it's on its way
      } else {
        const at = ad.clips.findIndex((c) => c.id === video.id);
        if (at >= 0) ad.clips[at] = video; else ad.clips.push(video);
        caState.local.set(video.id, {
          file, url: info.url, thumb: info.thumb, thumbUrl: info.thumb ? URL.createObjectURL(info.thumb) : '',
          progress: Math.round((video.uploaded_bytes / file.size) * 100), waiting: true, error: null,
        });
        caState.queue.push(video.id);
        upFiles.keep(`clip-${video.id}`, file);
      }
    } catch (err) {
      toast(`“${file.name}”: ${err.message}`, true);
    }
    caState.adding -= 1;
    ad.adding -= 1;
    redraw();
    caNextUpload();
  }
  done();
  caPump();
}

// ---------- A whole folder (v3.3.2) ----------
// The folder names say which video types the clips are for (clipFolders.js), so each type gets a card of its own, filled in and ready for Make ads.
function caChooseFolder(key) {
  caState.fileFor = key;
  caEl('ca-folder').click();
}
function caFolderPicked(files) {
  caAddFolder(Array.from(files || []).map((file) => ({ file, path: file.webkitRelativePath || file.name })), caAd(caState.fileFor));
}
// What was dropped, folders opened all the way down -> [{ file, path }]
async function caReadEntries(entries) {
  const out = [];
  const look = async (entry) => {
    if (entry.isFile) { out.push({ file: await new Promise((ok, no) => { entry.file(ok, no); }), path: String(entry.fullPath || entry.name).replace(/^\//, '') }); return; }
    const reader = entry.createReader();
    for (;;) { // the browser hands them over a hundred at a time
      const some = await new Promise((ok, no) => { reader.readEntries(ok, no); });
      if (!some.length) return;
      for (const e of some) await look(e);
    }
  };
  for (const e of entries) await look(e);
  return out;
}
function caAddFolder(found, ad) {
  const d = aibState.data;
  const back = new Set(caPutBack(found.map((x) => x.file), ad));
  const clips = found.filter((x) => back.has(x.file) && !caFileProblem(x.file)); // a folder has all sorts in it: what isn't a clip is just left
  if (!clips.length) { if (back.size || !found.length) toast('There are no video clips (MP4 or MOV) in that folder.', true); return; }
  const plan = cfPlan(clips, { styles: d.styles, mixed: d.mixed_style, max: d.max_clips });
  const into = ad && !ad.going && !ad.starting && (plan.length === 1 || (!ad.clips.length && !ad.adding)) ? ad : null;
  const free = caState.ads.filter((a) => a !== into && caBlank(a));
  const room = caMaxAds() - caState.ads.length + free.length + (into ? 1 : 0);
  if (plan.length > room) {
    toast(`That folder has ${plan.length} ads in it, and ${room < caMaxAds() ? `there's room for ${room} more` : `${room} fit`} on the page at once. ${plan.length > caMaxAds() ? 'Add one product at a time.' : 'Make the ones here first.'}`, true);
    return;
  }
  const last = caState.ads[caState.ads.length - 1];
  const typed = into ? { name: into.name.trim(), notes: into.notes.trim() } : { name: '', notes: '' };
  const oneProduct = new Set(plan.map((g) => g.name)).size === 1;
  if (plan.length > 1) caState.ads.forEach((a) => { if (!caBlank(a) && !caNeed(a)) a.open = false; });
  plan.forEach((g, i) => {
    let card = i === 0 && into ? into : free.shift();
    if (!card) { card = caNewAd(); caState.ads.push(card); }
    card.name = card.name.trim() || (oneProduct && typed.name) || g.name;
    if (plan.length > 1 || !card.style) card.style = g.style;
    card.kind = card.kind || g.kind || (last && last.kind) || 'core';
    card.notes = [card.notes.trim() || typed.notes, g.note].filter((x, n, all) => x && all.indexOf(x) === n).join('\n').slice(0, 2000);
    card.open = plan.length === 1 || !card.name;
    const el = caEl(`ca-ad-${card.key}`);
    if (el) el.remove(); // drawn again with what's filled in
    caAddFiles(g.items.map((x) => x.file), card);
    caChanged(card);
  });
  caCardsRender();
  const over = plan.reduce((n, g) => n + g.over, 0);
  const what = plan.map((g) => `${g.label || g.name || 'your clips'} (${caPlural(g.items.length, 'clip')})`);
  toast(`${plan.length === 1 ? 'Set up 1 ad' : `Set up ${plan.length} ads`} from that folder: ${what.slice(0, 5).join(', ')}${what.length > 5 ? ` and ${what.length - 5} more` : ''}.${over ? ` ${caPlural(over, 'clip')} left out: ${d.max_clips} is the most for one ad.` : ''}`);
}

function caRetryClip(id) {
  const local = caState.local.get(id);
  const ad = caAdOfClip(id);
  if (!local || !local.file || !ad) return;
  Object.assign(local, { error: null, waiting: true });
  caState.queue.push(id);
  caHeadRender(ad);
  caClipsRender(ad);
  caGoRender();
  caNextUpload();
}

// Two clips at a time, in 8 MB pieces, like Meta Upload (uploads.js has what keeps them going).
function caNextUpload() {
  while (caState.uploading < CA_LANES && caState.queue.length) {
    const id = caState.queue.shift();
    const local = caState.local.get(id);
    const clip = caClip(id);
    if (!local || !clip || local.cancelled || local.sending || !local.file) continue;
    if (caReady(clip)) { upFiles.drop(`clip-${id}`); continue; } // another window finished it
    caState.uploading += 1;
    local.sending = true;
    caSendClip(id, clip, local).then(() => {
      caState.uploading -= 1;
      local.sending = false;
      caState.rev += 1;
      const ad = caAdOfClip(id);
      if (ad) { caHeadRender(ad); caClipsRender(ad); }
      caGoRender();
      caPump(); // its ad may have been waiting for just this
      caNextUpload();
    });
  }
  upKeepAwake('clips', caState.uploading > 0 || caState.adding > 0);
}

async function caSendClip(id, clip, local) {
  Object.assign(local, { waiting: false, offline: false });
  const say = (text) => { const pct = caEl(`ca-pct-${id}`); if (pct) pct.textContent = text; };
  try {
    const out = await upAlone(`clip-${id}`, async () => {
      if (local.elsewhere) { local.elsewhere = false; if (caAdOfClip(id)) caClipsRender(caAdOfClip(id)); }
      if (!local.thumb && !clip.has_thumb && !document.hidden) { // picked up after a refresh, before its still was taken
        const info = await muReadVideo(local.file, { stills: false });
        URL.revokeObjectURL(info.url);
        if (info.thumb) Object.assign(local, { thumb: info.thumb, thumbUrl: URL.createObjectURL(info.thumb) });
      }
      if (local.thumb && !clip.has_thumb) { // first, so it's still there if the upload is finished another day
        await fetch(`/api/ai-uploads/videos/${id}/thumb`, { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'image/jpeg' }, body: local.thumb, signal: AbortSignal.timeout(UP_STALL_MS) })
          .then((r) => { if (r.ok) clip.has_thumb = true; }).catch(() => {});
      }
      await muSendFile({
        base: '/api/ai-uploads',
        id,
        file: local.file,
        offset: Number(clip.uploaded_bytes) || 0,
        cancelled: () => local.cancelled,
        patient: true,
        waiting: (yes) => { local.offline = yes; if (yes) say('No connection. It carries on by itself.'); },
        show: (done, bytes) => {
          local.progress = done;
          clip.uploaded_bytes = bytes;
          const bar = caEl(`ca-bar-${id}`);
          if (bar) bar.style.width = `${done}%`;
          if (!local.offline) say(`${done}%`);
        },
      });
    });
    if (local.cancelled) return;
    if (out === UP_ELSEWHERE) {
      local.elsewhere = true;
      setTimeout(() => { if (!local.cancelled) { caState.queue.push(id); caNextUpload(); } }, 5000); // looked at again soon: that window may be closed
      return;
    }
    Object.assign(clip, { upload_status: 'ready', uploaded_bytes: clip.size });
    upFiles.drop(`clip-${id}`);
  } catch (err) {
    if (!local.cancelled) local.error = err.message;
  }
}

async function caRemove(id) {
  const ad = caAdOfClip(id);
  if (!ad || ad.starting) return;
  const local = caState.local.get(id) || {};
  const at = ad.clips.findIndex((c) => c.id === id);
  const [clip] = ad.clips.splice(at, 1);
  local.cancelled = true;
  upFiles.drop(`clip-${id}`);
  caState.local.set(id, local);
  caState.queue = caState.queue.filter((x) => x !== id);
  const redraw = () => { caState.rev += 1; caHeadRender(ad); caClipsRender(ad); caGoRender(); };
  redraw();
  try {
    await api(`/ai-uploads/videos/${id}`, { method: 'DELETE' });
    if (local.url) URL.revokeObjectURL(local.url);
    if (local.thumbUrl) URL.revokeObjectURL(local.thumbUrl);
    caPump();
  } catch (err) {
    if (err.status === 404) return; // gone already
    local.cancelled = false;
    if (!caReady(clip) && local.file) { local.error = 'try again'; }
    ad.clips.splice(Math.min(at, ad.clips.length), 0, clip);
    redraw();
    toast(err.message, true);
  }
}

function caPlay(id) {
  const c = caClip(id);
  const local = caState.local.get(id) || {};
  const video = caEl('aib-player-video');
  video.src = local.url || `/api/ai-uploads/videos/${id}/play`;
  caEl('aib-player-caption').textContent = c ? c.file_name : '';
  caEl('aib-player').hidden = false;
  video.play().catch(() => {});
}

// Clips dropped anywhere on the page are taken (not opened by the browser in place of the app): on a card, they're that ad's; on Add another ad,
// a new one's; anywhere else, the only ad's, or the first one with no clips yet, or a new one's.
const caDropOn = (e) => caOnScreen() && muHasFiles(e) && Boolean(caEl('ca-form'));
const caUnder = (e) => (e.target && e.target.closest ? e.target.closest('.ca-ad, .ca-add') : null);
const caDropShow = (el) => document.querySelectorAll('.ca-ad, .ca-add').forEach((x) => x.classList.toggle('over', x === el));
function caDropAd(el) {
  if (el && el.dataset.key) return caAd(el.dataset.key);
  if (el) return caAddAd();
  if (caState.ads.length === 1) return caState.ads[0];
  return caState.ads.find((a) => !a.clips.length && !a.adding) || caAddAd();
}
document.addEventListener('dragover', (e) => { if (caDropOn(e)) { e.preventDefault(); caDropShow(caUnder(e) || (caState.ads.length === 1 ? caEl(`ca-ad-${caState.ads[0].key}`) : null)); } });
document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) caDropShow(null); });
document.addEventListener('drop', (e) => {
  if (!caDropOn(e)) return;
  e.preventDefault();
  caDropShow(null);
  const under = caUnder(e);
  const entries = Array.from(e.dataTransfer.items || []).map((x) => (x.kind === 'file' && x.webkitGetAsEntry ? x.webkitGetAsEntry() : null)).filter(Boolean); // now: it's gone a moment later
  if (entries.some((x) => x.isDirectory)) {
    upKeepAwake('clips', true); // asked as it's dropped, like caAddFiles
    const ad = under && under.dataset.key ? caAd(under.dataset.key) : caState.ads.find((a) => !a.clips.length && !a.adding) || null;
    caReadEntries(entries).then((found) => caAddFolder(found, ad)).catch(() => toast("That folder couldn't be opened. Try “choose a folder” instead.", true)).finally(caNextUpload);
    return;
  }
  const files = caPutBack(Array.from(e.dataTransfer.files || []), under && under.dataset.key ? caAd(under.dataset.key) : null);
  if (files.length) caAddFiles(files, caDropAd(under));
});
// Closing or reloading the app stops the uploads, and the ads waiting for them: it asks first.
window.addEventListener('beforeunload', (e) => {
  if (caState.uploading || caState.adding || caState.making || caState.editing || caState.ads.some((a) => a.going)) { e.preventDefault(); e.returnValue = ''; }
});

// ---------- The song ----------
function caSetSong(key, song) {
  const ad = caAd(key);
  if (!ad) return;
  ad.song = song;
  caSongRender(ad);
  caChanged(ad);
  caPump();
}
async function caUploadSong(key, file) {
  if (!file) return;
  const maxMb = (aibState.data && aibState.data.max_song_mb) || 60;
  if (file.size > maxMb * 1024 * 1024) { caSetSong(key, { name: file.name, error: `over ${maxMb} MB` }); return; }
  const song = { name: file.name, path: null, uploading: true, error: null };
  caSetSong(key, song);
  try {
    const res = await fetch(`/api/ai-cloud/music?file_name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file, headers: { 'Content-Type': file.type || 'application/octet-stream' }, credentials: 'same-origin' });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Upload failed (${res.status})`);
    song.path = body.path;
  } catch (err) {
    song.error = err.message;
  }
  song.uploading = false;
  if (caAd(key) && caAd(key).song === song) caSetSong(key, song);
}

// ---------- Make ads ----------
// Every ad that has all it needs. One whose clips are still uploading is asked for too, and starts by itself when they're in.
function caMakeAll() {
  caState.ads.filter((a) => !a.going && !a.starting && !caBlank(a) && !caNeed(a)).forEach((a) => { a.going = true; a.error = ''; caHeadRender(a); });
  caGoingKeep();
  caGoRender();
  caPump();
}

// Starts the ads that were asked for, one after another. One that can't start keeps its card and says why; the others carry on.
async function caPump() {
  if (caState.making) return;
  caState.making = true;
  let made = 0;
  let stuck = 0;
  for (;;) {
    const ad = caState.ads.find((a) => a.going && !caWait(a));
    if (!ad) break;
    if (caNeed(ad)) { ad.going = false; caHeadRender(ad); continue; } // a clip or song didn't make it, or its name was rubbed out
    ad.starting = true;
    clearTimeout(ad.timer);
    caHeadRender(ad);
    caGoRender();
    try {
      await api('/ai-uploads/make', { method: 'POST', body: JSON.stringify({ set_id: ad.id, name: ad.name, kind: ad.kind, style: ad.style, count: ad.count, hook: ad.hook, notes: ad.notes, music_path: ad.song ? ad.song.path : null }) });
      made += caVideos(ad);
      caLetGo(ad);
    } catch (err) {
      if (err.status === 409 && /already being made/.test(err.message)) { caLetGo(ad); made += caVideos(ad); } else { stuck += 1; Object.assign(ad, { going: false, starting: false, open: true, error: err.message }); }
    }
    caCardsRender();
  }
  caState.making = false;
  caGoingKeep();
  if (!made && stuck) toast(`${stuck === 1 ? "That ad" : `${stuck} ads`} didn't start. It says why at the top of ${stuck === 1 ? 'it' : 'each one'}.`, true);
  if (!made) return;
  const later = caState.ads.filter((a) => a.going).length;
  toast(`${made === 1 ? 'Your ad is' : `${made} ads are`} being made. ${made === 1 ? 'It shows' : 'They show'} below when ${made === 1 ? "it's" : "they're"} ready.${later ? ` ${later} more start${later === 1 ? 's' : ''} when ${later === 1 ? 'its' : 'their'} clips are in.` : ''}${stuck ? ` ${stuck} didn't start: it says why above.` : ''}`);
  await loadAiBuilderPage();
}

// ---------- The ads ----------
const caSetOf = (job) => Number(job.brief && job.brief.cloud && job.brief.cloud.upload_set) || 0;
// v3.3.0: which of the videos made from its clips an ad is (Video 2). Its own versions are the ads with the same clips and number.
const caTakeOf = (job) => Math.max(1, Number(job.brief && job.brief.cloud && job.brief.cloud.take) || 1);
// [{ id, set, take, takes, jobs: [newest job, …earlier versions of that video] }, …], the newest clips first, then Video 1, 2, 3...
function caSets(jobs) {
  const sets = new Map();
  jobs.forEach((j) => {
    const set = caSetOf(j);
    if (!sets.has(set)) sets.set(set, new Map());
    const takes = sets.get(set);
    if (!takes.has(caTakeOf(j))) takes.set(caTakeOf(j), []);
    takes.get(caTakeOf(j)).push(j);
  });
  return [...sets.entries()].flatMap(([set, takes]) => [...takes.entries()].sort((a, b) => a[0] - b[0])
    .map(([take, list]) => ({ id: set * 100 + take, set, take, takes: takes.size, jobs: list })));
}
const caNameOf = (job, takes) => `${job.brief.cloud.product_name || job.folder_name}${takes > 1 ? ` · Video ${caTakeOf(job)}` : ''}`;
const caPicked = () => ((aibState.data && aibState.data.jobs) || []).flatMap((j) => j.videos).filter((v) => v.picked && !v.hidden_at && !aimInMetaOrSending(v));
const caCanSend = () => !(typeof state !== 'undefined' && (state.restrictedModules || []).includes('meta-upload'));

function caAdsRender() {
  const box = document.getElementById('ca-ads');
  if (!box) return;
  const active = document.activeElement;
  if (box.contains(active) && aicTyping(active)) return; // someone is saying what to change: left alone until they're done
  const d = aibState.data;
  if (!d.jobs.length) { box.innerHTML = '<div class="aib-empty">Your ads show here once they\'re made.</div>'; return; }
  const offline = !d.worker.online && d.jobs.some(aicBusy) ? '<div class="aib-banner quiet">The video maker is offline right now. Ads you asked for are made as soon as it\'s back.</div>' : '';
  const sets = caSets(d.jobs);
  box.innerHTML = offline + sets.map((s, i) => caSetHtml(s, !sets[i + 1] || sets[i + 1].set !== s.set)).join('');
}

// "Your ads" and its two buttons, in a bar that stays at the top while the ads scroll past: Edit ads for every change written below, and Send to
// Meta for every ad picked.
function caBarRender() {
  const box = caEl('ca-bar');
  if (!box) return;
  const jobs = (aibState.data && aibState.data.jobs) || [];
  box.hidden = !jobs.length;
  if (box.hidden) { box.innerHTML = ''; return; }
  const edits = caEdits();
  const picked = caPicked().length;
  const names = edits.ready.map((e) => e.name);
  const more = names.length > 3 ? ` and ${names.length - 3} more` : '';
  const text = caState.editing ? `Sending ${caState.editing.at} of ${caState.editing.of}…`
    : edits.wait ? edits.wait
      : names.length ? `Changes written for ${escapeHtml(names.slice(0, 3).join(', '))}${more}.`
        : jobs.some((j) => j.status === 'done') ? 'Write your changes on as many ads as you like, then press Edit ads once.' : '';
  box.innerHTML = `<h2 class="aib-h2">Your ads</h2><span class="aib-muted ca-bar-text">${text}</span>
    <button type="button" class="btn btn-primary btn-sm" id="ca-edit" onclick="caEditAll()" ${names.length && !edits.wait && !caState.editing ? '' : 'disabled'}>${names.length ? `Edit ${caPlural(names.length, 'ad')}` : 'Edit ads'}</button>
    ${caCanSend() ? `<button type="button" class="btn btn-primary btn-sm" onclick="caSend(this)" ${picked && !caState.sending ? '' : 'disabled'} title="Tick Pick on the ads you want. They open in Meta Upload, where you say what each is for and check everything before it goes.">Send ${picked || ''} to Meta</button>` : ''}`;
}

function caSetHtml({ id, set, takes, jobs }, last) {
  const latest = jobs[0];
  const c = latest.brief.cloud;
  // v3.1.1: left to the AI, the style it picked once it has seen the clips
  const style = c.concept_name === aibState.data.mixed_style ? 'Mixed'
    : c.concept_name !== 'AI Pick' ? `${c.concept_name}${c.ai_picked && c.ai_picked.style ? ' (picked by the AI)' : ''}` : c.ai_picked ? 'Mixed (picked by the AI)' : 'AI picks the style';
  const again = ['failed', 'cancelled'].includes(latest.status)
    ? `<button type="button" class="btn btn-ghost btn-sm" onclick="caRetry(${latest.id})" ${caState.retrying.has(latest.id) ? 'disabled' : ''}>Try again</button>` : '';
  // v3.3.0: one more, different video from the same clips, under the last one made from them
  const more = last && set && jobs.some((j) => j.status === 'done') && takes < 12
    ? `<div class="ca-more"><button type="button" class="btn btn-ghost btn-sm" onclick="caAnother(${latest.id})" ${caState.retrying.has(latest.id) ? 'disabled' : ''}>+ Make another video from these clips</button><span class="aib-muted">A different opening, song and words.</span></div>` : '';
  return `<div class="aib-card ca-set">
    <div class="ca-set-head"><h3 class="aib-h3">${escapeHtml(caNameOf(latest, takes))}</h3><span class="aib-muted">${[c.upload_kind, c.clip_count ? caPlural(c.clip_count, 'clip') : '', style].filter(Boolean).map(escapeHtml).join(' · ')}</span>${again}</div>
    ${aicRunsHtml(jobs, { earlierOpen: aibState.showEarlier.has(id), toggleEarlier: `caToggleEarlier(${id})`, together: true })}
    ${more}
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

async function caAnother(jobId) {
  if (caState.retrying.has(jobId)) return;
  caState.retrying.add(jobId);
  caAdsRender();
  try {
    await api('/ai-uploads/another', { method: 'POST', body: JSON.stringify({ job_id: jobId }) });
    toast(`Making another one from these clips, about ${caAbout(CA_MINUTES_MIXED)}. It shows here when it's ready.`);
  } catch (err) {
    toast(err.message, true);
  }
  caState.retrying.delete(jobId);
  await loadAiBuilderPage();
}

// ---------- Edit ads ----------
// What's written for each ad: a note of what to change, a new hook line and/or a new song. ready: the ads with something to send. wait: why
// they can't go yet (a song still on its way).
function caEdits() {
  const ready = [];
  let wait = '';
  caSets((aibState.data && aibState.data.jobs) || []).forEach(({ jobs, takes }) => {
    if (aicBusy(jobs[0])) return; // being made again already
    const job = jobs.find((j) => j.status === 'done' && (j.videos || []).length); // the one its boxes are for (aicRunsHtml)
    if (!job) return;
    const note = (aicFeedbackDrafts[job.id] || '').trim();
    const song = (aicSongHook[job.id] || {}).song;
    const name = caNameOf(job, takes);
    if (song && song.uploading) wait = `Uploading the song for ${escapeHtml(name)}…`;
    else if (song && song.error) wait = `The song for ${escapeHtml(name)} didn't upload. Take it off, or try another.`;
    if (note || aicShReady(job)) ready.push({ job, note, name });
  });
  return { ready, wait };
}

function caNote(jobId, value) {
  aicFeedbackDrafts[jobId] = value;
  caEditsKeep();
  caBarRender();
}

// Everything written, on every ad, with one press. One that can't start keeps what was written on it; the others carry on.
async function caEditAll() {
  const { ready, wait } = caEdits();
  if (!ready.length || wait || caState.editing) return;
  const failed = [];
  for (const [i, { job, note, name }] of ready.entries()) {
    caState.editing = { at: i + 1, of: ready.length };
    caBarRender();
    const c = aicShChanges(job);
    try {
      if (note) await api('/ai-cloud/redo', { method: 'POST', body: JSON.stringify({ job_id: job.id, feedback: note, hook: c.newHook ? c.hook : '', music_path: c.song }) });
      else await api('/ai-cloud/remake', { method: 'POST', body: JSON.stringify({ video_id: c.video.id, hook: c.hook, music_path: c.song }) });
      delete aicFeedbackDrafts[job.id];
      delete aicSongHook[job.id];
      caEditsKeep();
    } catch (err) {
      failed.push(`${name}: ${err.message}`);
    }
  }
  caState.editing = null;
  if (document.activeElement) document.activeElement.blur();
  const sent = ready.length - failed.length;
  const ok = sent ? `${sent === 1 ? 'Your ad is' : `${sent} ads are`} being made again with your changes, about ${caAbout(sent * CA_MINUTES_EACH)}.` : '';
  if (failed.length) toast(`${ok} ${failed.length === 1 ? "1 didn't start" : `${failed.length} didn't start`}: ${failed.join(' ')}`.trim(), true);
  else toast(ok);
  await loadAiBuilderPage();
}

// What's written is kept in this browser until it's sent, so a refresh halfway through ten ads doesn't lose it.
const CA_EDITS_KEY = 'wndrr-ca-edits';
function caEditsKeep() {
  const keep = {};
  ((aibState.data && aibState.data.jobs) || []).forEach(({ id }) => {
    const st = aicSongHook[id] || {};
    const one = { note: aicFeedbackDrafts[id] || '', hook: st.hook == null ? null : st.hook, song: st.song && st.song.path ? { name: st.song.name, path: st.song.path } : null };
    if (one.note || one.hook != null || one.song) keep[id] = one;
  });
  try { localStorage.setItem(CA_EDITS_KEY, JSON.stringify(keep)); } catch { /* private mode */ }
}
function caEditsRestore(jobs) {
  let kept = {};
  try { kept = JSON.parse(localStorage.getItem(CA_EDITS_KEY)) || {}; } catch { /* nothing kept */ }
  jobs.forEach(({ id }) => {
    const one = kept[id];
    if (!one) return;
    if (one.note && !aicFeedbackDrafts[id]) aicFeedbackDrafts[id] = one.note;
    if ((one.hook != null || one.song) && !aicSongHook[id]) aicSongHook[id] = { videoId: null, hook: one.hook, song: one.song };
  });
}

// The picked ads go on the Meta Upload page, where what each is for gets picked, and are sent from there like any other video.
async function caSend() {
  const ids = caPicked().map((v) => v.id);
  if (!ids.length || caState.sending) return;
  caState.sending = true;
  caBarRender();
  try {
    await api('/meta-upload/from-ads', { method: 'POST', body: JSON.stringify({ video_ids: ids }) });
    switchTab('meta-upload');
    toast(`Say what ${ids.length === 1 ? "it's" : "they're"} for, then press Send.`);
  } catch (err) {
    toast(err.message, true);
  }
  caState.sending = false;
  caBarRender();
}
