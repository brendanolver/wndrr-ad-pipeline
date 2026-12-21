// v2.8.1 (WNDRR, 15 Dec 2026: "Creative Production – Ad Review & Editing Workspace"): View Ads under a concept on an Upcoming Drops product
// is one workspace. Left: the concept's generated ads (newest first; All / Latest Batch / Picked / Uploaded; thumbnails only, 10 at a time).
// Middle: the selected ad, big, with Pick this ad and Download (the full-size file from Dropbox). Right: Edit & Regenerate (hook, font,
// weight, variations, music, editing instructions, Generate new version) and Edit Details (what the app knows about that ad). Under them:
// the concept's picked ads and Upload to Meta (the existing Send to Meta window; switched on since v2.9.7).
// Selecting an ad never picks it. Only the selected ad's video is loaded. A refresh every few seconds (aiBuilder.js) updates the list, the
// counts and the bar without touching the player or a box being typed in.
// Uses aibpState, aicJobsFor, aibPick, aimOpen, aicBusy (aiBuilder.js), prodRetry, prodMakeLoadFonts, prodDropboxUrl (production.js).
// v2.8.4: words as on the Edits column: edits are every version made; an edit is an ad once it's picked ("N edits · N picked").
// v2.8.3 (WNDRR, 16 Dec 2026: "make the latest generated ads the primary focus of the review process, while still providing easy access to
// all historical versions"): the library opens on Latest Edits, the newest finished set only (1 ad, or the 3 variations made together),
// with View Previous Edits (every other ad, newest first, collapsed, 10 at a time) under it. All Edits / Picked / Uploaded as before. A set
// that finishes while it's open becomes Latest Edits and its newest ad is shown, unless another ad is being watched or changed.
// v2.8.6 (WNDRR, 16 Dec 2026: "Creative Production – Introduce Review Status"): every edit is unreviewed until someone on the team marks it
// reviewed, picks it or hides it (shared, saved on the server; opening or playing it changes nothing). Under the preview: Mark as Reviewed
// (Reviewed once it is; pressing that marks it unreviewed again), Pick This Ad (picks and reviews it; Picked unpicks it and it stays
// reviewed) and Download. The library has Needs Review (the unreviewed edits, newest first) and an amber dot on each unreviewed edit.
// Review Edits on the Edits column opens it on Needs Review with the newest one on screen; reviewing or picking there goes on to the next.

const AW_PAGE = 10;
const AW_NOTE_MAX = 300;
const AW_FILES = 'audio/*,video/mp4,video/quicktime,.mp3,.m4a,.wav,.aac';
const awState = {
  ws: new Map(), // concept id -> its workspace: selected ad, filter, how many shown, tab, form
  plans: new Map(), // `${drop}|${product}|${concept}` -> the concept's hooks, songs and fonts (GET /ai-cloud/make-plan), 'loading' or { error }
  fonts: null, // the hook fonts (lib/hookFonts.js), once a plan has come
  maxUploadMb: 60,
  audio: null,
  playing: null, // concept id whose song is playing
};

const awEsc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const awIcon = (name) => `<svg class="ic" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
const AW_SVG = {
  film: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/></svg>',
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg>',
  down: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 10.5l5 5 5-5M5 20h14"/></svg>',
  left: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>',
  right: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>',
  caret: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
  clock: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
  spark: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 2.5l1.8 5.2 5.2 1.8-5.2 1.8L11 16.5l-1.8-5.2L4 9.5l5.2-1.8z"/><path d="M18.5 14l.9 2.6 2.6.9-2.6.9-.9 2.6-.9-2.6-2.6-.9 2.6-.9z"/></svg>',
  wand: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20L15 9M13 7l2-2 4 4-2 2zM6 3v3M4.5 4.5h3M19 14v3M17.5 15.5h3M10 2.5v2M9 3.5h2"/></svg>',
  doc: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5M10 12h6M10 16h6"/></svg>',
  stack: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/></svg>',
  music: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/></svg>',
  box: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7l9-4 9 4v10l-9 4-9-4z"/><path d="M3 7l9 4 9-4M12 11v10"/></svg>',
  eye: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/></svg>',
};
// Meta's mark (the same drawing as the Meta column)
const AW_META = typeof PROD_META_SVG !== 'undefined' ? PROD_META_SVG : '';

// ---------- The data ----------
const awKey = (assetId) => `${aibpState.dropId}|${aibpState.product && aibpState.product.product_code}|${assetId}`;
const awConcept = (assetId) => ((aibpState.data && aibpState.data.concepts) || []).find((c) => c.id === assetId) || null;
const awShown = (v) => !v.hidden_at;
const awInMeta = (v) => v.meta_status === 'done';
const awSending = (v) => v.meta_status === 'queued' || v.meta_status === 'working';
const awEligible = (v) => v.picked && !v.hidden_at && (!v.meta_status || v.meta_status === 'failed');
const awUnreviewed = (v) => v.reviewed === false; // v2.8.6
// v2.8.7: the edits of a concept nobody has reviewed yet (hidden ones not counted), newest first
const awToReview = (assetId) => awAds(assetId).filter((a) => awShown(a.v) && awUnreviewed(a.v));

// Every ad of the concept, newest first, each with its set (job)
function awAds(assetId) {
  const jobs = aicJobsFor(assetId);
  const ads = [];
  jobs.forEach((j) => (j.videos || []).forEach((v) => ads.push({ v, job: j })));
  return ads.sort((a, b) => (b.v.version || 0) - (a.v.version || 0) || b.v.id - a.v.id);
}

// v2.9.8: after Refresh, each open concept's workspace starts on the ad that was picked, with the same filter and tab
function awResume(list) {
  awState.resume = new Map((Array.isArray(list) ? list : []).filter((x) => Array.isArray(x) && x[1] && typeof x[1] === 'object').map(([id, w]) => [Number(id), w]));
}
function awWs(assetId) {
  if (!awState.ws.has(assetId)) {
    const latest = awLatestJob(assetId);
    // prevOpen / prevLimit: View Previous Edits (collapsed, 10 at a time). auto: the ad on screen wasn't clicked (it was the newest). latestId:
    // the set Latest Edits shows, so a newer one finishing can be noticed (awFollowLatest).
    awState.ws.set(assetId, { selected: null, filter: 'latest', limit: AW_PAGE, prevOpen: false, prevLimit: AW_PAGE, auto: true, latestId: latest ? latest.id : null, tab: 'edit', form: null, sending: false, menu: false, fontMenu: false, seen: new Set() });
    const back = awState.resume && awState.resume.get(assetId); // v2.9.8: after Refresh
    if (back) {
      awState.resume.delete(assetId);
      const ws = awState.ws.get(assetId);
      if (['latest', 'all', 'picked', 'uploaded', 'review'].includes(back.filter)) ws.filter = back.filter;
      if (back.tab === 'details') ws.tab = 'details';
      if (Number.isInteger(back.selected)) { ws.selected = back.selected; ws.auto = false; }
    }
  }
  return awState.ws.get(assetId);
}

// The newest set that has ads: "Latest Edits" (a set being made, or one that failed, has none, so the one before stays)
// v2.8.4: the newest FINISHED set (a set still being made isn't it, even once its first edits are in), the same one the Edits column
// counts as "N latest"
function awLatestJob(assetId) {
  return aicJobsFor(assetId).find((j) => !aicBusy(j) && (j.videos || []).some(awShown)) || null;
}

const AW_FILTERS = [['review', 'Needs Review'], ['latest', 'Latest Edits'], ['all', 'All Edits'], ['picked', 'Picked'], ['uploaded', 'Uploaded']];
const awFilterLabel = (k, n) => (k === 'latest' && n === 1 ? 'Latest Edit' : Object.fromEntries(AW_FILTERS)[k]);
function awFiltered(assetId, filter) {
  const shown = awAds(assetId).filter((a) => awShown(a.v));
  if (filter === 'latest') { const j = awLatestJob(assetId); return shown.filter((a) => j && a.job.id === j.id); }
  // v2.8.7: an edit opened in Needs Review stays in it (without its dot) until you leave Needs Review, so the list doesn't jump, like an
  // inbox's Unread view
  if (filter === 'review') { const ws = awState.ws.get(assetId); return shown.filter((a) => awUnreviewed(a.v) || Boolean(ws && ws.seen && ws.seen.has(a.v.id))); }
  if (filter === 'picked') return shown.filter((a) => a.v.picked);
  if (filter === 'uploaded') return shown.filter((a) => awInMeta(a.v));
  return shown;
}
// View Previous Edits: every ad that isn't in Latest Edits, newest first
function awPrevious(assetId) {
  const j = awLatestJob(assetId);
  return awAds(assetId).filter((a) => awShown(a.v) && !(j && a.job.id === j.id));
}
// The ads in the list on screen, in order (< > step through them): Latest Edits, then Previous Edits when they're open
function awNavList(assetId) {
  const ws = awWs(assetId);
  if (ws.filter !== 'latest') return awFiltered(assetId, ws.filter);
  return ws.prevOpen ? [...awFiltered(assetId, 'latest'), ...awPrevious(assetId)] : awFiltered(assetId, 'latest');
}

// What the ad is, in the library: "AI edit", or what was changed to make it
const AW_CHANGE = { hook: 'New hook', song: 'New song', font: 'New font', position: 'Text moved', instructions: 'Your changes' }; // v2.9.8: position
function awKind(job) {
  const c = (job.brief && job.brief.cloud) || {};
  if (c.regen_of && Array.isArray(c.regen_of.changes) && c.regen_of.changes.length) {
    const ch = c.regen_of.changes;
    return ch.includes('instructions') ? AW_CHANGE.instructions : ch.map((k) => AW_CHANGE[k] || k).join(' + ');
  }
  if (c.remake) return [c.remake.new_song ? 'New song' : '', c.remake.new_hook ? 'New hook' : ''].filter(Boolean).join(' + ') || 'Remade';
  if (c.feedback) return AW_CHANGE.instructions;
  return 'AI edit';
}

const awDur = (s) => { const n = Math.round(Number(s) || 0); return n ? `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}` : ''; };
const awDay = (when) => (when ? new Date(when).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' }) : '');
const awWhen = (when) => (when ? new Date(when).toLocaleString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
const awMadeAt = (a) => a.v.created_at || a.job.finished_at || a.job.created_at;
const awPlural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// The ad on screen: the one clicked, else the newest
function awSelected(assetId) {
  const ws = awWs(assetId);
  const shown = awAds(assetId).filter((a) => awShown(a.v));
  let a = shown.find((x) => x.v.id === ws.selected);
  if (!a) {
    a = shown[0] || null;
    ws.selected = a ? a.v.id : null;
    ws.form = null;
  }
  if (a && (!ws.form || ws.form.videoId !== a.v.id)) ws.form = awFormFor(a);
  return a;
}

// v2.9.8 (WNDRR, 18 Dec 2026, Rug Drop: "move the hook text to the centre"): where the hook text sits. Auto is the video maker's own spot
// (as near the middle as it can, off the clothes and face). v3.0.0 (Sheridan: "I would move it up a little higher/lower depending on the
// print, but I wouldn't move it all the way to the top or bottom"): Auto, Middle, and Higher / Lower, which move it a little (AW_NUDGE, about
// one line of text) from where it is, between AW_BAND's top and bottom. A spot is how far down the screen the middle of the text sits
// (0.5 = middle); a dashed line on the preview shows it. Same band and step as the video maker (scripts/textSpot.mjs) and lib/aiCloud.js.
// v3.0.2 (Sheridan: "the text should sit in the middle of the video"): new ads are made in the middle (a step or two off the print when it's
// right there, so their spot can be a height); Auto (off the clothes) is a pick, and what ads made before v3.0.2 used.
const AW_BAND = { top: 0.32, bottom: 0.62 };
const AW_NUDGE = 0.03;
// an ad's set spot: 'middle', a height, 'top' / 'bottom' (v2.9.8 ads), else 'auto'
const awPosOf = (v) => {
  const p = v && v.text_position;
  if (typeof p === 'number' && Number.isFinite(p)) return Math.abs(p - 0.5) < 0.005 ? 'middle' : p;
  return ['middle', 'top', 'bottom'].includes(p) ? p : 'auto';
};
const awYOf = (p) => (p === 'middle' ? 0.5 : typeof p === 'number' ? p : null); // how far down a spot puts the text (null: auto)
// where the ad's text is now: its set spot, else where the video maker drew it (kept from v3.0.0), else not known
const awAdY = (v) => {
  const own = awYOf(awPosOf(v));
  return own != null ? own : typeof v.text_y === 'number' && Number.isFinite(v.text_y) ? v.text_y : null;
};
const awSamePos = (a, b) => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 0.005 : a === b);
function awPosLabel(p) {
  if (p === 'top' || p === 'bottom') return p === 'top' ? 'Top' : 'Bottom';
  const y = awYOf(p);
  if (y == null) return 'Auto';
  const steps = Math.round(Math.abs(0.5 - y) / AW_NUDGE);
  return steps ? `${steps} step${steps === 1 ? '' : 's'} ${y < 0.5 ? 'above' : 'below'} the middle` : 'Middle';
}

// The edit panel starts on the selected ad's own settings
function awFormFor(a) {
  return {
    videoId: a.v.id,
    hook: a.v.hook || '',
    font: a.v.text_font || null, // null: the ad's own (the video maker's text style), unless one is picked
    weight: a.v.text_weight === 'regular' ? 'regular' : 'bold',
    fontPicked: false,
    position: awPosOf(a.v), // v2.9.8: where the hook text sits (auto: the video maker's own spot, off the clothes)
    music: { kind: 'keep' },
    instructions: '',
    variations: 1,
    writing: false,
  };
}

// ---------- The concept's hooks, songs and fonts (the Make Edits window's own, for this one concept) ----------
async function awLoadPlan(assetId) {
  const key = awKey(assetId);
  const had = awState.plans.get(key);
  if (had && (had === 'loading' || (!had.error && Date.now() - had.at < 10 * 60 * 1000))) return;
  awState.plans.set(key, 'loading');
  try {
    const q = new URLSearchParams({ drop_id: aibpState.dropId, product_code: aibpState.product.product_code, asset_ids: String(assetId) });
    const plan = await api(`/ai-cloud/make-plan?${q}`);
    const c = (plan.concepts || [])[0];
    if (!c) throw new Error("This concept isn't on the list any more.");
    awState.fonts = plan.fonts || awState.fonts;
    awState.maxUploadMb = plan.max_upload_mb || awState.maxUploadMb;
    if (typeof prodMakeLoadFonts === 'function') prodMakeLoadFonts(plan.fonts || []);
    awState.plans.set(key, { at: Date.now(), concept: c, max: plan.max_variations || 5 });
  } catch (err) {
    awState.plans.set(key, { at: Date.now(), error: err.message });
  }
  awRedraw(assetId, { body: true });
}
const awPlan = (assetId) => { const p = awState.plans.get(awKey(assetId)); return p && p !== 'loading' && !p.error ? p : null; };

// ---------- Drawing ----------
// Fills (or updates) the workspace in a concept's dropdown panel. Called by aicFillPanels on every refresh.
function awFill(panel, assetId) {
  if (!panel.querySelector(`.aw[data-asset="${assetId}"]`)) {
    panel.innerHTML = `<div class="aw" data-asset="${assetId}">
      <div class="aw-card">
        <div class="aw-head" data-part="head"></div>
        <div class="aw-cols">
          <section class="aw-lib" data-part="lib" aria-label="Generated ads"></section>
          <section class="aw-pv" aria-label="Preview">
            <div class="aw-pv-head" data-part="pvhead"></div>
            <div class="aw-player" data-part="player"></div>
            <div class="aw-pv-acts" data-part="pvacts"></div>
          </section>
          <section class="aw-edit">
            <div class="aw-tabs" role="tablist" data-part="tabs"></div>
            <div class="aw-tabbody" data-part="body"></div>
          </section>
        </div>
      </div>
      <div class="aw-bar" data-part="bar"></div>
    </div>`;
    awLoadPlan(assetId);
  }
  awRedraw(assetId);
}

// v2.8.3: a set that's just finished becomes Latest Edits (the one before goes to Previous Edits) and its newest ad goes on screen, unless
// someone is looking at or changing another ad: the video playing, a change in the edit panel, a list open, a box being typed in, an ad
// they clicked that isn't in the set before, or the Picked / Uploaded list. Picks and uploads aren't touched.
function awFollowLatest(assetId, root) {
  const ws = awWs(assetId);
  const latest = awLatestJob(assetId);
  const id = latest ? latest.id : null;
  if (id === ws.latestId) return false;
  const was = ws.latestId;
  ws.latestId = id;
  if (id === null || (was !== null && id < was)) return false; // the newest set's ads hidden: the one before is Latest Edits again
  const sel = awAds(assetId).find((x) => x.v.id === ws.selected);
  const video = root && root.querySelector('[data-part="player"] video');
  const playing = Boolean(video && !video.paused && !video.ended);
  const typing = Boolean(root && root.contains(document.activeElement) && typeof aicTyping === 'function' && aicTyping(document.activeElement));
  const changing = Boolean(ws.sending || ws.menu || ws.fontMenu || (sel && ws.form && ws.form.videoId === sel.v.id && awChanges(sel, ws.form).length) || (ws.form && ws.form.writing));
  const elsewhere = ws.filter === 'picked' || ws.filter === 'uploaded' || ws.filter === 'review';
  const onOld = !sel || ws.auto || sel.job.id === was;
  if (playing || typing || changing || elsewhere || !onOld) return false;
  const top = awFiltered(assetId, 'latest')[0];
  if (!top) return false;
  ws.selected = top.v.id;
  ws.form = null;
  ws.auto = true;
  ws.limit = AW_PAGE;
  return true;
}

// Redraws the parts whose HTML changed. The player only when the ad changes; the edit panel not while someone types in it (force: body).
function awRedraw(assetId, { body = false } = {}) {
  const root = document.querySelector(`#product-plan-slots .aw[data-asset="${assetId}"]`);
  if (!root) return;
  if (awFollowLatest(assetId, root)) body = true;
  const a = awSelected(assetId);
  const set = (part, html, { keepScroll = null, guardTyping = false, key = null } = {}) => {
    const el = root.querySelector(`[data-part="${part}"]`);
    if (!el) return;
    if (key != null) { if (el._awKey === key) return; el._awKey = key; el.innerHTML = html; return; }
    if (el._awHtml === html) return;
    if (guardTyping && !body && el.contains(document.activeElement) && typeof aicTyping === 'function' && aicTyping(document.activeElement)) return;
    const scroller = keepScroll ? el.querySelector(keepScroll) : null;
    const top = scroller ? scroller.scrollTop : 0;
    el.innerHTML = html;
    el._awHtml = html;
    if (scroller) { const again = el.querySelector(keepScroll); if (again) again.scrollTop = top; }
  };
  set('head', awHeadHtml(assetId));
  set('lib', awLibHtml(assetId, a), { keepScroll: '.aw-list' });
  set('pvhead', awPvHeadHtml(assetId, a));
  set('player', awPlayerHtml(a), { key: a ? `${a.v.id}|${a.v.has_preview}|${a.v.has_thumb}` : 'none' });
  set('pvacts', awPvActsHtml(assetId, a));
  set('tabs', awTabsHtml(assetId));
  set('body', awWs(assetId).tab === 'details' ? awDetailsHtml(assetId, a) : awEditHtml(assetId, a), { guardTyping: true });
  set('bar', awBarHtml(assetId));
  awGuide(root, assetId, a);
  awFitHook(root.querySelector('.aw-hookbox textarea'));
  // the font list in the menu needs its typefaces
  if (awState.fonts && typeof prodMakeLoadFonts === 'function') prodMakeLoadFonts(awState.fonts);
}

function awHeadHtml(assetId) {
  const c = awConcept(assetId) || {};
  const shown = awAds(assetId).filter((x) => awShown(x.v));
  const picked = shown.filter((x) => x.v.picked).length;
  const toReview = awToReview(assetId).length;
  return `<span class="aw-head-ic">${AW_SVG.film}</span>
    <b class="aw-head-name">${awEsc(c.concept_name || 'Concept')}</b>
    ${c.proven ? '<span class="aw-chip proven">Proven</span>' : c.concept_name ? '<span class="aw-chip">New</span>' : ''}
    <span class="aw-head-counts">${awPlural(shown.length, 'edit')}<span class="aw-dot" aria-hidden="true">·</span>${picked} picked${toReview ? `<span class="aw-dot" aria-hidden="true">·</span><b class="aw-review-n">${toReview} to review</b>` : ''}</span>`;
}

// The library: filters with counts, then the ads (newest first, 10 at a time), what's being made, a set that failed, Load more. Latest Edits:
// the newest finished set, and View Previous Edits (the rest) under it, collapsed until it's clicked.
function awLibHtml(assetId, sel) {
  const ws = awWs(assetId);
  const counts = Object.fromEntries(AW_FILTERS.map(([k]) => [k, k === 'review' ? awToReview(assetId).length : awFiltered(assetId, k).length]));
  const list = awFiltered(assetId, ws.filter);
  const latest = awLatestJob(assetId);
  const jobs = aicJobsFor(assetId);
  const busy = jobs.find(aicBusy);
  const top = Math.max(0, ...awAds(assetId).map((x) => x.v.version || 0));
  const pending = busy && ws.filter !== 'uploaded' && ws.filter !== 'picked' ? awPendingHtml(busy, top) : '';
  const failed = jobs[0] && jobs[0].status === 'failed' && (ws.filter === 'all' || ws.filter === 'latest') ? awFailedHtml(jobs[0]) : '';
  const shown = list.slice(0, ws.limit);
  const more = list.length - shown.length;
  const hidden = awAds(assetId).filter((x) => !awShown(x.v)).length;
  const empty = !list.length && !pending && !failed
    ? `<div class="aw-empty">${ws.filter === 'picked' ? 'No ads picked yet. Tick the edits you want to use as ads.' : ws.filter === 'uploaded' ? 'Nothing uploaded to Meta yet.' : ws.filter === 'review' ? 'All caught up. Every edit of this concept has been reviewed.' : 'No edits yet.'}</div>` : '';
  const filters = `<div class="aw-filters" role="tablist" aria-label="Show">${AW_FILTERS.map(([k]) => `<button type="button" role="tab" aria-selected="${ws.filter === k}" class="aw-filter${ws.filter === k ? ' on' : ''}${k === 'review' && counts[k] ? ' due' : ''}" onclick="awFilter(${assetId}, '${k}')"${k === 'review' ? ' title="Edits nobody on the team has reviewed yet, newest first"' : ''}>${awFilterLabel(k, counts[k])} (${counts[k]})</button>`).join('')}</div>`;
  const items = (xs) => xs.map((x) => awItemHtml(assetId, x, sel, latest)).join('');
  const moreBtn = (n, fn) => (n > 0 ? `<button type="button" class="aw-more" onclick="${fn}(${assetId})">Load more (${n}) ${AW_SVG.down}</button>` : '');
  if (ws.filter === 'latest') {
    const prev = awPrevious(assetId);
    const prevShown = ws.prevOpen ? prev.slice(0, ws.prevLimit) : [];
    const made = latest ? [awKind(latest), awDay(latest.finished_at || latest.created_at)].filter(Boolean).join(', ') : '';
    return `${filters}
    <div class="aw-list">
      ${pending}${failed}
      ${list.length ? `<div class="aw-sec"><h4>${awFilterLabel('latest', list.length)}</h4><span class="aw-sec-ic" title="The newest set of edits made for this concept${made ? ` (${awEsc(made)})` : ''}" aria-hidden="true">${AW_SVG.clock}</span></div>` : ''}
      ${items(shown)}
      ${empty}
      ${moreBtn(more, 'awMore')}
      ${prev.length ? `<button type="button" class="aw-prev${ws.prevOpen ? ' open' : ''}" aria-expanded="${ws.prevOpen}" onclick="awPrevToggle(${assetId})" title="${ws.prevOpen ? 'Hide the earlier edits' : 'Show every earlier edit of this concept, newest first'}">${AW_SVG.caret}View Previous Edits (${prev.length})</button>` : ''}
      ${ws.prevOpen && prev.length ? `<div class="aw-prevlist">${items(prevShown)}${moreBtn(prev.length - prevShown.length, 'awPrevMore')}</div>` : ''}
    </div>`;
  }
  return `${filters}
    <div class="aw-list">
      ${pending}${failed}
      ${items(shown)}
      ${empty}
      ${moreBtn(more, 'awMore')}
      ${hidden && ws.filter === 'all' && !more ? `<button type="button" class="aw-unhide" onclick="awUnhide(${assetId})" title="Edits hidden with ✕ before. They're still in Dropbox.">${awPlural(hidden, 'hidden edit')} · Bring back</button>` : ''}
    </div>`;
}

function awItemHtml(assetId, x, sel, latest) {
  const v = x.v;
  const on = sel && sel.v.id === v.id;
  const thumb = v.has_thumb ? `<img src="/api/ai-builder/videos/${v.id}/thumb" alt="" loading="lazy" decoding="async">` : '<span class="aw-nothumb"></span>';
  let status = '';
  if (awInMeta(v)) status = '<span class="aw-chip done" title="In Meta">In Meta</span>';
  else if (awSending(v) && v.meta_step === 'waiting') status = `<span class="aw-chip wait" title="${awEsc(v.meta_error || '')}">Waiting for Meta…</span>`; // v3.0.6: Meta's limit; carries on by itself
  else if (awSending(v)) status = '<span class="aw-chip wait">Uploading…</span>';
  else if (v.meta_status === 'failed') status = `<span class="aw-chip fail" title="${awEsc(v.meta_error || '')}">Upload failed</span>`;
  const isLatest = latest && x.job.id === latest.id;
  const lock = awInMeta(v) || awSending(v);
  return `<div class="aw-item${on ? ' on' : ''}" role="button" tabindex="0" aria-pressed="${on}" onclick="awSelect(${assetId}, ${v.id})" onkeydown="awItemKey(event, ${assetId}, ${v.id})" title="${awEsc(v.hook || '')}">
      <span class="aw-thumb">${thumb}<span class="aw-play">${AW_SVG.play}</span>${awDur(v.seconds) ? `<span class="aw-dur">${awDur(v.seconds)}</span>` : ''}</span>
      <span class="aw-item-text">
        <span class="aw-item-title">${awUnreviewed(v) ? '<span class="aw-unrev" role="img" aria-label="Not reviewed yet" title="Not reviewed yet"></span>' : ''}<b>Version ${v.version || '–'}</b>${isLatest ? '<span class="aw-chip latest">Latest</span>' : ''}${status}</span>
        <span class="aw-item-sub">${awEsc(awDay(awMadeAt(x)))} · ${awEsc(awKind(x.job))}</span>
      </span>
      <label class="aw-tick" onclick="event.stopPropagation()" title="${lock ? 'In Meta (or on its way): it stays picked' : v.picked ? 'Picked for Meta. Untick to unpick.' : 'Pick for Meta'}">
        <input type="checkbox" ${v.picked ? 'checked' : ''}${lock ? ' disabled' : ''} aria-label="Pick version ${v.version || ''}" onchange="awPick(${assetId}, ${v.id}, this.checked)"><span class="aw-box">${AW_SVG.check}</span>
      </label>
    </div>`;
}

function awPendingHtml(job, top) {
  const n = Number(job.brief && job.brief.cloud && job.brief.cloud.videos) || 1;
  const queued = job.status === 'queued';
  const label = n > 1 ? `Versions ${top + 1}–${top + n}` : `Version ${top + 1}`;
  return `<div class="aw-item aw-item-busy" aria-live="polite">
      <span class="aw-thumb aw-thumb-busy">${queued ? '' : '<span class="aibp-spin" aria-hidden="true"></span>'}</span>
      <span class="aw-item-text">
        <span class="aw-item-title"><b>${label}</b><span class="aw-chip ${queued ? 'wait' : 'busy'}">${queued ? 'Queued' : 'Editing…'}</span></span>
        <span class="aw-item-sub" title="${awEsc(job.progress || '')}">${awEsc(job.progress || (queued ? 'Waiting for the video maker' : 'Being made'))}</span>
      </span>
    </div>`;
}

function awFailedHtml(job) {
  return `<div class="aw-item aw-item-fail">
      <span class="aw-thumb aw-thumb-fail">!</span>
      <span class="aw-item-text">
        <span class="aw-item-title"><b>Didn't work</b><span class="aw-chip fail">Failed</span></span>
        <span class="aw-item-sub" title="${awEsc(job.error || '')}">${awEsc(job.error || 'Unknown problem')}</span>
      </span>
      <button type="button" class="aw-btn aw-btn-sm" onclick="awRetry(${job.id}, this)" title="Make that set again, exactly as it was asked for">Retry</button>
    </div>`;
}

function awPvHeadHtml(assetId, a) {
  const list = awNavList(assetId);
  const i = a ? list.findIndex((x) => x.v.id === a.v.id) : -1;
  const prev = i > 0;
  const next = i >= 0 && i < list.length - 1;
  return `<h3>Preview${a ? ` – Version ${a.v.version || '–'}` : ''}${a && awUnreviewed(a.v) ? '<span class="aw-chip review" title="Nobody on the team has reviewed this edit yet">Needs review</span>' : ''}</h3>
    <span class="aw-nav">
      <button type="button" class="aw-navbtn" onclick="awStep(${assetId}, -1)"${prev ? '' : ' disabled'} aria-label="Newer ad" title="Newer ad">${AW_SVG.left}</button>
      <button type="button" class="aw-navbtn" onclick="awStep(${assetId}, 1)"${next ? '' : ' disabled'} aria-label="Older ad" title="Older ad">${AW_SVG.right}</button>
    </span>`;
}

// Only the selected ad's video is loaded (its small preview; Download gets the full-size file)
function awPlayerHtml(a) {
  if (!a) return '<div class="aw-frame aw-frame-empty">No ad selected</div>';
  const v = a.v;
  const poster = v.has_thumb ? ` poster="/api/ai-builder/videos/${v.id}/thumb"` : '';
  if (!v.has_preview) return `<div class="aw-frame">${v.has_thumb ? `<img src="/api/ai-builder/videos/${v.id}/thumb" alt="">` : ''}<span class="aw-frame-note">No preview to play here. Download it to watch.</span></div>`;
  return `<div class="aw-frame"><video controls playsinline preload="metadata" controlslist="nodownload"${poster} src="/api/ai-builder/videos/${v.id}/preview" aria-label="Version ${v.version || ''}: ${awEsc(v.hook || '')}"></video></div>`;
}

function awPvActsHtml(assetId, a) {
  if (!a) return '';
  const v = a.v;
  let pick;
  if (awInMeta(v)) pick = `<a class="aw-btn aw-pick done" href="https://adsmanager.facebook.com/adsmanager/manage/ads?selected_ad_ids=${encodeURIComponent(v.meta_ad_id || '')}" target="_blank" rel="noopener" title="In Meta. Opens Ads Manager.">${AW_SVG.check}In Meta</a>`;
  else if (awSending(v)) pick = '<button type="button" class="aw-btn aw-pick" disabled>Uploading to Meta…</button>';
  else pick = `<button type="button" class="aw-btn aw-pick${v.picked ? ' picked' : ''}" aria-pressed="${Boolean(v.picked)}" onclick="awPick(${assetId}, ${v.id}, ${!v.picked})" title="${v.picked ? 'Picked for Meta. Click to unpick (it stays reviewed).' : 'Marks it reviewed and picks it to upload to Meta'}">${AW_SVG.check}${v.picked ? 'Picked' : 'Pick This Ad'}</button>`;
  // v2.8.6: Mark as Reviewed (without picking it). v2.8.7: opening an edit reviews it, so this is mostly Mark as Unreviewed (like Mark as
  // unread in an inbox): the amber dot and Review Edits come back for the whole team
  const done = !awUnreviewed(v);
  const who = done && v.reviewed_by ? `Reviewed by ${v.reviewed_by}${v.reviewed_at ? `, ${awWhen(v.reviewed_at)}` : ''}. ` : '';
  const review = `<button type="button" class="aw-btn aw-review${done ? ' done' : ''}" aria-pressed="${done}" onclick="awReview(${assetId}, ${v.id}, ${!done})" title="${awEsc(done ? `${who}Puts it back as needing review, for the whole team` : 'Marks it reviewed for the whole team, without picking it for Meta')}">${AW_SVG.eye}${done ? 'Mark as Unreviewed' : 'Mark as Reviewed'}</button>`;
  return `${review}${pick}<button type="button" class="aw-btn aw-ghost aw-download" onclick="awDownload(${v.id}, this)" title="The full-size ad, from Dropbox">${AW_SVG.down}Download</button>`;
}

function awTabsHtml(assetId) {
  const tab = awWs(assetId).tab;
  const t = (key, label, icon) => `<button type="button" role="tab" aria-selected="${tab === key}" class="aw-tab${tab === key ? ' on' : ''}" onclick="awTab(${assetId}, '${key}')">${icon}${label}</button>`;
  return t('edit', 'Edit &amp; Regenerate', AW_SVG.wand) + t('details', 'Edit Details', AW_SVG.doc);
}

// ---------- Edit & Regenerate ----------
const awFonts = () => awState.fonts || [];
const awFontById = (id) => awFonts().find((f) => f.id === id) || null;
const awWeightFor = (f, w) => (f && f.weights.includes(w) ? w : f && f.weights.includes('bold') ? 'bold' : 'regular');
const awFontStyle = (id, w) => { const f = awFontById(id); return f ? `font-family:${awEsc(`"Hook ${f.id}", sans-serif`)};font-weight:${f.css[awWeightFor(f, w)]}` : ''; };
const awSame = (x, y) => String(x || '').replace(/\s+/g, ' ').trim().toLowerCase() === String(y || '').replace(/\s+/g, ' ').trim().toLowerCase();

// What would change: nothing changed and one version means there's nothing to make
function awChanges(a, f) {
  if (!a || !f) return [];
  const font = f.fontPicked && f.font && (f.font !== (a.v.text_font || null) || awWeightFor(awFontById(f.font), f.weight) !== (a.v.text_weight || 'bold'));
  return [
    f.hook.trim() && !awSame(f.hook, a.v.hook) ? 'hook' : '',
    font ? 'font' : '',
    !awSamePos(f.position, awPosOf(a.v)) ? 'position' : '',
    f.music.kind !== 'keep' ? 'song' : '',
    f.instructions.trim() ? 'instructions' : '',
  ].filter(Boolean);
}

function awEditHtml(assetId, a) {
  if (!a) return '<div class="aw-empty">Make edits for this concept first.</div>';
  const ws = awWs(assetId);
  const f = ws.form;
  const plan = awPlan(assetId);
  const loading = awState.plans.get(awKey(assetId)) === 'loading';
  const c = plan && plan.concept;
  const busyJob = aicJobsFor(assetId).find(aicBusy);
  const changes = awChanges(a, f);
  const ready = changes.length || f.variations > 1;
  const uploading = f.music.kind === 'upload' && f.music.uploading;
  const noFile = f.music.kind === 'upload' && !f.music.path;
  const disabled = ws.sending || busyJob || !ready || uploading || noFile || f.writing;
  const hint = busyJob ? (busyJob.status === 'queued' ? 'A new version of this concept is queued. You can make another once it\'s done.' : 'A new version of this concept is being made. You can make another once it\'s done.')
    : uploading ? 'The song is still uploading.'
      : noFile ? 'Choose a song file, or pick another song.'
        : !ready ? 'Change the hook, font, text position or song, add instructions, or make more than one version.'
          : awHow(assetId, a, f, changes);
  return `<div class="aw-form" ondragover="awDragOver(event)" ondragleave="awDragLeave(event)" ondrop="awDrop(event, ${assetId})">
    <div class="aw-lab"><label for="aw-hook-${assetId}">On-screen hook</label><span class="aw-flags">${f.writing ? '<span class="aw-flag">Writing…</span>' : f.hook.replace(/\s+/g, ' ').trim().length > 45 ? '<span class="aw-flag warn" title="Under 45 characters reads best on screen">Long</span>' : ''}</span></div>
    <div class="aw-hookrow">
      <div class="aw-hookbox">
        <textarea id="aw-hook-${assetId}" rows="1" maxlength="150" placeholder="The words on screen" title="Press Return for a new line on the video" oninput="awHook(${assetId}, this.value, this)"${f.writing ? ' disabled' : ''}>${awEsc(f.hook)}</textarea>
        <button type="button" class="aw-listbtn" onclick="awHookMenu(${assetId})" aria-label="Hooks to pick from" aria-expanded="${ws.menu}" title="${c ? 'Pick a hook: this concept\'s Concept Dev hooks and its best-selling past hooks' : loading ? 'Loading this concept\'s hooks…' : 'No hooks to pick from'}"${f.writing ? ' disabled' : ''}>${AW_SVG.caret}</button>
        ${ws.menu ? awHookMenuHtml(assetId, c, a, loading) : ''}
      </div>
      <button type="button" class="aw-btn aw-ghost aw-gen" onclick="awWrite(${assetId})" title="Claude writes a new hook for this concept"${f.writing ? ' disabled' : ''}>${AW_SVG.spark}${f.writing ? 'Writing…' : 'Generate'}</button>
    </div>
    <div class="aw-row3">
      <div class="aw-field"><span class="aw-lab"><label for="aw-font-${assetId}">Font</label></span>${awFontHtml(assetId, a, f)}</div>
      <div class="aw-field"><span class="aw-lab"><span>Weight</span></span>${awWeightHtml(assetId, f)}</div>
      <div class="aw-field aw-var"><span class="aw-lab"><label for="aw-var-${assetId}" title="How many new versions to make. Each one gets its own hook: the one above, then this concept's Concept Dev hooks not on an ad yet.">Variations</label></span>
        <select id="aw-var-${assetId}" class="aw-select" onchange="awVariations(${assetId}, this.value)">${Array.from({ length: (plan && plan.max) || 5 }, (_, i) => i + 1).map((n) => `<option value="${n}"${n === f.variations ? ' selected' : ''}>${n}</option>`).join('')}</select></div>
    </div>
    <div class="aw-lab"><span id="aw-pos-lab-${assetId}" title="Where the hook text sits on the screen">Text position</span>${!awSamePos(f.position, awPosOf(a.v)) ? `<span class="aw-flags"><span class="aw-flag">This ad: ${awEsc(awPosLabel(awPosOf(a.v)))}</span></span>` : ''}</div>
    ${awPositionHtml(assetId, a, f)}
    <div class="aw-lab"><label for="aw-song-${assetId}">Music</label>${c && c.template && f.music.kind !== 'keep' && f.music.kind !== 'example' ? '<span class="aw-flag warn" title="This concept is edited like its example ad, and the cuts are timed to that ad\'s song. Another song may not line up as well.">⚠ Cuts may not match</span>' : ''}</div>
    <div class="aw-songrow">
      <select id="aw-song-${assetId}" class="aw-select" onchange="awMusic(${assetId}, this.value)" title="${awEsc(awSongTip(a, f, c))}">${awSongOptions(a, f, c)}</select>
      <button type="button" class="aw-play-btn${awState.playing === assetId ? ' on' : ''}" onclick="awPlay(${assetId})"${awSongSrc(a, f) ? ` title="${awState.playing === assetId ? 'Stop' : 'Listen'}"` : ` disabled title="${f.music.kind === 'upload' ? 'Choose a song file to listen to it' : f.music.kind === 'keep' ? 'Play the ad to hear its song' : 'The video maker adds this song when it makes the edit'}"`} aria-label="${awState.playing === assetId ? 'Stop' : 'Play'}">${awState.playing === assetId ? '■' : AW_SVG.play}</button>
    </div>
    ${awUploadHtml(assetId, f)}
    <div class="aw-lab"><label for="aw-note-${assetId}">Editing instructions <span class="aw-opt">(optional)</span></label></div>
    <textarea id="aw-note-${assetId}" class="aw-note" rows="3" maxlength="${AW_NOTE_MAX}" placeholder="e.g. Make the cuts quicker, highlight the back print, add a closer shot..." oninput="awNote(${assetId}, this.value)">${awEsc(f.instructions)}</textarea>
    <div class="aw-count" id="aw-count-${assetId}">${f.instructions.length} / ${AW_NOTE_MAX}</div>
    <button type="button" class="aw-btn aw-go" id="aw-go-${assetId}" onclick="awGo(${assetId}, this)"${disabled ? ' disabled' : ''}>${AW_SVG.spark}${ws.sending ? 'Starting…' : f.variations > 1 ? `Generate ${f.variations} new versions` : 'Generate new version'}</button>
    <p class="aw-hint" id="aw-hint-${assetId}">${awEsc(hint)}</p>
  </div>`;
}

// One line under the button: what will happen (lib/regenerate.js decides: the same clips, or planned again from this ad)
function awHow(assetId, a, f, changes) {
  const n = f.variations;
  const pos = f.position === 'auto' ? 'the text placed automatically' : f.position === 'middle' ? 'the text in the middle' : `the text ${awPosLabel(f.position)}`;
  const said = changes.filter((x) => x !== 'instructions').map((x) => ({ hook: 'the new hook', font: 'the new font', position: pos, song: 'the new song' }[x]));
  const what = said.length ? `with ${said.join(' and ')}` : '';
  // more versions than hooks to give them (the one above, then Concept Dev hooks not on an ad yet): the video maker writes the rest
  const c = (awPlan(assetId) || {}).concept;
  const used = new Set([f.hook, ...((c && c.used_hooks) || [])].map((h) => String(h || '').replace(/\s+/g, ' ').trim().toLowerCase()));
  const hooks = 1 + (c ? c.hooks.filter((h) => !used.has(String(h).replace(/\s+/g, ' ').trim().toLowerCase())).length : 0);
  const v = `version ${a.v.version || ''}`.trim();
  if (f.instructions.trim() || !a.v.has_recipe || n > hooks) {
    return `Starts from ${v}${what ? ` ${what}` : ''}${f.instructions.trim() ? ', makes your changes' : ''}${n > 1 ? `, ${n} versions` : ''} and keeps the rest as close as it can. Usually about 10 minutes.`;
  }
  return `Same clips as ${v}${what ? `, ${what}` : ''}${n > 1 ? `, ${n} versions with their own hooks` : ''}. Usually a few minutes.`;
}

function awHookMenuHtml(assetId, c, a, loading) {
  if (!c) return `<div class="aw-menu" role="listbox"><div class="aw-menu-note">${loading ? 'Loading this concept\'s hooks…' : 'No hooks to pick from.'}</div></div>`;
  const used = new Set((c.used_hooks || []).map((h) => h.toLowerCase()));
  const proven = c.proven_hooks || [];
  const flag = (h) => (used.has(String(h).toLowerCase()) ? '<span class="aw-flag warn">Used before</span>' : '');
  const own = a.v.hook ? `<div class="aw-menu-head">This ad's hook</div><button type="button" role="option" class="aw-menu-item" onclick="awUseHook(${assetId}, 'own', 0)"><span>${awEsc(a.v.hook)}</span></button>` : '';
  const dev = c.hooks.length ? `<div class="aw-menu-head">Concept Dev hooks</div>${c.hooks.map((h, i) => `<button type="button" role="option" class="aw-menu-item" onclick="awUseHook(${assetId}, 'dev', ${i})"><span>${awEsc(h)}</span>${flag(h)}</button>`).join('')}` : '';
  const best = proven.length ? `<div class="aw-menu-head">Best-selling ${awEsc(c.proven_label || c.concept_name)} hooks from past ads</div>${proven.map((p, i) => `<button type="button" role="option" class="aw-menu-item" onclick="awUseHook(${assetId}, 'proven', ${i})" title="${awEsc(`${awPlural(p.sales, 'sale')}${p.roas ? `, ${p.roas}x return` : ''}`)}"><span>${awEsc(p.hook)}</span>${flag(p.hook) || `<span class="aw-sales">${awPlural(p.sales, 'sale')}</span>`}</button>`).join('')}` : '';
  return `<div class="aw-menu" role="listbox" aria-label="Hooks to pick from">${own}${dev}${best}${!own && !dev && !best ? '<div class="aw-menu-note">No hooks to pick from.</div>' : ''}</div>`;
}

function awFontHtml(assetId, a, f) {
  const ws = awWs(assetId);
  const font = f.font ? awFontById(f.font) : null;
  const label = font ? `<span style="${awFontStyle(font.id, f.weight)}">${awEsc(font.name)}</span>` : f.font ? awEsc(f.font) : '<span class="aw-own">This ad\'s font</span>';
  const group = (g, title) => {
    const list = awFonts().filter((x) => x.group === g);
    return list.length ? `<div class="aw-menu-head">${title}</div>${list.map((x) => `<button type="button" role="option" aria-selected="${x.id === f.font}" class="aw-menu-item aw-font-item${x.id === f.font ? ' on' : ''}" onclick="awFont(${assetId}, '${awEsc(x.id)}')"><span style="${awFontStyle(x.id, f.weight)}">${awEsc(x.name)}</span>${x.id === f.font ? '<span class="aw-tickmark">✓</span>' : ''}</button>`).join('')}` : '';
  };
  const menu = ws.fontMenu
    ? `<div class="aw-menu aw-fontmenu" role="listbox" aria-label="Fonts">${awFonts().length ? `${a.v.text_font ? '' : `<button type="button" role="option" class="aw-menu-item${f.font ? '' : ' on'}" onclick="awFont(${assetId}, '')"><span class="aw-own">This ad's font</span>${f.font ? '' : '<span class="aw-tickmark">✓</span>'}</button>`}${group('preferred', 'Preferred Fonts')}${group('additional', 'Additional Fonts')}` : '<div class="aw-menu-note">Loading the fonts…</div>'}</div>`
    : '';
  return `<div class="aw-fontbox"><button type="button" id="aw-font-${assetId}" class="aw-select aw-fontbtn" onclick="awFontMenu(${assetId})" aria-haspopup="listbox" aria-expanded="${ws.fontMenu}" title="${f.font ? 'The font for the hook' : 'The font this ad was made in (its text style\'s own). Pick one to change it.'}">${label}${AW_SVG.caret}</button>${menu}</div>`;
}

// v3.0.0: Auto, Higher, Middle, Lower, starting on the ad's own (the label says which it was once it's moved). Higher and Lower move it from
// where it is (the spot picked, else where the ad has it, else the middle); each stops at the band's edge.
function awPositionHtml(assetId, a, f) {
  const y = awYOf(f.position);
  const from = y != null ? y : awAdY(a.v) != null ? awAdY(a.v) : 0.5;
  const pick = (id, label, tip) => `<button type="button" class="${f.position === id ? 'on' : ''}" aria-pressed="${f.position === id}" onclick="awPosition(${assetId}, '${id}')" title="${awEsc(tip)}">${label}</button>`;
  const nudge = (dir, label, tip, can) => `<button type="button" onclick="awNudge(${assetId}, ${dir})"${can ? '' : ' disabled'} title="${awEsc(can ? tip : `As ${dir < 0 ? 'high' : 'low'} as it goes: the text stays near the middle`)}">${label}</button>`;
  const note = y == null ? '' : `${f.position === 'middle' ? 'Middle' : awEsc(awPosLabel(f.position))} · the dashed line on the preview shows where it goes`;
  return `<div class="aw-seg aw-pos" role="group" aria-labelledby="aw-pos-lab-${assetId}">
      ${pick('auto', 'Auto', 'Off the clothes: the video maker puts it as near the middle as it can without covering the clothes or face (new ads sit in the middle, a step off the print)')}
      ${nudge(-1, '↑ Higher', 'Move the text up a little (about one line), e.g. off the print', from > AW_BAND.top + 0.001)}
      ${pick('middle', 'Middle', 'The centre of the screen')}
      ${nudge(1, '↓ Lower', 'Move the text down a little (about one line), e.g. off the print', from < AW_BAND.bottom - 0.001)}
    </div>${note ? `<p class="aw-pos-note">${note}</p>` : ''}`;
}

function awWeightHtml(assetId, f) {
  const font = f.font ? awFontById(f.font) : null;
  const w = font ? awWeightFor(font, f.weight) : f.weight;
  const btn = (value, label) => {
    const off = !f.font ? ' disabled title="Pick a font to change its weight"' : font && !font.weights.includes(value) ? ` disabled title="${awEsc(font.name)} only comes in ${w === 'bold' ? 'Bold' : 'Regular'}"` : '';
    return `<button type="button" class="${f.font && w === value ? 'on' : ''}" aria-pressed="${Boolean(f.font) && w === value}" onclick="awWeight(${assetId}, '${value}')"${off}>${label}</button>`;
  };
  return `<div class="aw-seg" role="group" aria-label="Weight">${btn('regular', 'Regular')}${btn('bold', 'Bold')}</div>`;
}

// Music: Keep current song (the start), the example ad's, a song in the concept's footage folder, a song from past ads, or one uploaded
const awSongValue = (m) => (m.kind === 'folder' ? `folder:${m.path}` : m.kind === 'library' ? `library:${m.id}` : m.kind);
function awSongOptions(a, f, c) {
  const value = awSongValue(f.music);
  const opt = (v, label) => `<option value="${awEsc(v)}"${v === value ? ' selected' : ''}>${awEsc(label)}</option>`;
  const songs = (c && c.songs) || [];
  const proven = songs.filter((s) => s.for_format > 0);
  const rest = songs.filter((s) => !(s.for_format > 0));
  const songOpt = (s) => opt(`library:${s.id}`, `${s.label}${s.used_before ? ' · used for this concept before' : ''}`);
  return [
    opt('keep', `Keep current song${a.v.song ? ` (${String(a.v.song).slice(0, 40)})` : ''}`),
    opt('example', 'Use example ad song'),
    c && c.folder_songs.length ? `<optgroup label="In the footage folder">${c.folder_songs.map((s) => opt(`folder:${s.path}`, s.name)).join('')}</optgroup>` : '',
    proven.length ? `<optgroup label="Proven for ${awEsc(c.format_label || 'this type')} (most used first)">${proven.map(songOpt).join('')}</optgroup>` : '',
    rest.length ? `<optgroup label="${proven.length ? 'Other songs from past ads' : 'Songs from past ads (most used first)'}">${rest.map(songOpt).join('')}</optgroup>` : '',
    opt('upload', f.music.kind === 'upload' && f.music.name && !f.music.error ? `Your song: ${f.music.name}` : 'Upload your own song'),
  ].join('');
}
function awSongTip(a, f, c) {
  const m = f.music;
  if (m.kind === 'keep') return `The song in version ${a.v.version || ''}${a.v.song ? `: ${a.v.song}` : ''}. The cuts stay as they are.`;
  if (m.kind === 'example') return c && c.template ? 'The example ad\'s own song. The cuts are re-timed to it.' : 'A song from this concept\'s example ads, else a proven song. The cuts are re-timed to its beat.';
  if (m.kind === 'folder') return 'A song in this concept\'s footage folder. The cuts are re-timed to its beat.';
  if (m.kind === 'library') { const s = c && c.songs.find((x) => x.id === m.id); return `${s ? `${s.label}. ` : ''}A song from WNDRR's past ads. The cuts are re-timed to its beat.`; }
  return 'Your own song, kept in Dropbox (AI ADS BUILDER › 3. MUSIC). The cuts are re-timed to its beat.';
}
function awSongSrc(a, f) {
  const m = f.music;
  if (m.kind === 'keep') {
    const s = a.v.song_source;
    if (s && Number.isInteger(s.library)) return `/api/ai-cloud/library-song/${s.library}`;
    if (s && typeof s.dropbox === 'string') return `/api/ai-cloud/song-preview?path=${encodeURIComponent(s.dropbox)}`;
    return null;
  }
  if (m.kind === 'library') return `/api/ai-cloud/library-song/${m.id}`;
  if (m.kind === 'folder') return `/api/ai-cloud/song-preview?path=${encodeURIComponent(m.path)}`;
  if (m.kind === 'upload') return m.url || null;
  return null;
}

// The drop area for a song of their own (always there: a file dropped on the panel becomes the song)
function awUploadHtml(assetId, f) {
  const m = f.music;
  const input = `<input id="aw-file-${assetId}" type="file" accept="${AW_FILES}" hidden onchange="awUpload(${assetId}, this.files[0]); this.value = ''">`;
  if (m.kind === 'upload' && m.uploading) return `<div class="aw-drop busy">${AW_SVG.music}<span>Uploading ${awEsc(m.name)}…</span></div>`;
  if (m.kind === 'upload' && m.path) return `<div class="aw-drop done">${AW_SVG.music}<span class="aw-drop-name" title="${awEsc(m.name)}">✓ ${awEsc(m.name)}</span><label class="aw-link">Change${input}</label></div>`;
  const note = m.kind === 'upload' && m.error ? `<span class="aw-err" title="${awEsc(m.error)}">${awEsc(m.error)}</span>` : '<span class="aw-drop-note">or drop it here · replaces current song</span>';
  return `<div class="aw-drop"><label class="aw-drop-btn">${AW_SVG.music}<span>Choose song file</span>${input}</label>${note}</div>`;
}

// ---------- Edit Details ----------
function awDetailsHtml(assetId, a) {
  if (!a) return '<div class="aw-empty">No edit selected.</div>';
  const v = a.v;
  const j = a.job;
  const c = (j.brief && j.brief.cloud) || {};
  const r = j.result || {};
  const font = v.text_font ? `${(awFontById(v.text_font) || { name: v.text_font }).name} · ${v.text_weight === 'regular' ? 'Regular' : 'Bold'}` : 'The video maker\'s own (its text style)';
  const inSet = (j.videos || []).length;
  const cost = r.ai_cost_usd != null ? `US$${Number(r.ai_cost_usd).toFixed(2)}${inSet > 1 ? ` (for the set of ${inSet} ads)` : ''}${Number(r.ai_cost_usd) === 0 ? ' · same clips, nothing planned again' : ''}` : '—';
  const short = (p) => String(p || '').replace(/^.*?AI ADS BUILDER\//i, '').split('/').filter(Boolean).join(' › ');
  const from = c.regen_of || c.remake || null;
  const fromV = from && from.from_video_id ? awAds(assetId).find((x) => x.v.id === from.from_video_id) : null;
  const notes = [...(Array.isArray(c.history) ? c.history : []), c.feedback && c.feedback.text].filter(Boolean);
  const warnings = [
    ...(Array.isArray(r.not_done_items) ? r.not_done_items.map((i) => (i && i.limitation ? `${i.asked ? `${i.asked}: ` : ''}${i.limitation}` : String(i || ''))) : r.not_done ? [r.not_done] : []),
    ...(Array.isArray(v.meta_warnings) ? v.meta_warnings : []),
    v.meta_status === 'failed' && v.meta_error ? `Didn't reach Meta: ${v.meta_error}` : '',
  ].filter(Boolean);
  const row = (k, val) => `<div class="aw-dt">${k}</div><div class="aw-dd">${val}</div>`;
  const folder = r.output_folder || '';
  return `<div class="aw-details">
    <div class="aw-dl">
      ${row('Version', `Version ${v.version || '–'}${fromV ? ` <span class="aw-muted">· made from version ${fromV.v.version}</span>` : ''}`)}
      ${row('Created by', awEsc(j.requested_by || '—'))}
      ${row('Created', awEsc(awWhen(awMadeAt(a))))}
      ${row('Review', awUnreviewed(v) ? '<span class="aw-review-n">Not reviewed yet</span>' : awEsc(v.reviewed_by ? `Reviewed by ${v.reviewed_by}${v.reviewed_at ? `, ${awWhen(v.reviewed_at)}` : ''}` : 'Reviewed'))}
      ${row('Duration', awEsc(awDur(v.seconds) || '—'))}
      ${row('AI generation cost', awEsc(cost))}
      ${row('Hook', `<span class="aw-pre">${awEsc(v.hook || '—')}</span>`)}
      ${row('Font and weight', awEsc(font))}
      ${row('Text position', awEsc(awDetailsPos(v)))}
      ${row('Song used', awEsc(v.song || '—'))}
      ${row('Source footage', c.footage_path ? awEsc(short(c.footage_path)) : '—')}
      ${row('Dropbox output folder', folder ? awEsc(short(folder)) : '—')}
    </div>
    ${r.why ? `<div class="aw-dsec"><h4>AI editing summary</h4><p>${awEsc(r.why)}</p></div>` : ''}
    ${notes.length ? `<div class="aw-dsec"><h4>Previous editing instructions</h4><ol>${notes.map((t) => `<li>${awEsc(t)}</li>`).join('')}</ol></div>` : ''}
    ${warnings.length ? `<div class="aw-dsec aw-warn"><h4>AI warnings and limitations</h4><ul>${warnings.map((t) => `<li>${awEsc(t)}</li>`).join('')}</ul></div>` : ''}
    <div class="aw-dacts">
      ${folder ? `<a class="aw-btn aw-ghost" href="${awEsc(typeof prodDropboxUrl === 'function' ? prodDropboxUrl(folder) : '#')}" target="_blank" rel="noopener">${AW_SVG.box}Open in Dropbox</a>` : ''}
      ${awInMeta(v) || awSending(v) ? '' : `<button type="button" class="aw-link aw-hide" onclick="awHide(${assetId}, ${v.id})" title="Hide this ad from the list (it stays in Dropbox)">Hide this ad</button>`}
    </div>
  </div>`;
}

// ---------- Upload to Meta ----------
function awBarHtml(assetId) {
  const shown = awAds(assetId).filter((x) => awShown(x.v)).map((x) => x.v);
  const picked = shown.filter((v) => v.picked);
  const eligible = shown.filter(awEligible);
  const inMeta = picked.filter(awInMeta).length;
  const sending = shown.filter(awSending).length;
  const sub = eligible.length
    ? `${awPlural(eligible.length, 'ad')} ready to upload${inMeta ? ` · ${inMeta} already in Meta` : ''}${sending ? ` · ${sending} uploading` : ''}`
    : sending ? `${awPlural(sending, 'ad')} uploading to Meta…` : inMeta ? `${inMeta} in Meta. Pick more to upload.` : 'Select the best ads to upload to Meta';
  return `<span class="aw-bar-ic">${AW_SVG.stack}</span>
    <span class="aw-bar-text"><b>${awPlural(picked.length, 'ad')} picked</b><span>${sending ? '<span class="aibp-spin" aria-hidden="true"></span>' : ''}${awEsc(sub)}</span></span>
    <button type="button" class="aw-btn aw-ghost aw-clear" onclick="awClear(${assetId}, this)"${eligible.length ? '' : ' disabled'} title="Unpick this concept's ads that aren't in Meta (other concepts' picks stay)">Clear selection</button>
    <button type="button" class="aw-btn aw-meta" onclick="awUploadMeta(${assetId})"${eligible.length ? '' : ' disabled'} title="Opens Send to Meta with this concept's picked ads that aren't in Meta yet. They go in switched on, and you check everything first.">${AW_META}Upload to Meta (${eligible.length})</button>`;
}

// ---------- What the buttons do ----------
function awSelect(assetId, videoId) {
  const ws = awWs(assetId);
  if (ws.selected === videoId) return;
  ws.auto = false;
  awStopSong();
  ws.selected = videoId;
  // a previous edit on screen is in the list too (View Previous Edits open, far enough down)
  const k = ws.filter === 'latest' ? awPrevious(assetId).findIndex((x) => x.v.id === videoId) : -1;
  if (k >= 0) { ws.prevOpen = true; if (k >= ws.prevLimit) ws.prevLimit = Math.ceil((k + 1) / AW_PAGE) * AW_PAGE; }
  ws.form = null; // the edit panel takes that ad's own settings
  ws.menu = false;
  ws.fontMenu = false;
  awRedraw(assetId, { body: true });
  awOpened(assetId, videoId);
}
function awItemKey(e, assetId, videoId) {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); awSelect(assetId, videoId); return; }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    awStep(assetId, e.key === 'ArrowDown' ? 1 : -1);
    const el = document.querySelector(`#product-plan-slots .aw[data-asset="${assetId}"] .aw-item.on`);
    if (el) el.focus();
  }
}
function awFilter(assetId, key) {
  const ws = awWs(assetId);
  if (key !== ws.filter) ws.seen = new Set(); // v2.8.7: the edits opened in Needs Review leave it now
  ws.filter = key;
  ws.limit = AW_PAGE;
  const list = awNavList(assetId);
  let opened = null;
  if (list.length && !list.some((x) => x.v.id === ws.selected)) { ws.selected = list[0].v.id; ws.form = null; ws.auto = false; opened = ws.selected; }
  awRedraw(assetId, { body: true });
  if (opened) awOpened(assetId, opened);
}
function awMore(assetId) {
  awWs(assetId).limit += AW_PAGE;
  awRedraw(assetId);
}
// View Previous Edits: open (10 at a time) and closed again. The ad on screen stays.
function awPrevToggle(assetId) {
  const ws = awWs(assetId);
  ws.prevOpen = !ws.prevOpen;
  ws.prevLimit = AW_PAGE;
  awRedraw(assetId);
}
function awPrevMore(assetId) {
  awWs(assetId).prevLimit += AW_PAGE;
  awRedraw(assetId);
}
// < > : newer and older ads in the list shown (shows more of it when it steps past what's shown)
function awStep(assetId, dir) {
  const ws = awWs(assetId);
  const list = awNavList(assetId);
  const i = list.findIndex((x) => x.v.id === ws.selected);
  const next = list[i + dir];
  if (!next) return;
  const latestCount = ws.filter === 'latest' ? awFiltered(assetId, 'latest').length : list.length;
  if (i + dir < latestCount) { if (i + dir >= ws.limit) ws.limit = i + dir + 1; } else if (i + dir - latestCount >= ws.prevLimit) ws.prevLimit = i + dir - latestCount + 1;
  awSelect(assetId, next.v.id);
  const el = document.querySelector(`#product-plan-slots .aw[data-asset="${assetId}"] .aw-item.on`);
  if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' });
}
// Pick / unpick: the library tick, the Pick button, the counts and the Meta bar all follow (aibPick redraws everything)
// v2.8.6: picking reviews it too; in Needs Review the next edit to review comes on screen
async function awPick(assetId, videoId, picked) {
  const next = picked ? awNextToReview(assetId, videoId) : null;
  await aibPick(videoId, Boolean(picked));
  if (picked) awAfterReview(assetId, videoId, next, 'Picked');
}

// v2.8.6: Mark as Reviewed / mark it unreviewed again (the whole team sees it). The Edits column, the cards and the counts follow at once.
async function awReview(assetId, videoId, reviewed) {
  const next = reviewed ? awNextToReview(assetId, videoId) : null;
  try {
    const r = await api(`/ai-builder/videos/${videoId}`, { method: 'PATCH', body: JSON.stringify({ reviewed: Boolean(reviewed) }) });
    awSetReviewed(videoId, reviewed, r && r.reviewed_at);
  } catch (err) {
    toast(err.message, true);
    return;
  }
  aibRedraw();
  if (reviewed) awAfterReview(assetId, videoId, next, 'Reviewed');
}

// The review status on this page (every copy of the edit), as the server saved it
function awSetReviewed(videoId, reviewed, at) {
  const me = typeof state !== 'undefined' && state.currentUser ? state.currentUser.name : null;
  aibAllVideos().forEach((v) => {
    if (v.id !== videoId) return;
    v.reviewed = Boolean(reviewed);
    v.reviewed_at = reviewed ? at || new Date().toISOString() : null;
    v.reviewed_by = reviewed ? me : null;
  });
}

// v2.8.7: opening an edit reviews it, like opening an email: clicking it in the list, stepping to it with the arrows, or Review Edits or a
// filter putting it on screen (not a new set coming in on its own). The amber dot goes and the Edits column, the cards and the counts drop
// at once; it's saved for the whole team. In Needs Review it stays in the list until you leave it. Mark as Unreviewed puts it back.
function awOpened(assetId, videoId) {
  const a = awAds(assetId).find((x) => x.v.id === videoId);
  if (!a || !awUnreviewed(a.v)) return;
  const ws = awWs(assetId);
  if (ws.filter === 'review') ws.seen.add(videoId);
  awSetReviewed(videoId, true);
  aibRedraw();
  return api(`/ai-builder/videos/${videoId}`, { method: 'PATCH', body: JSON.stringify({ reviewed: true }) })
    .then((r) => { if (r && r.reviewed_at) awSetReviewed(videoId, true, r.reviewed_at); })
    .catch((err) => {
      awSetReviewed(videoId, false);
      aibRedraw();
      toast(`Couldn't mark it reviewed: ${err.message}`, true);
    });
}

// In Needs Review, the edit to show once this one is picked: the next one down that still needs review, else the nearest one above.
// Worked out before it leaves the list.
function awNextToReview(assetId, videoId) {
  const ws = awState.ws.get(assetId);
  if (!ws || ws.filter !== 'review') return null;
  const list = awFiltered(assetId, 'review');
  const i = list.findIndex((x) => x.v.id === videoId);
  const due = (x) => x.v.id !== videoId && awUnreviewed(x.v);
  const next = list.slice(i + 1).find(due) || list.slice(0, Math.max(i, 0)).reverse().find(due);
  return next ? next.v.id : null;
}
function awAfterReview(assetId, videoId, nextId, said) {
  const ws = awState.ws.get(assetId);
  if (!ws || ws.filter !== 'review') return;
  const left = awToReview(assetId).length;
  if (nextId && left) {
    awSelect(assetId, nextId);
    const next = awAds(assetId).find((x) => x.v.id === nextId);
    toast(`${said}. Next to review: Version ${(next && next.v.version) || ''} (${left} left).`);
  } else if (!left) {
    toast(`${said}. That's every edit of this concept reviewed.`);
  }
}
function awTab(assetId, tab) {
  const ws = awWs(assetId);
  ws.tab = tab === 'details' ? 'details' : 'edit';
  ws.menu = false;
  ws.fontMenu = false;
  awRedraw(assetId, { body: true });
}

async function awDownload(videoId, btn) {
  if (btn) btn.disabled = true;
  try {
    const info = await api(`/ai-cloud/videos/${videoId}/download?check=1`);
    const link = document.createElement('a');
    link.href = `/api/ai-cloud/videos/${videoId}/download`;
    link.download = info.name || '';
    document.body.appendChild(link);
    link.click();
    link.remove();
    toast(`Downloading ${info.name}${info.size ? ` (${Math.max(1, Math.round(info.size / 1e6))} MB)` : ''}.`);
  } catch (err) {
    toast(err.message, true);
  }
  if (btn) btn.disabled = false;
}

function awRetry(jobId, btn) {
  if (typeof prodRetry === 'function') prodRetry(jobId, btn);
}

async function awHide(assetId, videoId) {
  try {
    await api(`/ai-builder/videos/${videoId}`, { method: 'PATCH', body: JSON.stringify({ hidden: true }) });
    aibAllVideos().forEach((v) => { if (v.id === videoId) { v.hidden_at = new Date().toISOString(); v.picked = false; v.reviewed = true; } });
    toast('Hidden. It\'s still in Dropbox; "Bring back" at the end of All Edits shows it again.');
  } catch (err) {
    toast(err.message, true);
  }
  aibRedraw();
}
async function awUnhide(assetId) {
  const ids = awAds(assetId).filter((x) => !awShown(x.v)).map((x) => x.v.id);
  try {
    for (const id of ids) {
      await api(`/ai-builder/videos/${id}`, { method: 'PATCH', body: JSON.stringify({ hidden: false }) });
      aibAllVideos().forEach((v) => { if (v.id === id) v.hidden_at = null; });
    }
  } catch (err) {
    toast(err.message, true);
  }
  aibRedraw();
}

// Clear selection: unpicks this concept's picked ads that aren't in Meta (other concepts' picks stay)
async function awClear(assetId, btn) {
  const ids = awAds(assetId).filter((x) => awEligible(x.v)).map((x) => x.v.id);
  if (!ids.length) return;
  if (btn) btn.disabled = true;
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
// Upload to Meta: the Send to Meta window with this concept's picked ads that aren't in Meta yet (never one that's there already)
function awUploadMeta(assetId) {
  const ids = awAds(assetId).filter((x) => awEligible(x.v)).map((x) => x.v.id);
  if (ids.length) aimOpen(ids);
}

// ---------- The edit panel's controls ----------
const awForm = (assetId) => awWs(assetId).form;
function awRefreshGo(assetId) {
  // the button and its line follow each key, without redrawing the boxes being typed in
  const html = awEditHtml(assetId, awSelected(assetId));
  const box = document.createElement('div');
  box.innerHTML = html;
  const go = document.getElementById(`aw-go-${assetId}`);
  const hint = document.getElementById(`aw-hint-${assetId}`);
  const newGo = box.querySelector(`#aw-go-${assetId}`);
  const newHint = box.querySelector(`#aw-hint-${assetId}`);
  if (go && newGo) { go.disabled = newGo.disabled; go.innerHTML = newGo.innerHTML; }
  if (hint && newHint) hint.textContent = newHint.textContent;
}
// The hook box grows with its words (up to 3 lines), so a long hook isn't cut off
function awFitHook(box) {
  if (!box) return;
  box.style.height = 'auto';
  box.style.height = `${Math.min(box.scrollHeight + 2, 84)}px`;
}
function awHook(assetId, value, box) {
  const f = awForm(assetId);
  if (!f) return;
  f.hook = value;
  awFitHook(box);
  awRefreshGo(assetId);
}
function awHookMenu(assetId) {
  const ws = awWs(assetId);
  ws.menu = !ws.menu;
  ws.fontMenu = false;
  awRedraw(assetId, { body: true });
}
function awUseHook(assetId, kind, i) {
  const ws = awWs(assetId);
  const plan = awPlan(assetId);
  const a = awSelected(assetId);
  const c = plan && plan.concept;
  const hook = kind === 'own' ? a && a.v.hook : kind === 'dev' ? c && c.hooks[i] : c && c.proven_hooks && c.proven_hooks[i] && c.proven_hooks[i].hook;
  if (hook && ws.form) ws.form.hook = hook;
  ws.menu = false;
  awRedraw(assetId, { body: true });
}
// Generate: Claude writes one hook for the concept (the Make Edits window's own Generate)
async function awWrite(assetId) {
  const f = awForm(assetId);
  if (!f || f.writing) return;
  f.writing = true;
  awRedraw(assetId, { body: true });
  try {
    const out = await api('/ai-cloud/write-hook', {
      method: 'POST',
      body: JSON.stringify({ drop_id: aibpState.dropId, product_code: aibpState.product.product_code, asset_id: assetId, current: f.hook, avoid: [] }),
    });
    f.hook = out.hook;
  } catch (err) {
    toast(err.message, true);
  }
  f.writing = false;
  awRedraw(assetId, { body: true });
}
function awFontMenu(assetId) {
  const ws = awWs(assetId);
  ws.fontMenu = !ws.fontMenu;
  ws.menu = false;
  awRedraw(assetId, { body: true });
}
function awFont(assetId, id) {
  const ws = awWs(assetId);
  const f = ws.form;
  if (!f) return;
  const font = id ? awFontById(id) : null;
  f.font = font ? font.id : null;
  if (font) f.weight = awWeightFor(font, f.weight);
  f.fontPicked = Boolean(font);
  ws.fontMenu = false;
  awRedraw(assetId, { body: true });
  const btn = document.getElementById(`aw-font-${assetId}`);
  if (btn) btn.focus();
}
function awWeight(assetId, w) {
  const f = awForm(assetId);
  const font = f && f.font ? awFontById(f.font) : null;
  if (!font || !font.weights.includes(w)) return;
  f.weight = w;
  f.fontPicked = true;
  awRedraw(assetId, { body: true });
}
function awPosition(assetId, p) {
  const f = awForm(assetId);
  if (!f || (p !== 'auto' && p !== 'middle')) return;
  f.position = p;
  awRedraw(assetId, { body: true });
}
// v3.0.0: a little higher (-1) or lower (1). Back where the ad already has its text is no change (Auto again, for an Auto ad).
function awNudge(assetId, dir) {
  const f = awForm(assetId);
  const a = awSelected(assetId);
  if (!f || !a || (dir !== -1 && dir !== 1)) return;
  const y = awYOf(f.position);
  const from = y != null ? y : awAdY(a.v) != null ? awAdY(a.v) : 0.5;
  const next = Math.round(Math.min(AW_BAND.bottom, Math.max(AW_BAND.top, from + dir * AW_NUDGE)) * 1000) / 1000;
  if (dir < 0 ? next >= from : next <= from) return; // as far as it goes
  let p = Math.abs(next - 0.5) < 0.005 ? 'middle' : next;
  if (awPosOf(a.v) === 'auto' && typeof a.v.text_y === 'number' && Math.abs(next - a.v.text_y) < 0.005) p = 'auto';
  f.position = p;
  awRedraw(assetId, { body: true });
}
// Edit Details: where this ad's text sits
function awDetailsPos(v) {
  const p = awPosOf(v);
  const y = awYOf(p);
  if (p === 'auto') return `Auto (the video maker's spot, off the clothes)${typeof v.text_y === 'number' ? `, ${Math.round(v.text_y * 100)}% down the screen` : ''}`;
  return `${awPosLabel(p)}${y != null && p !== 'middle' ? ` (${Math.round(y * 100)}% down the screen)` : ''}`;
}
// v3.0.0: the dashed line on the preview where the hook text will go, while a spot is picked in the edit panel.
// v3.0.8 (Sheridan, 21 Dec 2026: "everytime we go in to see an edit it shows this overlay on top? even though the final video doesn't
// show it"): only once the spot is moved from where the ad already has its text. Ads since v3.0.2 are made in the middle (a set spot), so
// the line was over every new ad, on top of its own text.
function awGuide(root, assetId, a) {
  const frame = root.querySelector('[data-part="player"] .aw-frame');
  if (!frame) return;
  const ws = awWs(assetId);
  const f = a && ws.form && ws.form.videoId === a.v.id && ws.tab !== 'details' ? ws.form : null;
  const moved = f && !awSamePos(f.position, awPosOf(a.v));
  const y = moved ? awYOf(f.position) : null;
  let g = frame.querySelector('.aw-guide');
  if (y == null) { if (g) g.remove(); return; }
  if (!g) {
    g = document.createElement('div');
    g.className = 'aw-guide';
    g.setAttribute('aria-hidden', 'true');
    g.innerHTML = '<span>Hook text goes here</span>';
    frame.appendChild(g);
  }
  g.style.top = `${y * 100}%`;
}
function awVariations(assetId, value) {
  const f = awForm(assetId);
  const n = Number(value);
  if (!f || !Number.isInteger(n) || n < 1 || n > 5) return;
  f.variations = n;
  awRedraw(assetId, { body: true });
}
function awMusic(assetId, value) {
  const f = awForm(assetId);
  if (!f) return;
  awStopSong();
  const was = f.music;
  f.music = value.startsWith('folder:') ? { kind: 'folder', path: value.slice(7) }
    : value.startsWith('library:') ? { kind: 'library', id: Number(value.slice(8)) }
      : value === 'upload' ? (was.kind === 'upload' ? was : { kind: 'upload' }) : { kind: value === 'example' ? 'example' : 'keep' };
  awRedraw(assetId, { body: true });
  if (value === 'upload' && !f.music.path && !f.music.uploading) { const input = document.getElementById(`aw-file-${assetId}`); if (input) input.click(); }
}
function awNote(assetId, value) {
  const f = awForm(assetId);
  if (!f) return;
  f.instructions = value;
  const n = document.getElementById(`aw-count-${assetId}`);
  if (n) n.textContent = `${value.length} / ${AW_NOTE_MAX}`;
  awRefreshGo(assetId);
}

// ▶ one song at a time
function awPlay(assetId) {
  const a = awSelected(assetId);
  const f = awForm(assetId);
  if (!a || !f) return;
  if (awState.playing === assetId) { awStopSong(); awRedraw(assetId, { body: true }); return; }
  awStopSong();
  const src = awSongSrc(a, f);
  if (!src) return;
  const audio = new Audio(src);
  awState.audio = audio;
  awState.playing = assetId;
  audio.addEventListener('ended', () => { if (awState.audio === audio) { awStopSong(); awRedraw(assetId, { body: true }); } });
  audio.play().catch(() => { if (awState.audio === audio) { awStopSong(); toast("That song couldn't be played here.", true); awRedraw(assetId, { body: true }); } });
  awRedraw(assetId, { body: true });
}
function awStopSong() {
  if (awState.audio) { try { awState.audio.pause(); } catch (e) { /* already stopped */ } }
  const was = awState.playing;
  awState.audio = null;
  awState.playing = null;
  return was;
}

// A song of their own, saved in Dropbox's songs folder (as the Make Edits window does)
function awUpload(assetId, file) {
  const f = awForm(assetId);
  if (!f || !file) return;
  awStopSong();
  const maxMb = awState.maxUploadMb || 60;
  const song = { kind: 'upload', name: file.name, uploading: true, url: URL.createObjectURL(file) };
  f.music = song;
  if (file.size > maxMb * 1024 * 1024) {
    Object.assign(song, { uploading: false, error: `${file.name} is over ${maxMb} MB.` });
    awRedraw(assetId, { body: true });
    return;
  }
  awRedraw(assetId, { body: true });
  fetch(`/api/ai-cloud/music?file_name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file, headers: { 'Content-Type': file.type || 'application/octet-stream' }, credentials: 'same-origin' })
    .then(async (res) => {
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `Upload failed (${res.status})`);
      Object.assign(song, { uploading: false, path: body.path });
    })
    .catch((err) => Object.assign(song, { uploading: false, error: err.message }))
    .finally(() => awRedraw(assetId, { body: true }));
}
const awHasFile = (e) => Array.from((e.dataTransfer && e.dataTransfer.types) || []).includes('Files');
function awDragOver(e) {
  if (!awHasFile(e)) return;
  e.preventDefault();
  e.currentTarget.classList.add('aw-over');
}
function awDragLeave(e) {
  if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.classList.remove('aw-over');
}
function awDrop(e, assetId) {
  if (!awHasFile(e)) return;
  e.preventDefault();
  e.currentTarget.classList.remove('aw-over');
  const file = e.dataTransfer.files && e.dataTransfer.files[0];
  if (file) awUpload(assetId, file);
}

// Generate new version: one press (the button is off until the server answers; the server adds one set per concept, under a lock)
async function awGo(assetId, btn) {
  const ws = awWs(assetId);
  const a = awSelected(assetId);
  const f = ws.form;
  if (!a || !f || ws.sending) return;
  ws.sending = true;
  if (btn) btn.disabled = true;
  awStopSong();
  const m = f.music;
  const music = m.kind === 'folder' ? { kind: 'folder', path: m.path } : m.kind === 'library' ? { kind: 'library', id: m.id } : m.kind === 'upload' ? { kind: 'upload', path: m.path } : { kind: m.kind };
  try {
    const out = await api('/ai-cloud/regenerate', {
      method: 'POST',
      body: JSON.stringify({
        video_id: a.v.id,
        hook: f.hook,
        ...(f.fontPicked && f.font ? { font: f.font, weight: f.weight } : {}),
        ...(!awSamePos(f.position, awPosOf(a.v)) ? { position: f.position } : {}), // v2.9.8; v3.0.0: or a height
        music,
        instructions: f.instructions,
        variations: f.variations,
      }),
    });
    const n = out.versions || f.variations;
    toast(`${n > 1 ? `${n} new versions` : 'A new version'} of version ${a.v.version || ''} ${n > 1 ? 'are' : 'is'} queued. ${out.mode === 'same_clips' ? 'Same clips, so usually a few minutes.' : 'Usually about 10 minutes.'} You can leave this page: ${n > 1 ? 'they show' : 'it shows'} at the top of the list when ready.`);
    ws.form = awFormFor(a); // back to the ad's own settings
    ws.filter = ws.filter === 'uploaded' || ws.filter === 'picked' ? 'latest' : ws.filter;
    ws.auto = true; // the new set is shown when it's done (awFollowLatest)
  } catch (err) {
    toast(err.message, true);
  }
  ws.sending = false;
  await loadProductAiAds(aibpState.dropId, aibpState.product);
  awRedraw(assetId, { body: true });
}

// A click outside a list closes it
document.addEventListener('click', (e) => {
  const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
  const inside = (cls) => path.some((el) => el && el.classList && el.classList.contains(cls));
  awState.ws.forEach((ws, assetId) => {
    let changed = false;
    if (ws.menu && !inside('aw-hookbox')) { ws.menu = false; changed = true; }
    if (ws.fontMenu && !inside('aw-fontbox')) { ws.fontMenu = false; changed = true; }
    if (changed) awRedraw(assetId, { body: true });
  });
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  awState.ws.forEach((ws, assetId) => {
    if (ws.menu || ws.fontMenu) { ws.menu = false; ws.fontMenu = false; awRedraw(assetId, { body: true }); }
  });
});

// v2.8.6: Review Edits on the Edits column: View Edits opens on Needs Review with the newest unreviewed edit on screen (Latest Edits, All
// Edits, Previous Edits, Picked and Uploaded are a click away). Pressed again while it's open on Needs Review, it closes, like View Edits.
function awReviewOpen(assetId) {
  const open = aibpState.open.has(assetId);
  const had = open ? awState.ws.get(assetId) : null;
  if (had && had.filter === 'review') { aicToggleAds(assetId); return; }
  const ws = awWs(assetId);
  const first = awToReview(assetId)[0];
  ws.filter = 'review';
  ws.seen = new Set();
  ws.limit = AW_PAGE;
  ws.menu = false;
  ws.fontMenu = false;
  if (first && ws.selected !== first.v.id) { ws.selected = first.v.id; ws.form = null; ws.auto = false; awStopSong(); }
  if (!open) aibpState.open.add(assetId);
  if (typeof aibpFillChips === 'function') aibpFillChips();
  awRedraw(assetId, { body: true });
  if (first) awOpened(assetId, first.v.id); // v2.8.7: it's on screen, so it's opened
}

// A new product on screen: a fresh start
function awReset() {
  awStopSong();
  awState.ws.clear();
}
