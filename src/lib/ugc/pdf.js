'use strict';
// A small PDF writer for the creator brief (lib/ugc/briefPdf.js), with no new dependency: A4 pages, the standard Helvetica and Helvetica-Bold fonts
// (WinAnsi text, measured with Adobe's published metrics below), lines, rectangles, images (JPEG as is; PNG decoded and laid on white) and link
// annotations, so references open from the PDF. Output is deterministic: the same content and pictures always give the same bytes.
const zlib = require('zlib');

// Advance widths (1/1000 em) of WinAnsi codes 32..255, from Adobe's Helvetica.afm and Helvetica-Bold.afm.
const WIDTHS = {
  'Helvetica': [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584,0,556,0,222,556,333,1000,556,556,333,1000,667,333,1000,0,611,0,0,222,222,333,333,350,556,1000,333,1000,500,333,944,0,500,667,278,333,556,556,556,556,260,556,333,737,370,556,584,333,737,333,400,584,333,333,333,556,537,278,333,333,365,556,834,834,834,611,667,667,667,667,667,667,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,500,556,556,556,556,278,278,278,278,556,556,556,556,556,556,556,584,611,556,556,556,556,500,556,500],
  'Helvetica-Bold': [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584,0,556,0,278,556,500,1000,556,556,333,1000,667,333,1000,0,611,0,0,278,278,500,500,350,556,1000,333,1000,556,333,944,0,500,667,278,333,556,556,556,556,280,556,333,737,370,556,584,333,737,333,400,584,333,333,333,611,556,278,333,333,365,556,834,834,834,611,722,722,722,722,722,722,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,556,556,556,556,556,278,278,278,278,611,611,611,611,611,611,611,584,611,611,611,611,611,556,611,556],
};
const FONTS = { F1: 'Helvetica', F2: 'Helvetica-Bold' };

// ---------- text ----------
// Unicode → WinAnsi bytes. Typographic punctuation is kept (it is in WinAnsi); other symbols are swapped for a close equivalent or left out.
const HIGH = { 0x20AC: 128, 0x201A: 130, 0x0192: 131, 0x201E: 132, 0x2026: 133, 0x2020: 134, 0x2021: 135, 0x02C6: 136, 0x2030: 137, 0x0160: 138, 0x2039: 139, 0x0152: 140, 0x017D: 142,
  0x2018: 145, 0x2019: 146, 0x201C: 147, 0x201D: 148, 0x2022: 149, 0x2013: 150, 0x2014: 151, 0x02DC: 152, 0x2122: 153, 0x0161: 154, 0x203A: 155, 0x0153: 156, 0x017E: 158, 0x0178: 159 };
const SWAP = { 0x2010: 45, 0x2011: 45, 0x2012: 150, 0x2212: 45, 0x2032: 39, 0x2033: 34, 0x2027: 183, 0x25CF: 149, 0x2043: 45, 0x00A0: 32, 0x2009: 32, 0x200A: 32, 0x202F: 32, 0x2002: 32, 0x2003: 32, 0x2192: 0 };
function encode(str) {
  const out = [];
  for (const ch of String(str == null ? '' : str).normalize('NFC')) {
    const c = ch.codePointAt(0);
    if (c === 9 || c === 10 || c === 13) out.push(32);
    else if ((c >= 32 && c <= 126) || (c >= 161 && c <= 255 && c !== 173)) out.push(c);
    else if (HIGH[c]) out.push(HIGH[c]);
    else if (SWAP[c] !== undefined) { if (SWAP[c]) out.push(SWAP[c]); else out.push(45, 62); }
  }
  return Buffer.from(out);
}
function widthOf(bytes, font, size) {
  const w = WIDTHS[FONTS[font] || font];
  let t = 0;
  for (const b of bytes) t += b >= 32 ? w[b - 32] || 0 : 0;
  return (t * size) / 1000;
}
const textWidth = (str, font, size) => widthOf(encode(str), font, size);

// ---------- pictures ----------
// A JPEG's size and colour, read from its frame header. Only what every PDF reader shows is accepted (baseline or progressive, grey or RGB).
function jpegInfo(buf) {
  if (!buf || buf.length < 4 || buf[0] !== 0xFF || buf[1] !== 0xD8) return null;
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xFF) return null;
    const marker = buf[i + 1];
    if (marker === 0xFF) { i += 1; continue; }
    if (marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) { i += 2; continue; }
    const len = buf.readUInt16BE(i + 2);
    if (marker === 0xC0 || marker === 0xC1 || marker === 0xC2) {
      const info = { bits: buf[i + 4], height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7), comps: buf[i + 9] };
      return info.bits === 8 && (info.comps === 1 || info.comps === 3) && info.width && info.height ? info : null;
    }
    if (marker === 0xDA || marker === 0xD9) return null;
    i += 2 + len;
  }
  return null;
}

// A PNG decoded to { width, height, rgb, alpha } (8 bits a channel). Interlaced and 16-bit PNGs aren't read (they show as "Image unavailable").
function pngDecode(buf) {
  if (!buf || buf.length < 33 || buf.readUInt32BE(0) !== 0x89504E47 || buf.readUInt32BE(4) !== 0x0D0A1A0A) return null;
  let i = 8;
  let ihdr = null;
  let palette = null;
  let trns = null;
  const idat = [];
  while (i + 8 <= buf.length) {
    const len = buf.readUInt32BE(i);
    const type = buf.toString('latin1', i + 4, i + 8);
    const data = buf.subarray(i + 8, i + 8 + len);
    if (type === 'IHDR') ihdr = { width: data.readUInt32BE(0), height: data.readUInt32BE(4), depth: data[8], ctype: data[9], interlace: data[12] };
    else if (type === 'PLTE') palette = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    i += 12 + len;
  }
  if (!ihdr || ihdr.interlace !== 0 || !idat.length) return null;
  const { width: w, height: h, depth, ctype } = ihdr;
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ctype];
  if (!channels || !w || !h || w * h > 40e6) return null;
  if (depth === 16 || (depth < 8 && ctype !== 0 && ctype !== 3) || ![1, 2, 4, 8].includes(depth)) return null;
  if (ctype === 3 && !palette) return null;
  let raw;
  try { raw = zlib.inflateSync(Buffer.concat(idat)); } catch (e) { return null; }
  const rowBytes = Math.ceil((w * channels * depth) / 8);
  const bpp = Math.max(1, (channels * depth) >> 3);
  if (raw.length < h * (rowBytes + 1)) return null;
  const px = Buffer.alloc(h * rowBytes);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (rowBytes + 1)];
    const src = y * (rowBytes + 1) + 1;
    const dst = y * rowBytes;
    for (let x = 0; x < rowBytes; x++) {
      const a = x >= bpp ? px[dst + x - bpp] : 0;
      const b = y ? px[dst - rowBytes + x] : 0;
      const c = x >= bpp && y ? px[dst - rowBytes + x - bpp] : 0;
      let v = raw[src + x];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      else if (f !== 0) return null;
      px[dst + x] = v & 255;
    }
  }
  const rgb = Buffer.alloc(w * h * 3);
  const alpha = Buffer.alloc(w * h, 255);
  const sample = (y, x) => { // one sample of depth < 8
    const bit = x * depth;
    return (px[y * rowBytes + (bit >> 3)] >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = y * w + x;
      let r; let g; let bl; let al = 255;
      if (ctype === 3) {
        const k = depth === 8 ? px[y * rowBytes + x] : sample(y, x);
        r = palette[k * 3]; g = palette[k * 3 + 1]; bl = palette[k * 3 + 2];
        if (trns && k < trns.length) al = trns[k];
      } else if (ctype === 0) {
        const v = depth === 8 ? px[y * rowBytes + x] : Math.round((sample(y, x) * 255) / ((1 << depth) - 1));
        r = v; g = v; bl = v;
      } else {
        const s = y * rowBytes + x * channels;
        if (ctype === 4) { r = px[s]; g = r; bl = r; al = px[s + 1]; } else { r = px[s]; g = px[s + 1]; bl = px[s + 2]; if (ctype === 6) al = px[s + 3]; }
      }
      rgb[o * 3] = r; rgb[o * 3 + 1] = g; rgb[o * 3 + 2] = bl; alpha[o] = al;
    }
  }
  return { width: w, height: h, rgb, alpha };
}

// Smaller copy (box average), so a large photo doesn't make a large attachment. channels: 3 (rgb) or 1.
function shrink(img, max) {
  const { width: w, height: h } = img;
  const k = Math.max(w, h) / max;
  if (k <= 1) return img;
  const nw = Math.max(1, Math.round(w / k));
  const nh = Math.max(1, Math.round(h / k));
  const plane = (src, ch) => {
    const out = Buffer.alloc(nw * nh * ch);
    for (let y = 0; y < nh; y++) {
      const y0 = Math.floor((y * h) / nh); const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * h) / nh));
      for (let x = 0; x < nw; x++) {
        const x0 = Math.floor((x * w) / nw); const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * w) / nw));
        for (let c = 0; c < ch; c++) {
          let t = 0;
          for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) t += src[(yy * w + xx) * ch + c];
          out[(y * nw + x) * ch + c] = Math.round(t / ((y1 - y0) * (x1 - x0)));
        }
      }
    }
    return out;
  };
  return { width: nw, height: nh, rgb: plane(img.rgb, 3), alpha: img.alpha ? plane(img.alpha, 1) : null };
}

// A photo ready for the PDF: { width, height, colorSpace, filter, data }, or null when it can't be shown (it then reads "Image unavailable").
// A transparent PNG is laid on white, as the page shows it.
function photoImage(type, bytes, max = 700) {
  if (type === 'image/jpeg') {
    const info = jpegInfo(bytes);
    return info ? { width: info.width, height: info.height, colorSpace: info.comps === 1 ? '/DeviceGray' : '/DeviceRGB', filter: '/DCTDecode', data: bytes } : null;
  }
  if (type === 'image/png') {
    const png = pngDecode(bytes);
    if (!png) return null;
    const img = shrink(png, max);
    const rgb = Buffer.alloc(img.width * img.height * 3);
    for (let p = 0; p < img.width * img.height; p++) {
      const a = img.alpha ? img.alpha[p] : 255;
      for (let c = 0; c < 3; c++) rgb[p * 3 + c] = Math.round((img.rgb[p * 3 + c] * a + 255 * (255 - a)) / 255);
    }
    return { width: img.width, height: img.height, colorSpace: '/DeviceRGB', filter: '/FlateDecode', data: zlib.deflateSync(rgb, { level: 9 }) };
  }
  return null;
}

// A transparent PNG drawn as black ink on white (the logo: the approved white wordmark, printed in black).
function inkImage(bytes, max = 900) {
  const png = pngDecode(bytes);
  if (!png) return null;
  const img = shrink(png, max);
  const grey = Buffer.alloc(img.width * img.height);
  for (let p = 0; p < grey.length; p++) grey[p] = 255 - img.alpha[p];
  return { width: img.width, height: img.height, colorSpace: '/DeviceGray', filter: '/FlateDecode', data: zlib.deflateSync(grey, { level: 9 }) };
}

// ---------- the document ----------
const A4 = { width: 595.28, height: 841.89 };
const num = (n) => { const t = (Math.round(n * 100) / 100).toFixed(2); return t.replace(/\.?0+$/, '') || '0'; };
const hex = (bytes) => `<${Buffer.from(bytes).toString('hex').toUpperCase()}>`;

class Doc {
  constructor({ title = '' } = {}) {
    this.title = title;
    this.pages = [];
    this.images = [];
    this.page = null;
  }

  addPage() {
    this.page = { ops: [], annots: [], images: new Set() };
    this.pages.push(this.page);
    return this.page;
  }

  // Coordinates are from the top-left of the page, in points.
  text(str, x, top, { font = 'F1', size = 10.5, grey = 0 } = {}) {
    const bytes = encode(str);
    if (!bytes.length) return 0;
    const y = A4.height - top - size * 0.8;
    this.page.ops.push(`BT ${num(grey)} g /${font} ${num(size)} Tf ${num(x)} ${num(y)} Td ${hex(bytes)} Tj ET`);
    return widthOf(bytes, font, size);
  }

  line(x1, top1, x2, top2, { width = 0.5, grey = 0 } = {}) {
    this.page.ops.push(`${num(grey)} G ${num(width)} w ${num(x1)} ${num(A4.height - top1)} m ${num(x2)} ${num(A4.height - top2)} l S`);
  }

  rect(x, top, w, h, { fill = null, stroke = null, width = 0.5 } = {}) {
    const r = `${num(x)} ${num(A4.height - top - h)} ${num(w)} ${num(h)} re`;
    if (fill != null && stroke != null) this.page.ops.push(`${num(fill)} g ${num(stroke)} G ${num(width)} w ${r} B`);
    else if (fill != null) this.page.ops.push(`${num(fill)} g ${r} f`);
    else if (stroke != null) this.page.ops.push(`${num(stroke)} G ${num(width)} w ${r} S`);
  }

  // img: from photoImage/inkImage. Drawn to fit inside the box without stretching (contain), centred.
  image(img, x, top, boxW, boxH) {
    let idx = this.images.indexOf(img);
    if (idx < 0) { this.images.push(img); idx = this.images.length - 1; }
    const k = Math.min(boxW / img.width, boxH / img.height);
    const w = img.width * k;
    const h = img.height * k;
    const left = x + (boxW - w) / 2;
    const bottom = A4.height - top - (boxH + h) / 2;
    this.page.images.add(idx);
    this.page.ops.push(`q ${num(w)} 0 0 ${num(h)} ${num(left)} ${num(bottom)} cm /Im${idx + 1} Do Q`);
  }

  link(url, x, top, w, h) {
    this.page.annots.push({ url, rect: [x, A4.height - top - h, x + w, A4.height - top] });
  }

  toBuffer() {
    const chunks = [];
    const offsets = [];
    let size = 0;
    const put = (b) => { const buf = Buffer.isBuffer(b) ? b : Buffer.from(b, 'latin1'); chunks.push(buf); size += buf.length; };
    let nextId = 0;
    const ids = () => ++nextId;
    const objs = [];
    const obj = (id, body, stream) => objs.push({ id, body, stream });
    const catalog = ids(); const pagesId = ids(); const f1 = ids(); const f2 = ids(); const info = ids();
    const imageIds = this.images.map(() => ids());
    const pageIds = this.pages.map(() => ({ page: ids(), contents: ids() }));
    obj(catalog, `<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
    obj(pagesId, `<< /Type /Pages /Kids [${pageIds.map((p) => `${p.page} 0 R`).join(' ')}] /Count ${pageIds.length} >>`);
    obj(f1, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    obj(f2, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    obj(info, `<< /Title ${hex(Buffer.concat([Buffer.from([0xFE, 0xFF]), Buffer.from(this.title, 'utf16le').swap16()]))} /Producer (WNDRR Pipeline) >>`);
    this.images.forEach((img, i) => obj(imageIds[i], `<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace ${img.colorSpace} /BitsPerComponent 8 /Filter ${img.filter} /Length ${img.data.length} >>`, img.data));
    this.pages.forEach((pg, i) => {
      const content = zlib.deflateSync(Buffer.from(pg.ops.join('\n'), 'latin1'), { level: 9 });
      const xobj = [...pg.images].sort((a, b) => a - b).map((k) => `/Im${k + 1} ${imageIds[k]} 0 R`).join(' ');
      const annots = pg.annots.map((a) => `<< /Type /Annot /Subtype /Link /Rect [${a.rect.map(num).join(' ')}] /Border [0 0 0] /A << /Type /Action /S /URI /URI ${hex(Buffer.from(a.url, 'latin1'))} >> >>`);
      obj(pageIds[i].page, `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${num(A4.width)} ${num(A4.height)}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >>${xobj ? ` /XObject << ${xobj} >>` : ''} >> /Contents ${pageIds[i].contents} 0 R${annots.length ? ` /Annots [${annots.join(' ')}]` : ''} >>`);
      obj(pageIds[i].contents, `<< /Length ${content.length} /Filter /FlateDecode >>`, content);
    });
    objs.sort((a, b) => a.id - b.id);
    put('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
    for (const o of objs) {
      offsets[o.id] = size;
      put(`${o.id} 0 obj\n${o.body}\n`);
      if (o.stream) { put('stream\n'); put(o.stream); put('\nendstream\n'); }
      put('endobj\n');
    }
    const xref = size;
    put(`xref\n0 ${nextId + 1}\n0000000000 65535 f \n`);
    for (let k = 1; k <= nextId; k++) put(`${String(offsets[k]).padStart(10, '0')} 00000 n \n`);
    put(`trailer\n<< /Size ${nextId + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    return Buffer.concat(chunks);
  }
}

module.exports = { A4, Doc, encode, textWidth, widthOf, jpegInfo, pngDecode, photoImage, inkImage };
