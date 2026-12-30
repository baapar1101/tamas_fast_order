-- A supplier list that was read once stays usable; new matches wait for an admin's approval.
ALTER TABLE "supplier_price_items" ADD COLUMN "approved" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "supplier_price_items" ADD COLUMN "suggested_product_db_id" integer;--> statement-breakpoint
ALTER TABLE "supplier_price_items" ADD COLUMN "suggestion_certain" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "supplier_price_items" ADD COLUMN "suggestion_reason" varchar(300) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "supplier_price_items" ADD CONSTRAINT "supplier_price_items_suggested_product_db_id_products_id_fk" FOREIGN KEY ("suggested_product_db_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_product_links" ADD COLUMN "approved" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "supplier_price_lists" ADD COLUMN "failure" varchar(16);--> statement-breakpoint
ALTER TABLE "supplier_price_lists" ADD COLUMN "read_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "supplier_price_lists" ADD COLUMN "last_attempt_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "supplier_price_lists" ADD COLUMN "matched_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "alert_kind" varchar(16);--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "alerted_at" timestamp with time zone;--> statement-breakpoint
UPDATE "supplier_price_lists" SET "extracted_at" = "created_at" WHERE "status" = 'ready' AND "extracted_at" IS NULL;--> statement-breakpoint
-- A channel sticker (webp) had replaced the photo of a list: point back to the photo, which is still stored.
UPDATE "supplier_price_lists" SET "image_key" = 'supplier-lists/' || "supplier_id" || '/msg-' || "telegram_message_id" || '.jpg'
  WHERE "source" = 'telegram' AND "status" = 'failed' AND "telegram_message_id" IS NOT NULL
    AND "image_key" LIKE '%.webp' AND "image_key" NOT LIKE '%/msg-' || "telegram_message_id" || '.%';--> statement-breakpoint
-- Lists that had been read well before a second reading failed.
UPDATE "supplier_price_lists" l SET "status" = 'ready', "error" = NULL
  WHERE l."status" = 'failed' AND l."extracted_at" IS NOT NULL
    AND EXISTS (SELECT 1 FROM "supplier_price_items" i WHERE i."list_id" = l."id");
