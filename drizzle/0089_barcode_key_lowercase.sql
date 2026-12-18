-- touches-existing-data
-- Barcode keys are matched without letter case (BR-CAT-026): fold every stored key to ASCII lower case.
-- Pre-release exception (SCHEMA §2.5): this runs outside sync.writeMaster, so it bumps tenant_sync itself.
-- Folding uses translate() on A-Z only, so it matches the JavaScript normalizer exactly.
ALTER TABLE "tenant_sync" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sku_uom_barcode" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "unknown_barcode" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DO $$
DECLARE report text;
BEGIN
  SELECT string_agg(format('tenant %s: key "%s" is used by %s', c.tenant_id, c.folded_key, c.holders), E'\n' ORDER BY c.tenant_id, c.folded_key)
    INTO report
  FROM (
    SELECT b.tenant_id,
           translate(b.barcode_key, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz') AS folded_key,
           string_agg(format('"%s" (sku_uom %s)', b.barcode, b.sku_uom_id), ', ' ORDER BY b.barcode) AS holders
    FROM sku_uom_barcode b WHERE b.deleted_at IS NULL
    GROUP BY b.tenant_id, translate(b.barcode_key, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz')
    HAVING count(*) > 1
  ) c;
  IF report IS NOT NULL THEN
    RAISE EXCEPTION E'Barcodes that differ only by letter case: remove or rename the duplicates, then migrate again.\n%', report;
  END IF;
END $$;--> statement-breakpoint
WITH folded AS (
  SELECT u.id, u.tenant_id, u.outlet_id, u.scan_count, u.first_seen_at, u.last_seen_at, u.status,
         translate(u.barcode_key, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz') AS folded_key
  FROM unknown_barcode u
), merged AS (
  SELECT f.tenant_id, f.outlet_id, f.folded_key,
         (array_agg(f.id ORDER BY f.last_seen_at DESC, f.id DESC))[1] AS keep_id,
         sum(f.scan_count)::int AS scan_count, min(f.first_seen_at) AS first_seen_at, max(f.last_seen_at) AS last_seen_at,
         CASE WHEN bool_or(f.status = 'OPEN') THEN 'OPEN' WHEN bool_or(f.status = 'IGNORED') THEN 'IGNORED' ELSE 'RESOLVED' END AS status
  FROM folded f GROUP BY f.tenant_id, f.outlet_id, f.folded_key HAVING count(*) > 1
), updated AS (
  UPDATE unknown_barcode k
  SET scan_count = m.scan_count, first_seen_at = m.first_seen_at, last_seen_at = m.last_seen_at, status = m.status,
      status_changed_at = CASE WHEN m.status = k.status THEN k.status_changed_at ELSE m.last_seen_at END,
      status_changed_by = CASE WHEN m.status = k.status THEN k.status_changed_by ELSE NULL END,
      updated_at = now()
  FROM merged m WHERE k.id = m.keep_id RETURNING k.id
)
DELETE FROM unknown_barcode d USING folded f, merged m
WHERE d.id = f.id AND f.tenant_id = m.tenant_id AND f.outlet_id = m.outlet_id AND f.folded_key = m.folded_key AND d.id <> m.keep_id;--> statement-breakpoint
UPDATE unknown_barcode SET barcode_key = translate(barcode_key, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz'), updated_at = now()
WHERE barcode_key <> translate(barcode_key, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz');--> statement-breakpoint
UPDATE tenant_sync ts SET version = ts.version + 1, updated_at = now()
WHERE EXISTS (SELECT 1 FROM sku_uom_barcode b WHERE b.tenant_id = ts.tenant_id
  AND b.barcode_key <> translate(b.barcode_key, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz'));--> statement-breakpoint
UPDATE sku_uom_barcode b
SET barcode_key = translate(b.barcode_key, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz'), version = ts.version, updated_at = now()
FROM tenant_sync ts
WHERE ts.tenant_id = b.tenant_id AND b.barcode_key <> translate(b.barcode_key, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz');--> statement-breakpoint
ALTER TABLE "tenant_sync" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sku_uom_barcode" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "unknown_barcode" FORCE ROW LEVEL SECURITY;
