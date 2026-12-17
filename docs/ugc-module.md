# UGC module

The **UGC** page (sidebar, under Promotions) runs the work with creators who film for WNDRR from home:

The page opens on **every job** (v2.7.1). A job is one piece of work with one creator: its brief, the gift, the content they send back and the Meta uploads. Creators keep their own list (**Creators**, top right). **+ New brief** picks a creator and opens the brief builder straight away: there is no separate New job form.

1. **Creators**: name, socials, sizes, address, rates (all optional: a **UGC video rate** for content made for us, which a job's fee starts from; a **Reel / post rate**; and **rate notes** for anything else, like bundles or free content), and an optional link to a filming person in `content_creators`. A new creator can also be added from the creator picker (**+ Add a new creator**), which then opens the builder for them.
2. **Jobs**: an owner, how many edited videos, whether they send the **raw footage** too (creators don't post: they hand over edited videos and usually the raw clips), the content due date, the agreed fee (0 for gift only) and payment. A title is optional: without one a job is named after the creator and the month ("Jess Lee · Dec 2026", with "(2)" for their second that month). Titles from before keep showing. Usage rights are no longer asked for or required; what was recorded stays in `usage_rights`.
3. **The brief**: see "The brief builder" below.
4. **Gifting**: one check, then one submission: an ApparelMagic order under WNDRR UGC and a Shippit order in New Orders, where the warehouse confirms it and prints the label. With the live switches off, the parcel is only recorded and raised by hand.
5. **Content**: each deliverable (Video 1…N, Raw footage) with its versions. Approve, request changes (with feedback), reject (with a reason), replace a link that doesn't open, and upload approved videos to Meta Upload.
6. **Results**: each creator's spend, purchases, ROAS and cost per purchase over 90 days, from the stored Meta data.

A job's status (Draft → Briefed → Gifting → Filming → Content received → Approved → Complete, or Cancelled) still moves forward on its own as before, except that nothing completes a job automatically any more: **Mark complete** does, once everything is approved and on Meta. What the page shows (progress, flags, next action) is worked out from the job's own rows each time, in `src/lib/ugc/job.js`.

## Jobs (v2.7.1)

**The list.** Columns: Creator / job, Progress, Next date, Flags, Next action. Quick filters count the jobs that match the search and owner: **Needs chasing** (content overdue, or a parcel late or stuck), **In transit** (the courier has it, not delivered), **Content due this week** (Monday to Sunday, Melbourne), **Ready for Meta** (approved videos not on Meta). Completed and cancelled jobs only show with **Show completed**. Red flags sort first, then jobs that need us, then jobs waiting on someone else.

**The timeline.** Ordered → Shipped → Delivered → Content due → Content received → Approved → Uploaded to Meta. Each step is backed by a real record only:

| Step | From |
|---|---|
| Ordered | the ApparelMagic order being confirmed (`ugc_shipments.ordered_at`). A parcel that was only recorded shows "Recorded, not ordered". |
| Shipped | the first Shippit tracking event that shows the courier has it (`shipped_on`). A label in New Orders is not shipped. |
| Delivered | Shippit's delivered event, or a date typed by hand. Expected arrival is shown apart, and only when Shippit gives one; otherwise "Expected arrival not available yet". |
| Content due | the job's due date. |
| Received / Approved | the newest version of each deliverable. |
| Uploaded to Meta | Meta Upload's own status: only "done" counts. |

**Refresh tracking** reads Shippit (GET only). If it fails, the last good read stays and the page says "Couldn't refresh tracking", with when it was last checked.

**Chase creator** opens a ready-to-copy message about whatever is late (missing content, requested changes, or the parcel), which can be edited. Copying records nothing; **Mark as chased** records who chased and when.

**Upload to Meta** takes the approved video's file into Meta Upload through its own API (the same 8 MB pieces), links it to the content (`ugc_content.meta_upload_id`), and leaves sending it to Meta Upload, as for every other video: always a **paused draft**. The job then follows Meta Upload's status: waiting, sending, in Meta (with the ad ID), or failed. A video already in Meta Upload is finished there, never uploaded twice. Content marked "On Meta" by hand before v2.7.1 keeps showing as on Meta.

### Content: one folder link

The creator shares one Google Drive folder. **Creator's folder** on the job page takes its link once (`ugc_briefs.content_folder_url`); saving it marks nothing received and approves nothing. Each video and the raw footage then has **Mark received** (a content row with no link of its own: it opens the folder), and is reviewed on its own (approve, request changes, reject). **Got a separate link for one of them?** still takes a link per item, as before. Upload to Meta points at the folder for an item with no link of its own.

### The brief builder

**New brief** picks the creator and opens the builder; a draft (not sent, no gift, no content) opens straight back into it from the list, and **View / edit brief** is at the top of every job page. From top to bottom:

1. **Build the brief**, with the draft status.
2. **Assignment**: the creator (**Change**, until a gift or content exists), edited videos, raw footage Yes/No, content due and the agreed fee (AUD). The fee is suggested from their UGC video rate × videos and stays editable; once saved it never changes because a rate changed. Leaving it empty means not agreed yet (never $0). No due date is filled in for you.
3. **The editor** with the **creator preview** beside it (below it on a small screen):
   * **Creative angle**: Problem / solution, Product discovery, Product demonstration, Styling / outfit inspiration (from the WNDRR Content Creation Brief), or any other concept. Styling also saves the `STYLING` concept, so Meta Matching's list is untouched.
   * **What we want**: a line or two for the team and Claude. It isn't shown to the creator.
   * **Include in the brief**: Hooks, Script, Shots, Do's & don'ts, Captions, each on its own. A new brief starts with Hooks and Do's & don'ts. A section switched off keeps its text but isn't shared. Briefs from before v2.7.1 share every section that has text (`brief_sections` is null for them).
   * **Do's & don'ts**: copied from the WNDRR defaults into every new brief ("Filled from WNDRR defaults"; `guidelines_source`). Changes apply to this brief only. **Reset to defaults** asks before replacing edits; older briefs keep their own and are offered **Fill from WNDRR defaults**.
   * **Things to mention** / **Things not to mention**: shared only when filled in. Claude follows them and never rewrites them.
   * **Brand notes & reference examples** (closed by default): copied from the defaults, shared only when ticked.
4. **Products** underneath the whole builder: picked from the catalogue, with colour, size (the creator's sizes first) and quantity. Never required, never ordered from here. Once a gift is sent the products are fixed.
5. **Save draft** (stays in the builder) and **Save and continue** (opens the job page). Neither sends, orders, ships or uploads anything. Errors show beside the field, and leaving with unsaved changes asks first.

**Default guidelines.** **Edit default guidelines** opens WNDRR's Do's, Don'ts, brand notes and reference examples (`ugc_brief_defaults`, one row, seeded from the Content Creation Brief without its submission or usage-rights wording). Anyone with UGC access can save them. They only reach briefs made afterwards; editing a brief never changes them.

**Draft with AI** drafts the switched-on sections other than Do's & don'ts, from the angle, what we want, the products and the notes, with the brief's Do's & don'ts as rules. It is told not to invent claims, prices, offers or personal experiences. Its draft sits beside the brief: **Use this**, **Use all** or **Discard**; nothing changes until then, and nothing is saved until a save. If Claude fails, the text stays as it was. If the products change after a draft, the builder says the brief may need checking (**Checked** clears it).

**Copy brief** copies exactly what the preview shows (`public/ugcBrief.js` builds both): the creator's first name, what they hand over, the due date, the switched-on sections, the notes, the included brand notes and references, and the products. Never the fee, owner, address, payment, angle or what we want. Copying doesn't mark the brief as sent: **Mark as sent** does, and needs something written for this brief (the standard Do's & don'ts and products alone aren't enough).

### Send gift

One check shows the delivery address (with **Edit address**), the products with SKU, size, quantity and available stock (**Refresh**), the customer WNDRR UGC, the warehouse priority (Urgent: pick today, or No rush; a request, printed in the order's Notes), an optional card message ("Included in the warehouse instructions so the team can handwrite it."), and the parcel's weight and satchel. One press then shows each step as it happens: checking stock and creating the ApparelMagic order, then creating the Shippit order (`stop_after_am`, then the Shippit route). If the Shippit step fails, the ApparelMagic order is kept and the confirmation offers that step again (it can't place a second order). With ApparelMagic ordering switched off, the button says **Record only** and the page says plainly that nothing goes to ApparelMagic or Shippit.

## Files

| | |
|---|---|
| `db/ugc.sql` | The seven `ugc_*` tables (`ugc_brief_defaults` holds the WNDRR default guidelines). Additive and idempotent; `runMigrations` runs it on every boot, after `ONE_TIME_CHANGES_SQL`. |
| `src/lib/ugc/store.js` | All database reads and writes, with a field whitelist and validation per table. Writes only `ugc_*` tables. |
| `src/lib/ugc/gifting.js` | Preview and send, by-hand parcel fields, tracking refresh. |
| `src/lib/ugc/amOrders.js` | ApparelMagic: SKU lookup (GET) and **`createOrder`, the one ApparelMagic write**. |
| `src/lib/ugc/shippit.js` | Shippit: **`createOrder`, the one Shippit write**, plus the tracking lookup (GET). |
| `src/lib/ugc/address.js` | Australian address checks, satchel sizes, parcel weight. |
| `src/lib/ugc/brief.js` | The Claude prompt (switched-on sections only; never the Do's & don'ts) and the parser for its suggestion. |
| `src/lib/ugc/job.js` | Pure: a job's timeline, flags, next action, next date, quick filters and chase messages. The list and the job page both use it. |
| `src/lib/ugc/tracking.js` | Pure: Shippit tracking states in plain words, and which mean shipped, delivered or a problem. |
| `src/lib/ugc/sheetLink.js` | Reads a Google Sheets tab from its link for the import (CSV export, or the service account). GET only. |
| `src/lib/ugc/creatorImport.js` | Creators from a spreadsheet: reads the sheet, matches headings, splits addresses and sizes, previews, imports. |
| `src/routes/ugc.js` | `/api/ugc`, behind `requireAuth` + `requireModuleAccess('ugc')`. |
| `public/ugc.js`, `public/ugc.css` | The page. |
| `public/ugcBrief.js` | The creator-facing brief: the creator view and the copied text, from one function. Also loaded by the tests. |
| `test/ugc.test.js` | Pure tests, plus static guards on the writes. Runs in `npm test`. |
| `test/ugcSheetLink.test.js` | The Google Sheet link reader, against a fake Google. Runs in `npm test`. |
| `test/ugcImport.test.js` | Pure tests of the spreadsheet import (made-up people only). Runs in `npm test`. |
| `test/ugcJob.test.js`, `test/ugcBrief.test.js` | Pure tests of the job state and the creator-facing brief. Run in `npm test`. |
| `test/ugcDb.test.js` | Database tests. Opt-in: `UGC_TEST_DB_URL=postgres://localhost:5432/<scratch db> npm test`. |

The module changes only a handful of lines in shared files: the route mount in `server.js`, the `ugc` key in `permissions.js`, one line in `db.js`, the nav button, page section and script and stylesheet tags in `index.html`, and the `switchTab` hook and two label entries in `app.js`.

## Who can open it

`ugc` is a module key like the others (Settings › Users › Module Access). It holds creators' home addresses, so the first boot restricts it for every user who isn't an admin. This happens once, marked `ugc-module-admins-only-v1` in `app_one_time_changes`. After that, admins grant access in Settings as usual. Module access is a deny-list, so **a user added later can open UGC unless they are restricted**.

Sending a gift (placing the ApparelMagic order or creating the Shippit parcel) also needs the role **admin** or **lead**. Anyone with the module can preview a gift and record what was done by hand.

## Importing creators

UGC › Creators › **Import from a spreadsheet**. Paste a **Google Sheet link** (open the tab you want and copy the address bar), or choose a tab downloaded as CSV, or paste cells copied from Google Sheets or Excel (tab-separated). Excel files themselves aren't read.

* **Reading a link** (`src/lib/ugc/sheetLink.js`, GET only). The pasted link is never fetched as given: only its spreadsheet id and tab (`gid`) are taken, and the request goes to Google's CSV export address for that tab. A sheet shared "Anyone with the link" (Viewer) is read that way, with no Google sign-in. A private sheet is read through the copy library's service account (`GOOGLE_SERVICE_ACCOUNT_JSON`, read-only) if it is shared with that account's email. Otherwise the dialog says how to share it. The sheet is read again when **Add** is clicked; if that changes who would be added, nothing is added and the person previews again.

* **Headings.** The heading row is the first of the top five rows with a Name column and one other known column, so a title row above it is fine. It reads Name, Handle/Instagram, TikTok, Email, Mobile/Phone, Address, Address line 1/2, Suburb, State, Postcode, Country, Top size, Bottom size, Waist, Rate, Status and Notes (case and punctuation ignored). Every other column, the "UGC Hub" sheet's Genre, Avatar, Comments, Date Sent and Posted Content included, is kept in the creator's notes as `Heading: value`.
* **Cleaning.** A one-cell address is split into street, suburb, state and postcode. One without an Australian state is kept as a single line with a note to check it (gifting refuses it until it is fixed). A mobile Sheets stored as a number gets its leading 0 back. "small"/"medium"/"large" become S/M/L, and "XL, 38" in Bottom size becomes letters XL plus waist 38. A rate in a comments, notes or rate column goes to the box it belongs in: "$300/UGC video" (or per video) is the UGC video rate, and "$500/Reel" (or per post, story or TikTok) is the Reel / post rate. A plain amount in a Rate column is the UGC video rate, and in a Reel rate column the Reel rate; a Rate notes column goes to the rate notes. Anything more in a rate cell than the rate itself is kept in the notes. A name typed all in lower case is capitalised.
* **Preview first.** Every row shows Add, Skip or Can't add, with the reason and any notes. Nothing is written until **Add N creators**.
* **Never overwrites.** A row is skipped when a creator already here has the same email, Instagram or TikTok (or the same name, for a row with none of those), and when an earlier row of the same sheet is the same person. Importing a sheet twice adds no one the second time. Existing creators are never changed.
* **All or nothing.** The rows are added in one transaction. If the creators changed since the preview, nothing is added and the person previews again.
* **Status.** A Status column with Prospect, Active, Paused or Archived is used. Otherwise the status chosen on the import form (Active or Prospect) is used.
* **Privacy.** Up to 500 rows per import. Rows are never logged. Each creator's history says "imported from a spreadsheet".

## Gifting: the same as Tuesday's ambassador gifts

A UGC gift is ordered exactly the way Tuesday's Ambassador Portal orders an ambassador gift (wndrrtuesday `src/lib/ambassadors/place-gift-order.ts`, `warehouse/`, `shipping/`). The only differences are the customer and the Shippit prefix.

| | Ambassador gift (Tuesday) | UGC gift (here) |
|---|---|---|
| ApparelMagic customer | WNDRR AMBASSADORS (2417) | **WNDRR UGC (2421)**, `ORDER_CUSTOMER` in `amOrders.js`, set up with 2417's settings |
| Warehouse, currency, due | 1002, AUD (1001), the day it's ordered | the same |
| Pricing | each line at the SKU's own price, taxable, 100% order discount (WNDRR PROMO's) | the same |
| Customer PO | the name and date, `JESS LEE 15/12/26`, then ` #2` | the same (Melbourne date) |
| Notes | `URGENT: PICK TODAY` or `No rush`, then the card message | the same |
| Before the order | fresh stock check in 1002, then a search for an order with that PO | first a read of customer 2421 (must be WNDRR UGC, active, Approved), then the same |
| After the order | read back: customer, warehouse, AUD, PO, lines, prices, 100%, $0, Approved | the same |
| Shippit order | `WNDRR AMBASSADORS <AM order>`, Express, validated, Australia only | `WNDRR UGC <AM order>`, the rest the same |
| Label | the team confirms it in Shippit's New Orders and prints it | the same |

The customer, warehouse, currency and due date are constants in code, as Tuesday's are, so no server setting can change who an order is raised against. Tuesday refuses to gift anyone it has moved to UGC, so its parcel tracking (which matches Shippit updates by its own gifts' POs) doesn't pick up UGC parcels.

## Gifting: safety

- **Preview never writes.** It reads the creator's address and the brief's products, looks up each SKU's id, price and weight (GET `inventory?sku_alt=`) and its stock in warehouse 1002 (GET `sku_warehouse`), and shows the address, satchel, lines, stock and exactly what would be sent.
- **Send** only goes ahead if the fingerprint of what was reviewed still matches, so a changed address or product means reviewing again. A live order needs **Urgent: pick today** or **No rush** chosen; a handwritten card is optional. It records the parcel first (the Customer PO is unique), then:
  - the ApparelMagic order, only if `UGC_AM_ORDERS_MODE=live` and ApparelMagic is connected (WNDRR UGC's number, 2421, is in the code). Otherwise the history says to raise it by hand with that PO.
  - the Shippit order, only if `UGC_SHIPPIT_MODE=live` and the ApparelMagic order checked out. Otherwise the history says to create it by hand.
- **Placing the ApparelMagic order** (`gifting.placeAmOrder`): a read of customer 2421, which must come back as WNDRR UGC, not inactive, with credit status Approved (so a wrong number can never order under someone else, and an order can't come out Pending), then a fresh stock check, then a search of WNDRR UGC's orders for the same PO (any found: nothing new is ordered), then the parcel is **claimed** (so a double click or a second person can't order twice), then the one POST, then the read-back. Everything before the POST only reads: a problem there means nothing was ordered and the parcel can be tried again.
- **No automatic retries.** A timeout, network error or unclear answer marks the parcel **Needs attention**. After an unclear ApparelMagic answer the PO is looked up again and the parcel says what was found. An order that was created but didn't read back right is Needs attention with its number, and no Shippit order is made until a person checks it. A clear refusal (nothing created) leaves the parcel free to try again.
- **Names that can't be mixed up**: the order is under WNDRR UGC, and the Shippit invoice is `WNDRR UGC <AM order>`, never a bare number, because the WMS reads a bare number as a Shopify order. Parcels recorded before v2.6.7 keep their `UGC-<brief>-<n>` PO.
- **What isn't automated**: Shippit's "Confirm order" (the label) stays in Shippit, as for ambassadors. Nothing here books a courier, cancels, or edits an order.
- **Rules copied from Tuesday's ambassador gifts**: Australia only, Express, Shippit `validate: true` (the suburb and postcode must match), 500 g per unit when ApparelMagic has no weight, and parcels over 5 kg packed by hand.
- **Secrets**: tokens are never sent to the browser. A failed request never echoes its URL, and the address is never logged.
- `test/ugc.test.js` checks that `amOrders.js` has exactly one write verb, that `shippit.js` has exactly one POST, and that nothing else under `src/lib/ugc/` (and nothing in the UGC route) calls out.

### Before switching gifting on

None of this has been run against the real ApparelMagic or Shippit; the tests use fakes.

1. ~~ApparelMagic: the WNDRR UGC customer.~~ Done 15 Dec 2026: customer and account number 2421, with WNDRR AMBASSADORS' settings (AUD, division 1001, 100% discount, credit status Approved, active, AR 1100 and credits 2200 House, no default warehouse, terms or price group), and in `ORDER_CUSTOMER` since v2.6.9.
2. Railway: `UGC_AM_ORDERS_MODE=live`; `SHIPPIT_API_KEY` (the same Shippit account as Tuesday), `SHIPPIT_ENVIRONMENT=production` and `UGC_SHIPPIT_MODE=live`. `AM_SUBDOMAIN` / `AM_TOKEN` are already there for Planning.
3. Gift one product to a staff member and check it: in ApparelMagic the customer, PO, Notes, 100% discount, $0 and Approved; in Shippit's New Orders `WNDRR UGC <order>` with the right address.

## Claude

The brief uses the same client and settings as the copy assistant (`ANTHROPIC_API_KEY`, `COPY_AI_MODEL`, and `ANTHROPIC_WORKSPACE_ID` when set). It sends the creator's name, the creative angle, the products (name, colour, size, style code), "what we want", the notes and the brief's Do's & don'ts. **It never sends an address, email or phone number.** The prompt tells Claude to use only the facts given. Every brief says it was written by Claude, and someone reads it before it goes to the creator.

## Results

These come only from data already stored, with no Meta call. A creator's ads are:
- the ones Ad Matching gave their name as **Creator**, ignoring case and extra spaces;
- any Meta ad ID typed on their content.

Results add up `meta_ad_insights_daily` over the last 90 days. For Ad Matching to count a UGC creator's ads, their name there must match the UGC creator's name.
