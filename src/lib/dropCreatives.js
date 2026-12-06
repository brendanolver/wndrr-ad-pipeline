// Overall drop creative (v2.1.4): pure helpers, unit tested without a database or Dropbox.
// One ad that uses several or all of a drop's products together (a roll bar talk-through, a rug drop with every
// style, a founder video, a ladder climb), listed under the product cards in the same table as a product's
// Creative Production. See docs/whole-drop-creatives.md.
const dbx = require('./dropbox');
const { CONCEPT_ASSIGNEES } = require('./statuses');

// How far one has got: one line, like a product concept's status (Filmed, Edited, Uploaded to Meta).
const STAGES = ['planned', 'filmed', 'edited', 'uploaded'];
const WHOLE_DROP_FOLDER = 'WHOLE DROP';

// v2.1.5: what an upcoming drop's table starts with (the team's list, 2026-12-04). Added once per drop; the team can
// remove any of them, and a removed one doesn't come back. Range Layout is a still image (Static).
// v2.2.3: `example` = the Meta ad the team picked as the concept's example (by its name; lib/exampleAds.js): new drops start with it,
// and upcoming drops that have no example for the concept get it once.
// example: the team's example (a Meta ad's name), set once on upcoming drops' concepts that have none (exampleAds.applyTeamExamples).
// v2.2.6 (WNDRR, 7 Dec 2026): Roll Bar Talkthrough #320, Rug Drop #331, Buying For Target #328. v2.2.7: Green Screen #337, Ladder Flatlay #338. v2.2.9: Unboxing #332 (Dezzy B).
// v2.3.0: Range Layout #335 (DEC DEL. 2) instead of #345, which hadn't run yet so the app couldn't find it.
const PLACEHOLDERS = [
  { concept_name: 'Range Layout', format: 'static', example: '#335_26-WK46_13-11_DEC DEL. 2_OTHER_*_Image_Single_*_RANGE LAYOUT_New Arrivals' },
  { concept_name: 'Unboxing', format: 'video', example: '#332_26-WK42_16-10_OCTOBER DEL. 2_OTHER_UNBOXING_Video_Single_DEZZY B_UGC TRY ON_New Arrivals' },
  { concept_name: 'Roll Bar Talkthrough', format: 'video', example: '#320_26-WK35_25-08_OCT DEL. 1_OTHER_TOP PICKS_Video_Single_MARK_ROLL BAR TALK-THROUGH_New Arrivals' },
  { concept_name: 'Rug Drop', format: 'video', example: '#331_26-WK42_13-10_BLACK FRIDAY CAPSULE_OTHER_CONFIDENT_Video_Single_MARK_RUG DROP_New Arrivals' },
  { concept_name: 'Green Screen (Replying to Comments)', format: 'video', example: 'BF RELOADED LIVE 12 #337_26-WK48_25-11_*_SALE_REPLY TO COMMENT_Video_Single_MARK_GREEN SCREEN_Sale/Bundle Page' },
  { concept_name: 'Ladder Flatlay', format: 'video', example: 'MID SALE 65 #338_26-WK45_02-11_SALE_50% OFF_Video_Single_MARK_CONCRETE FLAT LAY_New Arrivals' },
  { concept_name: 'Buying For Target (Son, Boyfriend etc.)', format: 'video', example: '#328_26-WK41_05-10_KACIE HAUL_OTHER_BUYING CLOTHES FOR TEENAGE BOYS_Video_Single_KACIE STEPHENS_UNBOXING HAUL_New Arrivals' },
];
const FORMATS = ['video', 'static'];
// v2.2.3: text that is a link but not a whole https:// one ("instagram.com/reel/…", "javascript:…"), as opposed to a Meta ad's name
const badLink = (s) => /^[a-z][a-z0-9+.-]*:/i.test(s) && !/^https?:\/\//i.test(s) || /^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+\/\S*$/i.test(s);

const oneLine = (v, max) => {
  if (v == null) return null;
  const s = String(v).replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : null;
};

// What the page sent -> the columns to write (only the fields it sent). Throws { status: 400 } for a value that can't be used.
function cleanFields(body) {
  const b = body || {};
  const has = (k) => Object.prototype.hasOwnProperty.call(b, k);
  const bad = (message) => Object.assign(new Error(message), { status: 400 });
  const out = {};
  if (has('concept_name')) {
    out.concept_name = oneLine(b.concept_name, 255);
    if (!out.concept_name) throw bad('Give it a name.');
  }
  if (has('reference_link')) {
    const link = oneLine(b.reference_link, 2000);
    // v2.2.3: anything that isn't a link is a Meta ad's name, looked up by the route (reference_ad); a link clears the ad
    if (link && (/^https?:\/\//i.test(link) || badLink(link))) {
      if (!/^https?:\/\/\S+$/i.test(link)) throw bad('Paste the whole link, starting with https://');
      out.reference_link = link;
      out.reference_meta_ad_id = null;
    } else if (link) {
      out.reference_ad = link;
    } else {
      out.reference_link = null;
      out.reference_meta_ad_id = null;
    }
  }
  if (has('assignee')) {
    const a = b.assignee || null;
    if (a !== null && !CONCEPT_ASSIGNEES.includes(a)) throw bad(`Assigned to must be one of: ${CONCEPT_ASSIGNEES.join(', ')}, or nobody.`);
    out.assignee = a;
  }
  if (has('format')) {
    if (!FORMATS.includes(b.format)) throw bad('Pick Video or Static.');
    out.format = b.format;
  }
  if (has('stage')) {
    if (!STAGES.includes(b.stage)) throw bad(`Stage must be one of: ${STAGES.join(', ')}.`);
    out.stage = b.stage;
  }
  return out;
}

// 1. FOOTAGE IN/DECEMBER DROP 2/WHOLE DROP/RUG DROP (ALL STYLES), and the same under 2. ADS OUT.
const upperName = (v) => dbx.safeName(v).toUpperCase() || 'UNNAMED';
function folders(base, dropFolder, conceptName, FOLDERS) {
  const tail = [upperName(dropFolder), WHOLE_DROP_FOLDER, upperName(conceptName)];
  return {
    footage: dbx.joinPath(base, FOLDERS.footageIn, ...tail),
    out: dbx.joinPath(base, FOLDERS.out, ...tail),
  };
}

// The concept as the cloud video maker reads it: a team concept with no creative_asset_id and no hooks of its
// own (the video maker writes them). brief.cloud.whole_drop names the products, so it uses clips of all of them.
function teamConcept(creative, dropName) {
  return {
    id: null,
    concept_name: creative.concept_name,
    product_name: `${dropName} (whole drop)`,
    angle: null,
    execution: null,
    hook_variations: [],
  };
}

module.exports = { STAGES, WHOLE_DROP_FOLDER, PLACEHOLDERS, FORMATS, badLink, cleanFields, folders, teamConcept };
