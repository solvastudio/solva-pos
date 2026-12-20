import '@tanstack/react-start/server-only'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { D } from '~/lib/kernel'
import {
  getSkuPickerOptionsByIds,
  getSkuProductTypes,
  recordBackOfficeUnknownBarcode,
  searchSkuPickerRows,
} from '~/modules/catalog/public'
import {
  BARCODE_MAX_LENGTH,
  barcodeKey,
  skuOptionsByIdsInputSchema,
  stockPickerSearchInputSchema,
  type SkuPickerOption,
  type SkuPickerPage,
} from '~/modules/catalog/shared'
import { requireActorAnyPermission, type IdentityAuthActor } from '~/modules/identity/public'
import { withTenant, withTenantReadOnly, type TenantTx } from '~/server/db'
import { parseOrThrow } from '~/server/parse-or-throw'
import { assertOutletInScope, scopeOf } from './outlet-scope'
import { stockBalance } from './schema'

/** SKU lookups for stock documents: picker search, per-id rows, and barcode lookup. */

/** Anyone who can work on a stock document may pick SKUs for it. */
const SKU_PICKER_PERMISSIONS = ['inventory.manage', 'inventory.cost_adjust', 'inventory.stock_adjust'] as const

/**
 * One page of the stock SKU picker (BR-CAT-058). `STOCK` hides F&B menu SKUs (BR-CAT-045);
 * `MENU` lists only menu SKUs, for the waste-from-menu flow.
 */
export async function searchStockSkus(actor: IdentityAuthActor, rawInput: unknown): Promise<SkuPickerPage> {
  requireActorAnyPermission(actor, [...SKU_PICKER_PERMISSIONS])
  const input = parseOrThrow(stockPickerSearchInputSchema, rawInput, 'Invalid stock SKU search')
  return withTenantReadOnly(actor.tenantId, (tx) =>
    searchSkuPickerRows(tx, actor.tenantId, { kind: input.kind, search: input.search, offset: input.offset }),
  )
}

/**
 * Picker rows (with units) for SKU ids already on a form. Inactive or unknown ids are left out;
 * callers fall back to what the saved document stored.
 */
export async function getSkuOptionsByIds(actor: IdentityAuthActor, rawInput: unknown): Promise<SkuPickerOption[]> {
  requireActorAnyPermission(actor, [...SKU_PICKER_PERMISSIONS])
  const input = parseOrThrow(skuOptionsByIdsInputSchema, rawInput, 'Invalid SKU ids')
  return withTenantReadOnly(actor.tenantId, (tx) => getSkuPickerOptionsByIds(tx, actor.tenantId, input.skuIds))
}

/** SKUs whose product has stock tracking off: a recipe neither moves nor costs them (BR-STK-004). */
export async function listUntrackedSkuIds(
  tx: TenantTx,
  tenantId: string,
  skuIds: readonly string[],
): Promise<ReadonlySet<string>> {
  const types = await getSkuProductTypes(tx, tenantId, skuIds)
  return new Set([...types].filter(([, meta]) => !meta.trackStock).map(([skuId]) => skuId))
}

/**
 * Estimates per-SKU weighted average cost across positive stock balances in the tenant.
 * Untracked SKUs cost 0, matching what a sale charges for them.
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
  for (const skuId of await listUntrackedSkuIds(tx, tenantId, skuIds)) out.set(skuId, 0)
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
