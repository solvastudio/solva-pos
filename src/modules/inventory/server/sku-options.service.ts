import '@tanstack/react-start/server-only'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { D, normalizeQty, parseQty } from '~/lib/kernel'
import { recordBackOfficeUnknownBarcode } from '~/modules/catalog/public'
import { BARCODE_MAX_LENGTH, barcodeKey, type ProductType } from '~/modules/catalog/shared'
import { requireActorAnyPermission, type IdentityAuthActor } from '~/modules/identity/public'
import { withTenant, type TenantTx } from '~/server/db'
import { assertOutletInScope, scopeOf } from './outlet-scope'
import { stockBalance } from './schema'

/** Active SKU options for stock document forms (GR, transfer, stocktake). UOM = the product's base UOM. */

export interface SkuUomOption {
  readonly uomId: string
  readonly uomCode: string
  /** Canonical decimal string, e.g. "12". */
  readonly factor: string
  readonly isBase: boolean
}

export interface SkuOption {
  readonly skuId: string
  readonly skuCode: string
  readonly productName: string
  readonly productType: ProductType
  readonly baseUomId: string
  readonly baseUomCode: string
  readonly taxable: boolean
  /** Active units of the SKU, base unit first. */
  readonly uoms: readonly SkuUomOption[]
}

export async function listSkuOptions(actor: IdentityAuthActor): Promise<SkuOption[]> {
  requireActorAnyPermission(actor, ['inventory.manage', 'inventory.cost_adjust', 'inventory.stock_adjust'])
  return withTenant(actor.tenantId, async (tx) => {
    const res = await tx.execute<{
      sku_id: string
      sku_code: string
      product_name: string
      product_type: ProductType
      base_uom_id: string
      base_uom_code: string
      taxable: boolean
    }>(sql`
      SELECT s.id AS sku_id, s.sku_code, p.name AS product_name, p.product_type, p.base_uom_id, u.code AS base_uom_code, p.taxable
      FROM sku s
      JOIN product p ON p.tenant_id = s.tenant_id AND p.id = s.product_id
      JOIN uom u ON u.tenant_id = p.tenant_id AND u.id = p.base_uom_id
      WHERE s.tenant_id = ${actor.tenantId}::uuid
        AND s.deleted_at IS NULL AND s.is_active
        AND p.deleted_at IS NULL AND p.is_active
      ORDER BY p.name, s.sku_code
      LIMIT 1000
    `)
    const skuIds = res.rows.map((r) => r.sku_id)
    const uomsBySku = new Map<string, SkuUomOption[]>()
    if (skuIds.length > 0) {
      const uomRes = await tx.execute<{ sku_id: string; uom_id: string; uom_code: string; factor: string; is_base: boolean }>(sql`
        SELECT su.sku_id, su.uom_id, u.code AS uom_code, su.conversion_factor::text AS factor, su.is_base
        FROM sku_uom su
        JOIN uom u ON u.tenant_id = su.tenant_id AND u.id = su.uom_id
        WHERE su.tenant_id = ${actor.tenantId}::uuid
          AND su.deleted_at IS NULL
          AND su.sku_id = ANY(ARRAY[${sql.join(skuIds.map((id) => sql`${id}::uuid`), sql`, `)}])
        ORDER BY su.is_base DESC, u.code
      `)
      for (const u of uomRes.rows) {
        const list = uomsBySku.get(u.sku_id) ?? []
        list.push({
          uomId: u.uom_id,
          uomCode: u.uom_code,
          factor: normalizeQty(parseQty(u.factor)),
          isBase: u.is_base,
        })
        uomsBySku.set(u.sku_id, list)
      }
    }
    return res.rows.map((r) => ({
      skuId: r.sku_id,
      skuCode: r.sku_code,
      productName: r.product_name,
      productType: r.product_type,
      baseUomId: r.base_uom_id,
      baseUomCode: r.base_uom_code,
      taxable: r.taxable,
      uoms: uomsBySku.get(r.sku_id) ?? [
        { uomId: r.base_uom_id, uomCode: r.base_uom_code, factor: '1', isBase: true },
      ],
    }))
  })
}

/**
 * Estimates per-SKU weighted average cost across positive stock balances in the tenant.
 */
export async function readTenantSkuAverageCosts(
  tx: TenantTx,
  tenantId: string,
  skuIds: readonly string[],
): Promise<ReadonlyMap<string, number>> {
  const out = new Map<string, number>()
  if (skuIds.length === 0) return out
  const rows = await tx
    .select({
      skuId: stockBalance.skuId,
      qty: stockBalance.qty,
      inventoryValue: stockBalance.inventoryValue,
    })
    .from(stockBalance)
    .where(
      and(
        eq(stockBalance.tenantId, tenantId),
        inArray(stockBalance.skuId, [...skuIds]),
        eq(stockBalance.costUnknown, false),
        sql`${stockBalance.qty} > 0`,
      ),
    )

  const totals = new Map<string, { qty: ReturnType<typeof D>; value: ReturnType<typeof D> }>()
  for (const r of rows) {
    const cur = totals.get(r.skuId) ?? { qty: D(0), value: D(0) }
    cur.qty = cur.qty.plus(D(r.qty))
    cur.value = cur.value.plus(D(r.inventoryValue))
    totals.set(r.skuId, cur)
  }
  for (const [skuId, t] of totals) {
    if (t.qty.gt(0)) {
      out.set(skuId, t.value.div(t.qty).round().toNumber())
    }
  }
  return out
}

export interface StockBarcodeMatch {
  readonly skuId: string
  readonly uomId: string
  readonly uomCode: string
  readonly isBase: boolean
}

/**
 * Finds the active (SKU, unit) holding this barcode for stock document forms (BR-CAT-034).
 * When `outletId` is given and no row holds the barcode at all, it is reported as unknown for that outlet.
 */
export async function lookupStockBarcode(
  actor: IdentityAuthActor,
  input: { barcode: string; outletId?: string },
): Promise<StockBarcodeMatch | null> {
  requireActorAnyPermission(actor, ['inventory.manage', 'inventory.cost_adjust', 'inventory.stock_adjust'])
  if (input.outletId) assertOutletInScope(scopeOf(actor), input.outletId)
  const barcode = input.barcode.trim()
  if (barcode.length === 0 || barcode.length > BARCODE_MAX_LENGTH) return null
  const key = barcodeKey(barcode)
  return withTenant(actor.tenantId, async (tx) => {
    const res = await tx.execute<{ sku_id: string; uom_id: string; uom_code: string; is_base: boolean }>(sql`
      SELECT s.id AS sku_id, su.uom_id, u.code AS uom_code, (su.uom_id = p.base_uom_id) AS is_base
      FROM sku_uom_barcode b
      JOIN sku_uom su ON su.tenant_id = b.tenant_id AND su.id = b.sku_uom_id
      JOIN sku s ON s.tenant_id = su.tenant_id AND s.id = su.sku_id
      JOIN product p ON p.tenant_id = s.tenant_id AND p.id = s.product_id
      JOIN uom u ON u.tenant_id = su.tenant_id AND u.id = su.uom_id
      WHERE b.tenant_id = ${actor.tenantId}::uuid
        AND b.barcode_key = ${key}
        AND b.deleted_at IS NULL AND su.deleted_at IS NULL
        AND s.deleted_at IS NULL AND s.is_active
        AND p.deleted_at IS NULL AND p.is_active
      LIMIT 1
    `)
    const r = res.rows[0]
    if (r) return { skuId: r.sku_id, uomId: r.uom_id, uomCode: r.uom_code, isBase: r.is_base }
    if (input.outletId) {
      // A barcode held by an inactive product is registered, so it is not reported (same as push).
      const held = await tx.execute(sql`
        SELECT 1 FROM sku_uom_barcode
        WHERE tenant_id = ${actor.tenantId}::uuid AND barcode_key = ${key} AND deleted_at IS NULL
        LIMIT 1
      `)
      if (held.rows.length === 0) {
        await recordBackOfficeUnknownBarcode(tx, {
          tenantId: actor.tenantId,
          outletId: input.outletId,
          barcode,
        })
      }
    }
    return null
  })
}
