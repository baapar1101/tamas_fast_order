-- Customer club: levels from phone and non-phone purchases, their history, and sent notices.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS club jsonb;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS loyalty_members (
  season varchar(16) NOT NULL,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  level varchar(10) DEFAULT 'regular' NOT NULL,
  level_since timestamp with time zone,
  mobile_spend bigint DEFAULT 0 NOT NULL,
  accessory_spend bigint DEFAULT 0 NOT NULL,
  mobile_adjustment bigint DEFAULT 0 NOT NULL,
  accessory_adjustment bigint DEFAULT 0 NOT NULL,
  manual_level varchar(10),
  mobile_discount_starts_at timestamp with time zone,
  mobile_discount_ends_at timestamp with time zone,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY (season, user_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS loyalty_members_level_idx ON loyalty_members (season, level);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS loyalty_events (
  id serial PRIMARY KEY,
  season varchar(16) NOT NULL,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind varchar(16) NOT NULL,
  from_level varchar(10),
  to_level varchar(10),
  mobile_spend bigint DEFAULT 0 NOT NULL,
  accessory_spend bigint DEFAULT 0 NOT NULL,
  note text,
  actor_id integer REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS loyalty_events_user_idx ON loyalty_events (user_id, created_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS loyalty_events_season_idx ON loyalty_events (season, kind, created_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS loyalty_notices (
  season varchar(16) NOT NULL,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind varchar(16) NOT NULL,
  ref varchar(32) DEFAULT '' NOT NULL,
  sent_at timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY (season, user_id, kind, ref)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS loyalty_notices_user_idx ON loyalty_notices (user_id, sent_at);
