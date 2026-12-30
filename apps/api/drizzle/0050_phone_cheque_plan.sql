-- Tamas Pay phone cheque plan: per-customer limit and term, the agreed terms of each order, and its money ledger.
CREATE TABLE IF NOT EXISTS cheque_plan_profiles (
  user_id integer PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  credit_limit bigint DEFAULT 0 NOT NULL,
  allowed_days integer DEFAULT 10 NOT NULL,
  blocked boolean DEFAULT false NOT NULL,
  note text,
  updated_by integer REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT cheque_plan_profiles_limit_check CHECK (credit_limit BETWEEN 0 AND 300000000),
  CONSTRAINT cheque_plan_profiles_days_check CHECK (allowed_days BETWEEN 1 AND 20)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS cheque_plan_orders (
  order_id integer PRIMARY KEY REFERENCES orders(id) ON DELETE RESTRICT,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  principal bigint NOT NULL,
  cash_excess bigint NOT NULL,
  fee_percent_daily numeric(6, 4) NOT NULL,
  fee_days integer NOT NULL,
  fee_amount bigint NOT NULL,
  issue_date date NOT NULL,
  due_date date NOT NULL,
  upfront_paid_at timestamp with time zone,
  upfront_payment_id integer REFERENCES payments(id) ON DELETE SET NULL,
  upfront_method varchar(20),
  upfront_reference varchar(200),
  cheque_id integer REFERENCES credit_cheques(id) ON DELETE SET NULL,
  cheque_verified_at timestamp with time zone,
  contract_version varchar(20) NOT NULL,
  contract_text jsonb NOT NULL,
  contract_signed_at timestamp with time zone,
  signature_evidence text,
  assigned_at timestamp with time zone,
  assigned_bank varchar(120),
  net_funded bigint,
  funding_percent_annual numeric(6, 3),
  -- Set when the cheque is cleared or handed back, or the order is cancelled without one: the credit is free again.
  released_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS cheque_plan_orders_one_open_per_user ON cheque_plan_orders (user_id) WHERE released_at IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS cheque_plan_orders_paid_idx ON cheque_plan_orders (upfront_paid_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS cheque_plan_entries (
  id serial PRIMARY KEY,
  order_id integer REFERENCES cheque_plan_orders(order_id) ON DELETE RESTRICT,
  kind varchar(24) NOT NULL,
  amount bigint DEFAULT 0 NOT NULL,
  occurred_at timestamp with time zone DEFAULT now() NOT NULL,
  document text,
  note text,
  actor_id integer REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS cheque_plan_entries_order_idx ON cheque_plan_entries (order_id, occurred_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS cheque_plan_entries_kind_idx ON cheque_plan_entries (kind, occurred_at);
