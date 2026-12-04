// v2.1.6: who an Upcoming Drop concept goes to (WNDRR, 5 Dec 2026): a still image (Static) or Concrete Drop is Shez's,
// anything else is Mark's. Used for every new concept on a drop (product concepts and Overall Drop Creative) and, once,
// for the ones that had nobody yet. A person picked by hand, or the Creative Playbook's own "Default assigned to", wins.
// Assigning someone no longer queues the concept for Shooting or Editing: Upcoming Drops is tracked on its own page.

const key = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();

const STILLS_PERSON = 'Shez';
const VIDEO_PERSON = 'Mark';
// Video concepts that are still Shez's
const SHEZ_VIDEO_CONCEPTS = ['concrete drop'];

function autoAssignee({ concept_name: conceptName, format } = {}) {
  if (format === 'static' || SHEZ_VIDEO_CONCEPTS.includes(key(conceptName))) return STILLS_PERSON;
  return VIDEO_PERSON;
}

// The same rule in SQL, for the one-time fill (name and format columns passed in).
function autoAssigneeSql(nameCol, formatCol) {
  return `CASE WHEN ${formatCol} = 'static' OR lower(btrim(regexp_replace(${nameCol}, '\\s+', ' ', 'g'))) = ANY(ARRAY[${SHEZ_VIDEO_CONCEPTS.map((c) => `'${c}'`).join(', ')}]) THEN '${STILLS_PERSON}' ELSE '${VIDEO_PERSON}' END`;
}

module.exports = { autoAssignee, autoAssigneeSql, STILLS_PERSON, VIDEO_PERSON, SHEZ_VIDEO_CONCEPTS };
