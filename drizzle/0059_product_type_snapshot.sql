-- touches-existing-data
-- Product type snapshot on sale_line / bill_item and the "sellable" flag on product (BR-CAT-044, BR-CAT-046).
ALTER TABLE "product" ADD COLUMN "is_sellable" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "product" ADD CONSTRAINT "ck_product__sellable_retail_only" CHECK ("product"."product_type" = 'RETAIL' OR "product"."is_sellable");--> statement-breakpoint
ALTER TABLE "sale_line" ADD COLUMN "product_type" text;--> statement-breakpoint
ALTER TABLE "sale_line" ADD COLUMN "track_stock" boolean;--> statement-breakpoint
ALTER TABLE "bill_item" ADD COLUMN "product_type" text;--> statement-breakpoint
ALTER TABLE "bill_item" ADD COLUMN "track_stock" boolean;--> statement-breakpoint
-- The migrator role is NOBYPASSRLS and tables use FORCE RLS: lift FORCE only for the backfill.
ALTER TABLE "sale_line" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bill_item" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
UPDATE "sale_line" AS sl
SET "product_type" = p."product_type", "track_stock" = p."track_stock"
FROM "sku" AS s
JOIN "product" AS p ON p."tenant_id" = s."tenant_id" AND p."id" = s."product_id"
WHERE sl."line_kind" <> 'SHARE'
  AND s."tenant_id" = sl."tenant_id"
  AND s."id" = sl."sku_id";--> statement-breakpoint
UPDATE "bill_item" AS bi
SET "product_type" = p."product_type", "track_stock" = p."track_stock"
FROM "sku" AS s
JOIN "product" AS p ON p."tenant_id" = s."tenant_id" AND p."id" = s."product_id"
WHERE s."tenant_id" = bi."tenant_id"
  AND s."id" = bi."sku_id";--> statement-breakpoint
ALTER TABLE "sale_line" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bill_item" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bill_item" ALTER COLUMN "product_type" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "bill_item" ALTER COLUMN "track_stock" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "sale_line" ADD CONSTRAINT "ck_sale_line__product_type" CHECK (product_type IS NULL OR product_type IN ('RETAIL', 'MENU_FNB'));--> statement-breakpoint
ALTER TABLE "sale_line" ADD CONSTRAINT "ck_sale_line__type_snapshot" CHECK ("sale_line"."line_kind" = 'SHARE' OR ("sale_line"."product_type" IS NOT NULL AND "sale_line"."track_stock" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "bill_item" ADD CONSTRAINT "ck_bill_item__product_type" CHECK (product_type IN ('RETAIL', 'MENU_FNB'));
