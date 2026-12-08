CREATE TABLE "cogs_adjustment" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"outlet_id" uuid NOT NULL,
	"processed_at" timestamptz DEFAULT now() NOT NULL,
	"occurred_at" timestamptz NOT NULL,
	"business_date" date NOT NULL,
	"sku_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"source_type" text NOT NULL,
	"source_id" uuid NOT NULL,
	"created_by" uuid,
	CONSTRAINT "uq_cogs_adjustment__source" UNIQUE("tenant_id","source_type","source_id","sku_id"),
	CONSTRAINT "ck_cogs_adjustment__amount" CHECK ("cogs_adjustment"."amount" <> 0),
	CONSTRAINT "ck_cogs_adjustment__source_type" CHECK ("cogs_adjustment"."source_type" IN ('SALE_LINE', 'CREDIT_NOTE_LINE', 'GR_LINE', 'TRANSFER_LINE', 'STOCKTAKE_LINE', 'GRA_LINE', 'GRR_LINE', 'ADJ_LINE'))
);
--> statement-breakpoint
ALTER TABLE "stock_movement" DROP CONSTRAINT "ck_stock_movement__movement_type";--> statement-breakpoint
ALTER TABLE "stock_movement" DROP CONSTRAINT "ck_stock_movement__source_type";--> statement-breakpoint
ALTER TABLE "stock_movement" DROP CONSTRAINT "ck_stock_movement__qty_delta";--> statement-breakpoint
ALTER TABLE "stock_movement" DROP CONSTRAINT "ck_stock_movement__sign";--> statement-breakpoint
CREATE INDEX "ix_cogs_adjustment__sku_time" ON "cogs_adjustment" USING btree ("tenant_id","outlet_id","sku_id","processed_at");--> statement-breakpoint
CREATE INDEX "ix_cogs_adjustment__business_date" ON "cogs_adjustment" USING btree ("tenant_id","outlet_id","business_date");--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "ck_stock_movement__value_adjustment_qty" CHECK ("stock_movement"."movement_type" <> 'VALUE_ADJUSTMENT' OR "stock_movement"."qty_delta" = 0);--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "ck_stock_movement__movement_type" CHECK ("stock_movement"."movement_type" IN ('SALE', 'SALE_VOID', 'RETURN_IN', 'GR_IN', 'TRANSFER_OUT', 'TRANSFER_IN', 'ADJUSTMENT', 'RECIPE_CONSUMPTION', 'VALUE_ADJUSTMENT', 'GR_ADJUSTMENT', 'PURCHASE_RETURN', 'STOCK_ADJUSTMENT'));--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "ck_stock_movement__source_type" CHECK ("stock_movement"."source_type" IN ('SALE_LINE', 'CREDIT_NOTE_LINE', 'GR_LINE', 'TRANSFER_LINE', 'STOCKTAKE_LINE', 'GRA_LINE', 'GRR_LINE', 'ADJ_LINE'));--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "ck_stock_movement__qty_delta" CHECK (("stock_movement"."qty_delta" <> 0 OR "stock_movement"."movement_type" = 'VALUE_ADJUSTMENT') AND "stock_movement"."qty_delta" = trunc("stock_movement"."qty_delta", 4));--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "ck_stock_movement__sign" CHECK (("stock_movement"."qty_delta" > 0 AND "stock_movement"."value_delta" >= 0) OR ("stock_movement"."qty_delta" < 0 AND "stock_movement"."value_delta" <= 0) OR "stock_movement"."value_delta" = 0 OR "stock_movement"."qty_delta" = 0);