// v2.8.1 (WNDRR, 15 Dec 2026: "Creative Production – Ad Review & Editing Workspace"): Generate New Version in the View Ads workspace.
// One ad is the starting point. The person changes any of its hook, font and weight, song, text position (v2.9.8), and adds editing instructions, and asks for
// 1 to 5 new versions. Whatever they didn't change stays as it is in that ad, as far as the video maker can:
//   No instructions, and the ad has its recipe (ads made from v2.5.0): the same clips in the same order, with its pace and text look, cut to
//     the beat of the song (a new one, or its own). Nothing is planned again, so there's no Claude cost. 2 to 5 versions each get their own
//     hook (the one in the box, then the concept's Concept Dev hooks not on an ad yet), all with the same clips.
//   Instructions (or an older ad, or more versions than there are hooks): planned again from the same footage, starting from this ad (the
//     video maker is shown it, as a Redo is), with the instructions as the newest note and the new hook, font and song on top.
// The ad itself is never touched: the new versions are a new set beside it. Built here without the database, so it can be tested on its own
// (routes/aiCloud.js POST /regenerate checks the ad, the footage and the song, and queues it).
const cloud = require('./aiCloud');
const editChoices = require('./editChoices');

const bad = (message) => Object.assign(new Error(message), { status: 400 });
const sameText = (a, b) => editChoices.sameHook(a) === editChoices.sameHook(b);
const fontKey = (f) => (f && f.id ? `${f.id}/${f.weight === 'regular' ? 'regular' : 'bold'}` : '');

// The font an ad was made in (picked in Make Edits from v2.7.8), else null: the video maker's own for its text style
function adFont(recipe) {
  const r = cloud.cleanRecipe(recipe);
  return r && r.text_font ? { id: r.text_font, weight: r.text_weight || 'bold' } : null;
}

// What changes, as the person sees it ("hook", "song", "font", "position"), for the toast and the library line. 'position' also tells the video
// maker the spot was picked this time, so it wins over a spot the instructions name (worker.mjs pickedNow).
function changesOf({ hookChanged, fontChanged, songChanged, positionChanged = false, instructions }) {
  return [hookChanged ? 'hook' : '', fontChanged ? 'font' : '', positionChanged ? 'position' : '', songChanged ? 'song' : '', instructions ? 'instructions' : ''].filter(Boolean);
}

// v2.9.8: where an ad's hook text sits: the spot it was made with (its recipe's, else its set's), else 'auto' (off the clothes, near the middle)
function adPosition(recipe, wasCloud) {
  const r = cloud.cleanRecipe(recipe);
  if (r && r.text_position) return r.text_position;
  const w = cloud.textPositionOf(wasCloud && wasCloud.text_position);
  return w || 'auto';
}

// The hooks for N versions: the one in the box first, then the concept's Concept Dev hooks that aren't on one of its ads yet
function versionHooks(hook, count, conceptHooks = [], usedHooks = []) {
  const first = editChoices.cleanHookLines(hook);
  if (count <= 1) return first ? [first] : [];
  const skip = new Set([first, ...usedHooks].map(editChoices.sameHook));
  const rest = (conceptHooks || []).map(cloud.cleanHook).filter((h) => h && !skip.has(editChoices.sameHook(h)) && skip.add(editChoices.sameHook(h)));
  return [first, ...rest].filter(Boolean).slice(0, count);
}

// prev: the job the ad came from ({ id, brief, result }); video: the ad ({ id, hook, song, video_number, recipe, seconds, file_path });
// choice: editChoices.readChoice's answer (hook, variations, font, musicPaths, songSource, song); keepSong: "Keep current song";
// instructions: the editing instructions (cleaned); conceptHooks / usedHooks: for extra versions' hooks; songName: the new song, for notes.
// Returns { mode: 'same_clips' | 'planned', brief, hooks, changes, learn } or throws a 400 when nothing would change.
function planFor({ prev, video, choice, keepSong, instructions = '', conceptHooks = [], usedHooks = [], songName = null }) {
  const was = prev.brief.cloud;
  const adHook = editChoices.cleanHookLines(video.hook);
  const hook = choice.hook || adHook;
  const count = choice.variations || 1;
  const hookChanged = Boolean(hook) && !sameText(hook, adHook);
  const own = adFont(video.recipe) || (was.text_font ? { id: was.text_font, weight: was.text_weight || 'bold' } : null);
  const fontChanged = Boolean(choice.font) && fontKey(choice.font) !== fontKey(own);
  const positionChanged = Boolean(choice.position) && choice.position !== adPosition(video.recipe, was);
  const songChanged = !keepSong;
  const changes = changesOf({ hookChanged, fontChanged, songChanged, positionChanged, instructions });
  if (!changes.length && count === 1) throw bad('Change the hook, font, text position or song, or add editing instructions, first.');
  const hooks = versionHooks(hook, count, conceptHooks, usedHooks);
  const keep = cloud.keepFrom(video.recipe, prev.result && prev.result.engine);
  const recipe = cloud.cleanRecipe(video.recipe);
  const team = (prev.brief.team_concepts || []).map((c) => ({ ...c, hooks: [...(c.hooks || [])] }));
  if (team[0]) {
    if (count > 1) team[0].hooks = editChoices.setHooks(team[0].hooks, hook, []);
    cloud.withHook(team[0], hook);
  }
  // the ad's earlier brief, without what belonged to how it was made (the template and lessons are added as they are now, by the route)
  const {
    feedback: _f, keep: _k, remake: _r, before: _b, history: _h, template: _t, reference: _ref, template_notes: _n, template_problem: _p, template_when_fits: _w,
    song_source: oldSongSource, music_paths: oldMusic, retry_of: _retry, regen_of: _regen, ...earlier
  } = was;
  const font = choice.font ? { text_font: choice.font.id, text_weight: choice.font.weight } : {};
  // v2.9.8: the spot picked now ('auto' too, so an ad made at a set spot can go back to the video maker's own), else the ad's own as it was
  const position = positionChanged ? { text_position: choice.position } : {};
  const from = { from_job_id: prev.id, from_video_id: video.id, video_number: video.video_number || null };
  const regenOf = { ...from, changes, versions: count };
  const exampleSong = songChanged && choice.song === 'example';
  const librarySong = songChanged && choice.songSource ? choice.songSource : null;
  const newPaths = songChanged ? (choice.musicPaths || []) : [];

  if (!instructions && keep && hooks.length === count && hooks.length > 0) {
    // the same clips, in the same order (routes/aiCloud.js /remake, v2.5.0, with the font and more than one version)
    const keepSongOf = librarySong || (exampleSong ? null : keep.song);
    return {
      mode: 'same_clips',
      hooks,
      changes,
      learn: false,
      brief: {
        ...prev.brief,
        team_concepts: team,
        cloud: {
          ...earlier,
          ...font,
          ...position,
          videos: count,
          hook: hook || null,
          music_paths: newPaths,
          // if the footage folder changed since, it's planned again: with the library song, or (kept) the ad's own
          ...(librarySong ? { song_source: librarySong } : !exampleSong && keep.song ? { song_source: keep.song } : {}),
          keep: { ...keep, song: keepSongOf },
          remake: {
            ...from,
            new_song: songChanged ? (songName || (exampleSong ? 'the example ad\'s song' : 'a new song')) : null,
            new_hook: hookChanged ? hook : null,
            new_font: fontChanged ? choice.font.id : null,
            ...(positionChanged ? { new_position: choice.position } : {}),
            ...(exampleSong ? { example_song: true } : {}),
            ...(count > 1 ? { hooks } : {}),
            same_clips: true,
          },
          regen_of: regenOf,
        },
      },
    };
  }

  // planned again from the same footage, starting from this ad
  const before = cloud.beforeFor(prev, [video]);
  if (before && exampleSong) before.videos = before.videos.map((v) => ({ ...v, song: null })); // not "the same song as before"
  const asked = instructions || (count > 1
    ? `Make ${count} versions of this ad, each with its own hook. Keep its footage, shots, pace, song and text look as close to it as you can.`
    : 'Make this ad again with the changes in the settings. Keep its footage, shots, pace and text look as close to it as you can.');
  const originalNotes = cloud.originalNotesOf(prev.brief);
  // the song: a new one; else the ad's own (its recipe's), or for an ad with no recipe the songs its set was made with
  const songs = songChanged
    ? { music_paths: newPaths, ...(librarySong ? { song_source: librarySong } : {}) }
    : recipe && recipe.song ? { music_paths: [], song_source: recipe.song } : { music_paths: oldMusic || [], ...(oldSongSource ? { song_source: oldSongSource } : {}) };
  return {
    mode: 'planned',
    hooks,
    changes,
    learn: Boolean(instructions),
    brief: {
      ...prev.brief,
      team_concepts: team,
      notes: cloud.feedbackNotes(asked, [adHook], originalNotes),
      cloud: {
        ...earlier,
        ...font,
        ...position,
        ...songs,
        videos: count,
        hook: hook || null,
        ...(instructions ? { feedback: { text: instructions, from_job_id: prev.id, from_video_id: video.id } } : {}),
        history: cloud.redoHistory(was),
        original_notes: originalNotes,
        ...(before ? { before } : {}),
        regen_of: regenOf,
      },
    },
  };
}

module.exports = { planFor, versionHooks, adFont, adPosition, changesOf };
