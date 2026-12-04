import '@tanstack/react-start/server-only'
import { sql } from 'drizzle-orm'
import { withTenant, withTenantReadOnly, type TenantTx } from '~/server/db'
import { AppError } from '~/server/error-classify'
import { parseOrThrow } from '~/server/parse-or-throw'
import {
  barcodeKey,
  listUnknownBarcodesSchema,
  unknownBarcodeActionSchema,
  type UnknownBarcodeView,
} from '../shared'
import {
  newIdFrom,
  nowIsoFrom,
  requireCatalogPermission,
  type CatalogActor,
  type CatalogServiceDeps,
} from './auth'
import { addBarcode } from './barcode.service'
import { listSkuUomsBySkuIds } from './sku-uom.repo'
import {
  findUnknownBarcodeById,
  ignoreUnknownBarcodeRow,
  listUnknownBarcodeRows,
  upsertUnknownBarcodeReports,
} from './unknown-barcode.repo'

export async function listUnknownBarcodes(
  actor: CatalogActor,
  rawInput: unknown,
): Promise<UnknownBarcodeView[]> {
  const parsed = parseOrThrow(listUnknownBarcodesSchema, rawInput ?? {}, 'Invalid filter')
  requireCatalogPermission(actor, parsed.outletId ? { outletId: parsed.outletId } : undefined)
  // Outlet-scoped managers only see reports of their own outlets (an undefined scope fails closed).
  const outletIds = actor.outletIds === null ? undefined : (actor.outletIds ?? [])
  return withTenantReadOnly(actor.tenantId, async (tx) => {
    const rows = await listUnknownBarcodeRows(tx, actor.tenantId, {
      ...parsed,
      ...(outletIds ? { outletIds } : {}),
    })
    return rows.map((r) => ({
      id: r.id,
      outletId: r.outletId,
      barcode: r.barcode,
      scanCount: r.scanCount,
      firstSeenAt: r.firstSeenAt,
      lastSeenAt: r.lastSeenAt,
      status: r.status as UnknownBarcodeView['status'],
    }))
  })
}

/** Ignore, or register the barcode on the base unit of a SKU (BR-CAT-031, FR-CAT-021). */
export async function applyUnknownBarcodeAction(
  actor: CatalogActor,
  rawInput: unknown,
  deps?: CatalogServiceDeps,
): Promise<{ done: true }> {
  requireCatalogPermission(actor)
  const parsed = parseOrThrow(unknownBarcodeActionSchema, rawInput, 'Invalid action')
  const nowIso = nowIsoFrom(deps)

  if (parsed.action === 'ignore') {
    await withTenant(actor.tenantId, async (tx) => {
      const row = await findUnknownBarcodeById(tx, actor.tenantId, parsed.id)
      if (!row) throw new AppError('VALIDATION_FAILED', 'admin.unknownBarcodes.notFound')
      requireCatalogPermission(actor, { outletId: row.outletId })
      const ok = await ignoreUnknownBarcodeRow(tx, {
        tenantId: actor.tenantId,
        id: parsed.id,
        actorUserId: actor.appUserId,
        nowIso,
      })
      if (!ok) throw new AppError('VALIDATION_FAILED', 'admin.unknownBarcodes.notOpen')
    })
    return { done: true }
  }

  const target = await withTenantReadOnly(actor.tenantId, async (tx) => {
    const row = await findUnknownBarcodeById(tx, actor.tenantId, parsed.id)
    if (!row) throw new AppError('VALIDATION_FAILED', 'admin.unknownBarcodes.notFound')
    requireCatalogPermission(actor, { outletId: row.outletId })
    const skuUoms = await listSkuUomsBySkuIds(tx, actor.tenantId, [parsed.skuId])
    const base = skuUoms.find((u) => u.isBase)
    if (!base) throw new AppError('VALIDATION_FAILED', 'admin.unknownBarcodes.skuNotFound')
    return { barcode: row.barcode, skuUomId: base.id }
  })
  // addBarcode checks the 50-barcode limit and duplicates; inserting resolves the report.
  await addBarcode(actor, { skuUomId: target.skuUomId, barcode: target.barcode }, deps)
  return { done: true }
}

/**
 * Records one unknown barcode scanned in a back-office stock document (BR-CAT-034, BR-CAT-031).
 * Runs inside the caller's tenant transaction; does nothing for an empty key or an outlet outside the tenant.
 */
export async function recordBackOfficeUnknownBarcode(
  tx: TenantTx,
  params: { tenantId: string; outletId: string; barcode: string },
  deps?: CatalogServiceDeps,
): Promise<void> {
  const barcode = params.barcode.trim()
  const key = barcodeKey(barcode)
  if (key.length === 0) return
  const outletRes = await tx.execute(
    sql`SELECT 1 FROM outlet WHERE tenant_id = ${params.tenantId}::uuid AND id = ${params.outletId}::uuid`,
  )
  if (outletRes.rows.length === 0) return
  await upsertUnknownBarcodeReports(tx, {
    tenantId: params.tenantId,
    outletId: params.outletId,
    reports: [{ barcode, barcodeKey: key, count: 1 }],
    nowIso: nowIsoFrom(deps),
    newId: () => newIdFrom(deps),
  })
}
