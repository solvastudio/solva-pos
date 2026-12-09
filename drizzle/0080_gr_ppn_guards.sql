-- BR-STK-048/050: new goods receipt columns are writable by the app role while the receipt is a draft.
GRANT UPDATE ("supplier_is_pkp", "prices_include_ppn") ON "goods_receipt" TO solva_app;
--> statement-breakpoint
-- Posting in include-PPN mode rewrites the gross line value from the typed input.
GRANT UPDATE ("line_value", "line_value_input", "doc_discount_alloc_input") ON "goods_receipt_line" TO solva_app;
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
--> statement-breakpoint
