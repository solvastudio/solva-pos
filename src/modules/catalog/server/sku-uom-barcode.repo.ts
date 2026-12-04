import '@tanstack/react-start/server-only'
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { MasterWriter } from '~/modules/sync/public'
import type { TenantTx } from '~/server/db'
import { chunkArray } from './chunk'
import { product, sku, skuUom, skuUomBarcode, uom } from './schema'
import { markUnknownBarcodesResolved } from './unknown-barcode.repo'

export interface SkuUomBarcodeRow {
  id: string
  skuUomId: string
  barcode: string
  barcodeKey: string
  isPrimary: boolean
  sortOrder: number
  version: number
  deletedAt: string | null
}

export interface BarcodeHolder {
  barcodeId: string
  skuUomId: string
  skuId: string
  productId: string
  productName: string
  productIsActive: boolean
  skuIsActive: boolean
  variantLabel: string | null
  uomCode: string
}

const barcodeSelect = {
  id: skuUomBarcode.id,
  skuUomId: skuUomBarcode.skuUomId,
  barcode: skuUomBarcode.barcode,
  barcodeKey: skuUomBarcode.barcodeKey,
  isPrimary: skuUomBarcode.isPrimary,
  sortOrder: skuUomBarcode.sortOrder,
  version: skuUomBarcode.version,
  deletedAt: skuUomBarcode.deletedAt,
}

export async function listBarcodesBySkuUomIds(
  tx: TenantTx,
  tenantId: string,
  skuUomIds: readonly string[],
): Promise<SkuUomBarcodeRow[]> {
  if (skuUomIds.length === 0) return []
  const out: SkuUomBarcodeRow[] = []
  for (const batch of chunkArray(skuUomIds)) {
    const rows = await tx
      .select(barcodeSelect)
      .from(skuUomBarcode)
      .where(
        and(
          eq(skuUomBarcode.tenantId, tenantId),
          inArray(skuUomBarcode.skuUomId, batch),
          isNull(skuUomBarcode.deletedAt),
        ),
      )
      .orderBy(
        asc(skuUomBarcode.skuUomId),
        asc(skuUomBarcode.sortOrder),
        asc(skuUomBarcode.createdAt),
        asc(skuUomBarcode.id),
      )
    out.push(...rows)
  }
  return out
}

export async function findActiveBarcodeById(
  tx: TenantTx,
  tenantId: string,
  id: string,
): Promise<SkuUomBarcodeRow | null> {
  const rows = await tx
    .select(barcodeSelect)
    .from(skuUomBarcode)
    .where(and(eq(skuUomBarcode.tenantId, tenantId), eq(skuUomBarcode.id, id), isNull(skuUomBarcode.deletedAt)))
    .limit(1)
  return rows[0] ?? null
}

export async function findBarcodeHolderByKey(
  tx: TenantTx,
  tenantId: string,
  key: string,
): Promise<BarcodeHolder | null> {
  const rows = await tx
    .select({
      barcodeId: skuUomBarcode.id,
      skuUomId: skuUom.id,
      skuId: sku.id,
      productId: product.id,
      productName: product.name,
      productIsActive: product.isActive,
      skuIsActive: sku.isActive,
      variantLabel: sku.variantLabel,
      uomCode: uom.code,
    })
    .from(skuUomBarcode)
    .innerJoin(skuUom, and(eq(skuUom.tenantId, skuUomBarcode.tenantId), eq(skuUom.id, skuUomBarcode.skuUomId)))
    .innerJoin(sku, and(eq(sku.tenantId, skuUom.tenantId), eq(sku.id, skuUom.skuId)))
    .innerJoin(product, and(eq(product.tenantId, sku.tenantId), eq(product.id, sku.productId)))
    .innerJoin(uom, and(eq(uom.tenantId, skuUom.tenantId), eq(uom.id, skuUom.uomId)))
    .where(
      and(
        eq(skuUomBarcode.tenantId, tenantId),
        eq(skuUomBarcode.barcodeKey, key),
        isNull(skuUomBarcode.deletedAt),
      ),
    )
    .limit(1)
  return rows[0] ?? null
}

export async function listActiveBarcodesByKeys(
  tx: TenantTx,
  tenantId: string,
  keys: readonly string[],
): Promise<SkuUomBarcodeRow[]> {
  if (keys.length === 0) return []
  const out: SkuUomBarcodeRow[] = []
  for (const batch of chunkArray(keys)) {
    const rows = await tx
      .select(barcodeSelect)
      .from(skuUomBarcode)
      .where(
        and(
          eq(skuUomBarcode.tenantId, tenantId),
          inArray(skuUomBarcode.barcodeKey, batch),
          isNull(skuUomBarcode.deletedAt),
        ),
      )
    out.push(...rows)
  }
  return out
}

export async function countActiveBarcodes(
  tx: TenantTx,
  tenantId: string,
  skuUomId: string,
): Promise<number> {
  const rows = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(skuUomBarcode)
    .where(
      and(
        eq(skuUomBarcode.tenantId, tenantId),
        eq(skuUomBarcode.skuUomId, skuUomId),
        isNull(skuUomBarcode.deletedAt),
      ),
    )
  return rows[0]?.count ?? 0
}

export async function maxBarcodeSortOrder(
  tx: TenantTx,
  tenantId: string,
  skuUomId: string,
): Promise<number> {
  const rows = await tx
    .select({ maxSort: sql<number>`COALESCE(MAX(${skuUomBarcode.sortOrder}), -1)::int` })
    .from(skuUomBarcode)
    .where(
      and(
        eq(skuUomBarcode.tenantId, tenantId),
        eq(skuUomBarcode.skuUomId, skuUomId),
        isNull(skuUomBarcode.deletedAt),
      ),
    )
  return rows[0]?.maxSort ?? -1
}

export async function insertBarcodeRow(
  tx: TenantTx,
  w: MasterWriter,
  p: {
    id: string
    skuUomId: string
    barcode: string
    barcodeKey: string
    isPrimary: boolean
    sortOrder: number
    nowIso: string
  },
): Promise<SkuUomBarcodeRow> {
  const rows = await tx
    .insert(skuUomBarcode)
    .values({
      id: p.id,
      tenantId: w.tenantId,
      version: w.version,
      createdAt: p.nowIso,
      updatedAt: p.nowIso,
      createdBy: w.actorUserId,
      updatedBy: w.actorUserId,
      deletedAt: null,
      skuUomId: p.skuUomId,
      barcode: p.barcode,
      barcodeKey: p.barcodeKey,
      isPrimary: p.isPrimary,
      sortOrder: p.sortOrder,
    })
    .returning(barcodeSelect)
  await markUnknownBarcodesResolved(tx, w.tenantId, [p.barcodeKey], p.nowIso)
  return rows[0]!
}

export async function setBarcodePrimaryFlag(
  tx: TenantTx,
  w: MasterWriter,
  id: string,
  isPrimary: boolean,
  nowIso: string,
): Promise<SkuUomBarcodeRow | null> {
  const rows = await tx
    .update(skuUomBarcode)
    .set({
      isPrimary,
      version: w.version,
      updatedAt: nowIso,
      updatedBy: w.actorUserId,
    })
    .where(and(eq(skuUomBarcode.tenantId, w.tenantId), eq(skuUomBarcode.id, id), isNull(skuUomBarcode.deletedAt)))
    .returning(barcodeSelect)
  return rows[0] ?? null
}

export async function tombstoneBarcodeRow(
  tx: TenantTx,
  w: MasterWriter,
  id: string,
  nowIso: string,
): Promise<SkuUomBarcodeRow | null> {
  const rows = await tx
    .update(skuUomBarcode)
    .set({
      deletedAt: nowIso,
      isPrimary: false,
      version: w.version,
      updatedAt: nowIso,
      updatedBy: w.actorUserId,
    })
    .where(and(eq(skuUomBarcode.tenantId, w.tenantId), eq(skuUomBarcode.id, id), isNull(skuUomBarcode.deletedAt)))
    .returning(barcodeSelect)
  return rows[0] ?? null
}

export async function tombstoneBarcodesBySkuUomIds(
  tx: TenantTx,
  w: MasterWriter,
  skuUomIds: readonly string[],
  nowIso: string,
): Promise<number> {
  if (skuUomIds.length === 0) return 0
  let count = 0
  for (const batch of chunkArray(skuUomIds)) {
    const rows = await tx
      .update(skuUomBarcode)
      .set({
        deletedAt: nowIso,
        isPrimary: false,
        version: w.version,
        updatedAt: nowIso,
        updatedBy: w.actorUserId,
      })
      .where(
        and(
          eq(skuUomBarcode.tenantId, w.tenantId),
          inArray(skuUomBarcode.skuUomId, batch),
          isNull(skuUomBarcode.deletedAt),
        ),
      )
      .returning({ id: skuUomBarcode.id })
    count += rows.length
  }
  return count
}

export async function insertBarcodeRowsBatch(
  tx: TenantTx,
  w: MasterWriter,
  rows: ReadonlyArray<{
    id: string
    skuUomId: string
    barcode: string
    barcodeKey: string
    isPrimary: boolean
    sortOrder: number
  }>,
  nowIso: string,
): Promise<number> {
  if (rows.length === 0) return 0
  let count = 0
  for (const batch of chunkArray(rows)) {
    const inserted = await tx
      .insert(skuUomBarcode)
      .values(
        batch.map((r) => ({
          id: r.id,
          tenantId: w.tenantId,
          version: w.version,
          createdAt: nowIso,
          updatedAt: nowIso,
          createdBy: w.actorUserId,
          updatedBy: w.actorUserId,
          deletedAt: null,
          skuUomId: r.skuUomId,
          barcode: r.barcode,
          barcodeKey: r.barcodeKey,
          isPrimary: r.isPrimary,
          sortOrder: r.sortOrder,
        })),
      )
      .returning({ id: skuUomBarcode.id })
    count += inserted.length
  }
  await markUnknownBarcodesResolved(
    tx,
    w.tenantId,
    rows.map((r) => r.barcodeKey),
    nowIso,
  )
  return count
}

export async function tombstoneBarcodeRowsByIds(
  tx: TenantTx,
  w: MasterWriter,
  ids: readonly string[],
  nowIso: string,
): Promise<number> {
  if (ids.length === 0) return 0
  let count = 0
  for (const batch of chunkArray(ids)) {
    const rows = await tx
      .update(skuUomBarcode)
      .set({
        deletedAt: nowIso,
        isPrimary: false,
        version: w.version,
        updatedAt: nowIso,
        updatedBy: w.actorUserId,
      })
      .where(
        and(
          eq(skuUomBarcode.tenantId, w.tenantId),
          inArray(skuUomBarcode.id, batch),
          isNull(skuUomBarcode.deletedAt),
        ),
      )
      .returning({ id: skuUomBarcode.id })
    count += rows.length
  }
  return count
}

export async function setBarcodePrimaryFlagsByIds(
  tx: TenantTx,
  w: MasterWriter,
  ids: readonly string[],
  isPrimary: boolean,
  nowIso: string,
): Promise<number> {
  if (ids.length === 0) return 0
  let count = 0
  for (const batch of chunkArray(ids)) {
    const rows = await tx
      .update(skuUomBarcode)
      .set({
        isPrimary,
        version: w.version,
        updatedAt: nowIso,
        updatedBy: w.actorUserId,
      })
      .where(
        and(
          eq(skuUomBarcode.tenantId, w.tenantId),
          inArray(skuUomBarcode.id, batch),
          isNull(skuUomBarcode.deletedAt),
        ),
      )
      .returning({ id: skuUomBarcode.id })
    count += rows.length
  }
  return count
}
