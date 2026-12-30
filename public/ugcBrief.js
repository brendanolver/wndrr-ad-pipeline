// The creator-facing UGC brief (docs/ugc-module.md). One function builds what the creator sees, as blocks for the preview and as the plain text
// that "Copy brief" copies, so the two can never differ. Used by public/ugc.js in the browser and by the server and tests in Node.
// v2.9.4: a brief is hooks, "What to include" points and "Things not to mention", plus an optional script and caption ideas, the WNDRR Do's & don'ts,
// any shared reference links and brand notes, and the products. Shots are no longer part of a brief: stored ones are kept but never shown or copied.
// The stored `brief_sections` still says which optional parts are shared, so a part someone switched off in an older brief stays unshared.
// v3.3.1: the approved Creator Guide now covers the brand, the general do's and don'ts and how to film, so a brief is only what is personal to this
// creator: who it is for, the concept, one creative direction, what to send, and the optional parts someone added. `creatorDoc` is that, for the
// combined PDF; `build` gives the same content as blocks for the preview and "Copy brief". A model with `guided` false (a brief sent before
// v3.3.1) still reads exactly as it did then, with its own Do's & don'ts.
// Internal things (the fee, payment, owner, the brief's title, the AI instructions, addresses) are never part of it.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ugcBrief = api;
}(typeof self !== 'undefined' ? self : this, () => {
  'use strict';

  // The stored section keys (brief_sections). 'shots' is kept so older briefs still validate; it is never shared.
  const SECTIONS = [
    { key: 'hooks', label: 'Hooks' },
    { key: 'script', label: 'Script' },
    { key: 'shots', label: 'Shots' },
    { key: 'dos_donts', label: "Do's & don'ts" },
    { key: 'captions', label: 'Caption ideas' },
  ];
  const KEYS = SECTIONS.map((s) => s.key);
  // What a new brief shares: its hooks and the WNDRR Do's & don'ts it is filled with. A script or captions are added when someone asks for them.
  const DEFAULT_SECTIONS = ['hooks', 'dos_donts'];
  const RAW_LINE = 'Please supply all raw footage alongside your edited videos.';

  // The creative angles from WNDRR's Content Creation Brief. Styling is the existing STYLING concept; the other three are UGC angles only.
  // `guide` is the angle's shot sequence from that brief, given to Claude when it drafts.
  const ANGLES = [
    { key: 'problem_solution', label: 'Problem / solution', guide: 'Open on a familiar frustration (like a fit issue), show the WNDRR piece on-body as the answer, then finish with a full outfit.' },
    { key: 'product_discovery', label: 'Product discovery', guide: 'Introduce WNDRR naturally, as a brand they came across: talk to camera, a quick try-on, close-ups, then the finished look.' },
    { key: 'product_demo', label: 'Product demonstration', guide: 'Show what the garment really looks like: neckline and fabric details, front and side fit, movement, then styling.' },
    { key: 'styling', label: 'Styling / outfit inspiration', concept: 'STYLING', guide: 'A few quick outfit changes using the same hero product, to show how versatile it is.' },
  ];
  const angleOf = (key) => ANGLES.find((a) => a.key === key) || null;

  // "IKEA STORE TRY ON" → "IKEA store try on". For showing the shared concept names; the stored value never changes.
  const KEEP_CAPS = new Set(['WNDRR', 'UGC', 'IKEA', 'AUD', 'DPA', 'GWP', 'GIF', 'POV', 'BTS', 'OOTD', 'AI', 'TV', 'UK', 'US', 'AU', 'NZ']);
  function sentenceCase(name) {
    const words = String(name == null ? '' : name).trim().split(/\s+/).filter(Boolean);
    return words.map((w, i) => {
      if (w === w.toUpperCase() && KEEP_CAPS.has(w.replace(/[^A-Za-z]/g, '').toUpperCase())) return w;
      const low = w.toLowerCase();
      return i === 0 ? low.charAt(0).toUpperCase() + low.slice(1) : low;
    }).join(' ');
  }

  const clean = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  const list = (a) => (Array.isArray(a) ? a.map(clean).filter(Boolean) : []);
  // Script steps: { beat (an optional short name), line }. A step's old `shot` is kept in storage but never shown.
  const steps = (a) => (Array.isArray(a) ? a.map((b) => ({ beat: clean(b && b.beat), line: clean(b && b.line) })).filter((b) => b.line) : []);
  // One point per line. A bullet someone typed ("- ", "• ", "1.") is dropped, so it isn't doubled.
  const points = (v) => String(v == null ? '' : v).replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/^\s*(?:[-•*·]|\d+[.)])\s+/, '').trim()).filter(Boolean);
  // v3.0.1: a reference link counts when it is a complete web link: http(s)://, a site name with a dot, no spaces. The builder, the copied text,
  // the PDF and the server all use this one rule, so a link the builder accepts is the link the creator gets. Returns the link, or ''.
  function refUrl(v) {
    const t = String(v == null ? '' : v).trim();
    if (!/^https?:\/\/\S+$/i.test(t)) return '';
    try {
      const u = new URL(t);
      return (u.protocol === 'https:' || u.protocol === 'http:') && /^[^.\s]+(\.[^.\s]+)+$/.test(u.hostname) ? t : '';
    } catch (_) { return ''; }
  }
  // What is wrong with one reference row, in words for beside its field: '' when it is fine or empty (an empty row is simply left out).
  // field: 'url' or 'label', the box the message belongs beside.
  function refProblem(r) {
    const url = String((r && r.url) || '').trim();
    const label = clean(r && r.label);
    if (!url) return label ? { field: 'url', message: 'Add the link for this label, or clear the label.' } : null;
    if (refUrl(url)) return null;
    if (!/^https?:\/\//i.test(url)) return { field: 'url', message: 'Start the link with https://' };
    return { field: 'url', message: "This isn't a complete web link. Check it, or copy it again from the browser." };
  }
  const refs = (a) => (Array.isArray(a) ? a.map((r) => ({ url: refUrl(r && r.url), label: clean(r && r.label) })).filter((r) => r.url) : []);

  // Text someone wrote over several lines, tidied at its ends only.
  const written = (v) => String(v == null ? '' : v).replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').trim();
  // A brief's scripts as written text. An older brief's step-by-step script (shared only when its section was on) reads as one script.
  function scriptsOf(brief, sections) {
    const b = brief || {};
    const own = (Array.isArray(b.scripts) ? b.scripts : []).map((x) => ({ title: clean(x && x.title), text: written(x && x.text) })).filter((x) => x.text);
    if (own.length) return own;
    const old = sectionsOf(sections, b).includes('script') ? steps(b.script) : [];
    return old.length ? [{ title: '', text: old.map((x) => (x.beat ? `${x.beat}: ${x.line}` : x.line)).join('\n') }] : [];
  }

  function hasText(brief, key) {
    const b = brief || {};
    if (key === 'hooks') return list(b.hooks).length > 0;
    if (key === 'script') return steps(b.script).length > 0;
    if (key === 'shots') return list(b.shots).length > 0 || (Array.isArray(b.script) && b.script.some((x) => clean(x && x.shot)));
    if (key === 'dos_donts') return list(b.dos).length > 0 || list(b.donts).length > 0;
    if (key === 'captions') return list(b.caption_ideas).length > 0;
    return false;
  }

  // The sections shared: the saved choice, or for a brief made before sections could be chosen (null) every section with text, as it was then.
  function sectionsOf(sections, brief) {
    if (Array.isArray(sections)) return KEYS.filter((k) => sections.includes(k));
    return KEYS.filter((k) => hasText(brief, k));
  }

  // "Heavy Weight Tee · Black · S · Qty 1". A product is { name, colour, size, quantity } (or already a line of text).
  function productText(p) {
    if (typeof p === 'string') return clean(p);
    if (!p) return '';
    return [clean(p.name), clean(p.colour), clean(p.size), p.quantity ? `Qty ${p.quantity}` : ''].filter(Boolean).join(' · ');
  }

  // model: { creatorName, deliverables ("1 edited video + raw footage"), due ("24 Dec"), raw (raw footage requested), brief, sections,
  //          include ("What to include", one point per line; `mention` is the same thing under its old name), avoid ("Things not to mention"),
  //          brandNotes (only when included), references ([{ url, label }]; v3.0.1: always shared, only complete links), products ([{ name, colour, size, quantity, style }]) }.
  //          A product's photo is found by its style code (the colour is part of it), so the preview, the PDF and the page show the same one.
  // Returns { head: [lines], blocks: [{ key, label, kind, items }], foot: [lines] }. Hooks and the brief's points come first, then the optional
  // script and captions, then the Do's & don'ts, references, brand notes and products. Empty parts are left out entirely.
  function build(model) {
    const m = model || {};
    if (m.guided) return buildGuided(m);
    const b = m.brief || {};
    const on = new Set(sectionsOf(m.sections, b));
    const blocks = [];
    const push = (key, label, kind, items) => { if (items.length) blocks.push({ key, label, kind, items }); };
    if (on.has('hooks')) push('hooks', 'Hooks', 'list', list(b.hooks));
    push('include', 'What to include', 'list', points(m.include !== undefined ? m.include : m.mention));
    push('avoid', 'Things not to mention', 'list', points(m.avoid));
    if (on.has('script')) push('script', 'Script', 'steps', steps(b.script));
    if (on.has('captions')) push('captions', 'Caption ideas', 'list', list(b.caption_ideas));
    if (on.has('dos_donts')) {
      const dos = list(b.dos);
      const donts = list(b.donts);
      if (dos.length || donts.length) blocks.push({ key: 'dos_donts', label: "Do's & don'ts", kind: 'guidelines', items: [...dos, ...donts], dos, donts });
    }
    push('references', 'Reference examples', 'links', refs(m.references));
    push('brand', 'Brand notes', 'lines', points(m.brandNotes));
    const products = (m.products || []).map((p) => ({ text: productText(p), style: (p && p.style) || null })).filter((p) => p.text);
    push('products', 'Products', 'products', products);
    const first = clean(m.creatorName).split(' ')[0];
    const head = [
      'WNDRR',
      first ? `${first}'s brief` : 'Your WNDRR brief',
      [clean(m.deliverables), m.due ? `Due ${clean(m.due)}` : ''].filter(Boolean).join(' · '),
    ].filter(Boolean);
    const foot = m.raw ? [RAW_LINE] : [];
    return { head, blocks, foot };
  }

  // ---------- v3.3.1: the brief that goes with the Creator Guide ----------
  // What the creator hands over, in the PDF's words.
  function sendList(m) {
    const videos = Number(m.videos) || 0;
    const hooks = Number(m.hookVariations) || 0;
    return [
      videos ? `${videos} edited vertical video${videos === 1 ? '' : 's'}` : '',
      hooks ? `${hooks} additional hook variation${hooks === 1 ? '' : 's'}` : '',
      m.raw ? 'Original raw footage' : '',
      m.cleanEdit ? `Clean edit${videos === 1 ? '' : 's'} without captions` : '',
      ...points(m.extra),
    ].filter(Boolean);
  }
  const titled = (v) => clean(v).split(' ').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  const sizeText = (v) => { const t = clean(v); return !t ? '' : /^(size|one|os|free)\b/i.test(t) ? (/^os$/i.test(t) ? 'One size' : t) : `Size ${t}`; };
  // "WNDRR Creative Brief - Ben Henaway.pdf", in plain letters so every mail app shows it as it is.
  function pdfName(name) {
    const safe = String(name || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9 '&.-]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^[. ]+|[. ]+$/g, '').slice(0, 80);
    return `WNDRR Creative Brief${safe ? ` - ${safe}` : ''}.pdf`;
  }
  // Everything on the personalised pages, and nothing else (lib/ugc/creatorPdf.js draws it).
  function creatorDoc(model) {
    const m = model || {};
    const b = m.brief || {};
    const on = new Set(sectionsOf(m.sections, b));
    return {
      name: clean(m.creatorName), due: longDay(m.dueOn), audience: clean(m.audience), concept: clean(m.concept), direction: written(m.creative),
      deliverables: sendList(m),
      products: (m.products || []).map((p) => ({ name: titled(p.name), detail: [titled(p.colour), sizeText(p.size), Number(p.quantity) > 1 ? `Qty ${p.quantity}` : ''].filter(Boolean).join(' · ') })).filter((p) => p.name),
      hooks: on.has('hooks') ? list(b.hooks) : [],
      scripts: scriptsOf(b, m.sections),
      notes: points(m.include), avoid: points(m.avoid),
      captions: on.has('captions') ? list(b.caption_ideas) : [],
      references: refs(m.references),
    };
  }
  function buildGuided(m) {
    const d = creatorDoc(m);
    const blocks = [];
    const push = (key, label, kind, items) => { if (items.length) blocks.push({ key, label, kind, items }); };
    push('products', 'Products', 'products', (m.products || []).map((p) => ({ text: productText(p && p.name ? { ...p, name: titled(p.name), colour: titled(p.colour) } : p), style: (p && p.style) || null })).filter((p) => p.text));
    push('audience', 'Target audience', 'lines', d.audience ? [d.audience] : []);
    push('concept', 'Concept', 'lines', d.concept ? [d.concept] : []);
    push('creative', 'Creative direction', 'lines', d.direction ? d.direction.split('\n').map((t) => t.trim()).filter(Boolean) : []);
    push('hooks', d.hooks.length === 1 ? 'Suggested hook' : 'Suggested hooks', 'list', d.hooks);
    push('deliverables', 'Deliverables', 'list', d.deliverables);
    d.scripts.forEach((x, i) => push(d.scripts.length > 1 ? `script${i + 1}` : 'script', `Script${d.scripts.length > 1 ? ` ${i + 1}` : ''}${x.title ? `: ${x.title}` : ''}`, 'lines', x.text.split('\n').map((t) => t.trim()).filter(Boolean)));
    push('include', 'Specific notes', 'list', d.notes);
    push('avoid', 'Things to avoid', 'list', d.avoid);
    push('captions', 'Caption ideas', 'list', d.captions);
    push('references', 'References', 'links', d.references);
    const first = d.name.split(' ')[0];
    return { head: ['WNDRR', first ? `${first}'s creative brief` : 'Your creative brief', d.due ? `Content due ${d.due}` : ''].filter(Boolean), blocks, foot: [] };
  }

  // A saved brief's model, the same in the browser and on the server (the brief PDF and its sent record are made from it). today: 'YYYY-MM-DD'
  // (Melbourne), so a due date this year reads "24 Dec" and another year's "24 Dec 2027". Only creator-facing fields are read.
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function dayText(v, today) {
    if (!v) return '';
    const [y, mo, d] = String(v).slice(0, 10).split('-').map(Number);
    if (!y || !mo || !d) return '';
    return `${d} ${MONTHS[mo - 1]}${today && String(y) === String(today).slice(0, 4) ? '' : ` ${y}`}`;
  }
  const LONG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  // "15 January 2027", as the brief and its email write the due date.
  function longDay(v) {
    const [y, mo, d] = String(v == null ? '' : v).slice(0, 10).split('-').map(Number);
    return y && mo && d && mo <= 12 ? `${d} ${LONG_MONTHS[mo - 1]} ${y}` : '';
  }
  // "2 edited videos + raw footage". more (v3.3.1): { hooks, clean }, when they are asked for.
  const deliverablesText = (videos, raw, more = {}) => {
    const n = Number(videos) || 1;
    const h = Number(more.hooks) || 0;
    return [`${n} edited video${n === 1 ? '' : 's'}`, h ? `${h} extra hook${h === 1 ? '' : 's'}` : '', raw ? 'raw footage' : '', more.clean ? `clean edit${n === 1 ? '' : 's'}` : ''].filter(Boolean).join(' + ');
  };
  // The concept in the creator's words: the angle's name, or the shared concept's in sentence case.
  const conceptText = (angle, concept) => { const a = angleOf(angle); return a ? a.label : concept ? sentenceCase(concept) : ''; };
  const productView = (p) => ({ name: p.product_name ? sentenceCase(p.product_name) : p.style_code, colour: p.colour ? sentenceCase(p.colour) : p.colour, size: p.size, quantity: p.quantity, style: p.style_code || null });
  // v3.3.1: a brief not sent yet, or saved or sent in the new form, goes with the Creator Guide. One sent before keeps its old reading.
  const isGuided = (j) => Number(j.brief_format) === 2 || !j.brief_sent_at;
  function jobModel(j, { today } = {}) {
    return {
      guided: isGuided(j), dueOn: j.due_date || '', audience: j.audience || '', concept: conceptText(j.angle, j.concept), creative: j.creative_direction || '',
      videos: j.videos_requested, hookVariations: j.hook_variations || 0, cleanEdit: Boolean(j.clean_edit), extra: j.extra_deliverables || '',
      creatorName: j.creator_name, deliverables: deliverablesText(j.videos_requested, j.raw_footage), due: j.due_date ? dayText(j.due_date, today) : '', raw: Boolean(j.raw_footage),
      brief: j.brief || {}, sections: j.brief_sections, include: j.mention_notes, avoid: j.avoid_notes,
      // v3.0.1: every saved reference link is shared, whatever the old "Share these with the creator" tick said (include_references is no longer read)
      brandNotes: j.include_brand_notes ? j.brand_notes : '', references: j.reference_links || [],
      products: (j.products || []).map(productView),
    };
  }

  const stepText = (x, i) => `${i + 1}. ${x.beat ? `${x.beat}: ` : ''}${x.line}`;
  // Nothing to share: no part other than the products (the raw footage line alone isn't a brief).
  const isEmpty = (model) => !build(model).blocks.some((bl) => bl.key !== 'products' && bl.key !== 'deliverables');
  // Something written for this brief, beyond the standard Do's & don'ts and the products: what makes it a brief worth sending.
  const GENERAL = new Set(['products', 'dos_donts', 'deliverables', 'audience', 'concept']);
  const hasSpecifics = (model) => build(model).blocks.some((bl) => !GENERAL.has(bl.key));

  // Exactly what the preview shows, as plain text. Empty when there is nothing to share.
  function toText(model) {
    if (isEmpty(model)) return '';
    const { head, blocks, foot } = build(model);
    const out = [...head];
    const bullets = (a) => a.forEach((t) => out.push(`- ${t}`));
    blocks.forEach((bl) => {
      out.push('', bl.label);
      if (bl.kind === 'steps') bl.items.forEach((x, i) => out.push(stepText(x, i)));
      else if (bl.kind === 'guidelines') {
        if (bl.dos.length) { out.push('Do:'); bullets(bl.dos); }
        if (bl.donts.length) { out.push("Don't:"); bullets(bl.donts); }
      } else if (bl.kind === 'lines') bl.items.forEach((t) => out.push(t));
      else if (bl.kind === 'links') bl.items.forEach((r) => out.push(r.label ? `- ${r.label}: ${r.url}` : `- ${r.url}`));
      else if (bl.kind === 'products') bullets(bl.items.map((p) => p.text));
      else bullets(bl.items);
    });
    if (foot.length) out.push('', ...foot);
    return out.join('\n');
  }

  // For the brief page's Brief card: "Hooks, what to include, do's & don'ts" and "2 hooks · 3 points".
  function summary(model) {
    const { blocks } = build(model);
    const parts = blocks.filter((bl) => bl.key !== 'products' && bl.key !== 'deliverables');
    const name = parts.length ? parts.map((bl, i) => (i === 0 ? bl.label : bl.label.charAt(0).toLowerCase() + bl.label.slice(1))).join(', ') : 'Nothing written yet';
    const count = (key) => { const bl = blocks.find((x) => x.key === key); return bl ? bl.items.length : 0; };
    const n = (c, one, many) => (c ? `${c} ${c === 1 ? one : many}` : '');
    const detail = [n(count('hooks'), 'hook', 'hooks'), n(count('include'), 'point', 'points'), n(count('script'), 'script step', 'script steps')].filter(Boolean).join(' · ');
    return { name, detail };
  }

  return { SECTIONS, KEYS, DEFAULT_SECTIONS, RAW_LINE, ANGLES, angleOf, sentenceCase, sectionsOf, hasText, points, productText, build, toText, isEmpty, hasSpecifics, summary, dayText, deliverablesText, productView, jobModel, refUrl, refProblem, creatorDoc, pdfName, scriptsOf, conceptText, longDay, isGuided, sendList };
}));
