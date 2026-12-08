ALTER TABLE "goods_receipt" DROP CONSTRAINT "ck_goods_receipt__doc_type";--> statement-breakpoint
ALTER TABLE "goods_receipt" DROP CONSTRAINT "ck_goods_receipt__reversal_link";--> statement-breakpoint
ALTER TABLE "goods_receipt" DROP CONSTRAINT "ck_goods_receipt__reversal_posted";--> statement-breakpoint
ALTER TABLE "stock_movement" DROP CONSTRAINT "ck_stock_movement__movement_type";--> statement-breakpoint
DROP INDEX "uq_goods_receipt__reversal_of";--> statement-breakpoint
ALTER TABLE "goods_receipt" DROP COLUMN "doc_type";--> statement-breakpoint
ALTER TABLE "goods_receipt" DROP COLUMN "reversal_of_id";--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "ck_stock_movement__movement_type" CHECK ("stock_movement"."movement_type" IN ('SALE', 'SALE_VOID', 'RETURN_IN', 'GR_IN', 'TRANSFER_OUT', 'TRANSFER_IN', 'ADJUSTMENT', 'RECIPE_CONSUMPTION'));