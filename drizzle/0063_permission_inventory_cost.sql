-- Inventory cost permissions (PRD BR-AUT-016 item 10, KEP-32).
INSERT INTO "permission" ("code", "module", "description") VALUES
  ('inventory.cost_adjust', 'inventory', 'permission.inventory.cost_adjust'),
  ('inventory.stock_adjust', 'inventory', 'permission.inventory.stock_adjust'),
  ('inventory.view_cost', 'inventory', 'permission.inventory.view_cost')
ON CONFLICT ("code") DO NOTHING;
