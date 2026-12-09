-- touches-existing-data
ALTER TABLE "goods_receipt" ADD COLUMN "supplier_is_pkp" boolean;--> statement-breakpoint
ALTER TABLE "goods_receipt" ADD COLUMN "prices_include_ppn" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "goods_receipt_line" ADD COLUMN "line_value_input" bigint;--> statement-breakpoint
ALTER TABLE "goods_receipt_line" ADD COLUMN "doc_discount_alloc_input" bigint;--> statement-breakpoint
ALTER TABLE "supplier" ADD COLUMN "is_pkp" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- The migrator role is NOBYPASSRLS and tables use FORCE RLS: lift FORCE only for the backfill.
ALTER TABLE "goods_receipt" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "goods_receipt_line" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- Posted lines are guarded against UPDATE; the guard is lifted only for this backfill.
ALTER TABLE "goods_receipt_line" DISABLE TRIGGER "trg_goods_receipt_line__posted_guard";--> statement-breakpoint
-- BR-STK-048: old posted receipts with PPN came from PKP suppliers.
UPDATE "goods_receipt" SET "supplier_is_pkp" = ("ppn_amount" > 0) WHERE "status" = 'POSTED';--> statement-breakpoint
-- Typed gross value: rows priced by total have no unit cost.
UPDATE "goods_receipt_line" SET "line_value_input" = "line_value" WHERE "unit_cost" IS NULL;--> statement-breakpoint
-- Typed manual document-discount allocation.
UPDATE "goods_receipt_line" AS l SET "doc_discount_alloc_input" = l."doc_discount_alloc"
FROM "goods_receipt" AS g
WHERE g."tenant_id" = l."tenant_id" AND g."id" = l."goods_receipt_id" AND g."alloc_mode" = 'MANUAL';--> statement-breakpoint
ALTER TABLE "goods_receipt_line" ENABLE TRIGGER "trg_goods_receipt_line__posted_guard";--> statement-breakpoint
ALTER TABLE "goods_receipt_line" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "goods_receipt" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "goods_receipt" ADD CONSTRAINT "ck_goods_receipt__supplier_pkp_posted" CHECK ("goods_receipt"."status" <> 'POSTED' OR "goods_receipt"."supplier_is_pkp" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "goods_receipt" ADD CONSTRAINT "ck_goods_receipt__supplier_pkp_ppn" CHECK ("goods_receipt"."supplier_is_pkp" IS NULL OR "goods_receipt"."supplier_is_pkp" OR ("goods_receipt"."ppn_amount" = 0 AND NOT "goods_receipt"."prices_include_ppn"));--> statement-breakpoint
ALTER TABLE "goods_receipt_line" ADD CONSTRAINT "ck_goods_receipt_line__line_value_input" CHECK ("goods_receipt_line"."line_value_input" IS NULL OR "goods_receipt_line"."line_value_input" >= 0);--> statement-breakpoint
ALTER TABLE "goods_receipt_line" ADD CONSTRAINT "ck_goods_receipt_line__doc_discount_alloc_input" CHECK ("goods_receipt_line"."doc_discount_alloc_input" IS NULL OR "goods_receipt_line"."doc_discount_alloc_input" >= 0);--> statement-breakpoint
ALTER TABLE "supplier" ADD CONSTRAINT "ck_supplier__system_not_pkp" CHECK (NOT "supplier"."is_system" OR NOT "supplier"."is_pkp");
