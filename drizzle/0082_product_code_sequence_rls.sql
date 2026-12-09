-- product_code_sequence: tenant foreign key (same pattern as barcode_sequence in 0051)
ALTER TABLE "product_code_sequence" ADD CONSTRAINT "fk_product_code_sequence__tenant" FOREIGN KEY ("tenant_id") REFERENCES "tenant" ("id") ON DELETE NO ACTION;
--> statement-breakpoint
-- Tenant RLS (ENABLE + FORCE + policy)
SELECT solva_enable_tenant_rls('product_code_sequence');
--> statement-breakpoint
-- Least-privilege grants for solva_app
SELECT solva_grant_app('product_code_sequence', 'SELECT, INSERT, UPDATE');
