-- Composite unique keys used as targets of composite FKs (SCHEMA §5.4).
CREATE UNIQUE INDEX "uq_goods_receipt_line__tenant_id_id" ON "goods_receipt_line" ("tenant_id", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_goods_receipt_charge__tenant_id_id" ON "goods_receipt_charge" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "goods_receipt_charge" ADD CONSTRAINT "fk_goods_receipt_charge__tenant" FOREIGN KEY ("tenant_id") REFERENCES "tenant" ("id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "goods_receipt_charge" ADD CONSTRAINT "fk_goods_receipt_charge__receipt" FOREIGN KEY ("tenant_id", "goods_receipt_id") REFERENCES "goods_receipt" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
SELECT solva_enable_tenant_rls('goods_receipt_charge');
--> statement-breakpoint
SELECT solva_grant_app('goods_receipt_charge', 'SELECT, INSERT, DELETE');
--> statement-breakpoint
-- Draft lines are replaced as a whole on save; computed columns are recalculated at posting.
GRANT DELETE ON "goods_receipt_line" TO solva_app;
--> statement-breakpoint
GRANT UPDATE (line_discount, line_net, doc_discount_alloc, charge_alloc, taxable, ppn_alloc, cost_value) ON "goods_receipt_line" TO solva_app;
--> statement-breakpoint
GRANT UPDATE (no_invoice_reason, supplier_invoice_date, is_pkp, gross_total, line_discount_total, doc_discount_type, doc_discount_pct, doc_discount_input, doc_discount_amount, charges_total, ppn_amount, invoice_total, alloc_mode) ON "goods_receipt" TO solva_app;
--> statement-breakpoint
-- BR-STK-022: a POSTED goods receipt keeps its financial columns; only header info may change.
CREATE OR REPLACE FUNCTION "solva_guard_posted_goods_receipt"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" = 'POSTED' AND (
       NEW."status" IS DISTINCT FROM OLD."status"
    OR NEW."outlet_id" IS DISTINCT FROM OLD."outlet_id"
    OR NEW."business_date" IS DISTINCT FROM OLD."business_date"
    OR NEW."posted_at" IS DISTINCT FROM OLD."posted_at"
    OR NEW."posted_by" IS DISTINCT FROM OLD."posted_by"
    OR NEW."is_pkp" IS DISTINCT FROM OLD."is_pkp"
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
--> statement-breakpoint
CREATE TRIGGER "trg_goods_receipt__posted_guard" BEFORE UPDATE ON "goods_receipt"
  FOR EACH ROW EXECUTE FUNCTION "solva_guard_posted_goods_receipt"();
--> statement-breakpoint
-- Lines and charges of a POSTED goods receipt can no longer change.
CREATE OR REPLACE FUNCTION "solva_guard_posted_gr_child"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  parent_status text;
BEGIN
  SELECT "status" INTO parent_status FROM "goods_receipt"
    WHERE "tenant_id" = OLD."tenant_id" AND "id" = OLD."goods_receipt_id";
  IF parent_status = 'POSTED' THEN
    RAISE EXCEPTION 'goods receipt % is posted; its lines and charges are immutable', OLD."goods_receipt_id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "trg_goods_receipt_line__posted_guard" BEFORE UPDATE OR DELETE ON "goods_receipt_line"
  FOR EACH ROW EXECUTE FUNCTION "solva_guard_posted_gr_child"();
--> statement-breakpoint
CREATE TRIGGER "trg_goods_receipt_charge__posted_guard" BEFORE DELETE ON "goods_receipt_charge"
  FOR EACH ROW EXECUTE FUNCTION "solva_guard_posted_gr_child"();
