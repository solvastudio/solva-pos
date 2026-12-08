-- Composite unique keys used as FK targets (SCHEMA §5.4).
CREATE UNIQUE INDEX "uq_gr_adjustment__tenant_id_id" ON "gr_adjustment" ("tenant_id", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_gr_adjustment_line__tenant_id_id" ON "gr_adjustment_line" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "gr_adjustment" ADD CONSTRAINT "fk_gr_adjustment__tenant" FOREIGN KEY ("tenant_id") REFERENCES "tenant" ("id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "gr_adjustment" ADD CONSTRAINT "fk_gr_adjustment__outlet" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "gr_adjustment" ADD CONSTRAINT "fk_gr_adjustment__receipt" FOREIGN KEY ("tenant_id", "goods_receipt_id") REFERENCES "goods_receipt" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "gr_adjustment" ADD CONSTRAINT "fk_gr_adjustment__created_by" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "app_user" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "gr_adjustment" ADD CONSTRAINT "fk_gr_adjustment__posted_by" FOREIGN KEY ("tenant_id", "posted_by") REFERENCES "app_user" ("tenant_id", "id") MATCH SIMPLE ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "gr_adjustment_line" ADD CONSTRAINT "fk_gr_adjustment_line__tenant" FOREIGN KEY ("tenant_id") REFERENCES "tenant" ("id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "gr_adjustment_line" ADD CONSTRAINT "fk_gr_adjustment_line__doc" FOREIGN KEY ("tenant_id", "gr_adjustment_id") REFERENCES "gr_adjustment" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "gr_adjustment_line" ADD CONSTRAINT "fk_gr_adjustment_line__gr_line" FOREIGN KEY ("tenant_id", "gr_line_id") REFERENCES "goods_receipt_line" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "gr_adjustment_line" ADD CONSTRAINT "fk_gr_adjustment_line__sku" FOREIGN KEY ("tenant_id", "sku_id") REFERENCES "sku" ("tenant_id", "id") ON DELETE NO ACTION;
--> statement-breakpoint
ALTER TABLE "gr_adjustment_line" ADD CONSTRAINT "fk_gr_adjustment_line__sku_uom" FOREIGN KEY ("sku_id", "uom_id") REFERENCES "sku_uom" ("sku_id", "uom_id") ON DELETE NO ACTION;
--> statement-breakpoint
SELECT solva_enable_tenant_rls('gr_adjustment');
--> statement-breakpoint
SELECT solva_enable_tenant_rls('gr_adjustment_line');
--> statement-breakpoint
SELECT solva_grant_app('gr_adjustment', 'SELECT, INSERT');
--> statement-breakpoint
GRANT UPDATE (goods_receipt_id, reason, is_pkp, total_cost_delta, total_ppn_delta, status, posted_at, posted_by, doc_no, business_date, note, updated_at) ON "gr_adjustment" TO solva_app;
--> statement-breakpoint
-- Draft lines are replaced as a whole on save; computed columns are written at posting.
SELECT solva_grant_app('gr_adjustment_line', 'SELECT, INSERT, DELETE');
--> statement-breakpoint
GRANT UPDATE (qty_value, cost_delta, stock_value_delta, cogs_delta) ON "gr_adjustment_line" TO solva_app;
--> statement-breakpoint
-- Final document number is assigned once (same guard as other inventory documents).
CREATE TRIGGER "trg_gr_adjustment__doc_no" BEFORE UPDATE ON "gr_adjustment"
  FOR EACH ROW EXECUTE FUNCTION "solva_guard_doc_no"();
--> statement-breakpoint
-- Generic guards reused by GRA, GRR and ADJ (BR-STK-044): a POSTED document and its lines never change.
CREATE OR REPLACE FUNCTION "solva_guard_posted_doc"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" = 'POSTED' THEN
    RAISE EXCEPTION 'posted document % is immutable', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- TG_ARGV[0] = parent table, TG_ARGV[1] = FK column on the child row that points to the parent.
CREATE OR REPLACE FUNCTION "solva_guard_posted_doc_child"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  parent_status text;
BEGIN
  EXECUTE format('SELECT "status" FROM %I WHERE "tenant_id" = $1 AND "id" = $2', TG_ARGV[0])
    INTO parent_status
    USING OLD."tenant_id", (to_jsonb(OLD) ->> TG_ARGV[1])::uuid;
  IF parent_status = 'POSTED' THEN
    RAISE EXCEPTION 'parent document of % is posted; its lines are immutable', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "trg_gr_adjustment__posted_guard" BEFORE UPDATE ON "gr_adjustment"
  FOR EACH ROW EXECUTE FUNCTION "solva_guard_posted_doc"();
--> statement-breakpoint
CREATE TRIGGER "trg_gr_adjustment_line__posted_guard" BEFORE UPDATE OR DELETE ON "gr_adjustment_line"
  FOR EACH ROW EXECUTE FUNCTION "solva_guard_posted_doc_child"('gr_adjustment', 'gr_adjustment_id');
