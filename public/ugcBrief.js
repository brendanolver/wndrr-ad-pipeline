// The creator-facing UGC brief (docs/ugc-module.md). One function builds what the creator sees, as blocks for the preview and as the plain text
// that "Copy brief" copies, so the two can never differ. Used by public/ugc.js in the browser and by the tests in Node (test/ugcBrief.test.js).
// Only the sections that are ticked are shared; an unticked section keeps its text but is never shown or copied. Internal rates, payment notes
// and addresses are never part of it: only what the model below is given.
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
    { key: 'dos_donts', label: "Do & don't" },
    { key: 'captions', label: 'Captions' },
  ];
  const KEYS = SECTIONS.map((s) => s.key);
  const HOOKS_ONLY = ['hooks'];

  const clean = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  const list = (a) => (Array.isArray(a) ? a.map(clean).filter(Boolean) : []);
  const beats = (a) => (Array.isArray(a) ? a.map((b) => ({ beat: clean(b && b.beat), line: clean(b && b.line), shot: clean(b && b.shot) })).filter((b) => b.line || b.shot) : []);
  const notes = (v) => String(v == null ? '' : v).replace(/\r\n?/g, '\n').split('\n').map((l) => l.trim()).filter(Boolean);

  function hasText(brief, key) {
    const b = brief || {};
    if (key === 'hooks') return list(b.hooks).length > 0;
    if (key === 'script') return beats(b.script).length > 0;
    if (key === 'shots') return list(b.shots).length > 0;
    if (key === 'dos_donts') return list(b.dos).length > 0 || list(b.donts).length > 0;
    if (key === 'captions') return list(b.caption_ideas).length > 0;
    return false;
  }

  // The sections shared: the saved choice, or for a job made before sections could be chosen (null) every section with text, as it was then.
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

  // model: { title, creatorName, deliverables ("2 UGC videos + raw footage"), due ("22 Dec"), products: ["THEME PANEL TEE (S) × 1"], brief, sections,
  // mention, avoid }. Returns { head: [lines], blocks: [{ key, label, kind, items | pairs | lines }] }.
  function build(model) {
    const m = model || {};
    const b = m.brief || {};
    const on = new Set(sectionsOf(m.sections, b));
    const blocks = [];
    if (on.has('hooks') && list(b.hooks).length) blocks.push({ key: 'hooks', label: 'Hooks', kind: 'numbered', items: list(b.hooks) });
    if (on.has('script') && beats(b.script).length) blocks.push({ key: 'script', label: 'Script', kind: 'beats', items: beats(b.script) });
    if (on.has('shots') && list(b.shots).length) blocks.push({ key: 'shots', label: 'Shots', kind: 'list', items: list(b.shots) });
    if (on.has('dos_donts') && (list(b.dos).length || list(b.donts).length)) blocks.push({ key: 'dos_donts', label: "Do & don't", kind: 'pairs', dos: list(b.dos), donts: list(b.donts) });
    if (on.has('captions') && list(b.caption_ideas).length) blocks.push({ key: 'captions', label: 'Captions', kind: 'list', items: list(b.caption_ideas) });
    if (notes(m.mention).length) blocks.push({ key: 'mention', label: 'Things to mention', kind: 'lines', items: notes(m.mention) });
    if (notes(m.avoid).length) blocks.push({ key: 'avoid', label: 'Things not to mention', kind: 'lines', items: notes(m.avoid) });
    const first = clean(m.creatorName).split(' ')[0];
    const head = [
      clean(m.title),
      [first ? `For ${first}` : '', clean(m.deliverables), m.due ? `Due ${clean(m.due)}` : ''].filter(Boolean).join(' · '),
      ...(m.products && m.products.length ? [`${m.products.length === 1 ? 'Product' : 'Products'}: ${m.products.map(clean).join(', ')}`] : []),
    ].filter(Boolean);
    return { head, blocks };
  }

  const beatText = (x) => `${x.beat ? `${x.beat}: ` : ''}${x.line}${x.shot ? ` (${x.shot})` : ''}`;

  // Exactly what the preview shows, as plain text. Empty when there is nothing to share.
  function toText(model) {
    const { head, blocks } = build(model);
    if (!blocks.length) return '';
    const out = [...head];
    blocks.forEach((bl) => {
      out.push('', bl.label.toUpperCase());
      if (bl.kind === 'numbered') bl.items.forEach((t, i) => out.push(`${i + 1}. ${t}`));
      else if (bl.kind === 'beats') bl.items.forEach((x) => out.push(beatText(x)));
      else if (bl.kind === 'pairs') {
        if (bl.dos.length) out.push('Do:', ...bl.dos.map((t) => `- ${t}`));
        if (bl.donts.length) out.push("Don't:", ...bl.donts.map((t) => `- ${t}`));
      } else if (bl.kind === 'lines') bl.items.forEach((t) => out.push(t));
      else bl.items.forEach((t) => out.push(`- ${t}`));
    });
    return out.join('\n');
  }

  const isEmpty = (model) => build(model).blocks.length === 0;

  // For the job page's Brief card: "Hooks only" and "3 hooks · 2 mention notes".
  function summary(model) {
    const m = model || {};
    const b = m.brief || {};
    const on = sectionsOf(m.sections, b);
    const mode = modeOf(on);
    const name = mode === 'hooks_only' ? 'Hooks only' : mode === 'full' ? 'Full brief' : on.length ? SECTIONS.filter((s) => on.includes(s.key)).map((s) => s.label).join(', ') : 'Nothing ticked';
    const n = (count, one, many) => (count ? `${count} ${count === 1 ? one : many}` : '');
    const bits = [
      on.includes('hooks') ? n(list(b.hooks).length, 'hook', 'hooks') : '',
      on.includes('script') ? n(beats(b.script).length, 'beat', 'beats') : '',
      on.includes('shots') ? n(list(b.shots).length, 'shot', 'shots') : '',
      n(notes(m.mention).length, 'mention note', 'mention notes'),
      n(notes(m.avoid).length, "don't-mention note", "don't-mention notes"),
    ].filter(Boolean);
    return { mode, name, detail: bits.join(' · ') };
  }

  return { SECTIONS, KEYS, HOOKS_ONLY, sectionsOf, modeOf, hasText, build, toText, isEmpty, summary };
}));
