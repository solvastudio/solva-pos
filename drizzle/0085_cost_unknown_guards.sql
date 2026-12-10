-- touches-existing-data
-- BR-HPP-014: balances that already hold a value have a known cost. New rows default to unknown.
-- The migrator role is NOBYPASSRLS and tables use FORCE RLS: lift FORCE only for the backfill.
ALTER TABLE "stock_balance" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
UPDATE "stock_balance" SET "cost_unknown" = false WHERE "inventory_value" <> 0 OR "ref_value" <> 0;
--> statement-breakpoint
ALTER TABLE "stock_balance" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "stock_balance" ADD CONSTRAINT "ck_stock_balance__unknown_value" CHECK (NOT "cost_unknown" OR "inventory_value" = 0);
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_cost_backfill__tenant_id_id" ON "cost_backfill" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "cost_backfill" ADD CONSTRAINT "fk_cost_backfill__tenant" FOREIGN KEY ("tenant_id") REFERENCES "tenant" ("id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "cost_backfill" ADD CONSTRAINT "fk_cost_backfill__outlet" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "cost_backfill" ADD CONSTRAINT "fk_cost_backfill__sku" FOREIGN KEY ("tenant_id", "sku_id") REFERENCES "sku" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "cost_backfill" ADD CONSTRAINT "fk_cost_backfill__created_by" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "app_user" ("tenant_id", "id") MATCH SIMPLE ON DELETE NO ACTION;
--> statement-breakpoint
-- Append-only ledger: tenant RLS with SELECT and INSERT policies only.
SELECT solva_enable_tenant_rls_append_only('cost_backfill');
--> statement-breakpoint
CREATE TRIGGER cost_backfill_immutable
  BEFORE UPDATE OR DELETE ON "cost_backfill"
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER cost_backfill_no_truncate
  BEFORE TRUNCATE ON "cost_backfill"
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint
REVOKE ALL ON "cost_backfill" FROM solva_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON "cost_backfill" TO solva_app;
--> statement-breakpoint
-- R-02 needs to know which balances have no cost or an estimated cost. New columns go last.
CREATE OR REPLACE VIEW "v_stock_valuation" WITH (security_invoker = true) AS
  SELECT COALESCE(sb."tenant_id", it."tenant_id") AS "tenant_id",
         COALESCE(sb."outlet_id", it."outlet_id") AS "outlet_id",
         COALESCE(sb."sku_id", it."sku_id") AS "sku_id",
         COALESCE(sb."qty", 0) AS "qty",
         COALESCE(sb."inventory_value", 0) AS "inventory_value",
         (COALESCE(sb."qty", 0) < 0) AS "is_negative",
         COALESCE(it."qty_in_transit", 0) AS "qty_in_transit",
         COALESCE(it."value_in_transit", 0) AS "value_in_transit",
         COALESCE(sb."cost_unknown", false) AS "cost_unknown",
         COALESCE(sb."cost_estimated", false) AS "cost_estimated"
  FROM "stock_balance" sb
  FULL OUTER JOIN "v_in_transit" it
    ON it."tenant_id" = sb."tenant_id" AND it."outlet_id" = sb."outlet_id" AND it."sku_id" = sb."sku_id";
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "solva_guard_posted_goods_receipt"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" = 'CANCELED' THEN
    RAISE EXCEPTION 'canceled goods receipt % is immutable', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" = 'POSTED' AND (
       NEW."status" IS DISTINCT FROM OLD."status"
    OR NEW."outlet_id" IS DISTINCT FROM OLD."outlet_id"
    OR NEW."kind" IS DISTINCT FROM OLD."kind"
    OR NEW."business_date" IS DISTINCT FROM OLD."business_date"
    OR NEW."posted_at" IS DISTINCT FROM OLD."posted_at"
    OR NEW."posted_by" IS DISTINCT FROM OLD."posted_by"
    OR NEW."is_pkp" IS DISTINCT FROM OLD."is_pkp"
    OR NEW."supplier_is_pkp" IS DISTINCT FROM OLD."supplier_is_pkp"
    OR NEW."prices_include_ppn" IS DISTINCT FROM OLD."prices_include_ppn"
    OR NEW."gross_total" IS DISTINCT FROM OLD."gross_total"
    OR NEW."line_discount_total" IS DISTINCT FROM OLD."line_discount_total"
    OR NEW."doc_discount_type" IS DISTINCT FROM OLD."doc_discount_type"
    OR NEW."doc_discount_pct" IS DISTINCT FROM OLD."doc_discount_pct"
    OR NEW."doc_discount_input" IS DISTINCT FROM OLD."doc_discount_input"
    OR NEW."doc_discount_amount" IS DISTINCT FROM OLD."doc_discount_amount"
    OR NEW."charges_total" IS DISTINCT FROM OLD."charges_total"
    OR NEW."ppn_amount" IS DISTINCT FROM OLD."ppn_amount"
    OR NEW."invoice_total" IS DISTINCT FROM OLD."invoice_total"
    OR NEW."alloc_mode" IS DISTINCT FROM OLD."alloc_mode"
    OR NEW."total_value" IS DISTINCT FROM OLD."total_value"
  ) THEN
    RAISE EXCEPTION 'posted goods receipt % financial columns are immutable', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
