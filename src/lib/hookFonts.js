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

module.exports = { FONTS, WEIGHTS, fontById, weightFor, cssWeight, forWindow, readFont, editorOf, defaultFor };
