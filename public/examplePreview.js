// The Example column (v2.2.0, WNDRR 5 Dec 2026): each concept has one example, shown as a small picture that opens it in a window.
// On a product it's the Creative Playbook entry's example. Those are WNDRR's own Meta ads, so they open in the app's ad preview (the
// same one Meta Performance uses, which plays the real ad). Any other link plays in this window when the site allows it (Instagram,
// TikTok, YouTube, Vimeo, Google Drive, a Dropbox or direct video or picture file); otherwise the window shows the picture and a link
// to the original. Overall Drop Creative's examples are pasted links, added and changed in the same window.
// v2.2.3: an example can also be one of WNDRR's Meta ads, typed by its name (Settings > Creative Playbook, or this window): it shows the
// ad's cover and plays the ad (a product: the app's ad preview; Overall Drop Creative: this window, where it can still be changed).
// (It replaced v2.1.8's "▶ Examples (N)" button: those Dropbox EXAMPLES folders are only what the AI video maker copies.)

const exState = { dcId: null };
const exAttr = (v) => escapeHtml(String(v == null ? '' : v)).replace(/"/g, '&quot;').replace(/'/g, '&#39;'); // escapeHtml leaves quotes
const EX_PLAY = '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg>';

// The small picture in the Example column. `thumb` is a picture URL (none: a quiet film or picture mark, or the Meta ad's cover once
// exFillAdCovers finds it), `metaAdId` one of WNDRR's Meta ads (`adName` its name), `dcId` an Overall Drop Creative concept (its window can change it).
function exThumbHtml({ link, title, video, thumb = '', metaAdId = '', dcId = '', adName = '' }) {
  const what = video ? 'Watch the example' : 'See the example';
  return `<button type="button" class="dpv-ex${thumb ? '' : ' no-pic'}" onclick="exOpenFrom(this)" title="${what}" aria-label="${exAttr(`${what}: ${title || ''}`)}"`
    + ` data-ex-link="${exAttr(link)}" data-ex-title="${exAttr(title)}" data-ex-video="${video ? '1' : ''}" data-ex-thumb="${exAttr(thumb)}" data-ex-ad="${exAttr(metaAdId)}" data-ex-dc="${exAttr(dcId)}" data-ex-adname="${exAttr(adName)}">`
    + `<svg class="ic" aria-hidden="true"><use href="#i-${video ? 'film' : 'image'}"></use></svg>`
    + (thumb ? `<img src="${exAttr(thumb)}" alt="" loading="lazy" decoding="async" onerror="this.remove()">` : '')
    + (video ? `<span class="dpv-ex-play">${EX_PLAY}</span>` : '')
    + '</button>';
}

async function exOpenFrom(btn) {
  const d = btn.dataset;
  const asLink = () => exOpen({ link: d.exLink, title: d.exTitle, video: !!d.exVideo, thumb: d.exThumb, dcId: d.exDc ? Number(d.exDc) : null });
  // Overall Drop Creative's Meta ad: plays in this window, so it can still be changed or removed there
  if (d.exAd && d.exDc) return exOpen({ link: d.exLink, title: d.exTitle, video: !!d.exVideo, dcId: Number(d.exDc), metaAdId: d.exAd, adName: d.exAdname });
  // one of WNDRR's own Meta ads: the app's ad preview (Meta's own preview of the real ad)
  if (d.exAd && typeof openAdPreview === 'function') {
    await openAdPreview(d.exAd, null);
    // the ad isn't in the app's Meta data, or Meta didn't answer: show the example's link instead (unless something else was opened meanwhile)
    const stillOpen = document.getElementById('ad-preview-modal').classList.contains('show');
    if (stillOpen && apState.adId === d.exAd && !apFresh(d.exAd)) { closeAdPreview(); asLink(); }
    return;
  }
  asLink();
}

// How a link can be shown inside the app: a frame, a video or a picture; null when the site doesn't allow it.
function exEmbed(link) {
  let u;
  try { u = new URL(link); } catch (e) { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.replace(/^www\./, '').toLowerCase();
  const path = u.pathname;
  const ig = host.endsWith('instagram.com') && path.match(/^\/(?:[\w.]+\/)?(p|reels?|tv)\/([\w-]+)/);
  if (ig) return { kind: 'frame', tall: true, src: `https://www.instagram.com/${ig[1] === 'tv' ? 'tv' : ig[1] === 'p' ? 'p' : 'reel'}/${ig[2]}/embed/` };
  const tt = host.endsWith('tiktok.com') && path.match(/\/video\/(\d+)/);
  if (tt) return { kind: 'frame', tall: true, src: `https://www.tiktok.com/embed/v2/${tt[1]}` };
  const drive = host === 'drive.google.com' && path.match(/\/file\/d\/([\w-]+)/);
  if (drive) return { kind: 'frame', tall: true, src: `https://drive.google.com/file/d/${drive[1]}/preview` };
  if (host.endsWith('dropbox.com') && /\.(mp4|mov|m4v|webm|jpe?g|png|webp|gif)$/i.test(path)) {
    u.searchParams.delete('dl');
    u.searchParams.set('raw', '1');
    return { kind: /\.(mp4|mov|m4v|webm)$/i.test(path) ? 'video' : 'image', src: u.toString() };
  }
  if (host.endsWith('youtube.com') && path.startsWith('/shorts/')) return { kind: 'frame', tall: true, src: `https://www.youtube.com/embed/${path.split('/')[2]}` };
  const info = typeof bfVideoPreviewInfo === 'function' ? bfVideoPreviewInfo(link) : null; // YouTube, Vimeo, a direct video file
  if (info && info.embeddable) return info.kind === 'video' ? { kind: 'video', src: info.embedUrl } : { kind: 'frame', src: info.embedUrl };
  if (/\.(jpe?g|png|webp|gif|avif)$/i.test(path)) return { kind: 'image', src: link };
  return null;
}

function exMediaHtml(link, thumb, video) {
  const e = link ? exEmbed(link) : null;
  if (e && e.kind === 'frame') return `<div class="ex-stage${e.tall ? ' tall' : ''}"><iframe src="${exAttr(e.src)}" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowfullscreen loading="lazy" title="Example"></iframe></div>`;
  if (e && e.kind === 'video') return `<div class="ex-stage tall"><video controls autoplay playsinline src="${exAttr(e.src)}" onerror="exMediaFailed(this)"></video></div>`;
  if (e && e.kind === 'image') return `<div class="ex-stage pic"><img src="${exAttr(e.src)}" alt="Example" onerror="exMediaFailed(this)"></div>`;
  const pic = thumb ? `<img src="${exAttr(thumb)}" alt="Example">` : '';
  return `<div class="ex-stage pic">${pic}<p class="ex-note">${video ? 'This video' : 'This example'} can't play inside the app. Open the original to see it.</p></div>`;
}

function exMediaFailed(el) {
  const stage = el.closest('.ex-stage');
  if (stage) stage.innerHTML = '<p class="ex-note">This won\'t play in this browser. Open the original to see it.</p>';
}

function exOpen({ link = '', title = '', video = true, thumb = '', dcId = null, metaAdId = '', adName = '' }) {
  exState.dcId = dcId;
  document.getElementById('ex-modal-title').textContent = link ? `Example: ${title}` : `Add an example: ${title}`;
  // a Meta ad's "original" is Meta's own preview link, shown once the ad has loaded (exShowAd)
  const original = link && !metaAdId ? `<a class="btn btn-ghost btn-sm" href="${exAttr(link)}" target="_blank" rel="noopener noreferrer">Open the original &#8599;</a>` : '';
  // Overall Drop Creative: its example is a pasted link or a Meta ad's name, added or changed here
  const edit = dcId ? `
    <div class="ex-edit">
      <label for="ex-link-input">The example: a link, or a Meta ad's name</label>
      <div class="ex-edit-row">
        <input type="text" id="ex-link-input" value="${exAttr(adName || link)}" placeholder="Paste a link, or the ad's name from Ads Manager" autocomplete="off" onkeydown="if(event.key==='Enter'){event.preventDefault();exSaveLink();}">
        <button type="button" class="btn btn-primary btn-sm" onclick="exSaveLink()">Save</button>
        ${link ? '<button type="button" class="btn btn-ghost btn-sm" onclick="exSaveLink(true)">Remove</button>' : ''}
      </div>
    </div>` : '';
  const media = metaAdId ? '<div class="ex-stage pic" id="ex-ad-stage"><p class="ex-note">Loading the ad…</p></div>' : link ? exMediaHtml(link, thumb, video) : '';
  document.getElementById('ex-modal-body').innerHTML = `${media}<div class="ex-foot" id="ex-foot"${original ? '' : ' hidden'}>${original}</div>${edit}`;
  openModal('ex-modal');
  if (dcId && !link) document.getElementById('ex-link-input').focus();
  if (metaAdId) exShowAd(metaAdId);
}

// One of WNDRR's Meta ads, played in this window: its video or picture from the app's Meta data (the same lookup as the ad preview).
async function exShowAd(adId) {
  let out = null;
  try { out = await api(`/ad-creative/${encodeURIComponent(adId)}`); } catch (e) { out = null; }
  const stage = document.getElementById('ex-ad-stage');
  if (!stage || !document.getElementById('ex-modal').classList.contains('show')) return; // closed or replaced meanwhile
  const c = out && out.creative;
  const main = c && c.main;
  if (main && main.video_url) {
    stage.className = 'ex-stage tall';
    stage.innerHTML = `<video controls autoplay playsinline src="${exAttr(main.video_url)}"${main.poster_url ? ` poster="${exAttr(main.poster_url)}"` : ''} onerror="exMediaFailed(this)"></video>`;
  } else if (c && c.preview_iframe_src && (!main || c.kind === 'carousel')) {
    stage.className = 'ex-stage tall';
    stage.innerHTML = `<iframe src="${exAttr(c.preview_iframe_src)}" loading="lazy" title="Example"></iframe>`;
  } else if (main && main.image_url) {
    stage.innerHTML = `<img src="${exAttr(main.image_url)}" alt="Example" onerror="exMediaFailed(this)">`;
  } else {
    stage.innerHTML = `<p class="ex-note">${out ? "Meta didn't send this ad's picture or video." : "Couldn't load this ad from Meta just now."} Try again in a minute.</p>`;
  }
  const foot = document.getElementById('ex-foot');
  if (foot && c && c.share_link) {
    foot.innerHTML = `<a class="btn btn-ghost btn-sm" href="${exAttr(c.share_link)}" target="_blank" rel="noopener noreferrer">Open in Meta &#8599;</a>`;
    foot.hidden = false;
  }
}

// Example pictures for Meta ads that have none stored yet (an Overall Drop Creative ad, or a Playbook example still fetching its cover):
// the ad's own cover, from the same cached lookup as Meta Performance's thumbnails. Missing ones just keep their film or picture mark.
const exCovers = new Map(); // ad id -> cover URL
async function exFillAdCovers(root) {
  const btns = [...(root || document).querySelectorAll('.dpv-ex.no-pic[data-ex-ad]')].filter((b) => b.dataset.exAd);
  if (!btns.length) return;
  const need = [...new Set(btns.map((b) => b.dataset.exAd).filter((id) => !exCovers.has(id)))];
  if (need.length) {
    try {
      const r = await api('/ad-creative/thumbnails', { method: 'POST', body: JSON.stringify({ ad_ids: need, size: 'large' }) });
      need.forEach((id) => { const t = r && r.thumbs && r.thumbs[id]; if (t && t.thumb_url) exCovers.set(id, t.thumb_url); });
    } catch (e) { return; }
  }
  btns.forEach((b) => {
    const url = exCovers.get(b.dataset.exAd);
    if (!url || !b.isConnected || b.querySelector('img')) return;
    const img = document.createElement('img');
    img.alt = '';
    img.decoding = 'async';
    img.onerror = () => { img.remove(); b.classList.add('no-pic'); };
    img.src = url;
    b.insertBefore(img, b.querySelector('.dpv-ex-play'));
    b.classList.remove('no-pic');
  });
}

// Overall Drop Creative: + Add link opens the window to paste one
function exOpenDcLink(id) {
  const c = typeof dcCreative === 'function' ? dcCreative(id) : null;
  if (!c) return;
  exOpen({ link: c.reference_link || '', title: c.concept_name, video: !dcIsStatic(c), dcId: id });
}

async function exSaveLink(remove) {
  const id = exState.dcId;
  const input = document.getElementById('ex-link-input');
  if (!id || !input) return;
  // a link, or a Meta ad's name (the server finds the ad, or says it can't)
  const link = remove ? '' : input.value.trim();
  if (typeof dcSave === 'function' && await dcSave(id, { reference_link: link || null })) exClose();
}

function exClose() {
  const body = document.getElementById('ex-modal-body');
  if (body) body.innerHTML = ''; // stops a playing video or frame
  exState.dcId = null;
  closeModal('ex-modal');
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && document.getElementById('ex-modal') && document.getElementById('ex-modal').classList.contains('show')) exClose();
});
