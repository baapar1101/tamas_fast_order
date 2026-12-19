-- Consolidated reservation & settlement baskets.
CREATE TABLE settlement_groups (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status varchar(20) NOT NULL DEFAULT 'open',
  first_reserved_at timestamp with time zone NOT NULL,
  deadline timestamp with time zone NOT NULL,
  last_invoice_added_at timestamp with time zone NOT NULL,
  terms_version varchar(20) NOT NULL,
  terms_accepted_at timestamp with time zone NOT NULL,
  settled_at timestamp with time zone,
  settled_by integer REFERENCES users(id) ON DELETE SET NULL,
  closed_at timestamp with time zone,
  close_reason text,
  refund_due_at timestamp with time zone,
  refunded_at timestamp with time zone,
  refund_amount bigint NOT NULL DEFAULT 0,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX settlement_groups_one_open_per_user ON settlement_groups (user_id) WHERE status = 'open';
--> statement-breakpoint
CREATE INDEX settlement_groups_status_deadline_idx ON settlement_groups (status, deadline);
--> statement-breakpoint
CREATE TABLE settlement_group_orders (
  group_id integer NOT NULL REFERENCES settlement_groups(id) ON DELETE CASCADE,
  order_id integer NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  upfront_due bigint NOT NULL,
  minimum_deposit bigint NOT NULL,
  added_at timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, order_id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX settlement_group_orders_order_key ON settlement_group_orders (order_id);
--> statement-breakpoint
CREATE TABLE settlement_payments (
  id serial PRIMARY KEY,
  group_id integer REFERENCES settlement_groups(id) ON DELETE CASCADE,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind varchar(12) NOT NULL,
  method varchar(20) NOT NULL,
  amount bigint NOT NULL,
  status varchar(12) NOT NULL DEFAULT 'pending',
  payment_id integer REFERENCES payments(id) ON DELETE SET NULL,
  order_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  allocations jsonb NOT NULL DEFAULT '[]'::jsonb,
  reference varchar(200),
  note text,
  terms_version varchar(20),
  created_by integer REFERENCES users(id) ON DELETE SET NULL,
  confirmed_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX settlement_payments_group_idx ON settlement_payments (group_id);
--> statement-breakpoint
CREATE INDEX settlement_payments_user_idx ON settlement_payments (user_id);
--> statement-breakpoint
CREATE TABLE settlement_extensions (
  id serial PRIMARY KEY,
  group_id integer NOT NULL REFERENCES settlement_groups(id) ON DELETE CASCADE,
  admin_id integer REFERENCES users(id) ON DELETE SET NULL,
  old_deadline timestamp with time zone NOT NULL,
  new_deadline timestamp with time zone NOT NULL,
  reason text NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX settlement_extensions_group_idx ON settlement_extensions (group_id);
--> statement-breakpoint
CREATE TABLE settlement_bans (
  user_id integer PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  group_id integer REFERENCES settlement_groups(id) ON DELETE SET NULL,
  reason text NOT NULL,
  banned_at timestamp with time zone NOT NULL DEFAULT now(),
  lifted_at timestamp with time zone,
  lifted_by integer REFERENCES users(id) ON DELETE SET NULL,
  lift_reason text
);
--> statement-breakpoint
ALTER TABLE credit_cheques ADD COLUMN settlement_group_id integer REFERENCES settlement_groups(id) ON DELETE SET NULL;
