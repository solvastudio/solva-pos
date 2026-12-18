-- Substring search over product name/code and SKU code (BR-CAT-056). pg_trgm is enabled by migration 0046.
CREATE INDEX "ix_product__name_trgm" ON "product" USING gin ("name" gin_trgm_ops) WHERE "deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "ix_product__code_trgm" ON "product" USING gin ("code" gin_trgm_ops) WHERE "deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "ix_sku__sku_code_trgm" ON "sku" USING gin ("sku_code" gin_trgm_ops) WHERE "deleted_at" IS NULL;
