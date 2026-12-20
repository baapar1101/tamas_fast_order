-- Invoices placed by customers must be paid (or get a payment step) within 10 minutes.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_due_at timestamp with time zone;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS orders_payment_due_idx ON orders (payment_due_at) WHERE payment_due_at IS NOT NULL;
