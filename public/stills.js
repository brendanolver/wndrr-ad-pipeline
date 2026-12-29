// v3.1.0 (WNDRR, 29 Dec 2026: "need to be able to upload the still here and post it straight to meta like the other ones"): a still image
// concept's own row, on a product (production.js) and in Overall Drop Creative (dropCreatives.js), takes its finished stills (JPG or PNG):
//   Upload still -> Uploading 45% -> the Send to Meta check window opens by itself -> Uploading… -> ✓ Uploaded (1)
// The upload goes in pieces like Meta Upload's (metaUpload.js) and the window is the same one (aiBuilder.js, mode 'stills').
// Server: /api/concept-stills (src/routes/metaUpload.js). kind: 'asset' (a product's concept) or 'drop' (an Overall Drop Creative one).
const CS_API = '/concept-stills';
const csState = {
  up: new Map(), // 'asset:4' -> { n, of, pct }: that row's stills on their way to the app
  local: new Map(), // still id -> a picture of it from this computer, to look at straight away
  names: new Map(), // still id -> its file name
};
const csKey = (kind, id) => `${kind}:${id}`;
const csAttr = (v) => escapeHtml(String(v == null ? '' : v)).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const csWaiting = (v) => !v.meta_status || v.meta_status === 'failed';
const csCount = (n) => `${n} still${n === 1 ? '' : 's'}`;

// The page's list of uploaded stills, or null while it hasn't loaded (or isn't this product's).
function csList(kind) {
  const d = kind === 'asset'
    ? (typeof prodData === 'function' ? prodData() : null)
    : (typeof dcState !== 'undefined' ? dcState.data : null);
  return d && Array.isArray(d.stills) ? d.stills : null;
}
function csStills(kind, id) {
  const col = kind === 'asset' ? 'creative_asset_id' : 'drop_creative_id';
  return (csList(kind) || []).filter((v) => Number(v[col]) === Number(id));
}
const csBusy = (kind) => (csList(kind) || []).some((v) => v.meta_status === 'queued' || v.meta_status === 'working');

function csRedraw(kind) {
  if (kind === 'asset') { if (typeof prodFillRows === 'function') prodFillRows(); } else if (typeof dcRedraw === 'function') dcRedraw();
}
function csRefresh(kind) {
  if (kind === 'asset') return aibpState.data ? loadProductAiAds(aibpState.dropId, aibpState.product) : Promise.resolve();
  return dcState.dropId ? loadDropCreatives(dcState.dropId) : Promise.resolve();
}

// ---------- The cells ----------
// Small pictures of the stills uploaded (the newest first), each one opening full size.
function csThumbsHtml(kind, id, { count = true } = {}) {
  const list = csStills(kind, id).slice().reverse();
  if (!list.length) return '';
  const pics = list.slice(0, 3).map((v) => {
    csState.names.set(v.id, v.file_name);
    return `<button type="button" class="cs-thumb" onclick="csView(${v.id})" title="${csAttr(v.file_name)}" aria-label="Look at ${csAttr(v.file_name)}">${v.has_thumb ? `<img src="/api${CS_API}/videos/${v.id}/thumb" alt="" loading="lazy">` : ''}</button>`;
  }).join('');
  return `<span class="cs-thumbs">${pics}${list.length > 3 ? `<span class="cs-more">+${list.length - 3}</span>` : ''}</span>${count ? `<small class="cpd-sub">${csCount(list.length)}</small>` : ''}`;
}

// Where this concept's stills are up to, and the next button. ticked: Uploaded to Meta was ticked by hand. none: what shows under Upload
// still with nothing uploaded yet (the product row's tick box). compact: the drop table's narrower column.
function csActionHtml(kind, id, { ticked = false, none = '', compact = false } = {}) {
  const icon = compact || typeof PROD_META_SVG === 'undefined' ? '' : PROD_META_SVG;
  const call = `'${kind}', ${id}`;
  const plus = `<button type="button" class="cpd-more-btn" onclick="csPick(${call})" title="Upload another still" aria-label="Upload another still">${AIB_PLUS_SVG}</button>`;
  // the drop table's Action column is too narrow for the + beside Uploaded (1): a small link under it
  const another = `<button type="button" class="cpd-link-btn cs-another" onclick="csPick(${call})" title="Upload another still">+ Another still</button>`;
  const spin = '<span class="aibp-spin" aria-hidden="true"></span>';
  const up = csState.up.get(csKey(kind, id));
  if (up) {
    return `<span class="cpd-meta-state sending">${spin}Uploading <span class="cpd-pct" data-cs-pct="${csKey(kind, id)}">${up.pct}%</span></span>${up.of > 1 ? `<small class="cpd-sub">Still ${up.n} of ${up.of}</small>` : ''}`;
  }
  const list = csStills(kind, id);
  const inMeta = list.filter((v) => v.meta_status === 'done');
  const sending = list.filter((v) => v.meta_status === 'queued' || v.meta_status === 'working');
  const toSend = list.filter(csWaiting);
  const failed = toSend.filter((v) => v.meta_status === 'failed');
  const already = inMeta.length ? `<small class="cpd-sub cpd-up" title="In Meta already. They're never sent again.">Uploaded (${inMeta.length})</small>` : '';
  if (sending.length) {
    const wait = sending.find((v) => v.meta_status === 'queued' && v.meta_step === 'waiting');
    const title = wait ? wait.meta_error || "Meta's limit for this ad account is used up for now. It carries on by itself." : `Sending ${csCount(sending.length)} to Meta`;
    return `<span class="cpd-meta-state sending" title="${csAttr(title)}">${spin}${wait ? 'Waiting for Meta…' : 'Uploading…'}</span>${already || `<small class="cpd-sub">${wait ? 'Carries on by itself' : 'To Meta'}</small>`}`;
  }
  if (failed.length) {
    const why = failed.map((v) => v.meta_error).filter(Boolean)[0] || 'try again';
    return `<button type="button" class="cpd-meta-btn retry" onclick="csOpenSend(${call})" title="${csAttr(`Didn't reach Meta: ${why}. Opens Send to Meta to try again.`)}">${icon}${compact ? 'Retry upload' : 'Upload failed – Retry'}</button><small class="cpd-sub fail" title="${csAttr(why)}">${escapeHtml(why)}</small>`;
  }
  if (toSend.length) {
    return `<button type="button" class="cpd-meta-btn" onclick="csOpenSend(${call})" title="Opens Send to Meta: you check everything first">${icon}Upload to Meta (${toSend.length})</button>${already || '<small class="cpd-sub">Ready to upload</small>'}`;
  }
  if (inMeta.length) {
    const ids = inMeta.map((v) => v.meta_ad_id).filter(Boolean);
    const label = `<span class="cpd-tick">${PROD_CHECK_SVG}</span>Uploaded (${inMeta.length})`;
    const warn = inMeta.flatMap((v) => (Array.isArray(v.meta_warnings) ? v.meta_warnings : []));
    const done = `${ids.length
      ? `<a class="cpd-meta-state done" href="https://adsmanager.facebook.com/adsmanager/manage/ads?selected_ad_ids=${encodeURIComponent(ids.join(','))}" target="_blank" rel="noopener" title="In Meta. Opens Ads Manager.">${label}</a>`
      : `<span class="cpd-meta-state done">${label}</span>`}`;
    const check = warn.length ? `<small class="cpd-sub cs-warn" title="${csAttr(warn.join(' '))}">${compact ? 'Check Ads Manager' : 'Check in Ads Manager'}</small>` : '';
    return compact ? `${done}${check}${another}` : `<span class="cpd-ads-line">${done}${plus}</span>${check}`;
  }
  if (ticked) return none ? `<span class="cpd-ads-line">${none}${plus}</span>` : another; // ticked by hand: the drop table has its own tick
  return `<button type="button" class="cpd-meta-btn" onclick="csPick(${call})" title="Upload the finished still (JPG or PNG), then check it and send it to Meta">${icon}Upload still</button>${none}`;
}

function csView(id) {
  aibShowStill(csState.local.get(id) || `/api${CS_API}/videos/${id}/play`, csState.names.get(id) || 'Still');
}

// ---------- Uploading ----------
function csPick(kind, id) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/jpeg,image/png,.jpg,.jpeg,.png';
  input.multiple = true;
  input.addEventListener('change', () => csUpload(kind, id, [...input.files]));
  input.click();
}

// Which concept a still is for, as the server asks for it. Read when the files are picked: the page may be on another product by the end.
function csTarget(kind, id) {
  if (kind === 'drop') {
    const c = dcCreative(id);
    return c ? { body: { drop_creative_id: id }, title: `Overall Drop Creative · ${c.concept_name}`, page: `drop:${dcState.dropId}` } : null;
  }
  const r = prodRows().find((x) => x.id === id);
  const p = state.currentProduct;
  if (!r || !p) return null;
  return {
    body: { creative_asset_id: id, drop_id: state.currentDropId, product_code: p.product_code },
    title: `${p.product_name || p.product_code} · ${r.s.concept_name}`,
    page: `asset:${state.currentDropId}|${p.product_code}`,
  };
}

async function csUpload(kind, id, files) {
  const key = csKey(kind, id);
  const target = csTarget(kind, id);
  if (!files.length || !target || csState.up.has(key)) return;
  const good = files.filter((f) => {
    const problem = muFileProblem(f, { stillsOnly: true });
    if (problem) toast(problem, true);
    return !problem;
  });
  if (!good.length) return;
  const sent = [];
  const up = { n: 1, of: good.length, pct: 0 };
  csState.up.set(key, up);
  csRedraw(kind);
  for (const [i, file] of good.entries()) {
    up.n = i + 1;
    up.pct = 0;
    csRedraw(kind);
    try {
      const info = await muReadStill(file);
      if (info.bad) throw new Error("it couldn't be opened as a picture. Export it again as a JPG or PNG.");
      const { video } = await api(`${CS_API}/videos`, { method: 'POST', body: JSON.stringify({ file_name: file.name, size: file.size, width: info.width, height: info.height, ...target.body }) });
      await muSendFile({
        base: `/api${CS_API}`, id: video.id, file, offset: Number(video.uploaded_bytes) || 0,
        show: (pct) => {
          up.pct = pct;
          document.querySelectorAll(`[data-cs-pct="${key}"]`).forEach((el) => { el.textContent = `${pct}%`; });
        },
      });
      if (info.thumb) await fetch(`/api${CS_API}/videos/${video.id}/thumb`, { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'image/jpeg' }, body: info.thumb }).catch(() => {});
      csState.local.set(video.id, info.url);
      csState.names.set(video.id, file.name);
      sent.push(video.id);
    } catch (err) {
      toast(`“${file.name}” didn't upload: ${err.message}`, true);
    }
  }
  csState.up.delete(key);
  csRedraw(kind);
  await csRefresh(kind);
  if (!sent.length) return;
  // the check window opens by itself, unless they've gone to another page or opened something else in the meantime
  const now = csTarget(kind, id);
  if (now && now.page === target.page && !document.querySelector('.modal-backdrop.show')) csOpenSend(kind, id);
  else toast(`${sent.length === 1 ? 'The still has' : `${sent.length} stills have`} uploaded. Press Upload to Meta on ${sent.length === 1 ? 'its' : 'their'} row to send ${sent.length === 1 ? 'it' : 'them'}.`);
}

// ---------- The check window (the same Send to Meta window as the video ads) ----------
async function csOpenSend(kind, id) {
  const target = csTarget(kind, id);
  const ids = csStills(kind, id).filter(csWaiting).map((v) => v.id);
  if (!target || !ids.length) return;
  Object.assign(aimState, {
    mode: 'stills', stills: { kind, id, title: target.title },
    items: [], data: null, loading: true, error: null, errorCode: null, adset: '', newName: '', sending: false, problems: {},
  });
  aimRender();
  openModal('aim-modal');
  try {
    const data = await api(`${CS_API}/preview`, { method: 'POST', body: JSON.stringify({ video_ids: ids }) });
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

// ✕ Remove in the window: a still uploaded by mistake (one that has gone to Meta can't be taken off here).
async function csRemove(id) {
  const name = csState.names.get(id) || 'this still';
  if (!confirm(`Take “${name}” off this concept? The file stays in Dropbox.`)) return;
  try {
    await api(`${CS_API}/videos/${id}`, { method: 'DELETE' });
  } catch (err) {
    toast(err.message, true);
    return;
  }
  aimState.items = aimState.items.filter((it) => it.video_id !== id);
  if (aimState.items.length) aimRender(); else aimClose();
  csRefresh(aimState.stills.kind);
}
