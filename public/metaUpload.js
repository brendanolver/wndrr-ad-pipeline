// Meta Upload page (v2.4.6). Drag in any video or still image (v3.1.0: JPG or PNG); it goes to Dropbox in pieces (AI ADS BUILDER/META UPLOADS), then the same
// Send to Meta window as Upcoming Drops (aimRender in aiBuilder.js, mode 'upload') fills in the team's template and queues
// it as an ad, switched on (v2.9.7; a paused draft before). Server: src/routes/metaUpload.js.
const MU_NO_PRODUCT = 'No product (brand or general ad)';
const muState = {
  loaded: false,
  loading: false,
  videos: [],
  products: null,
  bundles: [], // the website's bundles [{ id, label }] (v3.2.8)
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
  maxStillBytes: 30 * 1024 * 1024,
  poll: null,
  lastKey: '',
};

const muBusy = (v) => v.meta_status === 'queued' || v.meta_status === 'working';
const muSent = (v) => muBusy(v) || v.meta_status === 'done';
const muToSend = () => muState.videos.filter((v) => !muSent(v));
const muReady = (v) => v.upload_status === 'ready' && !muSent(v);
const muHasProduct = (v) => v.no_product || Boolean(v.product_code) || Boolean(v.bundle); // v3.2.3: a core or older product has no drop
const muPicked = () => muState.videos.filter((v) => muReady(v) && !muState.unpicked.has(v.id));
const muExt = (name) => (/\.[a-z0-9]+$/i.exec(name || '') || [''])[0].toLowerCase();
const MU_VIDEO_EXT = ['.mp4', '.mov', '.m4v'];
const MU_STILL_EXT = ['.jpg', '.jpeg', '.png'];
const muIsStill = (name) => MU_STILL_EXT.includes(muExt(name));

// v3.1.0: why a file can't go to Meta, in plain words, or '' when it can (the server checks again). stillsOnly: a still image concept's row.
function muFileProblem(file, { stillsOnly = false } = {}) {
  const name = `“${file.name}”`;
  const ext = muExt(file.name);
  const still = muIsStill(file.name);
  if (['.heic', '.heif', '.webp', '.tif', '.tiff', '.psd', '.gif'].includes(ext)) return `Meta doesn't take ${name}. Export it as a JPG or PNG first.`;
  if (stillsOnly && !still) return `${name} isn't a still (JPG or PNG).`;
  if (!still && !MU_VIDEO_EXT.includes(ext)) return `${name} isn't a video (MP4 or MOV) or a still (JPG or PNG).`;
  if (!file.size) return `${name} is empty.`;
  if (still && file.size > muState.maxStillBytes) return `${name} is over 30 MB, which is more than Meta takes. Export a smaller one.`;
  if (!still && file.size > muState.maxBytes) return `${name} is over 1 GB, which is more than Meta takes. Export a smaller one.`;
  return '';
}

function muSize(bytes) {
  const n = Number(bytes) || 0;
  if (n > 0 && n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`; // a still can be well under 1 MB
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
    const { products, bundles } = await api('/meta-upload/products');
    muState.products = products;
    muState.bundles = bundles || [];
    // v3.2.8 (WNDRR: "when they dropped, we dont need that, just the style name"): a product in two drops is on the list once, the newest.
    // Two different products with the same name (a new season's) keep their codes, or nobody could tell them apart.
    const codes = new Map();
    products.forEach((p) => codes.set(p.name, (codes.get(p.name) || new Set()).add(p.product_code)));
    products.forEach((p) => {
      const label = codes.get(p.name).size > 1 ? `${p.name} (${p.product_code})` : p.name;
      if (!muState.byLabel.has(label)) muState.byLabel.set(label, p);
      muState.labelOf.set(p.product_code, label);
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
    const kept = muState.loaded ? null : await upFiles.list(); // v3.1.4: what was uploading before a refresh (uploads.js)
    const data = await api('/meta-upload/videos');
    muState.videos = data.videos;
    if (kept) muPickUp(kept);
    muState.chunk = data.chunk_bytes || muState.chunk;
    muState.maxBytes = data.max_bytes || muState.maxBytes;
    muState.maxStillBytes = data.max_still_bytes || muState.maxStillBytes;
    muState.loaded = true;
    muRender();
    muNextUpload();
  } catch (err) {
    const root = document.getElementById('mu-root');
    if (root && !muState.loaded) root.innerHTML = `<div class="aib-banner warn">${escapeHtml(err.message)}</div>`;
  }
  muState.loading = false;
  muSchedulePoll();
}

// The uploads a refresh interrupted carry on from where they were.
function muPickUp(kept) {
  const wanted = new Map(muState.videos.filter((v) => v.upload_status === 'uploading').map((v) => [`meta-${v.id}`, Number(v.size)]));
  upWanted(kept, 'meta-', wanted).forEach((file, key) => {
    const id = Number(key.slice(5));
    if (muState.local.has(id)) return;
    muState.local.set(id, { file, url: URL.createObjectURL(file), thumb: null, frames: [], progress: null, waiting: true });
    muState.queue.push({ id });
  });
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
        <input type="file" id="mu-file" accept="video/mp4,video/quicktime,image/jpeg,image/png,.mp4,.mov,.m4v,.jpg,.jpeg,.png" multiple hidden onchange="muAddFiles(this.files); this.value = ''">
        <div class="mu-drop-box">
          <div class="mu-drop-title">Drag videos or stills here</div>
          <div class="aib-muted">or <button type="button" class="aib-link mu-choose" onclick="document.getElementById('mu-file').click()">choose files</button> · Videos: MP4 or MOV, up to 1 GB each. Stills: JPG or PNG, up to 30 MB each. They're kept in Dropbox, in AI ADS BUILDER › META UPLOADS.</div>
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
      ${toSend.length ? '<div class="aib-muted mu-next">Next, press <b>Check and send</b> to see each ad\'s name, text, headline and link. Nothing goes to Meta until you press Create there.</div>' : ''}
      ${toSend.length ? `<div class="mu-list">${toSend.map(muItemHtml).join('')}</div>` : '<div class="aib-muted">Nothing waiting. Drag a video or still in above.</div>'}`;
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
    + `<button type="button" class="btn btn-primary btn-sm" onclick="muOpenSend()" ${picked ? '' : 'disabled'} title="You pick the creative library and check everything first. The ads go in switched on, and run once Meta has reviewed them.">Check and send${picked ? ` ${picked}` : ''} to Meta</button>`; // v3.2.0 (WNDRR: the check "comes up" for stills "but not for video"): it says the check comes next
}

function muItemHtml(v) {
  const local = muState.local.get(v.id) || {};
  const uploading = v.upload_status !== 'ready';
  const stopped = uploading && !local.file && !local.error;
  const still = muIsStill(v.file_name); // v3.1.0: a picture: the whole of it shows, and there's nothing to play
  const pct = local.progress != null ? local.progress : Math.round((Number(v.uploaded_bytes) / Math.max(1, Number(v.size))) * 100);
  const thumb = v.has_thumb ? `<img src="/api/meta-upload/videos/${v.id}/thumb" alt="" loading="lazy">` : '<div class="aib-nothumb"></div>';
  const facts = [muDuration(v.seconds), muShape(v), muSize(v.size), v.uploaded_by ? `added by ${v.uploaded_by}` : ''].filter(Boolean).join(' · ');
  const productLabel = v.no_product ? MU_NO_PRODUCT : v.bundle ? v.bundle_label : (v.product_code ? muState.labelOf.get(v.product_code) || v.product_code : '');
  const many = muToSend().length > 1;
  const picked = muReady(v) && !muState.unpicked.has(v.id);
  const reading = muState.reading.has(v.id);
  let status = '';
  if (local.error) status = `<span class="aib-chip fail">Upload stopped: ${escapeHtml(local.error)}</span> <button type="button" class="aib-link" onclick="muRetry(${v.id})">Try again</button>`;
  else if (stopped) status = '<span class="aib-chip wait">Upload stopped part-way. Drag the same file in again to carry on.</span>';
  else if (uploading) status = `<div class="mu-progress" aria-label="Uploading"><div class="mu-bar" id="mu-bar-${v.id}" style="width:${pct}%"></div></div><span class="aib-muted" id="mu-pct-${v.id}">${local.waiting ? 'Waiting to upload…' : `Uploading ${pct}%`}</span>`;
  else if (v.meta_status === 'failed') status = aimTileChip(v);
  return `<div class="mu-item${picked ? ' picked' : ''}" data-mu-id="${v.id}">
    <label class="mu-pick" title="${muReady(v) ? 'Send this one' : 'Still uploading'}"><input type="checkbox" ${picked ? 'checked' : ''} ${muReady(v) ? '' : 'disabled'} onchange="muTogglePick(${v.id}, this.checked)"></label>
    <button type="button" class="aim-thumb mu-thumb${still ? ' still' : ''}" onclick="muPlay(${v.id})" aria-label="${still ? 'Look at it' : 'Play'}" ${uploading && !local.url ? 'disabled' : ''}>${thumb}${still ? '' : '<span class="aib-play">▶</span>'}</button>
    <div class="aim-fields">
      <div class="mu-title"><b>${escapeHtml(v.file_name)}</b> <span class="aib-muted">${escapeHtml(facts)}</span>
        <button type="button" class="aib-link mu-remove" onclick="muRemove(${v.id})" title="Take it off this page (the file stays in Dropbox)">✕ Remove</button></div>
      ${status ? `<div class="mu-status">${status}</div>` : ''}
      <div class="aim-row">
        <div class="aim-label mu-for${productLabel ? '' : ' need'}">What's it for?
          ${muSearchHtml(v.id, 'product', productLabel, 'Type a product name, a bundle, or “no product”', "What's it for?")}
          ${many ? muApplyHtml(v.id, 'product') : ''}</div>
      </div>
      <div class="aim-row">
        <div class="aim-label">Concept <span class="aib-muted">(goes in the ad name)</span>
          ${muConceptHtml(v)}
          ${many ? muApplyHtml(v.id, 'concept') : ''}</div>
        <div class="aim-label">Text on screen <span class="aib-muted">(optional: starts the ad text)</span>
          <div class="mu-hook">
            <input type="text" class="aic-input" maxlength="300" aria-label="Text on screen" data-mu-hook="${v.id}" placeholder="${muHookHint(still, reading)}" value="${aibAttr(v.hook || '')}" onchange="muSave(${v.id}, { hook: this.value })">
            <button type="button" class="btn btn-ghost btn-sm mu-read" id="mu-read-${v.id}" onclick="muReadTextClick(${v.id})" ${reading || (uploading && !local.frames) ? 'disabled' : ''} title="${still ? 'Claude reads the words on the still' : 'Claude reads the words on screen in the first few seconds'}">${muReadLabel(still, reading)}</button>
          </div></div>
      </div>
    </div>
  </div>`;
}

// v3.2.8 (WNDRR: "would be good to … click apply to all and it fills in the product and another one for the concept")
const MU_APPLY = { product: { name: 'product', pick: 'Pick what this one is for first, then press Apply to all.' }, concept: { name: 'concept', pick: 'Pick a concept first, then press Apply to all.' } };
const muApplyHtml = (id, what) => `<button type="button" class="aib-link mu-apply" onclick="muApplyToAll(${id}, '${what}')" title="Puts this ${MU_APPLY[what].name} on everything in the list, instead of what's picked there now">Apply to all</button>`;
async function muApplyToAll(id, what) {
  await new Promise((r) => { setTimeout(r, 200); }); // a concept typed in full is picked as the box is left
  await muState.pending;
  const v = muState.videos.find((x) => x.id === id);
  if (!v) return;
  if (what === 'product' ? !muHasProduct(v) : !v.concept_name) { toast(MU_APPLY[what].pick, true); return; }
  const others = muToSend().filter((x) => x.id !== id).map((x) => x.id);
  if (!others.length) return;
  const run = async () => {
    try {
      const { videos } = await api(`/meta-upload/videos/${id}/apply`, { method: 'POST', body: JSON.stringify({ what, video_ids: others }) });
      const now = new Map(videos.map((x) => [x.id, x]));
      const fields = what === 'product' ? ['no_product', 'drop_id', 'product_code', 'bundle', 'bundle_label'] : ['concept_name'];
      // only what was applied: an upload's own progress may have moved on since the app answered
      muState.videos = muState.videos.map((x) => (now.has(x.id) ? { ...x, ...Object.fromEntries(fields.map((f) => [f, now.get(x.id)[f]])) } : x));
      muRender(true);
      toast(`That ${MU_APPLY[what].name} is on all ${videos.length + 1} now.`);
    } catch (err) {
      toast(err.message, true);
    }
  };
  muState.pending = muState.pending.then(run);
}

const muHookHint = (still, reading) => (reading ? `Reading the text ${still ? 'on the still' : 'in the video'}…` : `The hook, as it's written ${still ? 'on the still' : 'in the video'}`);
const muReadLabel = (still, reading) => (reading ? 'Reading…' : still ? 'Read from still' : 'Read from video');

// The Concept box (v3.2.3, WNDRR: "would be good if you can type and search rather than scroll"): the team's approved concepts, found by
// typing, the same way as the product box. A concept saved before that isn't on the list stays picked.
function muConceptHtml(v) {
  const list = muState.concepts;
  const cur = v.concept_name || '';
  if (!list || !list.length) {
    return `<input type="text" class="aic-input" maxlength="120" aria-label="Concept" placeholder="e.g. TRY ON" value="${aibAttr(cur)}" onchange="muSave(${v.id}, { concept_name: this.value })">`;
  }
  const match = list.find((c) => c.name.toLowerCase() === cur.toLowerCase());
  return muSearchHtml(v.id, 'concept', match ? match.name : cur, 'Type a concept, like “in the wild”', 'Concept');
}
const muSearchHtml = (id, kind, chosen, hint, label) => `<div class="mpm-search mu-search" data-mu-pick="${id}" data-mu-kind="${kind}">
            <input type="text" class="aic-input mpm-search-input${chosen ? ' chosen' : ''}" role="combobox" aria-label="${label}" aria-expanded="false" aria-autocomplete="list" autocomplete="off"
              placeholder="${hint}" value="${aibAttr(chosen)}" data-chosen="${aibAttr(chosen)}">
            <ul class="mpm-results" role="listbox" hidden></ul>
          </div>`;

function muSentRender() {
  const card = document.getElementById('mu-sent-card');
  if (!card) return;
  const sent = muState.videos.filter(muSent);
  if (!sent.length) { card.hidden = true; card.innerHTML = ''; return; }
  card.hidden = false;
  card.innerHTML = `<h2 class="aib-h3">Sent to Meta <span class="aib-muted">(last 60 days)</span></h2>
    <div class="aib-grid">${sent.map((v) => `<div class="aib-tile in-meta">
      <button type="button" class="aib-thumb${muIsStill(v.file_name) ? ' still' : ''}" onclick="muPlay(${v.id})" aria-label="${muIsStill(v.file_name) ? 'Look at it' : 'Play'}">${v.has_thumb ? `<img src="/api/meta-upload/videos/${v.id}/thumb" alt="" loading="lazy">` : '<div class="aib-nothumb"></div>'}${muIsStill(v.file_name) ? '' : '<span class="aib-play">▶</span>'}</button>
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

// The product search (the same look as Ad Matching's): every word typed must be in the product's name or code.
// "No product" is always offered at the top, then the bundles (v3.2.8), then the products.
// An "s" on the end doesn't matter: "shorts" finds SHORT.
const muNorm = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const muTokens = (query) => muNorm(query).split(' ').filter(Boolean).map((t) => (t.length > 3 ? t.replace(/s$/, '') : t));
function muMatches(query, limit = 8) {
  const tokens = muTokens(query);
  const all = [...muState.byLabel.keys()];
  const fits = (text) => { const n = muNorm(text); return tokens.every((t) => n.includes(t)); };
  const hits = tokens.length ? all.filter((l) => fits(`${l} ${muState.byLabel.get(l).product_code}`)) : all;
  return { tokens, list: hits.slice(0, limit), total: hits.length, bundles: muState.bundles.filter((b) => fits(b.label)) };
}
// v3.2.3: the concepts that match, best first: the ones that start with what's typed, then the rest in the list's order. The first letters
// work too ("itw" finds IN THE WILD).
function muConceptMatches(query) {
  const tokens = muTokens(query);
  const typed = muNorm(query);
  const all = muState.concepts || [];
  if (!tokens.length) return { tokens, list: all };
  const letters = (c) => muNorm(c.name).split(' ').map((w) => w[0]).join('');
  const hits = all.filter((c) => { const n = muNorm(c.name); return tokens.every((t) => n.includes(t)) || letters(c) === typed; });
  const first = (c) => (muNorm(c.name).startsWith(typed) || letters(c) === typed ? 0 : 1);
  return { tokens, list: hits.slice().sort((a, b) => first(a) - first(b)) };
}
function muPickOf(el) {
  const box = el && el.closest ? el.closest('.mu-search') : null;
  return box ? { box, concept: box.dataset.muKind === 'concept', id: Number(box.dataset.muPick), input: box.querySelector('input'), results: box.querySelector('.mpm-results') } : null;
}
function muPickClose(r) {
  r.results.hidden = true;
  r.input.setAttribute('aria-expanded', 'false');
}
function muConceptOpen(r) {
  const typed = r.input.value.trim();
  const res = muConceptMatches(typed === r.input.dataset.chosen ? '' : typed);
  let group = null;
  r.results.innerHTML = res.list.map((c) => {
    const g = c.group || 'Other';
    const head = !res.tokens.length && g !== group ? `<li class="mpm-hint mu-group" role="presentation">${escapeHtml(g)}</li>` : ''; // headings only while it's the whole list
    group = g;
    return `${head}<li class="mpm-opt" role="option" data-label="${aibAttr(c.name)}"><span class="mpm-opt-name">${mpmHighlight(c.name, res.tokens)}</span></li>`;
  }).join('') || `<li class="mpm-hint" role="presentation">No concept matches “${escapeHtml(typed)}”</li>`;
  r.results.hidden = false;
  r.results.scrollTop = 0;
  r.input.setAttribute('aria-expanded', 'true');
}
function muPickOpen(r) {
  if (r.concept) { muConceptOpen(r); return; }
  const typed = r.input.value.trim();
  const res = muMatches(typed === r.input.dataset.chosen ? '' : typed);
  const none = `<li class="mpm-opt" role="option" data-label="${aibAttr(MU_NO_PRODUCT)}"><span class="mpm-opt-name">${escapeHtml(MU_NO_PRODUCT)}</span></li>`;
  const opt = (l) => `<li class="mpm-opt" role="option" data-label="${aibAttr(l)}"><span class="mpm-opt-name">${mpmHighlight(l, res.tokens)}</span></li>`;
  const head = (t) => `<li class="mpm-hint mu-group" role="presentation">${t}</li>`;
  const deals = res.bundles.length ? head('Bundles') + res.bundles.map((b) => opt(b.label)).join('') + (res.list.length ? head('Products') : '') : '';
  const opts = deals + res.list.map(opt).join('');
  const more = res.total > res.list.length ? `<li class="mpm-hint" role="presentation">${res.total - res.list.length} more: keep typing to narrow it down</li>` : '';
  const empty = !muState.products ? '<li class="mpm-hint" role="presentation">Loading the products…</li>'
    : !res.list.length && !res.bundles.length && res.tokens.length ? `<li class="mpm-hint" role="presentation">No product matches “${escapeHtml(typed)}”</li>` : '';
  r.results.innerHTML = none + opts + more + empty;
  r.results.hidden = false;
  r.results.scrollTop = 0;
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
  if (r.concept) {
    r.input.value = label;
    r.input.dataset.chosen = label;
    r.input.classList.toggle('chosen', Boolean(label));
    muPickClose(r);
    muSave(r.id, { concept_name: label });
    return;
  }
  let product = null;
  const deal = muState.bundles.find((b) => b.label === label);
  if (label === MU_NO_PRODUCT) product = 'none';
  else if (deal) product = { bundle: deal.id };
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
  document.addEventListener('focusin', (e) => {
    const r = inside(e);
    if (!r || e.target !== r.input) return;
    muPickOpen(r);
    if (r.input.value && r.input.value === r.input.dataset.chosen) setTimeout(() => r.input.select(), 0); // typing replaces what was picked
  });
  document.addEventListener('keydown', (e) => {
    const r = inside(e);
    if (!r || e.target !== r.input) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (r.results.hidden) muPickOpen(r); muPickMove(r, e.key === 'ArrowDown' ? 1 : -1); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      const opts = [...r.results.querySelectorAll('.mpm-opt')]; // [No product, …the bundles and products that match]
      const typed = r.input.value.trim();
      const first = r.concept ? opts[0] : (opts[1] || (/^(no|none|brand)\b/i.test(typed) ? opts[0] : null));
      const changed = typed && typed !== r.input.dataset.chosen; // v3.2.3: Enter in a box that's already picked leaves it as it is
      const li = r.results.hidden ? null : (r.results.querySelector('.mpm-opt.active') || (changed ? first : null));
      if (li) muPickChoose(r, li.dataset.label);
      else if (!changed) muPickClose(r);
    } else if (e.key === 'Escape') muPickClose(r);
  });
  // mousedown (not click) so the pick lands before the box loses focus
  document.addEventListener('mousedown', (e) => {
    const li = e.target.closest && e.target.closest('#mu-root .mu-search .mpm-opt');
    if (!li) {
      // clicking back into a box that still has the cursor opens its list again
      const r = inside(e);
      if (r && e.target === r.input && r.input === document.activeElement && r.results.hidden) muPickOpen(r);
      return;
    }
    e.preventDefault();
    muPickChoose(muPickOf(li), li.dataset.label);
  });
  // Leaving the box without picking puts back what was picked before.
  document.addEventListener('focusout', (e) => {
    const r = inside(e);
    if (!r || e.target !== r.input) return;
    setTimeout(() => {
      muPickClose(r);
      if (!r.input.isConnected) return; // the list was redrawn: the cursor is back in the new box
      if (r.concept && r.input.dataset.chosen && !r.input.value.trim()) { muPickChoose(r, ''); return; } // emptied: no concept
      const whole = r.concept && r.input.value !== r.input.dataset.chosen && (muState.concepts || []).find((c) => muNorm(c.name) === muNorm(r.input.value));
      if (whole) { muPickChoose(r, whole.name); return; } // typed out in full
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
    upFiles.drop(`meta-${id}`);
    muState.videos = muState.videos.filter((x) => x.id !== id);
    muRender(true);
  } catch (err) {
    toast(err.message, true);
  }
}

function muPlay(id) {
  const v = muState.videos.find((x) => x.id === id);
  const local = muState.local.get(id);
  if (v && muIsStill(v.file_name)) { aibShowStill(local && local.url ? local.url : `/api/meta-upload/videos/${id}/play`, v.file_name); return; }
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
// v3.1.0: "seeked" can come a moment before the frame is drawn (the first video after the page opens came out black), so it also waits for the
// frame itself, up to 0.4 s.
function muSeek(v, t) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('seek')), 8000);
    let drawn = !v.requestVideoFrameCallback;
    let seeked = false;
    const finish = () => { if (seeked && drawn) { clearTimeout(timer); resolve(); } };
    if (!drawn) v.requestVideoFrameCallback(() => { drawn = seeked || drawn; finish(); if (!drawn) v.requestVideoFrameCallback(() => { drawn = true; finish(); }); });
    v.onseeked = () => {
      seeked = true;
      finish();
      setTimeout(() => { drawn = true; finish(); }, 400);
    };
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

// v3.1.0: a still: a small JPEG of it for the lists, and one big enough for Claude to read the words on it. Clear parts of a PNG go white.
const MU_FRAME_MAX = 600 * 1024; // the biggest picture the app sends Claude
function muStillJpeg(img, width, quality) {
  const w = Math.max(1, Math.min(width, img.naturalWidth));
  const h = Math.max(1, Math.round(img.naturalHeight * (w / img.naturalWidth)));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, w, h);
  g.drawImage(img, 0, 0, w, h);
  return c.toDataURL('image/jpeg', quality);
}
function muStillFrame(img) {
  const bytes = (url) => ((url.length - url.indexOf(',') - 1) * 3) / 4;
  for (const [w, q] of [[1080, 0.82], [900, 0.75], [720, 0.7], [540, 0.6]]) {
    const url = muStillJpeg(img, w, q);
    if (bytes(url) <= MU_FRAME_MAX) return url;
  }
  return null;
}
function muLoadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const timer = setTimeout(() => reject(new Error('image')), 20000);
    img.onload = () => { clearTimeout(timer); (img.naturalWidth ? resolve(img) : reject(new Error('image'))); };
    img.onerror = () => { clearTimeout(timer); reject(new Error('image')); };
    img.src = src;
  });
}
// The same shape as muReadVideo. bad: the browser couldn't open it as a picture.
async function muReadStill(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await muLoadImage(url);
    const small = muStillJpeg(img, 360, 0.82);
    const thumb = await (await fetch(small)).blob();
    const frame = muStillFrame(img);
    return { url, seconds: null, width: img.naturalWidth, height: img.naturalHeight, thumb, frames: frame ? [frame] : [] };
  } catch (e) {
    return { url, seconds: null, width: null, height: null, thumb: null, frames: [], bad: true };
  }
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
    if (replace && !data.text) toast(muStillRow(id) ? "Claude couldn't see any text on the still." : "Claude couldn't see any text on screen in the first few seconds.");
  } catch (err) {
    if (replace) toast(err.message, true);
  }
  muState.reading.delete(id);
  muReadShow(id);
}
const muStillRow = (id) => { const v = muState.videos.find((x) => x.id === id); return Boolean(v && muIsStill(v.file_name)); };
function muReadShow(id) {
  const still = muStillRow(id);
  const reading = muState.reading.has(id);
  const box = document.querySelector(`[data-mu-hook="${id}"]`);
  const btn = document.getElementById(`mu-read-${id}`);
  if (box) box.placeholder = muHookHint(still, reading);
  if (btn) { btn.disabled = reading; btn.textContent = muReadLabel(still, reading); }
}
async function muReadTextClick(id) {
  await muState.pending; // a hook being saved goes in first
  const local = muState.local.get(id);
  let frames = local && local.frames && local.frames.length ? local.frames : null;
  if (!frames) {
    muState.reading.add(id);
    muReadShow(id);
    frames = muStillRow(id)
      ? await muLoadImage(`/api/meta-upload/videos/${id}/play`).then((img) => [muStillFrame(img)].filter(Boolean), () => [])
      : await muRemoteStills(id);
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
// stills: false = only the picture (v3.1.0, the AI Ads Builder's clips, which can be 40 at once)
function muReadVideo(file, { stills = true } = {}) {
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
        if (stills) frames = await muStills(v);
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
  if (files.length) upKeepAwake('meta', true); // asked as they're dropped in: a moment later Safari says no
  for (const file of files) {
    const problem = muFileProblem(file);
    if (problem) { toast(problem, true); continue; }
    try {
      const info = await (muIsStill(file.name) ? muReadStill(file) : muReadVideo(file));
      if (info.bad) { toast(`“${file.name}” couldn't be opened as a picture. Export it again as a JPG or PNG.`, true); continue; }
      const { video } = await api('/meta-upload/videos', {
        method: 'POST',
        body: JSON.stringify({ file_name: file.name, size: file.size, seconds: info.seconds, width: info.width, height: info.height }),
      });
      muState.videos = [video, ...muState.videos.filter((v) => v.id !== video.id)];
      muState.local.set(video.id, { file, url: info.url, thumb: info.thumb, frames: info.frames, progress: Math.round((video.uploaded_bytes / file.size) * 100), waiting: true });
      muState.queue.push({ id: video.id });
      upFiles.keep(`meta-${video.id}`, file);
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

// One video at a time, in 8 MB pieces. A piece that fails is tried again; the app says where to carry on from (v3.1.4: uploads.js).
async function muNextUpload() {
  if (muState.uploading) return;
  const next = muState.queue.shift();
  if (!next) { upKeepAwake('meta', false); return; }
  muState.uploading = true;
  upKeepAwake('meta', true);
  const local = muState.local.get(next.id);
  try {
    if (local && !local.cancelled) {
      local.waiting = false;
      if (await upAlone(`meta-${next.id}`, () => muSendPieces(next.id, local)) === UP_ELSEWHERE) { // another window has it: looked at again soon
        local.waiting = true;
        setTimeout(() => { muState.queue.push(next); muNextUpload(); }, 5000);
        muState.uploading = false;
        muNextUpload();
        return;
      }
      const v = muState.videos.find((x) => x.id === next.id);
      if (!local.thumb && v && !v.has_thumb && local.file && !local.cancelled) { // picked up after a refresh, which lost its still
        const info = await (muIsStill(v.file_name) ? muReadStill(local.file) : muReadVideo(local.file, { stills: false }));
        local.thumb = info.thumb;
        URL.revokeObjectURL(info.url);
      }
      if (local.thumb) {
        await fetch(`/api/meta-upload/videos/${next.id}/thumb`, { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'image/jpeg' }, body: local.thumb, signal: AbortSignal.timeout(UP_STALL_MS) }).catch(() => {});
      }
      if (!local.cancelled) upFiles.drop(`meta-${next.id}`);
      // v3.2.0: looked up again. The text read from the video (or a pick being saved) may have swapped the row while its still went in, and
      // marking the old one left the row stuck on "Uploading 100%", with no tick box and one short on the button.
      const now = muState.videos.find((x) => x.id === next.id);
      if (now) { now.upload_status = 'ready'; now.uploaded_bytes = now.size; now.has_thumb = Boolean(local.thumb) || now.has_thumb; }
    }
  } catch (err) {
    if (local) local.error = err.message;
  }
  muState.uploading = false;
  muRender(true);
  muNextUpload();
}

function muSendPieces(id, local) {
  const v = muState.videos.find((x) => x.id === id);
  return muSendFile({
    id,
    file: local.file,
    offset: Number(v && v.uploaded_bytes) || 0,
    cancelled: () => local.cancelled,
    patient: true,
    waiting: (yes) => {
      const pct = document.getElementById(`mu-pct-${id}`);
      if (pct && yes) pct.textContent = 'No connection. It carries on by itself.';
    },
    show: (done, bytes) => {
      local.progress = done;
      if (v) v.uploaded_bytes = bytes;
      const bar = document.getElementById(`mu-bar-${id}`);
      const pct = document.getElementById(`mu-pct-${id}`);
      if (bar) bar.style.width = `${done}%`;
      if (pct) pct.textContent = `Uploading ${done}%`;
    },
  });
}

// One file, piece by piece, to an upload the app has started. base: where (v3.1.0: a still on its concept's row goes to /api/concept-stills).
// v3.1.4 (uploads.js): a piece that stops moving is sent again, in smaller pieces while the connection is poor. patient: a lost connection is
// waited for, however long it takes (waiting(true) while it does), rather than told as a problem after a few tries. show(percent, bytes in so far).
async function muSendFile({ base = '/api/meta-upload', id, file, offset = 0, show: showPct, cancelled = () => false, patient = false, waiting = () => {} }) {
  let drops = 0; // in a row
  let nos = 0; // in a row, the app or Dropbox saying no
  let size = muState.chunk;
  const show = (more = 0) => showPct(Math.min(100, Math.round(((offset + more) / file.size) * 100)), offset);
  show();
  while (offset < file.size) {
    if (cancelled()) return;
    const answer = await upPiece({ url: `${base}/videos/${id}/data?offset=${offset}`, piece: file.slice(offset, offset + size), moved: show });
    const { status = 0, body = {} } = answer || {};
    const at = body.uploaded_bytes == null ? NaN : Number(body.uploaded_bytes);
    if (status >= 200 && status < 300 && Number.isFinite(at)) {
      if (drops > 1) waiting(false);
      offset = at;
      drops = 0;
      nos = 0;
      size = Math.min(muState.chunk, size * 2);
      show();
      if (body.done) return;
      continue;
    }
    if (status === 401) { showPasswordScreen(); throw new Error('Signed out. Sign in, then press Try again.'); }
    const no = (status >= 400 && status < 500 && ![408, 429].includes(status)) || (status >= 500 && Boolean(body.error));
    if (status === 409 && Number.isFinite(at)) {
      offset = at; // carry on from where the app has got to
      show();
    } else if (no && status < 500) {
      throw Object.assign(new Error(body.error || `the app said no (${status})`), { status });
    }
    if (no) {
      nos += 1;
      if (nos > UP_MAX_NOS) throw new Error(body.error || 'the app keeps saying no');
      await upPause(Math.min(15000, 1000 * nos));
      continue;
    }
    // the connection dropped, or the app is being updated
    drops += 1;
    size = Math.max(UP_MIN_PIECE, Math.floor(size / 2));
    try {
      await file.slice(offset, offset + 1).arrayBuffer();
    } catch (err) {
      throw new Error("the file can't be read any more. Drag it in again"); // moved, renamed or deleted since it was picked
    }
    if (!patient && drops > 5) throw new Error('the connection keeps dropping');
    if (drops > 1) waiting(true);
    await upPause(Math.min(20000, 1000 * drops));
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
    toast(`Pick what ${missing.length === 1 ? `“${missing[0].file_name}” is` : `${missing.length} of them are`} for first (red box): a product, a bundle, or No product.`, true);
    return;
  }
  await aimLoad({ mode: 'upload' }, { video_ids: picked.map((v) => v.id) });
}
