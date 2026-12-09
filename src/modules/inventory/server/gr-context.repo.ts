import '@tanstack/react-start/server-only'
import { sql } from 'drizzle-orm'
import { businessDate, type OutletTimezone } from '~/lib/kernel'
import { getOutletBusinessDateConfig } from '~/modules/identity/public'
import { AppError } from '~/server/error-classify'
import type { TenantTx } from '~/server/db'

/** PKP status of the outlet's legal entity right now (snapshot source, BR-STK-036). */
export async function loadOutletIsPkp(tx: TenantTx, tenantId: string, outletId: string): Promise<boolean> {
  const res = await tx.execute<{ is_pkp: boolean }>(sql`
    SELECT le.is_pkp
    FROM outlet o
    JOIN legal_entity le ON le.tenant_id = o.tenant_id AND le.id = o.legal_entity_id
    WHERE o.tenant_id = ${tenantId}::uuid AND o.id = ${outletId}::uuid`)
  const row = res.rows[0]
  if (!row) throw new AppError('VALIDATION_FAILED', 'admin.stock.err.outletNotFound')
  return row.is_pkp
}

/** Outlet business date for `nowIso` (zone + cutoff, BR-TIM-*); GR posts on the posting day (BR-STK-037). */
export async function outletBusinessDateNow(tx: TenantTx, tenantId: string, outletId: string, nowIso: string): Promise<string> {
  const cfg = await getOutletBusinessDateConfig(tx, tenantId, outletId)
  if (!cfg) throw new AppError('VALIDATION_FAILED', 'admin.stock.err.outletNotFound')
  return businessDate(nowIso, cfg.timezone as OutletTimezone, cfg.dayCutoffTime.slice(0, 5))
}

/** Outlet-local calendar date for `nowIso` (cutoff 00:00; not the business date). */
export async function outletCalendarDateNow(tx: TenantTx, tenantId: string, outletId: string, nowIso: string): Promise<string> {
  const cfg = await getOutletBusinessDateConfig(tx, tenantId, outletId)
  if (!cfg) throw new AppError('VALIDATION_FAILED', 'admin.stock.err.outletNotFound')
  return businessDate(nowIso, cfg.timezone as OutletTimezone, '00:00')
}

/** Product `taxable` flag per SKU (default for GR lines, BR-STK-036 / BR-TAX-008). */
export async function loadSkuTaxable(tx: TenantTx, tenantId: string, skuIds: readonly string[]): Promise<Map<string, boolean>> {
  const out = new Map<string, boolean>()
  if (skuIds.length === 0) return out
  const res = await tx.execute<{ sku_id: string; taxable: boolean }>(sql`
    SELECT s.id AS sku_id, p.taxable
    FROM sku s JOIN product p ON p.tenant_id = s.tenant_id AND p.id = s.product_id
    WHERE s.tenant_id = ${tenantId}::uuid
      AND s.id IN (${sql.join([...new Set(skuIds)].map((id) => sql`${id}::uuid`), sql`, `)})`)
  for (const r of res.rows) out.set(r.sku_id, r.taxable)
  return out
}

/** Asserts the supplier is active and returns its PKP flag (BR-STK-048). */
export async function assertActiveSupplier(tx: TenantTx, tenantId: string, supplierId: string): Promise<{ isPkp: boolean }> {
  const res = await tx.execute<{ is_pkp: boolean }>(sql`
    SELECT is_pkp FROM supplier
    WHERE tenant_id = ${tenantId}::uuid AND id = ${supplierId}::uuid AND deleted_at IS NULL`)
  const row = res.rows[0]
  if (!row) throw new AppError('VALIDATION_FAILED', 'admin.stock.err.supplierRequired')
  return { isPkp: row.is_pkp }
}

/** BR-STK-048: a non-PKP supplier cannot carry PPN or VAT-inclusive prices. */
export function assertSupplierPpnAllowed(supplierIsPkp: boolean, ppnAmount: number, pricesIncludePpn: boolean): void {
  if (!supplierIsPkp && (ppnAmount !== 0 || pricesIncludePpn)) {
    throw new AppError('VALIDATION_FAILED', 'admin.stock.err.ppnSupplierNotPkp')
  }
}
