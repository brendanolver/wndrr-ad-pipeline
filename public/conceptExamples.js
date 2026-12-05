// "▶ Examples (N)" (v2.1.8): in the Reference column of a product's Creative Production and of Overall Drop Creative,
// a video concept with example ads in Dropbox (AI ADS BUILDER/EXAMPLES/<CONCEPT>) gets a button that plays them here.
// They're the same videos the AI video maker learns from, so changing a folder changes both. Server: /api/concept-examples.

const cxState = { counts: {}, at: 0, open: null };
const CX_FRESH_MS = 60 * 1000;
const cxAttr = (v) => escapeHtml(v).replace(/"/g, '&quot;').replace(/'/g, '&#39;'); // escapeHtml leaves quotes
const CX_PLAY = '<svg viewBox="0 0 24 24" width="11" height="11" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg>';

// The empty spot a concept's button fills in once the counts are known (nothing for a still image: AI ads are videos).
function cxSlotHtml(conceptName, isStatic) {
  if (isStatic || !conceptName) return '';
  return `<span class="cx-slot" data-concept="${cxAttr(conceptName)}"></span>`;
}

// Fills every empty spot under `root` with ▶ Examples (N); one request for the whole table.
async function cxFill(root) {
  if (!root) return;
  const slots = [...root.querySelectorAll('.cx-slot')];
  if (!slots.length) return;
  const names = [...new Set(slots.map((s) => s.dataset.concept).filter(Boolean))];
  const stale = Date.now() - cxState.at > CX_FRESH_MS;
  const missing = stale ? names : names.filter((n) => !(n in cxState.counts));
  if (missing.length) {
    try {
      const q = missing.map((n) => `c=${encodeURIComponent(n)}`).join('&');
      const r = await api(`/concept-examples?${q}`);
      if (stale) { cxState.counts = {}; cxState.at = Date.now(); }
      missing.forEach((n) => { cxState.counts[n] = (r.concepts && r.concepts[n]) || null; });
    } catch (e) {
      return; // no examples button is better than an error on the table
    }
  }
  slots.forEach((slot) => {
    if (!slot.isConnected) return;
    const found = cxState.counts[slot.dataset.concept];
    slot.innerHTML = found && found.count
      ? `<button type="button" class="cx-btn" onclick="cxOpen(this.closest('.cx-slot').dataset.concept)" title="Watch the example ads the AI learns from (Dropbox › ${cxAttr(found.folder)})">${CX_PLAY} Examples (${found.count})</button>`
      : '';
    slot.classList.toggle('has-examples', !!(found && found.count));
  });
}

async function cxOpen(conceptName) {
  cxState.open = { concept: conceptName, videos: [], at: -1 };
  document.getElementById('cx-modal-title').textContent = `Example ads: ${conceptName}`;
  const body = document.getElementById('cx-modal-body');
  body.innerHTML = '<div class="cx-loading">Getting the examples from Dropbox…</div>';
  openModal('cx-modal');
  try {
    const r = await api(`/concept-examples/videos?concept=${encodeURIComponent(conceptName)}`);
    if (!cxState.open || cxState.open.concept !== conceptName) return;
    cxState.open.videos = r.videos || [];
    if (!cxState.open.videos.length) {
      body.innerHTML = `<div class="cx-empty">No example ads for this concept yet. Put some in Dropbox: AI ADS BUILDER › EXAMPLES › a folder named like the concept.</div>`;
      return;
    }
    const more = r.videos.length > r.ai_uses ? ` The AI uses the newest ${r.ai_uses}.` : '';
    body.innerHTML = `
      <div class="cx-where">From Dropbox: <b>${escapeHtml(r.label || '')}</b>. These are what the AI copies the look of when it makes ads for this concept.${more} Delete any that don't fit, or add better ones, in that folder.</div>
      <div class="cx-wrap">
        <div class="cx-player"><div class="cx-stage" id="cx-stage"></div><div class="cx-now" id="cx-now"></div></div>
        <ol class="cx-list">${cxState.open.videos.map((v, i) => `<li><button type="button" class="cx-item" data-i="${i}" onclick="cxPlay(${i})">${CX_PLAY}<span>${escapeHtml(v.name.replace(/\.[^.]+$/, ''))}</span></button></li>`).join('')}</ol>
      </div>`;
    cxPlay(0);
  } catch (e) {
    body.innerHTML = `<div class="cx-empty">${escapeHtml(e.message)}</div>`;
  }
}

async function cxPlay(i) {
  const open = cxState.open;
  const v = open && open.videos[i];
  if (!v) return;
  open.at = i;
  document.querySelectorAll('#cx-modal-body .cx-item').forEach((b) => b.classList.toggle('on', Number(b.dataset.i) === i));
  const stage = document.getElementById('cx-stage');
  const now = document.getElementById('cx-now');
  stage.innerHTML = '<div class="cx-loading">Loading…</div>';
  now.textContent = v.name;
  try {
    const { link } = await api(`/concept-examples/play?path=${encodeURIComponent(v.path)}`);
    if (cxState.open !== open || open.at !== i) return;
    stage.innerHTML = `<video controls autoplay playsinline src="${cxAttr(link)}"></video>`;
    const video = stage.querySelector('video');
    video.addEventListener('error', () => {
      stage.innerHTML = `<div class="cx-empty">This video won't play in this browser. <a href="${cxAttr(link)}" target="_blank" rel="noopener noreferrer">Download it</a> to watch, or open the app in Safari or Chrome on a Mac.</div>`;
    });
    video.addEventListener('ended', () => { if (cxState.open === open && open.at === i && i + 1 < open.videos.length) cxPlay(i + 1); });
  } catch (e) {
    stage.innerHTML = `<div class="cx-empty">${escapeHtml(e.message)}</div>`;
  }
}

function cxClose() {
  const stage = document.getElementById('cx-stage');
  if (stage) stage.innerHTML = ''; // stops the video
  cxState.open = null;
  closeModal('cx-modal');
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && document.getElementById('cx-modal') && document.getElementById('cx-modal').classList.contains('show')) cxClose();
});
