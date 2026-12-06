// v2.3.1 (WNDRR, 7 Dec 2026): Unboxing and UGC concepts are Shez's (the stills person), not Mark's. No database needed.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { autoAssignee, autoAssigneeSql, shezWordsSql } = require('../src/lib/dropAssign');
const refresh = require('../src/lib/playbookRefresh');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

test('Unboxing and UGC concepts go to Shez, video or not, any case', () => {
  for (const name of ['Unboxing', 'UNBOXING', 'unboxing haul', 'Unbox Haul', 'UGC', 'UGC Try On', 'Try On (UGC)', 'ugc unboxing']) {
    assert.strictEqual(autoAssignee({ concept_name: name, format: 'video' }), 'Shez', name);
  }
  for (const name of ['Rug Drop', 'In the Wild', 'Buying For Target (Son, Boyfriend etc.)', 'Roll Bar Talkthrough', 'Bugcatcher', 'Unboxed']) {
    assert.strictEqual(autoAssignee({ concept_name: name, format: 'video' }), 'Mark', name); // whole words only: Bugcatcher, Unboxed stay Mark's
  }
  assert.strictEqual(autoAssignee({ concept_name: 'Unboxing', format: 'video' }, { stills: 'Jo', video: 'Sam' }), 'Jo', 'the stills person from Settings');
  assert.strictEqual(autoAssignee({ concept_name: 'Rug Drop', format: 'video' }, { stills: 'Jo', video: 'Sam' }), 'Sam');
  assert.strictEqual(shezWordsSql('c.concept_name'), "c.concept_name ~* '\\m(unbox|unboxing|ugc)\\M'");
  assert.match(autoAssigneeSql('c.concept_name', 'c.format'), /OR c\.concept_name ~\* '\\m\(unbox\|unboxing\|ugc\)\\M' THEN 'Shez'/);
});

// A pretend database client: answers the people query and records every UPDATE.
function fakeClient(people) {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      if (/FROM planning_settings/.test(sql)) return { rows: [people] };
      if (/UPDATE proven_winners/.test(sql)) return { rows: [{ name: 'UGC Try On' }], rowCount: 1 };
      if (/UPDATE creative_assets/.test(sql)) return { rows: [], rowCount: 3 };
      if (/UPDATE drop_creatives/.test(sql)) return { rows: [], rowCount: 11 };
      return { rows: [], rowCount: 0 };
    },
  };
}

test('once: Unboxing / UGC with Mark on upcoming drops move to Shez; the Playbook default too', async () => {
  const c = fakeClient({ drop_assign_stills: 'Shez', drop_assign_video: 'Mark' });
  const out = await refresh.moveUnboxingUgcToStills(c);
  assert.deepStrictEqual(out, { from: 'Mark', to: 'Shez', product_concepts: 3, overall_drop_creative: 11, playbook: ['UGC Try On'] });
  const updates = c.calls.filter((q) => /^\s*UPDATE/.test(q.sql));
  assert.strictEqual(updates.length, 3);
  for (const u of updates) {
    assert.deepStrictEqual(u.params, ['Shez', 'Mark']);
    assert.match(u.sql, /~\* '\\m\(unbox\|unboxing\|ugc\)\\M'/, 'only Unboxing / UGC names');
    assert.match(u.sql, /= lower\(btrim\(\$2\)\)/, 'only the ones with the video person: anyone else picked by hand stays');
  }
  for (const u of updates.slice(1)) assert.match(u.sql, /d\.launch_date IS NULL OR d\.launch_date >= \(now\(\) AT TIME ZONE 'Australia\/Sydney'\)::date/, 'upcoming drops only');
  assert.match(updates[1].sql, /ca\.archived_at IS NULL/);
});

test('once: nothing to move when one person does both', async () => {
  const c = fakeClient({ drop_assign_stills: 'Shez', drop_assign_video: 'shez' });
  const out = await refresh.moveUnboxingUgcToStills(c);
  assert.strictEqual(out.product_concepts + out.overall_drop_creative + out.playbook.length, 0);
  assert.strictEqual(c.calls.filter((q) => /UPDATE/.test(q.sql)).length, 0);
});

test('runs once at start-up, and Settings says who gets Unboxing / UGC', () => {
  assert.strictEqual(refresh.CHANGE_KEY_5, 'drop-assign-unboxing-ugc-to-stills-2026-12-07');
  const server = read('src', 'server.js');
  assert.match(server, /const fifth = await refresh\.applyUnboxingUgcToStills\(pool\);/);
  assert.match(server, /if \(!fifth\.already\) console\.log\('Unboxing \/ UGC to Shez \(v2\.3\.1\) applied:'/);
  assert.match(read('src', 'lib', 'playbookRefresh.js'), /runOnce\(pool, CHANGE_KEY_5, LOCK_KEY_5,/);
  const lockKeys = [...read('src', 'lib', 'playbookRefresh.js').matchAll(/LOCK_KEY_\w* = (\d+)/g)].map((m) => m[1]);
  assert.strictEqual(new Set(lockKeys).size, lockKeys.length, 'every one-time change has its own lock');
  assert.match(read('public', 'index.html'), /<label for="drop-assign-stills">Still images, Concrete Drop, Unboxing and UGC<\/label>/);
});
