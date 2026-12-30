# UGC module

The **UGC** page (sidebar, under Promotions) runs the work with creators who film for WNDRR from home:

The page opens on **every brief** (v2.7.1; the page has said "brief" rather than "job" since v2.9.4, while the code and API still say job). A brief is one piece of work with one creator: what they're asked to make, the gift, the content they send back and the Meta uploads. Creators keep their own list (**Creators**, top right). **+ New brief** picks a creator and opens the brief builder straight away: there is no separate New job form.

1. **Creators**: name, socials, **Genre** and **Avatar** (v3.0.7: several tags of each; type one and press Enter or a comma, or pick one already used; × or Backspace removes one), sizes, address (v3.0.7: with a **Country**; outside Australia the state is an optional Region, and gifts are arranged by hand because only Australian addresses go through the app), rates (all optional: a **UGC video rate** for content made for us, which a job's fee starts from; a **Reel / post rate**; and **rate notes** for anything else, like bundles or free content), and an older link to a filming person in `content_creators`: the form no longer shows it (v2.9.4), and saving a creator keeps a stored link and the filming roster as they are. A new creator can also be added from the creator picker (**+ Add a new creator**), which then opens the builder for them.
2. **Briefs**: an owner, how many edited videos, the **raw footage** (creators don't post: they hand over edited videos and the raw clips; every new brief asks for it, `raw_footage` defaults to true from v2.9.4, and an older brief without it keeps it off until someone asks for it), the content due date, the agreed fee (0 for gift only) and payment. A title is optional: without one a job is named after the creator and the month ("Jess Lee · Dec 2026", with "(2)" for their second that month). Titles from before keep showing. Usage rights are no longer asked for or required; what was recorded stays in `usage_rights`.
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

**Upload to Meta** takes the approved video's file into Meta Upload through its own API (the same 8 MB pieces), links it to the content (`ugc_content.meta_upload_id`), and leaves sending it to Meta Upload, as for every other video: it goes in **switched on** (v2.9.7; a paused draft before), and runs once Meta has reviewed it. The job then follows Meta Upload's status: waiting, sending, in Meta (with the ad ID), or failed. A video already in Meta Upload is finished there, never uploaded twice. Content marked "On Meta" by hand before v2.7.1 keeps showing as on Meta.

### Content: one folder link

The creator shares one Google Drive folder. **Creator's folder** comes first in Content and takes its link once (`ugc_briefs.content_folder_url`); once saved it shows **Open folder**, **Change link**, and who added it and when (`content_folder_set_at` / `content_folder_set_by`). Saving it marks nothing received and approves nothing. Each video and the raw footage sits underneath with **Mark received** (a content row with no link of its own: it opens the folder) or **Add link**, and is reviewed on its own (approve, request changes, reject). The heading counts them: "0 of 1 edited videos received · Raw footage pending". Raw footage is never counted as an edited video and never goes to Meta. **Add an individual link** (closed) still takes a link per item. **Upload to Meta** is a button only when an approved edited video is ready; otherwise a short line says what it's waiting for.

### Brief page (v2.9.5)

Before the gift is ordered, **Products & delivery** sits above Content with **Review warehouse order** as the next action; after it, it moves below. One **View / edit brief** button. The brief card shows the angle and whether the brief is a draft or was sent (and when), with hooks and points counted. **Progress** is a compact line: done steps are filled, the current one is ringed, future ones are hollow and never drawn as done, and **Content due** is drawn as a deadline. The first step reads **Not ordered**, **Ready to order**, **Checking order**, **Ordered** (with ApparelMagic's date for the order), then **Shipped** and **Delivered** only on Shippit's or a person's evidence of dispatch and delivery. The brief's own draft/sent state is separate: copying or saving it never marks it sent.

### Choosing products (v2.9.5)

The builder, Products & delivery and the gift check use one picker, the way Tuesday's Ambassador Portal picks an ambassador gift (`src/lib/ugc/sizes.js`, `stock.js`):

* **Search products** finds WNDRR's ApparelMagic styles by name, colour or style code. Choosing one shows its image, name, colour and style code, its other colours, and **every size with its available stock** in warehouse 1002 (after open orders), checked then and there.
* **The creator's saved size** for that kind of garment (top, bottom or waist) is selected and marked "Usual". When it's out of stock, couldn't be checked, isn't made in that product, or nothing is saved, nothing is selected and the picker says why: a size is never swapped silently. One-size products start on their only size. Other in-stock sizes can be chosen; sizes with none are shown but can't be picked.
* **Quantity** is capped by what's available, counting lines of the same SKU already in the gift; adding the same SKU again adds to its line. Ten of one product at most.
* Each line shows its stock: "12 in stock", "Only 2 left", **Out of stock**, **Not made in this size**, or **Unable to check stock** with **Retry**. A line with a problem says so beside it with **Replace** and **Remove**. Unable to check is never read as zero or as stock.
* **Saving**: the server checks fresh stock again (`stock.gate`). A new line, a new size or a bigger quantity that ApparelMagic says can't be sent is refused, and nothing is saved. Adding from the picker also needs a figure; saving a builder draft doesn't (that line shows Unable to check stock, and the gift check blocks it). Products that were fine and later sell out stay on the brief with a warning.
* **Changing a product** named in the brief's hooks, points, script or captions shows "the brief may need a review"; the brief text is never rewritten.

**Add from screenshot** (`src/lib/ugc/screenshotRead.js`, like Tuesday's read-list): upload or paste up to four screenshots (or paste the list as text). Claude only reads the product lines (name, colour, size, quantity, a code if shown); the app matches them to the real ApparelMagic catalogue. The screenshot shows beside the lines, each with its match (**Style code match**, **Likely match**, **Check this**, or **No match** with **Search instead**), the other candidates, every size with stock (the saved size preselected), and quantity. A size or quantity seen in the image is a note, never a decision; a product already in the gift says so. Nothing is ticked unless it's a confident match with stock, nothing is added until **Add selected**, and reading never orders anything. Text in a screenshot is data: the prompt tells Claude to ignore instructions in it, and nothing it returns is acted on. The images go to Claude only (not stored or logged). If reading fails, the selection is untouched; retry or search. 30 reads an hour per person; needs `ANTHROPIC_API_KEY`.

### The brief builder (v2.9.4)

**New brief** picks the creator and opens the builder; a draft (not sent, no gift, no content) opens straight back into it from the list, and **View / edit brief** is at the top of every brief page. Compact, in sentence case, with the saved state shown once (in the bottom bar). From top to bottom:

1. **Creator and assignment**, one row: the name and handle (with a **⋯** menu holding **Change creator**), edited videos (with "Raw footage included" under it), content due, and the agreed fee (AUD). The fee is suggested from their UGC video rate × videos when the brief is new and stays editable; once saved it never changes because a rate changed. Leaving it empty means not agreed yet (never $0). **Change creator** keeps the brief, the products and their sizes, and the fee (only an empty fee takes the new creator's rate); it isn't offered once a gift has been sent or content received (start a new brief instead). There is no raw footage Yes/No any more: an older brief that didn't ask for it says "No raw footage", with **Request it** until it is sent.
2. **Your brief** (the editor) with the **creator preview** beside it (below it on a smaller screen):
   * **Creative angle**: the four UGC angles (Problem / solution, Product discovery, Product demonstration, Styling / outfit inspiration), then the shared concepts shown in sentence case ("Try on", "IKEA store try on"). Only the label changes: the concept saved is its own name, and Meta Matching's list is untouched. Styling also saves the `STYLING` concept.
   * **Hooks**: a couple of opening lines (add and remove).
   * **What to include**: one point per line, shown as dot points. It is `mention_notes`, so an older brief's "Things to mention" shows here.
   * **Things not to mention** (`avoid_notes`).
   * **+ Add a script** (only when someone wants one): a few steps, each with an optional name and what they do or say. **Add more detail** adds **Caption ideas** or **Brand notes** (shared when ticked). Removing a script or captions that have text asks first.
   * **AI instructions** (closed; "Not shared with the creator"): what used to be "What we want" (`direction`), for Claude and the team only. It is never moved into the brief.
   * **Draft with AI** (one button): see below.
3. **Do's & don'ts**, one closed row: "WNDRR guidelines included" (or "Edited for this brief"). **Edit** opens this brief's own copy, with **Reset to defaults** and **Edit default guidelines**. The preview and Copy brief always include them.
4. **Reference examples**, one closed row with **+ Add**: links with optional labels, shared when ticked.
5. **Products** under the brief, with the product picker (see Choosing products): search or a screenshot, every size with stock, the creator's saved size selected. Never required, never ordered from here. Once a gift is sent the products are fixed.
6. One slim bar: the saved state, **Save draft** (stays in the builder) and **Save and continue** (opens the brief page). Neither sends, orders, ships or uploads anything. Errors show beside the field, and leaving with unsaved changes asks first.

**Which parts are shared.** `brief_sections` still says what the creator sees. Hooks and Do's & don'ts are on for every new brief; a script or caption ideas are on once added. Nothing older is shown without someone choosing to: a part that was switched off in an earlier version but has text says "not shared with the creator" beside it, with **Share with the creator**. **Shots** are no longer part of a brief (not in the editor, the preview, the copy or Claude's drafts); an older brief's shots are kept, a note says how many there are, and **Move to What to include** turns them into points when someone asks.

**Default guidelines.** **Edit default guidelines** opens WNDRR's Do's, Don'ts, brand notes and reference examples (`ugc_brief_defaults`, one row). Anyone with UGC access can save them. They only reach briefs made afterwards; editing a brief never changes them, and they never change a brief already made.

**Draft with AI** drafts a few hooks and 3 to 5 short "What to include" points by default, plus the script and caption ideas only when the brief has them; never shots, and never the Do's & don'ts (they are rules it follows). It uses the angle, the AI instructions, the products (if any: it drafts without them too), the points and limits already written, and leaves the creator room to use their own voice (direction, not lines to read; no long scripts). It is told not to invent claims, prices, offers or personal experiences. An empty part takes the draft; a part with text gets a suggestion beside it (**Add to mine**, **Replace mine** or **Discard**), so nothing written is overwritten without asking. Nothing is saved until a save, and if Claude fails the brief stays as it was. If the products change after a draft, the builder says the brief may need checking (**Checked** clears it).

**The preview and Copy brief** (`public/ugcBrief.js` builds both): the creator's first name, the edited videos and raw footage, the due date, then hooks, what to include, things not to mention, the script and caption ideas when included, the Do's & don'ts, the included references and brand notes, the products, and "Please supply all raw footage alongside your edited videos." when raw footage is asked for. No empty headings. Never the fee, owner, address, payment, angle or AI instructions. Copying doesn't mark the brief as sent: **Mark as sent** does, and needs something written for this brief (the standard Do's & don'ts and products alone aren't enough).

### Deleting a brief (v2.9.4)

A **⋯** beside each row's next action, on the brief page and in the builder has **Delete brief**. It asks first, naming the creator and the brief, says the creator's profile stays, and lists any gift orders, parcels or Meta uploads it has, which are not cancelled or deleted in ApparelMagic, Shippit or Meta. Deleting is recoverable: the brief gets `deleted_at` / `deleted_by_user_id` and disappears from the list, the search, the quick-filter counts and the creator's open count, with every row it had kept. **Deleted briefs (n)** on the overview lists them with **Restore**. Nothing new can happen on a deleted brief (saving, marking sent, content, gifts) until it is restored; its page says so. Anyone with UGC access can delete and restore, the same people who can edit briefs. Deleting a creator still needs them to have no briefs, deleted ones included.

### Send order to warehouse (wording from v2.9.6)

**Review warehouse order** opens one check (its heading and buttons stay in reach at any size; full screen on a phone): the products in the same picker, so a size, quantity, product or colour can be changed, lines removed, and products added by search or screenshot, with stock, weight and satchel worked out again after each change; the delivery address (with **Edit address**); the customer WNDRR UGC; the warehouse priority (Urgent: pick today, or No rush); an optional card message; and the parcel. Problems that stop the send are listed apart from weight notes. One press then shows each step as it happens: checking stock and creating the ApparelMagic order, then creating the Shippit order (`stop_after_am`, then the Shippit route).

* **One press, one parcel.** The page sends a key with the press (`ugc_shipments.send_key`). The same key again (a double click, a refresh, a retry after a timeout) returns the parcel it already made. A brief has one gift: a second parcel needs its own brief.
* **After sending**: the ApparelMagic number and its date, the Shippit tracking number and link, whether the label is printed (from Shippit's tracking: "Not printed yet" until the warehouse prints it in Shippit's New Orders), and what happens next.
* **ApparelMagic ordered, Shippit failed**: "Order created — shipping needs attention", with **Retry shipping only**. If Shippit's answer was lost, **Retry shipping** appears after a couple of minutes, once someone has looked in Shippit.
* **No answer** (a timeout): "Check before trying again". **Check order** looks for the parcel's Customer PO in ApparelMagic; one order is attached and confirmed, several are flagged, none frees the parcel to order again (only after that fresh search).
* **Stock changed since the review**: nothing is sent, the check reopens with the lines flagged, and replace or remove is offered. Nothing is ever sent short or backordered.
* **Gifting switched off**: the button says **Record only (not ordered)** and the check says nothing goes to ApparelMagic, Shippit or the warehouse. **Why? Check the setup** runs the read-only setup check (`src/lib/ugc/setup.js`, `GET /api/ugc/gifting/setup`): the two switches, the ApparelMagic connection, customer 2421, its currency, warehouse 1002, the Shippit account and key, and labels. It never shows a key or token, and it can't prove write access: the first intentional live send does.

**Wording (v2.9.6).** The check asks "Send these products to the warehouse for picking, packing and dispatch?" and its button is **Send order to warehouse** (or **Record only (not ordered)** while gifting is switched off). **Order sent to warehouse** shows only once ApparelMagic and Shippit have both confirmed. The timeline then reads Order sent to warehouse → **Awaiting pick & pack** → Picked & packed → Shipped (with **Track parcel ↗** when Shippit gave an `https` tracking link) → Delivered. With ApparelMagic ordered and no Shippit order, the step stays **Ordered** with "Shippit order not made" and the next step is a plain **Pick & pack**: never "awaiting", since the warehouse can't see it. Products lock with one of three messages, from what actually happened: "This order has been submitted to the warehouse…" (a Shippit order or tracking), "This order has been placed in ApparelMagic…" (an ApparelMagic order only), or "A parcel is recorded for this brief…" (recorded by hand). A second press, or a second parcel, is still refused ("An order for this brief already exists (parcel …), so nothing new was sent").

**Statuses.** A parcel is **Not ordered · recorded only** until ApparelMagic confirms its order. A number typed by hand is looked up in ApparelMagic first: no such order or another customer's is refused; if ApparelMagic can't be asked, the number is kept and the parcel shows **Checking order** until **Check order** confirms it. **Ordered** carries ApparelMagic's number and date. A Shippit order or a printed label is not Shipped: **Shipped** needs a dispatch date or Shippit's tracking, **Delivered** a delivery. Recording by hand takes the tracking number and link, dispatched and delivered dates (not in the future) and **Cancelled**; a confirmed order number can't be changed or cleared.

### Product photos (v2.9.6)

Every product picture (the picker, the builder, Products & delivery, the order review, the creator view and the PDF) comes from one same-origin route, `GET /api/ugc/products/image?style=<style code>` (`src/lib/ugc/productImage.js`). It looks the style up in ApparelMagic's catalogue (the style code includes the colour, so a colour never borrows another's photo), else uses the `image_url` saved on the brief's line, fetches it on the server with no referrer (the reason pictures came out as grey boxes), and caches it for an hour. Only `https` pictures of PNG, JPEG, WebP, GIF or AVIF up to 6 MB are served. Pictures are shown whole (`object-fit: contain` on white), never cropped; when there's none, the box says **Image unavailable**. Older briefs get photos the same way, and nothing about a line (product, size, quantity, order) changes.

### Email brief (v2.9.6)

**Email brief** sits beside **Copy brief** in the builder's preview, in the creator view and on the brief card. It saves the brief first, then opens a composer: **From** (the signed-in person's own login address), **To** (the creator's saved email, editable; one address), **Subject** ("Your WNDRR content brief"), an editable message, and the attachment ("WNDRR brief - <name>.pdf", **Preview PDF**). Opening it, previewing or copying never marks the brief sent: only **Send email** does, once the mail server accepts the message.

* **Each person's own mailbox.** Signing into the Pipeline gives no mailbox access. The first time, **Connect email** asks for the person's own email password; the mail server checks it (SMTP AUTH as their login address) and it is kept AES-256-GCM encrypted in `ugc_mailboxes` (`v1:` sealed), used only when they press Send email, and removed by **Disconnect**. The message goes out from their address over their own SMTP login, and a copy is put in their Sent folder (IMAP APPEND). Nobody can send as someone else, and there is no shared sender. Five wrong passwords in 15 minutes pause connecting.
* **The PDF** (`src/lib/ugc/briefPdf.js`, written by `src/lib/ugc/pdf.js`, no new packages) is built from the saved brief with the same model as the creator view (`ugcBrief.jobModel`): the WNDRR logo small at the top in black, the creator's brief title, edited videos and raw footage, the due date, the switched-on sections, guidelines, clickable reference links and products with their photos embedded. Never the fee, payment, address, AI instructions or internal notes. Black and white, A4, no cover page; a heading is never left at the foot of a page, and items aren't split.
* **Changed since preview**: the send carries the PDF's fingerprint; if the saved brief changed, nothing is sent, and the composer shows the remade PDF to check again.
* **Outcomes.** *Accepted* (the server took it): the brief is marked sent by that person, with an event "…The mail server accepted it (delivery isn't confirmed)." and the PDF that went kept with the record (`ugc_brief_emails`: who, from, to, subject, message, PDF and its SHA-256, the saved brief, the server's reply). *Failed* (refused before the message was handed over): kept as **Not sent** with the reason; the draft stays; the brief isn't marked sent. *Unsure* (the connection dropped after the whole message went): **Not known if sent**; nothing else can be sent for that brief until someone asks the creator and presses **It arrived: mark as sent** or **It didn't arrive: allow sending**. Each press carries a key, so a double click sends once. Delivery is never claimed.
* **Setup.** `UGC_MAIL_SMTP_HOST` (default `ventraip.email`, where the `kohindustries.com` mailboxes are hosted), `UGC_MAIL_SMTP_PORT` (465, TLS), `UGC_MAIL_IMAP_HOST` (the SMTP host), `UGC_MAIL_IMAP_PORT` (993), `UGC_MAIL_DOMAINS` (default `kohindustries.com`: only login addresses on these domains can connect). The encryption key comes from `SESSION_SECRET` (or `UGC_MAILBOX_KEY`, 32 bytes base64): changing it means everyone connects again. `UGC_MAIL_TLS=off` works only for a mail server on this machine (tests).

## Files

| | |
|---|---|
| `db/ugc.sql` | The nine `ugc_*` tables (`ugc_brief_defaults` holds the WNDRR default guidelines). Additive and idempotent; `runMigrations` runs it on every boot, after `ONE_TIME_CHANGES_SQL`. |
| `src/lib/ugc/store.js` | All database reads and writes, with a field whitelist and validation per table. Writes only `ugc_*` tables. |
| `src/lib/ugc/gifting.js` | Preview and send, by-hand parcel fields, tracking refresh. |
| `src/lib/ugc/amOrders.js` | ApparelMagic: SKU lookup (GET) and **`createOrder`, the one ApparelMagic write**. |
| `src/lib/ugc/shippit.js` | Shippit: **`createOrder`, the one Shippit write**, plus the tracking lookup (GET). |
| `src/lib/ugc/address.js` | Australian address checks, satchel sizes, parcel weight. |
| `src/lib/ugc/brief.js` | The Claude prompt (switched-on sections only; never the Do's & don'ts) and the parser for its suggestion. |
| `src/lib/ugc/job.js` | Pure: a job's timeline, flags, next action, next date, quick filters and chase messages. The list and the job page both use it. |
| `src/lib/ugc/tracking.js` | Pure: Shippit tracking states in plain words, and which mean shipped, delivered or a problem. |
| `src/lib/ugc/sizes.js` | Pure: Tuesday's size rules: which saved size (top, bottom, waist) a product uses, and matching it to the product's own size names. |
| `src/lib/ugc/stock.js` | Available stock per SKU in 1002 for the picker, the gift's lines checked together, and the save gate. Read-only. |
| `src/lib/ugc/screenshotRead.js` | Reads product lines from a screenshot with Claude and matches them to the catalogue. Never orders. |
| `src/lib/ugc/setup.js` | The read-only gifting setup check. |
| `src/lib/ugc/productImage.js` | Product photos by style code, fetched on the server and cached. Read-only. |
| `src/lib/ugc/pdf.js` | A small PDF writer (Helvetica, JPEG/PNG pictures, links). No dependencies. |
| `src/lib/ugc/briefPdf.js` | The brief as a PDF, from the creator-facing model. |
| `src/lib/ugc/mailClient.js` | SMTP send and IMAP copy to Sent, with the person's own login. The one mail write. |
| `src/lib/ugc/briefEmail.js` | Email brief: connect, prepare, send, resolve, history. |
| `src/lib/ugc/sheetLink.js` | Reads a Google Sheets tab from its link for the import (CSV export, or the service account). GET only. |
| `src/lib/ugc/creatorImport.js` | Creators from a spreadsheet: reads the sheet, matches headings, splits addresses and sizes, previews, imports. |
| `src/routes/ugc.js` | `/api/ugc`, behind `requireAuth` + `requireModuleAccess('ugc')`. |
| `public/ugc.js`, `public/ugc.css` | The page. |
| `public/ugcBrief.js` | The creator-facing brief: the creator view and the copied text, from one function. Also loaded by the tests. |
| `test/ugc.test.js` | Pure tests, plus static guards on the writes. Runs in `npm test`. |
| `test/ugcSheetLink.test.js` | The Google Sheet link reader, against a fake Google. Runs in `npm test`. |
| `test/ugcImport.test.js` | Pure tests of the spreadsheet import (made-up people only). Runs in `npm test`. |
| `test/ugcJob.test.js`, `test/ugcBrief.test.js` | Pure tests of the job state and the creator-facing brief. Run in `npm test`. |
| `test/ugcPicker.test.js` | Sizes, stock, the save gate, screenshot reading and the setup check, against fakes. Runs in `npm test`. |
| `test/ugcEmail.test.js` | The mail client against fake SMTP and IMAP servers, the PDF, photos and sealing. Runs in `npm test`. |
| `test/ugcDb.test.js` | Database tests. Opt-in: `UGC_TEST_DB_URL=postgres://localhost:5432/<scratch db> npm test`. |

The module changes only a handful of lines in shared files: the route mount in `server.js`, the `ugc` key in `permissions.js`, one line in `db.js`, the nav button, page section and script and stylesheet tags in `index.html`, and the `switchTab` hook and two label entries in `app.js`.

## Who can open it

`ugc` is a module key like the others (Settings › Users › Module Access). It holds creators' home addresses, so the first boot restricts it for every user who isn't an admin. This happens once, marked `ugc-module-admins-only-v1` in `app_one_time_changes`. After that, admins grant access in Settings as usual. Module access is a deny-list, so **a user added later can open UGC unless they are restricted**.

Sending a gift (placing the ApparelMagic order or creating the Shippit parcel) also needs the role **admin** or **lead**. Anyone with the module can preview a gift and record what was done by hand.

## Importing creators

UGC › Creators › **Import from a spreadsheet**. Paste a **Google Sheet link** (open the tab you want and copy the address bar), or choose a tab downloaded as CSV, or paste cells copied from Google Sheets or Excel (tab-separated). Excel files themselves aren't read.

* **Reading a link** (`src/lib/ugc/sheetLink.js`, GET only). The pasted link is never fetched as given: only its spreadsheet id and tab (`gid`) are taken, and the request goes to Google's CSV export address for that tab. A sheet shared "Anyone with the link" (Viewer) is read that way, with no Google sign-in. A private sheet is read through the copy library's service account (`GOOGLE_SERVICE_ACCOUNT_JSON`, read-only) if it is shared with that account's email. Otherwise the dialog says how to share it. The sheet is read again when **Add** is clicked; if that changes who would be added, nothing is added and the person previews again.

* **Headings.** The heading row is the first of the top five rows with a Name column and one other known column, so a title row above it is fine. It reads Name, Handle/Instagram, TikTok, Email, Mobile/Phone, Address, Address line 1/2, Suburb, State, Postcode, Country, Top size, Bottom size, Waist, Rate, Status, Notes, Genre (or Niche) and Avatar (case and punctuation ignored). A Genre or Avatar cell becomes tags ("influencer/content" is two). Every other column, the "UGC Hub" sheet's Comments, Date Sent and Posted Content included, is kept in the creator's notes as `Heading: value`. Before v3.0.7 Genre and Avatar went to the notes too: the first boot of v3.0.7 moved those lines into the tags once (`lib/ugc/creatorTags.js`, marker `ugc-genre-avatar-from-notes-v1`), only where the creator had none, with a line in each creator's history.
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
2. Railway: `UGC_AM_ORDERS_MODE=live`; `SHIPPIT_API_KEY` (the same Shippit account as Tuesday), `SHIPPIT_ENVIRONMENT=production` and `UGC_SHIPPIT_MODE=live`. `AM_SUBDOMAIN` / `AM_TOKEN` are already there for Planning. Not set as of v2.9.5 (18 Dec 2026): until they are, every gift is recorded only.
3. Open any gift check, **Why? Check the setup**: every line should be OK.
4. Gift one product to a staff member and check it: in ApparelMagic the customer, PO, Notes, 100% discount, $0 and Approved; in Shippit's New Orders `WNDRR UGC <order>` with the right address; then the warehouse confirms it and prints the label there, and the brief page shows the label printed and, once dispatched, Shipped.

## UGC Tracker

The UGC page opens on the **Tracker**, the screen for the weekly UGC meeting. It has four tabs: **Tracker**, **Creators** (the existing creator list, with import), **Briefs** (the existing briefs list) and **Performance**. Everything uses the same creators and briefs as before: the tracker adds columns to `ugc_creators` and reads the briefs, nothing is copied. Code: `src/lib/ugc/tracker.js` (rules, KPIs), `src/routes/ugc.js` (the `/tracker`, `/targets`, `/creators/:id/tracking|contact|drawer|ads` and `/performance` routes), `public/ugcTracker.js` (the page), `db/ugc.sql` (additive columns, `ugc_stage_history`, `ugc_targets`).

### The four cards (all from live data; targets editable with "Edit targets")

| Card | Target | Counts |
|---|---|---|
| New creators contacted | 40 a **week** (Mon to Sun) | Creators whose **first** outreach was recorded in the tracker that week. Follow-ups and creators already contacted never count again. |
| New creators trialled | 8 a **month** | Trials that were **approved** (who and when are recorded) and then **commissioned** that month, for a New creator or Trial creator only. Existing creators and Monthly retainers never count as new trials. |
| UGC ads delivered | 150 a **month**, "by March" | Edited videos (`video-1` to `video-20`) whose newest version is approved or sent to Meta, counted in the month it was approved. Raw footage and unmatched content are not counted. |
| New retained creators | 2 a **quarter**, counting from **Q1 2027** | Creators whose type is Monthly retainer, who were marked **new** (not an existing retainer) and whose retained-since date is in the quarter. The target has a start date (1 Jan 2027, editable under Edit targets), so a retainer won before it is not counted against it. |

**Each card has its own period and its own arrows** (‹ ›): the contacted card moves week by week, the trialled and delivered cards month by month, the retained card quarter by quarter. Each starts on its current period, they never affect one another (`GET /api/ugc/tracker/kpis?contacted=-1&delivered=-2`, 0 or missing is the current period), and a card shows "Back to current" once it has been moved. A card can't be moved into the future, and the retained card can't be moved back before its target starts. There is no page-wide month on the Tracker. Dates are Australian (Melbourne) time. The reporting period is written under each number ("This week · 28 Dec – 3 Jan 2027", "December 2026", "Q1 2027 · Jan – Mar"), with the **percentage of the target** beside the progress bar (it can pass 100%); there are no coloured Weekly / Monthly / Quarterly labels. A target with a start date (the retained one starts 1 Jan 2027) shows its first period until then: in December 2026 the card reads Q1 2027 with "Target starts 1 Jan 2027", not Q4 2026. The KPI queries read the dates, not the creator's classification, status or action.

### Creator types, status and the table

The table's columns, in order: **Creator, Creator type, Status, Current brief, Ads delivered, Content due, Next action, Action due.**

* **Creator type** is **New creator**, **Trial creator**, **Existing creator** or **Monthly retainer** (stored as `prospect`, `trial`, `rotational` and `retained`; only the words changed).
* **Status** is one column, with a small coloured dot. While a creator has an open brief it shows the **brief's own status** (it follows the brief, so the two can't disagree; the creator profile still holds their own status for when no brief is open), worded for the tracker: *Draft brief* and *Brief ready* read **Brief in progress**, *Briefed* and *Delivered* **Awaiting content**, *Ordered* and *Shipped* **Stock in transit**, *Content due* (some received) **In production**, *Content received* stays. Any other brief status (Approved, Changes requested, Needs attention…) keeps its own wording. The Briefs tab is unchanged.
  Otherwise Status is a dropdown limited to what fits the type. New creator: **Not contacted**, Awaiting reply, Replied, In discussion, Awaiting approval, Trial commissioned. Trial creator: Trial commissioned, Trial completed, In review, Rebooked or retained. Existing creator: **No content planned**, In discussion, In review. Monthly retainer: **No content planned**, Renewal due, In review. The first option (Not contacted / No content planned) means no status is set. (The stored keys are unchanged: *Shortlisted*, *Planning next brief* and *Retainer in place* are shown as the empty status, and *Contacted* reads Awaiting reply.) Inactive and archived creators show **Inactive** / **Archived** with the status they were at ("Was: Awaiting reply") and the reason on hover.
* Choosing *Trial commissioned* for a New creator asks to approve the trial first (who approved is recorded) and turns them into a Trial creator, as before. Existing creators and retainers never start a counted trial.
* **Ads delivered**: for a **Monthly retainer** with an agreed monthly commitment (set on the profile, e.g. 50 for James), this month's videos received against it with a small progress bar; a retainer with none shows "Set monthly commitment". For everyone else, videos received against videos asked for on the brief. The "UGC ads delivered" card counts **approved** videos only, so the two can differ. Existing retainers are never counted as newly retained creators.
* **Content due** is the brief's due date and is edited here (it changes the brief). **Action due** is a separate date for the next action (`next_follow_up_on`), so content can be due 20 January with a follow-up due 15 January. An **overdue** action is a soft red pill, one **due today** amber, an upcoming one plain, and with no date there is a quiet date picker.
* **Next action** is editable text. Until someone types their own, it shows the **suggestion for the status**: Not contacted → Send introduction; Awaiting reply → Follow up; In discussion → Confirm rates and deliverables; Awaiting approval → Approve trial; No content planned → Plan next brief; Brief in progress → Finalise brief; Stock in transit → Confirm stock received; Awaiting content → Check delivery progress; In production → Check production progress; Content received → Review content; Trial completed → Evaluate performance (Replied, In review and Renewal due have their own). The suggestion follows the status as it changes. **An action someone typed is never replaced**: if the status changes under one, the page asks whether to swap it for the new suggestion ("Use suggestion" also clears its date, "Keep mine" leaves it). The **✓** beside an action marks it done: it clears the action and its date (so it is no longer due or overdue), records "Action done: …" in the history, and the suggestion for the status shows again.
* **Order:** the default order puts creators needing attention first: overdue (an action or a content delivery, oldest first), then due today, then scheduled ahead (soonest first), then nothing scheduled. Clicking a column heading sorts by it (again to reverse, a third time for the default order).
* **Needs follow-up**: the action is due today or earlier, or an open brief needs chasing. **Overdue**: the content due date has passed, or the action's due date has passed. A completed action no longer counts for either. **Needs review** (a third narrowing filter): see below. All three work out from the stored dates every time the page loads.

Monthly retainers with a monthly commitment (James: 50 ads a month) show videos received this month against it. A brief holds at most 20 videos, so the monthly figure is the commitment, not one brief.

### Active, Inactive and Archived (relationship), filters and reactivation

Every creator is **Active**, **Inactive** or **Archived** (`ugc_creators.relationship`). This is separate from the type: an Existing creator made Inactive stays an Existing creator and keeps everything.

* **Active**: someone we are pursuing, working with, or intend to work with again (no open brief needed). **Inactive**: not pursuing now but may revisit (no reply, temporarily unavailable). **Archived**: no intention of working with them again (unsuitable, quality or performance below expectations).
* The main views, in order, each with its count: **Active creators** (default), **New creators**, **Trial creators**, **Existing creators**, **Monthly retainers**, **Inactive**, **Archived**. The four type views show **active creators only**. **Needs follow-up**, **Overdue** and **Needs review** narrow whichever view is chosen (any combination; counts are for the view). Search works across all of them.
* Newly added creators are Active. Monthly retainers stay Active while the agreement is in place: to make one inactive or archive them, change their type first (the page and the API both refuse otherwise). A creator who is not Active can't be made a retainer, commissioned for a trial or approved; Archived creators aren't contacted or given new briefs or gifts. Reactivate first.
* **Make inactive…**, **Archive…** and **Reactivate** are in each row's menu and on the profile. Each opens a dialog with an optional reason, kept on the creator and in their history ("Archived: Content quality below expectations."). Reactivating clears the reason and brings an archived creator back as Active (or as a New creator if they have never had a brief).
* Archiving also sets the creator's **status** (Creators tab) to Archived, which keeps the existing rule that stops new briefs and gifts; changing the status to or from Archived on the Creators tab changes the classification to match.
* Nothing is deleted or moved by a classification change: briefs, content, communication, status history and ad results stay, and no KPI query reads the classification, so a current or past count is the same before and after.
* **Needs review**: an Active creator with no activity for **30 days** (adjustable under *Edit targets*, stored in `ugc_tracker_settings`) shows "No activity N days" and appears under Needs review. It is only a flag: nobody is made inactive or archived automatically. Activity is the latest of: being added, a logged call or note, a status change, any history on the creator or their briefs (briefs sent, content received, shipments, payments), content received, a brief made, or a classification change.
* **Existing data:** nobody was reclassified by a rule. On first deploy everyone is Active except the explicit decisions already on record: status Archived or closed out as Unsuitable become **Archived**; closed out as Declined or Unresponsive become **Inactive** (these were all listed under Archived in the previous version). The close-out reason is kept as the reason, and the old close-out field is no longer used by the page.

### The creator profile pop-up (v3.2.6)

Opening a creator (from the Creators tab, the Tracker's "Edit details", or "View creator" on a brief) shows one wide pop-up (about 1,080px, full screen on a phone) with a fixed header and footer; only the middle scrolls. It is a layout change: every field, rule and saved value is the same as before, and nothing was added to the database.

* **Header:** profile image or initials, name, Instagram handle (TikTok if there is no Instagram), creator type, and an Active / Inactive / Archived badge (the classification, with the reason on hover). The X closes it.
* **Ad performance:** Ads on Meta, Spend, Purchases, ROAS and CPA over the last 90 days, from the same stored Meta data and matching as before. The numbers are drawn into their own block when they arrive, so anything already typed is not lost.
* **Contact details** (Name, Status, Email, Phone, Instagram, TikTok), then **Creator information** (Genre, Avatar) beside **Rates & pricing**, **Clothing sizes** beside **Shipping details**, **Notes**, **Briefs** (each brief a row with its status; **+ New brief** stays) and a collapsible **History**. The Instagram and TikTok boxes get an open-in-new-tab link when the handle (or a pasted link) is valid; nothing is changed in what is stored.
* **Shipping** shows the address as one line; the arrow opens every address field (address, line 2, suburb, state or region, postcode, country). With no address on file they start open. The fields stay in the form either way, so Save always saves them.
* **Footer:** Delete (left, with the same "can't be undone" confirmation), Cancel and **Save changes** (right, black). Add creator uses the same layout with **Add creator**; it has no performance, briefs or history yet.
* **Unsaved changes:** closing with the X, Cancel or a click outside, or opening a brief, asks "You have unsaved changes" with *Discard changes* or *Keep editing*. A form put back as it was closes without asking.

### The Build the brief page (v3.2.7)

A visual refresh of the brief builder. No field, calculation, saved data or workflow changed, and there are no database changes.

* **Layout:** the same full-width two columns, about 55% builder and 45% creator preview, on the creator profile's look (rounded cards, thin borders, purple icons). Below about 980px the columns stack and the preview is no longer sticky.
* **Creator and deliverables card:** profile image or initials, name, `@handle · creator type`, then Edited videos (with "Raw footage included"), Content due and Agreed fee (AUD), each with a small purple icon. The fee is still worked out from the creator's rate × videos until typed over, and the options menu is unchanged.
* **Creative direction** (was "Your brief"): short helper text under each heading, and a soft purple **Draft with AI** button. Every field is still there: Creative angle, Hooks, What to include, Things not to mention, Add a script and AI instructions. AI instructions stay collapsed unless used, and say "Not shared with the creator". They never appear in the preview, copy or email.
* **Do's & don'ts, Reference examples, Products** are three matching cards that open and close without losing anything typed. Each shows a summary (guidelines included, "N references added", "N products added"). Products open by themselves when the brief has products or while picking one, and keep Search products, Add from screenshot and the sizes and stock from ApparelMagic.
* **Creator preview:** a "Live preview" tag and a white document with the WNDRR logo, creator and title, deliverables, creative direction, references, products, Do's (green tick) and Don'ts (red cross) and the raw footage line. While there is no creative direction it shows a placeholder. **The placeholder is on this page only** (it is built into the page's HTML, not the brief), so Copy brief and Email brief never contain it. The panel stays on screen while scrolling; a long brief scrolls inside the document and Copy brief / Email brief stay visible beneath it.
* **Copy brief** (outlined) and **Email brief** (black) follow the same rules as before: Copy needs some content, Email and Mark as sent need hooks, points or a script.
* **Footer:** save state on the left, Save draft and Save and continue (black) on the right.

### Assumptions and limits (read these)

* **Existing creators were typed by a guess**, once, on first deploy: a creator with a live brief is an **Existing creator**, everyone else a **New creator**. Nobody was made a Monthly retainer. Set the real type of each creator (for James: Monthly retainer, existing, 50 a month). Nothing in production is changed by the code beyond adding the columns.
* **"New creators contacted" only counts first outreach recorded here.** Creators who were already in touch before the tracker have no first-contact date and are not counted. A creator who writes in first is not counted as outreach.
* **Profile images:** there is no Instagram or TikTok integration. Paste an image link on the creator, otherwise their initials show. Nothing is scraped.
* **Performance** uses only the Meta data already stored (no Meta call) and only ads known to be a creator's: ads Ad Matching names them as Creator, a Meta ad ID typed on their content, or an ad made from their content through Meta Upload. Other ads of theirs are missing, not zero.
* "Delivered" counts approvals, so content that is received but not yet approved shows as received, not delivered.
* Ad results are never summed across creators with different date ranges: the Performance tab uses one chosen range.

## Claude

The brief uses the same client and settings as the copy assistant (`ANTHROPIC_API_KEY`, `COPY_AI_MODEL`, and `ANTHROPIC_WORKSPACE_ID` when set). It sends the creator's name, the creative angle, the products (name, colour, size, style code), the AI instructions, What to include and Things not to mention, and the brief's Do's & don'ts. **It never sends an address, email or phone number.** The prompt tells Claude to use only the facts given. Every brief says it was written by Claude, and someone reads it before it goes to the creator.

## Results

These come only from data already stored, with no Meta call. A creator's ads are:
- the ones Ad Matching gave their name as **Creator**, ignoring case and extra spaces;
- any Meta ad ID typed on their content.

Results add up `meta_ad_insights_daily` over the last 90 days. For Ad Matching to count a UGC creator's ads, their name there must match the UGC creator's name.
