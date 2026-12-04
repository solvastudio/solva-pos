-- unknown_barcode: tenant, outlet and actor foreign keys
ALTER TABLE "unknown_barcode" ADD CONSTRAINT "fk_unknown_barcode__tenant" FOREIGN KEY ("tenant_id") REFERENCES "tenant" ("id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "unknown_barcode" ADD CONSTRAINT "fk_unknown_barcode__outlet" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "unknown_barcode" ADD CONSTRAINT "fk_unknown_barcode__status_changed_by" FOREIGN KEY ("tenant_id", "status_changed_by") REFERENCES "app_user" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
-- Tenant RLS (ENABLE + FORCE + policy)
SELECT solva_enable_tenant_rls('unknown_barcode');
--> statement-breakpoint
-- Least-privilege grants for solva_app (no DELETE)
SELECT solva_grant_app('unknown_barcode', 'SELECT, INSERT, UPDATE');
