// Meta Upload page (v2.4.6). Drag in any video; it goes to Dropbox in pieces (AI ADS BUILDER/META UPLOADS), then the same
// Send to Meta window as Upcoming Drops (aimRender in aiBuilder.js, mode 'upload') fills in the team's template and queues
// it as an ad, switched on (v2.9.7; a paused draft before). Server: src/routes/metaUpload.js.
const MU_NO_PRODUCT = 'No product (brand or general ad)';
const muState = {
  loaded: false,
  loading: false,
  videos: [],
  products: null,
  concepts: null, // the team's approved concepts [{ name, group }] (v2.4.7)
  reading: new Set(), // ids whose text on screen Claude is reading right now
  byLabel: new Map(),
  labelOf: new Map(),
  unpicked: new Set(),
  local: new Map(), // id -> { url (to watch before Dropbox has it), progress, error }
  queue: [], // files waiting their turn to upload
  uploading: false,
  pending: Promise.resolve(),
  chunk: 8 * 1024 * 1024,
  maxBytes: 1024 * 1024 * 1024,
  poll: null,
  lastKey: '',
};

const muBusy = (v) => v.meta_status === 'queued' || v.meta_status === 'working';
const muSent = (v) => muBusy(v) || v.meta_status === 'done';
const muToSend = () => muState.videos.filter((v) => !muSent(v));
const muReady = (v) => v.upload_status === 'ready' && !muSent(v);
const muHasProduct = (v) => v.no_product || Boolean(v.drop_id && v.product_code);
const muPicked = () => muState.videos.filter((v) => muReady(v) && !muState.unpicked.has(v.id));
const muExt = (name) => (/\.[a-z0-9]+$/i.exec(name || '') || [''])[0].toLowerCase();

function muSize(bytes) {
  const n = Number(bytes) || 0;
  return n >= 1024 * 1024 * 1024 ? `${(n / 1024 / 1024 / 1024).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1024 / 1024))} MB`;
}
function muDuration(seconds) {
  const s = Math.round(Number(seconds) || 0);
  return s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : '';
}
function muShape(v) {
  if (!v.width || !v.height) return '';
  const r = v.width / v.height;
  if (Math.abs(r - 9 / 16) < 0.03) return '9:16';
  if (Math.abs(r - 4 / 5) < 0.03) return '4:5';
  if (Math.abs(r - 1) < 0.03) return '1:1';
  if (Math.abs(r - 16 / 9) < 0.03) return '16:9';
  return `${v.width}×${v.height}`;
}

// ---------- Loading ----------
async function muLoadPage() {
  const root = document.getElementById('mu-root');
  if (!root) return;
  if (!muState.loaded) root.innerHTML = '<div class="aib-card aib-muted">Loading…</div>';
  await Promise.all([muLoad(), muLoadProducts(), muLoadConcepts()]);
}

async function muLoadConcepts() {
  if (muState.concepts) return;
  try {
    const { concepts } = await api('/meta-upload/concepts');
    muState.concepts = concepts;
  } catch (err) {
    muState.concepts = []; // the Concept box is a plain text box then
  }
  muRender(true);
}

async function muLoadProducts() {
  if (muState.products) return;
  try {
    const { products } = await api('/meta-upload/products');
    muState.products = products;
    const count = new Map();
    const base = (p) => `${p.name}${p.drop ? ` — ${p.drop}` : ''}`;
    products.forEach((p) => count.set(base(p), (count.get(base(p)) || 0) + 1));
    products.forEach((p) => {
      const label = count.get(base(p)) > 1 ? `${base(p)} (${p.product_code})` : base(p);
      muState.byLabel.set(label, p);
      muState.labelOf.set(`${p.drop_id}|${p.product_code}`, label);
    });
    muRender(true);
  } catch (err) {
    muState.products = [];
    toast(`Couldn't load the products: ${err.message}`, true);
  }
}

async function muLoad() {
  if (muState.loading) return;
  muState.loading = true;
  try {
    const data = await api('/meta-upload/videos');
    muState.videos = data.videos;
    muState.chunk = data.chunk_bytes || muState.chunk;
    muState.maxBytes = data.max_bytes || muState.maxBytes;
    muState.loaded = true;
    muRender();
  } catch (err) {
    const root = document.getElementById('mu-root');
    if (root && !muState.loaded) root.innerHTML = `<div class="aib-banner warn">${escapeHtml(err.message)}</div>`;
  }
  muState.loading = false;
  muSchedulePoll();
}

// While anything is on its way to Meta, the page checks every few seconds (only while it's the page on screen).
function muSchedulePoll() {
  clearTimeout(muState.poll);
  if (!muState.videos.some(muBusy)) return;
  muState.poll = setTimeout(() => {
    const panel = document.getElementById('tab-meta-upload');
    if (panel && panel.classList.contains('active')) muLoad();
    else muSchedulePoll();
  }, 5000);
}

// ---------- Drawing ----------
// full = redraw the "To send" list too. It's left alone otherwise while it hasn't changed, so typing isn't interrupted.
function muRender(full = false) {
  const root = document.getElementById('mu-root');
  if (!root || !muState.loaded) return;
  if (!root.querySelector('#mu-drop')) {
    root.innerHTML = `
      <div class="aib-card mu-drop" id="mu-drop">
        <input type="file" id="mu-file" accept="video/mp4,video/quicktime,.mp4,.mov,.m4v" multiple hidden onchange="muAddFiles(this.files); this.value = ''">
        <div class="mu-drop-box">
          <div class="mu-drop-title">Drag videos here</div>
          <div class="aib-muted">or <button type="button" class="aib-link mu-choose" onclick="document.getElementById('mu-file').click()">choose videos</button> · MP4 or MOV, up to 1 GB each. They're kept in Dropbox, in AI ADS BUILDER › META UPLOADS.</div>
        </div>
      </div>
      <div class="aib-card" id="mu-send-card"></div>
      <div class="aib-card" id="mu-sent-card"></div>`;
    full = true;
  }
  const toSend = muToSend();
  const key = toSend.map((v) => `${v.id}:${v.upload_status}:${v.meta_status || ''}:${v.has_thumb}`).join(',');
  if (full || key !== muState.lastKey) {
    muState.lastKey = key;
    const card = document.getElementById('mu-send-card');
    const keep = muFocused(card);
    card.innerHTML = `
      <div class="mu-head">
        <h2 class="aib-h3">To send${toSend.length ? ` <span class="aib-muted">(${toSend.length})</span>` : ''}</h2>
        <div class="mu-dock" id="mu-dock"></div>
      </div>
      ${toSend.length ? `<div class="mu-list">${toSend.map(muItemHtml).join('')}</div>` : '<div class="aib-muted">Nothing waiting. Drag a video in above.</div>'}`;
    muRefocus(card, keep);
  }
  muDockRender();
  muSentRender();
}

// Redrawing the list mid-typing (an upload finishing) puts the cursor back where it was, with what was typed so far.
function muFocused(card) {
  const el = document.activeElement;
  const row = el && card.contains(el) ? el.closest('[data-mu-id]') : null;
  if (!row || el.tagName !== 'INPUT' || el.type !== 'text') return null;
  return { id: row.dataset.muId, index: [...row.querySelectorAll('input[type=text]')].indexOf(el), value: el.value, start: el.selectionStart, end: el.selectionEnd };
}
function muRefocus(card, keep) {
  if (!keep) return;
  const row = card.querySelector(`[data-mu-id="${keep.id}"]`);
  const el = row && row.querySelectorAll('input[type=text]')[keep.index];
  if (!el) return;
  if (el.value !== keep.value) {
    el.value = keep.value;
    el.addEventListener('blur', () => el.dispatchEvent(new Event('change')), { once: true }); // still saved when they move on
  }
  el.focus();
  try { el.setSelectionRange(keep.start, keep.end); } catch (e) { /* not every input has a selection */ }
}

function muDockRender() {
  const dock = document.getElementById('mu-dock');
  if (!dock) return;
  const picked = muPicked().length;
  const sending = muState.videos.filter(muBusy).length;
  dock.innerHTML = (sending ? `<span class="aim-dock-status"><span class="aibp-spin" aria-hidden="true"></span>Sending ${sending} to Meta…</span>` : '')
    + `<button type="button" class="btn btn-primary btn-sm" onclick="muOpenSend()" ${picked ? '' : 'disabled'} title="They go into the Creative Library switched on, and run once Meta has reviewed them. You check everything first.">Send ${picked || ''} to Meta</button>`;
}

function muItemHtml(v) {
  const local = muState.local.get(v.id) || {};
  const uploading = v.upload_status !== 'ready';
  const stopped = uploading && !local.file && !local.error;
  const pct = local.progress != null ? local.progress : Math.round((Number(v.uploaded_bytes) / Math.max(1, Number(v.size))) * 100);
  const thumb = v.has_thumb ? `<img src="/api/meta-upload/videos/${v.id}/thumb" alt="" loading="lazy">` : '<div class="aib-nothumb"></div>';
  const facts = [muDuration(v.seconds), muShape(v), muSize(v.size), v.uploaded_by ? `added by ${v.uploaded_by}` : ''].filter(Boolean).join(' · ');
  const productLabel = v.no_product ? MU_NO_PRODUCT : (v.drop_id && v.product_code ? muState.labelOf.get(`${v.drop_id}|${v.product_code}`) || v.product_code : '');
  const picked = muReady(v) && !muState.unpicked.has(v.id);
  const reading = muState.reading.has(v.id);
  let status = '';
  if (local.error) status = `<span class="aib-chip fail">Upload stopped: ${escapeHtml(local.error)}</span> <button type="button" class="aib-link" onclick="muRetry(${v.id})">Try again</button>`;
  else if (stopped) status = '<span class="aib-chip wait">Upload stopped part-way. Drag the same file in again to carry on.</span>';
  else if (uploading) status = `<div class="mu-progress" aria-label="Uploading"><div class="mu-bar" id="mu-bar-${v.id}" style="width:${pct}%"></div></div><span class="aib-muted" id="mu-pct-${v.id}">${local.waiting ? 'Waiting to upload…' : `Uploading ${pct}%`}</span>`;
  else if (v.meta_status === 'failed') status = aimTileChip(v);
  return `<div class="mu-item${picked ? ' picked' : ''}" data-mu-id="${v.id}">
    <label class="mu-pick" title="${muReady(v) ? 'Send this one' : 'Still uploading'}"><input type="checkbox" ${picked ? 'checked' : ''} ${muReady(v) ? '' : 'disabled'} onchange="muTogglePick(${v.id}, this.checked)"></label>
    <button type="button" class="aim-thumb mu-thumb" onclick="muPlay(${v.id})" aria-label="Play" ${uploading && !local.url ? 'disabled' : ''}>${thumb}<span class="aib-play">▶</span></button>
    <div class="aim-fields">
      <div class="mu-title"><b>${escapeHtml(v.file_name)}</b> <span class="aib-muted">${escapeHtml(facts)}</span>
        <button type="button" class="aib-link mu-remove" onclick="muRemove(${v.id})" title="Take it off this page (the file stays in Dropbox)">✕ Remove</button></div>
      ${status ? `<div class="mu-status">${status}</div>` : ''}
      <div class="aim-row">
        <div class="aim-label mu-for${productLabel ? '' : ' need'}">What's it for?
          <div class="mpm-search mu-search" data-mu-pick="${v.id}">
            <input type="text" class="aic-input mpm-search-input${productLabel ? ' chosen' : ''}" role="combobox" aria-expanded="false" aria-autocomplete="list" autocomplete="off"
              placeholder="Type a product name, or “no product”" value="${aibAttr(productLabel)}" data-chosen="${aibAttr(productLabel)}">
            <ul class="mpm-results" role="listbox" hidden></ul>
          </div></div>
      </div>
      <div class="aim-row">
        <label class="aim-label">Concept <span class="aib-muted">(goes in the ad name)</span>
          ${muConceptHtml(v)}</label>
        <div class="aim-label">Text on screen <span class="aib-muted">(optional: starts the ad text)</span>
          <div class="mu-hook">
            <input type="text" class="aic-input" maxlength="300" aria-label="Text on screen" data-mu-hook="${v.id}" placeholder="${reading ? 'Reading the text in the video…' : "The hook, as it's written in the video"}" value="${aibAttr(v.hook || '')}" onchange="muSave(${v.id}, { hook: this.value })">
            <button type="button" class="btn btn-ghost btn-sm mu-read" id="mu-read-${v.id}" onclick="muReadTextClick(${v.id})" ${reading || (uploading && !local.frames) ? 'disabled' : ''} title="Claude reads the words on screen in the first few seconds">${reading ? 'Reading…' : 'Read from video'}</button>
          </div></div>
      </div>
    </div>
  </div>`;
}

// The Concept pick list: the team's approved concepts, in their groups. A concept saved before that isn't on the list stays picked.
function muConceptHtml(v) {
  const list = muState.concepts;
  const cur = v.concept_name || '';
  if (!list || !list.length) {
    return `<input type="text" class="aic-input" maxlength="120" placeholder="e.g. TRY ON" value="${aibAttr(cur)}" onchange="muSave(${v.id}, { concept_name: this.value })">`;
  }
  const match = list.find((c) => c.name.toLowerCase() === cur.toLowerCase());
  const chosen = match ? match.name : cur;
  const groups = new Map();
  list.forEach((c) => {
    const g = c.group || 'Other';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(c.name);
  });
  const opt = (n) => `<option value="${aibAttr(n)}"${n === chosen ? ' selected' : ''}>${escapeHtml(n)}</option>`;
  return `<select class="aic-input mu-concept" onchange="muSave(${v.id}, { concept_name: this.value })">
    <option value=""${chosen ? '' : ' selected'}>Pick a concept</option>
    ${chosen && !match ? opt(chosen) : ''}
    ${[...groups].map(([g, names]) => `<optgroup label="${aibAttr(g)}">${names.map(opt).join('')}</optgroup>`).join('')}
  </select>`;
}

function muSentRender() {
  const card = document.getElementById('mu-sent-card');
  if (!card) return;
  const sent = muState.videos.filter(muSent);
  if (!sent.length) { card.hidden = true; card.innerHTML = ''; return; }
  card.hidden = false;
  card.innerHTML = `<h2 class="aib-h3">Sent to Meta <span class="aib-muted">(last 60 days)</span></h2>
    <div class="aib-grid">${sent.map((v) => `<div class="aib-tile in-meta">
      <button type="button" class="aib-thumb" onclick="muPlay(${v.id})" aria-label="Play">${v.has_thumb ? `<img src="/api/meta-upload/videos/${v.id}/thumb" alt="" loading="lazy">` : '<div class="aib-nothumb"></div>'}<span class="aib-play">▶</span></button>
      <div class="mu-tile-text"><div class="mu-tile-name" title="${aibAttr(v.meta_ad_name || v.file_name)}">${escapeHtml(v.file_name)}</div>${aimTileChip(v)}</div>
    </div>`).join('')}</div>`;
}

// ---------- Picking what it's for, the concept and the text ----------
function muSave(id, body) {
  const run = async () => {
    try {
      const { video } = await api(`/meta-upload/videos/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
      const i = muState.videos.findIndex((v) => v.id === id);
      if (i >= 0) muState.videos[i] = video;
    } catch (err) {
      toast(err.message, true);
    }
  };
  muState.pending = muState.pending.then(run);
  return muState.pending;
}

// The product search (the same look as Ad Matching's): every word typed must be in the product's name, code or drop.
// "No product" is always offered at the top.
const muNorm = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
function muMatches(query, limit = 8) {
  const tokens = muNorm(query).split(' ').filter(Boolean);
  const all = [...muState.byLabel.keys()];
  const hits = tokens.length ? all.filter((l) => { const n = muNorm(l); return tokens.every((t) => n.includes(t)); }) : all;
  return { tokens, list: hits.slice(0, limit), total: hits.length };
}
function muPickOf(el) {
  const box = el && el.closest ? el.closest('.mu-search') : null;
  return box ? { box, id: Number(box.dataset.muPick), input: box.querySelector('input'), results: box.querySelector('.mpm-results') } : null;
}
function muPickClose(r) {
  r.results.hidden = true;
  r.input.setAttribute('aria-expanded', 'false');
}
function muPickOpen(r) {
  const typed = r.input.value.trim();
  const res = muMatches(typed === r.input.dataset.chosen ? '' : typed);
  const none = `<li class="mpm-opt" role="option" data-label="${aibAttr(MU_NO_PRODUCT)}"><span class="mpm-opt-name">${escapeHtml(MU_NO_PRODUCT)}</span></li>`;
  const opts = res.list.map((l) => {
    const p = muState.byLabel.get(l);
    return `<li class="mpm-opt" role="option" data-label="${aibAttr(l)}"><span class="mpm-opt-name">${mpmHighlight(p.name, res.tokens)}</span><small>${mpmHighlight(p.drop || p.product_code, res.tokens)}</small></li>`;
  }).join('');
  const more = res.total > res.list.length ? `<li class="mpm-hint" role="presentation">${res.total - res.list.length} more: keep typing to narrow it down</li>` : '';
  const empty = !muState.products ? '<li class="mpm-hint" role="presentation">Loading the products…</li>'
    : !res.list.length && res.tokens.length ? `<li class="mpm-hint" role="presentation">No product matches “${escapeHtml(typed)}”</li>` : '';
  r.results.innerHTML = none + opts + more + empty;
  r.results.hidden = false;
  r.input.setAttribute('aria-expanded', 'true');
}
function muPickMove(r, dir) {
  const opts = [...r.results.querySelectorAll('.mpm-opt')];
  if (!opts.length) return;
  let i = opts.findIndex((o) => o.classList.contains('active'));
  opts.forEach((o) => o.classList.remove('active'));
  i = i === -1 ? (dir > 0 ? 0 : opts.length - 1) : (i + dir + opts.length) % opts.length;
  opts[i].classList.add('active');
  opts[i].scrollIntoView({ block: 'nearest' });
}
function muPickChoose(r, label) {
  let product = null;
  if (label === MU_NO_PRODUCT) product = 'none';
  else if (muState.byLabel.has(label)) {
    const p = muState.byLabel.get(label);
    product = { drop_id: p.drop_id, product_code: p.product_code };
  }
  if (!product) return;
  r.input.value = label;
  r.input.dataset.chosen = label;
  r.input.classList.add('chosen');
  r.box.closest('.mu-for').classList.remove('need');
  muPickClose(r);
  muSave(r.id, { product });
}
(function muWirePicks() {
  const inside = (e) => e.target.closest && e.target.closest('#mu-root') && muPickOf(e.target);
  document.addEventListener('input', (e) => {
    const r = inside(e);
    if (!r) return;
    r.input.classList.toggle('chosen', r.input.value === r.input.dataset.chosen);
    muPickOpen(r);
  });
  document.addEventListener('focusin', (e) => { const r = inside(e); if (r && e.target === r.input) muPickOpen(r); });
  document.addEventListener('keydown', (e) => {
    const r = inside(e);
    if (!r || e.target !== r.input) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (r.results.hidden) muPickOpen(r); muPickMove(r, e.key === 'ArrowDown' ? 1 : -1); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      const opts = [...r.results.querySelectorAll('.mpm-opt')]; // [No product, …the products that match]
      const typed = r.input.value.trim();
      const li = r.results.hidden ? null : (r.results.querySelector('.mpm-opt.active')
        || (typed ? (opts[1] || (/^(no|none|brand)\b/i.test(typed) ? opts[0] : null)) : null));
      if (li) muPickChoose(r, li.dataset.label);
    } else if (e.key === 'Escape') muPickClose(r);
  });
  // mousedown (not click) so the pick lands before the box loses focus
  document.addEventListener('mousedown', (e) => {
    const li = e.target.closest && e.target.closest('#mu-root .mu-search .mpm-opt');
    if (!li) return;
    e.preventDefault();
    muPickChoose(muPickOf(li), li.dataset.label);
  });
  // Leaving the box without picking puts back what was picked before.
  document.addEventListener('focusout', (e) => {
    const r = inside(e);
    if (!r || e.target !== r.input) return;
    setTimeout(() => {
      muPickClose(r);
      if (r.input.value !== r.input.dataset.chosen) {
        r.input.value = r.input.dataset.chosen || '';
        r.input.classList.toggle('chosen', Boolean(r.input.dataset.chosen));
      }
    }, 150);
  });
})();

function muTogglePick(id, on) {
  if (on) muState.unpicked.delete(id); else muState.unpicked.add(id);
  const row = document.querySelector(`[data-mu-id="${id}"]`);
  if (row) row.classList.toggle('picked', on);
  muDockRender();
}

async function muRemove(id) {
  const v = muState.videos.find((x) => x.id === id);
  if (!v) return;
  if (!confirm(`Take “${v.file_name}” off this page? The file stays in Dropbox.`)) return;
  try {
    await api(`/meta-upload/videos/${id}`, { method: 'DELETE' });
    muState.queue = muState.queue.filter((q) => q.id !== id);
    const local = muState.local.get(id);
    if (local) local.cancelled = true;
    muState.videos = muState.videos.filter((x) => x.id !== id);
    muRender(true);
  } catch (err) {
    toast(err.message, true);
  }
}

function muPlay(id) {
  const v = muState.videos.find((x) => x.id === id);
  const local = muState.local.get(id);
  const video = document.getElementById('aib-player-video');
  video.src = local && local.url ? local.url : `/api/meta-upload/videos/${id}/play`;
  document.getElementById('aib-player-caption').textContent = v ? v.file_name : '';
  document.getElementById('aib-player').hidden = false;
  video.play().catch(() => {});
}

// ---------- Reading the text on screen (v2.4.7) ----------
// Stills from the first seconds, where the hook is, sent to Claude to read. Taken here, in the browser, from the file
// itself while it's on this computer; otherwise from the uploaded copy; otherwise the app reads the saved still.
const MU_TEXT_TIMES = [0.3, 1.2, 2.5, 4];
function muSeek(v, t) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('seek')), 8000);
    v.onseeked = () => { clearTimeout(timer); resolve(); };
    v.currentTime = t;
  });
}
function muCanvas(v, width) {
  const w = Math.min(width, v.videoWidth || width);
  const h = Math.round((v.videoHeight || 640) * (w / (v.videoWidth || width)));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.getContext('2d').drawImage(v, 0, 0, w, h);
  return c;
}
async function muStills(v) {
  const end = Number.isFinite(v.duration) ? Math.max(0, v.duration - 0.1) : 4;
  const times = [...new Set(MU_TEXT_TIMES.map((t) => Math.min(t, end).toFixed(2)))].map(Number);
  const out = [];
  for (const t of times) {
    await muSeek(v, t);
    out.push(muCanvas(v, 540).toDataURL('image/jpeg', 0.75)); // throws if the browser isn't allowed to read the video
  }
  return out;
}
function muRemoteStills(id) {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    let done = false;
    const finish = (frames) => {
      if (done) return;
      done = true;
      v.removeAttribute('src');
      try { v.load(); } catch (e) { /* nothing to stop */ }
      resolve(frames);
    };
    v.crossOrigin = 'anonymous';
    v.preload = 'auto';
    v.muted = true;
    v.playsInline = true;
    v.onloadedmetadata = () => muStills(v).then(finish, () => finish([]));
    v.onerror = () => finish([]);
    setTimeout(() => finish([]), 20000);
    v.src = `/api/meta-upload/videos/${id}/play`;
  });
}

// replace: someone pressed Read from video, so what Claude reads goes in even if the box has words in it.
async function muReadText(id, frames, replace) {
  if (muState.reading.has(id)) return;
  muState.reading.add(id);
  muReadShow(id);
  try {
    const data = await api(`/meta-upload/videos/${id}/read-text`, { method: 'POST', body: JSON.stringify({ frames: frames || [], replace }) });
    const i = muState.videos.findIndex((x) => x.id === id);
    if (i >= 0) muState.videos[i] = { ...muState.videos[i], hook: data.video.hook };
    const box = document.querySelector(`[data-mu-hook="${id}"]`);
    if (box && data.text && (replace || (!box.value.trim() && document.activeElement !== box))) box.value = data.video.hook || data.text;
    if (replace && !data.text) toast("Claude couldn't see any text on screen in the first few seconds.");
  } catch (err) {
    if (replace) toast(err.message, true);
  }
  muState.reading.delete(id);
  muReadShow(id);
}
function muReadShow(id) {
  const reading = muState.reading.has(id);
  const box = document.querySelector(`[data-mu-hook="${id}"]`);
  const btn = document.getElementById(`mu-read-${id}`);
  if (box) box.placeholder = reading ? 'Reading the text in the video…' : "The hook, as it's written in the video";
  if (btn) { btn.disabled = reading; btn.textContent = reading ? 'Reading…' : 'Read from video'; }
}
async function muReadTextClick(id) {
  await muState.pending; // a hook being saved goes in first
  const local = muState.local.get(id);
  let frames = local && local.frames && local.frames.length ? local.frames : null;
  if (!frames) {
    muState.reading.add(id);
    muReadShow(id);
    frames = await muRemoteStills(id);
    muState.reading.delete(id);
  }
  muReadText(id, frames, true);
}

// ---------- Uploading ----------
// A video dropped anywhere while Meta Upload is the page on screen is taken (not opened by the browser in place of the app).
const muOnScreen = () => {
  const panel = document.getElementById('tab-meta-upload');
  return Boolean(panel && panel.classList.contains('active') && muState.loaded);
};
const muHasFiles = (e) => Boolean(e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files'));
function muDropShow(on) {
  const box = document.getElementById('mu-drop');
  if (box) box.classList.toggle('over', on);
}
document.addEventListener('dragover', (e) => { if (muOnScreen() && muHasFiles(e)) { e.preventDefault(); muDropShow(true); } });
document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) muDropShow(false); });
document.addEventListener('drop', (e) => {
  if (!muOnScreen() || !muHasFiles(e)) return;
  e.preventDefault();
  muDropShow(false);
  if (e.dataTransfer.files && e.dataTransfer.files.length) muAddFiles(e.dataTransfer.files);
});

// How long the video is, its size, a still from about a second in, and the stills Claude reads the text from (all taken
// here, in the browser).
function muReadVideo(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    let done = false;
    let thumb = null;
    let frames = [];
    const finish = () => {
      if (done) return;
      done = true;
      resolve({ url, seconds: Number.isFinite(v.duration) ? v.duration : null, width: v.videoWidth || null, height: v.videoHeight || null, thumb, frames });
    };
    v.preload = 'auto';
    v.muted = true;
    v.playsInline = true;
    v.onloadedmetadata = async () => {
      try {
        await muSeek(v, Math.min(1, (Number.isFinite(v.duration) ? v.duration : 2) / 2));
        thumb = await new Promise((r) => muCanvas(v, 360).toBlob(r, 'image/jpeg', 0.8));
        frames = await muStills(v);
      } catch (e) { /* keep what there is */ }
      finish();
    };
    v.onerror = finish;
    setTimeout(finish, 20000);
    v.src = url;
  });
}

async function muAddFiles(fileList) {
  const files = Array.from(fileList || []);
  for (const file of files) {
    if (!['.mp4', '.mov', '.m4v'].includes(muExt(file.name))) { toast(`“${file.name}” isn't a video (MP4 or MOV).`, true); continue; }
    if (file.size > muState.maxBytes) { toast(`“${file.name}” is over 1 GB, which is more than Meta takes. Export a smaller one.`, true); continue; }
    if (!file.size) { toast(`“${file.name}” is empty.`, true); continue; }
    try {
      const info = await muReadVideo(file);
      const { video } = await api('/meta-upload/videos', {
        method: 'POST',
        body: JSON.stringify({ file_name: file.name, size: file.size, seconds: info.seconds, width: info.width, height: info.height }),
      });
      muState.videos = [video, ...muState.videos.filter((v) => v.id !== video.id)];
      muState.local.set(video.id, { file, url: info.url, thumb: info.thumb, frames: info.frames, progress: Math.round((video.uploaded_bytes / file.size) * 100), waiting: true });
      muState.queue.push({ id: video.id });
      muRender(true);
      if (info.frames.length && !(video.hook || '').trim()) muReadText(video.id, info.frames, false); // fills Text on screen while it uploads
    } catch (err) {
      toast(`“${file.name}”: ${err.message}`, true);
    }
  }
  muNextUpload();
}

function muRetry(id) {
  const local = muState.local.get(id);
  if (!local || !local.file) return;
  local.error = null;
  local.waiting = true;
  muState.queue.push({ id });
  muRender(true);
  muNextUpload();
}

// One video at a time, in 8 MB pieces. A piece that fails is tried again; the app says where to carry on from.
async function muNextUpload() {
  if (muState.uploading) return;
  const next = muState.queue.shift();
  if (!next) return;
  muState.uploading = true;
  const local = muState.local.get(next.id);
  try {
    if (local && !local.cancelled) {
      local.waiting = false;
      await muSendPieces(next.id, local);
      if (local.thumb) {
        await fetch(`/api/meta-upload/videos/${next.id}/thumb`, { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'image/jpeg' }, body: local.thumb }).catch(() => {});
      }
      const v = muState.videos.find((x) => x.id === next.id);
      if (v) { v.upload_status = 'ready'; v.uploaded_bytes = v.size; v.has_thumb = Boolean(local.thumb) || v.has_thumb; }
    }
  } catch (err) {
    if (local) local.error = err.message;
  }
  muState.uploading = false;
  muRender(true);
  muNextUpload();
}

async function muSendPieces(id, local) {
  const { file } = local;
  const v = muState.videos.find((x) => x.id === id);
  let offset = Number(v && v.uploaded_bytes) || 0;
  let tries = 0;
  const show = () => {
    local.progress = Math.round((offset / file.size) * 100);
    const bar = document.getElementById(`mu-bar-${id}`);
    const pct = document.getElementById(`mu-pct-${id}`);
    if (bar) bar.style.width = `${local.progress}%`;
    if (pct) pct.textContent = `Uploading ${local.progress}%`;
  };
  show();
  while (offset < file.size) {
    if (local.cancelled) return;
    let res;
    let body = {};
    try {
      res = await fetch(`/api/meta-upload/videos/${id}/data?offset=${offset}`, {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: file.slice(offset, offset + muState.chunk),
      });
      body = await res.json().catch(() => ({}));
    } catch (err) {
      res = null; // the connection dropped: try the same piece again
    }
    if (res && res.ok) {
      offset = Number(body.uploaded_bytes);
      tries = 0;
      show();
      if (body.done) return;
      continue;
    }
    if (res && res.status === 401) { showPasswordScreen(); throw new Error('Signed out. Sign in, then press Try again.'); }
    if (res && res.status === 409 && Number.isFinite(Number(body.uploaded_bytes))) {
      offset = Number(body.uploaded_bytes); // carry on from where the app has got to
    } else if (res && res.status >= 400 && res.status < 500) {
      throw new Error(body.error || `the app said no (${res.status})`);
    }
    tries += 1;
    if (tries > 5) throw new Error((body && body.error) || 'the connection keeps dropping');
    await new Promise((r) => setTimeout(r, 1000 * tries));
  }
}

// ---------- Sending (the same window as Upcoming Drops) ----------
async function muOpenSend() {
  await muState.pending;
  const picked = muPicked();
  if (!picked.length) return;
  const missing = picked.filter((v) => !muHasProduct(v));
  if (missing.length) {
    missing.forEach((v) => { const el = document.querySelector(`[data-mu-id="${v.id}"] .mu-for`); if (el) el.classList.add('need'); });
    toast(`Pick what ${missing.length === 1 ? 'the video is' : `${missing.length} videos are`} for first (red box): a product, or No product.`, true);
    return;
  }
  Object.assign(aimState, { mode: 'upload', items: [], data: null, loading: true, error: null, errorCode: null, adset: '', newName: '', sending: false, problems: {} });
  aimRender();
  openModal('aim-modal');
  try {
    const data = await api('/meta-upload/preview', { method: 'POST', body: JSON.stringify({ video_ids: picked.map((v) => v.id) }) });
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
