-- sku_uom_barcode: tenant and actor foreign keys (same pattern as sku_uom in 0027)
ALTER TABLE "sku_uom_barcode" ADD CONSTRAINT "fk_sku_uom_barcode__tenant" FOREIGN KEY ("tenant_id") REFERENCES "tenant" ("id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "sku_uom_barcode" ADD CONSTRAINT "fk_sku_uom_barcode__created_by" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "app_user" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "sku_uom_barcode" ADD CONSTRAINT "fk_sku_uom_barcode__updated_by" FOREIGN KEY ("tenant_id", "updated_by") REFERENCES "app_user" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "barcode_sequence" ADD CONSTRAINT "fk_barcode_sequence__tenant" FOREIGN KEY ("tenant_id") REFERENCES "tenant" ("id") ON DELETE NO ACTION;
--> statement-breakpoint
-- Master version guard (version must come from tenant_sync inside writeMaster)
SELECT solva_enable_master_version_guard('sku_uom_barcode');
--> statement-breakpoint
-- Tenant RLS (ENABLE + FORCE + policy)
SELECT solva_enable_tenant_rls('sku_uom_barcode');
--> statement-breakpoint
SELECT solva_enable_tenant_rls('barcode_sequence');
--> statement-breakpoint
-- Least-privilege grants for solva_app
SELECT solva_grant_app('sku_uom_barcode', 'SELECT, INSERT, UPDATE');
--> statement-breakpoint
SELECT solva_grant_app('barcode_sequence', 'SELECT, INSERT, UPDATE');
