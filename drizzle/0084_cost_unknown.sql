CREATE TABLE "cost_backfill" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"outlet_id" uuid NOT NULL,
	"processed_at" timestamptz DEFAULT now() NOT NULL,
	"occurred_at" timestamptz NOT NULL,
	"business_date" date NOT NULL,
	"sku_id" uuid NOT NULL,
	"source_type" text NOT NULL,
	"source_id" uuid NOT NULL,
	"price_line_id" uuid NOT NULL,
	"borrowed_qty_stock" numeric(18, 4) NOT NULL,
	"borrowed_qty_gone" numeric(18, 4) NOT NULL,
	"borrowed_value" bigint NOT NULL,
	"created_by" uuid,
	CONSTRAINT "uq_cost_backfill__source" UNIQUE("tenant_id","source_type","source_id","sku_id"),
	CONSTRAINT "ck_cost_backfill__source_type" CHECK ("cost_backfill"."source_type" IN ('GR_LINE', 'TRANSFER_LINE', 'GRA_LINE', 'SALE_LINE', 'CREDIT_NOTE_LINE', 'COST_FILL')),
	CONSTRAINT "ck_cost_backfill__qty" CHECK ("cost_backfill"."borrowed_qty_stock" >= 0 AND "cost_backfill"."borrowed_qty_gone" >= 0)
);
--> statement-breakpoint
ALTER TABLE "cogs_adjustment" DROP CONSTRAINT "ck_cogs_adjustment__source_type";--> statement-breakpoint
ALTER TABLE "stock_movement" DROP CONSTRAINT "ck_stock_movement__cost_basis";--> statement-breakpoint
ALTER TABLE "stock_movement" DROP CONSTRAINT "ck_stock_movement__source_type";--> statement-breakpoint
ALTER TABLE "goods_receipt" ADD COLUMN "kind" text DEFAULT 'PURCHASE' NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_balance" ADD COLUMN "cost_unknown" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_balance" ADD COLUMN "uncosted_out_qty" numeric(18, 4) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_balance" ADD COLUMN "cost_estimated" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "ix_cost_backfill__price_line" ON "cost_backfill" USING btree ("tenant_id","price_line_id");--> statement-breakpoint
CREATE INDEX "ix_cost_backfill__sku_time" ON "cost_backfill" USING btree ("tenant_id","outlet_id","sku_id","processed_at");--> statement-breakpoint
ALTER TABLE "cogs_adjustment" ADD CONSTRAINT "ck_cogs_adjustment__source_type" CHECK ("cogs_adjustment"."source_type" IN ('SALE_LINE', 'CREDIT_NOTE_LINE', 'GR_LINE', 'TRANSFER_LINE', 'STOCKTAKE_LINE', 'GRA_LINE', 'GRR_LINE', 'ADJ_LINE', 'COST_BACKFILL'));--> statement-breakpoint
ALTER TABLE "goods_receipt" ADD CONSTRAINT "ck_goods_receipt__kind" CHECK ("goods_receipt"."kind" IN ('PURCHASE', 'OPENING'));--> statement-breakpoint
ALTER TABLE "stock_balance" ADD CONSTRAINT "ck_stock_balance__uncosted_out" CHECK ("stock_balance"."uncosted_out_qty" >= 0);--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "ck_stock_movement__cost_basis" CHECK ("stock_movement"."cost_basis" IN ('AVERAGE', 'REFERENCE', 'MIXED', 'SNAPSHOT', 'TRANSFER', 'DECLARED', 'UNKNOWN'));--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "ck_stock_movement__source_type" CHECK ("stock_movement"."source_type" IN ('SALE_LINE', 'CREDIT_NOTE_LINE', 'GR_LINE', 'TRANSFER_LINE', 'STOCKTAKE_LINE', 'GRA_LINE', 'GRR_LINE', 'ADJ_LINE', 'COST_BACKFILL'));