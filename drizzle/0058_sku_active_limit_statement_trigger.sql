-- The per-row limit check cached a plan built while "sku" looked empty, so a bulk import
-- re-scanned every live SKU of the tenant for each inserted row (O(n^2) on 50,000 SKUs).
-- Checking once per statement over the transition table keeps the same rule (max 100 active SKUs per product).
-- EXECUTE re-plans on every statement, so the plan follows the table's real size instead of a cached one.
DROP TRIGGER IF EXISTS sku_max_active_per_product_trg ON "sku";
--> statement-breakpoint
DROP FUNCTION IF EXISTS sku_max_active_per_product();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION sku_max_active_per_product_stmt() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_over boolean;
BEGIN
  EXECUTE $q$
    SELECT EXISTS (
      SELECT 1
      FROM (
        SELECT DISTINCT tenant_id, product_id
        FROM new_rows
        WHERE is_active = true AND deleted_at IS NULL
      ) n
      JOIN sku s ON s.tenant_id = n.tenant_id AND s.product_id = n.product_id
      WHERE s.is_active = true AND s.deleted_at IS NULL
      GROUP BY n.tenant_id, n.product_id
      HAVING count(*) > 100
    )
  $q$ INTO v_over;
  IF v_over THEN
    RAISE EXCEPTION 'product cannot have more than 100 active SKUs';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS sku_max_active_per_product_ins_trg ON "sku";
--> statement-breakpoint
CREATE TRIGGER sku_max_active_per_product_ins_trg
  AFTER INSERT ON "sku"
  REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION sku_max_active_per_product_stmt();
--> statement-breakpoint
DROP TRIGGER IF EXISTS sku_max_active_per_product_upd_trg ON "sku";
--> statement-breakpoint
CREATE TRIGGER sku_max_active_per_product_upd_trg
  AFTER UPDATE ON "sku"
  REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION sku_max_active_per_product_stmt();
