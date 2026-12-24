-- In-store sales copied from Sepidar, the shop's accounting software (read-only on Sepidar's side).
CREATE TABLE IF NOT EXISTS sepidar_sources (
  name varchar(128) PRIMARY KEY,
  role varchar(16) NOT NULL,
  cutover_at timestamp with time zone,
  fiscal_years jsonb NOT NULL DEFAULT '[]'::jsonb,
  first_document_at timestamp with time zone,
  last_document_at timestamp with time zone,
  last_synced_at timestamp with time zone,
  last_error text,
  sort_order integer NOT NULL DEFAULT 0,
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS sepidar_parties (
  id serial PRIMARY KEY,
  source varchar(128) NOT NULL,
  party_id integer NOT NULL,
  dl_ref integer,
  name varchar(300) NOT NULL DEFAULT '',
  mobiles text[] NOT NULL DEFAULT '{}'::text[],
  match_mobiles text[] NOT NULL DEFAULT '{}'::text[],
  link_mode varchar(16) NOT NULL DEFAULT 'auto',
  user_id integer REFERENCES users(id) ON DELETE SET NULL,
  linked_by integer REFERENCES users(id) ON DELETE SET NULL,
  linked_at timestamp with time zone,
  balance_rial bigint,
  balance_without_cheques_rial bigint,
  statements jsonb NOT NULL DEFAULT '[]'::jsonb,
  invoice_count integer NOT NULL DEFAULT 0,
  last_invoice_at timestamp with time zone,
  hash varchar(64) NOT NULL DEFAULT '',
  synced_at timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS sepidar_parties_source_party_key ON sepidar_parties (source, party_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS sepidar_parties_match_mobiles_idx ON sepidar_parties USING gin (match_mobiles);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS sepidar_parties_user_idx ON sepidar_parties (user_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS sepidar_documents (
  id serial PRIMARY KEY,
  source varchar(128) NOT NULL,
  kind varchar(16) NOT NULL,
  sepidar_id integer NOT NULL,
  party_id integer NOT NULL,
  number integer NOT NULL,
  date timestamp with time zone NOT NULL,
  fiscal_year varchar(32) NOT NULL DEFAULT '',
  net_rial bigint NOT NULL DEFAULT 0,
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  hash varchar(64) NOT NULL,
  synced_at timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS sepidar_documents_source_kind_id_key ON sepidar_documents (source, kind, sepidar_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS sepidar_documents_party_idx ON sepidar_documents (source, party_id, kind, date);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS sepidar_sync_runs (
  id serial PRIMARY KEY,
  trigger varchar(16) NOT NULL,
  status varchar(16) NOT NULL DEFAULT 'running',
  started_by integer REFERENCES users(id) ON DELETE SET NULL,
  started_at timestamp with time zone NOT NULL DEFAULT now(),
  finished_at timestamp with time zone,
  error text,
  stats jsonb NOT NULL DEFAULT '{}'::jsonb
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS sepidar_sync_runs_started_idx ON sepidar_sync_runs (started_at);
