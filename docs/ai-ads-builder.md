# AI Ads Builder (v2.0.4, Upcoming Drops in v2.0.5, cloud in v2.0.7, Send to Meta in v2.0.9, feedback and dropdowns in v2.1.6, arrow, ✕ and own page in v2.1.7, tidied in v2.1.9, Example / Generated Ads / Action columns in v2.2.0, 1 ad or 5 in v2.2.1, Meta ad examples in v2.2.3, hook copy in v2.3.8, AI switch = sidebar page only in v2.3.9, lessons / zoomed-in Concrete Drops / Make my ads in v2.4.1, Make all ads in v2.4.2, What the AI couldn't do in v2.4.5, Creative Production dashboard in v2.6.8)

## v3.3.4: "filmed like the example ad" goes by the kinds of shots

The check for a template marked `only_when_fits` (Styling; video maker `ai.mjs` `templateFits`). It gave a free yes or no, and shorts filmed just like the example were a no about 1 time in 5, as the example's shots are written for long-sleeve tees. Now Claude sorts the template's shots into 1 to 4 kinds (held up on a hanger, worn...) and says which clips show each; `fitFrom` works out the answer: the opening's kind has a usable clip, and so do two thirds of the shots. Measured on real clip descriptions: 160 of 160 right, yes and no.

## v3.3.3: the words stay off the print in every opening shot

WNDRR, 30 Dec 2026, on a Concrete Drop ad whose words touched the print for its second shot: "Yes, fix it". All in the video maker (`textSpot.mjs`), for every style that uses the usual text spot; a Mixed edit already places its words shot by shot.

* `framesUnderHook` looks at every shot the words are shown over, near its start and its end (it was four moments spread over the hook, so quick shots were missed).
* Each picture has a numbered ruler (`rulerFilter`). The print's edges were read up to 9% out before, 0.4% out on average now.
* `middleTextY`: the clear spot nearest the middle, in 1% steps, between 32% and 62% down. It has to be clear in every picture, not on average. None clear: where it touches the print least.
* `spotAndEnd`: with none clear for as long as the words are up, they go at an earlier cut if that leaves a clear spot (2 seconds at least, about 3 words a second). Only for an edit template's own text length: `TEXT_TRIM` is off when a note set it.
* Song & hook keeps the ad's own spot, as before.

## v3.3.2: a whole folder at once

WNDRR, 30 Dec 2026: "would be good if you can just upload a folder and then it knows to make what ever video types are in the folder with the footage".

* `public/clipFolders.js` (pure, `test/v332Folders.test.js`): the footage folders are sorted PRODUCT / VIDEO TYPE / (shoot or colour) / clips. `cfPlan` gives one ad for each video type of each product. A new nickname for a type goes in `CF_TYPES`; a type with no edit style of its own goes in `CF_OTHER_TYPES`.
* `public/clipAds.js` `caAddFolder` fills a card for each (name, style, Core products unless the path says UGC, Collabs or Brand) and uploads its clips as usual. Nothing on the server is different: each card is an ordinary upload set.
* The browser gives the folder names only from the folder picked down, so picking just STYLING knows the type but not the product: the name is asked for.
* Clips that are online-only in Dropbox download to the Mac as they're read, so they take longer.

## v3.3.0: Mixed edits, several videos from one set of clips

WNDRR, 30 Dec 2026: "ads builder needs work, i found it was just easier to do it in this chat ... look through the sessions and try make the improvements on the ai ads builder
section". What the hand-made videos were kept or sent back for is now how the video maker works.

* **Mixed** (`clipUploads.MIXED`, `cloud.mixed`): first in the style list, not an edit template. The video maker also uses it when "Let the AI pick" finds none of the team's
  styles fits. It's in the worker: `scripts/mixed.mjs` (the steps), `director.mjs` (the plan, the team's rules, the check, and two looks at its own storyboard), `hits.mjs` (the
  song's heavy hits, and where in the song the ad sits), `pickSong.mjs` (which song). If it fails, the ad is planned the usual way.
* **Words**: `scripts/hook-lines.json` (approved lines) and the best-selling ads of that kind of product (`freshAd.bestLines`: read off the ads already, 3 sales or more, no
  prices or sales in them).
* **Songs**: the library, `music-library/team-songs.json` (17 of the team's own, listened to first: no slurs) and anything in 3. MUSIC.
* **Different every time** (`src/lib/freshAd.js`): added to the job as the video maker takes it, never saved: `songs_recent` (the last 40 ads), `other_ads` (the newest of each
  other video from the same clips) and `proven_hooks`.
* **How many videos?** `count` 1 to 5 on a card: a job each, `cloud.take` 2, 3... A hook line or song given goes on the first. `POST /api/ai-uploads/another` `{ job_id }` makes one
  more (up to 12 from the same clips). The page lists them as Video 1, 2, 3, each with its own earlier versions.
* **The recipe** keeps a mixed edit's `framing`, `ending`, `cuts: "exact"`, `mixed` and the song's `start`, so Edit ads changes only what the note is about, and a new hook or song
  keeps the same shots (the cuts move to the new song's hits).
* **Cost**: about US$0.35 to US$0.50 of AI for a mixed edit (it looks at its own work), about US$0.15 to US$0.30 for the others.

## v3.2.9: ad text written by AI for every ad

WNDRR, 30 Dec 2026: "feel like it isnt reading Shez's reference sheet well enough, or the copy in the live ads we have".

* **The writer** (`src/lib/captionWriter.js`): one request per product or bundle, up to 8 ads in each. It's shown the opening lines that sold (with how many sales), about 20
  captions from the sheet and 24 from the best-selling ads, wording left in, the same kind of product first; old prices, discounts and dates in them are blanked. The facts:
  name, colours in stock, the features every colour has on its own page of the website, and whether it's new (a drop launched in the last 60 days, or not yet).
  Each ad is given a layout (short, features or a second line at the end), so a batch isn't all the same. For a bundle it writes the headline; the app adds the deal line.
* **The check** (`problemsWith`): `copyClaims.js`, plus colours, newness, ratings, where it's made, sale talk, tags, the full product name, and an opening line that's already on another ad.
  One that fails is asked for once more with the reason; if that fails too, the box keeps the standard text.
* **What it learns from**: the caption sheet, read again when the last read is 20 hours old (`copyLibrary.startScheduler`; an empty or much smaller sheet never replaces it), and
  `live_ad_captions`, the words on the 300 best-selling creatives of the last 240 days (`src/lib/liveCaptions.js`: 50 ads in one read, each only once, giving way to
  everything else that uses Meta).
* **The window**: the preview marks the ads to write (`write_caption`, `caption_group`), and `POST …/captions` `{ video_ids }` writes them, a product at a time. Kept in
  `ai_caption` on `meta_uploads` / `ai_builder_videos` for three days, so opening the window again costs nothing. Copy approved or written in Ad Setup isn't replaced.
* **The model**: Claude Opus 5.6 (`CAPTION_AI_MODEL` to change it), or the app's usual one where the key can't use it. Under a cent an ad.

## v3.2.8: Meta Upload: style names, Apply to all, bundles, links to the first colour

WNDRR, 30 Dec 2026, five notes on the page.

* **What's it for?** lists style names only. `muLoadProducts` adds the code only when two different products share a name.
* **Apply to all** under What's it for? and Concept: `POST /api/meta-upload/videos/:id/apply` `{ what: 'product' | 'concept', video_ids }` copies that box to the
  uploads still waiting (`meta_status` empty or failed), nothing else.
* **Bundles** (`src/lib/bundles.js`): the tiles on wndrr.com/pages/bundles-deals, read every 6 hours. A tile's address says the deal
  (`bundle-shorts-buy-3-save-20`). When the page can't be read, the last list read is used, else the eight saved in the file. The one picked is in
  `meta_uploads.bundle`. The ad is named with the bundle, type BUNDLE (`am.SEND_TYPES`) and `Sale/Bundle Page`.
* **First colour** (`src/lib/firstColour.js`): the website's search gives a product's colours, pages and photos (`src/lib/wndrrSite.js`: one request at a time, and
  a 10 minute rest after "too many requests"). Claude sees the video's first seconds (`open_frames`, saved when the text on screen is read, cleared once it's sent)
  and the shop photos, and names the first colour (`first_colour`). It starts as soon as a product is picked. An older upload only has a still from about a second
  in, so it says to check. Not on the website, or not seen: the product's usual link, with a note to check it. Tried on 26 finished ads: all 26 right.

## v3.2.4: Links for products outside a drop

The live app has no Shopify connection, so a link comes from past ads, and `productAd` only looks in the drops' library. When there's still no link,
`allProducts.linkFromLastAd` uses the product's own newest ad (matched to that one product in Ad Matching, up to 3 looked at), only if it goes to a wndrr.com product
page, without its tracking bits. The note under Ad text says which page, as each colour has its own.

## v3.2.3: Every product on Meta Upload, and concepts you can search

WNDRR, 30 Dec 2026: "why arent all the products coming up? also when you select what type of video it is eg in the wild and so on would be good if you can type
and search rather than scroll". `GET /api/meta-upload/products` listed only styles in a drop. It now adds every other product (`src/lib/allProducts.js`): the app's
own styles, the stock system's catalogue once it's in memory, and the list saved for Ad Matching. One entry per product code, newest season first, after the drops'.

* A product with no drop is saved with `product_code` and no `drop_id`. `aim.productInfo(null, code)` gives the same facts with an empty drop.
* Its slot in the ad name follows how the team names those ads (`adNameSlot`): tees and sweats leave out the type that comes next (PHANTOM_HEAVY WEIGHT TEES),
  anything else keeps its full name (REAPER CARPENTER SHORT_SHORTS). Drop products are named as before.
* Write new text treats it as Core, so launch wording isn't allowed.
* The Concept box is the same search box (`muSearchHtml`, `muConceptMatches`). Emptying it removes the concept. "shorts" finds SHORT in both.

## v3.2.2: Same for all the ads: product type, text, headline, link

WNDRR, 29 Dec 2026: "can the same for all ads also work for product type, ad text, headline, & link". The first ad in Send to Meta has a button for each
(`aimSameForAll(field)`, `AIM_SAME`), next to Same person in all the ads. Each copies only its own box over what's in the other ads, and says so. The product
type goes into each ad name as well. An empty box asks to be filled in first. "Use this text for all the ads" no longer fills in empty headlines: headline has its own.

## v3.2.1: One headline for all the ads

Videos with no product start with an empty headline, and every ad needs one. **Use this headline for all the ads**, under the first ad's Headline, copies only
the headline, over anything already there. "Use this text for all the ads" still copies the text, and the headline into empty boxes only.

## v3.2.0: Meta Upload says the check comes next

WNDRR, 29 Dec 2026, with 21 videos waiting: "for the stills the section to check all the copy and the links and stuff comes up but no for video why?" It's
the same window for both, but the button said "Send 20 to Meta", as if it sent straight away, and it hadn't been pressed. Now it says **Check and send**, and a
line above the list says what comes next and that nothing goes to Meta until Create.

It said 20 of 21 because one row was stuck on "Uploading 100%": the text read from that video came back while its still picture was going in, which swaps the
row (`muReadText`), and `muNextUpload` marked the old one ready. It looks the row up again now.

## v3.1.9: Any ad set in the library

On live, all 22 of CORE's ad sets, all 6 of UGC's and 16 of the 22 in BUNDLES & PROMOTIONS have no #number in their name ("#K - HALO TRACKSHORT", "#C MARCH
2027 UGC"), and Send to Meta refused an ad set without one. The team's own ads in them still start with a number ("#328_26-WK42_…"), so now:

- Picking one shows a **Batch number** box, filled in with the next free number (`next_batch`). Change it to carry on an earlier batch. Empty, it's red
  and Create stays off. An ad set with a number in its name works as before, and that number always wins (`chooseAdSet`).
- A new ad set can be named that way too.
- The next free number also counts the ads this app has sent (`meta_payload`), as no ad set carries the number of those.

## v3.1.8: Pick the creative library

WNDRR, 29 Dec 2026: "we now have many creative libraries so we need to be able to select which creative library it goes into". There were
five ("#000 DROPS", "BUNDLES & PROMOTIONS", "UGC", "CORE" and "OLD", each "- WNDRR Creative Library EE") and the app always used the newest,
which had become CORE. Now Send to Meta has a **Creative library** pick list above Ad set, in every window (a drop product's ads, the stills on a
concept's row, Meta Upload):

- The list is every campaign with "Creative Library" in its name that isn't archived or deleted, read from Meta (`creativeLibraries`), so a new one
  shows by itself (within 10 minutes). One with the word OLD in its name is last.
- Upcoming Drops starts on the library with DROPS in its name (`suggestLibrary`), with the drop's own ad set suggested as before. Meta Upload never
  guesses: the box is red and Create stays off until one is picked. When there is only one library, it's used.
- Changing library fetches its ad sets (`POST /library`) and keeps everything typed in the ads. One library per send.
- Batch numbers run across all the libraries, so a number is never used twice.
- A library with no ad sets yet: the new ad set copies its settings from the newest ad set of another library with the same objective
  (`adSetToCopy`), and the window says which. A Page, Instagram account or tracking tags its ads don't give come from the other libraries.
- Only a creative library can be picked, and an ad set only from the library picked: the server checks both. A page opened before the update has no
  list and still sends to the newest library, as it says on it.
- Unchanged: a new ad set goes in switched off, ads go in switched on, and the campaign is never touched.

## v3.1.4: Uploads that carry on by themselves

WNDRR, 29 Dec 2026: "fix the uploads so they dont keep stopping". The live log showed the page going silent between two clips for 12 minutes
(a tab in the background, or the computer asleep, is paused by the browser), then a refresh, and with it the 26 clips still to go: only the page
had them. Now (AI Ads Builder and Meta Upload, shared code in `public/uploads.js`):

- A piece that hasn't moved for 30 seconds is sent again. A lost connection is waited for, however long, with smaller pieces while it's poor.
- The browser keeps a copy of each clip until it's in (up to 3 GB at a time), so a refresh or a closed tab carries on where it was as soon as the
  app is open, on any page. Ads asked for with Make ads are still made. In a private window Safari keeps nothing: the clips are dragged in again.
- "N clips stopped part-way": dropped in all at once, each clip goes back to its own ad (same name and size).
- Two clips at a time, and the computer is kept from falling asleep while the page is on screen. Safari only allows that just after a click or a
  drop. A closed lid still pauses it; it carries on when it's opened.
- Two windows never send the same clip at once.
- `lib/pieceUpload.js`: pieces of one file are taken one at a time, and when Dropbox has more than the app wrote down it carries on from there
  instead of starting again.

A fully hidden page can still be paused by Safari: that can't be stopped from a page, only recovered from.

## v3.1.3: Best-selling hooks for every style you can pick

The app reads the hooks off best-selling past ads once a day, but only for concepts Active in the Creative Playbook, so an ad in a swap-only style
(Faceless Try On, Concrete Zoom) had none to learn from. It now reads them for every concept with its edit template on too (`lib/provenHooks.js`).

## v3.1.2: Faceless Try On is a style you can pick

WNDRR, 29 Dec 2026, of the style list on AI Ads Builder: "why isnt faceless try on here?". That list is the concepts with an edit template on;
Faceless Try On had none, nor an example ad. Seeded once in `db/schema.sql` (marker `v312-faceless-try-on`):

- Example: Halo Trackshort, James, #306 (the most spend of any Faceless Try On ad). Its template is stored already studied, without the second of
  plain black the ad ends on ("Study again" would bring that shot back; the team notes say not to end on black).
- It stays Inactive in the Creative Playbook: planning still only uses it as the swap for Rug Drop on SHORTS. Those ads now follow the template too.
- "Let the AI pick": the video maker's style pick took try-on takes with no hanger shots for In the Wild. It's now told that a plain wall isn't a
  location (video maker, `STYLE_PICK_SYSTEM`).

## v3.1.1: Many ads at once, songs that change, and all the training on AI Ads Builder

WNDRR, 29 Dec 2026: "would be good if i can upload footage and put the info on for more than one video i need to make, press make ads and it makes
all 10 ... then press edit ads and it does them all", then "all the training we did in the upcoming drops, needs to be the same as the AI ads
builder ... i keep asking it to change the song and it wont".

**Many ads at once** (public/clipAds.js, src/routes/aiUploads.js). A person can have up to 20 open ads (`ai_upload_sets.details` keeps what's typed).
Make ads makes every ready one, and one still uploading starts by itself. Edit ads sends every note written, with its new hook and song
(`/api/ai-cloud/redo` takes `hook` and `music_path`).

**Change the song.** The video maker understood the note and left the old song out, but the next song in line was the edit template's own: the same
song. Now `/redo` and `/regenerate` send `songs_had` (src/lib/songsHad.js: every song of every earlier version), and the video maker (its
scripts/songs.mjs) uses none of them, nor any that sounds the same. Upcoming Drops had the same fault and gets the same fix.

**The training** (src/lib/uploadTraining.js). An upload has no product behind it, so these didn't reach it: the example for its product type, the
style's font, the Concrete zoom rule, the hooks of the best-selling past ads. The type now comes from the name typed (stock system first, then its
words). "Let the AI pick" had no style, so no template at all: the job now carries `style_choices` (the styles switched on), the video maker picks
the one the clips were filmed for and asks `POST /api/ai-builder/machine/jobs/:id/style`, which saves and returns the brief as if that style had
been picked on the page (`ai_picked` says so on the card). None fits: planned from the clips, as before.

Rolling back: v3.1.0 starts on this database, but uploads on AI Ads Builder fail there (it relied on one open set per person).

## v3.1.0: Stills to Meta, and AI Ads Builder from your own clips

WNDRR, 29 Dec 2026: "need to be able to upload a still here too" (Meta Upload, a product's still rows, Overall Drop Creative), and of the AI
Ads Builder page: "its for like random uploads, so lets have it so you just upload what you want rather than the dropbox making the folder and
finding it".

**Stills.** JPG or PNG, up to 30 MB, on Meta Upload, on a static concept's row on a product, and on static Overall Drop Creative rows
(public/stills.js, src/lib/conceptStills.js). They go through the same Send to Meta window, as image ads ("Image" in the ad name's media slot).

**AI Ads Builder** (public/clipAds.js, src/routes/aiUploads.js, src/lib/clipUploads.js). Up to 40 clips (MP4 / MOV, 4 GB each, 15 GB in all) make
1 ad with the cloud video maker, the one Upcoming Drops uses. Style, hook, song and notes are optional; with no style the AI picks one from the
clips. The old page (Mac + Dropbox folders) is gone; its server routes stay.

- Each person has one open set of clips (`ai_upload_sets`, `ai_upload_clips`). Make ad closes it, so two presses make one ad.
- Dropbox: `CORE & UGC` sits beside the drops' folders in 1. FOOTAGE IN and 2. ADS OUT, with CORE PRODUCTS, UGC, COLLABS, BRAND and OTHER inside
  (names picked by WNDRR; `KINDS` in src/lib/clipUploads.js). The person picks which one. Clips upload before anyone has said what they are, so
  they wait in 1. FOOTAGE IN/CORE & UGC/NOT USED, and Make ad moves them to <folder>/<what it's called>/<date> upload <id>. A clip taken off
  with ✕ stays in NOT USED: nothing is deleted.
- Make again, Song & hook, Pick and Download work as on Upcoming Drops. Send to Meta adds the picked ads to Meta Upload
  (`POST /api/meta-upload/from-ads`, `meta_uploads.ai_video_id`), where what each is for is picked before anything goes to Meta.
- The page still needs the AI switch in Settings › Users.

**Download fixed.** An ad's saved path is relative to its job's output folder; Download read it as a full path, so every one was refused.

## v3.0.9: Side bar: Upcoming Drops goes back to the list

- WNDRR (21 Dec 2026): "when I am in upcoming drops and I want to return to the home page can you make that possible when you click the
  side bar?"
- Clicking Upcoming Drops or Promotions in the side bar now opens its main page (the list of drops / promotions), also from inside a drop,
  product, promotion or stage (`sidebarTabClick` in public/app.js). Before, the click kept the #drops/... address, so nothing happened.
- Only a side bar click does this; following a link or the browser's Back still opens the drop or product the address names. The WNDRR
  logo at the top of the side bar already goes to the Dashboard.

## v3.0.8: View Edits: no hook-text box over finished edits

- Sheridan (21 Dec 2026): "everytime we go in to see an edit it shows this overlay on top? even though the final video doesn't show it".
- The dashed "Hook text goes here" box (v3.0.0, `awGuide` in public/adsWorkspace.js) showed whenever the edit panel's text spot was a set
  spot. Ads since v3.0.2 are made in the middle (a set spot), so it sat over every new ad, on top of its own hook text.
- Now it shows only once the spot is moved from where the ad already has its text (Middle, Higher / Lower), and goes when it's moved back
  or Auto is picked. Nothing about the ads themselves changed.

## Send to Meta: Meta's call limit (v3.0.6)

WNDRR, 21 Dec 2026 (Sheridan opened Send to Meta 4 minutes after sending an ad): "There have been too many calls from this ad
account. Please wait a bit and try again."

- Why: the WNDRR Creative App (META_WRITE_TOKEN) is on Meta's lower Marketing API access tier (Meta's header says
  `ads_api_access_tier: development_access`; Meta now calls it Limited access), which has a small hourly limit per ad account. Sending one
  ad takes about 15–25 calls (and checked the video every 5 seconds); opening Send to Meta about 10, some of them heavy (every ad set
  with its settings, up to 300 ads with their text). The real fix is Full access: an admin of the Meta app asks for it in the App
  Dashboard (Marketing API Access Tier › Upgrade); Meta wants a record of recent calls with few errors.
- Every Meta answer says how much of the limit is used (`x-business-use-case-usage`). When it's used up (codes 4, 17, 32, 613, 800xx,
  subcode 2446079, or HTTP 429) the app makes no more calls until the time Meta gives (5 minutes when it gives none), since each
  refused call makes the wait longer, and the window says "Meta's limit for this ad account is used up for now, so nothing was sent.
  Try again in about N minutes." At 95% used with a wait already given, it waits before being refused.
- The background sender puts an ad that hits the limit back in the queue (meta_step `waiting`, keeping the video already in Meta) and
  carries on by itself when the limit is back; it's shown as "Waiting for Meta…" (dashboard, View Edits) and "Waiting for Meta's
  limit" (Send to Meta), never as failed.
- Measured on live: opening Send to Meta and sending one ad used about 35–38% of the hour's limit. The number of calls was 1%; what
  ran out was Meta's CPU time and time. Both Meta keys (META_WRITE_TOKEN and META_ACCESS_TOKEN) belong to the WNDRR Creative App, so the
  performance sync shares the same limit.
- Lighter: the ad set list no longer asks for every ad set's settings (targeting and so on); a new ad set reads them for the one ad set
  it copies (`adSetTemplate`, in `createAdSet`). The ad set names of a Creative Library with OLD in its name (for the batch
  numbers) are kept a day; the others' 10 minutes (v3.1.8).
- Fewer calls: the Creative Library campaign, its ad sets, the batch numbers, the Page and Instagram account are kept 10 minutes and the
  product's newest ad an hour, shared by opening Send to Meta and sending (a new ad or ad set clears the ad sets and batch numbers).
  Video progress is checked every 10 seconds (was 5).
- Each Meta call logs the limit used after it ("meta-write: GET /…/adsets · limit used: calls 1% · CPU 12% · time 10%"), so the
  heavy calls can be found from the logs.

## Creative Production: one look for Uploaded (v3.0.5)

WNDRR, 21 Dec 2026, on the Meta column: "why do they look different? (Uploaded)".

- The Meta column had three looks for Uploaded: **✓ Uploaded (N)** (edits the app sent to Meta; opens Ads Manager), **✓ Uploaded** with
  no number (a video concept marked as uploaded, its ads went into Meta another way) and, for a still image, a green tick box with
  "Uploaded" under it (ticked by hand).
- A ticked still image now shows the same green **✓ Uploaded** (no number: the app never sends a still image). The hidden tick box covers
  it, so clicking it still unticks it, through the same save, but first asks "Untick Uploaded to Meta for …?" (`prodStaticUploaded`).
  An unticked still image keeps its tick box and "Tick when uploaded"; ticking saves straight away, as before.

## Make Edits: the version tiles stand out (v3.0.4)

WNDRR, 21 Dec 2026: "Can we make the version option a bit clearer and noticeable?"

- Concrete Drop's version is now the first thing in the card's middle column, above the hook, across its whole width: **Version** with
  "How was it filmed? Auto usually picks <the usual one> for this product." beside it, then three tiles: **Auto** (Picks from the
  footage), **Concrete Drop** (Each colour dropped onto the concrete) and **Concrete Zoom** (Laid flat, the camera zooms in), each with an
  icon. The one picked has a purple border, background and icon. On a narrow window the tiles stack.
- Only the look and place changed: Auto is still what it starts on, and what's sent is the same as v3.0.3.

## Make Edits: pick Concrete Drop's version (v3.0.3)

WNDRR, 21 Dec 2026: "maybe when you make the concrete drop ad (click Make edits) you have to choose between the 2 versions? Like it's a
button".

- A Concrete Drop's card in the **Make Edits** window has **Version: Auto · Drop · Zoom** under Footage ready (only when Concrete Zoom's
  edit template is on, so the concept has both). **Auto** (what it starts on) is v3.0.2: the video maker looks at the footage and follows
  the version it was filmed in; its tooltip says which one the product usually is. **Drop** or **Zoom** sends only that version (its
  example ad and how it's filmed), so the video maker follows it without checking the footage.
- Only a picked version is sent (`choices[id].format`: `drop` or `zoom`, checked by `editChoices.readChoice`). `make-plan` says which cards
  get the buttons (`formats: { usual }`, `conceptTemplates.formatChoice`, no Meta lookup); `product-make` passes the pick to
  `createProductJob`, and `conceptTemplates.formatsFor` sends just that format.
- The job keeps the pick (`brief.cloud.format_picked`), so its Redo, Song & hook and Try again stay that version without a check.
- No video maker change: a job with one format and no `template_other` is followed as it is (v3.0.2).

## Concrete Drop's two formats: Concrete Drop and Concrete Zoom; hook text in the middle (v3.0.2)

WNDRR, 21 Dec 2026. Sheridan: "For t-shirts with 2 colours this will always be the same. I use the same format with most hoodies. The other
format I use is typically used for jackets/outerwear and shorts/bottoms. Or every now and again I might use Format 2 for tops if I want to
change it up. You could call this format, 'concrete drop', and the other format is 'concrete zoom'", and "can you put in the knowledge that
the text should sit in the middle of the video? That's how 99% of text sits in videos". Examples: estate_zip_fl, stxller_jacket_fl,
five_point_zip_fl.

- **Format 1, Concrete Drop**: each colour dropped onto the concrete. The existing **Concrete Flat-Lay Drop** template (#344 Nimbus for
  tees, the Havok Rugby sweat for the rest). Unchanged.
- **Format 2, Concrete Zoom**: no drop. The piece is already laid flat on the concrete, filmed from above with the feet at the bottom; the
  camera pushes in to the details (logo, zip, pockets, tag, back print) and pulls back out. A new swap-only Creative Playbook concept
  (Inactive, like Faceless Try On; assigned to Shez) with its own edit template, on: the Stxller Hooded Work Jacket ad (#270), studied
  from the team's own Dropbox copy (Meta only gives that video out at 360x640). Sweats filmed this way copy the Five Point 1/4 Zip ad
  (#317). Its team notes say to swap between two colourways. Seeded once in `db/schema.sql` (marker `v302-concrete-zoom`).
- **Which one**: a Concrete Drop job carries both (`lib/conceptTemplates.js` `formatsFor`). The product's usual one comes first
  (`template_format`, `template_concept`, `template_filmed`): Concrete Zoom for OUTERWEAR, SHORTS, PANTS and TRACKPANTS (or, with no
  type, a name that says jacket, shorts, pants...), Concrete Drop for everything else. The other one rides along as `template_other`. The
  video maker looks at the clips and follows the format the footage was filmed for, so a top Sheridan films the zoom way comes out as a
  Concrete Zoom and a jacket filmed with drops as a Concrete Drop. AI NOTES says which format and why, and the job's
  `result.template.format` keeps it, so a Redo, Song & hook or Try again stays that format. Nothing changes in planning: the products keep
  their Concrete Drop concept and CONCRETE DROP footage folder (a product can still be swapped to Concrete Zoom by hand).
- With Concrete Zoom off (Settings > Edit templates), a Concrete Drop is just its own template, as before.
- A studied template is only kept on the concept whose example it was studied from (`saveBuilt`), so one format's study never replaces
  the other's.
- **Hook text in the middle**: new ads put the hook text in the middle of the screen. When the print (logo, graphic, a white chest panel)
  is right in the middle, the video maker moves it the nearest step or two (at most 3, about a line each) off it, lower first, like
  Sheridan's Estate 1/4 zip ad and Sheridan's "I would move it up a little higher/lower depending on the print". Higher / Lower still move
  it, and **Middle** in the View Ads edit window is the exact middle even over the print. **Auto** (off all of the clothes) is now a pick
  there, and is what ads made before v3.0.2 used, so their Song & hook keeps it. Every new recipe says where its text sits
  (`text_position`: `middle`, a height, or `auto`). The team's lesson from 18 Dec ("Place the on-screen text in the centre of the screen")
  already says it for every concept, so no new lesson is added.
- Video maker (wndrr-video-worker): the format check (`whichFormat`), saving a study under `template_concept`, and the middle (off the
  print) as the usual text spot (`textSpot.mjs` `middleTextY`; Claude now also marks the print when it marks the clothes).
- Video maker fix found while testing: an ad planned **without** an edit template (a concept with none, a template that can't be used,
  or an Overall Drop Creative) was failing before it started: the plan had grown just past what Claude's structured answers take
  ("The compiled grammar is too large"). It now leaves out the AI NOTES "Clips left out" list (and, for an Overall Drop, the close-up
  list and the drop ending, which it doesn't use). Concepts with an edit template weren't affected.

## Styling edits: held then worn, every moment once, gentle zooms (v2.9.1)

WNDRR, 17 Dec 2026, feedback on the Ambassador Panel Heavy Weight Tee's Styling edit (job 77, following #345 the Shodo Stripe mirror
try-on): "at the beginning cuts to new outfit, but then cuts back to holding the tee", "would be nice to have certain clips zoomed slightly
(maybe 10-15%) to add variety to the footage", "i wouldnt have used the last clip twice, was just walking into frame putting the tee on
(should only be used as the first initial styled clip)".

- Video maker (wndrr-video-worker): Claude now says, for every shot of an edit template, whether the product is worn in the template's shot
  and in the moment it picked. Before the edit is made, the plan is checked: a held shot filled with a worn moment (or the other way round),
  or a moment shown twice (the same seconds, or going back to within 2 seconds of a shot already in the ad), and Claude plans again once to
  fix them; anything still wrong plays on from the shot before. A shot that would play on into seconds another shot shows stops short, and
  the same seconds never go in twice. AI NOTES says when this happened.
- Styling only: every other shot of him wearing it (the 2nd, 4th...) is zoomed in 12% from the middle, never the hook shot. The ad's recipe
  keeps each shot's zoom (`zooms`, kept by `cleanRecipe` here), so Song & hook makes it again the same way.

## Concrete Drop edits follow their edit template again (v2.9.0)

WNDRR, 16 Dec 2026: Ambassador Panel Heavy Weight Tee's Concrete Drop "between 5 sec- 6 sec it oddly just shows the black one".

- The Concrete Drop edit template is saved under its Creative Playbook name, **Concrete Flat-Lay Drop**. The list behind the bulk
  **Make Edits** and **Make my ads** buttons (`myConcepts`) didn't carry each concept's Playbook name, so every Concrete Drop made that way
  since 15 Dec (jobs 52, 58, 64, 70) was planned without the template: the black tee twice in a row, no close-ups.
- The list now carries it (as the single-concept list and Edit & Regenerate already did), and a job made without it looks it up from the
  concept's plan slot (`conceptTemplates.playbookNameOf`). Other concepts weren't affected: their templates are saved under the name the
  drops use.

## Editing as a percent (v2.8.9)

WNDRR, 16 Dec 2026: "can we have this as a percent of complete?" (Editing… / Queued in the Edits column).

- **Editing 45%** in place of Editing… (the purple chip beside View Edits, and the button of a concept with no edits yet). Hover for the
  step it's on ("Claude is planning the edit · 50% done"). It moves as the page refreshes (every 8 seconds while edits are made).
- The video maker sends the step it's on, not a number, so the percent comes from the step (`prodEditPercent`, public/production.js):
  footage 5–15%, clips and Claude's look at them 20–38%, template or example ads 40–45%, Claude's plan 50%, songs 60%, making the videos
  65–90% (by video: 2 of 3 is 73%), saving 92–99%. It only goes up, and stays under 100 until the set is done. A step it doesn't know
  shows Editing… as before.
- **Queued stays Queued**: it hasn't started (the video maker makes one set at a time).
- With one variation the making step is one step, so it holds at 65% for the 30–90 seconds the video takes.

## Creative Production final touches (v2.8.8)

WNDRR, 16 Dec 2026, "final refinements before deploying". Look and wording only, plus one fix found while testing; no database change.

- **Edits column**: under Review Edits (N) only "N total edits" (the "1 unreviewed ·" line repeated the button). Amber Review Edits,
  neutral View Edits as before.
- **Meta column**: "Pick in View Edits" is gone. The states are No edits yet · No ads picked · Upload to Meta (X) · Uploading… ·
  Uploaded (X) · Upload failed – Retry. When some ads of a concept are in Meta and more are picked, Upload to Meta (X) counts only the new
  ones and a green "Uploaded (N)" sits under it (was "Partially uploaded"). An ad in Meta is never counted or sent again.
- **Cards**: the five keep their place; Concepts Planned and Ready to Review read "7 concepts" in the same style as "5 / 6"; every card
  the same height (`grid-auto-rows:1fr`); Uploaded to Meta green (was blue). Each filters the table; pressed again shows every concept.
- **Filter**: All Concepts, Awaiting Footage, Ready to Edit, Queued / Editing, Ready to Review, Ready to Upload, Uploaded to Meta, each
  with its live count, then Assigned to Me. Footage Ready and Edited (the cards' own) show in the list only while that card is on.
- **Colours**: green done / footage found; amber only for edits to review; purple for actions, editing and selections (Upload to Meta,
  Uploading…); red for missing or incomplete footage, failures and Dropbox not reached; grey for inactive and supporting info (video maker
  offline banner and dot, Used before, the concept-needed mark).
- **Fix**: a concept's own Make Edits, its + and ⋯ Make new edits opened the old v2.0.7 window (no hook list, font, weight, preview or
  Variations). They open the Make Edits window for just that concept now (`prodMakeOne`), the same as bulk; Bulk settings show only with
  two or more concepts. Queued / Editing still opens that set's progress.

## Opening an edit reviews it (v2.8.7)

WNDRR, 16 Dec 2026: "when someone clicks in it it should change colour? Kind of like when you click an email or a text message and the
notification get's removed".

- **Opening an edit reviews it**, for the whole team: clicking it in the list, stepping to it with the arrows (or the keyboard), or Review
  Edits or a filter putting it on screen. Its amber dot and "Needs review" go, and the Edits column (Review Edits (N)), the Ready to Review
  card and the counts drop at once. Not when a new set comes in and shows on its own (awFollowLatest), and not an edit already reviewed.
- **Needs Review keeps it** (without the dot) until you leave Needs Review or close View Edits, so the list doesn't jump, like an inbox's
  Unread view (`ws.seen`). Its count is the ones still to review.
- **Mark as Unreviewed** (was the grey Reviewed) puts it back as needing review, like Mark as unread; it stays on screen. Mark as Reviewed
  shows again then, and in Needs Review goes on to the next one still to review, as Pick This Ad does.
- If saving fails it goes back to unreviewed with "Couldn't mark it reviewed: …". How: `awOpened`, `awSetReviewed`, `awToReview`
  (public/adsWorkspace.js).

## Review status on Creative Production (v2.8.6)

WNDRR, 16 Dec 2026, "Creative Production – Introduce Review Status": "make it immediately obvious which concepts require attention,
without having to manually open every concept and check whether a new edit has been generated." Flow: Footage Ready → Make Edits →
Editing → Ready to Review → Reviewed or Picked → Upload to Meta.

- **Every edit starts unreviewed** (`ai_builder_videos.reviewed`, with `reviewed_at` and `reviewed_by_user_id`). It's the team's, not one
  person's. It stays unreviewed until someone marks it reviewed, picks it or hides it. Opening, playing or reading its details changes
  nothing. Unpicking keeps it reviewed; anyone can mark it unreviewed again. Meta uploads never change it (review and Meta are separate).
- **The column `reviewed`** came in as true for every edit there before (so nothing old piles up), and defaults to false after; the video
  maker's upload also says false. Once at start-up (`lib/editReview.js`, lock 815013), each concept's newest finished set (the one View
  Edits opens on as Latest Edits) was made unreviewed again unless an edit in it was picked or sent to Meta; edits of a set being made too.
  Checked on the live data before release (read only): 24 of the 111 edits, across 20 of the 21 concepts with edits.
- **Edits column**: amber **Review Edits (N)** while a concept has unreviewed edits, with "N unreviewed · N total" under it; **View Edits**
  with "N total edits" once they're all reviewed. The + beside both. N is unreviewed edits, not every edit; hidden ones aren't counted.
  Make Edits / Queued / Editing… / Retry / Awaiting footage / Not applicable as before. Editing… is purple now: amber means review.
- **Review Edits** opens View Edits on **Needs Review** (the unreviewed edits, newest first) with the newest one on screen. Pressed again
  while it's open there, it closes.
- **View Edits**: filters Needs Review · Latest Edits · All Edits · Picked · Uploaded (Needs Review amber while there are some), an amber dot
  on each unreviewed edit, "Needs review" by the preview's title, "N to review" in the header, and a Review line in Edit Details (who and
  when). Under the preview: **Mark as Reviewed** (then a grey **Reviewed**: pressing it marks it unreviewed again), **Pick This Ad** (picks
  and reviews it; **Picked** unpicks it, still reviewed) and **Download**. They sit side by side when the column is wide enough, otherwise
  one under the other. In Needs Review, reviewing or picking shows the next edit to review ("Next to review: Version N (N left)"), then
  "That's every edit of this concept reviewed."
- **Cards**: Concepts Planned · Footage Ready · Edited · **Ready to Review** · Uploaded to Meta. Ready to Review: the concepts with an
  unreviewed edit and, under it, how many edits; amber only while there are some. Clicking it (or Ready to Review in the All Concepts
  dropdown) shows only those concepts.
- How: `PATCH /api/ai-builder/videos/:id` takes `{ reviewed }`; `{ picked: true }` and `{ hidden: true }` also review it. The product data
  sends `reviewed`, `reviewed_at`, `reviewed_by`. `prodRow` works out `unreviewed`; `awReviewOpen`, `awReview`, `awNextToReview`
  (public/adsWorkspace.js).

## Hook text size and position (v2.8.5, worker hook-size)

WNDRR, 16 Dec 2026, comparing a Rug Drop edit ("DID WE COOK WITH THIS ONE...?") with its example ad (Doomsday #321, "NOT YOUR
AVERAGE GRAPHIC TEE"): the text "needs to be more like the reference video in terms of size and placement. This would probably apply
for all the concepts."

Measured on the example ads at 1080 wide (the hook text's pixels on a still):
- Position: 12 of the 14 example ads have the hook in the exact middle of the video. Ours was 56% down. Now 50%, for every concept.
- Bold (Rug Drop, In the Wild, In the Wild x Flatlay): Doomsday's capitals are 45px, one line 93% of the width. Ours were 32px and 66%.
  Bold is now 0.048 of the width (was 0.037): ~40px capitals, Doomsday's hook still on one line.
- Classic (Concrete Drop, POV iPhone, Styling): the examples' capitals are ~37px; ours were ~34px. Classic is now 0.05 (was 0.045).
- Tall already matched its example (Chop Chop) and stays 0.062.
- A line can be 92% of the width before it wraps (was 84%). Longer hooks still wrap into two even lines.

The template study judged text size against the old sizes ("normal = a 27-capital line two thirds wide"), so the Styling example (one
line 81% wide) came out "large" and its edits' text was bigger than the example's. Its instruction now says what normal looks like at
the new sizes. The Make Edits window's preview uses the same numbers (src/lib/hookFonts.js STYLES; classic at M is still 24px).

## Edits column on Creative Production (v2.8.4)

WNDRR, 16 Dec 2026: "Currently, the button displays 'View Ads (49)', which can be misleading because this represents the total number of
historical generated versions rather than the number of ads ready to use."

- The product page's Creative Production column **Ads** is **Edits**. Buttons: **Make Edits** and **View Edits** (no count on it), with the
  **+** beside View Edits for more variations.
- Under View Edits: **N latest · N total**, and **· N picked** in green once one is picked. Latest is the newest *finished* set (1 edit, or
  the 3 variations made together): the same set View Edits opens on as Latest Edits. A set still being made is never the latest. Total is
  every edit; hidden ones aren't counted.
- Each state says underneath what's happening: + Make Edits / Ready to edit; Queued / Awaiting video maker; Editing… / N edits in progress;
  Retry / Edit failed; Make Edits (off) / Awaiting footage; a still image: Not applicable / —.
- Meta: **Pick in View Edits** under No ads picked, **Ready to upload** under Upload to Meta (N), **No edits yet** before anything's made.
  An edit is only an ad for Meta once it's picked.
- Words: **Edits** are every version made (old ones too); **Latest Edits** the newest finished set; **Previous Edits** the rest; **Picked
  Ads** the edits picked for advertising; **Uploaded Ads** the ones in Meta. The Make edits panel, the ⋯ menu (Make new edits) and View
  Edits ("N edits · N picked") use the same words.
- How: `prodRow` works out `latestCount`, `prodAdsHtml` / `prodMetaHtml` draw it (public/production.js); `awLatestJob` skips a set being
  made (public/adsWorkspace.js). Nothing on the server changed.

## Latest Edits in View Ads (v2.8.3)

WNDRR, 16 Dec 2026: "make the latest generated ads the primary focus of the review process, while still providing easy access to all
historical versions whenever required" (with a mockup of a Rug Drop with 49 ads).

- **Opens on Latest Edits.** The library on the left starts on the newest finished set of the concept only: 1 ad, or the 3 variations made
  together. Its newest ad is on screen and in the edit panel. Filters: Latest Edits (X) · All Edits (X) · Picked (X) · Uploaded (X).
- **View Previous Edits (X)** under it, collapsed: every other ad (X leaves out the ones in Latest Edits), newest first, in the same
  column, 10 at a time (Load more), and it closes again. A previous edit works the same as a latest one (preview, pick, download, Edit &
  Regenerate, Edit Details, Upload to Meta). The arrows over the preview step through the list on screen.
- **A set finishing while it's open** becomes Latest Edits (the one before moves to Previous Edits, every count follows) and its newest ad
  goes on screen, unless someone is looking at or changing another ad: the video playing, a change in the edit panel, a list open, typing,
  an older ad they clicked, or the Picked / Uploaded list. While a set is being made, the last finished one stays in Latest Edits under
  its "Editing…" row; one that failed shows with Retry.
- Picks and uploads don't depend on the list: the bar counts and uploads picked ads that aren't in Latest Edits too. Nothing is deleted.
- How: `public/adsWorkspace.js` only (`awPrevious`, `awNavList`, `awPrevToggle`, `awFollowLatest`), from the sets (jobs) the page already
  loads; no server change.

## Styling edit template (v2.8.2, worker styling-template)

WNDRR, 15 Dec 2026: "can we work on styling. Now this is a bit different has there are sometimes a few different versions but would still be
good to have a template".

- **The versions.** WNDRR's Styling ads are filmed a few ways: *Hanger, then wear it* (each colour held up on a hanger in front of him with
  the hook, then each one worn, adjusting the sleeves and hem, side on and the back, quick cuts; the Creative Playbook example #296 Motif +
  Reaper Layered L/S Tees, and both best sellers, #283 Mantra 85 sales and #283 Privacy Panel Hood 72), *Style With Me* (wearing the product,
  then adding pieces one by one), *Wear it, then flat lay* (Mark's newer ones, in a real space, ending on the colours laid flat) and a
  one-take model walk. The team chose *Hanger, then wear it*, worked out from the footage.
- **What it does now.** Styling is edited like its Playbook example, shot for shot, like the other templates, but only when the footage was
  filmed that way. Before the plan, the video maker reads the clips' descriptions against the template's shots (a quick Claude check, about
  a cent): filmed like it (hanger hold-ups and wearing shots, even in a mirror, outside or in one colour), it copies the template; filmed
  another way, the ad is planned the usual way from the example ads, and AI NOTES says why ("Edit template: not used this time (the footage
  wasn't filmed like ...)"). If the check itself fails, the template is used.
- **How.** `concept_templates.only_when_fits` (Styling seeded on with it, once: turned off in Settings it stays off); `forJob` sends
  `brief.cloud.template_when_fits`, looked up again for every Redo, retry and new version like the rest of the template. Settings says so
  on the card. Video maker: `ai.mjs templateFits` (TemplateFitSchema: fits, why), called in `worker.mjs` right after the template is loaded.
- **Only the model, never anyone else (every ad type).** The test on the Channel Panel Box Fit Tee mirror footage put a team member who walked
  in front of the mirror into the ad, and shots of him shirtless. Three fixes: the footage reader (`LABEL_SYSTEM`, `LABELS_VERSION` 3) now
  cuts off any part with someone else in the picture and says so (footage read before is looked at again once, about 20 cents); the
  template planner never uses someone else or someone getting changed unless the template shot shows it; and in `setEditFrom` a jump cut
  that waits for a new pose no longer skips past the moment Claude picked for the take's next shot (it had moved 4 shots 12s on, to where
  the other person walked in), and a cut it moves, or a shot it lets play on, stays inside the parts the footage reader marked usable
  (`usableIn`; it had played the hanger shots on into him walking out of the mirror). Claude's own picks are kept as they are (POV iPhone
  opens on the phone being set down). Edits that exist today come out the same (checked against POV iPhone, Rug Drop and Concrete Drop plans).

## View Ads workspace (v2.8.1, worker 2e52169)

WNDRR (15 Dec 2026, from their mockup, "Creative Production – Ad Review & Editing Workspace"): View Ads under a concept on an Upcoming
Drops product is one workspace (`public/adsWorkspace.js`, `adsWorkspace.css`), in place of Latest Ads / Show Earlier Ads, Edit &
Regenerate, Song & Hook and Send to Meta. Overall Drop Creative on the drop page keeps its own view (`aicRunsHtml`).

- **Generated Ads** (left): every ad of the concept, newest first, 10 at a time with Load more; All / Latest Batch / Picked / Uploaded,
  each with its count. Each row: thumbnail (only thumbnails here), duration, Version N (its place among the concept's ads on this
  product, oldest = 1, from `GET /ai-cloud/product`), date, what made it (AI edit, New hook, New song, Your changes), Latest (every ad of
  the newest set), In Meta / Uploading / Upload failed, and the pick tick. A set being made shows first as Queued or Editing… with its
  progress; a newest set that failed shows with Retry. Hidden ads stay out; "N hidden ads · Bring back" shows them again. Clicking a row
  shows that ad and fills the edit panel with its settings. It never picks it.
- **Preview** (middle): the selected ad only (its small preview, 9:16, `object-fit: contain`), the browser's own play, timeline, volume
  and full screen, ‹ › for the next ad in the list shown, **Pick this ad** / Picked (the same PATCH as the tick, so the tick, the counts and
  the bar follow at once), and **Download**: the full-size ad from Dropbox (`GET /ai-cloud/videos/:id/download`, `?check=1` first so a
  missing file is a message).
- **Edit & Regenerate** (right, the default tab): On-screen hook (the ad's own, ▾ its hook, the concept's Concept Dev hooks and best-selling
  past hooks, ✨ Generate), Font (the ad's own; an ad made before fonts could be picked says "This ad's font" and sends none unless one is
  picked), Weight, Variations (always starts at 1), Music (Keep current song, Use example ad song, the footage folder's songs, past ads'
  songs, Upload your own, with ▶ and a drop area), Editing instructions (optional, up to 300 characters) and **Generate new version**. The
  button is off until something changed (or Variations is over 1) and while the concept has a set queued or being made. The workspace
  refreshes every few seconds without touching the player or a box being typed in. Colour and size are not here (not in the mockup): a
  new version keeps the ad's own.
- **Edit Details** (the second tab): version (and the version it was made from), who asked, when, duration, the set's AI cost, hook,
  font and weight, song, source footage, the AI editing summary, earlier editing instructions, the AI's warnings (what it couldn't do, Meta's
  warnings or error), the Dropbox output folder with **Open in Dropbox**, and Hide this ad.
- **Upload to Meta bar** (under the three): N ads picked, how many can go (picked, not in Meta or on the way; a failed one can go again),
  **Clear selection** (unpicks this concept's ones that can go, nothing else) and **Upload to Meta (N)**, which opens the existing Send to
  Meta window with them (paused drafts, campaign / ad set / names as before). An ad in Meta can't be unpicked or sent twice.
- **Generate new version** (`POST /ai-cloud/regenerate`, `lib/regenerate.js`): starts from the selected ad and keeps what wasn't changed.
  No editing instructions and an ad with its recipe: the same clips in the same order with its pace and text look, cut to the song (its own,
  or the new one), no Claude cost; 2 to 5 versions each get their own hook (the box's, then Concept Dev hooks not on an ad yet). Editing
  instructions, an ad from before recipes, or more versions than hooks: planned again from the same footage, shown that ad (as a Redo is),
  with the instructions as the newest note (and learned from). Hook, font, song and instructions can change together. It's a new set
  (`brief.cloud.regen_of`): the ad itself is never changed or removed. Same checks and lock as Make Edits (one set per concept at a time).
- **Video maker** (wndrr-video-worker): a remake can have up to 5 hooks (`remake.hooks`, one concept.txt `hook:` block each with the same
  shots, song and look), and "Use example ad song" (`remake.example_song`): the edit template's song, else an example ad's, else a proven
  song for its format.

## Creative Production as a production dashboard (v2.6.8)

WNDRR, 15 Dec 2026: "Upcoming Drops – Product-Level Creative Production Improvements". A product's Creative Production table (Upcoming
Drops › a product) now runs the whole flow: footage in Dropbox → the app sees it → tick concepts → Make Edits → watch and pick → Upload
to Meta, with each concept's status moving on by itself. The product overview at the top, Overall Drop Creative and the drop's own
**Make my ads** button are unchanged. App only (the video maker didn't change).

- **Columns**: `Select | Concept | Example | Footage (Dropbox) | Ads | Meta | Assigned To | ⋯`. Proven/New labels, the example
  thumbnail, the ads panel under a row, Assigned To, View Creative Playbook, Plan Creative and Add New Concept all stay.
- **Footage (Dropbox)**: each concept's own folder, `AI ADS BUILDER/1. FOOTAGE IN/<drop>/<product>/<concept>` (the folders the app already
  makes). Green **Footage found · N clips**, amber **Incomplete** (usable clips plus files that can't be used yet: a video under 200KB is
  still uploading, and .MTS/.3GP etc. need converting; the names show on hover), red **Footage missing · 0 clips**, grey **Not required**
  for a still image, and **Checking…** while it looks.
- **Kept, not searched each time** (`src/lib/footageIndex.js`, table `drop_footage_index`): one recursive listing of the drop's FOOTAGE IN
  folder is kept per drop. The page reads it straight from the database. It's looked at again in the background every 10 minutes for
  drops with product plans launching from 14 days ago onwards (`FOOTAGE_SYNC=off` turns that off), when a product page opens and the
  copy is over 5 minutes old, when someone presses **Sync now** (next to "Dropbox synced · Updated N ago"), and just before Make Edits. One
  look per drop at a time. A Dropbox problem is kept with the last good listing, so the page still shows what it knew.
- **Summary cards**: Concepts Planned, Footage Ready, Edited (with "N editing · N queued") and Uploaded to Meta, counted from the rows.
  Clicking a card shows only those concepts; clicking it again shows all.
- **Filters**: All Concepts, Assigned to Me (the signed-in user's assignee name), Footage Missing, Ready to Edit, Editing, Ready to
  Review, Ready to Upload, Uploaded to Meta, each with its count.
- **Bulk**: a tick box on each video concept and select all in the header. **Select All Ready** ticks only concepts with footage, no
  ads yet and nothing being made. **Make Edits (N)** queues one set each for the cloud video maker, the same set the drop's Make my ads
  makes (`POST /api/ai-cloud/product-make`); the server checks each one again and skips (and says why) any that's being made or has
  no footage. A ticked concept that has ads already gets new versions beside them (v2.7.2); the ads made already stay. **Upload to Meta (N)** opens the usual Send to Meta window (campaign, ad set, naming and text as before) with the
  picked ads of the ticked concepts. Only picked ads go.
- **Ads**: **Make Ads** (off until there's footage), **Queued**, **Editing…** with the video maker's progress, **View Ads (N)** with a
  small **+** for more variations, or **Retry** when a set didn't work. A still image says **Not applicable**. The page can be left while
  the video maker works through the queue.
- **Retry** (`POST /api/ai-cloud/retry`) makes only that one failed set again, with the same footage, songs, hook and note (and the
  edit template and lessons as they are now). Nothing else in the batch is touched.
- **No duplicate sets**: a product concept's set is checked and added under one database lock per concept, so two presses at once
  (two people, or Make Edits and Make Ads together) make one set.
- **Meta**: **Upload (N)** with Meta's mark (the concept's picked ads), **Uploading N…**, green **✓ Uploaded (N)** (opens those ads in
  Ads Manager), **Retry** when an ad didn't reach Meta, or a greyed Upload until ads are picked. A still image keeps its own tick box.
- **Refinements (v2.7.3, WNDRR 15 Dec 2026)**, same layout and functions:
  - **Ads**: under View Ads (N) and its +, "**N picked · N generated**" (picked in green, grey when none; hidden ads not counted). While
    new versions are made for a concept with ads, a small Queued / Editing… sits in the + place and the counts stay.
  - **Meta**: **No ads generated**, **No ads picked** (Pick in View Ads), **Upload to Meta (X)** (X = picked ads not in Meta yet), **Uploading…**,
    **Partially uploaded (X of Y)** under the button when some picked ads are in Meta and more were picked since, green **Uploaded (X)**,
    **Upload failed – Retry**. Ads already in Meta are never sent again (Send to Meta refuses them too). The green row is a concept with
    every picked ad in Meta (or a still ticked).
  - **Bulk**: **Select Ready to Edit** (footage, no edits yet) and **Select Ready to Upload** (picked ads not in Meta yet). Concepts with ads
    can still be ticked by hand for new versions. Upload to Meta (X) counts only the ticked concepts' picked ads that aren't in Meta.
  - **Cards**: Footage Ready and Edited as X / Y of the video concepts, Uploaded to Meta as X / Y of every concept (videos and stills),
    "N outstanding" and a thin bar; clicking filters, clicking again shows all.
  - **Footage panel**: clicking the footage status opens a small panel with the Dropbox folder, the clips it counts (name and size), files
    it can't use and why, the songs, Refresh Footage, Copy path and **Open in Dropbox** (dropbox.com/home + the folder's path). From the
    kept listing (`clip_list`, `unusable_list`, `song_names` from `conceptFootage`, up to 60 names each).
  - **Spacing**: a narrower Concept column so the example sits by the name; more room for Ads and Meta.
- **Make Edits window (v2.7.4, WNDRR 15 Dec 2026: "Should it pop up with each concept and you add a text or can generate one and then add
  music?")**: Make Edits (N) opens a window with one line per ticked concept before anything is queued.
  - **Text on screen**: filled with the next Concept Dev hook the concept hasn't had on an ad yet (its ads' hooks, hidden ones too, and any
    typed for a set still being made). Type over it, click one of the Concept Dev hooks under it, or press **✨ Write one**: Claude
    (`POST /api/ai-cloud/write-hook`, the app's own Claude key and model through `copyAi.callModel`) writes one in the voice of the
    concept's hooks and the video maker's hook rules, different from the ones used and the ones typed for the other concepts. The text goes
    to the video maker as the typed hook (first, word for word). Left empty it's as before: the first Concept Dev hook, or the video maker writes one.
  - **Song**: **Automatic** (as before, and it says what it will be: the song in the footage folder, the example ad's song for a concept
    edited like its example, else an example ad's song or a proven song for the type), a song in the concept's **footage folder**, a song
    from the **library** of past WNDRR ads (the most-used for the concept's type first; "used for this concept before" marked), or
    **Upload a song…** (saved in 3. MUSIC, as the + window does). **▶ Play** listens to it; **Same song for all** copies a library or
    uploaded song to every line. A concept edited like its example ad warns that another song may not line up with its cuts.
  - The server checks every choice against what it found (a folder song must be in that concept's folder, an upload in 3. MUSIC, a library
    song in the library) before queueing any of them. A library song goes to the video maker as `brief.cloud.song_source = { library: id }`,
    which it already reads, so the video maker didn't change. The library is a copy of the video maker's (`assets/music-library`, same
    ids, studied 2 Dec 2026), played through `GET /api/ai-cloud/library-song/:id`; copy it again when the video maker's library is studied again.
  - **v2.7.5 (WNDRR's mockup, 15 Dec 2026)**: the window is 1,080px wide with three parts.
    - **Bulk settings** on top: a Music menu with **Apply to all** (each concept's song can still be changed after; "Use example ad song"
      gives every concept its own example ad's song) and **Generate all hooks** (Claude writes one for each concept; a hook
      someone typed or picked from the list is replaced only if they say so).
    - **A card per concept**: left, its example ad (plays as in the table), Proven/New, clips found, existing ads and Footage ready; right,
      **On-screen hook** (▾ lists the Concept Dev hooks, used ones marked; **Generate**; "Used before" and "Long" flags), **Music** with ▶
      and **Variations**. Same song for all and the hints under each box are gone (tooltips instead).
    - **A footer that stays in view**: "Existing ads will be retained…", the number of new edits across the concepts, Cancel and
      **Make N Edits** (off from the press until the server answers; the server adds one set per concept under a lock anyway).
    - **Music** started on **Use example ad song (timed cuts)** (v2.7.6: on "Upload your own song", below): no song is sent, so the video maker uses the edit template's song, else an
      example ad's, else a proven one for the type. A concept with a song in its footage folder starts on that song, as before. An edit
      template concept given another song shows "⚠ Cuts may not match".
    - **Variations** (1 to 5, always 1 when the window opens) is the set's number of videos (`brief.cloud.videos`; the video maker makes up
      to 5). Each video has its own hook: the one entered first, then the concept's Concept Dev hooks not on an ad yet, then ones the video
      maker writes. With an edit template the cuts follow the template, so its variations differ by hook (and song, when several are in play).
    - **A blank hook** now means the video maker writes it ("Enter a hook or leave blank to auto-generate"): the set is sent with no team hooks.
  - **v2.7.6 (WNDRR, 15 Dec 2026: the generated hooks were "nothing related", going off the concept's name; and "by default you could upload
    your own music file")**:
    - **Generate studies the example ad and the product.** Claude is sent the example ad's picture (the Playbook cover), what the video maker
      wrote down when it studied that ad (`conceptTemplates.studyOf`: every shot and the hook it had on screen; read from the app, Meta isn't
      asked; a product type with its own example reads that one's), the team's note on it, and the product's photo and colourways from the
      stock system (`productLook`, at most 4 seconds; the photo fetched by `editChoices.photoFrom`). The rules ask for a hook about the product
      (the print is often the best hook) over the example's opening shot, and never the concept's name. A hook over 45 characters is sent
      back once to be said shorter. Tried on the live Members Box Fit Tee with real Claude: "front is quiet, the back is the bouncer 😮‍💨",
      "members only. are you on the list? 👀", "two bouncers, zero chill on the back 🕶️".
    - **Generate all hooks** writes one concept at a time, so each new hook sees the ones just written (three at once all came back
      "black or white? 👀").
    - **Music starts on "Upload your own song"**, first in each menu and in Bulk settings, with a **Choose song file** button and a drop area
      (a song file dropped on a card or on Bulk settings is uploaded as its song; one dropped anywhere else in the window is ignored). Until a
      file is added, the example ad's song is used, so nothing waits on it. A concept with a song in its footage folder still starts on that.
  - **v2.7.9 (WNDRR, 15 Dec 2026: "can add an option for colour and font size?")**:
    - **Colour and Size for each concept**, under Font and Weight: swatches (White, Black, Yellow, Orange, Red, Pink) and a rainbow one
      for any colour; S / M / L / XL. **Bulk settings** has them too (Font, Weight, Size, Colour, then Music) and Apply to all sets them.
      The preview shows the colour, the video's outline, and the size relative to the video's (S smaller, XL bigger).
    - **Where a concept starts** (`lib/hookFonts.js lookFor`): its edit template's text colour and size when the template is on (read from
      its product type's own example when it has one), else White at M. A template whose example the video maker hasn't studied yet (In the
      Wild x Flatlay, 15 Dec 2026) shows "Colour · example ad's" with no swatch ticked: the video maker reads its colour at the job.
    - **Only what's picked is sent** (a swatch, a size, or Apply to all), as `brief.cloud.text_color` / `text_size` (checked: #RRGGBB;
      small, normal, large, xl). They win over the template's and the plan's. An untouched concept sends neither, so it's made as before
      (In the Wild x Flatlay's orange, the planner's bigger text from the team's notes). S is new (0.8 of the usual size; M 1, L
      1.3, XL 1.6, each times the text style's usual size). With a font picked and no template, every video uses the classic text style,
      so a size means the same on each. A Redo whose note asked for bigger or smaller text keeps that size; remakes keep the ad's.
    - **Very dark text** (black, navy) gets a white outline on the video and in the preview, so it reads on dark tees.
  - **v2.7.8 (WNDRR, 15 Dec 2026, from their mockup: font customisation in the Make Edits window; "Mark uses Anton or Modern usually
    bolded by default and Shez uses Helvetica normally")**:
    - **Font and Regular / Bold for each concept**, and a **live preview** of its hook (black on light grey, its own capitals and line
      breaks, shrunk to fit). The card is three columns: example ad | hook, Generate, Font, Weight, Music, ▶, Variations | preview. The Font
      list has Preferred Fonts (Modern, Anton, Helvetica) then Additional Fonts (Montserrat, Bebas Neue, Oswald, Archivo Black, Inter, Nunito
      Sans, Roboto Condensed), each name in its own typeface. A font with one weight uses it (Bebas Neue: Regular; Archivo Black: Bold).
    - **The video maker's own font files** (`public/fonts/hook`, `src/lib/hookFonts.json`: the same list and files as wndrr-video-worker's
      `public/fonts/hook` and `src/hookFonts.json`), so the preview is drawn exactly as the video. Modern is CapCut's Modern (Poppins);
      Helvetica is its free twin TeX Gyre Heros, as Helvetica can't go on the cloud video maker without a licence (swap the files in both
      repos to change it); Anton's Bold is the browser thickening Anton, as CapCut's Bold button does. All OFL, TeX Gyre Heros GUST
      (`LICENSES.txt`).
    - **Where a concept starts** (`lib/hookFonts.js defaultFor`): its example ad's editor, from the ad's name (`_Single_SHEZ_`: Helvetica), or
      the video maker's study of the example (tall, condensed text: Anton), else Modern; Bold where the font has it. The Font label's tip says
      why. Variations still start at 1; music still starts on "Upload your own song" (the example ad's song until a file is added).
    - **Bulk settings**: Font, Weight, Music, Apply to all, Generate all hooks. Apply to all sets every concept's font, weight and song (each
      can still be changed); with no song file chosen yet, the font goes on and each concept keeps its music.
    - **To the video**: the job's brief gets `text_font` / `text_weight`; the video maker writes them under each hook in its run file and
      draws the hook in that font and weight, in the template's size, place, outline and timing; a font picked keeps the hook's own capitals.
      A hook typed over two or three lines (Return) stays on those lines in the video. Redos and Song & hook remakes keep the font (it's in
      the ad's recipe). A job with no font (ads made before, the drop-wide Make) looks as before. The ad's name and ad text use the hook as
      one line.
  - **v2.7.7 (WNDRR, 15 Dec 2026: "the hooks aren't much better? Can it look through our ad account or ad library and look at the same
    video types e.g. Rug Drop and then source ideas for text there?")**:
    - **The hooks of the concept's best-selling past ads** (`lib/provenHooks.js`). The ads in the account labelled with the concept's kind of
      video (its name, its Playbook name, and its Playbook example ad's label, e.g. RUG DROP, CONCRETE FLAT LAY, FIT CHECK for POV iPhone;
      matched on the ad's classification or a part of its name, ignoring spaces, case and a plural S), grouped by creative, best-selling first
      (at least $50 spent and 3 sales; the top 15 are looked at). The hook is burned into the video, so Claude reads it off the creative's
      cover picture from Meta (read-only) once, and it's kept in `meta_creative_hooks` (a cover with no caption is kept as none; a failed read
      is tried again a day later). Read in the background a few minutes after start-up and once a day for every active Playbook concept, and
      when the Make Edits window opens; Generate waits up to 12 seconds for any not read yet. Meta is asked with the same care as the tables'
      cover pictures (not while META_AUTO_SYNC is off, a sync has priority or Meta asked us to wait; within the per-minute budget).
      `PROVEN_HOOKS=off` stops the reading. Other brands' ads (the Meta Ad Library) can't be searched this way: its API only covers political
      and EU ads.
    - **Generate starts from one of them**: up to 8 are sent with their sales, and the rules ask Claude to take a best seller's trick and
      style (its casing, punctuation, emoji), make it this product's, leave out what was that ad's alone (another product's or a person's
      name, a season, a price), and use a different best seller each time. Tried on the live Channel Panel Box Fit Tee with real Claude: Rug
      Drop "DID WE COOK WITH THIS ONE? 🫣", "NOT YOUR AVERAGE BOX FIT TEE🔥"; Concrete Drop "DID WE COOK WITH THIS TWO-TONE BOX FIT? 🫣",
      "probably the cleanest box tee you'll ever own"; POV iPhone "THE PERFECT FITTING BOX TEE🔥".
    - **The ▾ list** has them too, under "Best-selling … hooks from past ads", each with its sales; picking one puts it in the box.
    - When Claude thinks out loud before the hook, the last line is taken as the hook.
- **⋯ menu**: Retry the last set, **Remake ads** (a new set beside the ones made), Copy footage folder path, Mark as uploaded to Meta
  (for ads that went in another way). Ads are never deleted or replaced from here.
- **Statuses move on by themselves** (`src/lib/productionStatus.js`): footage found → **Filmed**, a set made with ads to watch → **Edited**,
  an ad Meta made → **Uploaded to Meta**. It's the concept's one asset status (the same one Shooting, Editing, Final Approval and the Board
  use), only ever moved forward, with a status history line such as "Automatic: footage found in Dropbox". Archived, killed and still
  image concepts are left alone, and a New Drop style's untested concept still needs a person to move it into filming. Live on Meta still
  comes from Meta's own numbers.
- **Make Ads opens faster**: when the concept's folder has footage, the window uses it straight away instead of searching RAW FOOTAGE
  first; **Use a different folder…** still searches everywhere.
- Tested on this Mac only (a copy of the database, the synced Dropbox folders read-only, a stand-in video maker and Meta).

## In the Wild x Flatlay edit template (v2.6.3, worker 82c91e8)

WNDRR, 14 Dec 2026: "then can we do in the wild x flatlay?". In the Wild x Flatlay ads are now edited like its Creative Playbook example
(#321 Doomsday Box Fit Tees, In the Wild), shot for shot: 14.3s, 13 quick shots of about a second, the two colours in turn, flat lays of
both tees between the model shots, and its hook text on the first two shots.

- **Its example's video comes from Dropbox.** Meta's file server won't give out that ad's video either (it answers 500), so the template
  keeps the team's copy, `META ADS/2026/10. OCTOBER/DEL. 2/VIDEOS/DOOMSDAY TEE - ITW V2.mov` (Meta's own copy of the video is named after
  it, and it's 14.3s like the ad). Settings › Creative Playbook › Edit templates says so on the template. Used only while the example is
  still that ad.
- **Orange hook text.** The example's text is orange with a dark outline; the first test came out white. Edit templates now copy the
  text's colour: the video maker reads it off the example's first frame (measured, not guessed: #FD8304 for Doomsday) and every ad from
  the template uses it. Templates with white text (POV iPhone, Concrete Drop, Rug Drop, In the Wild) come out exactly as before. Each
  ad's recipe keeps its colour, so Song & hook makes it again in the same colour.
- **No shoes in the flat lays.** On the Members test one flat lay ran on as the camera pulled back and the filmer's shoes came in. The
  planner now uses such a clip only before they appear (it already avoided feet and hands in flat lays).
- Tested on Members and Channel Panel footage (this Mac, nothing live): both 14.25s, orange text, both colours' back prints given a proper
  look on Members. The same plans through the live and new video maker give the same POV iPhone, Rug Drop and Concrete Drop edits.

## In the Wild edit template (v2.6.2, worker 5fa9e2d)

WNDRR, 14 Dec 2026: "ok can we work on in the wild now".

- **What was wrong.** In the Wild had no edit template, so the video maker made its own edit from the example ads: every test ad came out
  10.8s with seven even 1.5s shots, thin hook text, and hardly any close-ups. The team's example (#321 Genesis Heavy Weight Tee, Meta ad
  120254048908770754) is 13.7s and 11 shots of 0.7-2.2s, switching between the two colourways at almost every cut and mixing full length,
  side on and close-ups, with bold capitals on the first two shots.
- **What it does now.** In the Wild is edited like that example, shot for shot, like POV iPhone, Concrete Drop and Rug Drop. Seeded on once
  (turned off in Settings › Creative Playbook › Edit templates it stays off).
- **The example's video.** Meta's file server answers with an error for both In the Wild examples (Genesis, and In the Wild x Flatlay's
  Doomsday), though Rug Drop's comes through. A template can now keep the team's own copy of its example in Dropbox (`backup_video`, used
  only while the example is still the ad it's a copy of, `backup_for`); In the Wild's is
  `META ADS/2026/10. OCTOBER/DEL. 2/VIDEOS/genesis tee - ITW.mov` (uploaded 14 minutes before the ad went live, same length). Settings says
  so on the template.
- **Video maker fixes (found testing it on the Members Box Fit Tee footage).** A shot where the example cuts to another take can come from
  anywhere in a take, earlier or later than the shots already used (each colourway is one long take that only gets to the close-ups at the
  end, and the example's close-ups come early); jump cuts still never go back. When it studies an example it looks at a larger still of
  the first shot to judge the hook text (it took Genesis's bold capitals for plain text), and marks text only on shots whose own stills
  show it. POV iPhone, Rug Drop and Concrete Drop edits come out the same as before (the same plans through the live and new code).
- **Back prints (WNDRR on the Members test: "the main thing about the t-shirt is the back piece, I didn't like how it cut the black
  version a lot quicker").** Copying Genesis (a front print) shot for shot, the white tee's back showed only as he turned and the black's
  for half a second. When a product's main design is on the back, every colourway now gets a clear back shot of about 1.5s on one of its
  longer template shots, keeping the example's lengths and colour order.

## No blurry moments in edit template ads (v2.6.1, worker 34a1667)

WNDRR, 14 Dec 2026, on the first live Rug Drop (Members Box Fit Tee, Run 49): "it used some footage that was blurry and also the editing
was a bit odd at the end of the video and when he was in the mirror".

- **What was wrong.** A mirror selfie shot started 0.7s after the one before, in the same take, as he whipped round (a glitchy cut,
  blurred), and the ad ended as he grabbed the phone (the picture tilting down, blurred). The drops were fine: the tee held up to the lens
  is soft in the example too.
- **The fix (video maker only).** It measures each take's blurry moments (the camera or the person moving fast) and shows them to Claude
  with the stills, to pick steady moments; a shot that still lands on one moves along its take to the nearest steady moment, and the
  ending moves earlier, before the phone is grabbed. Where the example cuts to another shot, a cut inside one take has to be at least 2s
  on and look different (another angle or framing). Run 49's own plan, made again: the mirror shot moves to the front-on selfie, the ending
  to his hand gestures at the camera. POV iPhone's ending (the whole walk back to the phone) is unchanged.

## Rug Drop edit template (v2.6.0, worker cb6b97c)

WNDRR, 14 Dec 2026: "can we work on the rug drop and getting that right?"

- **What was wrong.** Rug Drop never had an edit template, so the video maker guessed its timing from stills of the example ads, and
  the last AI Rug Drops (Channel Panel Box Fit Tee, runs 13-33) drew a long run of Redo notes about drop timing, quick cuts and the music.
- **What it does now.** Rug Drop is edited like its Creative Playbook example (#321 Doomsday, Meta ad 120254048908760754), shot for shot
  like POV iPhone and Concrete Drop: the two opening drops (hook text on for both), a wide flat lay, model shots and flat lays at the
  example's lengths, cut to the example's own song on its beats, its text size, and a short ending at the camera. Seeded on once
  (turned off in Settings › Creative Playbook › Edit templates it stays off). The first Rug Drop ad studies the example (once).
- **Video maker fixes (found testing it on the Channel Panel footage).** Claude marks the drop shots when it studies the example (the
  first drop was described as "held over the rug", which the drop-word check missed); the landing finder also finds a short handheld drop
  (where the picture settles for good); a drop shot stays on at least 0.2s after the landing, so the beat snap can't cut the tee off
  mid-fall; and only a one-take template (POV iPhone) ends on the whole walk back to the camera; Rug Drop's ending keeps the example's
  0.9s instead of a 3s walk that squeezed the drops. POV iPhone edits come out the same as before.
- **App.** The template keeps the drop marks (`drop` per shot; the app dropped unknown fields before), and Settings' shot list says
  "drop, cut as it lands".

## A different example per product type (v2.5.9)

WNDRR, 14 Dec 2026: "depending on the product type (t-shirt, sweat etc.) the flatlay drop videos are slightly off. The havok rugby sweat
is different which is why I had to show a t-shirt one to compare it" … "yes build it and start with tees".

- **What it does.** An edit template can have other example ads, each for some product types (the Send to Meta / concept swap types: BOX
  FIT TEES, SWEATS…). A product of one of those types copies that ad instead of the concept's Creative Playbook example; every other type
  copies the Playbook example as before. Settings › Creative Playbook › Edit templates › "Different example for a product type": pick the
  type, paste the Meta ad's ID or its Ads Manager link, + Use this ad (the app checks Meta gives it the ad's video). ✕ on a type takes it
  off (it copies the Playbook example again); a type added to another ad moves there; Remove takes the whole example off.
- **Started with tees.** Concrete Drop's seven tee types (Box Fit, Heavy Weight, Base Fit, Regular Fit, Custom Fit, Vintage Fit, Club)
  copy the Nimbus Heavy Weight Tee ad (#344, Meta ad 120254650790920754). Sweats and everything else keep the Playbook's Havok Rugby sweat
  (it has a hand-in-pocket close-up a tee can't do). Seeded once (`concept_templates.type_examples_seeded`): taken off it stays off.
- **How.** `concept_template_examples` (one row per example ad, its `product_types`, and its own `template` / `source_key` / `built_at`).
  `lib/conceptTemplates.js` `forJob(db, concept, deps, productType)` looks for the product type's example first (the type, or a function
  that finds it, only asked when the template has examples, as it can ask the stock system); a tee example whose video Meta won't give falls
  back to the Playbook example. A job keeps its type in `brief.cloud.product_type`, so Redo and Song & hook copy the same example (older
  jobs look it up). The video maker is unchanged: it studies whatever reference it's sent and posts the template back; `saveBuilt` keeps it
  with the example whose ad it was studied from, else on the template.

## Concrete Drop endings run their full length (v2.5.8, worker 6f7803c)

WNDRR, 14 Dec 2026, on the Channel Panel Box Fit Tee test: "the ending is not long enough", with the Nimbus Heavy Weight Tee ad
(#344, Meta ad 120254650790920754) as the reference.

- **What was wrong.** The reference's last shot is a slow pull-back from close up out to both tees lying together, about 3.4s (the
  Playbook's Havok Rugby example: 3.3s). Claude planned 3.29s for it, but the video maker's close-up ending check (v2.5.7) cut it to
  1.75s to stop before the filmer's shoes showed, so it ended mid pull-back and the ad came out 6.6s instead of about 8s (the song's length).
- **The fix (worker only).** The last shot, when it's a take of its own, gets the template's seconds in full, out to the wide shot; it
  starts earlier when the take runs out first. The ending check is gone: the reference ads show the filmer's shoes at the edge as the
  camera pulls back too. Middle shots still avoid feet. POV iPhone's one-take ending is unchanged.
- **Template saved.** The studied template was posted under the drop's name ("Concrete Drop"), which has no template row, so it never
  saved and every Concrete Drop job studied the example again. The worker now saves it under the Playbook concept first.

## Concrete Drop edit template (v2.5.7)

WNDRR, 11 Dec 2026: "Can we fix up the Concrete flatlay drop video like we did with the POV iPhone?"

- **On from this release.** Concrete Drop's edit template is seeded on under its Creative Playbook name ("Concrete Flat-Lay Drop" live);
  turned off in Settings › Creative Playbook › Edit templates it stays off. The first Concrete Drop ad studies the Playbook example once.
- **Found under the Playbook concept.** The drops call the concept "Concrete Drop", the Playbook "Concrete Flat-Lay Drop", and templates
  were only looked up by the drop's name. A job now carries the Playbook concept its plan slot came from (`brief.cloud.playbook_concept`)
  and the template is looked up under that first, then under its own name (lib/conceptTemplates.js `forConcept`). Redo and Song & hook of
  older jobs look the Playbook concept up from the drop concept.
- **The video maker (worker e62a998):** a drop shot ends as the clothes land, held as long as the example holds after its landing (found on
  the picture, like drop hooks); the last shot, a take of its own, was checked close up every quarter second and ended before the filmer's
  feet or shoes came into the frame (removed in v2.5.8: it cut the ending too short); the run-on-to-the-end ending is kept for
  POV iPhone's one-take ending only; the zoomed-in mix doesn't apply to a concept with a template (its own shots, close-ups included, are
  the edit). POV iPhone plans come out exactly as before.

## POV iPhone cuts and Send to Meta after Pick (v2.5.6)

WNDRR, 10 Dec 2026, on the first live POV iPhone template ad: "a lot of the cuts are a bit pointless. If there isn't much movement I
wouldn't think there is much use for that many cuts" and "I want it so you can see the model walking back into the camera to turn it off.
Right now it just jumps straight to the end of the raw footage".

- **Jump cuts land on a new pose** (video maker). Claude plans each shot in seconds of the take and is told how much footage has to be left
  out, so it spreads the skips over the jump cuts. Every jump cut is then checked on the picture: the share of the frame that changed
  either side of it (pointless cuts changed 3-8%, good ones 14-20%). One under 10%, or one that skips less than half a second, moves on to
  a new pose (into footage the plan left out if need be), or else plays on without the cut.
- **The ending is the whole walk back.** An ending that runs to the end of the take starts a moment before the last movement starts (found
  from the frames: going back from the end while he keeps moving), so walking back up to the phone is one unbroken shot. If that makes the
  ad longer than the song, the longest shot in the middle gets shorter, never the opening or the ending.
- The two notes are saved in POV iPhone's corrections (Settings › Creative Playbook › Edit templates).
- **Send to Meta after Pick.** The panel under a concept wasn't redrawn while the cursor was in it (so as not to wipe a note being typed),
  and a ticked Pick box counts as having the cursor. So after picking an ad, Send to Meta beside it stayed grey and the tick still said
  "Pick" until you clicked elsewhere. Now only a box someone types in holds the redraw back.

## Edit templates (v2.5.5)

WNDRR, 10 Dec 2026: "the reference video that we provide is not being followed when editing for us ... 'POV iPhone' is always going to be
edited the same so I want this process to be straightforward and automated".

Before, the video maker saw example ads only as a few stills, so it could see what the shots looked like but not where the cuts were or how
long each shot lasted, and it guessed the timing. POV iPhone also had no examples in Dropbox at all.

A concept with its **edit template** on (Settings › Creative Playbook › Edit templates; POV iPhone is on from the start) is edited like its
Creative Playbook example instead:

1. **Studied once.** The first ad after the template is turned on (or after Study again) downloads the example's video from Meta and finds
   every cut, including jump cuts inside one continuous take (a frame that changes far more than the frames around it). Claude looks at the
   stills either side of each cut, joins any that isn't a real cut, and writes down each shot: how long it is, what it shows, what footage
   fills it, whether it carries on the same take, and whether the hook text is on. The template is saved in the app.
2. **Copied every time.** Each ad of the concept fills the template's shots from its own footage, at the same lengths, in the same order,
   with the text on for the same shots. A shot can start anywhere in a long take and run on past the 3.5-second pieces the video maker cuts
   takes into. The template wins over the usual "skip the camera being set down / walking up to the camera" rule when the example shows
   those moments. With no song uploaded, the example's own song is used (its cuts were made to it). Cuts move onto the beat only when one is
   within 0.1s.
3. **Corrections in your words.** Settings shows each template as a timeline and a shot list. Type a correction (e.g. "keep the text on for 3
   shots") and every ad after follows it. Study again clears the template and the next ad studies the example afresh. A new example in the
   Playbook is studied again automatically.

The example has to be one of WNDRR's Meta ads (its name in the Playbook's Example box). Redo and Song & hook keep the template: Song & hook
keeps the exact same moments of the footage (the recipe stores where each shot starts). If the template can't be used (Meta doesn't answer
and nothing is saved yet, or Claude's plan doesn't fill it), the ad is made the usual way and AI NOTES says why. Whole-drop ads don't use
templates.

## What the AI couldn't do (v2.4.5)

WNDRR, 9 Dec 2026, after Mark's and Sheridan's Redo notes seemed to be ignored: when the ads say "Couldn't do", that's something to look into
and maybe add as a new setting; a list of them in the app saves passing screenshots around.

* The video maker can only do what its plan has a setting for (which clips and their order, the hook text, its look and how long it stays on,
  the pace, the zoomed-in version, the songs; sideways clips are turned). When a note, Redo feedback or lesson asks for anything else
  (a second line of text, captions, transitions, slow motion…), Claude still plans the rest and says what wasn't done in one sentence:
  the job's `result.not_done`, also added to the end of the "why" the ads show ("Couldn't do: …").
* **Settings › Creative Playbook › What the AI couldn't do** (under What the AI has learnt) lists every finished cloud job with one, newest
  first (100 at most): what couldn't be done, the product and the note that asked for it (a Redo note, or the notes typed when the ads were
  made), the concept, who asked and when. **Clear** takes one off once it's sorted (`ai_builder_jobs.not_done_cleared_at`).
* Ads made on 9 Dec before the video maker sent `not_done` on its own still show: it's read from the end of `result.why`.
* If a note was ignored and there's no "Couldn't do", that's a bug: send a screenshot of the note and the ads' description.
* Code: `lib/aiLessons.js` notDoneOf / askedOf, `routes/aiLessons.js` (`GET /api/ai-lessons/not-done`, `POST /api/ai-lessons/not-done/:id/clear`),
  `public/app.js` renderAiNotDone / refreshAiNotDone / clearAiNotDone. Tests: test/v245NotDone.test.js.

### Video maker changes, 9 Dec 2026 (wndrr-video-worker; no app change needed)

* Clips filmed sideways or upside down are turned the right way up before the edit (Claude says where the top of each clip is).
* The plan can set each video's shot order (`video_shots`) when the notes ask for one, e.g. both colourways dropped first, then a flat lay,
  then a close-up.
* The hook text can end the moment the 2nd shot starts (`hook_text: first_shot`, "text until: first shot"); the first shot is then made long
  enough to read it when the clip allows. Before, it always stayed at least 2.2s.
* Speed-ups: a Redo on the same footage reuses the clips and Claude's notes on them (not when its feedback is about which way up the clips
  are); example ads' stills and songs are remembered until the file changes; the videos are saved to Dropbox 3 at a time. Kept until the
  video maker is next deployed. Deploying it while it's making a job fails that job, so check its logs first.

## Make all ads (v2.4.2)

WNDRR: "can you have it so myself and max can also see the make ads button … it will just make ads for any of the drop that has footage
in the ads in folder".

* **Settings › Users › Edit › Make all ads on a drop** (`users.makes_all_ads`). Switched on once for Lucy and Max (by first name,
  one-time change 'make-all-ads-2026-12-09', lock 815012); admins tick or untick it for anyone after that.
* For them the drop page button reads **Make all ads**: every video concept on the drop (product concepts and Overall Drop Creative),
  whoever it's assigned to. Each one with footage in its own FOOTAGE IN folder and no ads yet gets 1 ad. It wins over an Assigned To name.
* The window lists what gets made, what's skipped (being made, already has ads), and folds the ones with **No footage yet** away (click to open).
* The footage check is now one Dropbox listing of the drop's whole FOOTAGE IN folder, for Make my ads too (`myAds.footageIn`).
* Also fixed: Edit User sending a value the app refuses used to release its database connection twice, which stopped the app.
* Code: `lib/myAds.js` whoOf / turnOnAllAds / footageIn, `routes/aiCloud.js` myConcepts(dropId, null) / withFootage, `routes/users.js`
  (makes_all_ads), `public/dropCreatives.js` (button label, mine-empty). Tests: test/v242AllAds.test.js.

## The AI learns from Redo notes (v2.4.1)

WNDRR: "everytime a user adds feedback to redo an ad, it needs to take that into its knowledge … so the user isnt telling the same
thing over and over … each time it gets smarter and more acurate".

* After a Redo is sent (the new set is already in line, so nothing waits), Claude reads the note and keeps only what should apply to
  **every future ad** as short lessons, up to 5 a note. One-off asks about that product or those clips are skipped. A lesson is for every
  concept, or tagged to the one concept it's about. A lesson that says the same as an old one replaces it (`replaces`).
* Every new set of ads (Make ads, Make my ads, Redo) carries the lessons for its concept in `brief.cloud.lessons`: every-concept ones
  and the concept's own (as "Concept: lesson"), the newest 40, listed oldest first. The video maker puts them at the top of its plan notes as rules.
  Ads already made don't change.
* **Settings › Creative Playbook › What the AI has learnt** lists them: the team can add one, fix the wording, change its concept or
  delete it. A lesson typed there is marked "Added by …"; a learnt one says "From …'s redo note" (hover it to read the note).
* If Claude can't be reached the Redo still goes ahead; only that note's lessons are missed (logged as "AI lessons: couldn't learn…").
* Code: `lib/aiLessons.js` (learn / loadFor / forConcept, the prompt and its JSON), `routes/aiLessons.js` (`/api/ai-lessons`: GET, POST,
  PUT /:id, DELETE /:id, Planning access), `routes/aiCloud.js` /redo → learnFrom. Table `ai_lessons`.

## Zoomed-in Concrete Drops (v2.4.1)

WNDRR (Shez's example: the white shorts dropped, the black shorts dropped, close-ups of the logo, waistband and pockets with a hand,
then both together): "bottoms all the time … 1 in 5 tees … outwear maybe 3 in 5, and hoods maybe 1 in 5 too".

* Only for **Concrete Drop**. How often, by the product's type (stock category, else the app's category, else its name; the last
  garment word wins, so "HOODIE SET" is a set): **bottoms and matching sets every time**, outerwear 3 in 5, hoodies 1 in 5, tees and
  other tops 1 in 5. With 1 ad, that's the chance it's zoomed in; with 5 ads, exactly that many of the 5.
* The app decides when the ads are asked for (`brief.cloud.zoom`: group, zoomed, videos, share); a Redo keeps the same choice.
* The video maker asks Claude to find the close-up clips in the footage (`closeup_clips`). A zoomed-in video is: the drop, a second
  wide drop, up to 3 close-ups, then the ending. **No close-ups filmed → normal videos**, and AI NOTES says so.
* Examples: put zoomed-in examples in **EXAMPLES › CONCRETE DROP › ZOOMED IN**. They're only shown to Claude for a zoomed-in video.
* Also new for every concept: Claude can now set each video's **pace** (steady / fast / relaxed) and **text style** (classic / bold /
  tall), so notes like "faster cuts" or "bigger text" are followed.
* Code: `lib/zoomedDrops.js` (app); worker `scripts/ai.mjs` (closeup_clips, pace, text_style), `scripts/cloud-concept.mjs`
  (zoomedIndexes / zoomedShots, `pace:` and `text style:` lines in concept.txt), `scripts/worker.mjs` (ZOOMED IN examples).

## Make my ads (v2.4.1)

WNDRR: staff said making ads one concept at a time took longer than editing by hand. "if the user puts the footage into the … folder,
then per drop if there is a button the user can press which generates all their ads which are assigned to them … only worry about the
ads that the sign in is assigned to".

* **Settings › Users › Edit › Assigned To name** links a login to a name in Assigned To (Shez, Mark, Steve, Til). One person per name.
  Filled in once by first name where it matches (Sheridan → Shez); admins set the rest.
* On a drop page, **Make my ads** (beside Edit) shows when the signed-in person has video concepts assigned on that drop: every product
  concept and Overall Drop Creative assigned to their name.
* The window lists what gets made (1 ad each) and what's skipped and why: no footage in its FOOTAGE IN folder yet, already being made,
  or already has ads. Make makes them all one after another in the cloud; each shows under its concept when it's ready.
* Each set is the same as pressing Make ads on that concept with 1 ad (the folder's own music, lessons, zoom). Redo works as before.
* Code: `lib/myAds.js` (statusOf, assigneeOf, fillAssigneeNames), `routes/aiCloud.js` GET/POST `/api/ai-cloud/mine`,
  createProductJob, `routes/dropCreatives.js` createDropCreativeJob, `public/dropCreatives.js` (loadMyAdsButton, openMyAds,
  makeMyAds). Column `users.assignee_name`. Tests: test/v241TeamAds.test.js.

## Who sees AI ads (v2.3.9)

WNDRR: "they need it switched on in upcoming drops, i just meant to hide it from the sidebar so they dont accidentally use it there
since its not ready there yet".

* The **AI** switch in Settings › Users is the **AI Ads Builder page in the sidebar** only (still on for Lucy, Max and Brendan).
* AI ads on Upcoming Drops (Generated Ads, Make ads, Edit & regenerate, Send to Meta, Overall Drop Creative's Make ads) come with
  **Upcoming Drops**, so everyone who has Upcoming Drops can use them.
* Code: `lib/permissions.js` AI_ADS_MODULES / canUseAiAds; `/api/ai-builder`, `/api/ai-cloud`, `/api/ai-meta` use
  requireAnyModuleAccess('ai-builder', 'drops'); the browser hides the drop-page AI parts (`body.no-ai-ads`) only for someone without both.

## Ad text from the video's hook (v2.3.8)

WNDRR: "whatever the text hook is in a video (eg. rug drop), is what will appear as the first line of the copy … the next couple lines
structure is pretty much the same across the board", for any upcoming drop video that has a hook, and still editable.

In the Send to Meta window, an ad whose video has a hook (`ai_builder_videos.hook`: the typed hook line, or the hook the AI wrote) starts with:

    Probably the cleanest tee we've dropped all year

    The Shodo Stripe Base Fit Tee is available now in white/navy.

    www.wndrr.com

* Line 1 is the hook as written in the video, with a capital to start ("pov" becomes "POV"). Emojis are the team's to add.
* Line 2 is the product's name (a name in capitals reads as a title; WNDRR stays in capitals) and the colour of each of its colourways in
  this drop, as the stock system names them (web title's colour, else the description's; `apparelmagic.resolveColourName`), in small
  letters: "black and white", "black, white and navy". No colour known: "The … is available now." and the window says to add them.
  v2.4.0: only colourways with **stock on hand** are named (a colourway with 0 on hand, e.g. still on order, is left out). If the
  stock system can't be reached, or none of them is in stock yet, all of them are named (`am.inStockCodes`).
* Line 3 is always www.wndrr.com.
* A video with no hook keeps the product's own copy (Ad Setup, else its newest Creative Library ad), as before.
* The Ad text box stays editable, and Write new text / Undo / Use this text for all the ads work as before. Nothing is saved until the ad is sent.
* Code: `lib/aiMeta.js` hookCopy / hookLine / productTitle / colourList; `routes/aiMeta.js` POST /preview (`text_from_hook` per ad,
  `hook_copy` for the window's note). Tests: test/hookCopy.test.js.

## Examples that are Meta ads (v2.2.3)

WNDRR, 7 Dec 2026, sending examples as Meta ad names ("here is the iphone POV example #285_…").

* The example box takes **a link or a Meta ad's name** (or its ad ID), as it reads in Ads Manager: Settings > Creative Playbook (**Example**, was Reference link) and an Overall Drop Creative concept's example window. Spaces, case and the leading # don't matter.
* A name is looked up in the app's Meta data (`meta_ads`, kept up to date by the Meta sync; `src/lib/exampleAds.js`). Not found: a plain message, nothing saved. Found: the example is that ad. Its picture is the ad's own cover, and it plays in the app: on a product in the ad preview, on Overall Drop Creative in the example window (where it can still be changed). The stored link is the ad in Ads Manager, only a fallback.
* The box shows the ad's name afterwards; saving the same ad (or the same link) again changes nothing, so a v1.9.9 example keeps its Instagram link. A new link drops the old ad (before, the old ad's cover stayed).
* The team's examples are set once at start-up on concepts that have none (a person's own is never replaced): **POV iPhone** (#285 … FIT CHECK) and **Ecom BTS** (#344 … E-COMM BTS_Product) in the Playbook (`TEAM_EXAMPLES`), and **Range Layout** (#335 … DEC DEL. 2 … RANGE LAYOUT since v2.3.0) on every upcoming drop's Overall Drop Creative (v2.2.6 to v2.2.9 added the rest: see docs/whole-drop-creatives.md), which new drops also start with (`dropCreatives.PLACEHOLDERS[].example`). An ad that isn't in the app's Meta data yet is tried again at the next start-up. To add more, add them to those lists.
* `drop_creatives.reference_meta_ad_id` is new.
* v2.2.4: when no ad has exactly the typed name, it takes an ad whose name starts with it (a copy, "… - Copy"), then the ad with the same opening code (#285_26-WK20_14-05_…) when every ad with that code is the same creative. When a team example's ad still isn't found, the start-up log says how many ads the app has and the nearest names (same #number).

## Redo understands the note (v2.5.4)

WNDRR, 10 Dec 2026: "the edits and cuts are too quick or clunky and its not picking good parts of the footage", then "it doesnt need to be a lesson as such, but more so able to make changes", "when i talk to you you always understand and action what i need, i need it to be the same".

What was wrong: every Redo note was turned into rules for every future ad, made firmer than the note ("slightly shorter" became "under 0.5 seconds"), and later notes never took them back. Mark's 8 notes on one Rug Drop ad (9-10 Dec) left 17 rules; v2.5.1 gave the engine the settings to follow them (0.4s snippets, zoom on every other shot, drops cut on impact), so every ad came out too quick. A Redo also planned a new ad from the note alone: Claude never saw the ad the note was about.

* **A Redo changes the ad the note is about.** `POST /api/ai-cloud/redo` sends `brief.cloud.before` (lib/aiCloud.js `beforeFor`): each ad's shots in order with their lengths (recipes from v2.5.4 carry `lengths`), hook, song, pace, text, its Dropbox path, the run's engine settings, and `history` (the earlier notes in this chain, oldest first; `original_notes` keeps the notes the ads were first made with). The video maker (worker `beforeOf`, same footage only) shows Claude all of it plus 8 stills of the ad, and every setting including the ones that were off. Claude starts from that ad, changes what the newest note asks, keeps the rest (`video_shots`, hook, pace, text, drop end, zoom, short clips), and keeps its song unless the note asks for another (`same_song`). Ads made before v2.5.0 have no recipe: those are planned afresh from the note, as before.
* **Notes are read in proportion.** The planner's READING THE TEAM'S NOTES rules: "slightly" is a small change, the newest note wins over older notes and over lessons, the example ads set the rhythm.
* **Engine limits.** No shot under 0.6s (`MIN_SHOT` in variations.mjs and cloud-concept.mjs; the plan's short length is held to 0.6-2s, and the planner doesn't report the floor as something it couldn't do). A usable part under 1.5s (`MIN_PART`) is too small to pick a good moment from: such a clip is marked UNUSABLE for the plan and kept out of set shot orders (`shortPartClips`), and a plan's too-small clip window gives way to the labeller's.
* **A note only becomes a lesson when it's meant for every ad** (lib/aiLessons.js `SYSTEM`): it says so ("always", "from now on"...), or the same thing is now asked on another ad (`otherNotes`: recent Redo notes on other ads). Fixes to one ad and reactions to how it came out are never saved, lessons keep the team's own amounts, and a note that takes back a lesson removes or rewrites it (`remove` / `replaces`, only lessons that came from notes; the team's own are never touched). Replaying Mark's 8 notes keeps 1 lesson (always turn wrongly recorded clips the right way up) instead of 17.
* Tested on Mark's Channel Panel footage locally (video maker commit noted in the release): a first ad with 0.5s shots and fast pace, then a Redo with "some of the cuts are too quick" kept the hook and shot order and made the quickest shot 0.97s (steady pace, drops a moment after landing); a further "make the flat lay snippets slightly shorter" trimmed only those two shots, 1.0s to 0.7s.

## Faster ads (v2.5.3)

Job 25 (10 Dec 2026) took 11 minutes for 1 ad: 3 minutes making edit-friendly clips, 2.5 minutes of Claude, turning clips and example ads, 1.5 minutes bundling the video engine, 3 minutes rendering. Video maker 478e013:

* Bundles the Remotion engine once when it starts (in the background), with the bundle's public folder a link to the engine's own, and passes it to each job (`REMOTION_BUNDLE`). If that fails, each ad bundles its own as before.
* The saved clips and example ads (`scripts/cache.mjs`) live in `CACHE_DIR=/data/cache` on a Railway volume mounted at `/data` on wndrr-video-worker, so deploys no longer clear them. `CACHE_FOOTAGE_SETS` / `CACHE_FOOTAGE_GB` set how much footage is kept (least recently used goes first); a footage set is about 180 MB.
* **Notifications** (`public/adsNotify.js`): after any request that starts ads (`/ai-cloud/jobs|redo|remake|mine`, `/drop-creatives/:id/make-ads`, `/ai-builder/jobs`), the app checks `GET /api/ai-cloud/my-jobs` (this person's ads being made, or finished in the last 2 hours) every 20 seconds until none are left. A set that's made or failed gets the computer's notification (asked for on the first click of a "Make…" button; tag per job, so several tabs show it once), a message in the app, and ✅ in the tab title. The ids being watched are kept in localStorage, so a reload (or closing the app) still tells them; signing out forgets them. Only while the app is open in a tab.

## What the AI couldn't do, as separate limitations (v2.5.1)

Settings › Creative Playbook › What the AI couldn't do lists each thing the video maker couldn't do once, however many ads asked for it.

* **Video maker 65bd932** can now do what the redo notes kept asking for: `drop end: landing` (each drop clip ends as the item lands), `text until: shot N` (the hook text stays on until shot N ends), `zoom` / `zoom clips` / `zoom pattern` (every shot or every other one), `clip windows` (only part of a clip; Claude marks the usable part of long clips from 6 stills), `short clips` / `short length` (quick snippets) and a per-hook `text size` (normal, large, xl). It sends what it still couldn't do as `result.not_done_items` (each `{asked, limitation, kind: engine|footage}`), as well as the one-line `not_done`.
* **Recording** (`src/lib/aiLimitations.js`): after each finished cloud ad (and every 3 minutes, for anything missed or to retry), Claude splits what couldn't be done into separate limitations and matches each to an existing one only when it is the same part of the edit and the same ask: two things in one note stay two limitations. A footage limitation (`kind = 'footage'`, missing footage rather than something the engine can't do) only matches one for the same product. Each ad counts once per limitation (`ai_limitation_requests`, unique per limitation and job), keeping the note, concept, product, drop, who and when. If Claude can't answer after 4 tries, each item is kept as it is.
* **Resolving**: Mark resolved records who, when and an optional note (`ai_limitation_history`); nothing is deleted. A resolved limitation that comes back is reopened.
* **Emails** (`src/lib/aiLimitEmail.js`, through Resend): one for each new engine limitation ("WNDRR Pipeline — New AI Limitation Identified") and one when a resolved one comes back (a regression). Never one for a footage limitation or a limitation seen again. The outbox (`ai_limitation_emails`, unique per limitation, kind and request) claims each email before sending, sends with an Idempotency-Key, and retries after 1, 5, 15, 60 and 180 minutes; failures are logged and never hold up an ad. Admins turn them on or off and set who gets them in the section (up to 5 addresses). Needs `RESEND_API_KEY` on the app's Railway service; the sender is `AI_LIMIT_EMAIL_FROM` (default `WNDRR Pipeline <notifications@kohindustries.com>`). Ads finished before v2.5.1 went live (`planning_settings.ai_limits_since`) are recorded without emails.
* **API**: `GET /api/ai-lessons/limitations`, `POST /api/ai-lessons/limitations/:id/resolve` `{note}`, `POST /api/ai-lessons/limitations/:id/reopen`; admins: `GET`/`PUT /api/ai-lessons/limitation-emails`, `POST /api/ai-lessons/limitation-emails/test`. An email's link is `/#settings/creative-playbook/limitation-<id>`.
* A Song & hook remake keeps the new settings (`cleanEngine`, and `text_until` / `text_size` in the recipe).

## Always 1 ad, and Song & hook after (v2.5.0)

WNDRR, 10 Dec 2026: "we only need 1 ad made always, if there is no song and hook initially added, lets also have a spot where you can add it in after the video is made".

* **Always 1 ad** (replaces the 1-or-5 rule below): Make ads, Make my ads / Make all ads, Overall Drop Creative and **Make again with changes** all make 1. With no song or hook line the AI picks them, as before. `videosFor` in src/lib/aiCloud.js always returns 1; the window says "Makes 1 ad. The AI picks the song and hook line, and you can add yours after." and the button says **Generate ad** (**Make ad** on Overall Drop Creative).
* **Song & hook**, a card beside the newest ads (under Edit & regenerate; under the ads on a narrow screen), on a product and on Overall Drop Creative: the ad's hook line to change, **Upload song** (the same upload as the Make ads window, to 3. MUSIC), and **Make it with these** (on once something is new). With several ads in the batch (older batches of 5) an **Ad** list picks which. The earlier ad stays; the new one is a new batch saying "Made again with your hook line "…", same clips."
* **Same clips**: the video maker now sends each ad's **recipe** with it (its clips in order, where its song came from: an uploaded song or example ad in Dropbox, or a library song; its text look, pace and "text until"), kept in `ai_builder_videos.recipe`, and each run's engine settings (`result.engine`: the concept.txt settings lines and the footage's cache key). `POST /api/ai-cloud/remake` sends them back as `brief.cloud.keep`; the video maker then makes that one ad with the same clips in the same order, cut to the new song's beat, without planning again (no Claude cost, a few minutes). Without a recipe (an ad made before v2.5.0) or when the footage folder has changed since, it's planned again from the same footage with the new song and hook line (the card says the clips may change). With no new song it keeps the ad's own song.
* **Make again with changes** on a Song & hook ad plans it afresh (the feedback can change the clips), keeping its song (`brief.cloud.song_source`). The checks both share (still running, concept gone, a still image, footage moved) are `makeAgainProblem` in src/routes/aiCloud.js.
* The video maker's side is in its own repo (scripts/worker.mjs: `songShelf`, `saveAndReport`, `remakeAd`; scripts/variations.mjs adds `songRef` and `textUntil` to recipes.json). Deploy it before the app, so a Song & hook job never reaches a video maker that doesn't know `keep`.

## 1 ad or 5 (v2.2.1)

WNDRR, 6 Dec 2026: "only need to create 5 option if we have put in no music or hook line. if the user has then only need to produce one video".

* The Make ads window (a product concept and Overall Drop Creative) has a **Hook line** box (optional): the words on screen, used word for word.
* **A song** (uploaded in the window, or put in the footage folder) **or a hook line** makes **1 ad** with it. **Neither** makes **5** to pick from, as before. The window says which as you type ("Makes 1 ad with your hook line. Leave both empty for 5 to pick from."), and the button says **Generate 1 ad** or **Generate 5 ads**. With several songs, the 1 ad uses the first.
* Left empty, the hooks work as before: the ones written for the concept first, word for word, then the AI's.
* The server decides (`videosFor` in src/lib/aiCloud.js, after adding the songs found beside the footage) and stores it as `brief.cloud.videos` (1 or 5) and `brief.cloud.hook`; the typed hook also goes first in the concept's hooks. The cloud video maker makes that many videos and always opens the first on the typed hook (an older video maker ignored the number and made 5). **Edit & regenerate** keeps the same song, hook and number.
* Generated Ads' **N ads** button lost its chevron (the one before the concept name opens the ads).
* v2.2.2: it lost its small ▸ play mark too, so it's just **N ads** and the picked count.

## Creative Production columns (v2.2.0)

A look-and-use change only (5 Dec 2026, from the team's mockup); nothing about statuses, assigning, making, picking or sending changed.

* **Columns**, on a product and on Overall Drop Creative: `# | Concept | Example | Generated Ads | Action | Assigned To | Filmed | Edited | Uploaded to Meta`. Without the AI Ads Builder page, Generated Ads and Action are hidden.
* **Example** (was Reference): one small square picture per concept (a play mark on a video, a quiet film or picture mark when there's no picture, a dash when there's no example). Clicking it opens the example in a window. A product's example is its Creative Playbook entry's, which are WNDRR's own Meta ads, so it opens in the app's ad preview (the same one Meta Performance uses; people with only Upcoming Drops can open it too, the creative only, no spend). If that ad isn't in the app's Meta data, or any other link, it plays in the window when the site allows it (Instagram, TikTok, YouTube, Vimeo, Google Drive, a Dropbox or direct file), otherwise it shows the picture and **Open the original ↗** (`public/examplePreview.js`). The View video / View example buttons and v2.1.8's **▶ Examples (N)** are gone: those Dropbox EXAMPLES folders are for the video maker only (below). The `/api/concept-examples` routes stay, unused by the page.
* **Generated Ads**: **N ads** (with how many are picked) and a chevron that opens the ads panel under the concept, or a quiet **No ads yet**. A photo concept shows a dash. The chevron before the concept name only shows on concepts that have ads.
* **Action**: the same **+ Make ads** on every video concept, ads or not; a new batch never replaces the earlier ones (they stay under **Show earlier ads**). While one is being made it says **Making ads…**. A photo concept shows a dash, as before.
* **The AI ads toolbar** (made / picked / in Meta, the video maker's status, the Dropbox folder, Clear picks, Send N picked ads to Meta) is now its own card right above the table, without the "AI ads" label.

## Creative Production layout (v2.1.9)

A tidy-up of how the AI ads look on a drop product's Creative Production; nothing about making, picking or sending changed.

* **One card.** The table sits in one white card. Its top line is a thin **AI ads** strip: how many ads are made, picked and in Meta for the product, the video maker's status, the Dropbox folder (`AI ADS BUILDER › <folder>`, the full how-to on hover) and, once ads are picked, **Clear picks** and **Send N picked ads to Meta**. The separate AI Ads section under the table is gone; connecting Dropbox and "video maker offline" still show above the table, only when they apply.
* **Rows.** Smaller rows with one height for the controls. Every open/close uses the same chevron, which turns down when open, and an open row is tinted purple.
* **The panel under a concept.** The ads sit in a shaded panel: one card size (9:16), the hook (two lines, full text on hover), the song, the length, Pick, play and the ✕ (on hover; always shown on touch screens). Picked cards are purple; cards already in Meta have a green edge and say **In Meta · paused** instead of the Pick box. **Pick all**, hidden ads' **Bring back** and **Show earlier ads** sit on the batch's header line.
* **Beside the ads** (under them on narrow screens): an **Edit & regenerate** card (the same box as "Not quite right?", and the same **Make again with these changes**), and on a product a **Send to Meta** card: **Send N ads to Meta** (the same window, paused drafts), **Clear picks**, and how many from the concept are in Meta or sending. Overall Drop Creative gets Edit & regenerate but no Send, as before.
* **The black Send bar** stuck to the bottom of the screen is gone (Send is in the strip and beside the ads).
* **Write new text** in the Send window now leaves its error under the button until the next try (it flashed by for 3 seconds).
* Emoji were taken off these parts (the tile states read **In Meta · paused**, **Waiting to send to Meta** and so on).


## Who sees it (v2.1.7)

The AI Ads Builder is its own page in **Settings › Users › Module Access** (the **AI** column), like every other page. Turned on, a person sees the AI Ads Builder page and the AI Ads parts of Upcoming Drops (the AI column, the arrow dropdowns, the Send to Meta bar, Overall Drop Creative's Make ads). Turned off, all of that is hidden and `/api/ai-builder`, `/api/ai-cloud` and `/api/ai-meta` answer 403. At the v2.1.7 deploy it was turned on for Lucy, Max and Brendan only and off for everyone else, once (`applyAiBuilderAccess` in src/lib/playbookRefresh.js; after that Settings decides). It used to follow the Editing page.

## Example ads for each concept (v2.1.7)

The video maker copies the look of example ads in Dropbox `WNDRR/AI ADS BUILDER/EXAMPLES/<CONCEPT>` (folder named like the concept). It looks at **every** video in the folder (since 5 Dec 2026; it was 3), as 6 stills each; past 15 videos it takes fewer stills from each (at least 3) so it stays under Claude's 100-picture limit, and past 30 only the newest 30 are used. With no song uploaded it borrows songs from the newest 3. On 5 Dec 2026 finished ads from `WNDRR/META ADS` were sorted into these folders as **copies** (the originals are untouched), by file name: up to 10 per concept, whole-drop concepts included. Each folder has a `WHERE THESE CAME FROM.txt`. Guesses the sorter wasn't sure of are in `EXAMPLES/0. NOT SURE - CHECK THESE/<CONCEPT>`, which the video maker never looks in. To change what the AI copies, delete or add videos in a concept's folder: everything in it is used, so take out any that don't fit.

**Watching them in the app (v2.1.8, taken off the table in v2.2.0).** A video concept with example ads got **▶ Examples (N)** in the Reference column, on a product's Creative Production and on Overall Drop Creative. It opens a window that plays them (newest first, the next one plays when one ends), from the same folder the video maker picks (`src/lib/conceptExamples.js` copies its matching; keep the two in step). Anyone with the Upcoming Drops page sees it, not only people with the AI Ads Builder. The counts are cached for a minute. `GET /api/concept-examples?c=<concept>` (counts), `/videos?concept=` (the list), `/play?path=` (a 4-hour Dropbox link; only videos inside EXAMPLES). A video a browser can't play (iPhone HEVC outside Safari/Chrome on a Mac) offers a download instead.

**Production → AI Ads Builder.** Turns raw footage in Dropbox into finished ad videos the team can watch and pick from.

## Send picked ads to Meta (v2.0.9; switched on since v2.9.7)

**v2.9.7 (18 Dec 2026, at the owner's request): ads go into Meta switched on, not paused.** Every upload (this window, Meta Upload, and UGC videos, which are sent from Meta Upload) makes the ad `ACTIVE`, so it runs once Meta has reviewed it (if its ad set and the campaign are on). **v2.9.9 (18 Dec 2026, the owner: "the ad set is to never be switched on, only the ad"):** a new ad set the app makes is always `PAUSED`, and the window and the message after sending say so; someone switches it on in Ads Manager when its ads should run. (v2.9.7 made new ad sets `ACTIVE` too.) The app still never switches on or off anything already in Meta: an existing ad set or the campaign keeps its own setting, and the window warns when the campaign or the chosen ad set is switched off ("…won't run until someone switches it on in Ads Manager"). Budgets are never touched. Sent ads now show **In Meta** (not "In Meta · paused"): ads sent before v2.9.7 went in paused, and anyone can change an ad's status in Ads Manager since, so the app doesn't claim either. The rest of this section describes v2.0.9 as built, with "paused" now meaning "switched on".

On a drop product's page, once ads are picked, **Send N picked ads to Meta** shows in the AI ads strip at the top of Creative Production and beside the concept's ads (v2.1.9; from v2.1.6 it was a dark bar stuck to the bottom of the screen, before that inside the AI Ads section). Pick as many ads as you like, across every concept on the product (**Pick all N** picks a whole batch), and one press sends them all; **Clear picks** unpicks them. It turns the picked videos into **paused** ads in the Creative Library campaign, named in the team's template, so they only need a last look and switching on in Ads Manager.

1. **Pick** the ads to use, then press **Send to Meta (paused)**. A window opens with everything the app will send.
2. **Creative library and ad set.** Pick the Creative Library campaign first (v3.1.8, above). Its ad sets are listed newest first, and the one for this drop is suggested (same month and drop number, for example `2027-A January #348 Drop 2 Creatives` for JANUARY DROP 2). An unnamed drop uses the name the page shows ("December Drop 2") (v2.1.0). Or type a name for a new one; the app suggests one in the team's style with the next free batch number (`<year>-<month letter> <Month> #<batch> Drop <n> Creatives`, A = January … L = December). A new ad set copies the newest ad set's settings (pixel and purchase event, optimisation, targeting, attribution), is paused, and has no budget of its own because the campaign sets the budget.
3. **Each ad.** The name comes from the Meta ad name template (`buildMetaAdName`): the ad set's batch number, the week code and date, the product, the **Product Type**, the hook, Video, Single, the **creator**, the concept and Product. The Product Type is the product's category in the stock system (ApparelMagic, for example `BOX FIT TEES`), the same values as the team's naming template, and can be changed from a list; if the stock system can't be read in time, the app's own category is made plural (v2.1.2). The creator is **who's in the video**. Same footage means the same person: the app fills it in from the newest ad already sent from the same footage folder (the Dropbox footage folder for cloud jobs, the "1. FOOTAGE IN" folder for Mac jobs) and says so under the box; typing in one ad also fills the other ads in the window made from the same footage, unless someone has typed in them already (v2.1.3). Footage nobody has named yet leaves the box red, and the ad can't be sent until someone types a name (suggestions come from the filming roster and Ad Matching's creators; `*` means no one is on camera, as the team writes it). **Same person in all the ads** copies the first one (v2.1.2). The ad text is the product's approved Ad Setup copy (newest if none is approved yet). A product with no Ad Setup copy, or whose product page can't be looked up, starts from the text and link of its newest ad in the Creative Library (the ad whose headline is the product name), and the window says which ad (v2.1.0). The headline is the product name in capitals, the description is **Elevate your everyday** (the team's line for non-sale ads), the link is the product page, the display link is **wndrr.com**, and the button is **Shop now** (a list offers the others). The whole ad text shows without scrolling. **✨ Write new text** (a failure stays under the button since v2.1.9; an "all workspaces" Claude key needs `ANTHROPIC_WORKSPACE_ID`, see docs/copy-assistant-and-lifecycle.md) asks the app's copy assistant (the same WNDRR copy library, rules and facts check as Ad Setup's) for drop copy for this product and video; each press shows the next of three, then writes three more that differ from all shown, and **↩ Undo** goes back (v2.1.2). All of it can be changed in the window before sending, and **Same text for all** copies one ad's text to the rest.
4. **Send.** The app checks every ad first (who's in the video, batch number, text, headline, an `https://` link, no two ads with the same name, video not already sent) and shows what needs fixing next to each ad. Then it queues them and the window closes.

Each picked tile then shows where it's up to: **Waiting**, **Uploading**, **Meta is processing the video**, **Making the ad**, then **In Meta · paused** (a link to the ad in Ads Manager). A failed one shows the reason and can be sent again. Once a video is sent its tile shows this state instead of the Pick box, and the app won't send the same video twice.

**What the app sends, per video, one at a time:** a Dropbox download link for the full-size file (valid 4 hours) goes to Meta, which fetches the video itself (`POST /act_<id>/advideos`, nothing streams through the app). When Meta has processed it, the app makes the creative (`POST /adcreatives`: the Facebook page and Instagram account and the Triple Whale `url_tags` copied from the Creative Library's newest ads, the video's own thumbnail, the description, the display link `wndrr.com` (`call_to_action.value.link_caption`), and **Relevant comments** (`inline_comment`) switched on with every other Advantage+ creative enhancement switched off, as the team sets them (v2.1.2)) and then the ad (`POST /ads`). If Meta refuses one enhancement setting, the app drops that one and tries again, and the tile shows a ⚠️ listing any enhancements Meta left on, to switch off by hand, or saying Relevant comments didn't switch on.

**Safety.**

* New ads are made **switched on** (`ACTIVE`, since v2.9.7; `PAUSED` before). New ad sets are always made **switched off** (`PAUSED`; v2.9.7 to v2.9.8 made them `ACTIVE`). The write client sends a status only when it creates an ad (`POST /act_<id>/ads`, only `ACTIVE`) or an ad set (`POST /act_<id>/adsets`, only `PAUSED`), and refuses anything else before it calls Meta, so it can't switch on an ad set or switch on or off an existing ad, ad set or campaign. It can't change a budget or delete (`test/aiMeta.test.js` checks this).
* It uses its own key, `META_WRITE_TOKEN`. The read key (`META_ACCESS_TOKEN`, `ads_read` only) and the read client `src/lib/metaAds.js` are unchanged and still read-only.
* Meta's error messages are shown without the key or any links in them.
* If the app restarts while an ad is being made, that video is marked failed with "Check Ads Manager before sending it again", so a restart can't make a duplicate ad. Videos still uploading or waiting start again by themselves.

### Setting up the write key (admin, once)

Without `META_WRITE_TOKEN` the window shows these steps instead of the form.

1. Meta Business Settings → **Users → System users** → the **WNDRR Pipeline** system user.
2. **Assign assets**: the WNDRR ad account with **Manage campaigns** on, the WNDRR Facebook page and the Instagram account.
3. **Generate new token** for the WNDRR Creative App, with `ads_management`, `ads_read`, `business_management`, `pages_read_engagement` and `pages_show_list`, set to never expire. `ads_management` is the one that lets it make ads; the others let it read the Creative Library and the Page. (`pages_manage_ads` and `instagram_basic` aren't offered for this app and aren't needed: without them the preview shows the Page and Instagram account by id instead of name.)
4. The **WNDRR Creative App** must be **Live**, not in Development mode: at developers.facebook.com → My Apps → WNDRR Creative App, switch **App Mode** at the top to Live (it may ask for a privacy policy link and a category first). In Development mode Meta refuses to make the ad ("created by an app that is in development mode"), and the tile says how to fix it.
5. Paste it straight into Railway (wndrr-ad-pipeline → Variables) as `META_WRITE_TOKEN`. Never in chat or email. Don't press **Revoke tokens**: it would also break the read key.

Optional variables: `META_CREATIVE_LIBRARY_CAMPAIGN_ID` (start on this campaign, first in the Creative library list), `META_PAGE_ID`, `META_INSTAGRAM_USER_ID` and `META_URL_TAGS` (instead of copying them from the newest ads). `META_AD_ACCOUNT_ID` is shared with the read side.

### API (Send to Meta)

Signed-in users with the **Editing** module (`/api/ai-meta`):

* `POST /preview` `{ drop_id, product_code, video_ids }` → the campaign, its ad sets (newest 60) with the suggested one, a suggested new ad set name, the page and Instagram account, where the ad text came from, `display_link`, `product_types`, `creators`, `cta_options`, `can_write_copy`, and one ready-to-send ad per video (`creator`: the video's own from a failed send, else the newest one sent from the same footage, else empty; `creator_from`: `this_video`, `same_footage` or null; `footage_group`: ads with the same number share footage; `product_type`, `description`, `cta`). Reads Meta, writes nothing.
* `POST /write-copy` `{ drop_id, product_code, video_id, previous: [text] }` → `{ options: [text, text, text] }`, new ad text from the copy assistant, different from `previous` (v2.1.2). 503 `ai_not_configured` without the AI key, 409 `library_unavailable` before the copy library is loaded.
* `POST /send` `{ drop_id, product_code, adset: { id } | { name }, ads: [{ video_id, name, creator, product_type, primary_text, headline, description, link, cta }] }` (up to 30). The creator and Product Type are written into the name. Answers 400 with `problems: [{ index, video_id, problems }]` when an ad needs fixing, and 409 `meta_write_not_configured` without the key. Creates the ad set if it's new, then queues the videos and returns `{ queued, campaign, adset }`.

`GET /api/ai-builder/product` returns each video's Meta state (`meta_status`, `meta_step`, `meta_ad_id`, `meta_ad_name`, `meta_adset_name`, `meta_error`, `meta_warnings`, `meta_done_at`), which the page reloads while anything is sending.

### Data (v2.0.9)

Additive columns on `ai_builder_videos`: `meta_status` (`queued` → `working` → `done` / `failed`), `meta_step` (`upload`, `processing`, `creative`, `ad`), `meta_payload` (the ad as sent), `meta_adset_id`, `meta_adset_name`, `meta_video_id`, `meta_creative_id`, `meta_ad_id`, `meta_ad_name`, `meta_error`, `meta_warnings`, `meta_sent_by_user_id`, `meta_sent_at`, `meta_done_at`, and a partial index for the queue.

Code: `src/lib/metaWrite.js` (the only code that writes to Meta), `src/lib/aiMeta.js` (names, ad set matching, checks), `src/routes/aiMeta.js` (preview, send and the queue), the `aim*` part of `public/aiBuilder.js`. Tests: `test/aiMeta.test.js`.

## Make ads in the cloud (v2.0.7)

Any laptop can make ads now: nothing has to be open on a Mac. Every **video** concept in a product's Creative Production list (Upcoming Drops → a product) has a **✨ Make ads** button in the **AI Ads** column (between Reference and Assigned To; photo concepts show a dash). Since v2.2.0 it's **+ Make ads** in the **Action** column, with the ads count in **Generated Ads** (above).

**Folders, made for you.** When a drop product's page opens, the app makes a folder for every video concept in that drop's plan, in two places:

```
AI ADS BUILDER/1. FOOTAGE IN/DECEMBER DROP 2/STREAM PANEL BOX FIT TEE/RUG DROP   ← put the footage and a song here
AI ADS BUILDER/2. ADS OUT/DECEMBER DROP 2/STREAM PANEL BOX FIT TEE/RUG DROP      ← the ads land here
```

Names are the drop's name as the page shows it (for example "December Drop 2" when the drop has no name of its own), the product's style name and the concept's name, in capitals. Since v2.2.5 the drop's folders follow its name on Upcoming Drops (before that the name was kept from the first time its folders were made, so the app kept making folders under old names after the team renamed them). When an upcoming drop's name changes (it's given a name, or an unnamed drop's number moves because another drop in its month was named, added, deleted or re-dated), the app moves its folder in `1. FOOTAGE IN` and in `2. ADS OUT` to the new name, unless the folder with the new name already holds the drop's products (someone renamed it by hand). The drop's folder is whichever of the two holds more of its product folders. All the folders that move step aside first, so drops can shift or swap names. A folder is never moved on top of one that stays (another drop's, or one a person made): that side is left where it is and the start-up log says so. The drop's AI ads jobs (footage, songs, where the ads are) are pointed at the new folders, so made ads still play and send. Drops that have launched keep their folders, and nothing is deleted. It happens when the drop page or an ads maker asks for the folder, and before the 6-hourly folder making; the log reads `Drop folders (v2.2.5): {…}` (`lib/dropFolders.js` followDropNames). Folders that already exist are left alone. Since v2.1.6 the app also makes them on its own every 6 hours for every drop that hasn't launched, so they're there before anyone opens the page (see docs/whole-drop-creatives.md). The team only has to put the footage (and a song, if they want one) in the concept's folder and press Make ads.

1. **Footage.** The concept's own folder in `1. FOOTAGE IN` is used once it has videos in it. Until then the app looks through the newest 16 week folders of `MARK WORKING FOLDER/RAW FOOTAGE` (`<year> WK<n>/<shoot>/…`) and picks the shoot whose folder name matches the product and the concept ("rug drop - stream panel box fit tee" for Rug Drop on STREAM PANEL BOX FIT TEE). The product's first word has to match, so a different "panel" tee never wins. A list shows every other shoot, best first, and **Look again** re-reads Dropbox. With no clear match nothing is chosen and the person picks. The window says where the concept's folder is (with **Copy path**) while it's empty.
2. **Music, optional.** Songs in the footage folder (MP3/M4A/WAV/AAC…) are used, and up to 5 can be uploaded in the window as well (60 MB each, saved to `AI ADS BUILDER/3. MUSIC`). One song goes on each ad, taking turns. With no song, it uses the songs from the example ads of that concept, then songs from WNDRR's older ads.
3. **Hooks.** The concept's hooks are used word for word; the AI writes the rest (5 in all). Notes go to the AI as written.
4. **Generate 5 ads.** The cloud video maker downloads the shoot, looks at the clips and at every example ad (up to 30) from `AI ADS BUILDER/EXAMPLES/<CONCEPT>` (for example `EXAMPLES/RUG DROP`), plans the edit, and renders 5 videos. They're saved to `AI ADS BUILDER/2. ADS OUT/<DROP>/<STYLE>/<CONCEPT>/Run <n> - <date>` with an `AI NOTES.txt`, and show in the product's AI Ads section to watch and **Pick**. It takes about 10 minutes.

The row's button turns into "⏳ Making ads…", then "▶ 5 ads · N ✓ ▾" (with a ✨ to make 5 more). Since v2.1.6 pressing it opens the ads in a **dropdown right under the concept** (the newest batch, with **Show earlier ads** for the rest), instead of a list under the table. Since v2.1.7 an **arrow (▸/▾) before the concept name** opens and closes the same dropdown (only concepts with ads get one; the space is kept so names line up), and the name opens it too.

**Don't want one? Press ✕ (v2.1.7).** Each ad has a ✕ in its corner. It hides the ad (and unpicks it): it leaves the counts, Pick all and Send to Meta, but stays in Dropbox. The batch then shows **N hidden · Bring back**, which shows them all again. An ad already in Meta (or on its way) has no ✕ and can't be hidden. `PATCH /api/ai-builder/videos/:id { hidden: true|false }` (409 if it's in Meta); kept in `ai_builder_videos.hidden_at` / `hidden_by_user_id`.

**Not happy with them? (v2.1.6)** Under the ads is **Not quite right? Tell the AI what to change**. Type what to change and press **🔁 Make again with these changes**: the video maker makes 5 new ads from the same footage and songs, with the feedback (and the last batch's hooks, so it knows what it's changing) at the top of its notes, and earlier notes kept. The new batch says "Made again with your changes" and the earlier ads stay under Show earlier ads. `POST /api/ai-cloud/redo { job_id, feedback }`; the feedback is kept in `brief.cloud.feedback`. Nothing changes in the video maker: it already reads the notes. If the AI decides the footage can't make that concept (for example no landing shot for a drop), the job fails with the reason instead of making poor ads.

**Example folders.** One folder per concept type in `AI ADS BUILDER/EXAMPLES`, named like the concept (`RUG DROP`, `IN THE WILD`, `FLAT LAY`, `STYLED`, `FIT CHECK`). Put 2–3 of the best past ads of that type in each; the newest are used first, and their songs become the fallback music. A concept without a folder still works; it just has no examples to copy.

### Who does what (cloud)

* **The app** finds the footage, takes the music upload, queues the job (`runner = 'cloud'`), keeps the Dropbox connection, and shows the results. It still never renders video.
* **The cloud video maker** (`wndrr-video-worker`, a separate Railway service from its own private repo) does the work. It checks in every 20 seconds at `/api/ai-builder/machine/*` like the Mac does, and asks the app for a short-lived Dropbox token per job (`POST /machine/dropbox`, cloud only). It never talks to Meta.
* **The Mac** still runs AI Ads Builder page jobs (`runner = 'mac'`). Each only takes its own kind of job.

### Connecting Dropbox (admin, once)

The AI Ads section shows the steps until Dropbox is connected:

1. At dropbox.com/developers/apps, create an app: **Scoped access**, **Full Dropbox**. On its Permissions tab tick `files.metadata.read`, `files.content.read` and `files.content.write`, and press Submit.
2. Paste the app's **App key** into the AI Ads section and press **Connect Dropbox**. Approve in the Dropbox tab that opens, copy the code it shows, paste it back and press **Finish**.

No app secret is needed (PKCE). Only the refresh token is kept, encrypted with a key made from `SESSION_SECRET` (`dropbox_connection`, one row). Team spaces work (the app sends the team root). The app finds the WNDRR folder by looking for `AI ADS BUILDER`; if it picks the wrong one, an admin can type the right path. **Disconnect** removes it.

### Settings

| Where | Variable | What |
| --- | --- | --- |
| App | `VIDEO_WORKER_TOKEN` | Shared secret with the cloud video maker, at least 24 characters. Without it the cloud video maker can't sign in. |
| App | `DROPBOX_WNDRR_PATH` | Optional. The WNDRR folder's Dropbox path, if the automatic search gets it wrong. |
| App | `DROPBOX_RAW_FOOTAGE` | Optional. The raw footage folder inside WNDRR (default `MARK WORKING FOLDER/RAW FOOTAGE`). |
| Video maker | `PIPELINE_URL`, `VIDEO_WORKER_TOKEN`, `ANTHROPIC_API_KEY` | See the worker repo's README. |

`DROPBOX_LOCAL_ROOT` + `DROPBOX_LOCAL_BASE` make the app read and write a local folder instead of Dropbox (testing only).

### Cloud API

Signed-in users with the **Editing** module (`/api/ai-cloud`):

* `GET /product?drop_id=&product_code=` the Dropbox and video maker status, the product's Creative Production concepts, and its cloud jobs with videos
* `POST /folders` `{ drop_id }` makes the drop's `1. FOOTAGE IN` and `2. ADS OUT` folders (drop › style › concept, video concepts only); skipped for 10 minutes once made with the same concepts
* `GET /footage?drop_id=&product_code=&product_name=&concept_name=&refresh=` the concept's own folder first (with its video count and songs), then shoot folders in RAW FOOTAGE best match first (top 60) and the suggested one; RAW FOOTAGE is cached 10 minutes
* `POST /music?file_name=` (raw file body, 60 MB) saves a song to `3. MUSIC` and returns its path
* `POST /jobs` `{ drop_id, product_code, product_name, asset_id, footage_path, music_paths, notes }`; the concept must be in that product's drop plan, the footage must be inside the WNDRR folder, uploaded songs must be inside `3. MUSIC` (songs in the footage folder are added after them, up to 5), and one job per concept at a time. Folder names use the product's style name from the database, so footage and ADS OUT folders always match.
* Admins only: `POST /dropbox/start` `{ app_key }` → `{ url }`, `POST /dropbox/finish` `{ code }`, `POST /dropbox/base` `{ base_path }`, `DELETE /dropbox`

The v2.0.5 folder-based AI Ads section on product pages is replaced by this. The AI Ads Builder page (below) is unchanged, but note it lists the top-level folders of `1. FOOTAGE IN`, which are now drop folders.

## Who does what

* **The app (this repo)** queues jobs, shows the footage folders and the finished videos, and records which ads were picked. It never renders video. Since v2.0.9 it can send picked ads to Meta (switched on since v2.9.7; see Send to Meta above); nothing else in it writes to Meta.
* **The Video Engine on a Mac** (a separate project on the Mac that has Dropbox and the footage) does the work: it cuts the clips, asks Claude to sort them and plan the concepts, renders 5 videos per concept, saves the full-size files to Dropbox (`WNDRR/AI ADS BUILDER/2. ADS OUT/<folder>`) and sends a small preview of each video back here.

The Mac only ever calls out to the app (no ports to open). It checks in every 20 seconds.

## Using it

1. In Dropbox, put a product's raw clips in a folder inside `WNDRR/AI ADS BUILDER/1. FOOTAGE IN`, named after the product. It shows up on the page within a minute.
2. Press **Make ads**. The form lists the team's concepts with hooks, best match to the folder name first (clear matches are ticked). Ticked concepts are made first and their hooks used word for word. "Let the AI add its own concepts" adds the formats the footage supports plus one new idea. Notes go to the AI as written.
3. The folder shows **Waiting for the Mac**, then **Making…** with the current step, then **N ads ready**.
4. Watch the previews and tick **Pick** on the ones to use. On a drop product page, picked ads can then be sent to Meta, switched on (v2.9.7, above).

**Make again** plans the folder from scratch with different songs. The earlier videos stay on the page under "Show earlier runs", and their files move to `2. ADS OUT/_earlier runs` in Dropbox.

## On an Upcoming Drops product page (v2.0.5)

Each product page has AI ads in Creative Production, so a drop's ads are made where the drop is planned (since v2.1.9 in the table's top strip and the panel under each concept, above; it was a section under the table).

* **Footage:** the section finds the product's folder in `1. FOOTAGE IN` by name ("STREAM PANEL TEE" for "STREAM PANEL BOX FIT TEE"; the product's own words count more than the cut, so a generic "BOX FIT TEE" folder loses). With no match it shows the folder name to make in Dropbox (with a Copy button) and a list to pick a differently named folder. Once a job used a folder, the product keeps it.
* **Make ads with AI:** the form lists the product's Creative Production concepts (its drop plan slots). Video concepts not yet on Meta are ticked, up to 6. Their hooks are used word for word; a concept without hooks gets AI-written ones, and the slot's description goes to the AI as the concept's angle. "Let the AI add its own concepts" is off by default here, because the drop plan already says what to make.
* **Results:** the newest run's videos, grouped by concept, with the same player and Pick. Each Creative Production row gets a small "AI · 5 ads · 2 picked" chip for its concept.
* Jobs started here store `drop_id` and `product_code` (`ai_builder_jobs`), always plan from scratch (`remake`), and also show on the AI Ads Builder page.
* People without the Editing module don't see the section.

## Connecting the Mac (admin, once)

Press **Connect a Mac**. The page shows a code once (the app address + a random token). Paste it into `pipeline-key.txt` in the Mac's Video Engine folder, then double-click `7 - AI ads builder`. Only a SHA-256 of the token is stored (`ai_builder_machines.token_hash`). Connecting a new Mac disconnects the old one; one builder at a time.

The page shows the Mac as online when it checked in within the last 2 minutes. Jobs started while it's offline wait for it.

## Data

All additive (`db/schema.sql`, after Final Edits):

| Table | What |
| --- | --- |
| `ai_builder_machines` | The connected Mac: token hash, the footage folders it last reported, what it's doing, last check-in. |
| `ai_builder_jobs` | One "make ads from this folder" request: the brief (team concepts with hooks, new ideas on/off, notes), status (`queued` → `working` → `done` / `failed`, or `cancelled`), progress, the Mac's result (concepts, why, AI cost). |
| `ai_builder_videos` | One finished video: concept, source (team concept / AI / new idea), hook, song, length, the Dropbox path of the full-size file, a ~1 MB preview and a thumbnail (`bytea`), and whether it was picked. A team concept's video keeps its `creative_asset_id`. |

Previews are about 1 MB each, so 15 videos is about 15 MB of database space per run.

v2.0.7 added `ai_builder_machines.kind` (`mac` / `cloud`; the cloud video maker's row is made the first time it signs in with `VIDEO_WORKER_TOKEN`), `ai_builder_jobs.runner` (`mac` / `cloud`, which one may take the job), and `dropbox_connection` (one row: app key, encrypted refresh token, account name, team root, WNDRR folder path, who connected it). A cloud job's brief carries `cloud: { product_name, concept_name, format_hint, footage_path, music_paths, examples_root, output_root, videos }`.

## API

Signed-in users with the **Editing** module (`/api/ai-builder`):

* `GET /` page state (Mac, folders with a status each, the last 40 jobs with their videos, no media)
* `GET /product?drop_id=&product_code=&product_name=` one drop product: its Creative Production concepts with hooks, the footage folders best match first, the suggested folder, and the jobs started from it
* `GET /concepts?folder=` team video concepts with hooks (last 180 days, not killed or archived), best match first
* `POST /jobs` `{ folder_name, concept_ids, allow_new_ideas, notes, remake, drop_id?, product_code? }`; the folder must be one the Mac reported, and one job per folder at a time. Concept text is read from the database, never taken from the browser.
* `POST /jobs/:id/cancel` (only while waiting)
* `PATCH /videos/:id` `{ picked }`
* `GET /videos/:id/preview` (MP4, answers Range requests, which Safari needs) and `/thumb`
* `POST /machines`, `DELETE /machines/current` (admins only)

The Mac, with `Authorization: Bearer <token>` (`/api/ai-builder/machine`, its own 20 MB JSON limit, mounted before the default parser):

* `POST /heartbeat` `{ folders, activity, working_job_id }` → `{ job }` (the oldest waiting job, when the Mac is free). A job the Mac had started but no longer reports is marked failed ("The Mac stopped while making these").
* `POST /jobs/:id/start`, `/progress`, `/videos` (one video + base64 preview and thumbnail, size-checked), `/finish`

Every route is wrapped so a failed query answers 500 instead of crashing the process (Express 4 doesn't catch async errors), and an id in the URL that isn't a positive whole number matches nothing (v2.0.5).

## Limits

* The Mac must be on, with `7 - AI ads builder` open, for anything to be made.
* Footage must be in `1. FOOTAGE IN` (one level of product folders).
* Send to Meta works from a drop product page only (it needs the drop and product for the ad set, name and copy), and only for videos saved to Dropbox (a test folder on a computer can't give Meta a download link).
* Video ads only: no image or carousel ads yet.

Code: `src/lib/aiBuilder.js` (helpers), `src/routes/aiBuilder.js`, `public/aiBuilder.js`, `public/aiBuilder.css`. Tests: `test/aiBuilder.test.js`.
