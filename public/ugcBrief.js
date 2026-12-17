// The creator-facing UGC brief (docs/ugc-module.md). One function builds what the creator sees, as blocks for the preview and as the plain text
// that "Copy brief" copies, so the two can never differ. Used by public/ugc.js in the browser and by the server and tests in Node.
// Only the sections that are switched on are shared; a section switched off keeps its text but is never shown or copied. Brand notes and reference
// examples are shared only when their box is ticked. Internal things (the fee, payment, owner, the brief's title, the angle, "What we want",
// addresses) are never part of it: only what the model below is given.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ugcBrief = api;
}(typeof self !== 'undefined' ? self : this, () => {
  'use strict';

  const SECTIONS = [
    { key: 'hooks', label: 'Hooks' },
    { key: 'script', label: 'Script' },
    { key: 'shots', label: 'Shots' },
    { key: 'dos_donts', label: "Do's & don'ts" },
    { key: 'captions', label: 'Captions' },
  ];
  const KEYS = SECTIONS.map((s) => s.key);
  const HOOKS_ONLY = ['hooks'];
  // What a new brief starts with: hooks, and the WNDRR Do's & don'ts it is filled with.
  const DEFAULT_SECTIONS = ['hooks', 'dos_donts'];

  // The creative angles from WNDRR's Content Creation Brief. Styling is the existing STYLING concept; the other three are UGC angles only.
  // `guide` is the angle's shot sequence from that brief, given to Claude when it drafts.
  const ANGLES = [
    { key: 'problem_solution', label: 'Problem / solution', guide: 'Open on a familiar frustration (like a fit issue), show the WNDRR piece on-body as the answer, then finish with a full outfit.' },
    { key: 'product_discovery', label: 'Product discovery', guide: 'Introduce WNDRR naturally, as a brand they came across: talk to camera, a quick try-on, close-ups, then the finished look.' },
    { key: 'product_demo', label: 'Product demonstration', guide: 'Show what the garment really looks like: neckline and fabric details, front and side fit, movement, then styling.' },
    { key: 'styling', label: 'Styling / outfit inspiration', concept: 'STYLING', guide: 'A few quick outfit changes using the same hero product, to show how versatile it is.' },
  ];
  const angleOf = (key) => ANGLES.find((a) => a.key === key) || null;

  const clean = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  const list = (a) => (Array.isArray(a) ? a.map(clean).filter(Boolean) : []);
  const beats = (a) => (Array.isArray(a) ? a.map((b) => ({ beat: clean(b && b.beat), line: clean(b && b.line), shot: clean(b && b.shot) })).filter((b) => b.line || b.shot) : []);
  const notes = (v) => String(v == null ? '' : v).replace(/\r\n?/g, '\n').split('\n').map((l) => l.trim()).filter(Boolean);
  const refs = (a) => (Array.isArray(a) ? a.map((r) => ({ url: clean(r && r.url), label: clean(r && r.label) })).filter((r) => r.url) : []);

  function hasText(brief, key) {
    const b = brief || {};
    if (key === 'hooks') return list(b.hooks).length > 0;
    if (key === 'script') return beats(b.script).length > 0;
    if (key === 'shots') return list(b.shots).length > 0;
    if (key === 'dos_donts') return list(b.dos).length > 0 || list(b.donts).length > 0;
    if (key === 'captions') return list(b.caption_ideas).length > 0;
    return false;
  }

  // The sections shared: the saved choice, or for a brief made before sections could be chosen (null) every section with text, as it was then.
  function sectionsOf(sections, brief) {
    if (Array.isArray(sections)) return KEYS.filter((k) => sections.includes(k));
    return KEYS.filter((k) => hasText(brief, k));
  }

  // 'hooks_only' | 'full' | 'custom'
  function modeOf(sections) {
    const s = KEYS.filter((k) => (sections || []).includes(k));
    if (s.length === 1 && s[0] === 'hooks') return 'hooks_only';
    if (s.length === KEYS.length) return 'full';
    return 'custom';
  }

  // "Heavy Weight Tee · Black · S · Qty 1". A product is { name, colour, size, quantity } (or already a line of text).
  function productText(p) {
    if (typeof p === 'string') return clean(p);
    if (!p) return '';
    return [clean(p.name), clean(p.colour), clean(p.size), p.quantity ? `Qty ${p.quantity}` : ''].filter(Boolean).join(' · ');
  }

  // model: { creatorName, deliverables ("1 edited video + raw footage"), due ("24 Dec"), brief, sections, mention, avoid,
  //          brandNotes (only when included), references ([{ url, label }], only when included), products ([{ name, colour, size, quantity, image }]) }.
  // Returns { head: [lines], blocks: [{ key, label, kind, items }] }. The products block comes last and alone never makes a brief worth sending.
  function build(model) {
    const m = model || {};
    const b = m.brief || {};
    const on = new Set(sectionsOf(m.sections, b));
    const blocks = [];
    const push = (key, label, kind, items) => { if (items.length) blocks.push({ key, label, kind, items }); };
    if (on.has('hooks')) { const h = list(b.hooks); push('hooks', h.length === 1 ? 'Hook' : 'Hooks', h.length === 1 ? 'lines' : 'numbered', h); }
    if (on.has('script')) push('script', 'Script', 'beats', beats(b.script));
    if (on.has('shots')) push('shots', 'Shots', 'list', list(b.shots));
    if (on.has('captions')) push('captions', 'Captions', 'list', list(b.caption_ideas));
    if (on.has('dos_donts')) { push('dos', 'Do', 'list', list(b.dos)); push('donts', "Don't", 'list', list(b.donts)); }
    push('mention', 'Mention', 'lines', notes(m.mention));
    push('avoid', 'Avoid', 'lines', notes(m.avoid));
    push('brand', 'Brand notes', 'lines', notes(m.brandNotes));
    push('references', 'References', 'links', refs(m.references));
    const products = (m.products || []).map((p) => ({ text: productText(p), image: (p && p.image) || null })).filter((p) => p.text);
    push('products', products.length === 1 ? 'Product' : 'Products', 'products', products);
    const first = clean(m.creatorName).split(' ')[0];
    const head = [
      'WNDRR',
      first ? `${first}'s brief` : 'Your WNDRR brief',
      [clean(m.deliverables), m.due ? `Due ${clean(m.due)}` : ''].filter(Boolean).join(' · '),
    ].filter(Boolean);
    return { head, blocks };
  }

  const beatText = (x) => `${x.beat ? `${x.beat}: ` : ''}${x.line}${x.shot ? ` (${x.shot})` : ''}`;
  const isEmpty = (model) => !build(model).blocks.some((bl) => bl.key !== 'products');
  // Something written for this brief, beyond the standard Do's & don'ts and the products: what makes it a brief worth sending.
  const GENERAL = new Set(['products', 'dos', 'donts']);
  const hasSpecifics = (model) => build(model).blocks.some((bl) => !GENERAL.has(bl.key));

  // Exactly what the preview shows, as plain text. Empty when there is nothing to share.
  function toText(model) {
    if (isEmpty(model)) return '';
    const { head, blocks } = build(model);
    const out = [...head];
    blocks.forEach((bl) => {
      out.push('', bl.label.toUpperCase());
      if (bl.kind === 'numbered') bl.items.forEach((t, i) => out.push(`${i + 1}. ${t}`));
      else if (bl.kind === 'beats') bl.items.forEach((x) => out.push(beatText(x)));
      else if (bl.kind === 'lines') bl.items.forEach((t) => out.push(t));
      else if (bl.kind === 'links') bl.items.forEach((r) => out.push(r.label ? `${r.label}: ${r.url}` : r.url));
      else if (bl.kind === 'products') bl.items.forEach((p) => out.push(p.text));
      else bl.items.forEach((t) => out.push(`- ${t}`));
    });
    return out.join('\n');
  }

  // For the job page's Brief card: "Hooks, Do's & don'ts" and "2 hooks · 1 mention note".
  function summary(model) {
    const m = model || {};
    const b = m.brief || {};
    const on = sectionsOf(m.sections, b);
    const mode = modeOf(on);
    const name = mode === 'hooks_only' ? 'Hooks only' : mode === 'full' ? 'Full brief' : on.length ? SECTIONS.filter((s) => on.includes(s.key)).map((s) => s.label).join(', ') : 'No sections switched on';
    const n = (count, one, many) => (count ? `${count} ${count === 1 ? one : many}` : '');
    const bits = [
      on.includes('hooks') ? n(list(b.hooks).length, 'hook', 'hooks') : '',
      on.includes('script') ? n(beats(b.script).length, 'beat', 'beats') : '',
      on.includes('shots') ? n(list(b.shots).length, 'shot', 'shots') : '',
      n(notes(m.mention).length, 'mention note', 'mention notes'),
      n(notes(m.avoid).length, 'avoid note', 'avoid notes'),
    ].filter(Boolean);
    return { mode, name, detail: bits.join(' · ') };
  }

  return { SECTIONS, KEYS, HOOKS_ONLY, DEFAULT_SECTIONS, ANGLES, angleOf, sectionsOf, modeOf, hasText, productText, build, toText, isEmpty, hasSpecifics, summary };
}));
