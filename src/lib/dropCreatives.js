// Whole drop creatives (v2.1.2): pure helpers, unit tested without a database, Dropbox or Claude.
// A whole drop creative is one ad that shows several or all of a drop's products together (a roll bar
// talk-through, a rug drop with every style, a founder video, a ladder climb). See docs/whole-drop-creatives.md.
const dbx = require('./dropbox');
const { CONCEPT_ASSIGNEES } = require('./statuses');

const EDIT_STYLES = ['music', 'talking', 'static'];
const STATUSES = ['idea', 'shooting', 'editing', 'done', 'live'];
const STATUS_LABELS = { idea: 'Idea', shooting: 'Shooting', editing: 'Editing', done: 'Done', live: 'Live' };
const MAX_HOOKS = 8;
const MAX_SHOTS = 20;
const MAX_IDEAS = 6;
const WHOLE_DROP_FOLDER = 'WHOLE DROP';

// The team's own examples (2026-12-04). Offered as one-click adds on a drop with none yet; not final, and the
// names the team has used on other drops are offered too.
const STARTERS = [
  { concept_name: 'Roll bar talk-through', edit_style: 'talking', idea: 'Someone walks along the clothing rack and talks through every piece in the drop, one at a time.' },
  { concept_name: 'Rug drop (all styles)', edit_style: 'music', idea: 'Every style in the drop is dropped onto the rug one after another, ending on all of them laid out together.' },
  { concept_name: 'Founder video', edit_style: 'talking', idea: 'The founder talks to camera about the drop: why it was made and their favourite pieces.' },
  { concept_name: 'Ladder climb', edit_style: 'music', idea: 'Climbing up a ladder, showing a different product at each step until the whole drop has been shown.' },
];

// ---------- Cleaning what the page sends ----------
const text = (v, max) => {
  if (v == null) return null;
  const s = String(v).replace(/\r\n/g, '\n').trim();
  return s ? s.slice(0, max) : null;
};
const oneLine = (v, max) => {
  const s = text(v, max * 2);
  return s ? s.replace(/\s+/g, ' ').slice(0, max) : null;
};

function cleanHooks(list) {
  return (Array.isArray(list) ? list : [])
    .map((h) => oneLine(typeof h === 'string' ? h : h && h.text, 160))
    .filter(Boolean)
    .slice(0, MAX_HOOKS);
}

function cleanShots(list) {
  return (Array.isArray(list) ? list : [])
    .map((s) => (typeof s === 'string' ? { name: oneLine(s, 160), capture: null } : { name: oneLine(s && s.name, 160), capture: oneLine(s && s.capture, 300) }))
    .filter((s) => s.name)
    .slice(0, MAX_SHOTS);
}

// Only codes that are really in the drop survive; every product picked (or none) means "the whole drop" (stored empty).
function cleanProductCodes(list, dropCodes) {
  const allowed = new Set(dropCodes || []);
  const picked = [...new Set((Array.isArray(list) ? list : []).map((c) => String(c || '').trim()).filter((c) => allowed.has(c)))];
  return picked.length >= allowed.size ? [] : picked;
}

// What the page sent for a new or edited creative -> the columns to write (only the fields it sent).
// Throws { status: 400 } for a value that can't be used.
function cleanFields(body, dropCodes) {
  const b = body || {};
  const has = (k) => Object.prototype.hasOwnProperty.call(b, k);
  const bad = (message) => Object.assign(new Error(message), { status: 400 });
  const out = {};
  if (has('concept_name')) {
    out.concept_name = oneLine(b.concept_name, 255);
    if (!out.concept_name) throw bad('Give it a name.');
  }
  if (has('edit_style')) {
    if (!EDIT_STYLES.includes(b.edit_style)) throw bad('Pick music edit, talking or static.');
    out.edit_style = b.edit_style;
  }
  if (has('status')) {
    if (!STATUSES.includes(b.status)) throw bad(`Status must be one of: ${STATUSES.join(', ')}.`);
    out.status = b.status;
  }
  if (has('assignee')) {
    const a = b.assignee || null;
    if (a !== null && !CONCEPT_ASSIGNEES.includes(a)) throw bad(`Assigned to must be one of: ${CONCEPT_ASSIGNEES.join(', ')}, or nobody.`);
    out.assignee = a;
  }
  if (has('product_codes')) out.product_codes = cleanProductCodes(b.product_codes, dropCodes);
  if (has('idea')) out.idea = text(b.idea, 2000);
  if (has('script')) out.script = text(b.script, 6000);
  if (has('hooks')) out.hooks = JSON.stringify(cleanHooks(b.hooks));
  if (has('shots')) out.shots = JSON.stringify(cleanShots(b.shots));
  if (has('source')) out.source = b.source === 'ai' ? 'ai' : 'team';
  return out;
}

// ---------- Dropbox ----------
const upperName = (v) => dbx.safeName(v).toUpperCase() || 'UNNAMED';

// 1. FOOTAGE IN/DECEMBER DROP 2/WHOLE DROP/RUG DROP (ALL STYLES), and the same under 2. ADS OUT.
function folders(base, dropFolder, conceptName, FOLDERS) {
  const tail = [upperName(dropFolder), WHOLE_DROP_FOLDER, upperName(conceptName)];
  return {
    footage: dbx.joinPath(base, FOLDERS.footageIn, ...tail),
    out: dbx.joinPath(base, FOLDERS.out, ...tail),
  };
}

// ---------- AI ----------
const BRAND = `WNDRR is an Australian streetwear brand (graphic tees, heavyweight and box fit tees, polos, shorts, outerwear). Almost all of its sales come from short Meta ads (Instagram/Facebook Reels and Stories, 9:16). Most ads are music-only product videos with a short lowercase hook written on screen; some have a person talking to camera.`;

const WHOLE_DROP = `A WHOLE DROP creative is ONE ad that shows several or all of the products in a drop together, to sell the drop as a collection (as opposed to the team's single-product ads, which they plan separately). Examples the team already makes:
- Roll bar talk-through (talking): someone walks along a clothing rack and talks through every piece, one at a time.
- Rug drop, all styles (music): every style dropped onto a rug from above, one after another, ending on all of them laid out.
- Founder video (talking): the founder talks to camera about the drop, why it was made, favourite pieces.
- Ladder climb (music): climbing a ladder, a different product at each step.

EDIT STYLES
- music: a music-only edit, cut on the beat, with a hook on screen. No one speaks.
- talking: a person talks to camera or over the footage; the edit keeps their voice and adds captions.
- static: a single image or graphic (e.g. every piece in one flat lay, a grid, a lookbook page).`;

const RULES = `RULES
- Write like the team: plain, casual, specific. Hooks are lowercase, under 45 characters, at most one emoji, e.g. "the whole december drop in 15 seconds", "which one are you picking? 👀", "7 new tees. one rug.".
- Only use facts you're given (product names, colours, the drop date). Never invent prices, discounts, fabric weights, stock levels, delivery promises or limited-edition claims.
- No tobacco, alcohol or drug references. Don't call out the viewer's body or personal traits.
- Everything must be possible for a small in-house team with a phone camera in a day.
- Call products by their names (shortened is fine, e.g. "the racing club tee"), never by their product codes.`;

function productLines(products) {
  return products.map((p) => `- ${p.code}: ${p.name}${p.colours && p.colours.length ? ` (colours: ${p.colours.join(', ')})` : ''}`).join('\n');
}

function dropFacts(drop, products) {
  return `DROP: ${drop.name}${drop.launch_date ? `, launching ${drop.launch_date}` : ''}
PRODUCTS IN THIS DROP (${products.length}):
${productLines(products)}`;
}

// Product pictures, so Claude can see the graphics (at most one per product, at most 8).
function imageBlocks(products) {
  const blocks = [];
  products.filter((p) => p.image && /^https:\/\//i.test(p.image)).slice(0, 8).forEach((p) => {
    blocks.push({ type: 'text', text: `Picture of ${p.code} ${p.name}:` });
    blocks.push({ type: 'image', source: { type: 'url', url: p.image } });
  });
  return blocks;
}

// "Suggest ideas": a few whole drop concepts for this drop that the team hasn't planned yet.
function suggestPrompt({ drop, products, existing = [], usedBefore = [], direction = '', count = 4, withImages = true }) {
  const n = Math.max(1, Math.min(MAX_IDEAS, Number(count) || 4));
  const system = `You're the creative strategist for WNDRR. ${BRAND}

${WHOLE_DROP}

${RULES}

ANSWER with JSON only, no other text:
{"ideas":[{"concept_name":"short name, like the examples","edit_style":"music|talking|static","products":"all" or ["product codes"],"idea":"one or two sentences: what happens in the ad","why":"one short sentence: why this suits this drop"}]}`;
  const ask = `${dropFacts(drop, products)}

ALREADY PLANNED FOR THIS DROP (don't repeat these):
${existing.length ? existing.map((e) => `- ${e}`).join('\n') : '(nothing yet)'}

WHOLE DROP CONCEPTS THE TEAM HAS USED ON OTHER DROPS (fine to reuse if it suits, but bring some fresh ones):
${usedBefore.length ? usedBefore.map((e) => `- ${e}`).join('\n') : '(none recorded yet)'}
${direction ? `\nWHAT THE TEAM ASKED FOR: ${direction}\n` : ''}
Suggest ${n} whole drop concepts for this drop. Mix edit styles, make each one genuinely different, and use what's distinctive about these products (their graphics, colours, names) where it helps. Use "all" for products unless an idea only works with some of them.`;
  const content = withImages ? [...imageBlocks(products), { type: 'text', text: ask }] : ask;
  return { system, messages: [{ role: 'user', content }], maxTokens: 3000 };
}

// "Write it with AI": the plan for one whole drop creative (idea, script, hooks, what to shoot).
function writePrompt({ drop, products, creative, featured, withImages = true }) {
  const style = EDIT_STYLES.includes(creative.edit_style) ? creative.edit_style : 'music';
  const scriptMeans = {
    music: 'the edit, beat by beat: which product appears when and how (numbered lines)',
    talking: 'what the person says, as short talking points in order, with a line or two for each featured product (numbered lines). Natural and spoken, not salesy.',
    static: 'the layout: what is in the picture, where each product sits, any text on it',
  }[style];
  const hooksMean = {
    music: '5 on-screen hook lines (the text in the first 2 seconds), each a different angle (question, POV, claim, curiosity, collection)',
    talking: '5 opening lines the person could say first (also used as the on-screen hook), each a different angle',
    static: '5 short headline options for the image',
  }[style];
  const system = `You're the creative strategist for WNDRR. ${BRAND}

${WHOLE_DROP}

${RULES}

ANSWER with JSON only, no other text:
{"idea":"one or two sentences: what happens in the ad","script":"${scriptMeans.replace(/"/g, "'")}","hooks":["${hooksMean.replace(/"/g, "'")}"],"shots":[{"name":"a shot to film or photograph","capture":"how to get it (angle, movement, setting) in one short line"}]}
The "script" is one string with line breaks. Give 5 hooks. Give the shots in filming order, 4 to 12 of them.`;
  const featuredLines = productLines(featured);
  const ask = `${dropFacts(drop, products)}

THE CREATIVE TO PLAN
Name: ${creative.concept_name}
Edit style: ${style}
Features: ${featured.length === products.length ? 'every product in the drop' : `these ${featured.length} products:\n${featuredLines}`}
${creative.idea ? `What the team wrote: ${creative.idea}\n` : ''}${creative.notes ? `Team notes: ${creative.notes}\n` : ''}
Plan this creative. Keep the team's idea if they wrote one, and make sure every featured product gets its moment.`;
  const content = withImages ? [...imageBlocks(featured), { type: 'text', text: ask }] : ask;
  return { system, messages: [{ role: 'user', content }], maxTokens: 3000 };
}

// The first {...} in Claude's answer (it sometimes wraps JSON in a code fence).
function parseJson(answer) {
  const s = String(answer || '');
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(s.slice(start, end + 1));
  } catch (e) {
    return null;
  }
}

function parseSuggestions(answer, dropCodes) {
  const json = parseJson(answer);
  const ideas = json && Array.isArray(json.ideas) ? json.ideas : [];
  return ideas.map((i) => ({
    concept_name: oneLine(i && i.concept_name, 120),
    edit_style: EDIT_STYLES.includes(i && i.edit_style) ? i.edit_style : 'music',
    product_codes: i && Array.isArray(i.products) ? cleanProductCodes(i.products, dropCodes) : [],
    idea: text(i && i.idea, 600),
    why: oneLine(i && i.why, 240),
  })).filter((i) => i.concept_name).slice(0, MAX_IDEAS);
}

function parseWritten(answer) {
  const json = parseJson(answer);
  if (!json) return null;
  const script = Array.isArray(json.script) ? json.script.join('\n') : json.script;
  return {
    idea: text(json.idea, 2000),
    script: text(script, 6000),
    hooks: cleanHooks(json.hooks),
    shots: cleanShots(json.shots),
  };
}

// The brief the cloud video maker reads: the concept as a team concept (no creative_asset_id), and every
// featured product named, so it uses clips of all of them instead of one "main product".
function teamConcept(creative, dropName) {
  return {
    id: null,
    concept_name: creative.concept_name,
    product_name: `${dropName} (whole drop)`,
    angle: creative.idea || null,
    execution: creative.script || null,
    hook_variations: (Array.isArray(creative.hooks) ? creative.hooks : []).map((h) => ({ text: h })),
  };
}

module.exports = {
  EDIT_STYLES, STATUSES, STATUS_LABELS, STARTERS, MAX_IDEAS, WHOLE_DROP_FOLDER,
  cleanHooks, cleanShots, cleanProductCodes, cleanFields, folders,
  suggestPrompt, writePrompt, parseJson, parseSuggestions, parseWritten, teamConcept,
};
