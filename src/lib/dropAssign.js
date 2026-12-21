// v2.1.6: who an Upcoming Drop concept goes to (WNDRR, 5 Dec 2026): a still image (Static) or Concrete Drop is Shez's,
// anything else is Mark's. Used for every new concept on a drop (product concepts and Overall Drop Creative) and, once,
// for the ones that had nobody yet. A person picked by hand, or the Creative Playbook's own "Default assigned to", wins.
// Assigning someone no longer queues the concept for Shooting or Editing: Upcoming Drops is tracked on its own page.

const key = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();

const STILLS_PERSON = 'Shez';
const VIDEO_PERSON = 'Mark';
// Video concepts that are still Shez's
const SHEZ_VIDEO_CONCEPTS = ['concrete drop', 'concrete zoom']; // v3.0.2: Concrete Drop's second format, when a product is swapped to it
// v2.3.1 (WNDRR, 7 Dec 2026): any concept with Unboxing or UGC in its name is Shez's too, video or not
// ("Unboxing", "UGC Try On", "Unbox Haul"...). Whole words only, any case.
const SHEZ_VIDEO_WORDS = ['unbox', 'unboxing', 'ugc'];
const SHEZ_WORDS_RE = new RegExp(`\\b(${SHEZ_VIDEO_WORDS.join('|')})\\b`, 'i');
const isShezVideo = (name) => SHEZ_VIDEO_CONCEPTS.includes(key(name)) || SHEZ_WORDS_RE.test(String(name || ''));

// v2.1.7: the two people are chosen in Settings › Upcoming Drops (planning_settings.drop_assign_stills / drop_assign_video);
// Shez and Mark when nobody has picked anyone.
function autoAssignee({ concept_name: conceptName, format } = {}, people = {}) {
  if (format === 'static' || isShezVideo(conceptName)) return (people && people.stills) || STILLS_PERSON;
  return (people && people.video) || VIDEO_PERSON;
}

// Who the rule gives each kind of concept to, from Settings (db = the pool or a client inside a transaction).
async function assignPeople(db) {
  const s = (await db.query('SELECT drop_assign_stills, drop_assign_video FROM planning_settings WHERE id = 1')).rows[0] || {};
  return { stills: s.drop_assign_stills || STILLS_PERSON, video: s.drop_assign_video || VIDEO_PERSON };
}

// The Unboxing / UGC words in SQL (Postgres \m and \M = start and end of a word).
function shezWordsSql(nameCol) {
  return `${nameCol} ~* '\\m(${SHEZ_VIDEO_WORDS.join('|')})\\M'`;
}

// The same rule in SQL, for the one-time fill (name and format columns passed in).
function autoAssigneeSql(nameCol, formatCol) {
  return `CASE WHEN ${formatCol} = 'static' OR lower(btrim(regexp_replace(${nameCol}, '\\s+', ' ', 'g'))) = ANY(ARRAY[${SHEZ_VIDEO_CONCEPTS.map((c) => `'${c}'`).join(', ')}]) OR ${shezWordsSql(nameCol)} THEN '${STILLS_PERSON}' ELSE '${VIDEO_PERSON}' END`;
}

module.exports = { autoAssignee, autoAssigneeSql, shezWordsSql, assignPeople, STILLS_PERSON, VIDEO_PERSON, SHEZ_VIDEO_CONCEPTS, SHEZ_VIDEO_WORDS };
