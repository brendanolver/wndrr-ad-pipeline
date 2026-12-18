'use strict';
// Is UGC gifting set up? (docs/ugc-module.md) A read-only check an admin runs from the gift screen: what the server has switched on, and what
// ApparelMagic and Shippit say about the account the gift would go through. Nothing is written anywhere, and no value of a key or token is ever
// returned: only whether a setting is there.
//
// What it can't prove without writing: that ApparelMagic accepts an order from this token, and that Shippit accepts an order from this key.
// Those are shown as "proved by the first live send" rather than guessed.

const am = require('./amOrders');
const shippit = require('./shippit');
const copyAi = require('../copyAi');
const apparelmagic = require('../apparelmagic');

const trim = (v) => (v == null ? '' : String(v).trim());
const item = (key, label, state, detail) => ({ key, label, state, detail }); // state: ok | off | problem | unknown

async function amChecks(amS, get) {
  const out = [];
  if (!amS.canRead) {
    out.push(item('am_connected', 'ApparelMagic connection', 'problem', 'AM_SUBDOMAIN and AM_TOKEN are not both set on this server.'));
    return out;
  }
  out.push(item('am_connected', 'ApparelMagic connection', 'ok', 'Connected (read access).'));
  const customer = await am.checkOrderCustomer(amS, { get });
  out.push(item('am_customer', `Customer ${amS.customerName} (${amS.customerId})`, customer.ok ? 'ok' : 'problem', customer.ok ? 'Found in ApparelMagic: active, credit status Approved.' : customer.why));
  // The customer's own currency, when ApparelMagic shows it on the record.
  try {
    const res = await get(`customers/${amS.customerId}`, {});
    const rows = res && res.data && Array.isArray(res.data.response) ? res.data.response : [];
    const c = rows.find((r) => r && trim(r.customer_id) === amS.customerId);
    const cur = c ? trim(c.currency_id) : '';
    out.push(cur
      ? item('am_currency', 'Currency', cur === amS.currencyId ? 'ok' : 'problem', cur === amS.currencyId ? `AUD (${cur}) on the customer, as gift orders are raised.` : `The customer's currency is ${cur}; gift orders are raised in ${amS.currencyId} (AUD).`)
      : item('am_currency', 'Currency', 'unknown', `ApparelMagic doesn't show a currency on the customer record. Each order is raised in ${amS.currencyId} (AUD) and read back to check it.`));
  } catch (_) {
    out.push(item('am_currency', 'Currency', 'unknown', "ApparelMagic couldn't be asked just now."));
  }
  try {
    const res = await get('warehouses', { 'pagination[page_size]': 100 });
    const rows = res && res.data && Array.isArray(res.data.response) ? res.data.response : null;
    const w = rows ? rows.find((r) => r && trim(r.warehouse_id || r.id) === amS.warehouseId) : null;
    out.push(rows
      ? item('am_warehouse', `Warehouse ${amS.warehouseId}`, w ? 'ok' : 'problem', w ? `"${trim(w.name || w.warehouse_name) || amS.warehouseId}": gifts are picked and stock is checked here.` : `ApparelMagic doesn't list warehouse ${amS.warehouseId}.`)
      : item('am_warehouse', `Warehouse ${amS.warehouseId}`, 'unknown', "ApparelMagic's warehouse list couldn't be read."));
  } catch (_) {
    out.push(item('am_warehouse', `Warehouse ${amS.warehouseId}`, 'unknown', "ApparelMagic couldn't be asked just now."));
  }
  out.push(item('am_pricing', 'Gift pricing', 'ok', 'Each line at its ApparelMagic price with a 100% discount, so the order totals $0; every order is read back to check it.'));
  return out;
}

// A GET for a tracking number that can't exist: Shippit answers 401/403 for a key it refuses, and something else (usually 404) for one it accepts.
async function shippitKeyCheck(shS, fetchImpl) {
  const res = await shippit.trackingLookup(shS, 'PPSETUPCHECK0', { fetchImpl });
  if (res.ok) return item('sh_key', 'Shippit key', 'ok', 'Accepted by Shippit.');
  if (/couldn't look that parcel up \((401|403)\)/.test(res.problem || '')) return item('sh_key', 'Shippit key', 'problem', 'Shippit refused the key.');
  if (/couldn't be reached/.test(res.problem || '')) return item('sh_key', 'Shippit key', 'unknown', "Shippit couldn't be reached just now.");
  return item('sh_key', 'Shippit key', 'ok', 'Accepted by Shippit (read access).');
}

async function check({ env = process.env, get = apparelmagic.rawRequest, fetchImpl = fetch } = {}) {
  const amS = am.settings(env);
  const shS = shippit.settings(env);
  const ai = copyAi.aiConfig(env);
  const items = [];
  items.push(item('am_orders', 'Gift orders in ApparelMagic', amS.mode === 'live' ? 'ok' : 'off',
    amS.mode === 'live' ? 'On: Send gift creates the ApparelMagic order.' : amS.requestedLive ? `Asked for, but not ready: ${amS.blockers.join(' ')}` : 'Off: UGC_AM_ORDERS_MODE is not "live" on this server, so gifts are only recorded.'));
  items.push(...await amChecks(amS, get));
  items.push(item('sh_orders', 'Shippit orders', shS.mode === 'live' ? 'ok' : 'off',
    shS.mode === 'live' ? `On: Send gift then creates the Shippit order (${shS.environment} account).` : shS.requestedLive ? `Asked for, but not ready: ${shS.blockers.join(' ')}` : 'Off: UGC_SHIPPIT_MODE is not "live" on this server.'));
  items.push(item('sh_env', 'Shippit account', shS.environment === 'production' ? 'ok' : shS.environment ? 'problem' : 'off',
    shS.environment === 'production' ? 'Production.' : shS.environment ? `SHIPPIT_ENVIRONMENT is "${shS.environment}", so parcels would go to Shippit's staging account, not the warehouse's.` : 'SHIPPIT_ENVIRONMENT is not set.'));
  items.push(shS.canTrack ? await shippitKeyCheck(shS, fetchImpl) : item('sh_key', 'Shippit key', 'off', 'SHIPPIT_API_KEY is not set on this server.'));
  items.push(item('labels', 'Labels', 'ok', "Printed by the warehouse in Shippit: each UGC order arrives in Shippit's New Orders, where the team confirms it and prints the label, as for ambassador gifts."));
  items.push(item('ai', 'Reading screenshots', ai.configured ? 'ok' : 'off', ai.configured ? 'Claude is connected.' : 'ANTHROPIC_API_KEY is not set, so screenshots can\'t be read (search still works).'));
  const ready = amS.mode === 'live' && shS.mode === 'live' && shS.environment === 'production' && !items.some((i) => i.state === 'problem');
  return {
    ready,
    items,
    unproven: ready ? ['That ApparelMagic accepts an order from this token and Shippit an order from this key: both are proved by the first intentional live send.'] : [],
    checked_at: new Date().toISOString(),
  };
}

module.exports = { check };
