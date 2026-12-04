# Whole drop creatives (v2.1.2)

Ads that show several or all of a drop's products together in ONE creative, as opposed to the single-product concepts planned on each product page. The team's examples: a roll bar talk-through, a rug drop with every style, a founder video, a ladder climb.

## Where

Upcoming Drops → a drop → the **Whole drop creatives** box, between the drop's summary bar and its product cards.

## What the team can do

* **Quick add** one of the starters (the four examples above) or a name used on another drop, or **+ Add** a new one.
* **✨ Suggest ideas**: Claude looks at the drop's products (names, colours and, when ApparelMagic has them, pictures) and suggests 4 whole drop concepts the drop doesn't have yet. An optional box steers it ("more talking videos", "summer"). Nothing is saved until someone presses **+ Add** (or **+ Add all**).
* Click a card to open it. Each one has a name, an **edit style** (Music edit, Talking, Static), the **products in it** (all by default), the idea, the script (the edit beat by beat, talking points, or the layout, depending on the style), hooks, what to shoot, status (Idea, Shooting, Editing, Done, Live) and who it's assigned to (the same Mark / Steve / Shez / Til roster as Creative Production).
* **✨ Write it with AI** fills the idea, script, hooks and shot list from the drop's products. It only fills the window: nothing is saved until Save.
* **✨ Make ads** (Music edits only, Editing module only): the cloud video maker makes 5 ads, the same way as Make ads on a product. The footage goes in `AI ADS BUILDER/1. FOOTAGE IN/<DROP>/WHOLE DROP/<CONCEPT>` (the app makes the folder when the window opens), songs are optional (uploaded, beside the footage, else from example ads, then older WNDRR ads), and the ads land in the same path under `2. ADS OUT`. The ads appear under the cards to watch and pick.

Example ads help the video maker copy a concept's look: put a few in `AI ADS BUILDER/EXAMPLES/<concept name>` (named like the creative, e.g. `RUG DROP (ALL STYLES)`).

## How it's built

* Table `drop_creatives` (db/schema.sql, additive). Its own table on purpose: `creative_assets` is one concept for one colourway and drives every product coverage count, so whole drop creatives never change product coverage, targets or planning numbers.
* `src/lib/dropCreatives.js` (pure: starters, field cleaning, Dropbox folder names, Claude prompts and answer parsing) and `src/routes/dropCreatives.js` (`/api/drop-creatives`, Drops module; making ads also checks the Editing module).
* AI ads are ordinary `ai_builder_jobs` rows (runner `cloud`) with `drop_creative_id` set and no `product_code`. `brief.cloud.whole_drop = { drop_name, products }` tells the cloud video maker (github.com/brendanolver/wndrr-video-worker, `planWholeDrop` in scripts/ai.mjs and scripts/wholeDrop.mjs) to use clips of every listed product and to show each product once per video, in a different order in each of the 5 videos. A video maker that predates this ignores `whole_drop` and plans it as one product, so deploy the video maker first.
* Claude calls use the app's existing `ANTHROPIC_API_KEY` / `COPY_AI_MODEL` (`copyAi.callModel`). If a product picture can't be opened, the request is retried without pictures.
* Page: `public/dropCreatives.js` + `public/dropCreatives.css`; the video tiles and player are aiBuilder.js's.

## Not yet

* Talking videos (roll bar talk-through, founder video) can be planned and scripted with AI, but the video maker only makes music edits so far. Making them needs the speaker's voice kept, the best takes chosen and captions added.
* Send to Meta isn't offered for whole drop ads yet (a whole drop ad has no single product page or Ad Setup copy to take its link and text from).
