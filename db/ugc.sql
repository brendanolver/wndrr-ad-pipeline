-- =====================================================================
-- UGC module (docs/ugc-module.md)
-- =====================================================================
-- Run by src/db.js runMigrations() AFTER schema.sql and the one-time changes, on every start-up, like schema.sql.
-- Additive and idempotent only: CREATE ... IF NOT EXISTS and guarded inserts. Nothing here alters, rewrites or deletes a row in any
-- other table, so a deploy can never change existing data. It is kept in its own file so it never conflicts with schema.sql.
--
-- UGC creators are NOT content_creators: content_creators is the in-house filming roster (linked to logins, it drives the Shooting /
-- Shoot Plan pickers and the Ad Matching creator list). External UGC creators live in ugc_creators so they never show up there.
-- A UGC creator who also films for an in-house shoot can be linked to a content_creators row (content_creator_id), nothing more.
--
-- Personal data (addresses, phone numbers, emails) lives only in ugc_creators and in the address a parcel was sent to
-- (ugc_shipments.ship_to). The repository is public: never put a real creator in a seed, fixture or document.

CREATE TABLE IF NOT EXISTS ugc_creators (
  id SERIAL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  email VARCHAR(255),
  phone VARCHAR(50),
  instagram_handle VARCHAR(100),
  tiktok_handle VARCHAR(100),
  status VARCHAR(20) NOT NULL DEFAULT 'prospect' CHECK (status IN ('prospect', 'active', 'paused', 'archived')),
  -- Same size scales as content_creators' defaults (Settings dropdowns): what a gift's sizes are pre-filled from.
  top_size VARCHAR(20),
  bottom_alpha_size VARCHAR(20),
  bottom_waist_size VARCHAR(20),
  address_line1 VARCHAR(255),
  address_line2 VARCHAR(255),
  suburb VARCHAR(120),
  state VARCHAR(60),
  postcode VARCHAR(12),
  country VARCHAR(60) NOT NULL DEFAULT 'Australia',
  -- What one UGC video (made for us to use) usually costs with this creator (AUD). A brief's fee starts from it and keeps its own.
  rate_per_video NUMERIC(10, 2) CHECK (rate_per_video IS NULL OR rate_per_video >= 0),
  notes TEXT,
  content_creator_id INTEGER REFERENCES content_creators(id) ON DELETE SET NULL,
  created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- One creator per email (any case); creators without an email are allowed.
CREATE UNIQUE INDEX IF NOT EXISTS idx_ugc_creators_email ON ugc_creators (lower(btrim(email))) WHERE email IS NOT NULL AND btrim(email) <> '';
CREATE INDEX IF NOT EXISTS idx_ugc_creators_status ON ugc_creators (status);

-- A brief: one piece of UGC work with one creator, from the brief through gifting and filming to approved content and Meta.
CREATE TABLE IF NOT EXISTS ugc_briefs (
  id SERIAL PRIMARY KEY,
  -- RESTRICT: a creator with briefs is archived, never deleted, so what was agreed and paid stays on record.
  creator_id INTEGER NOT NULL REFERENCES ugc_creators(id) ON DELETE RESTRICT,
  title VARCHAR(255) NOT NULL,
  concept VARCHAR(255),
  status VARCHAR(30) NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'briefed', 'gifting', 'filming', 'content_received', 'approved', 'live', 'cancelled')),
  due_date DATE,
  videos_requested INTEGER NOT NULL DEFAULT 1 CHECK (videos_requested BETWEEN 1 AND 20),
  fee NUMERIC(10, 2) CHECK (fee IS NULL OR fee >= 0),
  payment_status VARCHAR(20) NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid', 'approved', 'paid', 'not_applicable')),
  -- What WNDRR may do with the content (e.g. "Paid social, 12 months, whitelisting allowed") and until when.
  usage_rights TEXT,
  usage_rights_until DATE,
  -- What the team wants from the video, in their words: the input for Claude's brief.
  direction TEXT,
  -- The brief itself: { hooks: [], script: [{ beat, line, shot }], shots: [], dos: [], donts: [], caption_ideas: [] }.
  -- Written by Claude (brief_model / brief_generated_at say so) and editable by a person.
  brief JSONB,
  brief_model VARCHAR(100),
  brief_generated_at TIMESTAMPTZ,
  created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ugc_briefs_creator ON ugc_briefs (creator_id);
CREATE INDEX IF NOT EXISTS idx_ugc_briefs_status ON ugc_briefs (status);

-- The products a brief features: what the creator is gifted, and what Claude's brief talks about.
CREATE TABLE IF NOT EXISTS ugc_brief_products (
  id SERIAL PRIMARY KEY,
  brief_id INTEGER NOT NULL REFERENCES ugc_briefs(id) ON DELETE CASCADE,
  style_code VARCHAR(40) NOT NULL,
  product_name VARCHAR(255),
  colour VARCHAR(120),
  size VARCHAR(20),
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 10),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ugc_brief_products_brief ON ugc_brief_products (brief_id);

-- A gift parcel: the ApparelMagic order (the stock) and the Shippit order (the label), each made by this app only when its live switch
-- is on (lib/ugc/amOrders.js, lib/ugc/shippit.js), otherwise recorded by hand. ship_to and lines are what was actually sent, kept as
-- they were whatever the creator's profile says later.
CREATE TABLE IF NOT EXISTS ugc_shipments (
  id SERIAL PRIMARY KEY,
  brief_id INTEGER NOT NULL REFERENCES ugc_briefs(id) ON DELETE RESTRICT,
  status VARCHAR(30) NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'am_ordered', 'shippit_created', 'in_transit', 'delivered', 'needs_attention', 'cancelled')),
  -- The ApparelMagic Customer PO and Shippit's retailer_reference: "JESS LEE 15/12/26" (Tuesday's rule; parcels made before v2.6.7 have "UGC-<brief>-<n>").
  customer_po VARCHAR(40) NOT NULL UNIQUE,
  am_order_id VARCHAR(40),
  tracking_number VARCHAR(60),
  tracking_url TEXT,
  tracking_state VARCHAR(60),
  parcel_grams INTEGER,
  ship_to JSONB NOT NULL,
  lines JSONB NOT NULL,
  -- Plain words for the last thing that went wrong (never a token, never the address).
  last_error TEXT,
  delivered_on DATE,
  created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ugc_shipments_brief ON ugc_shipments (brief_id);
-- v2.6.7, as Tuesday's ambassador gifts: how soon the warehouse picks it, and the handwritten card. Both go in the ApparelMagic order's Notes.
ALTER TABLE ugc_shipments ADD COLUMN IF NOT EXISTS pick_priority VARCHAR(10) CHECK (pick_priority IN ('urgent', 'no_rush'));
ALTER TABLE ugc_shipments ADD COLUMN IF NOT EXISTS card_message TEXT;
-- v2.7.0: a creator's rates. rate_per_video is the UGC video rate; reel_rate is what a Reel or post on their own account costs; rate_notes is
-- anything else about their rates (bundles, how long we can use the content in ads). All optional.
ALTER TABLE ugc_creators ADD COLUMN IF NOT EXISTS reel_rate NUMERIC(10, 2) CHECK (reel_rate IS NULL OR reel_rate >= 0);
ALTER TABLE ugc_creators ADD COLUMN IF NOT EXISTS rate_notes TEXT;


-- The content a creator sends back (a Dropbox / Drive / WeTransfer link) and what the team decided about it.
CREATE TABLE IF NOT EXISTS ugc_content (
  id SERIAL PRIMARY KEY,
  brief_id INTEGER NOT NULL REFERENCES ugc_briefs(id) ON DELETE CASCADE,
  title VARCHAR(255),
  url TEXT NOT NULL,
  kind VARCHAR(10) NOT NULL DEFAULT 'video' CHECK (kind IN ('video', 'image')),
  status VARCHAR(20) NOT NULL DEFAULT 'received'
    CHECK (status IN ('received', 'approved', 'changes_requested', 'rejected', 'sent_to_meta')),
  feedback TEXT,
  -- The Meta ad this content went live as (typed in, or copied from Meta Upload): lets the page show its results from the stored Meta data.
  meta_ad_id VARCHAR(64),
  reviewed_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ugc_content_brief ON ugc_content (brief_id);

-- What happened, in order: the history shown on a brief and a creator. Never holds an address or a token.
CREATE TABLE IF NOT EXISTS ugc_events (
  id SERIAL PRIMARY KEY,
  creator_id INTEGER REFERENCES ugc_creators(id) ON DELETE CASCADE,
  brief_id INTEGER REFERENCES ugc_briefs(id) ON DELETE CASCADE,
  kind VARCHAR(40) NOT NULL,
  message TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ugc_events_brief ON ugc_events (brief_id, created_at);
CREATE INDEX IF NOT EXISTS idx_ugc_events_creator ON ugc_events (creator_id, created_at);

-- Who sees the UGC page to start with: admins only, because it holds creators' home addresses. Once, guarded by its marker, like the
-- AI Ads Builder's start (lib/playbookRefresh.js): admins can switch it on for anyone in Settings › Users, and a later deploy never undoes
-- that. It only ADDS restriction rows for the new 'ugc' module key; no existing restriction or user is changed.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM app_one_time_changes WHERE change_key = 'ugc-module-admins-only-v1') THEN
    INSERT INTO user_module_restrictions (user_id, module_key)
      SELECT u.id, 'ugc' FROM users u WHERE u.role <> 'admin'
      ON CONFLICT DO NOTHING;
    INSERT INTO app_one_time_changes (change_key) VALUES ('ugc-module-admins-only-v1');
  END IF;
END $$;

-- v2.7.1: a brief is now shown as a creator "job" (docs/ugc-module.md): its brief, products, gift, content and Meta uploads.
-- Which parts of the brief are shared with the creator. NULL = made before v2.7.1, when every part with text was shared, so those stay as they were.
-- New jobs start as ["hooks"]. A part that is unticked keeps its text; it just isn't shown, copied or sent.
ALTER TABLE ugc_briefs ADD COLUMN IF NOT EXISTS brief_sections JSONB;
-- The team's own notes, never written by AI: facts to mention (price, sale dates, codes) and what not to mention.
ALTER TABLE ugc_briefs ADD COLUMN IF NOT EXISTS mention_notes TEXT;
ALTER TABLE ugc_briefs ADD COLUMN IF NOT EXISTS avoid_notes TEXT;
-- Briefs are copied and sent by the team; "Mark as sent" records when. Copying alone never sets it.
ALTER TABLE ugc_briefs ADD COLUMN IF NOT EXISTS brief_sent_at TIMESTAMPTZ;
ALTER TABLE ugc_briefs ADD COLUMN IF NOT EXISTS brief_sent_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
-- Who looks after the job (shown as Owner; a job made before v2.7.1 is owned by whoever started it).
ALTER TABLE ugc_briefs ADD COLUMN IF NOT EXISTS owner_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
-- Whether the creator also hands over their raw footage, as well as the edited videos (videos_requested).
ALTER TABLE ugc_briefs ADD COLUMN IF NOT EXISTS raw_footage BOOLEAN NOT NULL DEFAULT false;
-- The last time someone recorded chasing the creator (Copy message never sets it; "Mark as chased" does).
ALTER TABLE ugc_briefs ADD COLUMN IF NOT EXISTS last_chased_at TIMESTAMPTZ;
ALTER TABLE ugc_briefs ADD COLUMN IF NOT EXISTS last_chased_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
-- Which expected deliverable a piece of content is: 'video-1' .. 'video-20' or 'raw'. Several rows for one deliverable are its versions, the newest
-- is the current one. NULL = added before v2.7.1 and not matched to a deliverable yet (not counted until someone matches it).
ALTER TABLE ugc_content ADD COLUMN IF NOT EXISTS deliverable VARCHAR(20);
-- Someone found the creator's link doesn't open (expired, or needs access). Cleared when the link is replaced.
ALTER TABLE ugc_content ADD COLUMN IF NOT EXISTS link_problem_at TIMESTAMPTZ;
-- The video on Meta Upload this content went to Meta through: its status there (waiting, sending, in Meta as a paused draft, failed) is read from it.
ALTER TABLE ugc_content ADD COLUMN IF NOT EXISTS meta_upload_id INTEGER REFERENCES meta_uploads(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_ugc_content_meta_upload ON ugc_content (meta_upload_id) WHERE meta_upload_id IS NOT NULL;
-- Parcel dates from real evidence only: when ApparelMagic confirmed the order, the first courier scan, Shippit's expected delivery date (when it gives
-- one), and when tracking was last read. tracking_error is the last refresh that failed; the earlier tracking stays as it was.
ALTER TABLE ugc_shipments ADD COLUMN IF NOT EXISTS ordered_at TIMESTAMPTZ;
ALTER TABLE ugc_shipments ADD COLUMN IF NOT EXISTS shipped_on DATE;
ALTER TABLE ugc_shipments ADD COLUMN IF NOT EXISTS expected_delivery_on DATE;
ALTER TABLE ugc_shipments ADD COLUMN IF NOT EXISTS tracking_checked_at TIMESTAMPTZ;
ALTER TABLE ugc_shipments ADD COLUMN IF NOT EXISTS tracking_error TEXT;

-- ---------- The brief builder (docs/ugc-module.md, "The brief builder") ----------
-- A brief no longer needs a title: the page shows "<creator> · <Mon YYYY>" until someone renames it. Existing titles are kept.
ALTER TABLE ugc_briefs ALTER COLUMN title DROP NOT NULL;
-- The creative angle from WNDRR's Content Creation Brief: problem_solution | product_discovery | product_demo | styling. Styling also saves the
-- existing STYLING concept in the concept column; the other three have no concept of their own (the shared Meta Matching list is not changed).
ALTER TABLE ugc_briefs ADD COLUMN IF NOT EXISTS angle VARCHAR(40);
-- Where this brief's Do's & don'ts (brief.dos / brief.donts) came from: 'defaults' = copied from ugc_brief_defaults and not changed since,
-- 'edited' = changed for this brief. NULL for briefs made before the defaults existed (their own text, never replaced).
ALTER TABLE ugc_briefs ADD COLUMN IF NOT EXISTS guidelines_source VARCHAR(20);
-- This brief's copy of the WNDRR brand and filming notes, and reference examples ([{ "url": "...", "label": "..." }]). Copied from the defaults when
-- the brief is made, so a later change to the defaults never changes it. Shared with the creator only when its include box is ticked.
ALTER TABLE ugc_briefs ADD COLUMN IF NOT EXISTS brand_notes TEXT;
ALTER TABLE ugc_briefs ADD COLUMN IF NOT EXISTS include_brand_notes BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE ugc_briefs ADD COLUMN IF NOT EXISTS reference_links JSONB;
ALTER TABLE ugc_briefs ADD COLUMN IF NOT EXISTS include_references BOOLEAN NOT NULL DEFAULT false;
-- Set when the products change after Claude drafted the brief: the page asks for the product references to be checked. Never rewrites the text.
ALTER TABLE ugc_briefs ADD COLUMN IF NOT EXISTS products_changed_at TIMESTAMPTZ;
-- The creator's folder (e.g. Google Drive), pasted once for the whole job. Each video and the raw footage is still received and reviewed on its own.
ALTER TABLE ugc_briefs ADD COLUMN IF NOT EXISTS content_folder_url TEXT;
-- Content received into that folder has no link of its own (url NULL means "in the job's folder").
ALTER TABLE ugc_content ALTER COLUMN url DROP NOT NULL;
-- The product picture from the catalogue search, for the brief's product list.
ALTER TABLE ugc_brief_products ADD COLUMN IF NOT EXISTS image_url TEXT;

-- The one saved set of WNDRR defaults every NEW brief copies: Do's & don'ts, brand notes and reference examples. Editing them changes future briefs
-- only. First filled from WNDRR's Content Creation Brief (brand, what we want / don't want, filming and editing); ON CONFLICT keeps any later edit.
CREATE TABLE IF NOT EXISTS ugc_brief_defaults (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  dos JSONB NOT NULL DEFAULT '[]',
  donts JSONB NOT NULL DEFAULT '[]',
  brand_notes TEXT,
  reference_links JSONB NOT NULL DEFAULT '[]',
  updated_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO ugc_brief_defaults (id, dos, donts, brand_notes) VALUES (1,
  $$["Hook viewers in the first 1–2 seconds.", "Film vertical (9:16) in bright natural light.", "Show the fit clearly: front, side, movement and details.", "Keep it relaxed and natural, in your own words.", "Keep it short: usually 8–15 seconds, with quick cuts."]$$,
  $$["Start with a long intro, or an unboxing with no payoff.", "Use a hard-sell script or overly polished delivery.", "Invent or exaggerate product claims, or claim experiences you haven't had.", "Show competitor logos or branding.", "Use music you don't have the rights to."]$$,
  $$WNDRR is a Melbourne-born men's streetwear brand known for oversized silhouettes, everyday styling and statement pieces. Content should feel confident, relaxed and grounded in real streetwear culture: authentic, casual, slightly edgy, never overproduced.
Audience: men 18–44, mostly 18–34.
Filming: vertical 9:16, at least 1080 × 1920. Mix talking to camera, full-body fit, detail shots and movement. Clear voice, no noisy locations. Readable captions, kept clear of the app's buttons.$$)
ON CONFLICT (id) DO NOTHING;

-- v2.9.4: a deleted brief is hidden, not removed. It leaves the lists, searches and counts and keeps everything it had (products, gift orders,
-- parcels, content, Meta upload links, history) until someone restores it from "Deleted briefs". Deleting never cancels or deletes an order,
-- a parcel or a Meta upload.
ALTER TABLE ugc_briefs ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE ugc_briefs ADD COLUMN IF NOT EXISTS deleted_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
-- Raw footage is always asked for in a NEW brief. Existing briefs keep what they agreed.
ALTER TABLE ugc_briefs ALTER COLUMN raw_footage SET DEFAULT true;

-- v2.9.5: a parcel only counts as Ordered once ApparelMagic itself confirms the order: read back after the app places it, or looked up when a
-- person types its number. am_order_confirmed_at is when that check passed and am_order_date the order's own date in ApparelMagic. An order
-- number that couldn't be checked yet stays "Checking order". Parcels the app ordered before v2.9.5 were read back then (ordered_at), so they keep it.
ALTER TABLE ugc_shipments ADD COLUMN IF NOT EXISTS am_order_confirmed_at TIMESTAMPTZ;
ALTER TABLE ugc_shipments ADD COLUMN IF NOT EXISTS am_order_date DATE;
UPDATE ugc_shipments SET am_order_confirmed_at = ordered_at WHERE am_order_confirmed_at IS NULL AND ordered_at IS NOT NULL AND am_order_id IS NOT NULL;
-- One Send gift press = one parcel: the page's key for that press, so a double click, a refresh or a retry after a timeout finds the parcel it
-- already made instead of making another.
ALTER TABLE ugc_shipments ADD COLUMN IF NOT EXISTS send_key VARCHAR(64);
CREATE UNIQUE INDEX IF NOT EXISTS idx_ugc_shipments_send_key ON ugc_shipments (send_key) WHERE send_key IS NOT NULL;
-- After an unclear answer, the last look in ApparelMagic for the parcel's Customer PO that cleanly found no order: only then can a person free
-- the parcel to be ordered again.
ALTER TABLE ugc_shipments ADD COLUMN IF NOT EXISTS po_checked_none_at TIMESTAMPTZ;
-- Who saved the creator's folder link, and when.
ALTER TABLE ugc_briefs ADD COLUMN IF NOT EXISTS content_folder_set_at TIMESTAMPTZ;
ALTER TABLE ugc_briefs ADD COLUMN IF NOT EXISTS content_folder_set_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
-- A folder saved before v2.9.5 takes its who and when from the history's "folder link saved" entry.
UPDATE ugc_briefs b SET content_folder_set_at = e.created_at, content_folder_set_by_user_id = e.user_id
  FROM (SELECT DISTINCT ON (brief_id) brief_id, created_at, user_id FROM ugc_events WHERE kind = 'content_folder' AND message LIKE '%saved%' ORDER BY brief_id, created_at DESC) e
 WHERE e.brief_id = b.id AND b.content_folder_url IS NOT NULL AND b.content_folder_set_at IS NULL;

-- v2.9.6: Email brief. A brief is emailed from the signed-in person's OWN mailbox (the address they sign in with), never a shared sender.
-- ugc_mailboxes: one connected mailbox per person, connected by that person entering their own mailbox password, which the mail server checks
-- before it is kept. The password is stored encrypted (AES-256-GCM) and never sent back to a browser; Disconnect deletes the row.
CREATE TABLE IF NOT EXISTS ugc_mailboxes (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  email VARCHAR(255) NOT NULL,
  secret TEXT NOT NULL,
  smtp_host VARCHAR(255) NOT NULL,
  smtp_port INTEGER NOT NULL,
  connected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ,
  last_error TEXT
);
-- ugc_brief_emails: every Send email press, with the exact PDF that went (or would have gone), the saved brief it was made from (snapshot and
-- fingerprint), who sent it, from and to which address, and what the mail server said. status: sending (in progress), accepted (the mail server
-- took it: delivery to the creator is not confirmed), failed (not sent), unsure (no answer after the message was handed over: someone checks
-- before sending again), confirmed (a person checked their Sent folder after an unsure send), not_sent (a person confirmed it never went).
-- One email per brief can be open (sending or unsure) at a time, so an unclear send is never repeated by accident.
CREATE TABLE IF NOT EXISTS ugc_brief_emails (
  id SERIAL PRIMARY KEY,
  brief_id INTEGER NOT NULL REFERENCES ugc_briefs(id) ON DELETE CASCADE,
  send_key VARCHAR(64) NOT NULL UNIQUE,
  status VARCHAR(20) NOT NULL CHECK (status IN ('sending', 'accepted', 'failed', 'unsure', 'confirmed', 'not_sent')),
  sent_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  from_email VARCHAR(255) NOT NULL,
  to_email VARCHAR(255) NOT NULL,
  subject TEXT NOT NULL,
  intro TEXT NOT NULL,
  brief_fingerprint VARCHAR(64) NOT NULL,
  brief_snapshot JSONB NOT NULL,
  pdf BYTEA NOT NULL,
  pdf_sha256 VARCHAR(64) NOT NULL,
  pdf_name VARCHAR(255) NOT NULL,
  message_id VARCHAR(255) NOT NULL,
  provider_response TEXT,
  error TEXT,
  saved_to_sent BOOLEAN,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  accepted_at TIMESTAMPTZ,
  resolved_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  resolved_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_ugc_brief_emails_brief ON ugc_brief_emails (brief_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_ugc_brief_emails_open ON ugc_brief_emails (brief_id) WHERE status IN ('sending', 'unsure');

-- v3.3.1: the approved WNDRR Creator Guide (the master PDF every brief is built around), kept in the database because it holds brand photography
-- and the code repository is public. Each upload is a new version and older ones are never changed or removed: the newest is the one in use, and a
-- sent brief says which version it was made with.
CREATE TABLE IF NOT EXISTS ugc_guides (
  id SERIAL PRIMARY KEY,
  version INTEGER NOT NULL UNIQUE,
  file_name VARCHAR(255) NOT NULL,
  pdf BYTEA NOT NULL,
  sha256 VARCHAR(64) NOT NULL,
  pages INTEGER NOT NULL,
  numbered_pages INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  uploaded_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE ugc_brief_emails ADD COLUMN IF NOT EXISTS guide_id INTEGER REFERENCES ugc_guides(id) ON DELETE SET NULL;
ALTER TABLE ugc_brief_emails ADD COLUMN IF NOT EXISTS guide_version INTEGER;
ALTER TABLE ugc_brief_emails ADD COLUMN IF NOT EXISTS pdf_pages INTEGER;
-- v3.3.1: the simplified brief. creative_direction is the one main text the creator reads (`direction` stays the internal AI instructions and is
-- never shared). hook_variations and clean_edit are asked for in the brief but aren't tracked deliverables. extra_deliverables: one per line.
-- brief_format 2 = saved or sent in this form; NULL and already sent = shown as it was then, with its own copy of the Do's & don'ts.
ALTER TABLE ugc_briefs ADD COLUMN IF NOT EXISTS hook_variations INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ugc_briefs ADD COLUMN IF NOT EXISTS clean_edit BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE ugc_briefs ADD COLUMN IF NOT EXISTS audience TEXT;
ALTER TABLE ugc_briefs ADD COLUMN IF NOT EXISTS creative_direction TEXT;
ALTER TABLE ugc_briefs ADD COLUMN IF NOT EXISTS extra_deliverables TEXT;
ALTER TABLE ugc_briefs ADD COLUMN IF NOT EXISTS brief_format SMALLINT;

-- v3.0.7: a creator's Genre and Avatar, several tags of each (typed on the profile, or picked from ones already used). Before this the
-- spreadsheet import kept them in the Notes as "GENRE: value" lines; lib/ugc/creatorTags.js moves those into these columns once.
ALTER TABLE ugc_creators ADD COLUMN IF NOT EXISTS genres TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE ugc_creators ADD COLUMN IF NOT EXISTS avatars TEXT[] NOT NULL DEFAULT '{}';

-- =====================================================================
-- UGC Tracker (docs/ugc-module.md, "UGC Tracker"): who the creators are in the pipeline, and the targets we hold ourselves to.
-- Additive only: new columns and tables. The existing status (prospect / active / paused / archived), briefs, content and history are untouched.
-- =====================================================================
-- Type: how the creator relates to WNDRR now. Prospect (not yet worked with), Trial (a paid trial is under way or done), Rotational (booked
-- when needed) or Retained (a standing monthly commitment). The one-time fill below works it out from what is on record; people change it on the Tracker.
ALTER TABLE ugc_creators ADD COLUMN IF NOT EXISTS creator_type VARCHAR(12) CHECK (creator_type IN ('prospect', 'trial', 'rotational', 'retained'));
-- Recruitment: where they are in bringing a new creator in (lib/ugc/tracker.js STAGES), and why a creator was closed out without deleting anything.
ALTER TABLE ugc_creators ADD COLUMN IF NOT EXISTS recruitment_stage VARCHAR(24);
ALTER TABLE ugc_creators ADD COLUMN IF NOT EXISTS recruitment_outcome VARCHAR(12) CHECK (recruitment_outcome IN ('unsuitable', 'declined', 'unresponsive'));
ALTER TABLE ugc_creators ADD COLUMN IF NOT EXISTS outcome_note TEXT;
ALTER TABLE ugc_creators ADD COLUMN IF NOT EXISTS stage_changed_at TIMESTAMPTZ;
-- Outreach. first_contacted_at is set ONCE, when we first reach out; a follow-up only moves last_contacted_at, so a follow-up is never counted as new outreach.
-- Creators who were already in the network have none of these until someone records them: they are never counted as new outreach.
ALTER TABLE ugc_creators ADD COLUMN IF NOT EXISTS first_contacted_at TIMESTAMPTZ;
ALTER TABLE ugc_creators ADD COLUMN IF NOT EXISTS last_contacted_at TIMESTAMPTZ;
ALTER TABLE ugc_creators ADD COLUMN IF NOT EXISTS responded_at TIMESTAMPTZ;
ALTER TABLE ugc_creators ADD COLUMN IF NOT EXISTS next_follow_up_on DATE;
ALTER TABLE ugc_creators ADD COLUMN IF NOT EXISTS next_action TEXT;
-- A trial counts only once it is approved AND commissioned (both are recorded, with who approved it).
ALTER TABLE ugc_creators ADD COLUMN IF NOT EXISTS trial_approved_at TIMESTAMPTZ;
ALTER TABLE ugc_creators ADD COLUMN IF NOT EXISTS trial_approved_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ugc_creators ADD COLUMN IF NOT EXISTS trial_commissioned_at TIMESTAMPTZ;
ALTER TABLE ugc_creators ADD COLUMN IF NOT EXISTS trial_completed_at TIMESTAMPTZ;
-- Retainers. retained_since is the day the retainer started; retained_is_new is true only for a retainer WON in the period being tracked,
-- so existing retainers never count towards the "new retained creators" target.
ALTER TABLE ugc_creators ADD COLUMN IF NOT EXISTS retained_since DATE;
ALTER TABLE ugc_creators ADD COLUMN IF NOT EXISTS retained_is_new BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE ugc_creators ADD COLUMN IF NOT EXISTS monthly_commitment INTEGER CHECK (monthly_commitment IS NULL OR monthly_commitment BETWEEN 1 AND 1000);
ALTER TABLE ugc_creators ADD COLUMN IF NOT EXISTS profile_image_url TEXT;
ALTER TABLE ugc_creators ADD COLUMN IF NOT EXISTS portfolio_url TEXT;
CREATE INDEX IF NOT EXISTS idx_ugc_creators_type ON ugc_creators (creator_type);
CREATE INDEX IF NOT EXISTS idx_ugc_creators_first_contact ON ugc_creators (first_contacted_at) WHERE first_contacted_at IS NOT NULL;

-- Stage history, so outreach can be read back as a funnel (contacted -> responded -> trial) and a change is never lost.
CREATE TABLE IF NOT EXISTS ugc_stage_history (
  id SERIAL PRIMARY KEY,
  creator_id INTEGER NOT NULL REFERENCES ugc_creators(id) ON DELETE CASCADE,
  from_stage VARCHAR(24),
  to_stage VARCHAR(24),
  outcome VARCHAR(12),
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ugc_stage_history_creator ON ugc_stage_history (creator_id, created_at);

-- The four targets on the Tracker's cards. Editable on the page; a later deploy never resets an edit (ON CONFLICT DO NOTHING).
CREATE TABLE IF NOT EXISTS ugc_targets (
  key VARCHAR(30) PRIMARY KEY,
  target INTEGER NOT NULL CHECK (target BETWEEN 0 AND 100000),
  period VARCHAR(10) NOT NULL CHECK (period IN ('weekly', 'monthly', 'quarterly')),
  note VARCHAR(80),
  updated_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO ugc_targets (key, target, period, note) VALUES
  ('contacted', 40, 'weekly', NULL),
  ('trialled', 8, 'monthly', NULL),
  ('delivered', 150, 'monthly', 'by March'),
  ('retained', 2, 'quarterly', NULL)
ON CONFLICT (key) DO NOTHING;

-- One time: give each existing creator a type from what is on record (nobody is called Retained: that is a decision, made on the Tracker).
-- No briefs (or only a prospect) = Prospect; a creator with a brief on record = Rotational. Only fills creators that have no type yet.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM app_one_time_changes WHERE change_key = 'ugc-tracker-types-v1') THEN
    UPDATE ugc_creators c SET creator_type = CASE
        WHEN c.status = 'prospect' THEN 'prospect'
        WHEN EXISTS (SELECT 1 FROM ugc_briefs b WHERE b.creator_id = c.id AND b.status <> 'cancelled') THEN 'rotational'
        ELSE 'prospect' END
      WHERE c.creator_type IS NULL;
    INSERT INTO app_one_time_changes (change_key) VALUES ('ugc-tracker-types-v1');
  END IF;
END $$;
-- New creators get a type from the Tracker; one added by the old form, the import or "New brief" starts as Prospect (or Rotational once active).

-- =====================================================================
-- UGC Tracker, second round: who we are working with (relationship), when the next action is due, and where the quarterly target starts.
-- Additive only. The relationship is separate from the creator type (a creator keeps their type, briefs and history whatever it is set to).
-- =====================================================================
ALTER TABLE ugc_creators ADD COLUMN IF NOT EXISTS relationship VARCHAR(10) NOT NULL DEFAULT 'active' CHECK (relationship IN ('active', 'inactive', 'archived'));
ALTER TABLE ugc_creators ADD COLUMN IF NOT EXISTS relationship_note TEXT;
ALTER TABLE ugc_creators ADD COLUMN IF NOT EXISTS relationship_changed_at TIMESTAMPTZ;
ALTER TABLE ugc_creators ADD COLUMN IF NOT EXISTS relationship_changed_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_ugc_creators_relationship ON ugc_creators (relationship);
-- A target can start on a date: the retained card counts from the quarter that holds it (Q1 2027), not from an earlier one.
ALTER TABLE ugc_targets ADD COLUMN IF NOT EXISTS starts_on DATE;
-- Small settings for the Tracker (days without activity before an active creator is flagged for review).
CREATE TABLE IF NOT EXISTS ugc_tracker_settings (
  key VARCHAR(30) PRIMARY KEY,
  value INTEGER NOT NULL CHECK (value BETWEEN 1 AND 3650),
  updated_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO ugc_tracker_settings (key, value) VALUES ('review_days', 30) ON CONFLICT (key) DO NOTHING;

-- One time. Nobody is reclassified by a rule: every creator is Active unless someone already made an explicit decision that took them off the
-- working list, and that decision is carried over as it stands: archived (status Archived, or closed out as Unsuitable) stays Archived; closed out as
-- Declined or Unresponsive becomes Inactive. The close-out reason is kept as the note, and the old close-out field is cleared (it no longer exists on the page).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM app_one_time_changes WHERE change_key = 'ugc-tracker-relationship-v1') THEN
    UPDATE ugc_creators SET relationship = 'archived', status = 'archived', relationship_changed_at = now(),
        relationship_note = NULLIF(trim(concat_ws(': ', CASE recruitment_outcome WHEN 'unsuitable' THEN 'Unsuitable' END, outcome_note)), '')
      WHERE status = 'archived' OR recruitment_outcome = 'unsuitable';
    UPDATE ugc_creators SET relationship = 'inactive', relationship_changed_at = now(),
        relationship_note = NULLIF(trim(concat_ws(': ', CASE recruitment_outcome WHEN 'declined' THEN 'Declined' ELSE 'Unresponsive' END, outcome_note)), '')
      WHERE relationship = 'active' AND recruitment_outcome IN ('declined', 'unresponsive');
    UPDATE ugc_creators SET recruitment_outcome = NULL, outcome_note = NULL WHERE recruitment_outcome IS NOT NULL;
    INSERT INTO app_one_time_changes (change_key) VALUES ('ugc-tracker-relationship-v1');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM app_one_time_changes WHERE change_key = 'ugc-tracker-retained-start-v1') THEN
    UPDATE ugc_targets SET starts_on = DATE '2027-01-01' WHERE key = 'retained' AND starts_on IS NULL;
    INSERT INTO app_one_time_changes (change_key) VALUES ('ugc-tracker-retained-start-v1');
  END IF;
END $$;

-- =====================================================================
-- v3.3.5: planning before new stock lands, saved audiences, and the Creator Guide's video links. Additive only.
-- =====================================================================
-- A product on a brief can be waiting for stock (lib/ugc/awaiting.js). Written only by stock checks; none of these ever orders anything.
ALTER TABLE ugc_brief_products ADD COLUMN IF NOT EXISTS awaiting_since TIMESTAMPTZ;
ALTER TABLE ugc_brief_products ADD COLUMN IF NOT EXISTS stock_ready_at TIMESTAMPTZ;
ALTER TABLE ugc_brief_products ADD COLUMN IF NOT EXISTS stock_checked_at TIMESTAMPTZ;
-- Who we are targeting: the saved audience from Concept Dev's library (customer_avatars) this brief was given, when it was. "audience" stays the words
-- the creator reads, so a brief keeps them if the library changes.
ALTER TABLE ugc_briefs ADD COLUMN IF NOT EXISTS avatar_id INTEGER REFERENCES customer_avatars(id) ON DELETE SET NULL;
-- The guide's example videos: which still opens which public link ([{ "image": "<sha1 of the still>", "url": "https://..." }]). Added by an admin; kept
-- here, not in the public code repository. A still with no link stays a plain picture.
ALTER TABLE ugc_guides ADD COLUMN IF NOT EXISTS video_links JSONB NOT NULL DEFAULT '[]';
