# Overall drop creative (v2.1.4, updated v2.1.6, v2.1.7, v2.1.8, v2.2.0, v2.2.1 and v2.2.5)

Ads that use several or all of a drop's products together in ONE creative, as opposed to the single-product concepts planned on each product page. The team's examples: a roll bar talk-through, a rug drop with every style, a founder video, a ladder climb.

## Where

Upcoming Drops → a drop → **Overall Drop Creative**, under the product cards. It is the same table as a product's Creative Production, with the same look:

| # | Concept | Example | Generated Ads | Action | Assigned To | Filmed | Edited | Uploaded to Meta |

(v2.1.6: no ··· menu and no bin, at the team's request. v2.2.0: Reference became Example, and AI Ads became Generated Ads and Action, like on a product; the new Action column only holds + Make ads.)

* **Placeholders (v2.1.5)**: the first time a drop that hasn't launched yet is opened, its table starts with the team's list: Range Layout, Unboxing, Roll Bar Talkthrough, Rug Drop, Green Screen (Replying to Comments), Ladder Flatlay, Buying For Target (Son, Boyfriend etc.) (`PLACEHOLDERS` in src/lib/dropCreatives.js). Added once per drop (`drops.overall_creative_seeded`), skipping any the drop already has by name, so one the team removes doesn't come back; past drops are left alone. Range Layout is Static.
* **Video / Static (v2.1.5)**: chosen when adding, like on a product. A Static one (a still image) only has the Uploaded to Meta box and no AI ads. Product pages do the same for their Static concepts (e.g. Concrete Flatlay).
* **+ Add New Concept**: a name, Video or Static, and a reference link if there is one (a video or post to copy).
* v2.2.3: the example can be **a link or a Meta ad's name** (as in Ads Manager); a Meta ad shows its own cover and plays in the example window. Range Layout starts with the team's example (since v2.3.0 #335 … DEC DEL. 2 … RANGE LAYOUT; #345 before that, which hadn't run so the app never found it). An example whose ad isn't in the app's Meta data yet is tried every 3 hours (v2.2.5). v2.2.6 adds the team's examples for Roll Bar Talkthrough (#320 … ROLL BAR TALK-THROUGH), Rug Drop (#331 … RUG DROP) and Buying For Target (#328 … KACIE HAUL), v2.2.7 Green Screen (BF RELOADED LIVE 12 #337 … REPLY TO COMMENT) and Ladder Flatlay (MID SALE 65 #338 … 50% OFF), and v2.2.9 Unboxing (#332 … UNBOXING, Dezzy B); each is set once on upcoming drops' concepts that have no example. See docs/ai-ads-builder.md, Examples that are Meta ads.
* **Example** (v2.2.0; it was Reference): a small picture of the concept's example link; clicking it opens the example in a window (it plays there when the site allows it, else **Open the original ↗**), and the same window has the link to change or **Remove**. With no link, a dashed **+** square opens the window to paste one. (v2.1.8's **▶ Examples (N)** is gone; see docs/ai-ads-builder.md.)
* **AI Ads** (AI Ads Builder page only since v2.1.7, like on a product; it used to be the Editing page): an arrow before the concept name opens its ads (v2.1.7), and each ad has a ✕ to hide it. **+ Make ads** (the Action column since v2.2.0) opens a window with the concept's Dropbox folder, `AI ADS BUILDER/1. FOOTAGE IN/<DROP>/WHOLE DROP/<CONCEPT>` (made when the window opens), optional songs, a hook line (v2.2.1) and a note for the AI. The cloud video maker makes 5 ads into the same path under `2. ADS OUT`, or 1 ad when a song or a hook line is given (v2.2.1; see docs/ai-ads-builder.md, 1 ad or 5); **N ads** in Generated Ads opens them in a panel under the concept to watch and pick (v2.1.6), with the same **Edit & regenerate** card beside them as a product (v2.1.9; see docs/ai-ads-builder.md). There is no Send to Meta here, as before. The folders are made ahead of time too (v2.1.6, below).
* **Assigned To**: the same roster as Creative Production. Filled in automatically (v2.1.6): a Static concept or Concrete Drop is **Shez**, anything else **Mark** (`src/lib/dropAssign.js`; v2.3.1: Unboxing and UGC are Shez's too); since v2.1.7 those two people are chosen in Settings › Shoot Prep. It can still be changed by hand.
* **Filmed / Edited / Uploaded to Meta**: one line, like a product concept's status. Ticking a later box ticks the earlier ones; unticking one clears the later ones.
* **In the drop's total (v2.3.2)**: the drop card's numbers (e.g. January Drop 1's 0/29) and the drop page's Creatives count each Overall Drop Creative concept as one more required, done once Uploaded to Meta is ticked, on top of the products' required creatives (each product counts only up to what it needs). Hover the numbers to see the split. Ticking or adding a concept updates them straight away. The coloured dots are still one per product.

Example ads help the video maker copy a concept's look: put a few in `AI ADS BUILDER/EXAMPLES/<concept name>`.

## Dropbox folders made ahead of time (v2.1.6)

Every few hours (first 2 minutes after the app starts, then every 6 hours) the app makes the footage and ads-out folders for every drop that hasn't launched yet, so the team can drop raw footage in before anyone opens the page: `1. FOOTAGE IN/<DROP>/<PRODUCT>/<CONCEPT>` for each product's video concepts (the product's plan is made first if nobody has opened it), and `1. FOOTAGE IN/<DROP>/WHOLE DROP/<CONCEPT>` for each video Overall Drop Creative (since v2.2.5 only when the drop has more than one product: the team took WHOLE DROP out of the one-product drops), plus the same under `2. ADS OUT`. Still-image concepts get none. Existing folders are left alone and nothing is deleted. Since v2.2.5 a drop's folders follow its name: when an upcoming drop is renamed (or its number moves), its folders are moved to the new name first (see docs/ai-ads-builder.md). `src/lib/dropFolders.js`; `DROP_FOLDERS=off` turns it off. The log says `Dropbox folders ready for <drop>: N folders, M new`.

## Settings and order (v2.3.7)

WNDRR, 7 Dec 2026: "we need this to be put into settings also.. so if the order gets moved in settings, it needs to change the order as per that on show", and "if its an individual product, we don't need the overall drop creative".

* **Settings › Creative Playbook › Overall Drop Creative** holds the concepts (table `drop_creative_concepts`: name, Video / Static, example, rank, active), with the same controls as Proven Winners: drag or the arrows to reorder, Edit, Active / Inactive, Delete, + Add. It started as the team's 7 (the old fixed list, `PLACEHOLDERS`), once, at start-up (`lib/dropConcepts.js seedOnce`), and every drop's existing rows were linked to them by name (`drop_creatives.concept_id`).
* **Order**: every drop's table is listed in the Settings order; a row whose name isn't in Settings sits at the bottom. Moving one in Settings moves it on every drop.
* **What a change reaches** (upcoming drops only; launched drops never change): Add, or Active again, puts it on every upcoming drop that already has its list. Inactive, or Delete, takes it off upcoming drops where nothing has been done on it (still planned, no AI ads asked for); anywhere with work on it, it stays. A new example shows on drops whose concept has none or still has the old Settings one. A new name or Video / Static is for drops from then on: a drop's row keeps its name, which names its Dropbox folder.
* **One product**: a drop with one product (any number of colours) gets no Overall Drop Creative, doesn't show the section, and its Creatives total doesn't count it (Reaper Panel Trackshort: 0 / 10, not 0 / 17). It isn't marked as done, so a second product joining it brings the concepts. A one-product drop where work on one of these has already started keeps showing and counting it, so nothing done is hidden.
* A product's own concepts follow **Proven Winners**' order the same way (`orderPlansByPlaybook` in `routes/dropProductPlans.js`): a concept takes its Playbook entry's place (for one added by hand, the entry with its name), anything not in the Playbook goes at the bottom.

## How it's built

* Table `drop_creatives` (db/schema.sql, additive): concept_name, reference_link, assignee, stage (planned / filmed / edited / uploaded), format (video / static, v2.1.5). Its own table on purpose: `creative_assets` is one concept for one colourway and drives every product coverage count, so these never change product coverage, targets or planning numbers.
* `src/lib/dropCreatives.js` (pure: field cleaning, Dropbox folder names, the video maker's concept) and `src/routes/dropCreatives.js` (`/api/drop-creatives`, Drops module; making ads also checks the Editing module).
* AI ads are ordinary `ai_builder_jobs` rows (runner `cloud`) with `drop_creative_id` set and no `product_code`. `brief.cloud.whole_drop = { drop_name, products }` tells the cloud video maker (github.com/brendanolver/wndrr-video-worker, `planWholeDrop` in scripts/ai.mjs and scripts/wholeDrop.mjs) to use clips of every product and show each one once per video, in a different order in each of the 5. A video maker that predates this plans it as one product, so deploy the video maker first.
* Page: `public/dropCreatives.js` + `public/dropCreatives.css`; the table uses the product page's dpv-* / aibp-* styles, and the video tiles and player are aiBuilder.js's.

## Not yet

* The video maker makes music edits only, so Make ads on a talking concept (roll bar talk-through, founder video) makes a music edit of the footage. Keeping the speaker's voice and adding captions is the next step.
* Send to Meta isn't offered for these ads yet (they have no single product page or Ad Setup copy to take a link and text from).
