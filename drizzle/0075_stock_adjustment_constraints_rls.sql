CREATE UNIQUE INDEX "uq_stock_adjustment__tenant_id_id" ON "stock_adjustment" ("tenant_id", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_stock_adjustment_line__tenant_id_id" ON "stock_adjustment_line" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "stock_adjustment" ADD CONSTRAINT "fk_stock_adjustment__tenant" FOREIGN KEY ("tenant_id") REFERENCES "tenant" ("id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "stock_adjustment" ADD CONSTRAINT "fk_stock_adjustment__outlet" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "stock_adjustment" ADD CONSTRAINT "fk_stock_adjustment__created_by" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "app_user" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "stock_adjustment" ADD CONSTRAINT "fk_stock_adjustment__posted_by" FOREIGN KEY ("tenant_id", "posted_by") REFERENCES "app_user" ("tenant_id", "id") MATCH SIMPLE ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "stock_adjustment_line" ADD CONSTRAINT "fk_stock_adjustment_line__tenant" FOREIGN KEY ("tenant_id") REFERENCES "tenant" ("id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "stock_adjustment_line" ADD CONSTRAINT "fk_stock_adjustment_line__doc" FOREIGN KEY ("tenant_id", "stock_adjustment_id") REFERENCES "stock_adjustment" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "stock_adjustment_line" ADD CONSTRAINT "fk_stock_adjustment_line__sku" FOREIGN KEY ("tenant_id", "sku_id") REFERENCES "sku" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "stock_adjustment_line" ADD CONSTRAINT "fk_stock_adjustment_line__sku_uom" FOREIGN KEY ("sku_id", "uom_id") REFERENCES "sku_uom" ("sku_id", "uom_id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "stock_adjustment_line" ADD CONSTRAINT "fk_stock_adjustment_line__menu_sku" FOREIGN KEY ("tenant_id", "from_menu_sku_id") REFERENCES "sku" ("tenant_id", "id") MATCH SIMPLE ON DELETE NO ACTION;
--> statement-breakpoint
SELECT solva_enable_tenant_rls('stock_adjustment');
--> statement-breakpoint
SELECT solva_enable_tenant_rls('stock_adjustment_line');
--> statement-breakpoint
SELECT solva_grant_app('stock_adjustment', 'SELECT, INSERT');
--> statement-breakpoint
GRANT UPDATE (reason, total_value_delta, status, posted_at, posted_by, doc_no, business_date, note, updated_at) ON "stock_adjustment" TO solva_app;
--> statement-breakpoint
SELECT solva_grant_app('stock_adjustment_line', 'SELECT, INSERT, DELETE');
--> statement-breakpoint
GRANT UPDATE (value_delta) ON "stock_adjustment_line" TO solva_app;
--> statement-breakpoint
CREATE TRIGGER "trg_stock_adjustment__doc_no" BEFORE UPDATE ON "stock_adjustment"
  FOR EACH ROW EXECUTE FUNCTION "solva_guard_doc_no"();
--> statement-breakpoint
CREATE TRIGGER "trg_stock_adjustment__posted_guard" BEFORE UPDATE ON "stock_adjustment"
  FOR EACH ROW EXECUTE FUNCTION "solva_guard_posted_doc"();
--> statement-breakpoint
CREATE TRIGGER "trg_stock_adjustment_line__posted_guard" BEFORE UPDATE OR DELETE ON "stock_adjustment_line"
  FOR EACH ROW EXECUTE FUNCTION "solva_guard_posted_doc_child"('stock_adjustment', 'stock_adjustment_id');
