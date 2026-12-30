-- Competitor tracking: whole-catalogue readings, colour-level matches, review decisions and price history.
ALTER TABLE tracking_sites ADD COLUMN IF NOT EXISTS last_attempt_at timestamp with time zone;
--> statement-breakpoint
ALTER TABLE tracking_sites ADD COLUMN IF NOT EXISTS last_success_at timestamp with time zone;
--> statement-breakpoint
ALTER TABLE tracking_sites ADD COLUMN IF NOT EXISTS last_error varchar(1000);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS tracking_site_items (
  id serial PRIMARY KEY,
  site_id integer NOT NULL REFERENCES tracking_sites(id) ON DELETE CASCADE,
  item_key varchar(400) NOT NULL,
  product_key varchar(300) NOT NULL,
  url varchar(1000) NOT NULL,
  title varchar(500) NOT NULL,
  color_labels jsonb DEFAULT '[]'::jsonb NOT NULL,
  price bigint,
  quantity integer DEFAULT 0 NOT NULL,
  in_stock boolean DEFAULT false NOT NULL,
  first_seen_at timestamp with time zone DEFAULT now() NOT NULL,
  last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
  missing_since timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS tracking_site_items_key ON tracking_site_items (site_id, item_key);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS tracking_price_points (
  id serial PRIMARY KEY,
  item_id integer NOT NULL REFERENCES tracking_site_items(id) ON DELETE CASCADE,
  price bigint,
  in_stock boolean NOT NULL,
  observed_at timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS tracking_price_points_item_idx ON tracking_price_points (item_id, observed_at);
--> statement-breakpoint
ALTER TABLE product_tracking_links ADD COLUMN IF NOT EXISTS item_id integer REFERENCES tracking_site_items(id) ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE product_tracking_links ADD COLUMN IF NOT EXISTS match_source varchar(12) DEFAULT 'link' NOT NULL;
--> statement-breakpoint
ALTER TABLE product_tracking_links ADD COLUMN IF NOT EXISTS match_confidence integer;
--> statement-breakpoint
ALTER TABLE product_tracking_links ADD COLUMN IF NOT EXISTS match_reason varchar(500);
--> statement-breakpoint
ALTER TABLE product_tracking_links ADD COLUMN IF NOT EXISTS drives_price boolean DEFAULT true NOT NULL;
--> statement-breakpoint
-- Links that never read the right phone set no price today; once matched they must not start doing so on their own.
UPDATE product_tracking_links SET drives_price = false
WHERE last_error = 'HTTP 404' OR last_error LIKE 'مدل، حافظه، رنگ%';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS tracking_match_decisions (
  id serial PRIMARY KEY,
  product_db_id integer NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  item_id integer NOT NULL REFERENCES tracking_site_items(id) ON DELETE CASCADE,
  decision varchar(12) NOT NULL,
  decided_by integer REFERENCES users(id) ON DELETE SET NULL,
  decided_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT tracking_match_decisions_decision_check CHECK (decision IN ('confirmed', 'rejected'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS tracking_match_decisions_key ON tracking_match_decisions (product_db_id, item_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS tracking_match_suggestions (
  id serial PRIMARY KEY,
  product_db_id integer NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  site_id integer NOT NULL REFERENCES tracking_sites(id) ON DELETE CASCADE,
  item_id integer NOT NULL REFERENCES tracking_site_items(id) ON DELETE CASCADE,
  confidence integer NOT NULL,
  reason varchar(500) NOT NULL,
  ai_confidence integer,
  ai_reason varchar(500)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS tracking_match_suggestions_key ON tracking_match_suggestions (product_db_id, item_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS tracking_ai_verdicts (
  key varchar(64) PRIMARY KEY,
  choice varchar(400),
  confidence integer NOT NULL,
  reason varchar(500) DEFAULT '' NOT NULL,
  model varchar(120) NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
