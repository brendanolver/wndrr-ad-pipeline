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
