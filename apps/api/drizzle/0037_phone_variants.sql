-- Link the existing colour SKUs to a sellable root with the same full phone title.
WITH phone_rows AS (
  SELECT p.*,
         lower(regexp_replace(trim(p.title), '[[:space:]]+', ' ', 'g')) AS title_key,
         nullif(lower(regexp_replace(trim(p.model), '[[:space:]]+', ' ', 'g')), '') AS model_key,
         EXISTS (SELECT 1 FROM products child WHERE child.parent_product_id = p.product_id AND child.deleted_at IS NULL) AS has_children
  FROM products p
  JOIN categories c ON c.id = p.category_id
  WHERE (lower(trim(c.name)) = 'mobile phones' OR trim(c.fa_name) = 'گوشی موبایل')
    AND p.deleted_at IS NULL AND p.brand_id IS NOT NULL AND p.type = 'physical'
    AND p.title ~ '[0-9]+[[:space:]]*/[[:space:]]*[0-9]+'
), families AS (
  SELECT category_id, brand_id, title_key,
         (array_agg(product_id ORDER BY
           (status = 'active' AND price > 0 AND greatest(stock, kerman_stock, tehran_stock) > 0) DESC,
           (status = 'active') DESC,
           (coalesce(nullif(trim(color), ''), nullif(trim(color_en), '')) IS NOT NULL) DESC,
           (price > 0) DESC, id))[1] AS root_id
  FROM phone_rows
  GROUP BY category_id, brand_id, title_key
  HAVING count(*) > 1 AND count(DISTINCT model_key) <= 1
    AND bool_and(nullif(parent_product_id, '') IS NULL AND NOT has_children)
)
UPDATE products p
SET parent_product_id = families.root_id
FROM phone_rows r
JOIN families USING (category_id, brand_id, title_key)
WHERE p.id = r.id AND p.product_id <> families.root_id;
