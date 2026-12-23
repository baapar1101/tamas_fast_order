-- When Tamas Market staff last corrected an order (items, prices, payment): the customer sees it as the final invoice.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS edited_at timestamp with time zone;
