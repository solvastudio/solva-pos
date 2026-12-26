-- touches-existing-data
-- Staff PINs become exactly 6 digits. Stored hashes do not reveal their length, so every PIN is removed
-- and re-entered by an admin. Pre-release exception (SCHEMA §2.5): runs outside sync.writeMaster,
-- so it bumps tenant_sync itself. Device rows are tombstoned so devices drop them on the next pull.
ALTER TABLE "tenant_sync" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "staff_pin" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "user_pin_credential" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
UPDATE tenant_sync ts SET version = ts.version + 1, updated_at = now()
WHERE EXISTS (SELECT 1 FROM staff_pin p WHERE p.tenant_id = ts.tenant_id AND p.deleted_at IS NULL);--> statement-breakpoint
UPDATE staff_pin p
SET deleted_at = now(), updated_at = now(), updated_by = NULL, version = ts.version
FROM tenant_sync ts
WHERE ts.tenant_id = p.tenant_id AND p.deleted_at IS NULL;--> statement-breakpoint
DELETE FROM user_pin_credential;--> statement-breakpoint
ALTER TABLE "tenant_sync" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "staff_pin" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "user_pin_credential" FORCE ROW LEVEL SECURITY;
