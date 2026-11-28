-- Suppliers and their daily price lists, read by AI from Telegram posts or
-- uploaded images, plus the formulas that turn a supplier price into a site price.
CREATE TABLE IF NOT EXISTS "suppliers" (
  "id" serial PRIMARY KEY NOT NULL,
  "name" varchar(160) NOT NULL,
  "telegram_channel" varchar(64) DEFAULT '' NOT NULL,
  "caption_keyword" varchar(120) DEFAULT 'لیست قیمت' NOT NULL,
  "price_unit" varchar(10) DEFAULT 'toman' NOT NULL,
  "price_multiplier" integer DEFAULT 1 NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "auto_apply" boolean DEFAULT false NOT NULL,
  "last_message_id" integer DEFAULT 0 NOT NULL,
  "last_checked_at" timestamp with time zone,
  "last_error" varchar(1000),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "suppliers_name_key" ON "suppliers" ("name");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "supplier_price_lists" (
  "id" serial PRIMARY KEY NOT NULL,
  "supplier_id" integer NOT NULL REFERENCES "suppliers"("id") ON DELETE CASCADE,
  "source" varchar(16) DEFAULT 'telegram' NOT NULL,
  "telegram_message_id" integer,
  "caption" text DEFAULT '' NOT NULL,
  "posted_at" timestamp with time zone DEFAULT now() NOT NULL,
  "image_key" varchar(500),
  "status" varchar(16) DEFAULT 'pending' NOT NULL,
  "ai_provider" varchar(24),
  "ai_model" varchar(120),
  "error" varchar(1000),
  "item_count" integer DEFAULT 0 NOT NULL,
  "extracted_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "supplier_price_lists_message_key" ON "supplier_price_lists" ("supplier_id", "telegram_message_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_price_lists_supplier_idx" ON "supplier_price_lists" ("supplier_id", "posted_at");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "supplier_price_items" (
  "id" serial PRIMARY KEY NOT NULL,
  "list_id" integer NOT NULL REFERENCES "supplier_price_lists"("id") ON DELETE CASCADE,
  "supplier_id" integer NOT NULL REFERENCES "suppliers"("id") ON DELETE CASCADE,
  "section" varchar(120) DEFAULT '' NOT NULL,
  "title" varchar(300) NOT NULL,
  "color" varchar(80) DEFAULT '' NOT NULL,
  "price" bigint,
  "price_text" varchar(80) DEFAULT '' NOT NULL,
  "in_stock" boolean DEFAULT true NOT NULL,
  "match_key" varchar(300) NOT NULL,
  "product_db_id" integer REFERENCES "products"("id") ON DELETE SET NULL,
  "match_source" varchar(12) DEFAULT '' NOT NULL,
  "match_score" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_price_items_list_idx" ON "supplier_price_items" ("list_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_price_items_product_idx" ON "supplier_price_items" ("product_db_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "supplier_product_links" (
  "id" serial PRIMARY KEY NOT NULL,
  "supplier_id" integer NOT NULL REFERENCES "suppliers"("id") ON DELETE CASCADE,
  "match_key" varchar(300) NOT NULL,
  "product_db_id" integer REFERENCES "products"("id") ON DELETE CASCADE,
  "created_by" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "supplier_product_links_key" ON "supplier_product_links" ("supplier_id", "match_key");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "supplier_price_rules" (
  "id" serial PRIMARY KEY NOT NULL,
  "supplier_id" integer REFERENCES "suppliers"("id") ON DELETE CASCADE,
  "name" varchar(160) NOT NULL,
  "priority" integer DEFAULT 100 NOT NULL,
  "match_text" varchar(300) DEFAULT '' NOT NULL,
  "min_cost" bigint,
  "max_cost" bigint,
  "formula" varchar(500) NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_price_rules_supplier_idx" ON "supplier_price_rules" ("supplier_id", "priority");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "supplier_price_changes" (
  "id" serial PRIMARY KEY NOT NULL,
  "item_id" integer REFERENCES "supplier_price_items"("id") ON DELETE SET NULL,
  "product_db_id" integer NOT NULL REFERENCES "products"("id") ON DELETE CASCADE,
  "cost" bigint NOT NULL,
  "old_price" bigint NOT NULL,
  "new_price" bigint NOT NULL,
  "rule_id" integer REFERENCES "supplier_price_rules"("id") ON DELETE SET NULL,
  "applied_by" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_price_changes_product_idx" ON "supplier_price_changes" ("product_db_id", "created_at");
