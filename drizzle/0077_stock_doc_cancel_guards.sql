-- BR-STK-045: cancel columns are writable by the app role.
GRANT UPDATE (status, cancel_reason, canceled_at, canceled_by, updated_at) ON "goods_receipt" TO solva_app;
--> statement-breakpoint
GRANT UPDATE (status, cancel_reason, canceled_at, canceled_by, updated_at) ON "gr_adjustment" TO solva_app;
--> statement-breakpoint
GRANT UPDATE (status, cancel_reason, canceled_at, canceled_by, updated_at) ON "purchase_return" TO solva_app;
--> statement-breakpoint
GRANT UPDATE (status, cancel_reason, canceled_at, canceled_by, updated_at) ON "stock_adjustment" TO solva_app;
--> statement-breakpoint
GRANT UPDATE (status, cancel_reason, canceled_at, canceled_by, updated_at) ON "transfer" TO solva_app;
--> statement-breakpoint
GRANT UPDATE (status, cancel_reason, canceled_at, canceled_by, updated_at) ON "stocktake" TO solva_app;
--> statement-breakpoint
-- BR-STK-022/045: POSTED keeps financial columns; CANCELED is fully immutable.
CREATE OR REPLACE FUNCTION "solva_guard_posted_goods_receipt"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" = 'CANCELED' THEN
    RAISE EXCEPTION 'canceled goods receipt % is immutable', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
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
CREATE OR REPLACE FUNCTION "solva_guard_posted_gr_child"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  parent_status text;
BEGIN
  SELECT "status" INTO parent_status FROM "goods_receipt"
    WHERE "tenant_id" = OLD."tenant_id" AND "id" = OLD."goods_receipt_id";
  IF parent_status IN ('POSTED', 'CANCELED') THEN
    RAISE EXCEPTION 'goods receipt % is %; its lines and charges are immutable', OLD."goods_receipt_id", parent_status
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "solva_guard_posted_doc"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" IN ('POSTED', 'CANCELED') THEN
    RAISE EXCEPTION '% document % is immutable', lower(OLD."status"), OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "solva_guard_posted_doc_child"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  parent_status text;
BEGIN
  EXECUTE format('SELECT "status" FROM %I WHERE "tenant_id" = $1 AND "id" = $2', TG_ARGV[0])
    INTO parent_status
    USING OLD."tenant_id", (to_jsonb(OLD) ->> TG_ARGV[1])::uuid;
  IF parent_status IN ('POSTED', 'CANCELED') THEN
    RAISE EXCEPTION 'parent document of % is %; its lines are immutable', OLD."id", lower(parent_status) USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- Transfer and stocktake have their own lifecycles; only the CANCELED state is locked here.
CREATE OR REPLACE FUNCTION "solva_guard_canceled_doc"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" = 'CANCELED' THEN
    RAISE EXCEPTION 'canceled document % is immutable', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "trg_transfer__canceled_guard" BEFORE UPDATE ON "transfer"
  FOR EACH ROW EXECUTE FUNCTION "solva_guard_canceled_doc"();
--> statement-breakpoint
CREATE TRIGGER "trg_stocktake__canceled_guard" BEFORE UPDATE ON "stocktake"
  FOR EACH ROW EXECUTE FUNCTION "solva_guard_canceled_doc"();
