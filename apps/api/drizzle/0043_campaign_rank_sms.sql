-- Automatic leaderboard SMS: a personal text per recipient, and the last rank each customer was told about.
ALTER TABLE sms_campaign_deliveries ADD COLUMN body text;
--> statement-breakpoint
CREATE TABLE campaign_rank_notices (
  campaign_key varchar(40) NOT NULL,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rank integer NOT NULL,
  sms_at timestamp with time zone,
  PRIMARY KEY (campaign_key, user_id)
);
