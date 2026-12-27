-- touches-existing-data
-- Roles that already supervise shifts get the new permission; Owner is also backfilled by the scheduler.
INSERT INTO "permission" ("code", "module", "description") VALUES
  ('shift.correct_opening', 'shift', 'permission.shift.correct_opening')
ON CONFLICT ("code") DO NOTHING;--> statement-breakpoint
ALTER TABLE "tenant_sync" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "role_permission" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
UPDATE tenant_sync ts SET version = ts.version + 1, updated_at = now()
WHERE EXISTS (
  SELECT 1 FROM role_permission p
  WHERE p.tenant_id = ts.tenant_id AND p.permission_code = 'screen.unlock_override' AND p.deleted_at IS NULL
);--> statement-breakpoint
INSERT INTO role_permission (tenant_id, version, role_id, permission_code)
SELECT p.tenant_id, ts.version, p.role_id, 'shift.correct_opening'
FROM role_permission p
JOIN tenant_sync ts ON ts.tenant_id = p.tenant_id
WHERE p.permission_code = 'screen.unlock_override' AND p.deleted_at IS NULL
ON CONFLICT ("role_id", "permission_code") DO NOTHING;--> statement-breakpoint
ALTER TABLE "tenant_sync" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "role_permission" FORCE ROW LEVEL SECURITY;
