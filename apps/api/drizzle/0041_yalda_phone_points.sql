-- Phones now earn Yalda points. Phone lines placed in the Yalda window before
-- that change were frozen at 0; give them the product's points so those
-- customers enter the board. Cancelled and deleted orders are left alone.
UPDATE order_items AS oi
SET campaign_points = p.campaign_points
FROM orders AS o, products AS p, categories AS c
WHERE oi.order_id = o.id
  AND p.product_id = oi.product_id
  AND c.id = p.category_id
  AND (trim(c.fa_name) = 'گوشی موبایل' OR lower(trim(c.name)) = 'mobile phones')
  AND oi.campaign_points = 0
  AND p.campaign_points > 0
  AND o.deleted_at IS NULL
  AND o.status <> 'cancelled'
  AND o.created_at >= '2026-12-11T21:30:00Z'
  AND o.created_at < '2026-12-26T20:29:00Z';
