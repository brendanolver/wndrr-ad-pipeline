// v2.7.8 (WNDRR, 15 Dec 2026: font choice in the Make Edits window): the hook text fonts the window offers. The same list and files as
// the video maker (hookFonts.json here, public/fonts/hook), so the window's preview is drawn exactly as the video will be.
// Preferred: the creative team's own (Mark: "Anton or Modern usually bolded"; Shez: Helvetica). CapCut's Modern is Poppins; Helvetica is
// TeX Gyre Heros (a free twin: Helvetica itself can't be put on the cloud video maker without a licence). A weight marked synthetic has
// no file of its own: the browser thickens the regular one, as CapCut's Bold button does.
const { fonts: FONTS } = require('./hookFonts.json');

const WEIGHTS = ['bold', 'regular'];
const fontById = (id) => FONTS.find((f) => f.id === String(id || '').trim().toLowerCase()) || null;
// The weight a font is drawn in: the one asked for when it has it, else the one it has
const weightFor = (font, weight) => (font[weight] ? weight : font.bold ? 'bold' : 'regular');
// The CSS weight (a synthetic bold asks for 700 from a font that only has its regular face)
const cssWeight = (font, weight) => { const w = font[weightFor(font, weight)]; return w.synthetic ? 700 : w.weight; };

// For the window: each font's name, group and faces (the files the preview loads), and its CSS weight for each weight it has.
function forWindow() {
  return FONTS.map((f) => ({
    id: f.id, name: f.name, group: f.group, credit: f.credit,
    weights: WEIGHTS.filter((w) => f[w]),
    css: Object.fromEntries(WEIGHTS.filter((w) => f[w]).map((w) => [w, cssWeight(f, w)])),
    faces: [...new Map(WEIGHTS.filter((w) => f[w]).map((w) => [`${f[w].file} ${f[w].weight}`, { file: f[w].file, weight: f[w].weight }])).values()],
  }));
}

// A font picked in the window: { id, weight }, or null when none was sent (an older window: the video maker's own looks, as before).
function readFont(font, weight) {
  if (font == null || font === '') return null;
  const f = fontById(font);
  if (!f) {
    const err = new Error("That font isn't one the video maker has. Pick another.");
    err.status = 400;
    throw err;
  }
  return { id: f.id, weight: weightFor(f, WEIGHTS.includes(weight) ? weight : 'bold') };
}

// The editor named in an ad name ("#321_..._Video_Single_MARK_RUG DROP_Product" -> MARK)
const editorOf = (adName) => {
  const parts = String(adName || '').toUpperCase().split('_').map((p) => p.trim());
  return ['SHEZ', 'MARK'].find((n) => parts.includes(n)) || null;
};

// The font a concept starts on, from its example ad: Shez edits in Helvetica, Mark in Anton or Modern ("usually bolded"); text the video
// maker's study saw as tall and condensed is Anton's look. Otherwise Modern. Always bold where the font has it.
// example: { ad_name, style } (style: the study's classic / bold / tall), or null.
function defaultFor(example) {
  const editor = editorOf(example && example.ad_name);
  const tall = Boolean(example && example.style === 'tall');
  let id = 'modern';
  let why = 'Modern, the team\'s usual font';
  if (editor === 'SHEZ') { id = 'helvetica'; why = 'Helvetica, as Shez edited the example ad'; }
  else if (tall) { id = 'anton'; why = `Anton: the example ad${editor === 'MARK' ? ' (Mark\'s)' : ''} has tall, condensed text`; }
  else if (editor === 'MARK') why = 'Modern, as Mark edited the example ad';
  const f = fontById(id);
  return { id, weight: weightFor(f, 'bold'), why };
}

// ---------- v2.7.9 (WNDRR, 15 Dec 2026: "can add an option for colour and font size?") ----------
// The hook's colour and size. Sizes are the video maker's own (scripts/concept.mjs TEXT_SIZES: "text size:"), each times its text style's
// usual size; Small is new. The styles' sizes and outlines are the video maker's (src/Variation.tsx TEXT_STYLES), for the window's preview.
const SIZES = [
  { id: 'small', label: 'S', name: 'Small', scale: 0.8 },
  { id: 'normal', label: 'M', name: 'Medium', scale: 1 },
  { id: 'large', label: 'L', name: 'Large', scale: 1.3 },
  { id: 'xl', label: 'XL', name: 'Extra large', scale: 1.6 },
];
// v2.8.5 (16 Dec 2026: "needs to be more like the reference video in terms of size and placement"): classic 0.05 (was 0.045) and bold
// 0.048 (was 0.037), the video maker's new sizes, measured on the example ads. The hook also sits in the middle of the video now (was 56% down).
const STYLES = { classic: { size: 0.05, outline: 0.07 }, bold: { size: 0.048, outline: 0.14 }, tall: { size: 0.062, outline: 0.09 } };
const COLOURS = [
  { hex: '#FFFFFF', name: 'White' }, { hex: '#000000', name: 'Black' }, { hex: '#FFD60A', name: 'Yellow' },
  { hex: '#FF8A1E', name: 'Orange' }, { hex: '#FF3B30', name: 'Red' }, { hex: '#FF6FB5', name: 'Pink' },
];
const WHITE = '#FFFFFF';
const looksForWindow = () => ({ sizes: SIZES, styles: STYLES, colours: COLOURS });

// A colour and size picked in the window: { color: '#RRGGBB' | null, size: id | null } (null: not sent, the video maker's own as before)
function readLook(color, size) {
  const bad = (message) => Object.assign(new Error(message), { status: 400 });
  const c = color == null || color === '' ? null : String(color).trim().toUpperCase();
  if (c !== null && !/^#[0-9A-F]{6}$/.test(c)) throw bad('Pick a colour for the hook text.');
  const z = size == null || size === '' ? null : String(size).trim().toLowerCase();
  if (z !== null && !SIZES.some((x) => x.id === z)) throw bad('Pick a size for the hook text: S, M, L or XL.');
  return { color: c, size: z };
}

// The look a concept starts on: its edit template's (the example ad's text, when the template is on), else White at M. style is the
// template's text style (its usual size), else classic: with a font picked the video maker uses classic's size for every video.
// example: exampleTextOf's { studied, style, size, color } of a concept whose template is on, or null. templateOn: its template is on.
// A template whose example the video maker hasn't studied yet: color null (the example ad's own, read by the video maker at the job; In
// the Wild x Flatlay's orange). Only a colour or size picked in the window is sent, so an untouched concept is made as before.
function lookFor(example, templateOn = false) {
  const e = example || {};
  const unknown = templateOn && !e.studied;
  return {
    color: typeof e.color === 'string' && /^#[0-9A-F]{6}$/i.test(e.color) ? e.color.toUpperCase() : unknown ? null : WHITE,
    size: SIZES.some((x) => x.id === e.size) ? e.size : 'normal',
    style: STYLES[e.style] ? e.style : 'classic',
  };
}

module.exports = { FONTS, WEIGHTS, fontById, weightFor, cssWeight, forWindow, readFont, editorOf, defaultFor, SIZES, STYLES, COLOURS, looksForWindow, readLook, lookFor };
