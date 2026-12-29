// v2.6.8 (WNDRR, 15 Dec 2026: "Upcoming Drops – Product-Level Creative Production Improvements"): a product's Creative Production table
// works like a production dashboard. Every status here comes from real data, never typed in:
//   Footage: the concept's own Dropbox folder (AI ADS BUILDER › 1. FOOTAGE IN › drop › product › concept), from the drop's listing the app
//            keeps (src/lib/footageIndex.js; looked at every 10 minutes, on Sync now, and just before Make edits).
//   Ads:     the cloud video maker's sets for the concept (queued, editing, made, failed), the same ones the panel under the row shows.
//   Meta:    the concept's ads that were picked and sent to Meta (switched on since v2.9.7), as Send to Meta records them.
// Above the table: four summary cards (click one to show only those concepts), a filter, tick boxes with Select all ready, Make edits
// (the drop's Make my ads, for the ticked concepts) and Upload to Meta (the existing Send to Meta window, for the ticked concepts' picked
// ads). Filmed, Edited and Uploaded to Meta move on by themselves (src/lib/productionStatus.js); a still image keeps its Uploaded tick.
// Ads already made are never removed or replaced: + and Remake ads make another set beside them.
// v2.7.2 (WNDRR, 15 Dec 2026: "I should be able to make new versions?"): Make Edits also makes a new set for a ticked concept that has ads
// already, beside them. Select All Ready still ticks only the ones with no ads yet.
// v2.7.3 (WNDRR, 15 Dec 2026, refinements): Ads shows "N picked · N generated" under View Ads; Meta says why there's nothing to upload (No ads
// generated / No ads picked) and counts only picked ads not in Meta yet, with Partially uploaded (X of Y); Select Ready to Edit and Select Ready
// to Upload; the cards show X / Y with a thin bar; the footage status opens a small panel (folder, clips, what's missing, Open in Dropbox,
// Refresh Footage); a row is green only once every picked ad is in Meta.
// v2.8.4 (WNDRR, 16 Dec 2026: "View Ads (49) can be misleading because this represents the total number of historical generated versions
// rather than the number of ads ready to use"): the Ads column is Edits. View Edits has no count on it; under it "N latest · N total"
// (· N picked in green once one is picked). Latest = the newest finished set, the same one View Edits opens on as Latest Edits; total = every
// edit (hidden ones not counted). Make Edits / Queued / Editing… / Retry each say underneath what's happening. Words, everywhere here:
// Edits are every version made; Picked Ads are the edits picked for advertising; Uploaded Ads are in Meta. An edit isn't an ad until it's picked.
// v2.8.6 (WNDRR, 16 Dec 2026: "Creative Production – Introduce Review Status"): the column says what to do next. Every edit the video maker
// makes starts unreviewed (shared by the team, kept in the database: ai_builder_videos.reviewed) until someone marks it reviewed, picks it or
// hides it in View Edits. A concept with any: amber Review Edits (N unreviewed), "N unreviewed · N total" under it; once they're all reviewed,
// View Edits again with "N total edits". The + beside them stays. A fifth card, Ready to Review (concepts with an unreviewed edit, and how
// many edits), filters the table, like Ready to Review in the filter. Review and Meta are separate: a new version of a concept that's in Meta
// makes it Review Edits again and its Meta column stays as it was. Amber now means review only: Editing… is purple.

// v2.8.8 (WNDRR, 16 Dec 2026, final refinements before going live): the Edits column says "N total edits" under Review Edits (N) too (the
// button has the count). The Meta column: No edits yet · No ads picked · Upload to Meta (X) · Uploading… · Uploaded (X) · Upload failed –
// Retry; a concept with ads in Meta and more picked shows the button with a green "Uploaded (X)" under it (was the amber Partially
// uploaded). The five cards: the same number style ("7 concepts" like "5 / 6"), rows the same height; Uploaded to Meta green. The filter:
// All Concepts, Awaiting Footage, Ready to Edit, Queued / Editing, Ready to Review, Ready to Upload, Uploaded to Meta (then Assigned to
// Me; a card's own filter only while it's on). Colours: green done / footage there, amber review only, purple actions and in progress, red
// missing or failed, grey inactive.
const prodState = { key: null, selected: new Set(), filter: 'all', syncAt: 0, syncing: false, making: false };

const PROD_FILTERS = [
  ['all', 'All Concepts'],
  ['footage_missing', 'Awaiting Footage'],
  ['ready_edit', 'Ready to Edit'],
  ['editing', 'Queued / Editing'],
  ['review', 'Ready to Review'],
  ['ready_upload', 'Ready to Upload'],
  ['uploaded', 'Uploaded to Meta'],
  ['mine', 'Assigned to Me'],
  // the summary cards' own two: in the list only while that card is on
  ['footage_ready', 'Footage Ready'],
  ['edited', 'Edited'],
];
const PROD_CARD_ONLY = new Set(['footage_ready', 'edited']);

// Meta's infinity mark, drawn simply (the Meta column and Upload to Meta)
const PROD_META_SVG = '<svg class="cpd-meta-ic" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M3 12c0-2.8 1.6-4.6 3.6-4.6 3.3 0 5.4 9.2 10.8 9.2C19.5 16.6 21 14.8 21 12s-1.5-4.6-3.6-4.6c-5.4 0-7.5 9.2-10.8 9.2C4.6 16.6 3 14.8 3 12z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const PROD_CHECK_SVG = '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const PROD_SYNC_SVG = '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.5 2.5v3h-3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const prodAttr = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const prodPlural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const prodAtLeast = (status, target) => typeof STATUSES !== 'undefined' && STATUSES.indexOf(status) >= STATUSES.indexOf(target);

// The AI ads data is for the product on screen (and not an older one still loading).
function prodData() {
  const d = typeof aibpState !== 'undefined' ? aibpState.data : null;
  const onScreen = typeof state !== 'undefined' && state.currentProduct ? `${state.currentDropId}|${state.currentProduct.product_code}` : null;
  return d && aibpState.key === onScreen ? d : null;
}

// One concept row, as it really is.
function prodRow(s) {
  const d = prodData();
  const id = Number(s.asset_id) || null;
  const isStatic = typeof dropSlotIsStatic === 'function' ? dropSlotIsStatic(s) : (s.asset_format || s.default_format) === 'static';
  const footage = isStatic ? { status: 'not_required' } : (d && d.footage && id && d.footage.concepts[id]) || { status: d ? 'checking' : 'unknown' };
  const jobs = d && id ? aicJobsFor(id) : [];
  const latest = jobs[0] || null;
  // v3.1.0: a still image has no edits: what goes to Meta is the stills uploaded on its row (stills.js)
  const stills = isStatic && d && id ? (d.stills || []).filter((v) => Number(v.creative_asset_id) === id) : [];
  const videos = jobs.flatMap((j) => j.videos || []);
  const shown = videos.filter((v) => !v.hidden_at);
  const picked = shown.filter((v) => v.picked && !v.meta_status);
  const metaFailed = shown.filter((v) => v.picked && v.meta_status === 'failed');
  const sending = videos.filter((v) => v.meta_status === 'queued' || v.meta_status === 'working');
  const inMeta = (isStatic ? stills : videos).filter((v) => v.meta_status === 'done');
  const busy = latest && (latest.status === 'queued' || latest.status === 'working') ? latest : null;
  const r = {
    s, id, isStatic, footage, jobs, latest, busy,
    failed: latest && latest.status === 'failed' ? latest : null,
    ads: shown.length, hasVideos: videos.length > 0, picked, metaFailed, sending, inMeta, stills,
    clips: Number(footage.videos) || 0,
    uploadedByHand: prodAtLeast(s.asset_status, 'uploaded_live'),
  };
  r.footageReady = !isStatic && r.clips > 0;
  r.canMake = !isStatic && !!id && r.footageReady && !busy; // Make Edits: a first set, or new versions beside the ads made already
  r.readyToEdit = r.canMake && !r.ads;
  r.edited = !isStatic ? r.ads > 0 || prodAtLeast(s.asset_status, 'qc') : prodAtLeast(s.asset_status, 'qc');
  // v2.8.6: the edits nobody on the team has reviewed yet (hidden ones aren't counted; an edit of a set still being made is, once it's in)
  r.unreviewed = isStatic ? [] : shown.filter((v) => v.reviewed === false);
  r.review = r.unreviewed.length > 0;
  r.readyUpload = !isStatic && (picked.length > 0 || metaFailed.length > 0);
  r.uploaded = inMeta.length > 0 || r.uploadedByHand;
  // v2.7.3: every ad picked so far (sent or not), and the picked ads Meta knows about or will (for Partially uploaded X of Y)
  r.pickedCount = shown.filter((v) => v.picked).length;
  r.metaTotal = new Set([...picked, ...metaFailed, ...sending, ...inMeta].map((v) => v.id)).size;
  r.fullyUploaded = isStatic ? r.uploaded && stills.every((v) => v.meta_status === 'done') : r.uploaded && !picked.length && !metaFailed.length && !sending.length;
  // v2.8.4: the edits in the newest finished set (Latest Edits in View Edits): 1, or the 3 variations made together. Not a set still being made.
  const latestDone = jobs.find((j) => j.status !== 'queued' && j.status !== 'working' && (j.videos || []).some((v) => !v.hidden_at));
  r.latestCount = latestDone ? latestDone.videos.filter((v) => !v.hidden_at).length : 0;
  return r;
}

function prodMatches(r, filter) {
  const me = prodData() && prodData().me && prodData().me.assignee;
  switch (filter) {
    case 'mine': return !!me && String(r.s.asset_concept_assignee || '').trim().toLowerCase() === me.trim().toLowerCase();
    case 'footage_missing': return !r.isStatic && r.footage.status === 'missing';
    case 'ready_edit': return r.readyToEdit;
    case 'editing': return !!r.busy;
    case 'review': return r.review;
    case 'ready_upload': return r.readyUpload;
    case 'uploaded': return r.uploaded;
    case 'footage_ready': return r.footageReady;
    case 'edited': return r.edited;
    default: return true;
  }
}

// ---------- The cells ----------
function prodFootageHtml(r) {
  const f = r.footage;
  const where = f.label ? `Dropbox: AI ADS BUILDER › ${f.label}` : '';
  // v2.7.3: found / incomplete / missing open the footage panel (prodFootagePop): the folder, the clips, what's missing, Open in Dropbox
  const cell = (cls, label, sub, title) => (r.id && f.path
    ? `<button type="button" class="cpd-foot cpd-foot-btn ${cls}" onclick="prodFootagePop(${r.id}, this)" aria-haspopup="dialog" title="${prodAttr(`${title || where}${title ? '' : '. '}Click for the clips and the folder.`)}">`
    : `<span class="cpd-foot ${cls}" title="${prodAttr(title || where)}">`)
    + `<span class="cpd-dot" aria-hidden="true"></span><span class="cpd-foot-text"><b>${label}</b>${sub ? `<small>${sub}</small>` : ''}</span>${r.id && f.path ? '</button>' : '</span>'}`;
  switch (f.status) {
    case 'not_required': return `<span class="cpd-foot grey" title="A still image: no footage needed"><span class="cpd-dot" aria-hidden="true"></span><span class="cpd-foot-text"><b>Not required</b><small>Static</small></span></span>`;
    case 'found': return cell('green', 'Footage found', prodPlural(r.clips, 'clip'));
    case 'incomplete': return cell('red', 'Incomplete', `${prodPlural(r.clips, 'clip')} · ${f.unusable} not ready`,
      `${f.unusable} file${f.unusable === 1 ? " isn't" : "s aren't"} ready to use yet (still uploading, or a format the video maker can't read): ${(f.unusable_names || []).join(', ')}. ${where}. `);
    case 'missing': return cell('red', 'Footage missing', '0 clips', `Nothing in the concept's folder yet. ${where}. `);
    case 'checking': return `<span class="cpd-foot checking" title="Looking in Dropbox"><span class="aibp-spin" aria-hidden="true"></span><span class="cpd-foot-text"><b>Checking…</b></span></span>`;
    default: return '<span class="pw-slot-control-empty" title="Dropbox isn\'t connected">&mdash;</span>';
  }
}

// v2.8.9: how far a set being made has got, as a percent. The video maker sends the step it's on (not a number), in this order: the
// footage (5–15%), the clips and Claude's look at them (20–38%), the template or example ads (40–45%), Claude's plan (50%), the songs
// (60%), making the videos (65–90%, by video), saving them (92–99%). null when it isn't being made or the step isn't known.
function prodEditPercent(job) {
  if (!job || job.status !== 'working') return null;
  const m = String(job.progress || '');
  const of = (x, from, to) => (x && Number(x[2]) > 0 ? from + Math.round(((to - from) * (Number(x[1]) - 1)) / Number(x[2])) : from);
  let x;
  if ((x = m.match(/^Saving the (?:video|(\d+) videos) to Dropbox(?: \((\d+) saved\))?/))) return Math.min(99, 92 + Math.round((7 * (Number(x[2]) || 0)) / (Number(x[1]) || 1)));
  if ((x = m.match(/^Making video (\d+) of (\d+)/))) return of(x, 65, 90);
  if (/^Making the video/.test(m)) return 65;
  if (/^(Choosing the songs|Getting the song)/.test(m)) return 60;
  if (/^Claude is (planning the edit|matching the footage)/.test(m)) return 50;
  if (/^Looking at example ads/.test(m)) return 45;
  if (/^(Getting the edit template's reference ad|Studying the reference ad)/.test(m)) return 42;
  if (/^Checking the footage was filmed like the edit template/.test(m)) return 40;
  if ((x = m.match(/^Turning clips the right way up(?: \((\d+) of (\d+)\))?/))) return of(x, 32, 38);
  if (/^Claude is looking at the clips/.test(m)) return 30;
  if (/^(Making edit-friendly clips|Same footage as last time)/.test(m)) return 20;
  if ((x = m.match(/^Getting the footage from Dropbox(?: \((\d+) of (\d+)\))?/))) return of(x, 5, 15);
  if (/^Starting/.test(m) || !m) return 2;
  return null;
}

function prodAdsHtml(r) {
  const sub = (text, cls = '', title = '') => `<small class="cpd-sub${cls ? ` ${cls}` : ''}"${title ? ` title="${prodAttr(title)}"` : ''}>${text}</small>`;
  // v3.1.0: the stills uploaded for it, small
  if (r.isStatic && r.stills && r.stills.length) return csThumbsHtml('asset', r.id);
  if (r.isStatic) return `<span class="cpd-na" title="A still image: the video maker makes videos">Not applicable</span>${sub('&mdash;')}`;
  if (!r.id || !prodData()) return '';
  const more = `<button type="button" class="cpd-more-btn" onclick="prodMakeOne(${r.id})" title="Make more variations (the edits made already stay)" aria-label="Make more variations">${AIB_PLUS_SVG}</button>`;
  // v2.8.6: amber Review Edits (N) while the concept has edits nobody has reviewed (it opens View Edits on Needs Review, newest first);
  // the plain View Edits once they're all reviewed
  const view = () => {
    const open = aibpState.open.has(r.id);
    const n = r.unreviewed.length;
    if (n) {
      return `<button type="button" class="cpd-ads-btn review${open ? ' open' : ''}" onclick="prodReview(${r.id})" aria-expanded="${open}" title="${prodAttr(`${prodPlural(n, 'new edit')} nobody has reviewed yet. Opens View Edits on the newest one.`)}">Review Edits (${n})</button>`;
    }
    return `<button type="button" class="cpd-ads-btn view${open ? ' open' : ''}" onclick="aicToggleAds(${r.id})" aria-expanded="${open}" title="${open ? 'Hide the edits' : 'Watch and pick the edits, and upload the picked ads to Meta'}">View Edits</button>`;
  };
  // v2.8.6: "N total edits" (hidden edits not counted). v2.8.8: under Review Edits (N) too: the button has the unreviewed count.
  // A review, pick, unpick, hide or new set changes it straight away.
  const counts = () => {
    const n = r.unreviewed.length;
    const tip = `${prodPlural(r.ads, 'edit')} in all${n ? `, ${n} not reviewed yet` : ', every one reviewed'}${r.pickedCount ? `. ${prodPlural(r.pickedCount, 'edit')} picked as ${r.pickedCount === 1 ? 'an ad' : 'ads'}` : ''} (hidden ones not counted)`;
    return `<small class="cpd-sub cpd-counts" title="${prodAttr(tip)}">${r.ads} total ${r.ads === 1 ? 'edit' : 'edits'}</small>`;
  };
  if (r.busy) {
    const queued = r.busy.status === 'queued';
    const n = Number(r.busy.brief && r.busy.brief.cloud && r.busy.brief.cloud.videos) || 1;
    const tip = r.busy.progress || (queued ? 'Waiting for the video maker' : 'Editing');
    // v2.8.9: Editing 45% (the step it's on in the tip); Queued stays Queued (it hasn't started)
    const pct = queued ? null : prodEditPercent(r.busy);
    const editing = `<span class="aibp-spin" aria-hidden="true"></span>${pct === null ? 'Editing…' : `Editing <span class="cpd-pct">${pct}%</span>`}`;
    // v2.7.2/2.7.3: new versions being made for a concept with edits already: its edits and counts stay in view, the + is the set's state while it's made
    if (r.hasVideos) {
      const chip = `<span class="cpd-busy-chip ${queued ? 'queued' : 'editing'}" title="${prodAttr(`New versions ${queued ? 'queued' : 'being made'}: ${tip}${pct === null ? '' : ` · ${pct}% done`}. The ${prodPlural(r.ads, 'edit')} made already stay.`)}">${queued ? 'Queued' : editing}</span>`;
      return `<span class="cpd-ads-line">${view()}${chip}</span>${counts()}`;
    }
    const state = `<button type="button" class="cpd-ads-btn ${queued ? 'queued' : 'editing'}" onclick="aicOpen(${r.id})" title="${prodAttr(pct === null ? tip : `${tip} · ${pct}% done`)}">${queued ? 'Queued' : editing}</button>`;
    return state + (queued ? sub('Awaiting video maker') : sub(`${prodPlural(n, 'edit')} in progress`, '', r.busy.progress || ''));
  }
  if (r.hasVideos) {
    const retry = r.failed ? `<button type="button" class="cpd-link-btn fail" onclick="prodRetry(${r.failed.id}, this)" title="${prodAttr(`The last set didn't work: ${r.failed.error || ''}`)}">Edit failed · Retry</button>` : '';
    return `<span class="cpd-ads-line">${view()}${more}</span>${counts()}${retry}`;
  }
  if (r.failed) {
    return `<button type="button" class="cpd-ads-btn retry" onclick="prodRetry(${r.failed.id}, this)" title="${prodAttr(r.failed.error || '')}">Retry</button>${sub('Edit failed', 'fail', `Didn't work: ${r.failed.error || 'unknown problem'}`)}`;
  }
  const f = r.footage.status;
  if (f === 'missing') return `<button type="button" class="cpd-ads-btn make" disabled title="Add footage to the concept's Dropbox folder first">Make Edits</button>${sub('Awaiting footage')}`;
  if (f === 'checking') return `<button type="button" class="cpd-ads-btn make" disabled title="Looking in Dropbox for the footage">Make Edits</button>${sub('Checking footage…')}`;
  return `<button type="button" class="cpd-ads-btn make" onclick="prodMakeOne(${r.id})" title="Make edits for this concept with AI">${AIB_PLUS_SVG}Make Edits</button>${r.footageReady ? sub('Ready to edit') : ''}`;
}

function prodMetaHtml(r) {
  const s = r.s;
  if (r.isStatic) {
    // a still image keeps its own tick (the same Uploaded to Meta box as before)
    // v3.0.5 (WNDRR: "why do they look different? (Uploaded)"): once ticked it shows the same green ✓ Uploaded as a video concept
    // (no number: it was put in Meta by hand). Clicking it still unticks it, after asking.
    // v3.1.0: Upload still puts it in Meta from here (stills.js); the tick is for one uploaded another way
    if (!s.asset_id) return '';
    const canUpload = Boolean(prodData() && Array.isArray(prodData().stills));
    const done = r.uploadedByHand;
    const box = `<input type="checkbox" data-asset-id="${s.asset_id}" data-ms="uploaded" aria-label="Uploaded to Meta: ${prodAttr(s.concept_name)}"${done ? ' checked' : ''} onchange="prodStaticUploaded(this)">`;
    const ticked = `<label class="dpv-ms cpd-static-ms cpd-static-up done cpd-meta-state" title="Uploaded to Meta (ticked by hand for a still image). Click to untick.">${box}<span class="cpd-tick">${PROD_CHECK_SVG}</span>Uploaded</label>`;
    if (canUpload) {
      return csActionHtml('asset', r.id, {
        ticked: done,
        none: done ? ticked : `<label class="dpv-ms cs-tick" title="Tick this if the still went into Meta another way">${box}<span class="dpv-ms-box">${PROD_CHECK_SVG}</span><span>Already uploaded</span></label>`,
      });
    }
    if (done) return ticked;
    return `<label class="dpv-ms cpd-static-ms" title="Uploaded to Meta (ticked by hand for a still image)">${box}<span class="dpv-ms-box">${PROD_CHECK_SVG}</span></label><small class="cpd-sub">Tick when uploaded</small>`;
  }
  if (!r.id || !prodData()) return '';
  const inMeta = r.inMeta.length;
  // v2.8.8: ads in Meta already and more picked, going or failed: the green Uploaded (X) under the button (was Partially uploaded X of Y)
  const partly = inMeta && r.metaTotal > inMeta ? `<small class="cpd-sub cpd-up" title="${prodAttr(`${prodPlural(inMeta, 'ad')} of this concept in Meta already. They're never sent again.`)}">Uploaded (${inMeta})</small>` : '';
  if (r.sending.length) {
    // v3.0.6: Meta's limit for the ad account is used up; the ads carry on by themselves
    const waiting = r.sending.find((v) => v.meta_status === 'queued' && v.meta_step === 'waiting');
    if (waiting) return `<span class="cpd-meta-state sending" title="${prodAttr(waiting.meta_error || "Meta's limit for this ad account is used up for now. The ads carry on by themselves.")}"><span class="aibp-spin" aria-hidden="true"></span>Waiting for Meta…</span>${partly || `<small class="cpd-sub">${prodPlural(r.sending.length, 'ad')} · carries on by itself</small>`}`;
    return `<span class="cpd-meta-state sending" title="${prodAttr(`Sending ${prodPlural(r.sending.length, 'ad')} to Meta`)}"><span class="aibp-spin" aria-hidden="true"></span>Uploading…</span>${partly || `<small class="cpd-sub">${prodPlural(r.sending.length, 'ad')}</small>`}`;
  }
  if (r.metaFailed.length) {
    const why = r.metaFailed.map((v) => v.meta_error).filter(Boolean)[0] || 'try again';
    const n = r.picked.length + r.metaFailed.length;
    return `<button type="button" class="cpd-meta-btn retry" onclick="prodUpload([${r.id}])" title="${prodAttr(`Didn't reach Meta: ${why}. Retry opens Send to Meta with ${prodPlural(n, 'ad')} not in Meta yet.`)}">${PROD_META_SVG}Upload failed – Retry</button>${partly || `<small class="cpd-sub fail" title="${prodAttr(why)}">${escapeHtml(why)}</small>`}`;
  }
  if (r.picked.length) {
    // only picked ads that aren't in Meta yet: the ones already there are never sent twice
    return `<button type="button" class="cpd-meta-btn" onclick="prodUpload([${r.id}])" title="Upload the picked ads that aren't in Meta yet, switched on (you check everything first)">${PROD_META_SVG}Upload to Meta (${r.picked.length})</button>${partly || '<small class="cpd-sub">Ready to upload</small>'}`;
  }
  if (inMeta || r.uploadedByHand) {
    const first = r.inMeta.find((v) => v.meta_ad_id);
    const link = first ? `https://adsmanager.facebook.com/adsmanager/manage/ads?selected_ad_ids=${encodeURIComponent(r.inMeta.map((v) => v.meta_ad_id).filter(Boolean).join(','))}` : '';
    const label = `<span class="cpd-tick">${PROD_CHECK_SVG}</span>Uploaded${inMeta ? ` (${inMeta})` : ''}`;
    return link
      ? `<a class="cpd-meta-state done" href="${prodAttr(link)}" target="_blank" rel="noopener" title="In Meta. Opens Ads Manager.">${label}</a>`
      : `<span class="cpd-meta-state done" title="Marked as uploaded to Meta">${label}</span>`;
  }
  // v2.7.3: says why there's nothing to upload yet
  // v2.8.4: an edit isn't an ad for Meta until it's picked
  if (r.ads) return `<span class="cpd-meta-none" title="Open View Edits and pick the edits to use as ads">${PROD_META_SVG}No ads picked</span>`;
  return `<span class="cpd-meta-none" title="Make the edits first, then pick the ones to use as ads">${PROD_META_SVG}No edits yet</span>`;
}

function prodMenuHtml(r) {
  const s = r.s;
  if (!s.asset_id) return '';
  const items = [];
  if (!r.isStatic && prodData()) {
    if (r.failed && !r.busy) items.push(`<button type="button" class="dpv-menu-item" onclick="prodRetry(${r.failed.id}, this)">Retry the last set</button>`);
    if (!r.busy && (r.ads || r.failed)) items.push(`<button type="button" class="dpv-menu-item" onclick="prodMakeOne(${r.id})" title="A new set of edits from the footage. The edits made already stay.">Make new edits</button>`);
    if (r.footage.path) items.push(`<button type="button" class="dpv-menu-item" onclick="prodCopyPath(${prodAttr(JSON.stringify(r.footage.path))})">Copy footage folder path</button>`);
    if (!r.uploaded) items.push(`<button type="button" class="dpv-menu-item" onclick="prodMarkUploaded(${r.id})" title="For ads of this concept put in Meta another way">Mark as uploaded to Meta</button>`);
  }
  if (!items.length) return '';
  return `<details class="dpv-menu cpd-menu"><summary class="btn btn-ghost btn-sm" aria-label="More for ${prodAttr(s.concept_name)}" title="More">&middot;&middot;&middot;</summary><div class="dpv-menu-pop">${items.join('')}</div></details>`;
}

// ---------- Filling the table (every time the AI ads data refreshes) ----------
function prodRows() {
  const slots = (typeof currentProductPlan !== 'undefined' && currentProductPlan && currentProductPlan.slots) || [];
  return slots.map(prodRow);
}

function prodFillRows() {
  const list = document.getElementById('product-plan-slots');
  if (!list) return;
  const rows = prodRows();
  const byAsset = new Map(rows.filter((r) => r.id).map((r) => [r.id, r]));
  // a concept that's gone, or can't be ticked any more, comes off the selection
  [...prodState.selected].forEach((id) => { const r = byAsset.get(id); if (!r || r.isStatic) prodState.selected.delete(id); });
  list.querySelectorAll('.dpv-row[data-slot-id]').forEach((row) => {
    const r = rows.find((x) => String(x.s.id) === row.dataset.slotId);
    if (!r) return;
    const set = (sel, html) => {
      const el = row.querySelector(sel);
      if (!el || el._prodHtml === html) return;
      // never redrawn under someone using it: an open ⋯ menu, a tick box being saved
      if (el.querySelector('details[open], .saving')) return;
      el.innerHTML = html;
      el._prodHtml = html;
    };
    set('.dpv-c-foot', prodFootageHtml(r));
    set('.dpv-c-ads', prodAdsHtml(r));
    set('.dpv-c-meta', prodMetaHtml(r));
    set('.dpv-c-more', prodMenuHtml(r));
    const box = row.querySelector('.cpd-sel');
    if (box) {
      box.disabled = !r.id || r.isStatic;
      box.checked = !!r.id && prodState.selected.has(r.id);
      box.title = r.isStatic ? 'A still image keeps its own workflow' : 'Select';
    }
    row.classList.toggle('cpd-selected', !!r.id && prodState.selected.has(r.id));
    // v2.7.3: the green row is a concept fully in Meta (every picked ad uploaded; a still image ticked)
    if (r.id) row.classList.toggle('dpv-row-complete', r.fullyUploaded);
    // the arrow before the name opens the ads under the row (aiBuilder.js), once there are some
    if (typeof aicSetCaret === 'function') aicSetCaret(row, !r.isStatic && r.hasVideos ? `aicToggleAds(${r.id})` : null, aibpState.open.has(r.id));
    const hide = !prodMatches(r, prodState.filter);
    row.classList.toggle('cpd-hidden', hide);
    const panel = row.nextElementSibling;
    if (panel && panel.classList.contains('dpv-ads')) panel.classList.toggle('cpd-hidden', hide);
  });
  // the rows still to be named (concept needed) only show with All Concepts
  list.querySelectorAll('.dpv-row-needed').forEach((row) => row.classList.toggle('cpd-hidden', prodState.filter !== 'all'));
  prodRenderCards(rows);
  prodRenderBar(rows);
  prodFootageRedraw();
}

// "1 editing · 2 queued", or "None editing" when the video maker has nothing of this product's
function cpdBusyText(rows) {
  const editing = rows.filter((r) => r.busy && r.busy.status === 'working').length;
  const queued = rows.filter((r) => r.busy && r.busy.status === 'queued').length;
  return [editing ? `${editing} editing` : '', queued ? `${queued} queued` : ''].filter(Boolean).join(' · ') || 'None editing now';
}

// v2.7.3: X / Y with a thin bar. Footage Ready and Edited are of the video concepts; Uploaded to Meta of every concept (videos and stills).
// v2.8.6: Ready to Review (amber): the concepts with an edit nobody has reviewed, and how many edits that is
function cpdCardFigures(rows, hasData) {
  const planned = rows.filter((r) => r.id);
  const video = planned.filter((r) => !r.isStatic);
  const busy = cpdBusyText(planned);
  const part = (done, of) => ({ done, of, left: of - done });
  return [
    { key: 'all', label: 'Concepts Planned', n: cpdCardCount(planned.length, 'concept'), sub: `${video.length} video · ${planned.length - video.length} static` },
    { key: 'footage_ready', label: 'Footage Ready', tone: 'green', wait: !hasData, ...part(video.filter((r) => r.footageReady).length, video.length) },
    { key: 'edited', label: 'Edited', tone: 'purple', ...part(video.filter((r) => r.edited).length, video.length), busy: hasData && busy !== 'None editing now' ? busy : '' },
    cpdReviewCard(video, hasData),
    { key: 'uploaded', label: 'Uploaded to Meta', tone: 'green', ...part(planned.filter((r) => r.uploaded).length, planned.length) },
  ];
}
// v2.8.8: "7 concepts" in the cards' number style: the number big, the word as small as "/ 6"
const cpdCardCount = (n, one) => `${n} <span class="cpd-card-of">${n === 1 ? one : `${one}s`}</span>`;

function cpdReviewCard(video, hasData) {
  const concepts = video.filter((r) => r.review);
  const edits = concepts.reduce((n, r) => n + r.unreviewed.length, 0);
  return {
    key: 'review', label: 'Ready to Review', tone: `amber${edits ? ' due' : ''}`,
    n: hasData ? cpdCardCount(concepts.length, 'concept') : '–',
    sub: !hasData ? 'Checking…' : edits ? `${prodPlural(edits, 'edit')} awaiting review` : 'Nothing to review',
  };
}

function prodRenderCards(rows) {
  const el = document.getElementById('cpd-cards');
  if (!el) return;
  const html = cpdCardFigures(rows, !!prodData()).map((c) => {
    const on = prodState.filter === c.key && c.key !== 'all';
    let n = c.n;
    let sub = c.sub;
    let bar = '';
    if (c.of !== undefined) {
      n = c.wait ? '–' : `${c.done} <span class="cpd-card-of">/ ${c.of}</span>`;
      sub = c.wait ? 'Checking Dropbox…' : [c.of && !c.left ? 'All done' : `${c.left} outstanding`, c.busy].filter(Boolean).join(' · ');
      const pct = c.wait || !c.of ? 0 : Math.round((c.done / c.of) * 100);
      bar = `<span class="cpd-card-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${c.of}" aria-valuenow="${c.wait ? 0 : c.done}" aria-label="${c.label}"><span style="width:${pct}%"></span></span>`;
    }
    return `<button type="button" class="cpd-card${on ? ' on' : ''}${c.tone ? ` ${c.tone}` : ''}" onclick="prodSetFilter('${c.key}', true)" aria-pressed="${on}" title="${c.key === 'all' ? 'Show every concept' : on ? 'Show every concept again' : `Show only: ${c.label}`}">
      <span class="cpd-card-label">${c.label}</span><span class="cpd-card-n">${n}</span><span class="cpd-card-sub">${sub}</span>${bar}</button>`;
  }).join('');
  if (el._prodHtml !== html) { el.innerHTML = html; el._prodHtml = html; }
}

function prodRenderBar(rows) {
  const bar = document.getElementById('cpd-bar');
  if (!bar) return;
  const d = prodData();
  const filter = document.getElementById('cpd-filter');
  if (filter) {
    const count = (key) => rows.filter((r) => r.id && prodMatches(r, key)).length;
    const html = PROD_FILTERS.filter(([k]) => !PROD_CARD_ONLY.has(k) || prodState.filter === k)
      .map(([k, label]) => `<option value="${k}"${prodState.filter === k ? ' selected' : ''}>${label} (${count(k)})</option>`).join('');
    if (filter._prodHtml !== html && document.activeElement !== filter) { filter.innerHTML = html; filter._prodHtml = html; }
  }
  const selected = rows.filter((r) => r.id && prodState.selected.has(r.id));
  const ready = rows.filter((r) => r.readyToEdit);
  const readyUp = rows.filter((r) => r.id && r.readyUpload);
  const toMake = selected.filter((r) => r.canMake);
  // v2.7.3: Upload to Meta counts the ticked concepts' picked ads that aren't in Meta yet (and ones that failed), nothing else
  const toUpload = selected.reduce((n, r) => n + r.picked.length + r.metaFailed.length, 0);
  const allBox = document.getElementById('cpd-select-all');
  const tickable = rows.filter((r) => r.id && !r.isStatic && prodMatches(r, prodState.filter));
  if (allBox) {
    allBox.disabled = !tickable.length;
    allBox.checked = tickable.length > 0 && tickable.every((r) => prodState.selected.has(r.id));
    allBox.indeterminate = !allBox.checked && tickable.some((r) => prodState.selected.has(r.id));
  }
  const readyBtn = document.getElementById('cpd-select-ready');
  if (readyBtn) {
    readyBtn.disabled = !ready.length;
    readyBtn.textContent = `Select Ready to Edit${ready.length ? ` (${ready.length})` : ''}`;
    readyBtn.title = ready.length ? 'Ticks every concept with footage and no edits yet' : 'No concept has footage and no edits yet';
  }
  const upBtn = document.getElementById('cpd-select-upload');
  if (upBtn) {
    upBtn.disabled = !readyUp.length;
    upBtn.textContent = `Select Ready to Upload${readyUp.length ? ` (${readyUp.length})` : ''}`;
    upBtn.title = readyUp.length ? 'Ticks every concept with picked ads not in Meta yet' : 'No concept has picked ads waiting for Meta';
  }
  const make = document.getElementById('cpd-make');
  if (make) {
    make.disabled = !toMake.length || prodState.making || !d;
    make.textContent = prodState.making ? 'Queuing…' : `Make Edits (${toMake.length})`;
    const more = toMake.filter((r) => r.ads).length;
    make.title = toMake.length ? `Queues ${prodPlural(toMake.length, 'concept')} for the video maker${more ? ` (${more === toMake.length ? 'all' : more} with edits already: they get new versions, and the edits made already stay)` : ''}. You can leave this page.`
      : selected.length ? "None of the ticked concepts can be made now (no footage in Dropbox, or being made)" : 'Tick the concepts to edit, or press Select Ready to Edit';
  }
  const up = document.getElementById('cpd-upload');
  if (up) {
    up.disabled = !toUpload || !d;
    up.innerHTML = `${PROD_META_SVG}Upload to Meta (${toUpload})`;
    up.title = toUpload ? `Opens Send to Meta with ${prodPlural(toUpload, 'picked ad')} from the ticked concepts (none already in Meta). They go in switched on; you check everything first.`
      : selected.length ? 'The ticked concepts have no picked ads waiting for Meta' : 'Tick the concepts to upload, or press Select Ready to Upload';
  }
  const clear = document.getElementById('cpd-clear');
  if (clear) { clear.hidden = !selected.length; clear.textContent = `Clear ${selected.length} selected`; }
  prodRenderSync(d);
}

function prodRenderSync(d) {
  const el = document.getElementById('cpd-sync');
  if (!el) return;
  if (!d || !d.dropbox || !d.dropbox.connected || !d.dropbox.base_path) { el.innerHTML = ''; return; }
  const f = d.footage || {};
  const folder = typeof aibpState !== 'undefined' && aibpState.folders[aibpState.dropId];
  const where = folder && folder.footage_root ? `Footage goes in Dropbox: AI ADS BUILDER › ${folder.footage_root} › product › concept.` : '';
  let text;
  let cls = 'ok';
  if (prodState.syncing || f.syncing) { text = '<span class="aibp-spin" aria-hidden="true"></span>Checking Dropbox…'; cls = 'busy'; }
  else if (f.error) { text = `<span class="cpd-dot" aria-hidden="true"></span>Couldn't reach Dropbox${f.checked_at ? ` · last checked ${escapeHtml(aibAgo(f.checked_at))}` : ''}`; cls = 'fail'; }
  else if (!f.checked_at) { text = '<span class="aibp-spin" aria-hidden="true"></span>Checking Dropbox…'; cls = 'busy'; }
  else text = `<span class="cpd-dot" aria-hidden="true"></span>Dropbox synced · Updated ${escapeHtml(aibAgo(f.checked_at))}`;
  const html = `<span class="cpd-sync-state ${cls}" title="${prodAttr(`${f.error ? `${f.error} ` : ''}${where}`)}">${text}</span><button type="button" class="cpd-sync-btn" onclick="prodSync(true)" title="Look in Dropbox now"${prodState.syncing ? ' disabled' : ''}>${PROD_SYNC_SVG}<span>Sync now</span></button>`;
  if (el._prodHtml !== html) { el.innerHTML = html; el._prodHtml = html; }
}

// ---------- Actions ----------
function prodSetFilter(key, fromCard) {
  // a card pressed again shows everything again
  prodState.filter = fromCard && prodState.filter === key ? 'all' : key;
  const sel = document.getElementById('cpd-filter');
  if (sel) { sel.value = prodState.filter; sel._prodHtml = ''; }
  prodFillRows();
}

function prodToggle(assetId, on) {
  if (!assetId) return;
  if (on) prodState.selected.add(assetId);
  else prodState.selected.delete(assetId);
  prodFillRows();
}

function prodToggleAll(on) {
  prodRows().filter((r) => r.id && !r.isStatic && prodMatches(r, prodState.filter)).forEach((r) => {
    if (on) prodState.selected.add(r.id);
    else prodState.selected.delete(r.id);
  });
  prodFillRows();
}

// Select Ready to Edit: only concepts with footage and no ads yet (never one that has finished edits or is being made). Concepts with ads can
// still be ticked by hand for new versions.
function prodSelectReady() {
  prodState.selected = new Set(prodRows().filter((r) => r.readyToEdit).map((r) => r.id));
  prodFillRows();
}

// v2.7.3: Select Ready to Upload: concepts with picked ads that aren't in Meta yet (or didn't get there)
function prodSelectUpload() {
  prodState.selected = new Set(prodRows().filter((r) => r.id && r.readyUpload).map((r) => r.id));
  prodFillRows();
}

function prodClearSelection() {
  prodState.selected.clear();
  prodFillRows();
}

// Make Edits: the ticked concepts that can be made are queued for the cloud video maker, one set each (as Make my ads does). The page
// can be left: the video maker works through them, and each row shows Queued, Editing, View Ads or Retry as it goes.
// v2.7.2: a concept with ads already gets new versions beside them (the same as its + with nothing changed); none are replaced.
// v2.7.4 (WNDRR, 15 Dec 2026: "Should it pop up with each concept and you add a text or can generate one and then add music?"): a window
// first, with each concept's on-screen hook (the next Concept Dev hook not used yet, typed, or written by Claude) and song, each with ▶.
// v2.7.5 (WNDRR, 15 Dec 2026, from their mockup): Bulk settings at the top (one song for every concept, Generate all hooks), a card per
// concept (its example ad, Proven/New, clips, ads made, Footage ready | hook, music with ▶, Variations) and a footer that stays in view with
// the number of edits. Variations always start at 1; each variation is another video in the concept's set, with its own hook.
// "Use example ad song (timed cuts)" sends no song, so the video maker uses the example ad's own (an edit template's cuts are timed to it).
const prodMake = {
  open: false, ids: [], plan: null, lines: new Map(), loading: false, error: null, sending: false, audio: null, playing: null,
  menu: null, bulk: { kind: 'upload' }, writingAll: false, fontMenu: null, bulkFont: { font: 'modern', weight: 'bold', color: '#FFFFFF', size: 'normal' },
};
const PROD_MK_SPARK = '<svg class="cpd-mk-spark" viewBox="0 0 24 24" aria-hidden="true"><path d="M11 2.5l1.8 5.2 5.2 1.8-5.2 1.8L11 16.5l-1.8-5.2L4 9.5l5.2-1.8z"/><path d="M18.5 14l.9 2.6 2.6.9-2.6.9-.9 2.6-.9-2.6-2.6-.9 2.6-.9z"/></svg>';
const PROD_MK_INFO = '<svg class="cpd-mk-info" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.2"/><path d="M12 11v5.5M12 7.6v.1"/></svg>';
const PROD_MK_ACCEPT = 'audio/*,video/mp4,video/quicktime,.mp3,.m4a,.wav,.aac';
const prodMkIcon = (name) => `<svg class="ic" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
const prodMkMax = () => (prodMake.plan && prodMake.plan.max_variations) || 5;

// A song in the concept's footage folder was put there for it, so it's picked to start with (as before). v2.7.6 (WNDRR, 15 Dec 2026: "with
// the music I would prefer if by default you could upload your own music file"): else "Upload your own song", ready for a file. Until one
// is added the example ad's song is used, so nothing waits on it.
const prodMakeDefaultSong = (c) => (c.folder_songs.length ? { kind: 'folder', path: c.folder_songs[0].path } : { kind: 'upload' });
// "Upload your own song" with no file (yet, or it failed): the example ad's song is used
const prodMakeNoFile = (song) => song.kind === 'upload' && !song.path && !song.uploading;

// v2.8.8: one concept's Make Edits, its + and ⋯ Make new edits open this window for just that concept, so editing one concept has the same
// hooks, fonts, music and Variations as editing many (they opened the v2.0.7 window, without them)
function prodMakeOne(assetId) { return prodMakeEdits([assetId]); }
async function prodMakeEdits(only) {
  const wanted = Array.isArray(only) ? (r) => only.includes(r.id) : (r) => prodState.selected.has(r.id);
  const rows = prodRows().filter((r) => r.id && wanted(r) && r.canMake);
  if (!rows.length || prodState.making) return;
  Object.assign(prodMake, { open: true, ids: rows.map((r) => r.id), plan: null, lines: new Map(), loading: true, error: null, sending: false, menu: null, bulk: { kind: 'upload' }, writingAll: false, fontMenu: null, bulkFont: { font: 'modern', weight: 'bold', color: '#FFFFFF', size: 'normal' } });
  prodMakeStop();
  if (typeof openModal === 'function') openModal('cpd-make-modal');
  prodMakeRender();
  try {
    const q = new URLSearchParams({ drop_id: aibpState.dropId, product_code: aibpState.product.product_code, asset_ids: prodMake.ids.join(',') });
    const plan = await api(`/ai-cloud/make-plan?${q}`);
    if (!prodMake.open) return;
    prodMake.plan = plan;
    prodMakeLoadFonts(plan.fonts || []);
    plan.concepts.forEach((c) => {
      const r = rows.find((x) => x.id === c.asset_id);
      if (r) Object.assign(c, { row_clips: r.clips, slot: r.s }); // the count the table shows; the example ad and Proven/New
      // a new window every time: Variations back to 1
      // v2.7.8: the font its example ad was edited in (Shez: Helvetica; tall text: Anton), else Modern; bold where the font has it
      const font = c.font || { id: 'modern', weight: 'bold' };
      const look = c.look || {}; // v2.7.9: its template's colour and size, else White, M
      // color null: the example ad's own (not studied yet). Only a colour or size picked here is sent (colorPicked, sizePicked).
      prodMake.lines.set(c.asset_id, { hook: c.suggested_hook || '', from: c.suggested_hook ? 'next' : '', song: prodMakeDefaultSong(c), variations: 1, writing: false, font: font.id, weight: font.weight, color: look.color === undefined ? '#FFFFFF' : look.color, size: look.size || 'normal', format: 'auto' });
    });
  } catch (err) {
    prodMake.error = err.message;
  }
  prodMake.loading = false;
  prodMakeRender();
}

function prodMakeClose() {
  prodMakeStop();
  prodMake.open = false;
  prodMake.menu = null;
  prodMake.fontMenu = null;
  if (typeof closeModal === 'function') closeModal('cpd-make-modal');
}

// The concepts that will be made, and the ones that will be skipped (being made, or no footage now).
function prodMakeSplit(plan) {
  const concepts = (plan && plan.concepts) || [];
  return { go: concepts.filter((c) => c.status !== 'busy' && c.clips > 0), skip: concepts.filter((c) => c.status === 'busy' || !(c.clips > 0)) };
}

const prodMakeSongValue = (song) => (song.kind === 'folder' ? `folder:${song.path}` : song.kind === 'library' ? `library:${song.id}` : song.kind === 'upload' ? 'upload' : 'example');
const prodMakeSongFrom = (value, was) => (value.startsWith('folder:') ? { kind: 'folder', path: value.slice(7) }
  : value.startsWith('library:') ? { kind: 'library', id: Number(value.slice(8)) }
    : value === 'upload' ? (was && was.kind === 'upload' ? was : { kind: 'upload' }) : { kind: 'example' });
const prodMkOpt = (value) => (v, label) => `<option value="${prodAttr(v)}"${v === value ? ' selected' : ''}>${prodAttr(label)}</option>`;

// The tooltip on a concept's music menu: what the choice is
function prodMakeSongTip(c, song) {
  if (song.kind === 'folder') return 'A song in this concept\'s footage folder.';
  if (song.kind === 'upload') return song.path || song.uploading ? 'Your own song, kept in Dropbox (AI ADS BUILDER › 3. MUSIC).' : 'Choose or drop a song file. Until you add one, the example ad\'s song is used.';
  if (song.kind === 'library') { const s = c.songs.find((x) => x.id === song.id); return s ? `${s.label}. A song from WNDRR's past ads.` : ''; }
  return c.template ? 'The example ad\'s own song. The cuts are timed to it.' : `A song from this concept's example ads, else a proven${c.format_label ? ` ${c.format_label}` : ''} song. The cuts are timed to its beat.`;
}

function prodMakeSongOptions(c, line) {
  const opt = prodMkOpt(prodMakeSongValue(line.song));
  const proven = c.songs.filter((s) => s.for_format > 0);
  const rest = c.songs.filter((s) => !(s.for_format > 0));
  const songOpt = (s) => opt(`library:${s.id}`, `${s.label}${s.used_before ? ' · used for this concept before' : ''}`);
  return [
    opt('upload', prodMakeOwnLabel(line.song)),
    opt('example', 'Use example ad song (timed cuts)'),
    c.folder_songs.length ? `<optgroup label="In the footage folder">${c.folder_songs.map((f) => opt(`folder:${f.path}`, f.name)).join('')}</optgroup>` : '',
    proven.length ? `<optgroup label="Proven for ${prodAttr(c.format_label || 'this type')} (most used first)">${proven.map(songOpt).join('')}</optgroup>` : '',
    rest.length ? `<optgroup label="${proven.length ? 'Other songs from past ads' : 'Songs from past ads (most used first)'}">${rest.map(songOpt).join('')}</optgroup>` : '',
  ].join('');
}

const prodMakeOwnLabel = (song) => (song.kind === 'upload' && song.name && !song.error ? `Your song: ${song.name}` : 'Upload your own song');

// Bulk settings' music: the example ad song (each concept its own), a library song (most used overall first), or one uploaded
function prodMakeBulkOptions() {
  const b = prodMake.bulk;
  const opt = prodMkOpt(prodMakeSongValue(b));
  const first = ((prodMake.plan && prodMake.plan.concepts) || [])[0];
  const songs = first ? [...first.songs].sort((a, z) => (z.uses || 0) - (a.uses || 0) || a.id - z.id) : [];
  return [
    opt('upload', prodMakeOwnLabel(b)),
    opt('example', 'Use example ad song (timed cuts)'),
    songs.length ? `<optgroup label="Songs from past ads (most used first)">${songs.map((s) => opt(`library:${s.id}`, s.label)).join('')}</optgroup>` : '',
  ].join('');
}

// Can ▶ play this choice? (The example ad's song is added by the video maker, so there's nothing to play here.)
function prodMakePlayable(c, song) {
  if (song.kind === 'upload') return Boolean(song.url);
  return song.kind === 'folder' || song.kind === 'library';
}

// Small flags beside "On-screen hook": already on one of this concept's ads, or too long to read at a glance
function prodMakeHookFlags(c, line) {
  if (line.writing) return '<span class="cpd-mk-flag">Writing…</span>';
  const typed = line.hook.replace(/\s+/g, ' ').trim();
  if (!typed) return '';
  const same = (h) => h.replace(/\s+/g, ' ').trim().toLowerCase() === typed.toLowerCase();
  return [
    c.used_hooks.some(same) ? '<span class="cpd-mk-flag warn" title="This hook is on one of this concept\'s edits already">Used before</span>' : '',
    typed.length > 45 ? '<span class="cpd-mk-flag warn" title="Under 45 characters reads best on screen">Long</span>' : '',
    line.hook.split('\n').filter((l) => l.trim()).length > 3 ? '<span class="cpd-mk-flag warn" title="The video shows the first 3 lines">3 lines max</span>' : '',
  ].join('');
}

function prodMakeUploadRow(song, id) {
  const input = `<input id="cpd-mk-file-${id}" type="file" accept="${PROD_MK_ACCEPT}" hidden onchange="prodMakeUpload(${id}, this.files[0]); this.value = ''">`;
  if (song.uploading) return `<div class="cpd-mk-upl"><span>Uploading ${prodAttr(song.name)}…</span></div>`;
  if (song.path) return `<div class="cpd-mk-upl"><span title="${prodAttr(song.name)}">✓ ${prodAttr(song.name)}</span><label class="cpd-mk-link">Change${input}</label></div>`;
  const note = song.error ? `<span class="cpd-mk-err" title="${prodAttr(song.error)}">${prodAttr(song.error)}</span>` : `<span class="cpd-mk-upnote">or drop it here · until then, the example ad's song</span>`;
  return `<div class="cpd-mk-upl cpd-mk-drop"><label class="btn cpd-mk-upbtn">${prodMkIcon('music')}Choose song file${input}</label>${note}</div>`;
}

// ---------- v2.7.8 (WNDRR, 15 Dec 2026): the hook's font and weight, with a live preview ----------
// The fonts are the video maker's own files (public/fonts/hook, the same list as wndrr-video-worker), so the preview is the video's text.
// Preferred: the team's (Mark: "Anton or Modern usually bolded"; Shez: Helvetica). Modern is CapCut's Modern (Poppins); Helvetica is its
// free twin TeX Gyre Heros. A bold the font has no file for is thickened by the browser, as CapCut's Bold does (Anton), in both.
const prodMkFonts = () => (prodMake.plan && prodMake.plan.fonts) || [];
const prodMkFont = (id) => prodMkFonts().find((f) => f.id === id) || prodMkFonts().find((f) => f.id === 'modern') || prodMkFonts()[0] || null;
// the weight a font is drawn in: the one picked when the font has it, else the one it has
const prodMkWeightFor = (f, weight) => (f && f.weights.includes(weight) ? weight : f && f.weights.includes('bold') ? 'bold' : 'regular');
function prodMkFontStyle(id, weight) {
  const f = prodMkFont(id);
  return f ? `font-family:${prodAttr(`"Hook ${f.id}", sans-serif`)};font-weight:${f.css[prodMkWeightFor(f, weight)]}` : '';
}
// The hook as the video shows it: its own capitals and line breaks, up to 3 lines
const prodMakeHookShown = (hook) => String(hook || '').split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 3).join('\n');
const PROD_MK_PV_EMPTY = 'Your hook shows here';

// The font files, loaded once (the menu shows each font in its own typeface; the previews are drawn in them)
const prodMkLoaded = new Set();
function prodMakeLoadFonts(fonts) {
  if (typeof FontFace !== 'function' || typeof document === 'undefined' || !document.fonts) return;
  const waits = [];
  fonts.forEach((f) => f.faces.forEach((face) => {
    const key = `${f.id}/${face.file}/${face.weight}`;
    if (prodMkLoaded.has(key)) return;
    prodMkLoaded.add(key);
    const ff = new FontFace(`Hook ${f.id}`, `url(/fonts/hook/${encodeURIComponent(face.file)})`, { weight: String(face.weight), display: 'block' });
    document.fonts.add(ff);
    waits.push(ff.load().catch(() => null));
  }));
  if (waits.length) Promise.all(waits).then(() => { if (prodMake.open) prodMakeFitAll(); });
}

// Font: a list with each name in its own typeface (Preferred Fonts, then Additional Fonts). id 0 is Bulk settings'.
function prodMakeFontHtml(id, fontId, weight, tip) {
  const f = prodMkFont(fontId);
  if (!f) return '';
  const open = prodMake.fontMenu === id;
  const group = (g, title) => {
    const list = prodMkFonts().filter((x) => x.group === g);
    return list.length ? `<div class="cpd-mk-menu-head">${title}</div>${list.map((x) => `<button type="button" role="option" aria-selected="${x.id === f.id}" class="cpd-mk-menu-item cpd-mk-font-item${x.id === f.id ? ' on' : ''}" onclick="prodMakeFont(${id}, '${prodAttr(x.id)}')"><span style="${prodMkFontStyle(x.id, weight)}">${prodAttr(x.name)}</span>${x.id === f.id ? '<span class="cpd-mk-tick" aria-hidden="true">✓</span>' : ''}</button>`).join('')}` : '';
  };
  return `<div class="cpd-mk-fontbox">
        <button type="button" class="cpd-mk-fontbtn" id="cpd-mk-font-${id}" onclick="prodMakeFontMenu(${id})" aria-haspopup="listbox" aria-expanded="${open}" title="${prodAttr(tip || `${f.name}${f.credit && f.credit !== f.name ? ` (${f.credit})` : ''}`)}"><span style="${prodMkFontStyle(f.id, weight)}">${prodAttr(f.name)}</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button>
        ${open ? `<div class="cpd-mk-menu cpd-mk-fontmenu" role="listbox" aria-label="Fonts">${group('preferred', 'Preferred Fonts')}${group('additional', 'Additional Fonts')}</div>` : ''}
      </div>`;
}

// Regular / Bold. A font with one weight has only that one.
function prodMakeWeightHtml(id, fontId, weight) {
  const f = prodMkFont(fontId);
  if (!f) return '';
  const w = prodMkWeightFor(f, weight);
  const btn = (value, label) => `<button type="button" class="${w === value ? 'on' : ''}" aria-pressed="${w === value}" onclick="prodMakeWeight(${id}, '${value}')"${f.weights.includes(value) ? '' : ` disabled title="${prodAttr(f.name)} only comes in ${w === 'bold' ? 'Bold' : 'Regular'}"`}>${label}</button>`;
  return `<div class="cpd-mk-seg" role="group" aria-label="Weight">${btn('regular', 'Regular')}${btn('bold', 'Bold')}</div>`;
}

// ---------- v2.7.9 (WNDRR, 15 Dec 2026: "can add an option for colour and font size?") ----------
// Colour: swatches and any colour. Size: S / M / L / XL, the video maker's sizes (each times its text style's usual size).
const PROD_MK_LOOKS = {
  sizes: [{ id: 'small', label: 'S', name: 'Small', scale: 0.8 }, { id: 'normal', label: 'M', name: 'Medium', scale: 1 }, { id: 'large', label: 'L', name: 'Large', scale: 1.3 }, { id: 'xl', label: 'XL', name: 'Extra large', scale: 1.6 }],
  styles: { classic: { size: 0.05, outline: 0.07 }, bold: { size: 0.048, outline: 0.14 }, tall: { size: 0.062, outline: 0.09 } }, // v2.8.5: the video maker's new sizes
  colours: [{ hex: '#FFFFFF', name: 'White' }, { hex: '#000000', name: 'Black' }],
};
const prodMkLooks = () => (prodMake.plan && prodMake.plan.looks) || PROD_MK_LOOKS;
const prodMkHex = (v) => (/^#[0-9A-F]{6}$/i.test(String(v || '')) ? String(v).toUpperCase() : '#FFFFFF');

function prodMakeColourHtml(id, colour) {
  const hex = colour ? prodMkHex(colour) : null; // null: the example ad's own colour, none ticked
  const list = prodMkLooks().colours;
  const custom = Boolean(hex) && !list.some((c) => c.hex === hex);
  const swatch = (c) => `<button type="button" role="radio" aria-checked="${c.hex === hex}" class="cpd-mk-swatch${c.hex === hex ? ' on' : ''}" style="--sw:${c.hex}" title="${prodAttr(c.name)}" aria-label="${prodAttr(c.name)}" onclick="prodMakeColour(${id}, '${c.hex}')"></button>`;
  return `<div class="cpd-mk-swatches" role="radiogroup" aria-label="Text colour">${list.map(swatch).join('')}<label class="cpd-mk-swatch cpd-mk-swatch-pick${custom ? ' on' : ''}"${custom ? ` style="--sw:${hex}"` : ''} title="${custom ? `Your colour: ${hex}` : 'Any colour'}"><input type="color" value="${(hex || '#FFFFFF').toLowerCase()}" aria-label="Any colour" oninput="prodMakeColour(${id}, this.value, true)" onchange="prodMakeColour(${id}, this.value)"></label></div>`;
}

function prodMakeSizeHtml(id, size) {
  const sizes = prodMkLooks().sizes;
  const on = sizes.some((z) => z.id === size) ? size : 'normal';
  return `<div class="cpd-mk-seg cpd-mk-size" role="group" aria-label="Text size">${sizes.map((z) => `<button type="button" class="${z.id === on ? 'on' : ''}" aria-pressed="${z.id === on}" title="${prodAttr(z.name)}" onclick="prodMakeSize(${id}, '${z.id}')">${z.label}</button>`).join('')}</div>`;
}

// The preview's look: the colour and the video's black outline (its text style's thickness); the size relative to the video's, so
// L is bigger than M as on the video (a long hook is still made smaller to fit).
function prodMkPreviewStyle(c, line) {
  const looks = prodMkLooks();
  const st = looks.styles[(c && c.look && c.look.style) || 'classic'] || looks.styles.classic;
  const z = looks.sizes.find((x) => x.id === line.size) || looks.sizes.find((x) => x.id === 'normal') || { scale: 1 };
  const px = Math.round(24 * (st.size / 0.05) * z.scale); // classic at M is 24px; v2.8.5: 0.05 is classic's size now (was 0.045)
  const hex = prodMkHex(line.color);
  const dark = prodMkDark(hex); // a white outline on very dark text, as on the video
  return { css: `${prodMkFontStyle(line.font, line.weight)};color:${hex};-webkit-text-stroke:${st.outline}em ${dark ? 'rgba(255,255,255,.9)' : 'rgba(0,0,0,.9)'}${dark ? ';text-shadow:0 .04em .2em rgba(255,255,255,.25)' : ''}`, px };
}
// The video maker's rule (src/Variation.tsx isDarkText)
function prodMkDark(hex) {
  const lin = (i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin(1) + 0.7152 * lin(3) + 0.0722 * lin(5) < 0.15;
}

// The live preview: the hook in its font, weight, colour and size, on light grey, shrunk to fit if it's long
function prodMakePreviewHtml(id, line, c) {
  const text = prodMakeHookShown(line.hook);
  const look = prodMkPreviewStyle(c, line);
  return `<div class="cpd-mk-pv">
      <div class="cpd-mk-lab"><span class="cpd-mk-pv-label">Preview</span></div>
      <div class="cpd-mk-pv-box" title="The hook as it will look on the video, in the font, weight, colour and size picked"><div class="cpd-mk-pv-text${text ? '' : ' empty'}" id="cpd-mk-pv-${id}" data-size="${look.px}" style="${look.css}">${prodAttr(text || PROD_MK_PV_EMPTY)}</div></div>
    </div>`;
}
// Largest size the whole hook fits at (long hooks get smaller, never cut off)
function prodMakeFit(el) {
  const box = el && el.parentElement;
  if (!box || !box.clientHeight) return;
  const cs = typeof getComputedStyle === 'function' ? getComputedStyle(box) : null;
  const room = box.clientHeight - (cs ? parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) : 24);
  let size = el.classList.contains('empty') ? 17 : Number(el.dataset && el.dataset.size) || 24; // the grey "Your hook shows here" stays small
  el.style.fontSize = `${size}px`;
  while (size > 10 && (el.scrollHeight > room || el.scrollWidth > el.clientWidth + 1)) {
    size -= 1;
    el.style.fontSize = `${size}px`;
  }
}
function prodMakeFitAll() {
  if (typeof document === 'undefined') return;
  document.querySelectorAll('#cpd-make-body .cpd-mk-pv-text').forEach(prodMakeFit);
}

function prodMakeFontMenu(id) {
  prodMake.fontMenu = prodMake.fontMenu === id ? null : id;
  prodMake.menu = null;
  prodMakeRender();
}
const prodMakeFontTarget = (id) => (id ? prodMake.lines.get(id) : prodMake.bulkFont);
function prodMakeFont(id, fontId) {
  const target = prodMakeFontTarget(id);
  const f = prodMkFonts().find((x) => x.id === fontId);
  if (!target || !f) return;
  target.font = f.id;
  target.weight = prodMkWeightFor(f, target.weight); // Bold stays Bold where the new font has it
  prodMake.fontMenu = null;
  prodMakeRender();
  const btn = typeof document !== 'undefined' && document.getElementById(`cpd-mk-font-${id}`);
  if (btn) btn.focus();
}
// v2.7.9: the colour (live: while dragging in the colour picker, just the preview) and the size
function prodMakeColour(id, value, live) {
  const target = prodMakeFontTarget(id);
  if (!target || !/^#[0-9A-F]{6}$/i.test(String(value || ''))) return;
  target.color = String(value).toUpperCase();
  if (id) target.colorPicked = true; // v2.7.9: sent only once picked
  if (live) {
    const pv = id && typeof document !== 'undefined' && document.getElementById(`cpd-mk-pv-${id}`);
    if (pv) {
      const c = prodMakeConcept(id);
      const look = prodMkPreviewStyle(c, target);
      pv.setAttribute('style', look.css);
      prodMakeFit(pv);
    }
    return;
  }
  prodMakeRender();
}
function prodMakeSize(id, size) {
  const target = prodMakeFontTarget(id);
  if (!target || !prodMkLooks().sizes.some((z) => z.id === size)) return;
  target.size = size;
  if (id) target.sizePicked = true;
  prodMakeRender();
}
function prodMakeWeight(id, weight) {
  const target = prodMakeFontTarget(id);
  const f = target && prodMkFont(target.font);
  if (!f || !f.weights.includes(weight)) return;
  target.weight = weight;
  prodMakeRender();
}

function prodMakeCardHtml(c, line) {
  const id = c.asset_id;
  const s = c.slot || {};
  const thumb = s.reference_link && typeof dropReferenceHtml === 'function' ? dropReferenceHtml(s) : `<span class="cpd-mk-nothumb" title="No example ad yet">${prodMkIcon('film')}</span>`;
  const source = s.source === 'proven' ? '<span class="cpd-mk-src proven">Proven</span>' : s.source ? '<span class="cpd-mk-src">New</span>' : '';
  const clips = c.row_clips != null ? c.row_clips : c.clips;
  const used = new Set(c.used_hooks.map((h) => h.toLowerCase()));
  const song = line.song;
  const playing = prodMake.playing === id;
  // v2.7.7: the ▾ list has the Concept Dev hooks and the hooks of the concept's best-selling past ads (with their sales)
  const proven = c.proven_hooks || [];
  const listed = c.hooks.length || proven.length;
  const usedFlag = (h) => (used.has(h.toLowerCase()) ? '<span class="cpd-mk-flag warn">Used before</span>' : '');
  const menu = prodMake.menu === id && listed
    ? `<div class="cpd-mk-menu" role="listbox" aria-label="Hooks to pick from">${[
      c.hooks.length ? `${proven.length ? '<div class="cpd-mk-menu-head">Concept Dev hooks</div>' : ''}${c.hooks.map((h, i) => `<button type="button" role="option" class="cpd-mk-menu-item" onclick="prodMakeUseHook(${id}, ${i})"><span>${prodAttr(h)}</span>${usedFlag(h)}</button>`).join('')}` : '',
      proven.length ? `<div class="cpd-mk-menu-head">Best-selling ${prodAttr(c.proven_label || c.concept_name)} hooks from past ads</div>${proven.map((p, i) => `<button type="button" role="option" class="cpd-mk-menu-item" onclick="prodMakeUseProven(${id}, ${i})" title="${prodAttr(`${prodPlural(p.sales, 'sale')}${p.roas ? `, ${p.roas}x return` : ''}${p.ads > 1 ? ` over ${p.ads} ads` : ''}`)}"><span>${prodAttr(p.hook)}</span>${usedFlag(p.hook) || `<span class="cpd-mk-sales">${prodPlural(p.sales, 'sale')}</span>`}</button>`).join('')}` : '',
    ].join('')}</div>`
    : '';
  // an edit template's cuts are timed to its example ad's song; another song may not fit them
  const songFlag = c.template && song.kind !== 'example' && !prodMakeNoFile(song)
    ? `<span class="cpd-mk-flag warn" title="${prodAttr(c.concept_name)} is edited like its example ad, and the cuts are timed to that ad's song. Another song may not line up as well.">⚠ Cuts may not match</span>`
    : '';
  const counts = Array.from({ length: prodMkMax() }, (_, i) => i + 1);
  return `<div class="cpd-mk-card" data-asset="${id}" ondragover="prodMakeDragOver(event)" ondragleave="prodMakeDragLeave(event)" ondrop="prodMakeDrop(event, ${id})">
    <div class="cpd-mk-left">
      <div class="cpd-mk-thumb">${thumb}</div>
      <div class="cpd-mk-about">
        <div class="cpd-mk-name"><b title="${prodAttr(c.concept_name)}">${prodAttr(c.concept_name)}</b>${source}</div>
        <span class="cpd-mk-fact">${prodMkIcon('film')}${prodPlural(clips, 'clip')} found</span>
        <span class="cpd-mk-fact">${prodMkIcon('layers')}${c.ads ? prodPlural(c.ads, 'existing edit') : 'No edits yet'}</span>
        <span class="cpd-mk-ready">${prodMkIcon('check-circle')}Footage ready</span>
      </div>
    </div>
    <div class="cpd-mk-mid">
      ${prodMakeFormatHtml(c, line)}
      <div class="cpd-mk-lab cpd-mk-wide"><label for="cpd-mk-hook-${id}">On-screen hook</label><span class="cpd-mk-flags" id="cpd-mk-flags-${id}">${prodMakeHookFlags(c, line)}</span></div>
      <div class="cpd-mk-hookbox${listed ? ' has-list' : ''}">
        <textarea id="cpd-mk-hook-${id}" rows="${prodMakeRows(line.hook)}" maxlength="150" placeholder="Enter a hook or leave blank to auto-generate" title="Press Return for a new line on the video" oninput="prodMakeTyped(${id}, this.value, this)"${line.writing ? ' disabled' : ''}>${prodAttr(line.hook)}</textarea>
        ${listed ? `<button type="button" class="cpd-mk-list-btn" onclick="prodMakeHookMenu(${id})" title="${proven.length ? 'Pick a hook: this concept\'s best-selling past hooks' : 'Pick one of this concept\'s Concept Dev hooks'}${proven.length && c.hooks.length ? ' and its Concept Dev hooks' : ''}" aria-label="Hooks to pick from" aria-expanded="${prodMake.menu === id}"${line.writing ? ' disabled' : ''}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button>` : ''}
        ${menu}
      </div>
      <button type="button" class="btn cpd-mk-gen" onclick="prodMakeWrite(${id})" title="Claude writes a new hook for this concept"${line.writing ? ' disabled' : ''}>${PROD_MK_SPARK}${line.writing ? 'Writing…' : 'Generate'}</button>
      <div class="cpd-mk-lab cpd-mk-gap"><label for="cpd-mk-font-${id}"${c.font && c.font.why ? ` title="${prodAttr(`Starts on ${c.font.why}`)}"` : ''}>Font</label></div>
      <div class="cpd-mk-lab cpd-mk-gap"><span class="cpd-mk-lab-text">Weight</span></div>
      ${prodMakeFontHtml(id, line.font, line.weight)}
      ${prodMakeWeightHtml(id, line.font, line.weight)}
      <div class="cpd-mk-lab cpd-mk-gap"><span class="cpd-mk-lab-text"${line.color ? '' : ' title="The video maker reads the example ad\'s text colour when it makes the edit. Pick one to change it."'}>Colour${line.color ? '' : ' <span class="cpd-mk-from">· example ad\'s</span>'}</span></div>
      <div class="cpd-mk-lab cpd-mk-gap"><span class="cpd-mk-lab-text">Size</span></div>
      ${prodMakeColourHtml(id, line.color)}
      ${prodMakeSizeHtml(id, line.size)}
      <div class="cpd-mk-lab cpd-mk-gap"><label for="cpd-mk-song-${id}">Music</label>${songFlag}</div>
      <div class="cpd-mk-lab cpd-mk-gap"><label for="cpd-mk-var-${id}" title="How many different edits to make of this concept. Each one gets its own hook.">Variations</label></div>
      <div class="cpd-mk-songbox">
        <select id="cpd-mk-song-${id}" title="${prodAttr(prodMakeSongTip(c, song))}" onchange="prodMakeSong(${id}, this.value)">${prodMakeSongOptions(c, line)}</select>
        <button type="button" class="cpd-mk-play${playing ? ' on' : ''}" onclick="prodMakePlay(${id})"${prodMakePlayable(c, song) ? ` title="${playing ? 'Stop' : 'Listen'}"` : ` disabled title="${song.kind === 'upload' ? 'Add a song file to listen to it' : 'The video maker adds this song when it makes the edit'}"`} aria-label="${playing ? 'Stop' : 'Play'}">${playing ? '■' : '▶'}</button>
      </div>
      <select id="cpd-mk-var-${id}" class="cpd-mk-var" onchange="prodMakeVariations(${id}, this.value)">${counts.map((n) => `<option value="${n}"${n === line.variations ? ' selected' : ''}>${n}</option>`).join('')}</select>
      ${song.kind === 'upload' ? prodMakeUploadRow(song, id) : ''}
    </div>
    ${prodMakePreviewHtml(id, line, c)}
  </div>`;
}
// v3.0.3 (WNDRR, 21 Dec 2026: "maybe when you make the concrete drop ad (click Make edits) you have to choose between the 2 versions? Like
// it's a button"): Concrete Drop's two versions. Auto (to start with): the video maker looks at the footage and follows the version it
// was filmed in. Drop or Zoom: that version, without checking. Only on a concept with both (c.formats from make-plan).
// v3.0.4 ("Can we make the version option a bit clearer and noticeable?"): a row of three tiles across the top of the card, each with its
// full name, what it looks like and an icon; the one picked is purple.
const PROD_MK_VICON = {
  auto: PROD_MK_SPARK,
  drop: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v11"/><path d="M7.5 9.5L12 14l4.5-4.5"/><path d="M4 20h16"/></svg>',
  zoom: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L20.5 20.5"/><path d="M10.5 7.8v5.4M7.8 10.5h5.4"/></svg>',
};
const PROD_MK_FORMATS = [
  ['auto', 'Auto', () => 'Picks from the footage', (usual) => `The video maker looks at the footage and follows the version it was filmed in. For this product that's usually ${usual}.`],
  ['drop', 'Concrete Drop', () => 'Each colour dropped onto the concrete', () => 'Concrete Drop: each colour is dropped onto the concrete, then close-ups of the details. Made this way without checking the footage.'],
  ['zoom', 'Concrete Zoom', () => 'Laid flat, the camera zooms in', () => "Concrete Zoom: no drop. It's already laid flat, and the camera pushes in to the details and back out. Made this way without checking the footage."],
];
function prodMakeFormatHtml(c, line) {
  if (!c.formats) return '';
  const on = PROD_MK_FORMATS.some(([k]) => k === line.format) ? line.format : 'auto';
  const usual = c.formats.usual === 'Concrete Zoom' ? 'Concrete Zoom' : 'Concrete Drop';
  return `<div class="cpd-mk-wide cpd-mk-version">
      <div class="cpd-mk-version-head"><span class="cpd-mk-lab-text">Version</span><span class="cpd-mk-version-hint">How was it filmed? Auto usually picks ${usual} for this product.</span></div>
      <div class="cpd-mk-vopts" role="radiogroup" aria-label="Concrete Drop version">${PROD_MK_FORMATS.map(([k, name, what, tip]) => `<button type="button" role="radio" aria-checked="${k === on}" class="cpd-mk-vopt${k === on ? ' on' : ''}" title="${prodAttr(tip(usual))}" onclick="prodMakeFormat(${c.asset_id}, '${k}')"><span class="cpd-mk-vopt-ic">${PROD_MK_VICON[k]}</span><span class="cpd-mk-vopt-text"><b>${name}</b><small>${prodAttr(what(usual))}</small></span></button>`).join('')}</div>
    </div>`;
}
function prodMakeFormat(id, format) {
  const line = prodMake.lines.get(id);
  if (!line || !PROD_MK_FORMATS.some(([k]) => k === format)) return;
  line.format = format;
  prodMakeRender();
}

// The hook box grows with the lines typed (up to 3)
const prodMakeRows = (hook) => Math.min(3, Math.max(1, String(hook || '').split('\n').length));

function prodMakeBulkHtml() {
  const b = prodMake.bulk;
  const bf = prodMake.bulkFont;
  return `<div class="cpd-mk-bulk-title"><b>Bulk settings</b><span>Apply to all selected concepts</span></div>
    <div class="cpd-mk-bulk-grid">
      <div class="cpd-mk-bulk-field"><label for="cpd-mk-font-0">Font</label>${prodMakeFontHtml(0, bf.font, bf.weight)}</div>
      <div class="cpd-mk-bulk-field"><span class="cpd-mk-lab-text">Weight</span>${prodMakeWeightHtml(0, bf.font, bf.weight)}</div>
      <div class="cpd-mk-bulk-field"><span class="cpd-mk-lab-text">Size</span>${prodMakeSizeHtml(0, bf.size)}</div>
      <div class="cpd-mk-bulk-field"><span class="cpd-mk-lab-text">Colour</span>${prodMakeColourHtml(0, bf.color)}</div>
      <div class="cpd-mk-bulk-music" ondragover="prodMakeDragOver(event)" ondragleave="prodMakeDragLeave(event)" ondrop="prodMakeDrop(event, 0)">
        <label for="cpd-mk-bulk-song">Music</label>
        <div class="cpd-mk-bulk-row">
          <select id="cpd-mk-bulk-song" title="Upload one song for every concept, or use each concept's own example ad song" onchange="prodMakeBulkSong(this.value)">${prodMakeBulkOptions()}</select>
        </div>
        ${b.kind === 'upload' ? prodMakeUploadRow(b, 0) : ''}
      </div>
    </div>
    <div class="cpd-mk-bulk-actions">
    <button type="button" class="btn cpd-mk-apply" onclick="prodMakeApplyAll()" title="The font, weight, size, colour and music above for every concept. Each can still be changed after.">Apply to all</button>
    <button type="button" class="btn cpd-mk-genall" onclick="prodMakeWriteAll()" title="Claude writes a new hook for each concept"${prodMake.writingAll || prodMake.sending ? ' disabled' : ''}>${PROD_MK_SPARK}${prodMake.writingAll ? 'Generating…' : 'Generate all hooks'}</button>
    </div>`;
}

// The edits asked for: each concept's variations added up
const prodMakeEditCount = (go) => go.reduce((n, c) => n + (((prodMake.lines.get(c.asset_id) || {}).variations) || 1), 0);

function prodMakeFootHtml(go) {
  const edits = prodMakeEditCount(go);
  const waiting = go.some((c) => { const l = prodMake.lines.get(c.asset_id); return l && (l.writing || (l.song.kind === 'upload' && l.song.uploading)); });
  const off = !go.length || waiting || prodMake.sending;
  return `<p class="cpd-mk-foot-note">${PROD_MK_INFO}<span>Existing edits will be kept. New edits run in the background and you can leave this page.</span></p>
    ${go.length ? `<div class="cpd-mk-total"><b>${prodPlural(edits, 'new edit')}</b><span>Across ${prodPlural(go.length, 'concept')}</span></div>` : ''}
    <button type="button" class="btn cpd-mk-cancel" onclick="prodMakeClose()"${prodMake.sending ? ' disabled' : ''}>Cancel</button>
    <button type="button" class="btn btn-primary cpd-mk-go" id="cpd-mk-go" onclick="prodMakeGo()"${off ? ' disabled' : ''}${waiting && !prodMake.sending ? ' title="Waiting for a hook or a song upload to finish"' : ''}>${PROD_MK_SPARK}${prodMake.sending ? 'Queuing…' : `Make ${edits} Edit${edits === 1 ? '' : 's'}`}</button>`;
}

function prodMakeRender() {
  const body = document.getElementById('cpd-make-body');
  if (!body) return;
  const bulk = document.getElementById('cpd-make-bulk');
  const foot = document.getElementById('cpd-make-foot');
  const count = document.getElementById('cpd-make-count');
  const product = document.getElementById('cpd-make-product');
  // whatever had the keyboard keeps it through the redraw (typing in one box while Claude writes another's hook)
  const active = document.activeElement;
  const keep = active && active.id && active.closest && active.closest('#cpd-make-modal') ? { id: active.id, start: active.selectionStart, end: active.selectionEnd } : null;
  const p = typeof aibpState !== 'undefined' && aibpState.product;
  if (product) product.textContent = p ? (p.product_name || p.product_code || '') : '';
  const { go, skip } = prodMakeSplit(prodMake.plan);
  const ready = !prodMake.loading && !prodMake.error;
  if (count) { count.hidden = !ready; count.textContent = prodPlural(go.length, 'concept'); }
  // v2.8.8: Bulk settings only with two or more concepts (one concept's own card has it all)
  if (bulk) { bulk.hidden = !ready || go.length < 2; bulk.innerHTML = ready && go.length > 1 ? prodMakeBulkHtml() : ''; }
  if (prodMake.loading) body.innerHTML = '<p class="cpd-mk-note">Looking in Dropbox and Concept Dev…</p>';
  else if (prodMake.error) body.innerHTML = `<p class="cpd-mk-err">${prodAttr(prodMake.error)}</p>`;
  else {
    const why = (c) => (c.status === 'busy' ? 'already being made' : 'no footage in Dropbox now');
    body.innerHTML = go.map((c) => prodMakeCardHtml(c, prodMake.lines.get(c.asset_id))).join('')
      + (skip.length ? `<p class="cpd-mk-note">Skipped: ${skip.map((c) => `${prodAttr(c.concept_name)} (${why(c)})`).join(', ')}.</p>` : '');
    if (typeof exFillAdCovers === 'function') exFillAdCovers(body); // an example that's a Meta ad shows the ad's cover
  }
  if (foot) foot.innerHTML = prodMakeFootHtml(ready ? go : []);
  if (ready) prodMakeFitAll();
  if (keep) {
    const el = document.getElementById(keep.id);
    if (el && !el.disabled && el !== document.activeElement) {
      el.focus();
      if (keep.start != null) { try { el.setSelectionRange(keep.start, keep.end); } catch (e) { /* not a text box */ } }
    }
  }
}

const prodMakeConcept = (id) => ((prodMake.plan && prodMake.plan.concepts) || []).find((c) => c.asset_id === id);

function prodMakeTyped(id, value, box) {
  const line = prodMake.lines.get(id);
  if (!line) return;
  line.hook = value;
  line.from = 'typed';
  const flags = document.getElementById(`cpd-mk-flags-${id}`);
  if (flags) flags.innerHTML = prodMakeHookFlags(prodMakeConcept(id), line); // just the flags, so typing keeps its place
  if (box) box.rows = prodMakeRows(value);
  // v2.7.8: the preview follows each key
  const pv = document.getElementById(`cpd-mk-pv-${id}`);
  if (pv) {
    const text = prodMakeHookShown(value);
    pv.textContent = text || PROD_MK_PV_EMPTY;
    pv.classList.toggle('empty', !text);
    prodMakeFit(pv);
  }
}

// ▾ in the hook box: the concept's Concept Dev hooks to pick from (closed by a click anywhere else in the window, or Escape)
function prodMakeHookMenu(id) {
  prodMake.menu = prodMake.menu === id ? null : id;
  prodMake.fontMenu = null;
  prodMakeRender();
}
function prodMakeOutside(e) {
  if (prodMake.menu == null && prodMake.fontMenu == null) return;
  // the path as it was clicked: the ▾ that opened the list has been redrawn by now
  const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
  const inside = (cls) => path.some((el) => el && el.classList && el.classList.contains(cls));
  let changed = false;
  if (prodMake.menu != null && !inside('cpd-mk-hookbox')) { prodMake.menu = null; changed = true; }
  if (prodMake.fontMenu != null && !inside('cpd-mk-fontbox')) { prodMake.fontMenu = null; changed = true; } // v2.7.8: the font list
  if (changed) prodMakeRender();
}
function prodMakeUseHook(id, i) {
  const c = prodMakeConcept(id);
  const line = prodMake.lines.get(id);
  if (!c || !line || !c.hooks[i]) return;
  line.hook = c.hooks[i];
  line.from = 'dev';
  prodMake.menu = null;
  prodMakeRender();
}

// v2.7.7: a best-selling past hook picked from the list: the person's own choice, like a Concept Dev hook
function prodMakeUseProven(id, i) {
  const c = prodMakeConcept(id);
  const line = prodMake.lines.get(id);
  const p = c && (c.proven_hooks || [])[i];
  if (!p || !line) return;
  line.hook = p.hook;
  line.from = 'dev';
  prodMake.menu = null;
  prodMakeRender();
}

// Generate: Claude writes one hook (the app's own Claude connection), unlike the ones used already and the others in the window.
// Returns the problem, or null.
async function prodMakeWriteOne(id, line) {
  line.writing = true;
  try {
    const avoid = [...prodMake.lines.entries()].filter(([k]) => k !== id).map(([, l]) => l.hook).filter(Boolean);
    const out = await api('/ai-cloud/write-hook', {
      method: 'POST',
      body: JSON.stringify({ drop_id: aibpState.dropId, product_code: aibpState.product.product_code, asset_id: id, current: line.hook, avoid }),
    });
    line.hook = out.hook;
    line.from = 'claude';
    return null;
  } catch (err) {
    return err.message;
  } finally {
    line.writing = false;
  }
}
async function prodMakeWrite(id) {
  const line = prodMake.lines.get(id);
  if (!line || line.writing) return;
  line.writing = true;
  prodMakeRender();
  const problem = await prodMakeWriteOne(id, line);
  if (problem) toast(problem, true);
  if (prodMake.open && prodMake.lines.get(id) === line) prodMakeRender();
}

const prodMakeNames = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

// Generate all hooks: one for each concept, three at a time. A hook someone typed or picked is replaced only if they say so.
async function prodMakeWriteAll() {
  if (prodMake.writingAll || prodMake.sending) return;
  const lines = prodMake.lines;
  let targets = prodMakeSplit(prodMake.plan).go.filter((c) => lines.get(c.asset_id) && !lines.get(c.asset_id).writing);
  const own = targets.filter((c) => { const l = lines.get(c.asset_id); return l.hook.trim() && (l.from === 'typed' || l.from === 'dev'); });
  if (own.length) {
    const it = own.length === 1 ? 'it' : 'them';
    const replace = await confirmDialog(`You entered the hook for ${prodMakeNames(own.map((c) => c.concept_name))}. Replace ${it} with a generated one too?`, { okLabel: `Replace ${it}`, cancelLabel: `Keep ${it}` });
    if (!prodMake.open || prodMake.lines !== lines) return;
    if (!replace) targets = targets.filter((c) => !own.includes(c));
  }
  if (!targets.length) return;
  prodMake.writingAll = true;
  targets.forEach((c) => { lines.get(c.asset_id).writing = true; });
  prodMakeRender();
  const queue = [...targets];
  const problems = [];
  const next = async () => {
    while (queue.length && prodMake.open && prodMake.lines === lines) {
      const c = queue.shift();
      const problem = await prodMakeWriteOne(c.asset_id, lines.get(c.asset_id));
      if (problem) problems.push(problem);
      if (prodMake.open && prodMake.lines === lines) prodMakeRender();
    }
  };
  // v2.7.6: one at a time, so each new hook sees the ones just written for the other concepts and takes a different angle (three at once
  // all came back "black or white? 👀")
  await next();
  queue.forEach((c) => { lines.get(c.asset_id).writing = false; }); // the window closed first
  if (prodMake.lines !== lines) return;
  prodMake.writingAll = false;
  if (problems.length) toast(`${problems.length === targets.length ? "Couldn't write the hooks" : `Couldn't write ${prodPlural(problems.length, 'hook')}`}: ${problems[0]}`, true);
  if (prodMake.open) prodMakeRender();
}

// a file chooser opened from a menu choice ("Upload a song…")
function prodMakePick(id) {
  const input = document.getElementById(`cpd-mk-file-${id}`);
  if (input) input.click();
}

function prodMakeSong(id, value) {
  const line = prodMake.lines.get(id);
  if (!line) return;
  if (prodMake.playing === id) prodMakeStop();
  line.song = prodMakeSongFrom(value, line.song);
  prodMakeRender();
  if (value === 'upload' && !line.song.path && !line.song.uploading) prodMakePick(id);
}

function prodMakeVariations(id, value) {
  const line = prodMake.lines.get(id);
  const n = Number(value);
  if (!line || !Number.isInteger(n) || n < 1 || n > prodMkMax()) return;
  line.variations = n;
  prodMakeRender();
}

function prodMakeBulkSong(value) {
  prodMake.bulk = prodMakeSongFrom(value, prodMake.bulk);
  prodMakeRender();
  if (value === 'upload' && !prodMake.bulk.path && !prodMake.bulk.uploading) prodMakePick(0);
}

// Apply to all: the bulk font, weight, size, colour and song for every concept (the example ad song is each concept's own). Each can still be changed
// after. v2.7.8: "Upload your own song" with no file yet: the font and weight go on, and each concept keeps its music.
function prodMakeApplyAll() {
  const b = prodMake.bulk;
  const f = prodMkFont(prodMake.bulkFont.font);
  const songReady = !(b.kind === 'upload' && !b.path);
  prodMakeStop();
  prodMakeSplit(prodMake.plan).go.forEach((c) => {
    const l = prodMake.lines.get(c.asset_id);
    if (!l) return;
    if (f) { l.font = f.id; l.weight = prodMkWeightFor(f, prodMake.bulkFont.weight); }
    l.color = prodMkHex(prodMake.bulkFont.color); // v2.7.9
    l.size = prodMake.bulkFont.size || 'normal';
    l.colorPicked = true;
    l.sizePicked = true;
    if (songReady) l.song = b.kind === 'upload' ? { kind: 'upload', path: b.path, name: b.name, url: b.url } : b.kind === 'library' ? { kind: 'library', id: b.id } : { kind: 'example' };
  });
  prodMake.fontMenu = null;
  prodMakeRender();
  if (!songReady) toast(b.uploading ? 'Text look applied to all. The song is still uploading: press Apply to all again when it\'s done.' : 'Text look applied to all. Choose a song file to apply the music too.');
}

// A song of their own, saved in Dropbox's songs folder. id 0 is Bulk settings' song.
function prodMakeUpload(id, file) {
  const line = id ? prodMake.lines.get(id) : null;
  if (!file || (id && !line)) return;
  const maxMb = (prodMake.plan && prodMake.plan.max_upload_mb) || 60;
  if (id && prodMake.playing === id) prodMakeStop();
  const song = { kind: 'upload', name: file.name, uploading: true, url: URL.createObjectURL(file) };
  if (line) line.song = song; else prodMake.bulk = song;
  if (file.size > maxMb * 1024 * 1024) {
    Object.assign(song, { uploading: false, error: `${file.name} is over ${maxMb} MB.` });
    prodMakeRender();
    return;
  }
  prodMakeRender();
  fetch(`/api/ai-cloud/music?file_name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file, headers: { 'Content-Type': file.type || 'application/octet-stream' }, credentials: 'same-origin' })
    .then(async (res) => {
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `Upload failed (${res.status})`);
      Object.assign(song, { uploading: false, path: body.path });
    })
    .catch((err) => Object.assign(song, { uploading: false, error: err.message }))
    .finally(() => { if (prodMake.open) prodMakeRender(); });
}

// A song file dropped on a concept's card (id) or on Bulk settings (0): uploaded as that concept's (or the bulk) song. A file dropped
// anywhere else in the window is ignored (the browser would open it and leave the page).
const prodMakeHasFile = (e) => Array.from((e.dataTransfer && e.dataTransfer.types) || []).includes('Files');
function prodMakeDragOver(e) {
  if (!prodMakeHasFile(e) || prodMake.sending) return;
  e.preventDefault();
  e.currentTarget.classList.add('cpd-mk-over');
}
function prodMakeDragLeave(e) {
  if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.classList.remove('cpd-mk-over');
}
function prodMakeDrop(e, id) {
  if (!prodMakeHasFile(e)) return;
  e.preventDefault();
  e.stopPropagation();
  e.currentTarget.classList.remove('cpd-mk-over');
  const file = e.dataTransfer.files && e.dataTransfer.files[0];
  if (!file || prodMake.sending || (id && !prodMake.lines.get(id))) return;
  prodMakeUpload(id, file);
}
function prodMakeNoDrop(e) {
  if (prodMakeHasFile(e)) e.preventDefault();
}

// ▶ one song at a time
function prodMakeSrc(c, song) {
  if (song.kind === 'library') return `/api/ai-cloud/library-song/${song.id}`;
  if (song.kind === 'upload') return song.url || null;
  if (song.kind === 'folder') return `/api/ai-cloud/song-preview?path=${encodeURIComponent(song.path)}`;
  return null;
}
function prodMakePlay(id) {
  const c = prodMakeConcept(id);
  const line = prodMake.lines.get(id);
  if (!c || !line) return;
  if (prodMake.playing === id) { prodMakeStop(); prodMakeRender(); return; }
  prodMakeStop();
  const src = prodMakeSrc(c, line.song);
  if (!src) return;
  const audio = new Audio(src);
  prodMake.audio = audio;
  prodMake.playing = id;
  audio.addEventListener('ended', () => { if (prodMake.audio === audio) { prodMakeStop(); prodMakeRender(); } });
  audio.play().catch(() => { if (prodMake.audio === audio) { prodMakeStop(); toast("That song couldn't be played here.", true); prodMakeRender(); } });
  prodMakeRender();
}
function prodMakeStop() {
  if (prodMake.audio) { try { prodMake.audio.pause(); } catch (e) { /* already stopped */ } }
  prodMake.audio = null;
  prodMake.playing = null;
}

// What's sent for each concept: { asset_id: { hook, song, variations } }; the server checks every song against what it found for that concept.
function prodMakeChoices() {
  const out = {};
  prodMake.lines.forEach((line, id) => {
    const s = line.song;
    const song = s.kind === 'folder' ? { kind: 'folder', path: s.path } : s.kind === 'library' ? { kind: 'library', id: s.id } : s.kind === 'upload' && s.path ? { kind: 'upload', path: s.path } : { kind: 'example' };
    out[id] = { hook: prodMakeHookShown(line.hook), song, variations: line.variations || 1, font: line.font, weight: line.weight }; // v2.7.8
    // v2.7.9: a colour or size picked here; else none, and the video maker uses the template's or its own as before
    if (line.colorPicked && line.color) out[id].color = prodMkHex(line.color);
    if (line.sizePicked) out[id].size = line.size || 'normal';
    if (line.format === 'drop' || line.format === 'zoom') out[id].format = line.format; // v3.0.3: Concrete Drop's version, when picked
  });
  return out;
}

// One press: the button is off from the click until the server answers (and the server adds one set per concept, under a lock).
async function prodMakeGo() {
  const { go } = prodMakeSplit(prodMake.plan);
  if (!go.length || prodMake.sending || prodState.making) return;
  prodMake.sending = true;
  prodState.making = true;
  prodMake.menu = null;
  prodMakeStop();
  prodMakeRender();
  prodFillRows();
  try {
    const out = await api('/ai-cloud/product-make', {
      method: 'POST',
      body: JSON.stringify({ drop_id: aibpState.dropId, product_code: aibpState.product.product_code, asset_ids: go.map((c) => c.asset_id), choices: prodMakeChoices() }),
    });
    const why = { busy: 'already being made', no_footage: 'no footage in Dropbox', not_on_list: 'not on this list any more' };
    const skipped = out.skipped.map((x) => `${x.concept_name || 'A concept'}: ${x.error || why[x.status] || x.status}`);
    const edits = out.made.reduce((n, m) => n + (m.videos || 1), 0);
    toast(`${out.made.length ? `${prodPlural(edits, 'edit')} queued for ${prodPlural(out.made.length, 'concept')}.` : 'Nothing was queued.'}${skipped.length ? ` Skipped ${skipped.join('; ')}.` : ''}`, !out.made.length);
    out.made.forEach((m) => prodState.selected.delete(m.asset_id));
    prodMakeClose();
  } catch (err) {
    toast(err.message, true); // the window stays open, so the choice can be changed
  }
  prodMake.sending = false;
  prodState.making = false;
  if (prodMake.open) prodMakeRender();
  await loadProductAiAds(aibpState.dropId, aibpState.product);
}

// Retry: the one set that didn't work, made again as it was asked for. Nothing else in the batch is touched.
async function prodRetry(jobId, btn) {
  if (btn) btn.disabled = true;
  try {
    await api('/ai-cloud/retry', { method: 'POST', body: JSON.stringify({ job_id: jobId }) });
    toast('Trying again. It\'s queued for the video maker.');
  } catch (err) {
    toast(err.message, true);
    if (btn) btn.disabled = false;
  }
  await loadProductAiAds(aibpState.dropId, aibpState.product);
}

// v2.8.6: Review Edits: View Edits on Needs Review, with the newest unreviewed edit on screen (adsWorkspace.js awReviewOpen)
function prodReview(assetId) {
  if (typeof awReviewOpen === 'function') awReviewOpen(assetId);
  else aicToggleAds(assetId);
}

// Upload to Meta: the existing Send to Meta window (campaign, ad set, names and text checked there), for these concepts' picked ads.
function prodUpload(assetIds) {
  const ids = (assetIds && assetIds.length ? assetIds : null);
  const videoIds = prodRows().filter((r) => r.id && (!ids || ids.includes(r.id))).flatMap((r) => [...r.picked, ...r.metaFailed]).map((v) => v.id);
  if (!videoIds.length) return;
  aimOpen(videoIds);
}
function prodUploadSelected() {
  if (prodState.selected.size) prodUpload([...prodState.selected]);
}

// v3.0.5: a still image's Uploaded tick. Ticking saves straight away, as before; unticking asks first, now that it's a green
// "✓ Uploaded" that's easy to click by mistake.
function prodStaticUploaded(input) {
  if (!input.checked) {
    const r = prodRows().find((x) => x.s && x.s.asset_id === Number(input.dataset.assetId));
    const name = r && r.s ? r.s.concept_name : 'this concept';
    if (!confirm(`Untick Uploaded to Meta for "${name}"?`)) { input.checked = true; return; }
  }
  toggleDropMilestone(input);
}

// A concept whose ads went into Meta another way (Meta Upload, or by hand): moves it on to Uploaded to Meta, as the old tick box did.
async function prodMarkUploaded(assetId) {
  const r = prodRows().find((x) => x.id === assetId);
  if (!r || !confirm(`Mark "${r.s.concept_name}" as uploaded to Meta?\n\nUse this only for ads of this concept that went into Meta another way. Ads sent from here are marked by themselves.`)) return;
  try {
    await api(`/creative-assets/${assetId}/status`, { method: 'PATCH', body: JSON.stringify({ status: 'uploaded_live' }) });
    await loadProductView(state.currentDropId, state.currentProduct.product_code);
    if (typeof refreshDropsRow === 'function') refreshDropsRow();
  } catch (err) {
    toast(err.message, true);
  }
}

function prodCopyPath(path) {
  navigator.clipboard.writeText(path).then(() => toast('Footage folder path copied. Paste it in Dropbox › Go to folder.')).catch(() => toast(path));
}

// ---------- v2.7.3: the footage panel ----------
// WNDRR: "make it easier to troubleshoot whether the app is detecting the correct footage without having to manually search through Dropbox".
// From the kept listing (nothing new is asked of Dropbox until Refresh Footage): the folder, the clips it counts, the files it can't use and
// why, the songs, Open in Dropbox and Refresh Footage.
const prodFootState = { id: null };

// The folder on dropbox.com (the app's paths start at the team's root, as the website's do)
const prodDropboxUrl = (path) => `https://www.dropbox.com/home${String(path || '').split('/').map(encodeURIComponent).join('/')}`;
const prodSize = (bytes) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : bytes >= 1e6 ? `${Math.round(bytes / 1e6)} MB` : `${Math.max(1, Math.round((bytes || 0) / 1e3))} KB`);

function prodFootagePopHtml(r) {
  const f = r.footage;
  const d = prodData();
  const ff = (d && d.footage) || {};
  const list = (items, cls) => `<ul class="cpd-fp-list${cls ? ` ${cls}` : ''}">${items.join('')}</ul>`;
  const clips = (f.clip_list || []).map((c) => `<li><span class="cpd-fp-name" title="${prodAttr(c.name)}">${escapeHtml(c.name)}</span><span class="cpd-fp-size">${prodSize(c.size)}</span></li>`);
  const unusable = (f.unusable_list || []).map((c) => `<li><span class="cpd-fp-name" title="${prodAttr(c.name)}">${escapeHtml(c.name)}</span><span class="cpd-fp-why">${escapeHtml(c.why)}</span></li>`);
  const songs = (f.song_names || []).map((n) => `<li><span class="cpd-fp-name" title="${prodAttr(n)}">${escapeHtml(n)}</span></li>`);
  const more = (shown, all) => (all > shown ? `<p class="cpd-fp-more">and ${all - shown} more</p>` : '');
  const status = { found: ['green', 'Footage found'], incomplete: ['red', 'Incomplete'], missing: ['red', 'Footage missing'], checking: ['', 'Checking…'] }[f.status] || ['', 'Not known'];
  const needs = [];
  if (f.status === 'missing') needs.push("No usable videos in this folder yet. Add the concept's clips here (MP4, MOV or M4V, over 200 KB each).");
  if (f.unusable) needs.push(`${prodPlural(f.unusable, 'file')} in the folder can't be used yet (listed under Not used, with why).`);
  if (ff.error) needs.push(`Dropbox had a problem on the last look (${ff.error}), so this is what it found before.`);
  return `<div class="cpd-fp-head"><span class="cpd-foot ${status[0]}"><span class="cpd-dot" aria-hidden="true"></span></span><b>${escapeHtml(r.s.concept_name)}</b><span class="cpd-fp-state ${status[0]}">${status[1]}</span>
      <button type="button" class="cpd-fp-x" onclick="prodFootageClose()" aria-label="Close">&times;</button></div>
    <div class="cpd-fp-sec"><span class="cpd-fp-label">Dropbox folder</span><span class="cpd-fp-path" title="${prodAttr(f.path)}">AI ADS BUILDER › ${escapeHtml(f.label || '')}</span></div>
    ${needs.length ? `<div class="cpd-fp-sec cpd-fp-needs">${needs.map((n) => `<p>${escapeHtml(n)}</p>`).join('')}</div>` : ''}
    <div class="cpd-fp-sec"><span class="cpd-fp-label">${prodPlural(f.videos || 0, 'clip')} detected</span>${clips.length ? list(clips) + more(clips.length, f.videos || 0) : '<p class="cpd-fp-empty">None</p>'}</div>
    ${unusable.length ? `<div class="cpd-fp-sec"><span class="cpd-fp-label">Not used (${f.unusable})</span>${list(unusable, 'warn')}${more(unusable.length, f.unusable)}</div>` : ''}
    ${songs.length ? `<div class="cpd-fp-sec"><span class="cpd-fp-label">${prodPlural(songs.length, 'song')} for the edits</span>${list(songs)}</div>` : ''}
    <div class="cpd-fp-foot"><span class="cpd-fp-when">${prodState.syncing || ff.syncing ? 'Checking Dropbox…' : ff.checked_at ? `Checked ${escapeHtml(aibAgo(ff.checked_at))}` : ''}</span>
      <button type="button" class="cpd-sync-btn" onclick="prodFootageRefresh()"${prodState.syncing ? ' disabled' : ''}>${PROD_SYNC_SVG}<span>Refresh Footage</span></button>
      <button type="button" class="cpd-sync-btn" onclick="prodCopyPath(${prodAttr(JSON.stringify(f.path))})" title="Copy the folder path">Copy path</button>
      <a class="btn btn-primary btn-sm cpd-fp-open" href="${prodAttr(prodDropboxUrl(f.path))}" target="_blank" rel="noopener">Open in Dropbox</a></div>`;
}

function prodFootagePop(assetId, btn) {
  const pop = document.getElementById('cpd-foot-pop') || Object.assign(document.body.appendChild(document.createElement('div')), { id: 'cpd-foot-pop' });
  if (prodFootState.id === assetId && !pop.hidden) { prodFootageClose(); return; }
  const r = prodRows().find((x) => x.id === assetId);
  if (!r || !r.footage.path) return;
  prodFootState.id = assetId;
  pop.className = 'cpd-foot-pop';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', `Footage for ${r.s.concept_name}`);
  pop.innerHTML = prodFootagePopHtml(r);
  pop.hidden = false;
  prodFootagePlace(btn);
}

// under the status (above it when there's no room below), kept on screen
function prodFootagePlace(btn) {
  const pop = document.getElementById('cpd-foot-pop');
  if (!pop || pop.hidden || !btn) return;
  const b = btn.getBoundingClientRect();
  const w = pop.offsetWidth;
  const h = pop.offsetHeight;
  const left = Math.max(8, Math.min(b.left, window.innerWidth - w - 8));
  const below = b.bottom + 6 + h <= window.innerHeight - 8 || b.top - 6 - h < 8;
  pop.style.left = `${left + window.scrollX}px`;
  pop.style.top = `${(below ? b.bottom + 6 : b.top - 6 - h) + window.scrollY}px`;
}

function prodFootageClose() {
  const pop = document.getElementById('cpd-foot-pop');
  if (pop) pop.hidden = true;
  prodFootState.id = null;
}

// redrawn with the newest listing (after Refresh Footage, or the page's own refresh), where it is
function prodFootageRedraw() {
  const pop = document.getElementById('cpd-foot-pop');
  if (!pop || pop.hidden || !prodFootState.id) return;
  const r = prodRows().find((x) => x.id === prodFootState.id);
  if (!r) { prodFootageClose(); return; } // the concept isn't on the list any more
  if (!r.footage.path) return; // the page is fetching again: what's shown stays until it's back
  const html = prodFootagePopHtml(r);
  if (pop._prodHtml !== html) { pop.innerHTML = html; pop._prodHtml = html; }
}

async function prodFootageRefresh() {
  const p = prodSync(true);
  prodFootageRedraw();
  await p;
  prodFootageRedraw();
}

// Looks in Dropbox for the drop's footage when what the page has is more than a few minutes old (force: Sync now).
async function prodSync(force) {
  const d = prodData();
  if (!d || !d.dropbox || !d.dropbox.connected || !d.dropbox.base_path || prodState.syncing) return;
  const f = d.footage || {};
  if (!force && (f.fresh || f.syncing || Date.now() - prodState.syncAt < 60 * 1000)) return;
  prodState.syncing = true;
  prodState.syncAt = Date.now();
  const key = aibpState.key;
  prodRenderSync(d);
  try {
    await api('/ai-cloud/footage-sync', { method: 'POST', body: JSON.stringify({ drop_id: aibpState.dropId, force: !!force }) });
  } catch (err) {
    if (force) toast(`Couldn't look in Dropbox: ${err.message}`, true);
  }
  prodState.syncing = false;
  if (aibpState.key === key) await loadProductAiAds(aibpState.dropId, aibpState.product);
}

// A new product on screen starts with nothing ticked and every concept shown.
function prodReset(key) {
  if (prodState.key === key) return;
  Object.assign(prodState, { key, selected: new Set(), filter: 'all', syncAt: 0, syncing: false, making: false });
  prodFootageClose();
  const sel = document.getElementById('cpd-filter');
  if (sel) sel._prodHtml = '';
}

document.addEventListener('click', (e) => {
  // the footage panel closes on a click outside it (its own status button toggles it)
  const pop = document.getElementById('cpd-foot-pop');
  // (the path as it was clicked: a button inside the panel may have been redrawn by then, e.g. Refresh Footage)
  const path = e.composedPath ? e.composedPath() : [e.target];
  if (pop && !pop.hidden && !path.includes(pop) && !path.some((el) => el.classList && el.classList.contains('cpd-foot-btn'))) prodFootageClose();
  // one ⋯ menu open at a time; a click elsewhere closes it
  document.querySelectorAll('#product-plan-slots .cpd-menu[open]').forEach((m) => { if (!m.contains(e.target)) m.removeAttribute('open'); });
  if (e.target.closest && e.target.closest('#product-plan-slots .cpd-menu .dpv-menu-item')) {
    const m = e.target.closest('.cpd-menu');
    if (m) m.removeAttribute('open');
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  prodFootageClose();
  if (!prodMake.open || prodMake.sending) return;
  // a window opened over Make Edits (the example ad, an ad preview, a question) closes first
  if (['confirm-modal', 'ex-modal', 'ad-preview-modal'].some((m) => { const el = document.getElementById(m); return el && el.classList.contains('show'); })) return;
  if (prodMake.menu != null || prodMake.fontMenu != null) { prodMake.menu = null; prodMake.fontMenu = null; prodMakeRender(); return; }
  prodMakeClose();
});
if (typeof window !== 'undefined') window.addEventListener('hashchange', prodFootageClose);
