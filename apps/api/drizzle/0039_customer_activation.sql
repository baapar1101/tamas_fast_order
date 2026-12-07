ALTER TABLE users ADD COLUMN activated_at timestamptz;
--> statement-breakpoint
-- These accounts are already active before the campaign starts.
UPDATE users SET activated_at = now() WHERE is_active;
--> statement-breakpoint
CREATE FUNCTION set_user_activated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT NEW.is_active THEN
    NEW.activated_at := NULL;
  ELSIF TG_OP = 'INSERT' THEN
    NEW.activated_at := clock_timestamp();
  ELSIF NOT OLD.is_active THEN
    NEW.activated_at := clock_timestamp();
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER users_set_activated_at
BEFORE INSERT OR UPDATE OF is_active ON users
FOR EACH ROW EXECUTE FUNCTION set_user_activated_at();
