-- Orders take stock when they are confirmed, not when they are placed, and have no payment deadline.
-- Give back what orders still waiting for confirmation hold; invoices in a paid reservation basket keep theirs.
-- Older waiting orders only stop holding: their stock was counted again since (some predate the products here),
-- so adding their units would create stock that does not exist.
WITH held AS (
  SELECT r.product_id,
    coalesce(sum(r.quantity) FILTER (WHERE r.warehouse = 'kerman'), 0)::int AS kerman,
    coalesce(sum(r.quantity) FILTER (WHERE r.warehouse = 'tehran'), 0)::int AS tehran,
    coalesce(sum(r.quantity) FILTER (WHERE r.warehouse = 'site'), 0)::int AS site
  FROM inventory_reservations r
  JOIN orders o ON o.id = r.order_id
  WHERE r.status = 'reserved' AND o.status = 'new'
    AND o.created_at >= '2026-12-21'
    AND NOT EXISTS (SELECT 1 FROM settlement_group_orders g WHERE g.order_id = o.id)
  GROUP BY r.product_id
)
UPDATE products p SET
  kerman_stock = p.kerman_stock + held.kerman,
  tehran_stock = p.tehran_stock + held.tehran,
  stock = CASE WHEN p.kerman_stock + p.tehran_stock + held.kerman + held.tehran > 0
    THEN p.kerman_stock + p.tehran_stock + held.kerman + held.tehran
    ELSE p.stock + held.site END,
  updated_at = now()
FROM held WHERE p.id = held.product_id;
--> statement-breakpoint
UPDATE inventory_reservations r SET status = 'released', released_at = now(), updated_at = now()
FROM orders o
WHERE o.id = r.order_id AND r.status = 'reserved' AND o.status = 'new'
  AND NOT EXISTS (SELECT 1 FROM settlement_group_orders g WHERE g.order_id = o.id);
--> statement-breakpoint
UPDATE orders SET payment_due_at = NULL WHERE payment_due_at IS NOT NULL;
