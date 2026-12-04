// Whole drop creatives (v2.1.2) on the Upcoming Drops drop page, above the product cards: ads that show several or
// all of the drop's products together (roll bar talk-through, rug drop with every style, founder video, ladder climb).
// Claude suggests ideas and writes one up; music edits can be made by the cloud video maker. Uses api(), escapeHtml(),
// toast(), openModal(), closeModal(), confirmDialog() and state from app.js, and the video tiles/player from aiBuilder.js.
// See docs/whole-drop-creatives.md.

const dcState = {
  dropId: null,
  data: null,
  suggest: null, // { loading, ideas, error, direction }
  edit: null, // the edit window: { id (null = new), fields, writing }
  make: null, // the Make ads window: { id, footage, loading, error, songs, starting }
  adsOpen: null, // creative id whose ads are shown under the cards
  showEarlier: new Set(),
  timer: null,
};

const DC_STYLES = {
  music: { label: 'Music edit', icon: '🎵', script: 'The edit, beat by beat', scriptHint: 'Which product shows when, and how. One line each.' },
  talking: { label: 'Talking', icon: '🎙️', script: 'Talking points', scriptHint: 'What gets said, in order, with a line or two per product.' },
  static: { label: 'Static', icon: '📷', script: 'Layout', scriptHint: "What's in the picture and where each product sits." },
};
const DC_STATUSES = [['idea', 'Idea'], ['shooting', 'Shooting'], ['editing', 'Editing'], ['done', 'Done'], ['live', 'Live']];
const DC_PEOPLE = ['Mark', 'Steve', 'Shez', 'Til'];

const dcAttr = (v) => escapeHtml(String(v == null ? '' : v)).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const dcProducts = () => ((state.currentDrop && state.currentDrop.coverage) || []).map((c) => ({ code: c.product_code, name: c.product_name, image: c.images[0] || null }));
const dcCreative = (id) => ((dcState.data && dcState.data.creatives) || []).find((c) => c.id === id) || null;
const dcJobsFor = (id) => ((dcState.data && dcState.data.jobs) || []).filter((j) => j.drop_creative_id === id);
const dcBusy = (job) => job && (job.status === 'queued' || job.status === 'working');

function dcVisible() {
  const view = document.getElementById('planning-drop-view');
  const panel = view && view.closest('.tab-panel');
  return Boolean(view && view.style.display !== 'none' && (!panel || panel.classList.contains('active')));
}

async function loadDropCreatives(dropId) {
  const root = document.getElementById('dc-section');
  if (!root) return;
  if (dcState.dropId !== dropId) {
    Object.assign(dcState, { dropId, data: null, suggest: null, adsOpen: null, showEarlier: new Set() });
    root.innerHTML = '<div class="dc-head"><div class="dc-head-text"><h3 class="dc-title">Whole drop creatives</h3><div class="dc-sub">Loading…</div></div></div>';
  }
  let data;
  try {
    data = await api(`/drop-creatives?drop_id=${encodeURIComponent(dropId)}`);
  } catch (err) {
    if (dcState.dropId !== dropId) return;
    root.innerHTML = `<div class="dc-head"><div class="dc-head-text"><h3 class="dc-title">Whole drop creatives</h3><div class="dc-sub">${escapeHtml(err.message)}</div></div></div>`;
    return;
  }
  if (dcState.dropId !== dropId) return;
  dcState.data = data;
  dcRender();
  if (dcState.make) dcRenderMake();
  dcSchedule();
}

// While ads are being made, check every 8 seconds (only while the drop page is open).
function dcSchedule() {
  clearTimeout(dcState.timer);
  const busy = ((dcState.data && dcState.data.jobs) || []).some(dcBusy);
  if (!busy) return;
  dcState.timer = setTimeout(() => {
    if (dcVisible() && dcState.dropId) loadDropCreatives(dcState.dropId);
  }, 8000);
}

function dcRedraw() {
  if (dcState.data && dcVisible()) dcRender();
}

// ---------- The section ----------
function dcRender() {
  const root = document.getElementById('dc-section');
  const d = dcState.data;
  if (!root || !d) return;
  const total = d.creatives.length;
  const done = d.creatives.filter((c) => c.status === 'done' || c.status === 'live').length;
  const have = new Set(d.creatives.map((c) => c.concept_name.toLowerCase()));
  const quick = d.starters.filter((s) => !have.has(s.concept_name.toLowerCase()));
  root.innerHTML = `
    <div class="dc-head">
      <div class="dc-head-text">
        <h3 class="dc-title">Whole drop creatives${total ? ` <span class="dc-count${done === total ? ' dc-count-done' : ''}">${done} / ${total} done</span>` : ''}</h3>
        <div class="dc-sub">Ads that show several or all of this drop's products together.</div>
      </div>
      <div class="dc-head-actions">
        <button type="button" class="btn btn-ghost btn-sm" onclick="dcSuggest()" ${d.ai.configured ? '' : 'disabled title="Claude isn\'t connected on the server (ANTHROPIC_API_KEY)"'}>✨ Suggest ideas</button>
        <button type="button" class="btn btn-primary btn-sm" onclick="dcNew()">+ Add</button>
      </div>
    </div>
    ${quick.length ? `<div class="dc-quick"><span class="dc-quick-label">Quick add:</span>${quick.map((s, i) => `<button type="button" class="dc-chip" onclick="dcQuickAdd(${i})" title="${dcAttr(s.idea || (s.used_before ? 'Used on another drop' : ''))}">+ ${escapeHtml(s.concept_name)}</button>`).join('')}</div>` : ''}
    ${dcSuggestHtml()}
    ${total ? `<div class="dc-grid">${d.creatives.map(dcCardHtml).join('')}</div>` : (dcState.suggest ? '' : '<div class="dc-empty">Nothing planned yet. Use Quick add, ✨ Suggest ideas, or + Add.</div>')}
    ${dcAdsPanelHtml()}`;
}

function dcProductsLine(c) {
  const all = dcProducts();
  const codes = c.product_codes || [];
  const list = codes.length ? all.filter((p) => codes.includes(p.code)) : all;
  const thumbs = list.slice(0, 6).map((p) => (p.image
    ? `<img src="${dcAttr(p.image)}" alt="" title="${dcAttr(p.name)}" loading="lazy">`
    : `<span class="dc-thumb-none" title="${dcAttr(p.name)}"></span>`)).join('');
  const more = list.length > 6 ? `<span class="dc-thumb-more">+${list.length - 6}</span>` : '';
  const label = !codes.length || list.length === all.length ? `All ${all.length} product${all.length === 1 ? '' : 's'}` : `${list.length} of ${all.length} products`;
  return `<div class="dc-products"><span class="dc-thumbs">${thumbs}${more}</span><span class="dc-products-label">${label}</span></div>`;
}

function dcCardHtml(c) {
  const style = DC_STYLES[c.edit_style] || DC_STYLES.music;
  const jobs = dcJobsFor(c.id);
  const latest = jobs[0];
  const videos = jobs.flatMap((j) => j.videos || []);
  const picked = videos.filter((v) => v.picked).length;
  let aiRow = '';
  if (latest && dcBusy(latest)) {
    aiRow = `<div class="dc-making"><span class="dc-spinner"></span>${escapeHtml(latest.progress || 'Making ads')}</div>`;
  } else if (latest && latest.status === 'failed' && !videos.length) {
    aiRow = `<div class="dc-failed" title="${dcAttr(latest.error || '')}">Couldn't make the ads: ${escapeHtml((latest.error || '').slice(0, 90))}</div>`;
  }
  const buttons = [`<button type="button" class="btn btn-ghost btn-sm" onclick="event.stopPropagation(); dcEdit(${c.id}, true)" ${dcState.data.ai.configured ? '' : 'disabled'}>✨ Write it</button>`];
  if (dcState.data.can_make_ads && c.edit_style === 'music') {
    buttons.push(`<button type="button" class="btn btn-ghost btn-sm" onclick="event.stopPropagation(); dcOpenMake(${c.id})" ${latest && dcBusy(latest) ? 'disabled' : ''}>✨ Make ads</button>`);
  }
  if (videos.length) {
    buttons.push(`<button type="button" class="btn btn-ghost btn-sm dc-ads-btn${dcState.adsOpen === c.id ? ' open' : ''}" onclick="event.stopPropagation(); dcToggleAds(${c.id})">▶ ${videos.length} ad${videos.length === 1 ? '' : 's'}${picked ? ` · ${picked} picked` : ''}</button>`);
  }
  return `
    <div class="dc-card dc-card-${c.status}" onclick="dcEdit(${c.id})">
      <div class="dc-card-top">
        <span class="dc-badge dc-badge-${c.edit_style}">${style.icon} ${style.label}</span>
        ${c.source === 'ai' ? '<span class="dc-badge dc-badge-ai">✨ AI idea</span>' : ''}
      </div>
      <div class="dc-name">${escapeHtml(c.concept_name)}</div>
      <div class="dc-idea">${c.idea ? escapeHtml(c.idea) : '<span class="dc-muted">No idea written yet. ✨ Write it fills it in.</span>'}</div>
      ${dcProductsLine(c)}
      <div class="dc-card-selects" onclick="event.stopPropagation()">
        <select class="dc-select dc-status-select dc-status-${c.status}" onchange="dcQuickSave(${c.id}, 'status', this.value)" aria-label="Status">
          ${DC_STATUSES.map(([k, l]) => `<option value="${k}"${c.status === k ? ' selected' : ''}>${l}</option>`).join('')}
        </select>
        <select class="dc-select" onchange="dcQuickSave(${c.id}, 'assignee', this.value || null)" aria-label="Assigned to">
          <option value="">Unassigned</option>
          ${DC_PEOPLE.map((p) => `<option value="${p}"${c.assignee === p ? ' selected' : ''}>${p}</option>`).join('')}
        </select>
      </div>
      ${aiRow}
      <div class="dc-card-buttons">${buttons.join('')}</div>
    </div>`;
}

async function dcQuickSave(id, field, value) {
  try {
    const { creative } = await api(`/drop-creatives/${id}`, { method: 'PUT', body: JSON.stringify({ [field]: value }) });
    const i = dcState.data.creatives.findIndex((c) => c.id === id);
    if (i >= 0) dcState.data.creatives[i] = creative;
  } catch (err) {
    toast(err.message, true);
  }
  dcRender();
}

async function dcQuickAdd(i) {
  const d = dcState.data;
  const have = new Set(d.creatives.map((c) => c.concept_name.toLowerCase()));
  const s = d.starters.filter((x) => !have.has(x.concept_name.toLowerCase()))[i];
  if (!s) return;
  await dcCreate({ concept_name: s.concept_name, edit_style: s.edit_style || 'music', idea: s.idea || null });
}

async function dcCreate(fields) {
  try {
    const { creative } = await api('/drop-creatives', { method: 'POST', body: JSON.stringify({ drop_id: dcState.dropId, ...fields }) });
    dcState.data.creatives.push(creative);
    dcRender();
    return creative;
  } catch (err) {
    toast(err.message, true);
    return null;
  }
}

// ---------- ✨ Suggest ideas ----------
function dcSuggestHtml() {
  const s = dcState.suggest;
  if (!s) return '';
  const products = dcProducts();
  const productsText = (codes) => {
    if (!codes || !codes.length) return 'All products';
    return products.filter((p) => codes.includes(p.code)).map((p) => p.name).join(', ');
  };
  let body;
  if (s.loading) body = '<div class="dc-suggest-loading"><span class="dc-spinner"></span>Claude is looking at this drop\'s products and thinking up ideas (about 20 seconds)…</div>';
  else if (s.error) body = `<div class="dc-failed">${escapeHtml(s.error)}</div>`;
  else {
    body = `<div class="dc-suggest-list">${s.ideas.map((idea, i) => {
      const style = DC_STYLES[idea.edit_style] || DC_STYLES.music;
      return `<div class="dc-suggest-card${idea.added ? ' added' : ''}">
        <div class="dc-card-top"><span class="dc-badge dc-badge-${idea.edit_style}">${style.icon} ${style.label}</span></div>
        <div class="dc-name">${escapeHtml(idea.concept_name)}</div>
        <div class="dc-suggest-idea">${escapeHtml(idea.idea || '')}</div>
        ${idea.why ? `<div class="dc-suggest-why">${escapeHtml(idea.why)}</div>` : ''}
        <div class="dc-suggest-products">${escapeHtml(productsText(idea.product_codes))}</div>
        <button type="button" class="btn ${idea.added ? 'btn-ghost' : 'btn-primary'} btn-sm" onclick="dcAddIdea(${i})" ${idea.added ? 'disabled' : ''}>${idea.added ? '✓ Added' : '+ Add'}</button>
      </div>`;
    }).join('')}</div>`;
  }
  const left = s.ideas ? s.ideas.filter((x) => !x.added).length : 0;
  return `<div class="dc-suggest">
    <div class="dc-suggest-head">
      <strong>✨ Ideas for this drop</strong>
      <input type="text" id="dc-direction" class="dc-direction" placeholder="Steer it (optional): e.g. more talking videos, summer, use the rooftop" value="${dcAttr(s.direction || '')}" onkeydown="if(event.key==='Enter'){event.preventDefault();dcSuggest(true);}">
      <button type="button" class="btn btn-ghost btn-sm" onclick="dcSuggest(true)" ${s.loading ? 'disabled' : ''}>Suggest again</button>
      ${left > 1 && !s.loading ? `<button type="button" class="btn btn-ghost btn-sm" onclick="dcAddAllIdeas()">+ Add all ${left}</button>` : ''}
      <button type="button" class="dc-x" onclick="dcCloseSuggest()" aria-label="Close ideas">&times;</button>
    </div>
    ${body}
  </div>`;
}

async function dcSuggest(again) {
  const input = document.getElementById('dc-direction');
  const direction = again && input ? input.value.trim() : ((dcState.suggest && dcState.suggest.direction) || '');
  const dropId = dcState.dropId;
  dcState.suggest = { loading: true, ideas: null, error: null, direction };
  dcRender();
  try {
    const { ideas } = await api('/drop-creatives/suggest', { method: 'POST', body: JSON.stringify({ drop_id: dropId, direction, count: 4 }) });
    if (dcState.dropId !== dropId || !dcState.suggest) return;
    dcState.suggest = { loading: false, ideas, error: null, direction };
  } catch (err) {
    if (dcState.dropId !== dropId || !dcState.suggest) return;
    dcState.suggest = { loading: false, ideas: null, error: err.message, direction };
  }
  dcRender();
}

function dcCloseSuggest() {
  dcState.suggest = null;
  dcRender();
}

async function dcAddIdea(i) {
  const idea = dcState.suggest && dcState.suggest.ideas && dcState.suggest.ideas[i];
  if (!idea || idea.added) return;
  idea.added = true;
  const made = await dcCreate({ concept_name: idea.concept_name, edit_style: idea.edit_style, idea: idea.idea, product_codes: idea.product_codes.length ? idea.product_codes : undefined, source: 'ai' });
  if (!made) idea.added = false;
  dcRender();
}

async function dcAddAllIdeas() {
  const ideas = (dcState.suggest && dcState.suggest.ideas) || [];
  for (let i = 0; i < ideas.length; i += 1) if (!ideas[i].added) await dcAddIdea(i);
}

// ---------- The edit window ----------
const dcHooksText = (hooks) => (hooks || []).join('\n');
const dcShotsText = (shots) => (shots || []).map((s) => (s.capture ? `${s.name} — ${s.capture}` : s.name)).join('\n');
function dcParseShots(textValue) {
  return String(textValue || '').split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
    const m = /\s+[—–-]\s+/.exec(line);
    return m ? { name: line.slice(0, m.index).trim(), capture: line.slice(m.index + m[0].length).trim() } : { name: line, capture: null };
  });
}

function dcNew() {
  dcState.edit = { id: null, writing: false, fields: { concept_name: '', edit_style: 'music', product_codes: [], idea: '', script: '', hooks: [], shots: [], status: 'idea', assignee: null } };
  dcRenderEdit();
  openModal('dc-modal');
  setTimeout(() => { const el = document.getElementById('dc-f-name'); if (el) el.focus(); }, 50);
}

function dcEdit(id, write) {
  const c = dcCreative(id);
  if (!c) return;
  dcState.edit = { id, writing: false, fields: { ...c, product_codes: [...(c.product_codes || [])], hooks: [...(c.hooks || [])], shots: [...(c.shots || [])] } };
  dcRenderEdit();
  openModal('dc-modal');
  if (write) dcWrite();
}

function dcCloseEdit() {
  closeModal('dc-modal');
  dcState.edit = null;
}

// What's typed in the window right now.
function dcReadForm() {
  const e = dcState.edit;
  const val = (id) => { const el = document.getElementById(id); return el ? el.value : ''; };
  const all = dcProducts().map((p) => p.code);
  const ticked = [...document.querySelectorAll('#dc-f-products input[type=checkbox]:checked')].map((x) => x.value);
  Object.assign(e.fields, {
    concept_name: val('dc-f-name').trim(),
    idea: val('dc-f-idea'),
    script: val('dc-f-script'),
    hooks: val('dc-f-hooks').split('\n').map((h) => h.trim()).filter(Boolean),
    shots: dcParseShots(val('dc-f-shots')),
    status: val('dc-f-status') || 'idea',
    assignee: val('dc-f-assignee') || null,
    product_codes: ticked.length === all.length ? [] : ticked,
  });
  return e.fields;
}

function dcSetStyle(style) {
  dcReadForm();
  dcState.edit.fields.edit_style = style;
  dcRenderEdit();
}

function dcToggleAllProducts(on) {
  document.querySelectorAll('#dc-f-products input[type=checkbox]').forEach((x) => { x.checked = on; });
}

function dcRenderEdit() {
  const e = dcState.edit;
  if (!e) return;
  const f = e.fields;
  const style = DC_STYLES[f.edit_style] || DC_STYLES.music;
  const products = dcProducts();
  const codes = f.product_codes || [];
  const isTicked = (code) => !codes.length || codes.includes(code);
  document.getElementById('dc-modal-title').textContent = e.id ? 'Whole drop creative' : 'New whole drop creative';
  document.getElementById('dc-modal-body').innerHTML = `
    <div class="dc-form">
      <div class="dc-ai-bar">
        <span>${e.writing ? '<span class="dc-spinner"></span>Claude is writing it up (about 20 seconds)…' : 'Let Claude write the idea, script, hooks and shot list from this drop\'s products. You can change anything before saving.'}</span>
        <button type="button" class="btn btn-primary btn-sm" onclick="dcWrite()" ${e.writing || !dcState.data.ai.configured ? 'disabled' : ''}>✨ Write it with AI</button>
      </div>
      <label class="dc-label" for="dc-f-name">Name</label>
      <input type="text" id="dc-f-name" class="dc-input" value="${dcAttr(f.concept_name)}" placeholder="e.g. Rug drop (all styles)">
      <div class="dc-label">Edit style</div>
      <div class="dc-seg" role="radiogroup">${Object.entries(DC_STYLES).map(([k, s]) => `<button type="button" role="radio" aria-checked="${f.edit_style === k}" class="dc-seg-btn${f.edit_style === k ? ' on' : ''}" onclick="dcSetStyle('${k}')">${s.icon} ${s.label}</button>`).join('')}</div>
      <div class="dc-label">Products in it <button type="button" class="dc-link" onclick="dcToggleAllProducts(true)">all</button> <button type="button" class="dc-link" onclick="dcToggleAllProducts(false)">none</button></div>
      <div class="dc-product-picks" id="dc-f-products">${products.map((p) => `
        <label class="dc-product-pick">
          <input type="checkbox" value="${dcAttr(p.code)}" ${isTicked(p.code) ? 'checked' : ''}>
          ${p.image ? `<img src="${dcAttr(p.image)}" alt="" loading="lazy">` : '<span class="dc-thumb-none"></span>'}
          <span>${escapeHtml(p.name)}</span>
        </label>`).join('')}</div>
      <label class="dc-label" for="dc-f-idea">The idea</label>
      <textarea id="dc-f-idea" class="dc-input" rows="2" placeholder="What happens in the ad, in a sentence or two">${escapeHtml(f.idea || '')}</textarea>
      <label class="dc-label" for="dc-f-script">${style.script} <span class="dc-hint">${style.scriptHint}</span></label>
      <textarea id="dc-f-script" class="dc-input" rows="6">${escapeHtml(f.script || '')}</textarea>
      <label class="dc-label" for="dc-f-hooks">Hooks <span class="dc-hint">${f.edit_style === 'talking' ? 'Opening lines, one per line' : 'On-screen text, one per line. The AI video maker uses these word for word.'}</span></label>
      <textarea id="dc-f-hooks" class="dc-input" rows="5">${escapeHtml(dcHooksText(f.hooks))}</textarea>
      <label class="dc-label" for="dc-f-shots">What to shoot <span class="dc-hint">One shot per line: shot — how to get it</span></label>
      <textarea id="dc-f-shots" class="dc-input" rows="6">${escapeHtml(dcShotsText(f.shots))}</textarea>
      <div class="dc-form-row">
        <div><label class="dc-label" for="dc-f-status">Status</label>
          <select id="dc-f-status" class="dc-input">${DC_STATUSES.map(([k, l]) => `<option value="${k}"${f.status === k ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
        <div><label class="dc-label" for="dc-f-assignee">Assigned to</label>
          <select id="dc-f-assignee" class="dc-input"><option value="">Unassigned</option>${DC_PEOPLE.map((p) => `<option value="${p}"${f.assignee === p ? ' selected' : ''}>${p}</option>`).join('')}</select></div>
      </div>
    </div>
    <div class="modal-footer dc-footer">
      ${e.id ? '<button type="button" class="btn btn-ghost dc-delete" onclick="dcDelete()">Delete</button>' : ''}
      <span class="dc-footer-gap"></span>
      <button type="button" class="btn btn-ghost" onclick="dcCloseEdit()">Cancel</button>
      <button type="button" class="btn btn-primary" id="dc-save" onclick="dcSave()">Save</button>
    </div>`;
}

async function dcSave() {
  const e = dcState.edit;
  const f = dcReadForm();
  if (!f.concept_name) { toast('Give it a name.', true); return; }
  const body = { concept_name: f.concept_name, edit_style: f.edit_style, product_codes: f.product_codes, idea: f.idea, script: f.script, hooks: f.hooks, shots: f.shots, status: f.status, assignee: f.assignee };
  const btn = document.getElementById('dc-save');
  if (btn) btn.disabled = true;
  try {
    if (e.id) {
      const { creative } = await api(`/drop-creatives/${e.id}`, { method: 'PUT', body: JSON.stringify(body) });
      const i = dcState.data.creatives.findIndex((c) => c.id === e.id);
      if (i >= 0) dcState.data.creatives[i] = creative;
    } else {
      const { creative } = await api('/drop-creatives', { method: 'POST', body: JSON.stringify({ drop_id: dcState.dropId, ...body, source: e.source || 'team' }) });
      dcState.data.creatives.push(creative);
    }
    dcCloseEdit();
    dcRender();
    toast('Saved.');
  } catch (err) {
    if (btn) btn.disabled = false;
    toast(err.message, true);
  }
}

async function dcDelete() {
  const e = dcState.edit;
  if (!e || !e.id) return;
  if (!(await confirmDialog(`Delete "${e.fields.concept_name}"? Any AI ads already made for it stay in Dropbox.`))) return;
  try {
    await api(`/drop-creatives/${e.id}`, { method: 'DELETE' });
    dcState.data.creatives = dcState.data.creatives.filter((c) => c.id !== e.id);
    if (dcState.adsOpen === e.id) dcState.adsOpen = null;
    dcCloseEdit();
    dcRender();
  } catch (err) {
    toast(err.message, true);
  }
}

// ✨ Write it with AI: fills the window (nothing is saved until Save). A new one is saved first so it has an id.
async function dcWrite() {
  const e = dcState.edit;
  if (!e || e.writing) return;
  const f = dcReadForm();
  if (!f.concept_name) { toast('Give it a name first, so Claude knows what to write.', true); return; }
  if (!e.id) {
    const made = await dcCreate({ concept_name: f.concept_name, edit_style: f.edit_style, product_codes: f.product_codes, idea: f.idea || null });
    if (!made) return;
    e.id = made.id;
  }
  e.writing = true;
  dcRenderEdit();
  try {
    const { written } = await api(`/drop-creatives/${e.id}/write`, { method: 'POST', body: JSON.stringify({ concept_name: f.concept_name, edit_style: f.edit_style, idea: f.idea, product_codes: f.product_codes }) });
    if (dcState.edit !== e) return;
    Object.assign(e.fields, {
      idea: written.idea || f.idea,
      script: written.script || f.script,
      hooks: written.hooks.length ? written.hooks : f.hooks,
      shots: written.shots.length ? written.shots : f.shots,
    });
  } catch (err) {
    toast(err.message, true);
  }
  if (dcState.edit !== e) return;
  e.writing = false;
  dcRenderEdit();
}

// ---------- ✨ Make ads (music edits) ----------
async function dcOpenMake(id) {
  dcState.make = { id, footage: null, loading: true, error: null, songs: [], starting: false };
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
  const products = dcProducts();
  const codes = c.product_codes || [];
  const featured = codes.length ? products.filter((p) => codes.includes(p.code)) : products;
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
  const canStart = f && f.videos > 0 && !m.starting && !uploading && !(job && dcBusy(job));
  body.innerHTML = `
    <ol class="dc-steps">
      <li><strong>Put all the footage for this ad in its Dropbox folder</strong> (every product in one folder is fine: the AI sorts the clips).
        ${folder}</li>
      <li><strong>Songs (optional).</strong> Upload up to ${d.max_songs}, or drop them in the folder beside the footage. With none, it uses songs from example ads, then older WNDRR ads.
        <div class="dc-songs">${m.songs.map((s, i) => `<span class="dc-song">${escapeHtml(s.name)} ${s.uploading ? '(uploading…)' : s.error ? `<span class="dc-failed-inline">(${escapeHtml(s.error)})</span>` : '✓'} <button type="button" class="dc-x" onclick="dcRemoveSong(${i})" aria-label="Remove">&times;</button></span>`).join('')}
          ${m.songs.length < d.max_songs ? `<label class="btn btn-ghost btn-sm dc-upload">+ Upload songs<input type="file" accept="audio/*,video/*" multiple hidden onchange="dcAddSongs(this.files)"></label>` : ''}</div></li>
      <li><strong>Anything else for the AI? (optional)</strong>
        <textarea id="dc-make-notes" class="dc-input" rows="2" placeholder="e.g. end on all the tees laid out together"></textarea></li>
    </ol>
    <div class="dc-make-note">The AI uses clips of every product in this creative (${featured.length}: ${escapeHtml(featured.map((p) => p.name).join(', '))})${(c.hooks || []).length ? ` and your ${c.hooks.length} hook${c.hooks.length === 1 ? '' : 's'} word for word` : ', and writes its own hooks (add yours in the edit window to use them)'}. 5 ads land in ${f ? `<code>${escapeHtml(f.out_label)}</code>` : 'Dropbox'} and show here to watch and pick.</div>
    ${d.worker && !d.worker.online ? '<div class="dc-warn">The cloud video maker is offline right now. Your ads start as soon as it\'s back.</div>' : ''}
    ${job && dcBusy(job) ? `<div class="dc-making"><span class="dc-spinner"></span>${escapeHtml(job.progress || 'Making ads')} <button type="button" class="btn btn-ghost btn-sm" onclick="dcCancel(${job.id})">Stop</button></div>` : ''}
    <div class="modal-footer">
      <button type="button" class="btn btn-ghost" onclick="dcCloseMake()">Close</button>
      <button type="button" class="btn btn-primary" onclick="dcMakeAds()" ${canStart ? '' : 'disabled'}>✨ Make 5 ads</button>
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

function dcRemoveSong(i) {
  dcState.make.songs.splice(i, 1);
  dcRenderMake();
}

async function dcMakeAds() {
  const m = dcState.make;
  if (!m || m.starting) return;
  m.starting = true;
  const notesEl = document.getElementById('dc-make-notes');
  const notes = notesEl ? notesEl.value : '';
  dcRenderMake();
  try {
    await api(`/drop-creatives/${m.id}/make-ads`, { method: 'POST', body: JSON.stringify({ music_paths: m.songs.filter((s) => s.path).map((s) => s.path), notes }) });
    toast(dcState.data.worker && dcState.data.worker.online ? 'Started. Your ads are being made (about 5 to 10 minutes).' : 'Queued. It starts when the video maker is back.');
    dcState.adsOpen = m.id;
    m.starting = false;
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

// ---------- The ads made, under the cards ----------
function dcToggleAds(id) {
  dcState.adsOpen = dcState.adsOpen === id ? null : id;
  dcRender();
}

function dcToggleEarlier(id) {
  if (dcState.showEarlier.has(id)) dcState.showEarlier.delete(id);
  else dcState.showEarlier.add(id);
  dcRender();
}

function dcRunHtml(job) {
  const when = new Date(job.created_at).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const status = dcBusy(job) ? `<span class="dc-spinner"></span>${escapeHtml(job.progress || 'Making ads')}`
    : job.status === 'failed' ? `<span class="dc-failed-inline">Failed: ${escapeHtml(job.error || '')}</span>`
      : job.status === 'cancelled' ? 'Stopped' : `${(job.videos || []).length} ads${job.requested_by ? ` · by ${escapeHtml(job.requested_by)}` : ''}`;
  const tiles = (job.videos || []).length && typeof aibTileHtml === 'function' ? `<div class="aib-grid dc-tiles">${job.videos.map(aibTileHtml).join('')}</div>` : '';
  return `<div class="dc-run"><div class="dc-run-head"><strong>Run ${job.id}</strong> · ${when} · ${status}</div>${tiles}</div>`;
}

function dcAdsPanelHtml() {
  const id = dcState.adsOpen;
  const c = id && dcCreative(id);
  if (!c) return '';
  const jobs = dcJobsFor(id);
  if (!jobs.length) return '';
  const [latest, ...earlier] = jobs;
  const showEarlier = dcState.showEarlier.has(id);
  return `<div class="dc-ads">
    <div class="dc-ads-head"><strong>AI ads: ${escapeHtml(c.concept_name)}</strong><span class="dc-muted">Tick Pick on the ones worth keeping. The full-size files are in Dropbox.</span><button type="button" class="dc-x" onclick="dcToggleAds(${id})" aria-label="Close">&times;</button></div>
    ${dcRunHtml(latest)}
    ${earlier.length ? `<button type="button" class="dc-link" onclick="dcToggleEarlier(${id})">${showEarlier ? 'Hide' : 'Show'} ${earlier.length} earlier run${earlier.length === 1 ? '' : 's'}</button>${showEarlier ? earlier.map(dcRunHtml).join('') : ''}` : ''}
  </div>`;
}
