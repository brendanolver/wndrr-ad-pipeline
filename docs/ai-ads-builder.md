# AI Ads Builder (v2.0.4, Upcoming Drops in v2.0.5)

**Production → AI Ads Builder.** Turns raw footage in Dropbox into finished ad videos the team can watch and pick from.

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
