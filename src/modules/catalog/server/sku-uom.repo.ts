import '@tanstack/react-start/server-only'
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { MasterWriter } from '~/modules/sync/public'
import type { TenantTx } from '~/server/db'
import { chunkArray } from './chunk'
import { sku, skuUom } from './schema'

export interface SkuUomRow {
  id: string
  skuId: string
  uomId: string
  conversionFactor: string
  isBase: boolean
  version: number
  deletedAt: string | null
}

const skuUomSelect = {
  id: skuUom.id,
  skuId: skuUom.skuId,
  uomId: skuUom.uomId,
  conversionFactor: skuUom.conversionFactor,
  isBase: skuUom.isBase,
  version: skuUom.version,
  deletedAt: skuUom.deletedAt,
}

export async function findSkuUomById(tx: TenantTx, tenantId: string, id: string): Promise<SkuUomRow | null> {
  const rows = await tx
    .select(skuUomSelect)
    .from(skuUom)
    .where(and(eq(skuUom.tenantId, tenantId), eq(skuUom.id, id), isNull(skuUom.deletedAt)))
    .limit(1)
  return rows[0] ?? null
}

export async function findSkuUomBySkuAndUom(
  tx: TenantTx,
  tenantId: string,
  skuId: string,
  uomId: string,
): Promise<SkuUomRow | null> {
  const rows = await tx
    .select(skuUomSelect)
    .from(skuUom)
    .where(
      and(
        eq(skuUom.tenantId, tenantId),
        eq(skuUom.skuId, skuId),
        eq(skuUom.uomId, uomId),
        isNull(skuUom.deletedAt),
      ),
    )
    .limit(1)
  return rows[0] ?? null
}

export async function listSkuUomsBySkuIds(
  tx: TenantTx,
  tenantId: string,
  skuIds: readonly string[],
): Promise<SkuUomRow[]> {
  if (skuIds.length === 0) return []
  const out: SkuUomRow[] = []
  for (const batch of chunkArray(skuIds)) {
    const rows = await tx
      .select(skuUomSelect)
      .from(skuUom)
      .where(and(eq(skuUom.tenantId, tenantId), inArray(skuUom.skuId, batch), isNull(skuUom.deletedAt)))
      .orderBy(asc(skuUom.skuId), asc(skuUom.uomId))
    out.push(...rows)
  }
  return out
}

/** How many of these units still exist (not deleted). */
export async function countLiveSkuUoms(
  tx: TenantTx,
  tenantId: string,
  ids: readonly string[],
): Promise<number> {
  let total = 0
  for (const batch of chunkArray(ids)) {
    const rows = await tx
      .select({ id: skuUom.id })
      .from(skuUom)
      .where(and(eq(skuUom.tenantId, tenantId), inArray(skuUom.id, batch), isNull(skuUom.deletedAt)))
    total += rows.length
  }
  return total
}

export async function hasNonBaseActiveSkuUomForProductAndUom(
  tx: TenantTx,
  tenantId: string,
  productId: string,
  uomId: string,
): Promise<boolean> {
  const rows = await tx
    .select({ id: skuUom.id })
    .from(skuUom)
    .innerJoin(sku, and(eq(sku.tenantId, skuUom.tenantId), eq(sku.id, skuUom.skuId)))
    .where(
      and(
        eq(skuUom.tenantId, tenantId),
        eq(sku.productId, productId),
        eq(skuUom.uomId, uomId),
        eq(skuUom.isBase, false),
        isNull(skuUom.deletedAt),
        isNull(sku.deletedAt),
      ),
    )
    .limit(1)
  return rows.length > 0
}

/**
 * Batch form: returns keys `${productId}::${uomId}` for every product that has an active
 * non-base SKU-UoM row, so callers can test a (product, target UoM) pair with a Set lookup.
 */
export async function listProductUomKeysWithNonBaseSkuUom(
  tx: TenantTx,
  tenantId: string,
  productIds: readonly string[],
): Promise<Set<string>> {
  const out = new Set<string>()
  for (const batch of chunkArray(productIds)) {
    const rows = await tx
      .selectDistinct({ productId: sku.productId, uomId: skuUom.uomId })
      .from(skuUom)
      .innerJoin(sku, and(eq(sku.tenantId, skuUom.tenantId), eq(sku.id, skuUom.skuId)))
      .where(
        and(
          eq(skuUom.tenantId, tenantId),
          inArray(sku.productId, batch),
          eq(skuUom.isBase, false),
          isNull(skuUom.deletedAt),
          isNull(sku.deletedAt),
        ),
      )
    for (const row of rows) out.add(`${row.productId}::${row.uomId}`)
  }
  return out
}

export async function upsertSkuUomRow(
  tx: TenantTx,
  w: MasterWriter,
  params: {
    id: string
    skuId: string
    uomId: string
    conversionFactor: string
    isBase: boolean
    nowIso: string
  },
): Promise<SkuUomRow> {
  const rows = await tx
    .insert(skuUom)
    .values({
      id: params.id,
      tenantId: w.tenantId,
      version: w.version,
      createdAt: params.nowIso,
      updatedAt: params.nowIso,
      createdBy: w.actorUserId,
      updatedBy: w.actorUserId,
      deletedAt: null,
      skuId: params.skuId,
      uomId: params.uomId,
      conversionFactor: params.conversionFactor,
      isBase: params.isBase,
    })
    .onConflictDoUpdate({
      target: [skuUom.skuId, skuUom.uomId],
      set: {
        conversionFactor: params.conversionFactor,
        isBase: params.isBase,
        deletedAt: null,
        version: w.version,
        updatedAt: params.nowIso,
        updatedBy: w.actorUserId,
      },
    })
    .returning(skuUomSelect)
  return rows[0]!
}

export async function updateSkuUomRow(
  tx: TenantTx,
  w: MasterWriter,
  params: {
    id: string
    conversionFactor?: string
    nowIso: string
  },
): Promise<SkuUomRow | null> {
  const rows = await tx
    .update(skuUom)
    .set({
      ...(params.conversionFactor !== undefined ? { conversionFactor: params.conversionFactor } : {}),
      version: w.version,
      updatedAt: params.nowIso,
      updatedBy: w.actorUserId,
    })
    .where(and(eq(skuUom.tenantId, w.tenantId), eq(skuUom.id, params.id), isNull(skuUom.deletedAt)))
    .returning(skuUomSelect)
  return rows[0] ?? null
}

export async function updateBaseSkuUomForProduct(
  tx: TenantTx,
  w: MasterWriter,
  productId: string,
  newBaseUomId: string,
  nowIso: string,
): Promise<void> {
  const productSkus = await tx
    .select({ id: sku.id })
    .from(sku)
    .where(and(eq(sku.tenantId, w.tenantId), eq(sku.productId, productId), isNull(sku.deletedAt)))

  if (productSkus.length === 0) return

  await tx
    .update(skuUom)
    .set({
      uomId: newBaseUomId,
      version: w.version,
      updatedAt: nowIso,
      updatedBy: w.actorUserId,
    })
    .where(
      and(
        eq(skuUom.tenantId, w.tenantId),
        inArray(
          skuUom.skuId,
          productSkus.map((r) => r.id),
        ),
        eq(skuUom.isBase, true),
        isNull(skuUom.deletedAt),
      ),
    )
}

export async function tombstoneSkuUomRow(
  tx: TenantTx,
  w: MasterWriter,
  id: string,
  nowIso: string,
): Promise<boolean> {
  const rows = await tx
    .update(skuUom)
    .set({
      deletedAt: nowIso,
      version: w.version,
      updatedAt: nowIso,
      updatedBy: w.actorUserId,
    })
    .where(and(eq(skuUom.tenantId, w.tenantId), eq(skuUom.id, id), isNull(skuUom.deletedAt)))
    .returning({ id: skuUom.id })
  return rows.length > 0
}

export async function tombstoneSkuUomsBySkus(
  tx: TenantTx,
  w: MasterWriter,
  skuIds: readonly string[],
  nowIso: string,
): Promise<void> {
  for (const batch of chunkArray(skuIds)) {
    await tx
      .update(skuUom)
      .set({
        deletedAt: nowIso,
        version: w.version,
        updatedAt: nowIso,
        updatedBy: w.actorUserId,
      })
      .where(
        and(eq(skuUom.tenantId, w.tenantId), inArray(skuUom.skuId, batch), isNull(skuUom.deletedAt)),
      )
  }
}

export async function upsertSkuUomBatch(
  tx: TenantTx,
  w: MasterWriter,
  items: ReadonlyArray<{
    id: string
    skuId: string
    uomId: string
    conversionFactor: string
    isBase: boolean
    nowIso: string
  }>,
): Promise<void> {
  for (const batch of chunkArray(items)) {
    await tx
      .insert(skuUom)
      .values(
        batch.map((p) => ({
          id: p.id,
          tenantId: w.tenantId,
          version: w.version,
          createdAt: p.nowIso,
          updatedAt: p.nowIso,
          createdBy: w.actorUserId,
          updatedBy: w.actorUserId,
          deletedAt: null,
          skuId: p.skuId,
          uomId: p.uomId,
          conversionFactor: p.conversionFactor,
          isBase: p.isBase,
        })),
      )
      .onConflictDoUpdate({
        target: [skuUom.skuId, skuUom.uomId],
        set: {
          conversionFactor: sql`excluded.conversion_factor`,
          isBase: sql`excluded.is_base`,
          deletedAt: null,
          version: w.version,
          updatedAt: sql`excluded.updated_at`,
          updatedBy: w.actorUserId,
        },
      })
  }
}
