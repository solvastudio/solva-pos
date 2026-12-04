-- Pre-release destructive change (SCHEMA §2.5): barcodes live in sku_uom_barcode.
ALTER TABLE "sku_uom" DROP CONSTRAINT "ck_sku_uom__barcode_len";--> statement-breakpoint
DROP INDEX "uq_sku_uom__tenant_barcode";--> statement-breakpoint
ALTER TABLE "sku_uom" DROP COLUMN "barcode";