CREATE TABLE "production_bom" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_at" timestamptz DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"deleted_at" timestamptz,
	"output_sku_id" uuid NOT NULL,
	"std_yield_qty" numeric(18, 4) NOT NULL,
	"note" text,
	CONSTRAINT "uq_production_bom__tenant_id_id" UNIQUE("tenant_id","id"),
	CONSTRAINT "ck_production_bom__yield" CHECK ("production_bom"."std_yield_qty" > 0),
	CONSTRAINT "ck_production_bom__note_len" CHECK ("production_bom"."note" IS NULL OR char_length("production_bom"."note") <= 200)
);
--> statement-breakpoint
CREATE TABLE "production_bom_item" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_at" timestamptz DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"deleted_at" timestamptz,
	"bom_id" uuid NOT NULL,
	"ingredient_sku_id" uuid NOT NULL,
	"qty" numeric(18, 4) NOT NULL,
	CONSTRAINT "uq_production_bom_item__tenant_id_id" UNIQUE("tenant_id","id"),
	CONSTRAINT "uq_production_bom_item__bom_ingredient" UNIQUE("bom_id","ingredient_sku_id"),
	CONSTRAINT "ck_production_bom_item__qty" CHECK ("production_bom_item"."qty" > 0)
);
--> statement-breakpoint
CREATE TABLE "production_order" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"outlet_id" uuid NOT NULL,
	"doc_no" text NOT NULL,
	"status" text NOT NULL,
	"business_date" date NOT NULL,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_at" timestamptz DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	"posted_at" timestamptz,
	"posted_by" uuid,
	"note" text,
	"cancel_reason" text,
	"canceled_at" timestamptz,
	"canceled_by" uuid,
	"outlet_timezone" text NOT NULL,
	"bom_id" uuid,
	"output_sku_id" uuid NOT NULL,
	"std_yield_qty" numeric(18, 4),
	"output_qty" numeric(18, 4) NOT NULL,
	"total_input_value" bigint,
	CONSTRAINT "uq_production_order__doc_no" UNIQUE("tenant_id","doc_no"),
	CONSTRAINT "uq_production_order__tenant_id_id" UNIQUE("tenant_id","id"),
	CONSTRAINT "ck_production_order__status" CHECK ("production_order"."status" IN ('DRAFT', 'POSTED', 'CANCELED')),
	CONSTRAINT "ck_production_order__cancel_reason" CHECK ("production_order"."cancel_reason" IS NULL OR char_length("production_order"."cancel_reason") BETWEEN 1 AND 200),
	CONSTRAINT "ck_production_order__canceled" CHECK ("production_order"."status" <> 'CANCELED' OR ("production_order"."cancel_reason" IS NOT NULL AND "production_order"."canceled_at" IS NOT NULL AND "production_order"."canceled_by" IS NOT NULL)),
	CONSTRAINT "ck_production_order__output_qty" CHECK ("production_order"."output_qty" > 0),
	CONSTRAINT "ck_production_order__std_yield" CHECK ("production_order"."std_yield_qty" IS NULL OR "production_order"."std_yield_qty" > 0),
	CONSTRAINT "ck_production_order__outlet_timezone" CHECK ("production_order"."outlet_timezone" IN ('Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura'))
);
--> statement-breakpoint
CREATE TABLE "production_order_line" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"production_order_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"sku_id" uuid NOT NULL,
	"std_qty" numeric(18, 4),
	"qty" numeric(18, 4) NOT NULL,
	"value_delta" bigint,
	CONSTRAINT "uq_production_order_line__tenant_id_id" UNIQUE("tenant_id","id"),
	CONSTRAINT "uq_production_order_line__line_no" UNIQUE("production_order_id","line_no"),
	CONSTRAINT "uq_production_order_line__sku" UNIQUE("production_order_id","sku_id"),
	CONSTRAINT "ck_production_order_line__line_no" CHECK ("production_order_line"."line_no" > 0),
	CONSTRAINT "ck_production_order_line__qty" CHECK ("production_order_line"."qty" > 0),
	CONSTRAINT "ck_production_order_line__std_qty" CHECK ("production_order_line"."std_qty" IS NULL OR "production_order_line"."std_qty" > 0),
	CONSTRAINT "ck_production_order_line__value_sign" CHECK ("production_order_line"."value_delta" IS NULL OR "production_order_line"."value_delta" <= 0)
);
--> statement-breakpoint
ALTER TABLE "cogs_adjustment" DROP CONSTRAINT "ck_cogs_adjustment__source_type";--> statement-breakpoint
ALTER TABLE "stock_adjustment" DROP CONSTRAINT "ck_stock_adjustment__reason";--> statement-breakpoint
ALTER TABLE "stock_movement" DROP CONSTRAINT "ck_stock_movement__movement_type";--> statement-breakpoint
ALTER TABLE "stock_movement" DROP CONSTRAINT "ck_stock_movement__source_type";--> statement-breakpoint
ALTER TABLE "stock_adjustment" ADD COLUMN "production_order_id" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_production_bom__output_sku" ON "production_bom" USING btree ("tenant_id","output_sku_id") WHERE "production_bom"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "ix_production_order__outlet_date" ON "production_order" USING btree ("tenant_id","outlet_id","business_date");--> statement-breakpoint
ALTER TABLE "cogs_adjustment" ADD CONSTRAINT "ck_cogs_adjustment__source_type" CHECK ("cogs_adjustment"."source_type" IN ('SALE_LINE', 'CREDIT_NOTE_LINE', 'GR_LINE', 'TRANSFER_LINE', 'STOCKTAKE_LINE', 'GRA_LINE', 'GRR_LINE', 'ADJ_LINE', 'PRODUCTION_LINE', 'PRODUCTION_OUTPUT', 'COST_BACKFILL'));--> statement-breakpoint
ALTER TABLE "stock_adjustment" ADD CONSTRAINT "ck_stock_adjustment__production_link" CHECK (("stock_adjustment"."reason" = 'KOREKSI_PRODUKSI') = ("stock_adjustment"."production_order_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "stock_adjustment" ADD CONSTRAINT "ck_stock_adjustment__reason" CHECK ("stock_adjustment"."reason" IN ('RUSAK', 'KEDALUWARSA', 'KONSUMSI_INTERNAL', 'SAMPEL_PROMO', 'HILANG', 'DITEMUKAN', 'LAINNYA', 'KOREKSI_PRODUKSI'));--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "ck_stock_movement__movement_type" CHECK ("stock_movement"."movement_type" IN ('SALE', 'SALE_VOID', 'RETURN_IN', 'GR_IN', 'TRANSFER_OUT', 'TRANSFER_IN', 'ADJUSTMENT', 'RECIPE_CONSUMPTION', 'VALUE_ADJUSTMENT', 'GR_ADJUSTMENT', 'PURCHASE_RETURN', 'STOCK_ADJUSTMENT', 'PRODUCTION_CONSUME', 'PRODUCTION_OUTPUT'));--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "ck_stock_movement__source_type" CHECK ("stock_movement"."source_type" IN ('SALE_LINE', 'CREDIT_NOTE_LINE', 'GR_LINE', 'TRANSFER_LINE', 'STOCKTAKE_LINE', 'GRA_LINE', 'GRR_LINE', 'ADJ_LINE', 'PRODUCTION_LINE', 'PRODUCTION_OUTPUT', 'COST_BACKFILL'));