'use strict';
// Products on a brief that are waiting for stock (docs/ugc-module.md, "Awaiting stock"). A brief can be planned before a drop lands; this keeps what the
// last look at ApparelMagic said about each of its products, looks again on its own, and marks the moment the stock is in, so the Tracker and the brief
// can say "Stock ready to order".
//
// It only ever READS ApparelMagic and writes ugc_brief_products and the brief's history. It never places, changes or releases an order: a person
// still opens the warehouse check, which reads every line again (gifting.js).
//
//   awaiting_since   when a look first found too little stock for this product and size (null: it has never been short)
//   stock_ready_at   when a later look found enough (cleared if it goes short again)
//   stock_checked_at the last look that got an answer

const am = require('./amOrders');
const stock = require('./stock');

const EVERY_MS = 30 * 60 * 1000;
const FIRST_MS = 3 * 60 * 1000;
const nameOf = (p) => `${p.product_name || p.style_code}${p.colour ? `, ${p.colour}` : ''}${p.size ? `, size ${p.size}` : ''}`;

// Keeps what one look said. lines: stock.checkLines' answer for these products (ids are ugc_brief_products ids). An answer ApparelMagic couldn't give
// changes nothing. Returns the products whose stock has just come in.
async function record(db, products, lines) {
  const by = new Map(products.map((p) => [Number(p.id), p]));
  const arrived = [];
  // Someone may have changed the size or quantity while ApparelMagic was being asked: the answer is about the line as it was, so it only marks that.
  const asRead = 'id = $1 AND style_code = $2 AND size IS NOT DISTINCT FROM $3 AND quantity = $4';
  for (const l of lines) {
    const p = by.get(Number(l.id));
    if (!p) continue;
    const line = [p.id, p.style_code, p.size, p.quantity];
    if (l.awaiting) {
      await db.query(`UPDATE ugc_brief_products SET awaiting_since = COALESCE(awaiting_since, now()), stock_ready_at = NULL, stock_checked_at = now() WHERE ${asRead}`, line);
    } else if (l.status === 'ok') {
      const r = await db.query(
        `UPDATE ugc_brief_products SET stock_checked_at = now(), stock_ready_at = CASE WHEN awaiting_since IS NULL THEN NULL ELSE COALESCE(stock_ready_at, now()) END
          WHERE ${asRead} RETURNING awaiting_since, stock_ready_at = now() AS just_in`, line);
      if (r.rows[0] && r.rows[0].awaiting_since && r.rows[0].just_in) arrived.push(p);
    }
  }
  for (const p of arrived) {
    await db.query('INSERT INTO ugc_events (brief_id, creator_id, kind, message) SELECT b.id, b.creator_id, $2, $3 FROM ugc_briefs b WHERE b.id = $1',
      [p.brief_id, 'stock_ready', `Stock is in for ${nameOf(p)}. It is ready to order.`]);
  }
  return arrived;
}

// One brief's products, looked at now and kept. Returns checkLines' answer, for the page.
async function check(db, briefId, { get, fresh = true, canRead = am.settings().canRead } = {}) {
  const products = (await db.query('SELECT * FROM ugc_brief_products WHERE brief_id = $1 ORDER BY id', [briefId])).rows;
  const out = await stock.checkLines(products, { get, fresh, canRead });
  if (canRead && !(await hasParcel(db, briefId))) await record(db, products, out.lines);
  return out;
}
// Once a gift has been recorded or ordered, its products are settled: their marks are left as they were.
async function hasParcel(db, briefId) {
  return (await db.query("SELECT 1 FROM ugc_shipments WHERE brief_id = $1 AND status <> 'cancelled' LIMIT 1", [briefId])).rows.length > 0;
}

// Every open brief with a product that is waiting (or that no look has answered for yet) and no gift: looked at again. One look per brief, so lines of the
// same product count together. Read-only in ApparelMagic.
async function recheck(db, { get, canRead = am.settings().canRead } = {}) {
  if (!canRead) return { briefs: 0, arrived: 0 };
  const ids = (await db.query(
    `SELECT DISTINCT p.brief_id FROM ugc_brief_products p JOIN ugc_briefs b ON b.id = p.brief_id
      WHERE b.deleted_at IS NULL AND b.status NOT IN ('live', 'cancelled') AND (p.awaiting_since IS NOT NULL OR p.stock_checked_at IS NULL)
        AND NOT EXISTS (SELECT 1 FROM ugc_shipments s WHERE s.brief_id = b.id AND s.status <> 'cancelled')
      ORDER BY p.brief_id DESC LIMIT 200`)).rows.map((r) => r.brief_id);
  let arrived = 0;
  for (const id of ids) {
    const products = (await db.query('SELECT * FROM ugc_brief_products WHERE brief_id = $1 ORDER BY id', [id])).rows;
    arrived += (await record(db, products, (await stock.checkLines(products, { get, fresh: true, canRead })).lines)).length;
  }
  return { briefs: ids.length, arrived };
}

let running = false;
function startScheduler(db) {
  if (!am.settings().canRead) return;
  const go = () => {
    if (running) return;
    running = true;
    recheck(db)
      .then((r) => { if (r.arrived) console.log(`UGC: stock arrived for ${r.arrived} product(s) on briefs.`); })
      .catch((err) => console.error('UGC stock recheck failed:', err.message))
      .finally(() => { running = false; });
  };
  setTimeout(go, FIRST_MS).unref();
  setInterval(go, EVERY_MS).unref();
}

module.exports = { check, record, recheck, startScheduler };
