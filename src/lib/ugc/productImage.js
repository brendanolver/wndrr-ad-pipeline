'use strict';
// Product photos for UGC (the brief builder, Products & delivery, the order review, the creator preview and the brief PDF), served by the app.
//
// Why: product photos showed as blank grey boxes. The page loaded them straight from the catalogue's picture host, as a cross-site request carrying
// this site as the referrer (Planning's pictures are loaded with no referrer), and a product saved without a picture address had none at all.
// Here the photo is found by the product's style code. The style code includes the colour, so it is that colour's photo: never another colour's.
// It comes from ApparelMagic's catalogue (else the address saved with that product), is fetched by the server with no referrer, and is kept for an
// hour. Only addresses the application already holds are fetched, never one from the request, so this is not an open proxy. Nothing is saved, and
// nothing about the product, its size, quantity or order changes.
const apparelmagic = require('../apparelmagic');

const MAX_BYTES = 6 * 1024 * 1024;
const TIMEOUT_MS = 8000;
const TTL_MS = 60 * 60 * 1000;
const MISS_TTL_MS = 5 * 60 * 1000;
const MAX_ENTRIES = 300;
const TYPES = /^image\/(png|jpe?g|webp|gif|avif)$/;

const normStyle = (v) => String(v == null ? '' : v).trim().toUpperCase().replace(/\s+/g, '');
const validStyle = (s) => /^[A-Z0-9][A-Z0-9._-]{1,39}$/.test(s);

function createImages({
  catalogue = async () => (apparelmagic.configured() ? apparelmagic.getStyleCatalogue() : null),
  storedUrl = null,
  fetchImpl = (...a) => fetch(...a),
  now = () => Date.now(),
} = {}) {
  const cache = new Map(); // style -> { at, ttl, image: { type, bytes, source } | null }
  const pending = new Map();

  // Where the photo for this style lives: the catalogue's picture for it, else the address saved with a product of this exact style.
  async function addressFor(style) {
    try {
      const cat = await catalogue();
      const d = cat && typeof cat.get === 'function' ? cat.get(style) : null;
      if (d && d.imageUrl && /^https:\/\//i.test(d.imageUrl)) return { url: d.imageUrl, source: 'catalogue' };
    } catch (e) { /* the catalogue is unavailable just now: try the saved address */ }
    if (storedUrl) {
      try {
        const u = await storedUrl(style);
        if (u && /^https:\/\//i.test(u)) return { url: u, source: 'saved' };
      } catch (e) { /* no saved address */ }
    }
    return null;
  }

  async function download(url) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    try {
      const r = await fetchImpl(url, { signal: ctl.signal, redirect: 'follow', referrerPolicy: 'no-referrer', headers: { accept: 'image/jpeg,image/png,image/webp,image/*;q=0.8' } });
      if (!r || !r.ok) return null;
      const type = String((r.headers && r.headers.get('content-type')) || '').split(';')[0].trim().toLowerCase().replace('image/jpg', 'image/jpeg');
      if (!TYPES.test(type)) return null;
      const len = Number((r.headers && r.headers.get('content-length')) || 0);
      if (len > MAX_BYTES) return null;
      const bytes = Buffer.from(await r.arrayBuffer());
      if (!bytes.length || bytes.length > MAX_BYTES) return null;
      return { type, bytes };
    } catch (e) {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  // The photo for a style: { type, bytes, source } or null (no usable picture: shown as "Image unavailable").
  async function get(raw) {
    const style = normStyle(raw);
    if (!validStyle(style)) return null;
    const hit = cache.get(style);
    if (hit && now() - hit.at < hit.ttl) return hit.image;
    if (pending.has(style)) return pending.get(style);
    const job = (async () => {
      const where = await addressFor(style);
      const got = where ? await download(where.url) : null;
      const image = got ? { ...got, source: where.source } : null;
      cache.set(style, { at: now(), ttl: image ? TTL_MS : MISS_TTL_MS, image });
      while (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value);
      return image;
    })();
    pending.set(style, job);
    try { return await job; } finally { pending.delete(style); }
  }

  return { get, clear: () => cache.clear() };
}

// The app's own instance: the saved address is the newest one stored with a UGC brief product of the same style.
let shared = null;
function images() {
  if (!shared) {
    shared = createImages({
      storedUrl: async (style) => {
        const { pool } = require('../../db');
        const r = await pool.query("SELECT image_url FROM ugc_brief_products WHERE upper(style_code) = $1 AND image_url LIKE 'https://%' ORDER BY id DESC LIMIT 1", [style]);
        return r.rows[0] ? r.rows[0].image_url : null;
      },
    });
  }
  return shared;
}

module.exports = { createImages, images, normStyle, validStyle };
