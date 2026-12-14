// v2.6.1 (WNDRR, 14 Dec 2026, Members Box Fit Tee Rug Drop: "it used some footage that was blurry ... odd at the end ... and when he was in
// the mirror"): a video maker change (worker 34a1667); the app only records it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('version 2.6.1 and its docs', () => {
  assert.ok(require('../package.json').version >= '2.6.1');
  const entry = require('../version-history.json').entries.find((e) => e.version === '2.6.1');
  assert.ok(entry && /blurry/i.test(entry.title));
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'docs', 'ai-ads-builder.md'), 'utf8'), /## No blurry moments in edit template ads \(v2\.6\.1, worker 34a1667\)/);
});
