-- touches-existing-data
ALTER TABLE "app_user" ADD COLUMN "username" text;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_app_user__tenant_username" ON "app_user" USING btree ("tenant_id","username") WHERE "app_user"."deleted_at" IS NULL AND "app_user"."is_active";--> statement-breakpoint
ALTER TABLE "app_user" ADD CONSTRAINT "ck_app_user__username_format" CHECK ("app_user"."username" ~ '^[a-z0-9]{3,20}$');--> statement-breakpoint
ALTER TABLE "tenant_sync" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "app_user" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- Existing members get a username from their name; devices re-pull them through the version bump.
UPDATE tenant_sync ts SET version = ts.version + 1, updated_at = now()
WHERE EXISTS (SELECT 1 FROM app_user u WHERE u.tenant_id = ts.tenant_id AND u.deleted_at IS NULL);--> statement-breakpoint
DO $$
DECLARE
  r record;
  stem text;
  candidate text;
  n int;
BEGIN
  FOR r IN
    SELECT u.id, u.tenant_id, u.display_name, ts.version AS sync_version
    FROM app_user u
    JOIN tenant_sync ts ON ts.tenant_id = u.tenant_id
    WHERE u.deleted_at IS NULL AND u.username IS NULL
    ORDER BY u.tenant_id, u.id
  LOOP
    stem := regexp_replace(lower(r.display_name), '[^a-z0-9]', '', 'g');
    IF length(stem) < 3 THEN
      stem := 'user';
    END IF;
    stem := left(stem, 16);
    candidate := stem;
    n := 1;
    WHILE EXISTS (SELECT 1 FROM app_user x WHERE x.tenant_id = r.tenant_id AND x.username = candidate) LOOP
      n := n + 1;
      candidate := stem || n;
    END LOOP;
    UPDATE app_user SET username = candidate, version = r.sync_version, updated_at = now()
    WHERE id = r.id;
  END LOOP;
END $$;--> statement-breakpoint
ALTER TABLE "tenant_sync" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "app_user" FORCE ROW LEVEL SECURITY;