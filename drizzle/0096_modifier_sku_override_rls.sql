-- modifier_sku_override(_item): tenant/audit-stamp foreign keys, tenant RLS, grants (BR-RCP-010)
ALTER TABLE "modifier_sku_override" ADD CONSTRAINT "fk_modifier_sku_override__tenant" FOREIGN KEY ("tenant_id") REFERENCES "tenant" ("id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "modifier_sku_override" ADD CONSTRAINT "fk_modifier_sku_override__created_by" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "app_user" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "modifier_sku_override" ADD CONSTRAINT "fk_modifier_sku_override__updated_by" FOREIGN KEY ("tenant_id", "updated_by") REFERENCES "app_user" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "modifier_sku_override_item" ADD CONSTRAINT "fk_modifier_sku_override_item__tenant" FOREIGN KEY ("tenant_id") REFERENCES "tenant" ("id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "modifier_sku_override_item" ADD CONSTRAINT "fk_modifier_sku_override_item__created_by" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "app_user" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "modifier_sku_override_item" ADD CONSTRAINT "fk_modifier_sku_override_item__updated_by" FOREIGN KEY ("tenant_id", "updated_by") REFERENCES "app_user" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
SELECT solva_enable_tenant_rls('modifier_sku_override');
--> statement-breakpoint
SELECT solva_enable_tenant_rls('modifier_sku_override_item');
--> statement-breakpoint
SELECT solva_grant_app('modifier_sku_override', 'SELECT, INSERT, UPDATE, DELETE');
--> statement-breakpoint
SELECT solva_grant_app('modifier_sku_override_item', 'SELECT, INSERT, UPDATE, DELETE');
