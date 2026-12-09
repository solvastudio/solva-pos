ALTER TABLE "goods_receipt" DROP CONSTRAINT "ck_goods_receipt__status";--> statement-breakpoint
ALTER TABLE "gr_adjustment" DROP CONSTRAINT "ck_gr_adjustment__status";--> statement-breakpoint
ALTER TABLE "purchase_return" DROP CONSTRAINT "ck_purchase_return__status";--> statement-breakpoint
ALTER TABLE "stock_adjustment" DROP CONSTRAINT "ck_stock_adjustment__status";--> statement-breakpoint
ALTER TABLE "goods_receipt" ADD COLUMN "cancel_reason" text;--> statement-breakpoint
ALTER TABLE "goods_receipt" ADD COLUMN "canceled_at" timestamptz;--> statement-breakpoint
ALTER TABLE "goods_receipt" ADD COLUMN "canceled_by" uuid;--> statement-breakpoint
ALTER TABLE "gr_adjustment" ADD COLUMN "cancel_reason" text;--> statement-breakpoint
ALTER TABLE "gr_adjustment" ADD COLUMN "canceled_at" timestamptz;--> statement-breakpoint
ALTER TABLE "gr_adjustment" ADD COLUMN "canceled_by" uuid;--> statement-breakpoint
ALTER TABLE "purchase_return" ADD COLUMN "cancel_reason" text;--> statement-breakpoint
ALTER TABLE "purchase_return" ADD COLUMN "canceled_at" timestamptz;--> statement-breakpoint
ALTER TABLE "purchase_return" ADD COLUMN "canceled_by" uuid;--> statement-breakpoint
ALTER TABLE "stock_adjustment" ADD COLUMN "cancel_reason" text;--> statement-breakpoint
ALTER TABLE "stock_adjustment" ADD COLUMN "canceled_at" timestamptz;--> statement-breakpoint
ALTER TABLE "stock_adjustment" ADD COLUMN "canceled_by" uuid;--> statement-breakpoint
ALTER TABLE "stocktake" ADD COLUMN "cancel_reason" text;--> statement-breakpoint
ALTER TABLE "stocktake" ADD COLUMN "canceled_at" timestamptz;--> statement-breakpoint
ALTER TABLE "stocktake" ADD COLUMN "canceled_by" uuid;--> statement-breakpoint
ALTER TABLE "transfer" ADD COLUMN "cancel_reason" text;--> statement-breakpoint
ALTER TABLE "transfer" ADD COLUMN "canceled_at" timestamptz;--> statement-breakpoint
ALTER TABLE "transfer" ADD COLUMN "canceled_by" uuid;--> statement-breakpoint
ALTER TABLE "goods_receipt" ADD CONSTRAINT "ck_goods_receipt__cancel_reason" CHECK ("goods_receipt"."cancel_reason" IS NULL OR char_length("goods_receipt"."cancel_reason") BETWEEN 1 AND 200);--> statement-breakpoint
ALTER TABLE "goods_receipt" ADD CONSTRAINT "ck_goods_receipt__status" CHECK ("goods_receipt"."status" IN ('DRAFT', 'POSTED', 'CANCELED'));--> statement-breakpoint
ALTER TABLE "gr_adjustment" ADD CONSTRAINT "ck_gr_adjustment__cancel_reason" CHECK ("gr_adjustment"."cancel_reason" IS NULL OR char_length("gr_adjustment"."cancel_reason") BETWEEN 1 AND 200);--> statement-breakpoint
ALTER TABLE "gr_adjustment" ADD CONSTRAINT "ck_gr_adjustment__status" CHECK ("gr_adjustment"."status" IN ('DRAFT', 'POSTED', 'CANCELED'));--> statement-breakpoint
ALTER TABLE "purchase_return" ADD CONSTRAINT "ck_purchase_return__cancel_reason" CHECK ("purchase_return"."cancel_reason" IS NULL OR char_length("purchase_return"."cancel_reason") BETWEEN 1 AND 200);--> statement-breakpoint
ALTER TABLE "purchase_return" ADD CONSTRAINT "ck_purchase_return__status" CHECK ("purchase_return"."status" IN ('DRAFT', 'POSTED', 'CANCELED'));--> statement-breakpoint
ALTER TABLE "stock_adjustment" ADD CONSTRAINT "ck_stock_adjustment__cancel_reason" CHECK ("stock_adjustment"."cancel_reason" IS NULL OR char_length("stock_adjustment"."cancel_reason") BETWEEN 1 AND 200);--> statement-breakpoint
ALTER TABLE "stock_adjustment" ADD CONSTRAINT "ck_stock_adjustment__status" CHECK ("stock_adjustment"."status" IN ('DRAFT', 'POSTED', 'CANCELED'));--> statement-breakpoint
ALTER TABLE "stocktake" ADD CONSTRAINT "ck_stocktake__cancel_reason" CHECK ("stocktake"."cancel_reason" IS NULL OR char_length("stocktake"."cancel_reason") BETWEEN 1 AND 200);--> statement-breakpoint
ALTER TABLE "transfer" ADD CONSTRAINT "ck_transfer__cancel_reason" CHECK ("transfer"."cancel_reason" IS NULL OR char_length("transfer"."cancel_reason") BETWEEN 1 AND 200);