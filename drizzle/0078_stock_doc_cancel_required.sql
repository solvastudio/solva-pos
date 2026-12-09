-- touches-existing-data
ALTER TABLE "goods_receipt" ADD CONSTRAINT "ck_goods_receipt__canceled" CHECK ("goods_receipt"."status" <> 'CANCELED' OR ("goods_receipt"."cancel_reason" IS NOT NULL AND "goods_receipt"."canceled_at" IS NOT NULL AND "goods_receipt"."canceled_by" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "gr_adjustment" ADD CONSTRAINT "ck_gr_adjustment__canceled" CHECK ("gr_adjustment"."status" <> 'CANCELED' OR ("gr_adjustment"."cancel_reason" IS NOT NULL AND "gr_adjustment"."canceled_at" IS NOT NULL AND "gr_adjustment"."canceled_by" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "purchase_return" ADD CONSTRAINT "ck_purchase_return__canceled" CHECK ("purchase_return"."status" <> 'CANCELED' OR ("purchase_return"."cancel_reason" IS NOT NULL AND "purchase_return"."canceled_at" IS NOT NULL AND "purchase_return"."canceled_by" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "stock_adjustment" ADD CONSTRAINT "ck_stock_adjustment__canceled" CHECK ("stock_adjustment"."status" <> 'CANCELED' OR ("stock_adjustment"."cancel_reason" IS NOT NULL AND "stock_adjustment"."canceled_at" IS NOT NULL AND "stock_adjustment"."canceled_by" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "stocktake" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "stocktake" DISABLE TRIGGER "trg_stocktake__canceled_guard";--> statement-breakpoint
UPDATE "stocktake" SET "cancel_reason" = 'Dibatalkan sebelum alasan batal wajib', "canceled_at" = "updated_at", "canceled_by" = "created_by" WHERE "status" = 'CANCELED' AND "cancel_reason" IS NULL;--> statement-breakpoint
ALTER TABLE "stocktake" ENABLE TRIGGER "trg_stocktake__canceled_guard";--> statement-breakpoint
ALTER TABLE "stocktake" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "stocktake" ADD CONSTRAINT "ck_stocktake__canceled" CHECK ("stocktake"."status" <> 'CANCELED' OR ("stocktake"."cancel_reason" IS NOT NULL AND "stocktake"."canceled_at" IS NOT NULL AND "stocktake"."canceled_by" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "transfer" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "transfer" DISABLE TRIGGER "trg_transfer__canceled_guard";--> statement-breakpoint
UPDATE "transfer" SET "cancel_reason" = 'Dibatalkan sebelum alasan batal wajib', "canceled_at" = "updated_at", "canceled_by" = "created_by" WHERE "status" = 'CANCELED' AND "cancel_reason" IS NULL;--> statement-breakpoint
ALTER TABLE "transfer" ENABLE TRIGGER "trg_transfer__canceled_guard";--> statement-breakpoint
ALTER TABLE "transfer" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "transfer" ADD CONSTRAINT "ck_transfer__canceled" CHECK ("transfer"."status" <> 'CANCELED' OR ("transfer"."cancel_reason" IS NOT NULL AND "transfer"."canceled_at" IS NOT NULL AND "transfer"."canceled_by" IS NOT NULL));
