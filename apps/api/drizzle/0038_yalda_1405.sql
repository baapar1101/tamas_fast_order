ALTER TABLE orders ADD COLUMN campaign_qualified_at timestamptz;
--> statement-breakpoint
ALTER TABLE order_items ADD COLUMN yalda_non_mobile boolean NOT NULL DEFAULT false;
--> statement-breakpoint
CREATE FUNCTION stamp_campaign_qualified_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status <> 'cancelled' AND (NEW.payment_status = 'paid' OR NEW.status = 'delivered') THEN
    IF TG_OP = 'INSERT' THEN
      NEW.campaign_qualified_at := clock_timestamp();
    ELSE
      NEW.campaign_qualified_at := coalesce(OLD.campaign_qualified_at, clock_timestamp());
    END IF;
  ELSE
    NEW.campaign_qualified_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER order_campaign_qualified_at BEFORE INSERT OR UPDATE OF payment_status, status ON orders
FOR EACH ROW EXECUTE FUNCTION stamp_campaign_qualified_at();
--> statement-breakpoint
CREATE TABLE yalda_wallet_credits (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  campaign_start timestamptz NOT NULL,
  amount bigint NOT NULL CHECK (amount > 0),
  remaining bigint NOT NULL CHECK (remaining >= 0 AND remaining <= amount),
  expires_at timestamptz NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX yalda_wallet_credits_user_campaign_key ON yalda_wallet_credits(user_id, campaign_start);
--> statement-breakpoint
CREATE TABLE yalda_wallet_redemptions (
  order_id integer PRIMARY KEY REFERENCES orders(id) ON DELETE RESTRICT,
  credit_id integer NOT NULL REFERENCES yalda_wallet_credits(id) ON DELETE RESTRICT,
  amount bigint NOT NULL CHECK (amount > 0),
  refunded_at timestamptz
);
--> statement-breakpoint
INSERT INTO settings (key, value)
VALUES (
  'points_campaign',
  $json$
  {
    "version": 1,
    "enabled": true,
    "theme": "yalda-1405",
    "title": "یلدای تماس مارکت",
    "subtitle": "از کالاهای امتیازدار خرید کنید و جایگاهتان را در جدول زندهٔ یلدا ببینید.",
    "startsAt": "2026-12-11T21:30:00.000Z",
    "endsAt": "2026-12-26T20:29:00.000Z",
    "leaderboardSize": 10,
    "firstPrize": "سفر به کیش برای نفر اول جدول امتیازها و یک نفر همراه، بدون قرعه‌کشی.",
    "lotteryPrize": "۲۵٪ مبلغ خالص خرید غیرموبایلی برنده در کمپین، به‌صورت اعتبار کیف پول برای خرید کالای غیرموبایلی تا پایان دی.",
    "lotteryWinners": 1,
    "rules": "امتیاز هر واحد کالا روی کارت کالای امتیازدار درج شده است.\nسفارش باید در بازهٔ کمپین ثبت و تا پایان آن پرداخت یا تحویل شود. سفارش لغوشده حساب نمی‌شود.\nنفر اول جدول جایزهٔ سفر به کیش را بدون قرعه‌کشی دریافت می‌کند.\nهمهٔ حساب‌های مشتری که تا پایان کمپین ثبت شده‌اند در قرعه‌کشی شانس برابر دارند. اگر برنده خرید غیرموبایلی واجد شرایط نداشته باشد، مبلغ اعتبار او صفر است.\nاعتبار قرعه‌کشی فقط برای سبدهای غیرموبایلی و تا پایان ۳۰ دی قابل استفاده است.\nامتیازها پس از پایان کمپین غیرفعال می‌شوند.",
    "draw": null
  }
  $json$
)
ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now(), deleted_at = null
WHERE settings.deleted_at IS NOT NULL
  OR (settings.value !~ '"enabled"[[:space:]]*:[[:space:]]*true' AND settings.value !~ '"draw"[[:space:]]*:[[:space:]]*\{');
