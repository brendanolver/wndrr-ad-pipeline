# UGC module

The **UGC** page (sidebar, under Promotions) runs the work with creators who film for WNDRR from home:

The page opens on **every brief** (v2.7.1; the page has said "brief" rather than "job" since v2.9.4, while the code and API still say job). A brief is one piece of work with one creator: what they're asked to make, the gift, the content they send back and the Meta uploads. Creators keep their own list (**Creators**, top right). **+ New brief** picks a creator and opens the brief builder straight away: there is no separate New job form.

1. **Creators**: name, socials, **Genre** and **Avatar** (v3.0.7: several tags of each; type one and press Enter or a comma, or pick one already used; × or Backspace removes one), sizes, address (v3.0.7: with a **Country**; outside Australia the state is an optional Region, and gifts are arranged by hand because only Australian addresses go through the app), rates (all optional: a **UGC video rate** for content made for us, which a job's fee starts from; a **Reel / post rate**; and **rate notes** for anything else, like bundles or free content), and an older link to a filming person in `content_creators`: the form no longer shows it (v2.9.4), and saving a creator keeps a stored link and the filming roster as they are. A new creator can also be added from the creator picker (**+ Add a new creator**), which then opens the builder for them.
2. **Briefs**: an owner, how many edited videos, the **raw footage** (creators don't post: they hand over edited videos and the raw clips; every new brief asks for it, `raw_footage` defaults to true from v2.9.4, and an older brief without it keeps it off until someone asks for it), the content due date, the agreed fee (0 for gift only) and payment. A title is optional: without one a job is named after the creator and the month ("Jess Lee · Dec 2026", with "(2)" for their second that month). Titles from before keep showing. Usage rights are no longer asked for or required; what was recorded stays in `usage_rights`.
3. **The brief**: see "The brief builder" below.
4. **Gifting**: one check, then one submission: an ApparelMagic order under WNDRR UGC and a Shippit order in New Orders, where the warehouse confirms it and prints the label. With the live switches off, the parcel is only recorded and raised by hand.
5. **Content**: each deliverable (Video 1…N, Raw footage) with its versions. Approve, request changes (with feedback), reject (with a reason), replace a link that doesn't open, and upload approved videos to Meta Upload.
6. **Results**: each creator's spend, purchases, ROAS and cost per purchase over 90 days, from the stored Meta data.

A job's status (Draft → Brief sent → Gifting → Filming → Content received → Approved → Complete, or Cancelled) still moves forward on its own as before, except that nothing completes a job automatically any more: **Mark complete** does, once everything is approved and on Meta. What the page shows (progress, flags, next action) is worked out from the job's own rows each time, in `src/lib/ugc/job.js`.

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

### Choosing products (v3.3.5)

The builder, Products & delivery and the gift check use one picker, which works the way staff order on Tuesday's Shop stock tab (wndrrtuesday `src/lib/staff-shop.ts`; here `src/lib/ugc/catalogue.js`, `sizes.js`, `stock.js`). **Choosing a product never orders it.**

* **Search products** finds styles by name, colour, style code, SKU, category or collection, and stays open while products are added. **Each colour is its own card**, with a button per size showing its stock. **Clicking a size adds one** straight away (again for another, ten of one product at most); there is no second step. The creator's saved size for that kind of garment (top, bottom or waist) is marked **Usual**, and is never swapped for another.
* **All collections** is a searchable list of ApparelMagic's own collections, **newest first**: by the newest launch date of a collection's products, used only when at least half of them have one. A season with no dates yet (`2027 AW2 - …`) takes its place by season and is shown without a date; undated ranges follow A to Z, archives last. The five newest are also one-click buttons.
* **Nothing is loaded until something is searched or a collection is chosen**, then 24 at a time (**Show more**). Cards come from the catalogue and stock crawl the app already keeps, so browsing asks ApparelMagic nothing, and the picker says when that stock was read. A product put on a brief is then checked live.
* **The selected list** has each product's size and quantity to change in place, and × to remove. Changing a line to a size already on the brief makes the two one line.
* **Saving** (`stock.gate`): only a size ApparelMagic doesn't have at all is refused. No stock, or no answer from ApparelMagic, never stops a brief being saved, and a save waits at most a few seconds for a stock figure.
* **Quick clicks**: on the brief page changes go to the server one after another and still go through if someone moves on; the builder waits for them before it opens. Anything changed in the builder while a save is running stays on the page as unsaved (or is saved too, when the page is about to move on).
* **Changing a product** named in the brief's hooks, points, script or captions shows "the brief may need a review"; the brief text is never rewritten.

**Add from screenshot** (`src/lib/ugc/screenshotRead.js`, like Tuesday's read-list): upload or paste up to four screenshots (or paste the list as text). Claude only reads the product lines (name, colour, size, quantity, a code if shown); the app matches them to the real ApparelMagic catalogue. The screenshot shows beside the lines, each with its match (**Style code match**, **Likely match**, **Check this**, or **No match** with **Search instead**), the other candidates, and the same size buttons, with the size in the screenshot marked **Asked for**. A person clicks the size, or adds every confident match at once (the usual size where one is saved, otherwise the size asked for). Reading adds nothing and never orders anything. Text in a screenshot is data: the prompt tells Claude to ignore instructions in it, and nothing it returns is acted on. The images go to Claude only (not stored or logged). If reading fails, the selection is untouched; retry or search. 30 reads an hour per person; needs `ANTHROPIC_API_KEY`.

### Awaiting stock (v3.3.5)

A brief can be planned, written and emailed before a drop lands (`src/lib/ugc/awaiting.js`). A product without enough stock in warehouse 1002 shows an amber **Awaiting Stock** badge and "Can't be picked until stock arrives." on the brief, and **Awaiting stock** in the Briefs list and the Tracker, with **Check stock** as the next action instead of the warehouse. The creator's brief and PDF list the product as normal and never mention stock.

* **It is looked at again on its own** every 30 minutes, when the brief is opened, and with **Check stock again**. When everything is in, the line and the brief turn to a green **Stock ready to order**, once in the history, and the next action becomes the warehouse check.
* **It only reads ApparelMagic.** Nothing is ordered, reserved or released when stock lands: a person opens **Review warehouse order**, which reads every line's stock again and still refuses anything short (`gifting.js` is unchanged).
* An answer ApparelMagic couldn't give changes nothing. `ugc_brief_products` keeps `awaiting_since`, `stock_ready_at` and `stock_checked_at`; a new size starts again. Once a gift is recorded or ordered its products are settled and no longer looked at.

### The brief builder (v3.3.1)

**New brief** picks the creator and opens the builder; a draft (not sent, no gift, no content) opens straight back into it from the list, and **View / edit brief** is at the top of every brief page. It holds only what is particular to this creator: the brand, the general do's and don'ts, how to film and the file specs are in the **Creator Guide**, which goes with every brief.

1. **Creator and deliverables**: the creator (filled in from their profile), **Edited videos**, **Extra hook variations** (`hook_variations`), **Content due**, **Agreed fee (internal)** (the creator's rate × videos until typed over), and ticks for **Original raw footage** (on for a new brief), **Clean edit (no captions)** (`clean_edit`, off) and **Other** (`extra_deliverables`). Hook variations, clean edits and extras are asked for in the brief only: tracked deliverables and the KPIs still count edited videos.
2. **Products**: the ApparelMagic picker, as before.
3. **Creative direction**: **Who are we targeting?** (see below), **Concept or angle** (optional, and separate from the audience) and one main box, **Content direction** (`creative_direction`).
4. **Only when added**: **+ Hook** (up to 12), **+ Script** (up to 6, written as plain text with its line breaks), **+ Reference** (up to 12 links) and **+ Specific notes** (what to mention, `mention_notes`, and what to avoid, `avoid_notes`). Removing one that has text asks first.
5. **Instructions for Claude** (`direction`): internal, never shown to the creator.
6. The bar at the bottom: the saved state, **Save draft**, **Save & continue** (opens the brief page) and **Preview & email**. **Copy as text**, **Mark as sent another way** and **Delete brief** are in the ⋯ menu.

**Older briefs.** `brief_format` is 2 for a brief in this form. A brief sent before v3.3.1 keeps reading exactly as it was sent (its Do's & don'ts, shots and brand notes) until it is emailed again, which sends the new document and switches it over. A draft from before opens in the new builder; anything the new form has no place for (its own do's and don'ts, shots, brand notes, a step-by-step script) is kept in the database, and the builder offers to copy it into Specific notes.

**Default guidelines.** WNDRR's saved Do's and don'ts (`ugc_brief_defaults`, one row) are still the rules Claude writes by. They are no longer repeated in briefs and the page no longer edits them: the Creator Guide is where creators read them.

**Draft with AI** writes the main direction, and hooks, a script or specific notes only when those parts have been added. It uses the audience, the angle, the products, the AI instructions and whatever is already written, is told that the Creator Guide covers the brand and filming rules, and is told not to invent claims, prices, offers or personal experiences. An empty part takes the draft; a part with text gets a suggestion beside it (**Add to mine**, **Replace mine** or **Discard**). Everything stays editable, nothing is saved until a save, and if Claude fails the brief stays as it was.

**The preview** (`public/ugcBrief.js` builds it, the copied text and the PDF's content) shows only the parts that are filled in. Never the fee, owner, address, payment or AI instructions.

### Who are we targeting? (v3.3.5)

The saved audiences are **Concept Dev's own Customer Avatars** (`customer_avatars`, edited in Settings), read by `src/lib/ugc/audiences.js`: one library for both, with who the customer is, what they care about, what stops them buying and what resonates. The list also has six **suggestions** from WNDRR's examples (30 Dec 2026: "suggestions, not a final approved list"), each with a draft profile. They are in the code only; **Describe and save it** puts an audience in the library, through the library's own route. Anything else can be typed as a custom audience. Nothing here changes or deletes a saved avatar.

A brief keeps the words the creator reads (`audience`; "Jack — Young Streetwear Buyer" reads as "Young Streetwear Buyer") and which saved audience it was (`avatar_id`), so renaming, switching off or deleting one never changes a brief. **Claude gets the whole profile** when it drafts the direction, hooks and scripts, and is told never to quote it; the creator sees only the words.

### The Creator Guide (v3.3.1)

**Creator Guide** (on the Briefs tab, and in the builder) holds WNDRR's approved guide PDF, exactly as it was uploaded: view it, download it, or see a sample of a finished brief. **Only an admin can replace it.** Every version is kept with who added it, when and a note (`ugc_guides`); the newest is used for the next brief. Until one has been added, briefs can be written and saved but not emailed, and the page says so.

**The guide is not in this repository, which is public**: it has WNDRR's photography and people's faces in it. It is stored in the database only, and tests use a made-up guide (`test/_ugcGuide.js`). A file is refused if it isn't a PDF, is locked or damaged, is over 20 MB or 60 pages, isn't landscape, has only one page, or is the same file as the version in use.

**Inspiration videos (v3.3.5).** The guide's upright 9:16 stills are pictures of videos. In the Creator Guide window an admin can paste the public post each one came from; that picture then opens it, with a small **Watch video** under it, in every PDF made from the guide: the preview, the download, the email attachment and the guide on its own. The links are kept beside the stored PDF (`ugc_guides.video_links`), never in it and never in this repository, and a picture is known by its own checksum, so a newer guide keeps the links of the pictures it still has. Ads Manager and other signed-in Meta addresses are refused, because creators can't open them. A picture with no link stays a plain picture. Nothing else on the guide's pages changes, and with no links the stored file is used as it is.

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

### Preview & email (v3.3.1; sending from v2.9.6)

**Preview & email** saves the brief, makes the PDF, and shows the whole of it beside the drafted email: **From** (the signed-in person's own login address), **To** (the creator's saved email, editable; one address), **Subject** ("WNDRR | Your Creative Brief"), the message, and the one attachment ("WNDRR Creative Brief - <name>.pdf"). Subject and message can be changed. The due-date line is left out when the brief has no date, and it is signed with the sender's name. Opening, previewing or copying never marks the brief sent: only **Send** does, once the mail server accepts the message.

* **Each person's own mailbox.** Signing into the Pipeline gives no mailbox access. The first time, **Connect email** asks for the person's own email password; the mail server checks it (SMTP AUTH as their login address) and it is kept AES-256-GCM encrypted in `ugc_mailboxes` (`v2:`, sealed from v3.3.5 to that person's user id and address, so a stored password copied to another person's row can't be opened; an older `v1:` one is sealed again the next time it is used), used only when they press Send email, and removed by **Disconnect**. The message goes out from their address over their own SMTP login, and a copy is put in their Sent folder (IMAP APPEND). Replies go to them too (Reply-To is their address), and the draft signs off with their first name. Nobody can send as someone else, there is no shared sender, and someone who hasn't connected is asked to before Send email works. Five wrong passwords in 15 minutes pause connecting.
* **The PDF** (`src/lib/ugc/creatorPdf.js`, with `pdf-lib`) is one document: the Creator Guide's cover with **Prepared for <name>**, the creator's own pages from page 2, then the rest of the guide untouched except for its page numbers, which are redone across the whole document. The creator's pages follow the guide's design (landscape, its size, the WNDRR logo, Barlow Condensed and Inter, black and white; the fonts and their licences are in `src/lib/ugc/pdfAssets/`). Long briefs take more pages: the text never goes below a readable size, a long section says it continues, and products that don't fit run on. Empty parts leave no heading. Never the fee, payment, address, AI instructions or internal notes. The same brief and guide always make the same bytes, which is how a change after the preview is noticed. If a future guide's page numbers can't be read, the usual corner is covered and numbered.
* **Changed since preview**: the send carries the PDF's fingerprint (the brief, the guide's version and its video links); if any changed, nothing is sent, and the window shows the remade PDF to check again.
* **Outcomes.** *Accepted* (the server took it): the brief is marked sent by that person, with an event "…The mail server accepted it (delivery isn't confirmed)." and the PDF that went kept with the record (`ugc_brief_emails`: who, from, to, subject, message, PDF and its SHA-256, the guide's version, the saved brief, the server's reply). *Failed* (refused before the message was handed over): kept as **Not sent** with the reason; the draft stays; the brief isn't marked sent. *Unsure* (the connection dropped after the whole message went): **Not known if sent**; nothing else can be sent for that brief until someone asks the creator and presses **It arrived: mark as sent** or **It didn't arrive: allow sending**. Each press carries a key, so a double click sends once. Delivery is never claimed. Being sent never means the creator has accepted the terms.
* **Afterwards:** the sent email (recipient, date and time, subject, message) and the exact PDF open from the brief's page and from **Sent briefs** on the creator's profile, whatever has happened to the brief or the guide since.
* **Setup.** `UGC_MAIL_SMTP_HOST` (default `ventraip.email`, where the `kohindustries.com` mailboxes are hosted), `UGC_MAIL_SMTP_PORT` (465, TLS), `UGC_MAIL_IMAP_HOST` (the SMTP host), `UGC_MAIL_IMAP_PORT` (993), `UGC_MAIL_DOMAINS` (default `kohindustries.com`: only login addresses on these domains can connect). The encryption key comes from `SESSION_SECRET` (or `UGC_MAILBOX_KEY`, 32 bytes base64): changing it means everyone connects again. `UGC_MAIL_TLS=off` works only for a mail server on this machine (tests).

## Files

| | |
|---|---|
| `db/ugc.sql` | The `ugc_*` tables (`ugc_brief_defaults` holds the WNDRR default guidelines, `ugc_guides` every version of the Creator Guide). Additive and idempotent; `runMigrations` runs it on every boot, after `ONE_TIME_CHANGES_SQL`. |
| `src/lib/ugc/store.js` | All database reads and writes, with a field whitelist and validation per table. Writes only `ugc_*` tables. |
| `src/lib/ugc/gifting.js` | Preview and send, by-hand parcel fields, tracking refresh. |
| `src/lib/ugc/amOrders.js` | ApparelMagic: SKU lookup (GET) and **`createOrder`, the one ApparelMagic write**. |
| `src/lib/ugc/shippit.js` | Shippit: **`createOrder`, the one Shippit write**, plus the tracking lookup (GET). |
| `src/lib/ugc/address.js` | Australian address checks, satchel sizes, parcel weight. |
| `src/lib/ugc/brief.js` | The Claude prompt (the direction, and only the parts that were added) and the parser for its suggestion. |
| `src/lib/ugc/job.js` | Pure: a job's timeline, flags, next action, next date, quick filters and chase messages. The list and the job page both use it. |
| `src/lib/ugc/tracking.js` | Pure: Shippit tracking states in plain words, and which mean shipped, delivered or a problem. |
| `src/lib/ugc/sizes.js` | Pure: Tuesday's size rules: which saved size (top, bottom, waist) a product uses, and matching it to the product's own size names. |
| `src/lib/ugc/catalogue.js` | The picker's cards: products by search or collection, collections newest first, sizes with stock. Read-only, from what the app already keeps. |
| `src/lib/ugc/stock.js` | Live available stock per SKU in 1002: the brief's lines checked together, and the save gate. Read-only. |
| `src/lib/ugc/awaiting.js` | Products waiting for stock: what the last look said, the 30-minute recheck, and the moment it is in. Never orders. |
| `src/lib/ugc/audiences.js` | Who a brief is aimed at: Concept Dev's Customer Avatars, and the suggestions. Read-only. |
| `src/lib/ugc/screenshotRead.js` | Reads product lines from a screenshot with Claude and matches them to the catalogue. Never orders. |
| `src/lib/ugc/setup.js` | The read-only gifting setup check. |
| `src/lib/ugc/productImage.js` | Product photos by style code, fetched on the server and cached. Read-only. |
| `src/lib/ugc/guide.js` | The Creator Guide: every version, the one in use, adding one (admins), its video links, a sample. |
| `src/lib/ugc/creatorPdf.js` | The one PDF a creator gets: their pages inside the guide, numbered as one. Fonts and logo in `pdfAssets/`. |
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
| `test/ugcPlanning.test.js` | Collections, cards and search, audiences and Claude's prompt, the guide's video links. Runs in `npm test`. |
| `test/ugcEmail.test.js` | The mail client against fake SMTP and IMAP servers, photos and sealing. Runs in `npm test`. |
| `test/ugcCreatorPdf.test.js` | The combined PDF with a made-up guide: order, numbering, long briefs, nothing private, refused files. Runs in `npm test`. |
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
* **Status** is one column, with a small coloured dot. While a creator has an open brief it shows the **brief's own status** (it follows the brief, so the two can't disagree; the creator profile still holds their own status for when no brief is open), worded for the tracker: *Draft brief* and *Brief ready* read **Brief in progress**, *Brief sent* and *Delivered* **Awaiting content**, *Ordered* and *Shipped* **Stock in transit**, *Content due* (some received) **In production**, *Content received* stays. Any other brief status (Approved, Changes requested, Needs attention…) keeps its own wording. The Briefs tab is unchanged.
  Otherwise Status is a dropdown limited to what fits the type. New creator: **Not contacted**, Awaiting reply, Replied, In discussion, Awaiting approval, Trial commissioned. Trial creator: Trial commissioned, Trial completed, In review, Rebooked or retained. Existing creator: **No content planned**, In discussion, In review. Monthly retainer: **No content planned**, Renewal due, In review. The first option (Not contacted / No content planned) means no status is set. (The stored keys are unchanged: *Shortlisted*, *Planning next brief* and *Retainer in place* are shown as the empty status, and *Contacted* reads Awaiting reply.) Inactive and archived creators show **Inactive** / **Archived** with the status they were at ("Was: Awaiting reply") and the reason on hover.
* Choosing *Trial commissioned* for a New creator asks to approve the trial first (who approved is recorded) and turns them into a Trial creator, as before. Existing creators and retainers never start a counted trial.
* **Ads delivered**: for a **Monthly retainer** with an agreed monthly commitment (set on the profile, e.g. 50 for James), this month's videos received against it with a small progress bar; a retainer with none shows "Set monthly commitment". For everyone else, videos received against videos asked for on the brief. The "UGC ads delivered" card counts **approved** videos only, so the two can differ. Existing retainers are never counted as newly retained creators.
* **Width (v3.3.5)**: the columns share the width there is, from 1,024px up, so there is no sideways scroll; a long next action wraps, and a long name or handle shortens with the full text on hover.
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

### The Build the brief page

The layout from v3.2.7 (about 55% builder and 45% creator preview; below about 980px the columns stack and the preview is no longer sticky) with the fields from v3.3.1: see "The brief builder". While nothing is written for the creator, the preview shows a placeholder. **The placeholder is on this page only**, so the copied text and the PDF never contain it.

### Assumptions and limits (read these)

* **Existing creators were typed by a guess**, once, on first deploy: a creator with a live brief is an **Existing creator**, everyone else a **New creator**. Nobody was made a Monthly retainer. Set the real type of each creator (for James: Monthly retainer, existing, 50 a month). Nothing in production is changed by the code beyond adding the columns.
* **"New creators contacted" only counts first outreach recorded here.** Creators who were already in touch before the tracker have no first-contact date and are not counted. A creator who writes in first is not counted as outreach.
* **Profile images:** there is no Instagram or TikTok integration. Paste an image link on the creator, otherwise their initials show. Nothing is scraped.
* **Performance** uses only the Meta data already stored (no Meta call) and only ads known to be a creator's: ads Ad Matching names them as Creator, a Meta ad ID typed on their content, or an ad made from their content through Meta Upload. Other ads of theirs are missing, not zero.
* "Delivered" counts approvals, so content that is received but not yet approved shows as received, not delivered.
* Ad results are never summed across creators with different date ranges: the Performance tab uses one chosen range.

## Claude

The brief uses the same client and settings as the copy assistant (`ANTHROPIC_API_KEY`, `COPY_AI_MODEL`, and `ANTHROPIC_WORKSPACE_ID` when set). It sends the creator's name, the creative angle, the products (name, colour, size, style code), the AI instructions, the audience, the direction and notes written so far, and WNDRR's saved Do's & don'ts. Never the fee. **It never sends an address, email or phone number.** The prompt tells Claude to use only the facts given. Every brief says it was written by Claude, and someone reads it before it goes to the creator.

## Results

These come only from data already stored, with no Meta call. A creator's ads are:
- the ones Ad Matching gave their name as **Creator**, ignoring case and extra spaces;
- any Meta ad ID typed on their content.

Results add up `meta_ad_insights_daily` over the last 90 days. For Ad Matching to count a UGC creator's ads, their name there must match the UGC creator's name.
