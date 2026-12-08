-- Draft transfers replace their lines on re-save; lines of a sent transfer stay immutable.
GRANT DELETE ON "transfer_line" TO solva_app;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "solva_guard_transfer_line_delete"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "transfer" t
    WHERE t.tenant_id = OLD.tenant_id AND t.id = OLD.transfer_id AND t.status <> 'DRAFT'
  ) THEN
    RAISE EXCEPTION 'transfer_line of a non-draft transfer cannot be deleted' USING ERRCODE = 'check_violation';
  END IF;
  RETURN OLD;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "trg_transfer_line__delete_guard" BEFORE DELETE ON "transfer_line"
  FOR EACH ROW EXECUTE FUNCTION "solva_guard_transfer_line_delete"();
