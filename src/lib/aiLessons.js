// v2.4.1: what the AI has learnt (WNDRR, 9 Dec 2026: "everytime a user adds feedback to redo an ad, it needs to take that into its knowledge
// and learn so the user isnt telling the same thing over and over").
// Each Redo note is turned into general lessons by Claude (product-specific asks are left out), kept in ai_lessons, and every new set of AI ads
// gets them (brief.cloud.lessons; the video maker reads them before the team's own notes). A lesson can fit every concept or one concept.
// The team sees, edits, adds and deletes them in Settings › Creative Playbook › What the AI has learnt. Pure helpers here, plus learn().
const { conceptScore } = require('./aiCloud');

const MAX_LESSON = 240;
const MAX_IN_BRIEF = 40; // the newest ones, if the list ever gets that long
const MAX_CONCEPT = 120;

const oneLine = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
const cleanLesson = (text) => oneLine(text).slice(0, MAX_LESSON);
const cleanConcept = (text) => oneLine(text).slice(0, MAX_CONCEPT) || null;

// Does a lesson fit this concept? One with no concept fits every concept; one for "Concrete Drop" fits "Concrete Drop" (and "Concrete Drops").
function fits(lesson, conceptName) {
  if (!lesson || !lesson.concept_name) return true;
  if (!conceptName) return false;
  return oneLine(lesson.concept_name).toLowerCase() === oneLine(conceptName).toLowerCase() || conceptScore(lesson.concept_name, conceptName) >= 1;
}

// rows (newest first) -> the lessons for one concept, as plain lines ("Concrete Drop: ..." for a concept's own).
function forConcept(rows, conceptName) {
  return (rows || []).filter((r) => fits(r, conceptName)).slice(0, MAX_IN_BRIEF)
    .map((r) => (r.concept_name ? `${oneLine(r.concept_name)}: ${cleanLesson(r.lesson)}` : cleanLesson(r.lesson)))
    .filter(Boolean)
    .reverse(); // oldest first, so the list reads in the order it was learnt
}

async function loadFor(db, conceptName) {
  const rows = (await db.query('SELECT lesson, concept_name FROM ai_lessons ORDER BY created_at DESC, id DESC')).rows;
  return forConcept(rows, conceptName);
}

// ---------- Turning one Redo note into lessons (Claude) ----------
// v2.5.4 (WNDRR, 10 Dec 2026: "it doesnt need to be a lesson as such, but more so able to make changes", "when i talk to you you always
// understand and action what i need, i need it to be the same"). Until v2.5.3 every Redo note became rules for every future ad, made firmer
// than the note ("slightly shorter" became "under 0.5 seconds"), and later notes never took them back: 8 notes on one Rug Drop ad left 17
// rules that made every ad's cuts too quick. Now the Redo itself makes the changes to that ad (the video maker sees the ad), and a note only
// becomes a lesson when it's meant for every ad: it says so, or the team has now asked the same thing on another ad. A note that takes back
// what a lesson says changes or removes that lesson. Only lessons that came from notes are changed or removed this way, never the team's own.
const SYSTEM = `You look after the short list of standing preferences ("lessons") that WNDRR's AI video maker follows on every new ad. WNDRR is a streetwear brand. The video maker plans short, music-only product ads (9:16 Reels) from raw footage: which clips open the ad, which go in the middle and in what order, the ending shot, the on-screen hook line, the pace of the cuts and the text look.

Someone on the team just pressed Redo on an ad and wrote the note below. The Redo already makes the changes to that ad (the video maker sees the ad and the note), so nothing is lost if you save nothing. Your only job is what a good editor does with a client's comments: remember their standing preferences, and never turn a one-off fix into a rule.

Save a lesson only when:
- the note says it's for every ad, or from now on ("always", "every time", "from now on", "in future", "never", "on all our ads"), or
- the same thing is now being asked on a different ad (see NOTES ON OTHER ADS), so the team is having to repeat themselves.
Don't save:
- fixes to this ad: a shot here is too long or too short, cut earlier or later here, swap or move a clip, a different moment, this hook, this colourway, this song;
- reactions to how this ad came out ("now you're cutting too early", "the timing isn't right", "some cuts are too quick");
- anything that only fits this footage or this product.
Most notes give no lesson at all: then return an empty list.

Writing a lesson: keep the team's own meaning and amounts. Never make it firmer, more extreme or more exact than they said ("slightly shorter" never becomes "under 0.5 seconds"). One short plain instruction under 200 characters. scope "concept" (this concept only) unless the note says it's for all ads or it's clearly about every kind of ad (e.g. the text look): then "all".

Keeping the list right (only lessons marked [from a note] can be changed or removed):
- If the note takes back or contradicts a lesson (e.g. a lesson says to cut quickly and the note says the cuts are too quick), remove it (its id in remove) or, if part of it still holds, rewrite it (its id in replaces).
- Don't repeat a lesson that's already on the list.
Answer with JSON only: {"lessons":[{"text":"...","scope":"all"|"concept","replaces":null}],"remove":[]}`;

const MAX_OTHER_NOTES = 20;

function prompt({ feedback, conceptName, productName, existing = [], history = [], others = [] }) {
  const list = existing.length
    ? existing.map((l) => `${l.id}. ${l.concept_name ? `[${oneLine(l.concept_name)}] ` : ''}${l.source === 'team' ? '[the team\'s own] ' : '[from a note] '}${cleanLesson(l.lesson)}`).join('\n')
    : '(none yet)';
  const before = (history || []).map(oneLine).filter(Boolean);
  const elsewhere = (others || []).filter((o) => o && oneLine(o.note)).slice(0, MAX_OTHER_NOTES)
    .map((o) => `- [${oneLine(o.concept) || 'unknown concept'} / ${oneLine(o.product) || 'unknown product'}] ${oneLine(o.note).slice(0, 400)}`);
  return {
    system: SYSTEM,
    messages: [{
      role: 'user',
      content: `CONCEPT: ${oneLine(conceptName) || '(unknown)'}\nPRODUCT: ${oneLine(productName) || '(unknown)'}\n\nLESSONS ALREADY ON THE LIST:\n${list}\n\n`
        + `EARLIER NOTES ON THIS SAME AD (oldest first; already made):\n${before.length ? before.map((t, i) => `${i + 1}. ${t}`).join('\n') : '(none: this is the first note on it)'}\n\n`
        + `NOTES ON OTHER ADS (newest first):\n${elsewhere.length ? elsewhere.join('\n') : '(none)'}\n\n`
        + `THE TEAM'S FEEDBACK:\n${oneLine(feedback)}`,
    }],
  };
}

// The model's answer -> { lessons: [{ text, scope, replaces }], remove: [ids] }; anything unreadable gives nothing.
function parseAnswer(text) {
  const s = String(text || '');
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start < 0 || end <= start) return { lessons: [], remove: [] };
  let json;
  try { json = JSON.parse(s.slice(start, end + 1)); } catch (e) { return { lessons: [], remove: [] }; }
  const lessons = (Array.isArray(json && json.lessons) ? json.lessons : []).map((l) => ({
    text: cleanLesson(l && l.text),
    scope: l && l.scope === 'concept' ? 'concept' : 'all',
    replaces: Number.isInteger(Number(l && l.replaces)) && Number(l.replaces) > 0 ? Number(l.replaces) : null,
  })).filter((l) => l.text).slice(0, 5);
  const remove = [...new Set((Array.isArray(json && json.remove) ? json.remove : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 20);
  return { lessons, remove };
}
// Just the lessons (as before v2.5.4).
const parse = (text) => parseAnswer(text).lessons;

// Recent Redo notes on other ads, so a repeated ask can be spotted (the ones in this Redo's own history are left out).
async function otherNotes(db, { jobId, history = [] }) {
  const mine = new Set((history || []).map((t) => oneLine(t).toLowerCase()));
  const rows = (await db.query(
    `SELECT brief->'cloud'->'feedback'->>'text' AS note, brief->'cloud'->>'concept_name' AS concept, brief->'cloud'->>'product_name' AS product
       FROM ai_builder_jobs WHERE brief->'cloud'->'feedback'->>'text' IS NOT NULL AND id <> $1 ORDER BY id DESC LIMIT 60`, [jobId || 0])).rows || [];
  return rows.filter((r) => oneLine(r.note) && !mine.has(oneLine(r.note).toLowerCase())).slice(0, MAX_OTHER_NOTES);
}

// After a Redo: learn from its feedback. Runs in the background; returns what it added, changed or removed.
// call = copyAi.callModel (the app's Claude), replaceable in tests.
async function learn(db, { feedback, history = [], conceptName, productName, jobId = null, userId = null, call }) {
  const text = oneLine(feedback);
  if (!text) return { added: 0, changed: 0, removed: 0 };
  const existing = (await db.query('SELECT id, lesson, concept_name, source FROM ai_lessons ORDER BY id')).rows;
  const others = await otherNotes(db, { jobId, history: [...(history || []), text] });
  const answer = await call({ ...prompt({ feedback: text, conceptName, productName, existing, history, others }), maxTokens: 1500 });
  const found = parseAnswer(answer && answer.text);
  const fromNote = (id) => existing.some((x) => x.id === id && x.source !== 'team');
  let added = 0;
  let changed = 0;
  let removed = 0;
  for (const l of found.lessons) {
    const concept = l.scope === 'concept' ? cleanConcept(conceptName) : null;
    if (l.replaces && fromNote(l.replaces)) {
      changed += (await db.query(
        'UPDATE ai_lessons SET lesson = $1, concept_name = $2, feedback = $3, from_job_id = $4, updated_at = now() WHERE id = $5',
        [l.text, concept, text.slice(0, 1000), jobId, l.replaces])).rowCount;
      continue;
    }
    if (existing.some((x) => oneLine(x.lesson).toLowerCase() === l.text.toLowerCase())) continue;
    await db.query(
      `INSERT INTO ai_lessons (lesson, concept_name, source, feedback, from_job_id, created_by_user_id) VALUES ($1, $2, 'feedback', $3, $4, $5)`,
      [l.text, concept, text.slice(0, 1000), jobId, userId]);
    added += 1;
  }
  const gone = found.remove.filter((id) => fromNote(id) && !found.lessons.some((l) => l.replaces === id));
  if (gone.length) removed = (await db.query(`DELETE FROM ai_lessons WHERE id = ANY($1::int[]) AND source = 'feedback'`, [gone])).rowCount;
  return { added, changed, removed };
}

// v2.4.5: What the AI couldn't do (Settings › Creative Playbook). The video maker says what a note asked for that it has no setting for:
// result.not_done; ads made on 9 Dec 2026 before that only have it at the end of result.why ("… Couldn't do: …").
const MAX_NOT_DONE = 300;
const MAX_ASKED = 600;
function notDoneOf(result) {
  const r = result && typeof result === 'object' ? result : {};
  const own = typeof r.not_done === 'string' ? r.not_done : '';
  const fromWhy = !oneLine(own) && typeof r.why === 'string' ? (r.why.match(/Couldn't do:\s*([\s\S]+)$/) || [])[1] : '';
  return (oneLine(own) || oneLine(fromWhy)).slice(0, MAX_NOT_DONE);
}
// What the person asked: a Redo's note, else the notes typed when the ads were made.
function askedOf(brief) {
  const b = brief && typeof brief === 'object' ? brief : {};
  const feedback = b.cloud && b.cloud.feedback && b.cloud.feedback.text;
  return { asked: oneLine(feedback || b.notes).slice(0, MAX_ASKED), redo: Boolean(oneLine(feedback)) };
}

module.exports = { MAX_LESSON, MAX_IN_BRIEF, cleanLesson, cleanConcept, fits, forConcept, loadFor, prompt, parse, parseAnswer, otherNotes, learn, SYSTEM, notDoneOf, askedOf };
