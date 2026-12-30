'use strict';
// The creator's ONE brief document (docs/ugc-module.md, "Creator Guide and the combined PDF"): the approved WNDRR Creator Guide with the
// creator's name on its cover, their personalised pages straight after it, then the rest of the guide, numbered as one document.
//
// The guide is the master and is never redrawn: its pages are copied as they are. Only three things are written on them: the name on the cover,
// the page number (the old "03 / 08" is taken out of the page and "04 / 10" put in the same place, size and colour), and, for an inspiration still
// whose original video is known, a link over the picture with a small "Watch video" under it (v3.3.5; the links are kept with the guide, guide.js).
// The personalised pages follow the approved design (30 Dec 2026): 1440 x 810, Barlow Condensed headings, Inter text, the WNDRR logo, black on
// white. Text never shrinks below BODY_MIN: when something doesn't fit it carries on to another page. Empty parts are left out.
// Same brief + same guide = byte-for-byte the same file (no dates or random ids inside), so what was previewed can be checked against what is sent.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { PDFDocument, PDFName, PDFArray, PDFDict, PDFRawStream, PDFString, rgb, decodePDFRawStream, pushGraphicsState, popGraphicsState, concatTransformationMatrix } = require('pdf-lib');
const fontkit = require('@pdf-lib/fontkit');
const { pdfName } = require('../../../public/ugcBrief');

const ASSETS = path.join(__dirname, 'pdfAssets');
let files = null;
const assets = () => {
  if (!files) files = Object.fromEntries(Object.entries({ regular: 'Inter-Regular.ttf', bold: 'Inter-Bold.ttf', head: 'BarlowCondensed-Bold.ttf', logo: 'wndrr-logo-black.png' }).map(([k, f]) => [k, fs.readFileSync(path.join(ASSETS, f))]));
  return files;
};

// The design's page, in its own units. A guide of another size gets the same layout scaled to it.
const W = 1440;
const H = 810;
const LEFT = 64;
const RIGHT = 1376;
const BOTTOM = 78; // text stays above the footer line (y 55)
const BODY_MIN = 24;
const grey = (v) => rgb(v, v, v);
const INK = grey(0.0667);
const SOFT = grey(0.298);
const LINE = grey(0.8157);
const BLACK = grey(0);
const PANEL = grey(0.949);

class GuideError extends Error {}

// ---------- the guide's own page numbers ----------
const NUMBER_RE = /^\s*\d{1,3}\s*\/\s*\d{1,3}\s*$/;
const latin1 = (bytes) => Buffer.from(bytes).toString('latin1');
// The text a BT…ET block shows, when it is written as plain (literal) strings.
function shownText(block) {
  const parts = block.match(/\((?:\\.|[^\\()])*\)/g) || [];
  return parts.map((p) => p.slice(1, -1).replace(/\\([()\\])/g, '$1')).join('');
}
// Where a page writes its "NN / NN": { stream index, start, end, x, y, size, color } or null. The lowest one on the page, in its bottom fifth.
function findNumber(streams, height) {
  let best = null;
  streams.forEach((text, i) => {
    const re = /\bBT\b[\s\S]*?\bET\b/g;
    let m;
    while ((m = re.exec(text))) {
      if (!NUMBER_RE.test(shownText(m[0]))) continue;
      const at = m[0].match(/([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) Tm/) || m[0].match(/()()()()([-\d.]+) ([-\d.]+) Td/);
      const size = m[0].match(/\/\S+ ([\d.]+) Tf/);
      if (!at) continue;
      const [x, y] = [Number(at[5]), Number(at[6])];
      if (!(y >= 0 && y < height / 5)) continue;
      const before = text.slice(0, m.index) + m[0];
      const fills = before.match(/(?:[\d.]+ [\d.]+ [\d.]+ rg|(?:^|\s)[\d.]+ g)(?=\s)/g) || [];
      const last = (fills[fills.length - 1] || '').trim().split(/\s+/);
      const color = last[last.length - 1] === 'rg' ? last.slice(0, 3).map(Number) : last[last.length - 1] === 'g' ? [Number(last[0]), Number(last[0]), Number(last[0])] : null;
      if (!best || y < best.y) best = { i, start: m.index, end: m.index + m[0].length, x, y, size: size ? Number(size[1]) : null, color };
    }
  });
  return best;
}
// A page's content streams: the objects, and their text.
function pageStreams(doc, page) {
  const contents = page.node.Contents();
  const refs = contents instanceof PDFArray ? contents.asArray() : contents ? [page.node.get(PDFName.of('Contents'))] : [];
  return refs.map((ref) => {
    const obj = doc.context.lookup(ref);
    let text = '';
    if (obj instanceof PDFRawStream) { try { text = latin1(decodePDFRawStream(obj).decode()); } catch (_) { text = ''; } }
    return { ref, obj, text };
  });
}
// Takes the number's text out of the page (nothing else on it changes). Returns where it was, or null when the page has none we can read.
function removeNumber(doc, page) {
  const list = pageStreams(doc, page);
  const hit = findNumber(list.map((s) => s.text), page.getHeight());
  if (!hit) return null;
  const s = list[hit.i];
  const next = `${s.text.slice(0, hit.start)}BT ET${s.text.slice(hit.end)}`;
  doc.context.assign(s.ref, doc.context.flateStream(Buffer.from(next, 'latin1')));
  return hit;
}

// ---------- checking an uploaded guide ----------
async function open(buf) {
  const bytes = Buffer.isBuffer(buf) ? buf : Buffer.from(buf || []);
  if (bytes.length < 100 || !/%PDF-\d/.test(bytes.subarray(0, 1024).toString('latin1'))) throw new GuideError("That file isn't a PDF.");
  try {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    doc.getPages(); // a damaged file can load and still have no pages to read
    return doc;
  } catch (e) {
    if (/encrypt/i.test(e.message)) throw new GuideError('That PDF is locked with a password or permissions. Save an unlocked copy, then upload it.');
    throw new GuideError("That PDF couldn't be read. Export it again, then upload it.");
  }
}
// { pages, width, height, numbered } for a PDF that can be the guide. Throws a GuideError (in words for the page) when it can't.
async function inspect(buf) {
  const doc = await open(buf);
  const pages = doc.getPages();
  if (pages.length < 2) throw new GuideError('The Creator Guide needs at least two pages: the cover, then the guide itself.');
  if (pages.length > 60) throw new GuideError('That PDF has more than 60 pages. Upload the Creator Guide on its own.');
  if (pages.some((p) => p.getWidth() <= p.getHeight() || p.getRotation().angle % 360)) throw new GuideError('Every page of the Creator Guide should be landscape. Export it again as landscape pages.');
  const { width, height } = pages[0].getSize();
  const numbered = pages.filter((p) => findNumber(pageStreams(doc, p).map((s) => s.text), p.getHeight())).length;
  return { pages: pages.length, width, height, numbered };
}

// ---------- the inspiration stills ----------
const times = (m, n) => [m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3], m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3], m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5]];
// The pictures a page places, as { name, box: [x, y, width, height] }, by following its q, Q, cm and Do.
function placedImages(text) {
  const out = [];
  const stack = [];
  let at = [1, 0, 0, 1, 0, 0];
  let args = [];
  for (const [t] of text.matchAll(/\((?:\\[\s\S]|[^\\()]|\((?:\\[\s\S]|[^\\()])*\))*\)|<[0-9A-Fa-f\s]*>|<<|>>|[[\]{}]|\/[^\s/<>[\](){}]*|[^\s/<>[\](){}]+/g)) {
    if (/^[-+.\d]/.test(t) || t[0] === '/') { args.push(t); continue; }
    if (t === 'q') stack.push(at);
    else if (t === 'Q') at = stack.pop() || at;
    else if (t === 'cm' && args.length >= 6) at = times(args.slice(-6).map(Number), at);
    else if (t === 'Do' && args.length && !at[1] && !at[2]) out.push({ name: args[args.length - 1].slice(1), box: [Math.min(at[4], at[4] + at[0]), Math.min(at[5], at[5] + at[3]), Math.abs(at[0]), Math.abs(at[3])] });
    args = [];
  }
  return out;
}
// The video stills on a guide's pages: upright 9:16 pictures (its photos are 4:3 or wider). `image` is the picture's own checksum, so a link belongs to
// the picture itself: it follows it to a new version of the guide, and can never end up on a different one.
function stillsOf(doc) {
  return doc.getPages().flatMap((page, i) => {
    const res = page.node.Resources();
    const x = res && res.lookupMaybe(PDFName.of('XObject'), PDFDict);
    if (!x) return [];
    const wide = page.getWidth();
    return placedImages(pageStreams(doc, page).map((s) => s.text).join('\n')).map(({ name, box }) => {
      const obj = x.lookup(PDFName.of(name));
      if (!(obj instanceof PDFRawStream) || String(obj.dict.get(PDFName.of('Subtype'))) !== '/Image') return null;
      if (box[2] < wide / 12 || Math.abs(box[3] / box[2] - 16 / 9) > 0.06) return null;
      return { page: i + 1, image: crypto.createHash('sha1').update(obj.getContents()).digest('hex'), box, obj };
    }).filter(Boolean).sort((a, b) => a.box[0] - b.box[0]);
  });
}
const stills = async (buf) => stillsOf(await open(buf)).map(({ page, image }) => ({ page, image }));
// One still as a JPEG, for the page that sets the links. null when it is stored as anything else.
async function stillJpeg(buf, image) {
  const doc = await open(buf);
  const hit = stillsOf(doc).find((s) => s.image === image);
  if (!hit) return null;
  const filter = hit.obj.dict.lookup(PDFName.of('Filter'));
  const names = filter instanceof PDFArray ? filter.asArray().map(String) : [String(filter)];
  if (names.pop() !== '/DCTDecode') return null;
  if (!names.length) return Buffer.from(hit.obj.getContents());
  const outer = doc.context.obj({ Filter: names.map((n) => n.slice(1)) });
  return Buffer.from(decodePDFRawStream(PDFRawStream.of(outer, hit.obj.getContents())).decode());
}
const annotation = (pdf, { box, url }) => pdf.context.register(pdf.context.obj({
  Type: 'Annot', Subtype: 'Link', Rect: box, Border: [0, 0, 0], A: { Type: 'Action', S: 'URI', URI: PDFString.of(encodeURI(url).replace(/%25/g, '%').replace(/[()\\]/g, '\\$&')) },
}));
// videos: [{ image, url }]. A still with a link becomes clickable and gets "Watch video" under it; every other one is left exactly as it is.
function linkStills(pdf, videos, font) {
  const by = new Map((videos || []).map((v) => [v.image, v.url]));
  if (!by.size) return;
  const pages = pdf.getPages();
  stillsOf(pdf).filter((s) => by.has(s.image)).forEach(({ page: n, image, box: [x, y, w, h] }) => {
    const page = pages[n - 1];
    const url = by.get(image);
    const k = page.getWidth() / W;
    const links = [{ box: [x, y, x + w, y + h], url }];
    const size = 17 * k;
    const label = 'Watch video';
    const wide = font.widthOfTextAtSize(label, size);
    const mark = 11 * k; // the play triangle
    const left = x + (w - wide - mark - 8 * k) / 2;
    const base = y - 32 * k;
    if (base > 20 * k) {
      page.drawSvgPath(`M 0 0 L ${mark} ${mark * 0.6} L 0 ${mark * 1.2} Z`, { x: left, y: base + mark * 1.16, color: INK });
      page.drawText(label, { x: left + mark + 8 * k, y: base, size, font, color: INK });
      page.drawLine({ start: { x: left + mark + 8 * k, y: base - 4 * k }, end: { x: left + mark + 8 * k + wide, y: base - 4 * k }, thickness: k, color: INK });
      links.push({ box: [left - 8 * k, base - 10 * k, left + mark + 16 * k + wide, base + 22 * k], url });
    }
    links.forEach((l) => page.node.addAnnot(annotation(pdf, l)));
  });
}

// ---------- text ----------
const SWAPS = { '\u00a0': ' ', '\u202f': ' ', '\u2009': ' ', '\u200a': ' ', '\u2011': '-', '\u2010': '-', '\t': ' ' };
// Text as the fonts can show it: odd spaces made plain, and anything neither font has (emoji, mostly) left out.
function printable(chars) {
  return (v) => {
    let out = '';
    for (const ch of String(v == null ? '' : v).normalize('NFC')) {
      const c = SWAPS[ch] !== undefined ? SWAPS[ch] : ch;
      if (c === '\n' || chars.has(c.codePointAt(0))) out += c;
    }
    return out;
  };
}
// pdf-lib lays a string out again every time it is measured. Its widths are the sum of the characters' (no kerning, no ligatures: see `opts`), so
// each character is measured once. A long script goes from seconds to milliseconds.
function quickWidths(font) {
  const seen = new Map();
  const measure = font.widthOfTextAtSize.bind(font);
  font.widthOfTextAtSize = (t, size) => {
    let n = 0;
    for (const ch of t) { if (!seen.has(ch)) seen.set(ch, measure(ch, 1000)); n += seen.get(ch); }
    return (n * size) / 1000;
  };
  return font;
}
const oneLine = (t) => t.replace(/\s+/g, ' ').trim();

function wrap(text, font, size, width) {
  const words = oneLine(text).split(' ').filter(Boolean);
  const lines = [];
  let line = '';
  const fits = (t) => font.widthOfTextAtSize(t, size) <= width;
  for (let w of words) {
    if (line && fits(`${line} ${w}`)) { line = `${line} ${w}`; continue; }
    if (line) { lines.push(line); line = ''; }
    // a word (a link, usually) wider than the column is broken where it reaches the edge
    while (!fits(w)) {
      let n = w.length - 1;
      while (n > 1 && !fits(w.slice(0, n))) n -= 1;
      lines.push(w.slice(0, n));
      w = w.slice(n);
    }
    line = w;
  }
  if (line) lines.push(line);
  return lines;
}
// The largest size (down to `min`) at which the text fits on one line; past that it is cut with "…".
function fitLine(text, font, size, width, min) {
  let s = size;
  while (s > min && font.widthOfTextAtSize(text, s) > width) s -= 1;
  let t = text;
  if (font.widthOfTextAtSize(t, s) > width) { while (t.length > 1 && font.widthOfTextAtSize(`${t}…`, s) > width) t = t.slice(0, -1).trimEnd(); t = `${t}…`; }
  return { text: t, size: s };
}
// Written text as paragraphs and points: a line starting "- " or "• " is a point, an empty line is a space between paragraphs.
function paragraphs(text) {
  const out = [];
  let gap = false;
  String(text || '').replace(/\r\n?/g, '\n').split('\n').forEach((raw) => {
    const t = raw.trim();
    if (!t) { gap = out.length > 0; return; }
    const li = t.match(/^[-•*·]\s+(.*)$/);
    out.push({ text: li ? li[1] : t, li: Boolean(li), gap });
    gap = false;
  });
  return out;
}

// ---------- the flow: rows of a known height, placed one after another ----------
// A row: { h (height it takes), draw(p, x, y, w) (y = its top), keep (must stay with the next row), space (only wanted between rows) }.
function rowsOf(f) {
  const text = (lines, { font = f.regular, size, lead, color = INK, indent = 0, link = null, bullet = false }) => lines.map((t, i) => ({
    h: lead,
    draw: (p, x, top) => {
      const base = top - lead * 0.72;
      if (bullet && i === 0) p.rect(x, base + size * 0.14, 7, 7, BLACK);
      p.text(t, x + indent, base, font, size, color);
      if (link) p.link(x + indent, base - size * 0.25, font.widthOfTextAtSize(t, size), size * 1.1, link);
    },
    // no lone first or last line of a paragraph at the foot or head of a column
    keep: lines.length > 1 && (i === 0 || i === lines.length - 2),
  }));
  const space = (h) => ({ h, space: true, draw: () => {} });
  const body = (value, w, { size, lead }) => {
    const rows = [];
    const list = paragraphs(value);
    list.forEach((p, i) => {
      if (i) rows.push(space(p.gap ? lead * 0.55 : lead * 0.14));
      const indent = p.li ? 26 : 0;
      const mine = text(wrap(p.text, f.regular, size, w - indent), { size, lead, indent, bullet: p.li });
      // a line that leads into a point ("[Walks in]", "Shot 1:") stays with it
      if (!p.li && mine.length && list[i + 1] && list[i + 1].li && !list[i + 1].gap) mine[mine.length - 1].keep = true;
      rows.push(...mine);
    });
    return rows;
  };
  const points = (items, w, { size, lead }) => items.flatMap((t, i) => [...(i ? [space(lead * 0.24)] : []), ...text(wrap(t, f.regular, size, w - 26), { size, lead, indent: 26, bullet: true })]);
  const heading = (t, size, after) => ({ h: size * 0.8 + after, keep: true, draw: (p, x, top) => p.text(t, x, top - size * 0.74, f.head, size, INK) });
  // A hook in its grey panel with the black edge, never split.
  const hook = (t, w, size = 27) => {
    const lines = wrap(`“${t.replace(/^["“”']+|["“”']+$/g, '')}”`, f.bold, size, w - 40);
    const lead = size * 1.3;
    const h = Math.max(77, 77 + (lines.length - 1) * lead);
    return { h, draw: (p, x, top) => {
      p.rect(x, top - h, w, h, PANEL);
      p.rect(x, top - h, 5, h, BLACK);
      lines.forEach((l, i) => p.text(l, x + 20, top - 45 - i * lead, f.bold, size, INK));
    } };
  };
  const reference = (r, i, w) => {
    const label = text(wrap(r.label || `Reference ${i + 1}`, f.bold, 24, w), { font: f.bold, size: 24, lead: 32, link: r.url });
    let urls = wrap(r.url, f.regular, 22, w);
    if (urls.length > 2) urls = [urls[0], fitLine(`${urls[1]}…`, f.regular, 22, w, 22).text]; // the whole address is still the link
    const rows = [...label, ...text(urls, { size: 22, lead: 29, color: SOFT, link: r.url })];
    rows.slice(0, -1).forEach((x) => { x.keep = true; });
    return rows;
  };
  const product = (p, w, { size = 24, lead = 33 } = {}) => {
    const name = wrap(p.name, f.bold, size, w).slice(0, 2);
    const rows = [...text(name, { font: f.bold, size, lead: size * 1.25 }), ...(p.detail ? text(wrap(p.detail, f.regular, size - 1, w), { size: size - 1, lead, color: SOFT }) : [])];
    rows.slice(0, -1).forEach((x) => { x.keep = true; });
    return rows;
  };
  return { text, space, body, points, heading, hook, reference, product };
}
const height = (rows) => rows.reduce((n, r) => n + r.h, 0);
// How many rows fit from the start in `room`, never leaving a "keep" row last. 0 when nothing can.
function fitCount(rows, room) {
  let used = 0;
  let n = 0;
  while (n < rows.length && used + rows[n].h <= room + 0.01) { used += rows[n].h; n += 1; }
  if (n === rows.length) return n;
  while (n > 0 && (rows[n - 1].keep || rows[n - 1].space)) n -= 1;
  return n;
}
const drawRows = (p, rows, x, top, w) => { let y = top; rows.forEach((r) => { r.draw(p, x, y, w); y -= r.h; }); return y; };

// ---------- the personalised pages ----------
// d: { name, due, audience, concept, direction, deliverables: [], products: [{ name, detail }], hooks: [], scripts: [{ title, text }],
//      notes: [], avoid: [], captions: [], references: [{ label, url }] } (public/ugcBrief.js creatorDoc). Returns a list of draw functions, one per page.
function personalPages(d, f) {
  const R = rowsOf(f);
  const up = (t) => t.toUpperCase();
  const footer = (p) => { p.line(LEFT, 55, RIGHT, 55, 1.2, LINE); p.text('CONTENT CREATION BRIEF', LEFT, 25.3, f.bold, 15, SOFT); };
  const header = (p) => { p.text('YOUR CREATIVE BRIEF', LEFT, 715.84, f.head, 72, INK); p.logo(1250, 728.5776, 126, 38.42238); };

  // ----- first page, left: what to create -----
  const LW = 756;
  const facts = [d.audience && ['TARGET AUDIENCE', d.audience], d.concept && ['CONCEPT', d.concept]].filter(Boolean);
  const factCols = facts.length === 2 ? [[LEFT, 376], [470, 350]] : [[LEFT, LW]];
  const factLines = facts.map(([, v], i) => wrap(v, f.bold, 23, factCols[i][1]));
  const factDepth = facts.length ? Math.max(...factLines.map((l) => l.length)) : 0;
  const factsEnd = facts.length ? 477.06 - (factDepth - 1) * 30 : 0; // baseline of the last line
  const createTop = facts.length ? factsEnd - 52.2 : 531; // the top of the direction's first line
  const hasCreate = Boolean(facts.length || d.direction);
  const SIZES = [[29, 39], [27, 36.5], [25, 34], [BODY_MIN, 32.5]].map(([size, lead]) => ({ size, lead }));
  const hookRows = (w) => (d.hooks.length ? [R.heading(d.hooks.length === 1 ? 'SUGGESTED HOOK' : 'SUGGESTED HOOKS', 35, 26.6), ...d.hooks.flatMap((t, i) => [...(i ? [R.space(12)] : []), R.hook(t, w)])] : []);
  const gapBefore = (lead) => R.space(lead * 1.265);
  let left = null; // rows under the facts
  let restDirection = {};
  let hooksLater = [];
  if (d.direction) {
    const room = createTop - BOTTOM;
    const withHooks = SIZES.map((s) => [...R.body(d.direction, LW, s), ...(d.hooks.length ? [gapBefore(s.lead), ...hookRows(LW)] : [])]).find((r) => height(r) <= room);
    if (withHooks) left = withHooks;
    else {
      const alone = SIZES.map((s) => R.body(d.direction, LW, s)).find((r) => height(r) <= room);
      if (alone) left = alone;
      else {
        const all = R.body(d.direction, LW, SIZES[2]);
        const n = fitCount(all, room);
        left = all.slice(0, n);
        // the rest is laid out again for the next page's column, from the text that is left
        restDirection = { from: n, rows: all };
      }
      hooksLater = d.hooks;
    }
  } else if (d.hooks.length) {
    const rows = hookRows(LW);
    if (height(rows) <= (hasCreate ? createTop - 20 : 575) - BOTTOM) left = rows; else hooksLater = d.hooks;
  }

  // ----- first page, right: what to send, and the products -----
  const RX = 884;
  const RW = RIGHT - RX;
  const tight = [{ item: 25, step: 47, lead: 32, p: 24, plead: 33, gap: 13 }, { item: 23, step: 41, lead: 29, p: 22, plead: 29, gap: 9 }];
  const sendRows = (t) => d.deliverables.flatMap((x) => { const rows = R.text(wrap(x, f.regular, t.item, RW - 26), { size: t.item, lead: t.lead, indent: 26, bullet: true }); return [...rows, R.space(t.step - t.lead)]; });
  const productRows = (list, t) => list.map((x) => [...R.product(x, RW, { size: t.p, lead: t.plead }), R.space(t.gap)]);
  const headSize = d.deliverables.length ? 39 : 46;
  const rightPlan = (t) => {
    const send = d.deliverables.length ? sendRows(t) : [];
    const top = d.deliverables.length ? 522.5 - height(send) : 580; // the end of "what to send"
    const prodTop = d.deliverables.length ? top - 44 : 580;
    return { t, send, ruleY: top - 18.5, prodTop, room: prodTop - headSize * 0.8 - 24.4 - BOTTOM + 12 };
  };
  let right = null;
  let laterProducts = [];
  for (const t of tight) {
    const plan = rightPlan(t);
    const rows = productRows(d.products, t);
    if (height(rows.flat()) - t.gap <= plan.room) { right = { ...plan, products: rows.flat() }; break; }
  }
  if (!right) {
    const plan = rightPlan(tight[1]);
    const rows = productRows(d.products, tight[1]);
    let n = 0;
    let used = 34; // room for "more on the next page"
    while (n < rows.length && used + height(rows[n]) <= plan.room) { used += height(rows[n]); n += 1; }
    right = { ...plan, products: [...rows.slice(0, n).flat(), ...(n ? R.text(['More products on the next page'], { size: 21, lead: 30, color: SOFT }) : [])] };
    if (!n) right.products = [];
    laterProducts = d.products.slice(n);
  }

  const pages = [(p) => {
    header(p);
    let nameRoom = RIGHT - LEFT;
    if (d.due) {
      p.right('CONTENT DUE', RIGHT, 667.52, f.bold, 16, SOFT);
      p.right(up(d.due), RIGHT, 634.94, f.bold, 27, INK);
      nameRoom -= f.bold.widthOfTextAtSize(up(d.due), 27) + 48;
    }
    const name = fitLine(up(d.name), f.bold, 34, nameRoom, 22);
    p.text(name.text, LEFT, 651.48, f.bold, name.size, INK);
    p.line(LEFT, 609, RIGHT, 609, 1.8, BLACK);
    if (hasCreate) p.text('WHAT TO CREATE', LEFT, 548.12, f.head, 46, INK);
    facts.forEach(([label], i) => {
      p.text(label, factCols[i][0], 509.52, f.bold, 16, SOFT);
      factLines[i].forEach((l, k) => p.text(l, factCols[i][0], 477.06 - k * 30, f.bold, 23, INK));
    });
    if (facts.length && left) p.line(LEFT, factsEnd - 30, LEFT + LW, factsEnd - 30, 1.2, LINE);
    if (left) drawRows(p, left, LEFT, d.direction ? createTop : hasCreate ? createTop - 20 : 575, LW);
    if (d.deliverables.length) {
      p.text('WHAT TO SEND', RX, 548.12, f.head, 46, INK);
      drawRows(p, right.send, RX, 522.5, RW);
    }
    if (right.products.length) {
      if (d.deliverables.length) p.line(RX, right.ruleY, RIGHT, right.ruleY, 1.2, LINE);
      p.text('PRODUCTS', RX, d.deliverables.length ? right.prodTop - headSize * 0.74 : 548.12, f.head, headSize, INK);
      drawRows(p, right.products, RX, right.prodTop - headSize * 0.8 - 24.4, RW);
    }
    if (d.deliverables.length || right.products.length) p.line(854, 578, 854, 109, 1.2, LINE);
    footer(p);
  }];

  // ----- further pages: whatever didn't fit, then the optional parts -----
  const BODY = { size: 25, lead: 34 };
  const sections = (w) => {
    const list = [];
    const add = (title, rows) => { if (rows.length) list.push({ title, rows }); };
    if (restDirection.rows) add('WHAT TO CREATE (CONTINUED)', restOf(restDirection, d.direction, w));
    if (hooksLater.length) add(hooksLater.length === 1 ? 'SUGGESTED HOOK' : 'SUGGESTED HOOKS', hooksLater.flatMap((t, i) => [...(i ? [R.space(12)] : []), R.hook(t, w)]));
    add(laterProducts.length < d.products.length ? 'MORE PRODUCTS' : 'PRODUCTS', laterProducts.flatMap((x, i) => [...(i ? [R.space(16)] : []), ...R.product(x, w)]));
    d.scripts.forEach((s, i) => add(d.scripts.length > 1 ? `SCRIPT ${i + 1}` : 'SCRIPT', [
      ...(s.title ? [...R.text(wrap(s.title, f.bold, 26, w), { font: f.bold, size: 26, lead: 35 }).map((r) => ({ ...r, keep: true })), { ...R.space(8), keep: true, space: false }] : []),
      ...R.body(s.text, w, BODY)]));
    add('SPECIFIC NOTES', R.points(d.notes, w, BODY));
    add('THINGS TO AVOID', R.points(d.avoid, w, BODY));
    add('CAPTION IDEAS', R.points(d.captions, w, BODY));
    add('REFERENCES', d.references.flatMap((r, i) => [...(i ? [R.space(20)] : []), ...R.reference(r, i, w)]));
    return list;
  };
  // The direction carries on at a new width: the words already on the first page are taken off the front.
  function restOf({ from, rows }, value, w) {
    const shown = rows.slice(0, from).filter((r) => !r.space).length;
    let left2 = shown;
    const out = [];
    paragraphs(value).forEach((p) => {
      const lines = wrap(p.text, f.regular, SIZES[2].size, LW - (p.li ? 26 : 0));
      if (left2 >= lines.length) { left2 -= lines.length; return; }
      const t = lines.slice(left2).join(' ');
      const cont = left2 > 0;
      left2 = 0;
      if (out.length) out.push(R.space(p.gap ? BODY.lead * 0.55 : BODY.lead * 0.14));
      const indent = p.li ? 26 : 0;
      out.push(...R.text(wrap(t, f.regular, BODY.size, w - indent), { ...BODY, indent, bullet: p.li && !cont }));
    });
    return out;
  }
  const TOP = 640;
  const HEAD = 46;
  const HEAD_AFTER = 24;
  const SECTION_GAP = 40;
  const roomy = TOP - BOTTOM;
  const wide = sections(1180);
  if (!wide.length) return pages;
  const withHead = (s, cont) => [R.heading(cont ? `${s.title.replace(/ \(CONTINUED\)$/, '')} (CONTINUED)` : s.title, HEAD, HEAD_AFTER), ...s.rows];
  const wideRows = wide.flatMap((s, i) => [...(i ? [R.space(SECTION_GAP)] : []), ...withHead(s)]);
  const page = (cols) => (p) => {
    header(p);
    p.line(LEFT, 684, RIGHT, 684, 1.8, BLACK);
    cols.forEach((c) => drawRows(p, c.rows, c.x, TOP, c.w));
    if (cols.length > 1) p.line(720, 640, 720, 109, 1.2, LINE);
    footer(p);
  };
  // Short enough for one page: across it. Longer: two columns, filled one after the other, on as many pages as it takes.
  if (height(wideRows) <= roomy) { pages.push(page([{ x: LEFT, w: 1180, rows: wideRows }])); return pages; }
  const CW = 620;
  const columns = [];
  let col = [];
  const flush = () => { while (col.length && col[col.length - 1].space) col.pop(); columns.push(col); col = []; };
  sections(CW).forEach((s) => {
    let rows = withHead(s);
    if (col.length) {
      const room = roomy - height(col) - SECTION_GAP;
      // a section starts in this column only when a fair part of it fits
      const n = fitCount(rows, room);
      if (n === rows.length || (n >= 5 && height(rows.slice(0, n)) > 150)) col.push(R.space(SECTION_GAP)); else flush();
    }
    while (rows.length) {
      let n = fitCount(rows, roomy - height(col));
      if (!n && col.length) { flush(); continue; }
      if (!n) n = 1; // one row taller than a whole column can't happen in practice; never loop on it
      col.push(...rows.slice(0, n));
      rows = rows.slice(n);
      while (rows.length && rows[0].space) rows.shift();
      if (rows.length) {
        flush();
        // a new page says what is being carried on; the next column of the same page doesn't need to
        if (columns.length % 2 === 0) rows = withHead({ title: s.title, rows }, true);
      }
    }
  });
  if (col.length) flush();
  for (let i = 0; i < columns.length; i += 2) {
    pages.push(page([{ x: LEFT, w: CW, rows: columns[i] }, ...(columns[i + 1] ? [{ x: 756, w: CW, rows: columns[i + 1] }] : [])]));
  }
  return pages;
}

// ---------- the document ----------
const two = (n) => String(n).padStart(2, '0');

// The guide on its own with its video links, for viewing and downloading. Without any it is the stored file, byte for byte.
async function withLinks(guide, videos) {
  if (!(videos || []).length) return guide;
  const pdf = await open(guide);
  pdf.registerFontkit(fontkit);
  linkStills(pdf, videos, await pdf.embedFont(assets().bold, { subset: false, features: { calt: false, liga: false, clig: false, dlig: false } }));
  return Buffer.from(await pdf.save({ updateFieldAppearances: false }));
}

// guide: the stored Creator Guide (a Buffer). videos: its inspiration links ([{ image, url }]). doc: ugcBrief.creatorDoc(model). Returns { pdf, pages,
// personal, guide_pages }.
async function render({ guide, videos = [], doc: input }) {
  const pdf = await open(guide);
  pdf.registerFontkit(fontkit);
  const a = assets();
  // The whole fonts go in (about half a megabyte): this library's trimmed copies of Inter lose letters.
  const opts = { subset: false, features: { calt: false, liga: false, clig: false, dlig: false } };
  const f = { regular: quickWidths(await pdf.embedFont(a.regular, opts)), bold: quickWidths(await pdf.embedFont(a.bold, opts)), head: quickWidths(await pdf.embedFont(a.head, opts)) };
  const logo = await pdf.embedPng(a.logo);
  const known = new Set(f.regular.getCharacterSet());
  const say = printable(known);
  const line = (v) => oneLine(say(v));
  const linesOf = (list) => (list || []).map(line).filter(Boolean);
  const d = {
    name: line(input.name) || 'Creator', due: line(input.due), audience: line(input.audience), concept: line(input.concept), direction: say(input.direction).trim(),
    deliverables: linesOf(input.deliverables), hooks: linesOf(input.hooks), notes: linesOf(input.notes), avoid: linesOf(input.avoid), captions: linesOf(input.captions),
    products: (input.products || []).map((p) => ({ name: line(p.name), detail: line(p.detail) })).filter((p) => p.name),
    scripts: (input.scripts || []).map((s) => ({ title: line(s.title), text: say(s.text).trim() })).filter((s) => s.text),
    references: (input.references || []).filter((r) => r && r.url).map((r) => ({ url: r.url, label: line(r.label) })),
  };

  const master = pdf.getPages();
  const { width, height: pageH } = master[0].getSize();
  const scale = Math.min(width / W, pageH / H);
  const [dx, dy] = [(width - W * scale) / 2, (pageH - H * scale) / 2];
  const draws = personalPages(d, f);
  const total = master.length + draws.length;

  // the cover: whose brief it is
  const cover = master[0];
  const who = fitLine(`PREPARED FOR ${d.name.toUpperCase()}`, f.regular, 23, 780, 14);
  cover.drawText(who.text, { x: dx + LEFT * scale, y: dy + 156 * scale, size: who.size * scale, font: f.regular, color: grey(0.94) });

  // the guide's own pages: the old number out, the new one in its place
  master.forEach((page, i) => {
    const n = i === 0 ? 1 : i + 1 + draws.length;
    const label = `${two(n)} / ${two(total)}`;
    const at = removeNumber(pdf, page);
    const size = (at && at.size) || (i === 0 ? 17 : 15) * scale;
    const w = f.regular.widthOfTextAtSize(label, size);
    if (at) {
      const toRight = at.x > page.getWidth() / 2;
      const oldWidth = f.regular.widthOfTextAtSize(`${two(i + 1)} / ${two(master.length)}`, size);
      page.drawText(label, { x: toRight ? at.x + oldWidth - w : at.x, y: at.y, size, font: f.regular, color: at.color ? rgb(...at.color) : i === 0 ? grey(0.788) : grey(0.3) });
      return;
    }
    // no number we can read on this page: its usual corner is covered in the page's own colour, and the new number goes there
    const x = i === 0 ? dx + LEFT * scale : dx + RIGHT * scale - w;
    const y = dy + (i === 0 ? 45.74 : 25.3) * scale;
    page.drawRectangle({ x: x - 3, y: y - 6 * scale, width: w + 6, height: size * 1.5, color: i === 0 ? grey(0.047) : grey(1) });
    page.drawText(label, { x, y, size, font: f.regular, color: i === 0 ? grey(0.788) : grey(0.3) });
  });

  linkStills(pdf, videos, f.bold);

  draws.forEach((draw, i) => {
    const page = pdf.insertPage(1 + i, [width, pageH]);
    page.drawRectangle({ x: 0, y: 0, width, height: pageH, color: grey(1) });
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(scale, 0, 0, scale, dx, dy));
    const links = [];
    const p = {
      text: (t, x, y, font, size, color) => { if (t) page.drawText(t, { x, y, size, font, color }); },
      right: (t, x, y, font, size, color) => page.drawText(t, { x: x - font.widthOfTextAtSize(t, size), y, size, font, color }),
      rect: (x, y, w, h, color) => page.drawRectangle({ x, y, width: w, height: h, color }),
      line: (x1, y1, x2, y2, thickness, color) => page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness, color }),
      logo: (x, y, w, h) => page.drawImage(logo, { x, y, width: w, height: h }),
      link: (x, y, w, h, url) => links.push({ box: [dx + x * scale, dy + y * scale, dx + (x + w) * scale, dy + (y + h) * scale], url }),
    };
    draw(p);
    p.right(`${two(i + 2)} / ${two(total)}`, RIGHT, 25.3, f.regular, 15, grey(0.3));
    page.pushOperators(popGraphicsState());
    if (links.length) {
      page.node.set(PDFName.of('Annots'), pdf.context.obj(links.map((l) => annotation(pdf, l))));
    }
  });

  pdf.setTitle(`WNDRR Creative Brief - ${d.name}`);
  const bytes = await pdf.save({ updateFieldAppearances: false });
  return { pdf: Buffer.from(bytes), pages: total, personal: draws.length, guide_pages: master.length };
}

// "WNDRR Creative Brief - Ben Henaway.pdf": plain letters only, as some mail programs garble anything else in a file name.
const fileName = pdfName; // the page shows the same name before the PDF is made

module.exports = { GuideError, inspect, render, withLinks, stills, stillJpeg, fileName, wrap, paragraphs, findNumber };
