INSERT INTO "permission" ("code", "module", "description") VALUES
  ('audit.view_sensitive', 'audit', 'permission.audit.view_sensitive')
ON CONFLICT ("code") DO NOTHING;
