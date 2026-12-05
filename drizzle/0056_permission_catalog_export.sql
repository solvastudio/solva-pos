INSERT INTO "permission" ("code", "module", "description") VALUES
  ('catalog.export', 'catalog', 'permission.catalog.export')
ON CONFLICT ("code") DO NOTHING;
