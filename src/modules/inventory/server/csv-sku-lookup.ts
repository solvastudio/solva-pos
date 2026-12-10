import '@tanstack/react-start/server-only'
import { sql } from 'drizzle-orm'
import type { TenantTx } from '~/server/db'

export interface SkuUnit {
  readonly skuId: string
  readonly uomId: string
}

/**
 * Resolves `SKU code` + `unit code` pairs typed in a CSV file. The result function returns the unit of that SKU;
 * an empty unit code means the base unit. Both codes ignore letter case.
 */
export async function loadSkuUnitsByCode(
  tx: TenantTx,
  tenantId: string,
  skuCodes: readonly string[],
): Promise<(skuCode: string, unitCode: string) => SkuUnit | 'SKU_UNKNOWN' | 'UNIT_UNKNOWN'> {
  const codes = [...new Set(skuCodes.map((c) => c.toLowerCase()).filter((c) => c !== ''))]
  const rows =
    codes.length === 0
      ? []
      : (
          await tx.execute<{ sku_id: string; sku_code: string; uom_id: string; uom_code: string; is_base: boolean }>(sql`
            SELECT s.id AS sku_id, lower(s.sku_code) AS sku_code, u.id AS uom_id, lower(u.code) AS uom_code, su.is_base
            FROM sku s
            JOIN sku_uom su ON su.tenant_id = s.tenant_id AND su.sku_id = s.id AND su.deleted_at IS NULL
            JOIN uom u ON u.tenant_id = su.tenant_id AND u.id = su.uom_id
            WHERE s.tenant_id = ${tenantId}::uuid AND s.deleted_at IS NULL
              AND lower(s.sku_code) IN (${sql.join(
                codes.map((c) => sql`${c}`),
                sql`, `,
              )})`)
        ).rows

  return (skuCode, unitCode) => {
    const ofSku = rows.filter((r) => r.sku_code === skuCode.toLowerCase())
    if (ofSku.length === 0) return 'SKU_UNKNOWN'
    const unit = ofSku.find((r) => (unitCode === '' ? r.is_base : r.uom_code === unitCode.toLowerCase()))
    return unit ? { skuId: unit.sku_id, uomId: unit.uom_id } : 'UNIT_UNKNOWN'
  }
}
