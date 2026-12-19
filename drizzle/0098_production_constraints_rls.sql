ALTER TABLE "production_bom" ADD CONSTRAINT "fk_production_bom__tenant" FOREIGN KEY ("tenant_id") REFERENCES "tenant" ("id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "production_bom" ADD CONSTRAINT "fk_production_bom__output_sku" FOREIGN KEY ("tenant_id", "output_sku_id") REFERENCES "sku" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "production_bom_item" ADD CONSTRAINT "fk_production_bom_item__tenant" FOREIGN KEY ("tenant_id") REFERENCES "tenant" ("id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "production_bom_item" ADD CONSTRAINT "fk_production_bom_item__bom" FOREIGN KEY ("tenant_id", "bom_id") REFERENCES "production_bom" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "production_bom_item" ADD CONSTRAINT "fk_production_bom_item__sku" FOREIGN KEY ("tenant_id", "ingredient_sku_id") REFERENCES "sku" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "production_order" ADD CONSTRAINT "fk_production_order__tenant" FOREIGN KEY ("tenant_id") REFERENCES "tenant" ("id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "production_order" ADD CONSTRAINT "fk_production_order__outlet" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "production_order" ADD CONSTRAINT "fk_production_order__created_by" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "app_user" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "production_order" ADD CONSTRAINT "fk_production_order__posted_by" FOREIGN KEY ("tenant_id", "posted_by") REFERENCES "app_user" ("tenant_id", "id") MATCH SIMPLE ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "production_order" ADD CONSTRAINT "fk_production_order__bom" FOREIGN KEY ("tenant_id", "bom_id") REFERENCES "production_bom" ("tenant_id", "id") MATCH SIMPLE ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "production_order" ADD CONSTRAINT "fk_production_order__output_sku" FOREIGN KEY ("tenant_id", "output_sku_id") REFERENCES "sku" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "production_order_line" ADD CONSTRAINT "fk_production_order_line__tenant" FOREIGN KEY ("tenant_id") REFERENCES "tenant" ("id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "production_order_line" ADD CONSTRAINT "fk_production_order_line__doc" FOREIGN KEY ("tenant_id", "production_order_id") REFERENCES "production_order" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "production_order_line" ADD CONSTRAINT "fk_production_order_line__sku" FOREIGN KEY ("tenant_id", "sku_id") REFERENCES "sku" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "stock_adjustment" ADD CONSTRAINT "fk_stock_adjustment__production_order" FOREIGN KEY ("tenant_id", "production_order_id") REFERENCES "production_order" ("tenant_id", "id") MATCH SIMPLE ON DELETE NO ACTION;
--> statement-breakpoint
SELECT solva_enable_tenant_rls('production_bom');
--> statement-breakpoint
SELECT solva_enable_tenant_rls('production_bom_item');
--> statement-breakpoint
SELECT solva_enable_tenant_rls('production_order');
--> statement-breakpoint
SELECT solva_enable_tenant_rls('production_order_line');
--> statement-breakpoint
SELECT solva_grant_app('production_bom', 'SELECT, INSERT, UPDATE');
--> statement-breakpoint
SELECT solva_grant_app('production_bom_item', 'SELECT, INSERT, DELETE');
--> statement-breakpoint
SELECT solva_grant_app('production_order', 'SELECT, INSERT');
--> statement-breakpoint
GRANT UPDATE (bom_id, output_sku_id, std_yield_qty, output_qty, total_input_value, status, posted_at, posted_by, doc_no, business_date, note, updated_at, cancel_reason, canceled_at, canceled_by) ON "production_order" TO solva_app;
--> statement-breakpoint
SELECT solva_grant_app('production_order_line', 'SELECT, INSERT, DELETE');
--> statement-breakpoint
GRANT UPDATE (value_delta) ON "production_order_line" TO solva_app;
--> statement-breakpoint
GRANT UPDATE (production_order_id) ON "stock_adjustment" TO solva_app;
--> statement-breakpoint
CREATE TRIGGER "trg_production_order__doc_no" BEFORE UPDATE ON "production_order"
  FOR EACH ROW EXECUTE FUNCTION "solva_guard_doc_no"();
--> statement-breakpoint
CREATE TRIGGER "trg_production_order__posted_guard" BEFORE UPDATE ON "production_order"
  FOR EACH ROW EXECUTE FUNCTION "solva_guard_posted_doc"();
--> statement-breakpoint
CREATE TRIGGER "trg_production_order_line__posted_guard" BEFORE UPDATE OR DELETE ON "production_order_line"
  FOR EACH ROW EXECUTE FUNCTION "solva_guard_posted_doc_child"('production_order', 'production_order_id');
