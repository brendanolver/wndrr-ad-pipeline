'use strict';
// Who a UGC brief is aimed at (docs/ugc-module.md, "Who are we targeting?"). The saved audiences are Concept Dev's own Customer Avatars
// (customer_avatars, edited in Settings): one library for both, so a change there is used here too. This file only reads it; saving a new one goes
// through the library's own route (/api/customer-avatars).
//
// SUGGESTIONS are starting points for the picker, from the examples WNDRR gave (30 Dec 2026: "suggestions, not a final approved list"). They are not in
// the library until someone saves one, and one that has been saved under the same name is no longer offered.
//
// A brief keeps the words the creator reads (audience) and, for a saved audience, which one it was (avatar_id). Claude gets the whole profile.

const PROFILE_FIELDS = ['who_they_are', 'what_they_care_about', 'what_stops_buying', 'what_resonates'];

const SUGGESTIONS = [
  {
    name: 'Everyday streetwear shoppers',
    who_they_are: 'People who wear streetwear most days: work, uni, weekends, seeing mates. They already know the look and want pieces that go with what they own.',
    what_they_care_about: 'Easy outfits, a fit that sits right, colours they will keep wearing, and getting good wear out of what they buy.',
    what_stops_buying: 'Not being sure how it fits in real life, and not seeing how it is different from the tees and pants already in the drawer.',
    what_resonates: 'Real outfits on real people, front and back fit, one piece worn two or three ways, and plain talk.',
  },
  {
    name: 'Aspirational streetwear shoppers',
    who_they_are: 'People who follow drops, creators and brands closely and use clothes to show who they are. They want to look put together and a step ahead.',
    what_they_care_about: 'Standing out, a strong silhouette, details other people notice, and being early to something.',
    what_stops_buying: 'Anything that feels basic, forced or already everywhere, and content that looks like an ad.',
    what_resonates: 'Full looks with attitude, close-ups of the detail, styling ideas they can copy, and a creator whose taste they rate.',
  },
  {
    name: 'Music and nightlife audiences',
    who_they_are: 'People whose weekends are gigs, festivals, clubs and house parties, and who plan the outfit as part of the night.',
    what_they_care_about: 'A look that works under lights and in photos, moving comfortably all night, and fitting the scene they are part of.',
    what_stops_buying: 'Outfits that feel too dressed up or too plain for a night out, or that look uncomfortable after a few hours.',
    what_resonates: 'Getting-ready moments, night-out settings, movement, and the energy of the crowd they go out with.',
  },
  {
    name: 'Comfort and fit-focused shoppers',
    who_they_are: 'People who choose clothes by how they feel and sit on the body first, and by the look second. Many have been let down by online sizing.',
    what_they_care_about: 'The right length, width and weight, room to move, and knowing which size to order.',
    what_stops_buying: 'Worry that it will not fit, no one their shape wearing it, and the hassle of sending it back.',
    what_resonates: 'The creator saying their height and the size they are wearing, sitting, walking and stretching in it, and an honest view of the fit.',
  },
  {
    name: 'Partners shopping for their boyfriend',
    who_they_are: 'Girlfriends, boyfriends and partners who buy clothes for him: as a gift, or because they would like to see him dress better.',
    what_they_care_about: 'Choosing something he will really wear, getting the size right, and feeling good about the pick.',
    what_stops_buying: 'Not knowing his size or taste, and worry that it will sit in the drawer or need to go back.',
    what_resonates: 'His reaction, before and after outfits, an easy "get him this" pick, and help with choosing a size.',
  },
  {
    name: 'Parents shopping for their son',
    who_they_are: 'Parents buying for a teenage or young adult son who has firm views on what he will and will not wear.',
    what_they_care_about: 'Buying something he thinks is cool, clothes that last, good value, and a size that still fits in a few months.',
    what_stops_buying: 'Fear of getting it wrong, not knowing what is in at the moment, and unclear sizing.',
    what_resonates: 'A parent talking to other parents, the son approving it, plain sizing help, and a sense of humour about it.',
  },
];

const clean = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
const key = (v) => clean(v).toLowerCase();
// What the creator reads: a library name is "Jack — Young Streetwear Buyer", where the first name is the team's own label for the persona.
function creatorWords(name) {
  const n = clean(name);
  const m = n.match(/^[^\s–—]+(?:\s[^\s–—]+)?\s[–—]\s(.+)$/);
  return (m ? m[1] : n).slice(0, 200);
}
const shape = (a, extra) => ({ name: clean(a.name), words: creatorWords(a.name), ...Object.fromEntries(PROFILE_FIELDS.map((f) => [f, clean(a[f]) || null])), ...extra });

// The picker's list: the library as it is ordered in Settings (switched-off ones only when this brief already uses one), then the suggestions.
async function list(db, { keep = null } = {}) {
  const rows = (await db.query('SELECT * FROM customer_avatars WHERE enabled OR id = $1 ORDER BY sort_order, id', [keep || null])).rows;
  const saved = rows.map((a) => shape(a, { id: a.id, enabled: a.enabled }));
  const taken = new Set((await db.query('SELECT name FROM customer_avatars')).rows.map((r) => key(r.name)));
  return { saved, suggestions: SUGGESTIONS.filter((s) => !taken.has(key(s.name))).map((s) => shape(s)) };
}

// The profile behind a brief's audience: the saved one it names, else a saved one or a suggestion with the same words, else null (a custom audience: the
// words are all there is).
async function resolve(db, { avatarId = null, audience = '' } = {}) {
  const aid = Number(avatarId);
  if (Number.isInteger(aid) && aid > 0) {
    const r = (await db.query('SELECT * FROM customer_avatars WHERE id = $1', [aid])).rows[0];
    if (r) return shape(r, { id: r.id });
  }
  const k = key(audience);
  if (!k) return null;
  const { saved, suggestions } = await list(db);
  return [...saved, ...suggestions].find((a) => key(a.name) === k || key(a.words) === k) || null;
}

module.exports = { SUGGESTIONS, PROFILE_FIELDS, creatorWords, list, resolve };
