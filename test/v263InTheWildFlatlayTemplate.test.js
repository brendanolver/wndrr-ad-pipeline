// v2.6.3 (WNDRR, 14 Dec 2026): "then can we do in the wild x flatlay?". In the Wild x Flatlay gets an edit template from its Creative
// Playbook example (#321 Doomsday), whose video Meta won't give out either, so it comes from the team's copy in Dropbox. The example's hook
// text is orange: the video maker now copies the text colour, and each ad's recipe keeps it so Song & hook makes it again in that colour.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://unused:unused@localhost:5432/unused';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const { forJob } = require('../src/lib/conceptTemplates');
const aiCloud = require('../src/lib/aiCloud');

const DOOMSDAY = '120253701617550754';
const COPY = '/Brendan Olver/KOH Industries/WNDRR/META ADS/2026/10. OCTOBER/DEL. 2/VIDEOS/DOOMSDAY TEE - ITW V2.mov';

const schemaBlock = () => {
  const schema = read('db', 'schema.sql');
  const from = schema.indexOf('-- v2.6.3 (WNDRR, 14 Dec 2026: "then can we do in the wild x flatlay?")');
  const next = schema.indexOf('\n-- v2.6.', from + 10);
  return { from, block: schema.slice(from, next > 0 ? next : undefined) };
};

test('In the Wild x Flatlay is switched on once with its Dropbox copy of the Doomsday example', () => {
  const { from, block } = schemaBlock();
  assert.ok(from > 0 && block.length > 100 && block.length < 2000);
  assert.match(block, /WHERE lower\(btrim\(name\)\) = 'in the wild x flatlay'/);
  assert.match(block, /ON CONFLICT \(concept_key\) DO NOTHING;/);
  assert.ok(block.includes(`'${COPY}'`));
  assert.ok(block.includes(`backup_for = 'meta:${DOOMSDAY}'`));
  assert.match(block, /WHERE concept_key = 'in the wild x flatlay' AND backup_video IS NULL;/);
  assert.doesNotMatch(block, /DELETE FROM|DROP (TABLE|COLUMN)|TRUNCATE|is_on = /);
});

test("an In the Wild x Flatlay job gets the Dropbox copy and Meta isn't asked", async () => {
  const db = {
    query: async (sql) => {
      if (/FROM concept_templates WHERE concept_key/.test(sql)) {
        return { rows: [{ id: 22, concept_name: 'In the Wild x Flatlay', is_on: true, team_notes: '', template: null, source_key: null, backup_video: COPY, backup_for: `meta:${DOOMSDAY}` }] };
      }
      if (/FROM concept_template_examples/.test(sql)) return { rows: [] };
      if (/FROM proven_winners pw JOIN reference_library/.test(sql)) return { rows: [{ meta_ad_id: DOOMSDAY, meta_creative_id: '1126056470360968', link: '', ad_name: '#321_DOOMSDAY_IN THE WILD' }] };
      throw new Error(`unexpected query: ${sql.slice(0, 80)}`);
    },
  };
  const out = await forJob(db, 'In the Wild x Flatlay', { get: async () => { throw new Error('Meta should not be asked'); } });
  assert.deepEqual(out.reference, { key: `meta:${DOOMSDAY}`, name: '#321_DOOMSDAY_IN THE WILD', dropbox: COPY });
});

test("an ad's recipe keeps its hook text colour (a colour code only)", () => {
  const src = read('src', 'lib', 'aiCloud.js');
  assert.match(src, /\.\.\.\(r\.text_color \? \{ text_color: r\.text_color \} : \{\}\)/);
  assert.equal(aiCloud.cleanRecipe({ shots: [1, 2], text_color: '#fd8304' }).text_color, '#FD8304');
  assert.equal('text_color' in aiCloud.cleanRecipe({ shots: [1, 2], text_color: 'orange; drop' }), false);
  assert.equal('text_color' in aiCloud.cleanRecipe({ shots: [1, 2] }), false, 'an ad without a colour keeps the same recipe as before');
});

test('version 2.6.3 and its docs', () => {
  assert.ok(require('../package.json').version >= '2.6.3');
  const entry = require('../version-history.json').entries.find((e) => e.version === '2.6.3');
  assert.ok(entry && /In the Wild x Flatlay/.test(entry.title));
  assert.match(read('docs', 'ai-ads-builder.md'), /## In the Wild x Flatlay edit template \(v2\.6\.3, worker [0-9a-f]{7}\)/);
});
