-- shortcut: plain CREATE INDEX blocks inserts into sale_line while it builds (drizzle runs migrations in one
-- transaction, so CONCURRENTLY is rejected). Fine before production data exists; once tenants hold millions of
-- sale lines, build this kind of index in a separate step outside the migration transaction.
CREATE INDEX "ix_sale_line__open_price" ON "sale_line" USING btree ("tenant_id","outlet_id","business_date") WHERE "sale_line"."is_open_price";