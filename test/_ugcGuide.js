// For the UGC brief tests: a made-up Creator Guide (never the real one: this repository is public), and a reader for the PDFs the app makes.
const { PDFDocument, PDFName, PDFDict, PDFArray, PDFRawStream, StandardFonts, decodePDFRawStream, rgb } = require('pdf-lib');

const two = (n) => String(n).padStart(2, '0');

// pages: how many; numbered: whether its pages carry "01 / 04" the way the real guide's do; landscape or not; words: what is on page 2 onwards.
async function makeGuide({ pages = 4, numbered = true, portrait = false, words = 'Guide page' } = {}) {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i += 1) {
    const page = doc.addPage(portrait ? [810, 1440] : [1440, 810]);
    if (i === 0) page.drawRectangle({ x: 0, y: 0, width: page.getWidth(), height: page.getHeight(), color: rgb(0, 0, 0) });
    page.drawText(i === 0 ? 'Made-up cover' : `${words} ${i + 1}`, { x: 64, y: 600, size: 40, font, color: i === 0 ? rgb(1, 1, 1) : rgb(0, 0, 0) });
    if (numbered) {
      const name = page.node.newFontDictionary('Num', font.ref);
      const text = `q 0.3 0.3 0.3 rg BT /${name.decodeText()} 15 Tf 1 0 0 1 ${i === 0 ? 64 : 1326} ${i === 0 ? 45.7 : 25.3} Tm (${two(i + 1)} / ${two(pages)}) Tj ET Q`;
      page.node.addContentStream(doc.context.register(doc.context.flateStream(text)));
    }
  }
  return Buffer.from(await doc.save());
}

const latin1 = (b) => Buffer.from(b).toString('latin1');
// The font's own table from the codes in the page to the characters they stand for.
function toUnicode(doc, font) {
  const ref = font.get(PDFName.of('ToUnicode'));
  if (!ref) return null;
  const cmap = latin1(decodePDFRawStream(doc.context.lookup(ref, PDFRawStream)).decode());
  const map = new Map();
  for (const m of cmap.matchAll(/<([0-9A-Fa-f]{4})>\s*<([0-9A-Fa-f]+)>/g)) {
    if (!map.has(m[1].toUpperCase())) map.set(m[1].toUpperCase(), m[2].match(/.{4}/g).map((h) => String.fromCharCode(parseInt(h, 16))).join(''));
  }
  return map;
}
// Each page's { width, height, text (the runs joined with spaces), runs: [{ text, size }], links: [url] }, read back out of the file.
async function readPdf(buf) {
  const doc = await PDFDocument.load(buf, { updateMetadata: false });
  return doc.getPages().map((page) => {
    const c = page.node.Contents();
    const refs = c instanceof PDFArray ? c.asArray() : [page.node.get(PDFName.of('Contents'))];
    const src = refs.map((r) => latin1(decodePDFRawStream(doc.context.lookup(r, PDFRawStream)).decode())).join('\n');
    const fonts = page.node.Resources().lookup(PDFName.of('Font'), PDFDict);
    const maps = new Map();
    const runs = [];
    let font = null;
    let size = 0;
    for (const m of src.matchAll(/\/(\S+) ([\d.]+) Tf|<([0-9A-Fa-f]*)> Tj|\(((?:\\.|[^\\()])*)\) Tj/g)) {
      if (m[1]) {
        if (!maps.has(m[1])) maps.set(m[1], toUnicode(doc, fonts.lookup(PDFName.of(m[1]), PDFDict)));
        font = maps.get(m[1]);
        size = Number(m[2]);
      } else if (m[4] !== undefined) runs.push({ text: m[4], size });
      else runs.push({ text: font ? (m[3].match(/.{4}/g) || []).map((h) => font.get(h.toUpperCase()) || '?').join('') : Buffer.from(m[3], 'hex').toString('latin1'), size });
    }
    const annots = page.node.Annots();
    const links = annots ? annots.asArray().map((r) => doc.context.lookup(r, PDFDict).lookup(PDFName.of('A'), PDFDict).lookup(PDFName.of('URI')).asString()) : [];
    return { width: page.getWidth(), height: page.getHeight(), runs, links, text: runs.map((r) => r.text).join(' ').replace(/\s+/g, ' ') };
  });
}

module.exports = { makeGuide, readPdf, two };
