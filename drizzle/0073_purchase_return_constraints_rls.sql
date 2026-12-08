CREATE UNIQUE INDEX "uq_purchase_return__tenant_id_id" ON "purchase_return" ("tenant_id", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_purchase_return_line__tenant_id_id" ON "purchase_return_line" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "purchase_return" ADD CONSTRAINT "fk_purchase_return__tenant" FOREIGN KEY ("tenant_id") REFERENCES "tenant" ("id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "purchase_return" ADD CONSTRAINT "fk_purchase_return__outlet" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "purchase_return" ADD CONSTRAINT "fk_purchase_return__receipt" FOREIGN KEY ("tenant_id", "goods_receipt_id") REFERENCES "goods_receipt" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "purchase_return" ADD CONSTRAINT "fk_purchase_return__supplier" FOREIGN KEY ("tenant_id", "supplier_id") REFERENCES "supplier" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "purchase_return" ADD CONSTRAINT "fk_purchase_return__created_by" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "app_user" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "purchase_return" ADD CONSTRAINT "fk_purchase_return__posted_by" FOREIGN KEY ("tenant_id", "posted_by") REFERENCES "app_user" ("tenant_id", "id") MATCH SIMPLE ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "purchase_return_line" ADD CONSTRAINT "fk_purchase_return_line__tenant" FOREIGN KEY ("tenant_id") REFERENCES "tenant" ("id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "purchase_return_line" ADD CONSTRAINT "fk_purchase_return_line__doc" FOREIGN KEY ("tenant_id", "purchase_return_id") REFERENCES "purchase_return" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "purchase_return_line" ADD CONSTRAINT "fk_purchase_return_line__gr_line" FOREIGN KEY ("tenant_id", "gr_line_id") REFERENCES "goods_receipt_line" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "purchase_return_line" ADD CONSTRAINT "fk_purchase_return_line__sku" FOREIGN KEY ("tenant_id", "sku_id") REFERENCES "sku" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "purchase_return_line" ADD CONSTRAINT "fk_purchase_return_line__sku_uom" FOREIGN KEY ("sku_id", "uom_id") REFERENCES "sku_uom" ("sku_id", "uom_id") ON DELETE NO ACTION;
--> statement-breakpoint
SELECT solva_enable_tenant_rls('purchase_return');
--> statement-breakpoint
SELECT solva_enable_tenant_rls('purchase_return_line');
--> statement-breakpoint
SELECT solva_grant_app('purchase_return', 'SELECT, INSERT');
--> statement-breakpoint
GRANT UPDATE (goods_receipt_id, supplier_id, is_pkp, ppn_amount, total_value, status, posted_at, posted_by, doc_no, business_date, note, updated_at) ON "purchase_return" TO solva_app;
--> statement-breakpoint
SELECT solva_grant_app('purchase_return_line', 'SELECT, INSERT, DELETE');
--> statement-breakpoint
GRANT UPDATE (ppn_alloc, cost_value, stock_value_delta, cogs_delta) ON "purchase_return_line" TO solva_app;
--> statement-breakpoint
CREATE TRIGGER "trg_purchase_return__doc_no" BEFORE UPDATE ON "purchase_return"
  FOR EACH ROW EXECUTE FUNCTION "solva_guard_doc_no"();
--> statement-breakpoint
CREATE TRIGGER "trg_purchase_return__posted_guard" BEFORE UPDATE ON "purchase_return"
  FOR EACH ROW EXECUTE FUNCTION "solva_guard_posted_doc"();
--> statement-breakpoint
CREATE TRIGGER "trg_purchase_return_line__posted_guard" BEFORE UPDATE OR DELETE ON "purchase_return_line"
  FOR EACH ROW EXECUTE FUNCTION "solva_guard_posted_doc_child"('purchase_return', 'purchase_return_id');
