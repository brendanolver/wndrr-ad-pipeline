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
const SYSTEM = `You keep the list of lessons that WNDRR's AI video maker follows. WNDRR is a streetwear brand. The video maker plans short, music-only product ads (9:16 Reels) from raw footage: it picks which clips open the ad, which clips go in the middle and their order, the ending shot, the on-screen hook lines, the pace of the cuts (steady, fast or relaxed) and the hook text style (classic, bold or tall).

The team just had a set of ads made again with feedback. Turn the feedback into lessons that should apply to FUTURE ads too, so nobody has to say it again.
- Leave out anything that only fits this product or this set of ads: a colourway, a clip, "the second one", this product's name, a one-off hook.
- Each lesson is one short, plain instruction (under 200 characters), written as a rule, e.g. "Open on the drop itself, not on a close-up." or "Keep hook lines under 6 words."
- scope "all" if it fits every kind of ad, "concept" if it only fits this concept.
- Don't repeat a lesson that's already on the list. If the feedback changes one, give the new wording and that lesson's id in replaces.
- Most feedback has at most one or two general lessons. If there's nothing general, return an empty list.
Answer with JSON only: {"lessons":[{"text":"...","scope":"all"|"concept","replaces":null}]}`;

function prompt({ feedback, conceptName, productName, existing = [] }) {
  const list = existing.length ? existing.map((l) => `${l.id}. ${l.concept_name ? `[${oneLine(l.concept_name)}] ` : ''}${cleanLesson(l.lesson)}`).join('\n') : '(none yet)';
  return {
    system: SYSTEM,
    messages: [{
      role: 'user',
      content: `CONCEPT: ${oneLine(conceptName) || '(unknown)'}\nPRODUCT: ${oneLine(productName) || '(unknown)'}\n\nLESSONS ALREADY ON THE LIST:\n${list}\n\nTHE TEAM'S FEEDBACK:\n${oneLine(feedback)}`,
    }],
  };
}

// The model's answer -> [{ text, scope, replaces }]; anything unreadable gives [].
function parse(text) {
  const s = String(text || '');
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start < 0 || end <= start) return [];
  let json;
  try { json = JSON.parse(s.slice(start, end + 1)); } catch (e) { return []; }
  return (Array.isArray(json && json.lessons) ? json.lessons : []).map((l) => ({
    text: cleanLesson(l && l.text),
    scope: l && l.scope === 'concept' ? 'concept' : 'all',
    replaces: Number.isInteger(Number(l && l.replaces)) && Number(l.replaces) > 0 ? Number(l.replaces) : null,
  })).filter((l) => l.text).slice(0, 5);
}

// After a Redo: learn from its feedback. Runs in the background; returns what it added or changed.
// call = copyAi.callModel (the app's Claude), replaceable in tests.
async function learn(db, { feedback, conceptName, productName, jobId = null, userId = null, call }) {
  const text = oneLine(feedback);
  if (!text) return { added: 0, changed: 0 };
  const existing = (await db.query('SELECT id, lesson, concept_name FROM ai_lessons ORDER BY id')).rows;
  const answer = await call({ ...prompt({ feedback: text, conceptName, productName, existing }), maxTokens: 1500 });
  const found = parse(answer && answer.text);
  let added = 0;
  let changed = 0;
  for (const l of found) {
    const concept = l.scope === 'concept' ? cleanConcept(conceptName) : null;
    if (l.replaces && existing.some((x) => x.id === l.replaces)) {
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
  return { added, changed };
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

module.exports = { MAX_LESSON, MAX_IN_BRIEF, cleanLesson, cleanConcept, fits, forConcept, loadFor, prompt, parse, learn, SYSTEM, notDoneOf, askedOf };
