-- Composite FKs for cogs_adjustment (SCHEMA §4.3.8, §5.4).
ALTER TABLE "cogs_adjustment" ADD CONSTRAINT "fk_cogs_adjustment__tenant" FOREIGN KEY ("tenant_id") REFERENCES "tenant" ("id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "cogs_adjustment" ADD CONSTRAINT "fk_cogs_adjustment__outlet" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "cogs_adjustment" ADD CONSTRAINT "fk_cogs_adjustment__sku" FOREIGN KEY ("tenant_id", "sku_id") REFERENCES "sku" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "cogs_adjustment" ADD CONSTRAINT "fk_cogs_adjustment__created_by" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "app_user" ("tenant_id", "id") MATCH SIMPLE ON DELETE NO ACTION;
--> statement-breakpoint
-- Append-only ledger: tenant RLS with SELECT and INSERT policies only.
SELECT solva_enable_tenant_rls_append_only('cogs_adjustment');
--> statement-breakpoint
-- Layered immutability: even the table owner cannot UPDATE/DELETE/TRUNCATE.
CREATE TRIGGER cogs_adjustment_immutable
  BEFORE UPDATE OR DELETE ON "cogs_adjustment"
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER cogs_adjustment_no_truncate
  BEFORE TRUNCATE ON "cogs_adjustment"
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint
REVOKE ALL ON "cogs_adjustment" FROM solva_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON "cogs_adjustment" TO solva_app;
