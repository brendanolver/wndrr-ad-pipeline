'use strict';
// The creator brief as a PDF: what the creator preview shows, from the same blocks (public/ugcBrief.js build), in the same order and wording.
// Black and white on A4: the approved WNDRR wordmark (public/brand/wndrr-wordmark.png, printed in black) small at the top, then the creator's
// brief title, what is asked for and the due date, then each part. No cover page. A heading always starts on the same page as the start of its
// content, and a point, a step or a product is never split across pages. References are clickable links (the label, when there is one, is the link's text). Product photos are embedded (the
// same photo the page shows, found by style code), so a recipient who isn't signed in to anything sees them; with no usable picture the box
// says "Image unavailable". Only creator-facing parts exist in the model, so the fee, payment, addresses, AI instructions and internal notes
// can't appear.
const fs = require('fs');
const path = require('path');
const B = require('../../../public/ugcBrief');
const { A4, Doc, textWidth, photoImage, inkImage } = require('./pdf');

const M = 56; // side margins
const TOP = 52;
const BOTTOM = 64;
const W = A4.width - M * 2;
const BODY = 10.5;
const LEAD = 15;
const PHOTO = 66;

let logoCache;
function logo() {
  if (logoCache === undefined) {
    try { logoCache = inkImage(fs.readFileSync(path.join(__dirname, '../../../public/brand/wndrr-wordmark.png'))); } catch (e) { logoCache = null; }
  }
  return logoCache;
}

// Words of runs ({ text, font, link }) into lines that fit `width`. A word longer than a line (a long link) is broken across lines.
function wrap(runs, width, size = BODY) {
  const lines = [];
  let line = [];
  let w = 0;
  const space = textWidth(' ', 'F1', size);
  const place = (word, run) => {
    const ww = textWidth(word, run.font, size);
    const gap = line.length ? space : 0;
    if (line.length && w + gap + ww > width) { lines.push(line); line = []; w = 0; }
    if (!line.length && ww > width) { // too long for any line: break it
      let part = '';
      for (const ch of word) {
        if (part && textWidth(part + ch, run.font, size) > width) { lines.push([{ text: part, font: run.font, link: run.link, width: textWidth(part, run.font, size) }]); part = ''; }
        part += ch;
      }
      line = [{ text: part, font: run.font, link: run.link, width: textWidth(part, run.font, size) }];
      w = line[0].width;
      return;
    }
    if (line.length) w += space;
    line.push({ text: word, font: run.font, link: run.link, width: ww, gap: Boolean(line.length) });
    w += ww;
  };
  runs.forEach((run) => String(run.text || '').split(/\s+/).filter(Boolean).forEach((word) => place(word, run)));
  if (line.length) lines.push(line);
  return lines;
}

function layout(doc, model, { photos = new Map() } = {}) {
  const { head, blocks, foot } = B.build(model);
  const [, title, ...meta] = head;
  let y = TOP;
  const newPage = () => { doc.addPage(); y = TOP; };
  const room = (h) => y + h <= A4.height - BOTTOM;
  const ensure = (h) => { if (!room(h)) newPage(); };

  const drawLines = (lines, x, size = BODY, lead = LEAD) => {
    lines.forEach((ln) => {
      let cx = x;
      let prev = null;
      ln.forEach((seg) => {
        const before = cx;
        if (seg.gap) cx += textWidth(' ', 'F1', size);
        doc.text(seg.text, cx, y, { font: seg.font, size });
        if (seg.link) {
          // v3.0.1: a link of several words (a label) is underlined and clickable across the spaces between them too
          const from = seg.gap && prev && prev.link === seg.link ? before : cx;
          doc.line(from, y + size * 0.98, cx + seg.width, y + size * 0.98, { width: 0.5 });
          doc.link(seg.link, from, y - 2, cx + seg.width - from, size + 4);
        }
        prev = seg;
        cx += seg.width;
      });
      y += lead;
    });
  };

  // One point (bullet, number or none) kept whole on a page.
  const item = (runs, { marker = '•', indent = 14 } = {}) => {
    const lines = wrap(runs, W - indent);
    ensure(lines.length * LEAD);
    if (marker) doc.text(marker, M + (marker === '•' ? 2 : 0), y, { font: 'F1', size: BODY });
    drawLines(lines, M + indent);
    y += 2;
  };
  const itemHeight = (runs, indent = 14) => wrap(runs, W - indent).length * LEAD + 2;

  // ---- top: logo, title, what is asked for and when ----
  newPage();
  const mark = logo();
  if (mark) { doc.image(mark, M, y, 80, 80 * (mark.height / mark.width)); y += 80 * (mark.height / mark.width) + 22; }
  doc.text(title, M, y, { font: 'F2', size: 22 });
  y += 30;
  meta.forEach((l) => { wrap([{ text: l, font: 'F1' }], W, 11).forEach((ln) => { doc.text(ln.map((s) => s.text).join(' '), M, y, { size: 11, grey: 0.25 }); y += 16; }); });
  y += 8;
  doc.line(M, y, M + W, y, { width: 0.75, grey: 0 });
  y += 18;

  // ---- the parts ----
  blocks.forEach((bl, bi) => {
    const heading = () => { doc.text(bl.label, M, y, { font: 'F2', size: 13 }); y += 21; };
    const headH = 21;
    if (bi) y += 6;
    if (bl.kind === 'steps') {
      const runs = (x) => [...(x.beat ? [{ text: `${x.beat}:`, font: 'F2' }] : []), { text: x.line, font: 'F1' }];
      ensure(headH + itemHeight(runs(bl.items[0]), 18));
      heading();
      bl.items.forEach((x, i) => item(runs(x), { marker: `${i + 1}.`, indent: 18 }));
    } else if (bl.kind === 'guidelines') {
      const groups = [['Do', bl.dos], ["Don't", bl.donts]].filter(([, a]) => a.length);
      const first = groups[0];
      ensure(headH + 18 + itemHeight([{ text: first[1][0], font: 'F1' }]));
      heading();
      groups.forEach(([label, items], gi) => {
        if (gi) y += 4;
        ensure(18 + itemHeight([{ text: items[0], font: 'F1' }]));
        doc.text(label, M, y, { font: 'F2', size: BODY });
        y += 17;
        items.forEach((t) => item([{ text: t, font: 'F1' }]));
      });
    } else if (bl.kind === 'links') {
      // v3.0.1: a labelled link shows its label as the clickable text; an unlabelled one shows the link itself (only complete links reach here)
      const runs = (r) => [{ text: r.label || r.url, font: 'F1', link: r.url }];
      ensure(headH + itemHeight(runs(bl.items[0])));
      heading();
      bl.items.forEach((r) => item(runs(r)));
    } else if (bl.kind === 'lines') {
      ensure(headH + itemHeight([{ text: bl.items[0], font: 'F1' }], 0));
      heading();
      bl.items.forEach((t) => item([{ text: t, font: 'F1' }], { marker: '', indent: 0 }));
    } else if (bl.kind === 'products') {
      const rowH = (p) => Math.max(PHOTO, wrap([{ text: p.text, font: 'F1' }], W - PHOTO - 14).length * LEAD) + 10;
      ensure(headH + rowH(bl.items[0]));
      heading();
      bl.items.forEach((p) => {
        const h = rowH(p);
        ensure(h);
        const img = p.style ? photos.get(String(p.style).toUpperCase()) : null;
        if (img) {
          doc.rect(M, y, PHOTO, PHOTO, { fill: 1, stroke: 0.82, width: 0.5 });
          doc.image(img, M + 3, y + 3, PHOTO - 6, PHOTO - 6);
        } else {
          doc.rect(M, y, PHOTO, PHOTO, { fill: 0.95, stroke: 0.82, width: 0.5 });
          ['Image', 'unavailable'].forEach((t, k) => doc.text(t, M + (PHOTO - textWidth(t, 'F1', 7.5)) / 2, y + PHOTO / 2 - 9 + k * 10, { size: 7.5, grey: 0.4 }));
        }
        const lines = wrap([{ text: p.text, font: 'F1' }], W - PHOTO - 14);
        const top = y;
        y = top + Math.max(0, (PHOTO - lines.length * LEAD) / 2) + 2;
        drawLines(lines, M + PHOTO + 14);
        y = top + h;
      });
    } else {
      ensure(headH + itemHeight([{ text: bl.items[0], font: 'F1' }]));
      heading();
      bl.items.forEach((t) => item([{ text: t, font: 'F1' }]));
    }
  });

  // ---- the raw footage line ----
  if (foot.length) {
    const lines = foot.map((t) => wrap([{ text: t, font: 'F1' }], W));
    ensure(22 + lines.reduce((n, l) => n + l.length * LEAD, 0));
    y += 6;
    doc.line(M, y, M + W, y, { width: 0.5, grey: 0.75 });
    y += 12;
    lines.forEach((l) => drawLines(l, M));
  }

  // Page numbers, when there is more than one page.
  if (doc.pages.length > 1) {
    doc.pages.forEach((pg, i) => {
      doc.page = pg;
      const t = `${i + 1} / ${doc.pages.length}`;
      doc.text(t, A4.width - M - textWidth(t, 'F1', 8), A4.height - 40, { size: 8, grey: 0.45 });
    });
  }
}

// model: B.jobModel(job). getPhoto(style) → { type, bytes } | null (lib/ugc/productImage.js). Returns { pdf, pages, photos: { shown, unavailable } }.
async function render(model, { getPhoto = async () => null } = {}) {
  const { blocks } = B.build(model);
  const products = (blocks.find((bl) => bl.key === 'products') || { items: [] }).items;
  const photos = new Map();
  let unavailable = 0;
  for (const p of products) {
    const key = p.style ? String(p.style).toUpperCase() : null;
    if (!key || photos.has(key)) { if (!key) unavailable += 1; continue; }
    let img = null;
    try { const got = await getPhoto(key); img = got ? photoImage(got.type, got.bytes) : null; } catch (e) { img = null; }
    if (img) photos.set(key, img); else unavailable += 1;
  }
  const head = B.build(model).head;
  const doc = new Doc({ title: `${head[1] || 'Content brief'} · WNDRR` });
  layout(doc, model, { photos });
  return { pdf: doc.toBuffer(), pages: doc.pages.length, photos: { shown: photos.size, unavailable } };
}

// "WNDRR brief - Alex Example.pdf"
// Plain letters only (it goes in a mail header): "Zoë" becomes "Zoe".
const fileName = (model) => `WNDRR brief - ${String((model && model.creatorName) || 'creator').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9 .'-]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'creator'}.pdf`;

module.exports = { render, fileName, wrap };
