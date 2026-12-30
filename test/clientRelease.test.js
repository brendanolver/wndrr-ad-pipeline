// v2.4.3: a route that takes a database client and gives it back in `finally` must not ALSO give it back before an early return.
// pg-pool throws "Release called on client which has already been released" in the finally, and with Express 4 that stopped the app
// (seen on Edit User; the same pattern was in Editing's Final Edit save / Send for approval / delete and Assigned To on a concept).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', 'src');
const files = [];
const walk = (d) => fs.readdirSync(d).forEach((n) => {
  const p = path.join(d, n);
  if (fs.statSync(p).isDirectory()) walk(p);
  else if (p.endsWith('.js')) files.push(p);
});
walk(SRC);

test('no database client is given back twice (early release + finally release)', () => {
  const twice = [];
  for (const f of files) {
    const s = fs.readFileSync(f, 'utf8');
    const re = /const (\w+) = await (?:pool|db|getPool\(\))\.connect\(\);/g;
    let m;
    while ((m = re.exec(s))) {
      const name = m[1];
      const rest = s.slice(m.index);
      const end = rest.search(/\n\}\)*;?\n/); // the end of the function (top level; a route wrapped in route() ends with two brackets)
      const body = rest.slice(0, end === -1 ? rest.length : end);
      const inFinally = new RegExp(`finally \\{[^}]*${name}\\.release\\(\\)`).test(body);
      const releases = (body.match(new RegExp(`${name}\\.release\\(\\)`, 'g')) || []).length;
      if (inFinally && releases > 1) twice.push(`${path.relative(SRC, f)}:${s.slice(0, m.index).split('\n').length}`);
    }
  }
  assert.deepEqual(twice, []);
});

test('the scan would catch the old pattern', () => {
  const old = "router.post('/x', async (req, res, next) => {\n  const client = await pool.connect();\n  try {\n    if (!ok) {\n      client.release();\n      return res.status(400).json({});\n    }\n  } finally {\n    client.release();\n  }\n});\n";
  const body = old.slice(0, old.search(/\n\}\)?;?\n/));
  assert.equal((body.match(/client\.release\(\)/g) || []).length, 2);
  assert.match(body, /finally \{[^}]*client\.release\(\)/);
});
