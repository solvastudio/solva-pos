-- modifier_outlet_block: tenant/outlet/audit-stamp foreign keys, version guard, tenant RLS, grants (BR-FNB-019)
ALTER TABLE "modifier_outlet_block" ADD CONSTRAINT "fk_modifier_outlet_block__tenant" FOREIGN KEY ("tenant_id") REFERENCES "tenant" ("id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "modifier_outlet_block" ADD CONSTRAINT "fk_modifier_outlet_block__outlet" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "modifier_outlet_block" ADD CONSTRAINT "fk_modifier_outlet_block__created_by" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "app_user" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "modifier_outlet_block" ADD CONSTRAINT "fk_modifier_outlet_block__updated_by" FOREIGN KEY ("tenant_id", "updated_by") REFERENCES "app_user" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
SELECT solva_enable_master_version_guard('modifier_outlet_block');
--> statement-breakpoint
SELECT solva_enable_tenant_rls('modifier_outlet_block');
--> statement-breakpoint
SELECT solva_grant_app('modifier_outlet_block', 'SELECT, INSERT, UPDATE');
