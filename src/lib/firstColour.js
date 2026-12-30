// v3.2.8 (WNDRR, 30 Dec 2026: "can it look at the first colour … shown on the video and link that colourway as the url?"): each colour of a
// product has its own page on wndrr.com. The website's own search gives a product's colours, their pages and photos (nothing is made up from a
// name), Claude looks at the opening of the video and says which colour is on first, and the ad links to that page.
const site = require('./wndrrSite');
const copyAi = require('./copyAi');
const { photoFrom } = require('./editChoices');

const KEEP_MS = 6 * 60 * 60 * 1000;
const MISS_MS = 10 * 60 * 1000;
const FULL = 10; // the most the website's search gives at once
const MAX_PHOTOS = 12;
const AT_ONCE = 6;

const norm = (t) => String(t == null ? '' : t).toUpperCase().replace(/&AMP;/g, '&').replace(/[^A-Z0-9]+/g, ' ').trim();
const nice = (t) => String(t || '').toLowerCase().replace(/(^|[\s/])([a-z])/g, (m, a, b) => a + b.toUpperCase());

// pure: the website's answer -> this product's colours: [{ colour, handle, url, photo, available, about }]. Titles are "NAME - COLOUR".
function coloursIn(products, name) {
  const want = norm(name);
  const out = [];
  for (const p of products || []) {
    const title = String((p && p.title) || '');
    const at = title.lastIndexOf(' - ');
    if (at < 0 || norm(title.slice(0, at)) !== want || !/^[a-z0-9-]+$/.test(String(p.handle || ''))) continue;
    if (out.some((c) => c.handle === p.handle)) continue;
    out.push({ colour: nice(title.slice(at + 3).trim()), handle: p.handle, url: `${site.SITE}/products/${p.handle}`, photo: p.image || (p.featured_image && p.featured_image.url) || null, available: p.available !== false, about: String(p.body || '') });
  }
  return out;
}

const cache = new Map(); // product name -> { at, ms, colours }
const asking = new Map();
const searchFor = (q) => `/search/suggest.json?q=${encodeURIComponent(q)}&resources%5Btype%5D=product&resources%5Blimit%5D=${FULL}`;

// A product's colours on the website, or [] when it isn't there (not launched yet) or the website can't be asked right now.
// colourNames: the colours the stock system knows, to ask for the ones left out when the first answer was full.
function coloursFor(name, { colourNames = [], read = site.read, now = Date.now } = {}) {
  const key = norm(name);
  if (!key) return Promise.resolve([]);
  const hit = cache.get(key);
  if (hit && now() - hit.at < hit.ms) return Promise.resolve(hit.colours);
  if (asking.has(key)) return asking.get(key);
  const p = (async () => {
    let colours = [];
    try {
      const ask = async (q) => JSON.parse(await read(searchFor(q))).resources.results.products || [];
      const first = await ask(name);
      colours = coloursIn(first, name);
      if (first.length >= FULL && colours.length) {
        const have = new Set(colours.map((c) => norm(c.colour)));
        for (const c of colourNames.filter((n) => norm(n) && !have.has(norm(n))).slice(0, 8)) {
          for (const more of coloursIn(await ask(`${name} ${c}`), name)) if (!colours.some((x) => x.handle === more.handle)) colours.push(more);
        }
      }
    } catch (e) {
      console.warn(`[first-colour] ${name}: ${e.message}`);
    }
    cache.set(key, { at: now(), ms: colours.length ? KEEP_MS : MISS_MS, colours });
    return colours;
  })().finally(() => asking.delete(key));
  asking.set(key, p);
  return p;
}

const SYSTEM = `You look at the opening of a clothing ad and say which colour of one product is on screen first.
You're shown the opening frames in order, then a shop photo of each colour the product comes in, with its name.
- Go by the garment in the earliest frame that shows this product. If two colours are in that frame, take the one that's biggest or in front.
- Compare it with the shop photos: panels, prints and trims as well as the main colour. Sun, shade and filters change how a colour looks.
- Ignore other clothes, shoes, the background and any text.
Answer with JSON only: {"colour":"<one of the names, exactly as given>","sure":true}
"sure" is false when two of the colours could fit. If the product can't be seen in any frame: {"colour":null,"sure":false}`;

// pure: Claude's answer -> { colour (one of the list) or null, sure }
function answerIn(text, colours) {
  const m = /\{[\s\S]*\}/.exec(String(text || ''));
  let a = null;
  try { a = m ? JSON.parse(m[0]) : null; } catch (e) { a = null; }
  const hit = a && a.colour ? colours.find((c) => norm(c.colour) === norm(a.colour)) : null;
  return { colour: hit || null, sure: Boolean(hit && a.sure === true) };
}

const photos = new Map(); // address -> the photo (a promise)
function shopPhoto(url, get) {
  if (!url) return Promise.resolve(null);
  const sized = `${url}${url.includes('?') ? '&' : '?'}width=360`;
  if (!photos.has(sized)) {
    if (photos.size > 400) photos.clear();
    photos.set(sized, get(sized).then((img) => { if (!img) photos.delete(sized); return img; }));
  }
  return photos.get(sized);
}

let busy = 0;
const waiting = [];
async function turn(run) {
  if (busy >= AT_ONCE) await new Promise((r) => { waiting.push(r); });
  busy += 1;
  try { return await run(); } finally { busy -= 1; const next = waiting.shift(); if (next) next(); }
}

// Which of the colours is on first. frames: JPEG buffers in order. -> { colour, sure }
async function look({ frames, colours, name, still = false }, { callModel = copyAi.callModel, get = photoFrom } = {}) {
  const shown = colours.slice(0, MAX_PHOTOS);
  const pics = await Promise.all(shown.map((c) => shopPhoto(c.photo, get)));
  const image = (media_type, data) => ({ type: 'image', source: { type: 'base64', media_type, data } });
  const content = [];
  frames.forEach((f, i) => { content.push({ type: 'text', text: still ? 'The ad (a still):' : `The video, opening frame ${i + 1} of ${frames.length}:` }); content.push(image('image/jpeg', f.toString('base64'))); });
  shown.forEach((c, i) => { if (pics[i]) { content.push({ type: 'text', text: `Shop photo of "${c.colour}":` }); content.push(image(pics[i].media_type, pics[i].data)); } });
  content.push({ type: 'text', text: `The product: ${name}. Its colours: ${colours.map((c) => `"${c.colour}"`).join(', ')}. Which one is on screen first?` });
  const a = await turn(() => callModel({ system: SYSTEM, maxTokens: 2000, messages: [{ role: 'user', content }] }));
  return answerIn(a.text, colours);
}

const looking = new Map(); // upload id + product -> its look, so the page and the window never ask twice at once

// The page one upload's ad should go to: { colour, url, sure, available, only } or null (the caller keeps its own link). Kept on the row.
async function forUpload(db, id, { productCode, name, colourNames = [], still = false }, deps = {}) {
  const colours = await coloursFor(name, { colourNames, ...deps });
  if (!colours.length) return null;
  const answer = (c, sure) => ({ colour: c.colour, url: c.url, available: c.available, sure, only: colours.length === 1 });
  if (colours.length === 1) return answer(colours[0], true);
  const key = `${id}|${productCode}`;
  if (looking.has(key)) return looking.get(key);
  const p = (async () => {
    const row = (await db.query('SELECT first_colour, open_frames, thumb FROM meta_uploads WHERE id = $1', [id])).rows[0];
    if (!row) return null;
    const saved = row.first_colour;
    if (saved && saved.code === productCode) {
      const c = colours.find((x) => x.handle === saved.handle);
      if (c) return answer(c, Boolean(saved.sure));
      if (!saved.handle) return null;
    }
    const frames = row.open_frames && row.open_frames.length ? row.open_frames : [row.thumb].filter(Boolean);
    if (!frames.length) return null;
    const got = await look({ frames, colours, name, still }, deps);
    // a thumb is from about a second in, by when a quick edit can be on its second colour
    const sure = got.sure && (still || Boolean(row.open_frames && row.open_frames.length));
    await db.query('UPDATE meta_uploads SET first_colour = $2 WHERE id = $1 AND product_code = $3 AND (open_frames IS NULL) = $4', // not over a product picked since, or a better look
      [id, JSON.stringify({ code: productCode, handle: got.colour ? got.colour.handle : null, sure }), productCode, !row.open_frames]);
    return got.colour ? answer(got.colour, sure) : null;
  })().finally(() => looking.delete(key));
  looking.set(key, p);
  return p;
}

// What the window says under the link, and whether it needs a look (amber). found: forUpload's answer.
function linkNote(found, { still = false } = {}) {
  const where = `the ${found.colour} page`;
  const gone = found.available ? '' : ` ${found.colour} is sold out on the website right now.`;
  if (found.only) return { note: `Goes to ${where}, the only colour on the website.${gone}`, check: !found.available };
  if (!found.sure) return { note: `Goes to ${where}. Check that's the ${still ? 'colour in the still' : 'first colour in the video'}.${gone}`, check: true };
  return { note: `Goes to ${where}, the ${still ? 'colour in the still' : 'first colour in the video'}.${gone}`, check: !found.available };
}

module.exports = { coloursIn, coloursFor, answerIn, look, forUpload, linkNote, _cache: cache, _photos: photos };
