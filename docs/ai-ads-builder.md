# AI Ads Builder (v2.0.4, Upcoming Drops in v2.0.5, cloud in v2.0.7)

**Production → AI Ads Builder.** Turns raw footage in Dropbox into finished ad videos the team can watch and pick from.

## Make ads in the cloud (v2.0.7)

Any laptop can make ads now: nothing has to be open on a Mac. Every **video** concept in a product's Creative Production list (Upcoming Drops → a product) has a **✨ Make ads** button in the **AI Ads** column (between Reference and Assigned To; photo concepts show a dash).

**Folders, made for you.** When a drop product's page opens, the app makes a folder for every video concept in that drop's plan, in two places:

```
AI ADS BUILDER/1. FOOTAGE IN/DECEMBER DROP 2/STREAM PANEL BOX FIT TEE/RUG DROP   ← put the footage and a song here
AI ADS BUILDER/2. ADS OUT/DECEMBER DROP 2/STREAM PANEL BOX FIT TEE/RUG DROP      ← the ads land here
```

Names are the drop's name as the page shows it (for example "December Drop 2" when the drop has no name of its own), the product's style name and the concept's name, in capitals. The drop's folder name is kept from the first time its folders are made, so renaming the drop later never moves footage that's already there. Folders that already exist are left alone, and a new concept gets its folders the next time the page opens. The team only has to put the footage (and a song, if they want one) in the concept's folder and press Make ads.

1. **Footage.** The concept's own folder in `1. FOOTAGE IN` is used once it has videos in it. Until then the app looks through the newest 16 week folders of `MARK WORKING FOLDER/RAW FOOTAGE` (`<year> WK<n>/<shoot>/…`) and picks the shoot whose folder name matches the product and the concept ("rug drop - stream panel box fit tee" for Rug Drop on STREAM PANEL BOX FIT TEE). The product's first word has to match, so a different "panel" tee never wins. A list shows every other shoot, best first, and **Look again** re-reads Dropbox. With no clear match nothing is chosen and the person picks. The window says where the concept's folder is (with **Copy path**) while it's empty.
2. **Music, optional.** Songs in the footage folder (MP3/M4A/WAV/AAC…) are used, and up to 5 can be uploaded in the window as well (60 MB each, saved to `AI ADS BUILDER/3. MUSIC`). One song goes on each ad, taking turns. With no song, it uses the songs from the example ads of that concept, then songs from WNDRR's older ads.
3. **Hooks.** The concept's hooks are used word for word; the AI writes the rest (5 in all). Notes go to the AI as written.
4. **Generate 5 ads.** The cloud video maker downloads the shoot, looks at the clips and at up to 3 example ads from `AI ADS BUILDER/EXAMPLES/<CONCEPT>` (for example `EXAMPLES/RUG DROP`), plans the edit, and renders 5 videos. They're saved to `AI ADS BUILDER/2. ADS OUT/<DROP>/<STYLE>/<CONCEPT>/Run <n> - <date>` with an `AI NOTES.txt`, and show in the product's AI Ads section to watch and **Pick**. It takes about 10 minutes.

The row's button turns into "⏳ Making ads…", then "▶ 5 ads" (with a ✨ to make 5 more, and how many are picked). If the AI decides the footage can't make that concept (for example no landing shot for a drop), the job fails with the reason instead of making poor ads.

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

* **The app (this repo)** queues jobs, shows the footage folders and the finished videos, and records which ads were picked. It never renders video and never talks to Meta.
* **The Video Engine on a Mac** (a separate project on the Mac that has Dropbox and the footage) does the work: it cuts the clips, asks Claude to sort them and plan the concepts, renders 5 videos per concept, saves the full-size files to Dropbox (`WNDRR/AI ADS BUILDER/2. ADS OUT/<folder>`) and sends a small preview of each video back here.

The Mac only ever calls out to the app (no ports to open). It checks in every 20 seconds.

## Using it

1. In Dropbox, put a product's raw clips in a folder inside `WNDRR/AI ADS BUILDER/1. FOOTAGE IN`, named after the product. It shows up on the page within a minute.
2. Press **Make ads**. The form lists the team's concepts with hooks, best match to the folder name first (clear matches are ticked). Ticked concepts are made first and their hooks used word for word. "Let the AI add its own concepts" adds the formats the footage supports plus one new idea. Notes go to the AI as written.
3. The folder shows **Waiting for the Mac**, then **Making…** with the current step, then **N ads ready**.
4. Watch the previews and tick **Pick** on the ones to use. (Uploading picked ads to Meta as paused draft ads is the next step; it is not built yet.)

**Make again** plans the folder from scratch with different songs. The earlier videos stay on the page under "Show earlier runs", and their files move to `2. ADS OUT/_earlier runs` in Dropbox.

## On an Upcoming Drops product page (v2.0.5)

Each product page has an **AI Ads** section under Creative Production, so a drop's ads are made where the drop is planned.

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
* Picking an ad only records the choice for now.

Code: `src/lib/aiBuilder.js` (helpers), `src/routes/aiBuilder.js`, `public/aiBuilder.js`, `public/aiBuilder.css`. Tests: `test/aiBuilder.test.js`.
