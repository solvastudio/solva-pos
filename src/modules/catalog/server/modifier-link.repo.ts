import '@tanstack/react-start/server-only'
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { ModifierSelectionType } from '~/lib/contracts'
import type { MasterWriter } from '~/modules/sync/public'
import type { TenantTx } from '~/server/db'
import { chunkArray } from './chunk'
import { product } from './schema'
import { modifierGroup, modifierGroupProduct } from './schema-fnb'

export interface ProductModifierGroupLinkRow {
  linkId: string
  modifierGroupId: string
  productId: string
  sortOrder: number
  groupName: string
  selectionType: ModifierSelectionType
  minSelect: number
  maxSelect: number | null
  isActive: boolean
}

export async function countLinkedProductsByGroup(
  tx: TenantTx,
  tenantId: string,
): Promise<ReadonlyMap<string, number>> {
  const rows = await tx
    .select({
      modifierGroupId: modifierGroupProduct.modifierGroupId,
      cnt: sql<number>`count(*)::int`,
    })
    .from(modifierGroupProduct)
    .innerJoin(
      product,
      and(
        eq(product.tenantId, modifierGroupProduct.tenantId),
        eq(product.id, modifierGroupProduct.productId),
        isNull(product.deletedAt),
      ),
    )
    .where(and(eq(modifierGroupProduct.tenantId, tenantId), isNull(modifierGroupProduct.deletedAt)))
    .groupBy(modifierGroupProduct.modifierGroupId)

  const map = new Map<string, number>()
  for (const r of rows) {
    map.set(r.modifierGroupId, Number(r.cnt))
  }
  return map
}

export async function listProductModifierGroupLinks(
  tx: TenantTx,
  tenantId: string,
  productId: string,
): Promise<ProductModifierGroupLinkRow[]> {
  const rows = await tx
    .select({
      linkId: modifierGroupProduct.id,
      modifierGroupId: modifierGroupProduct.modifierGroupId,
      productId: modifierGroupProduct.productId,
      sortOrder: modifierGroupProduct.sortOrder,
      groupName: modifierGroup.name,
      selectionType: modifierGroup.selectionType,
      minSelect: modifierGroup.minSelect,
      maxSelect: modifierGroup.maxSelect,
      isActive: modifierGroup.isActive,
    })
    .from(modifierGroupProduct)
    .innerJoin(
      modifierGroup,
      and(
        eq(modifierGroup.tenantId, modifierGroupProduct.tenantId),
        eq(modifierGroup.id, modifierGroupProduct.modifierGroupId),
        isNull(modifierGroup.deletedAt),
      ),
    )
    .where(
      and(
        eq(modifierGroupProduct.tenantId, tenantId),
        eq(modifierGroupProduct.productId, productId),
        isNull(modifierGroupProduct.deletedAt),
      ),
    )
    .orderBy(asc(modifierGroupProduct.sortOrder), asc(modifierGroup.name), asc(modifierGroup.id))

  return rows.map((r) => ({ ...r, selectionType: r.selectionType as ModifierSelectionType }))
}

export async function findActiveModifierGroupProduct(
  tx: TenantTx,
  tenantId: string,
  modifierGroupId: string,
  productId: string,
): Promise<{ id: string } | null> {
  const rows = await tx
    .select({ id: modifierGroupProduct.id })
    .from(modifierGroupProduct)
    .where(
      and(
        eq(modifierGroupProduct.tenantId, tenantId),
        eq(modifierGroupProduct.modifierGroupId, modifierGroupId),
        eq(modifierGroupProduct.productId, productId),
        isNull(modifierGroupProduct.deletedAt),
      ),
    )
    .limit(1)
  return rows[0] ?? null
}

export async function upsertModifierGroupProductRows(
  tx: TenantTx,
  w: MasterWriter,
  inputs: readonly { id: string; modifierGroupId: string; productId: string; sortOrder: number }[],
  nowIso: string,
): Promise<{ id: string; modifierGroupId: string; productId: string; sortOrder: number; version: number }[]> {
  const out: Awaited<ReturnType<typeof upsertModifierGroupProductRows>> = []
  for (const chunk of chunkArray(inputs)) {
    const rows = await tx
      .insert(modifierGroupProduct)
      .values(
        chunk.map((input) => ({
          id: input.id,
          tenantId: w.tenantId,
          modifierGroupId: input.modifierGroupId,
          productId: input.productId,
          sortOrder: input.sortOrder,
          version: w.version,
          createdAt: nowIso,
          updatedAt: nowIso,
          createdBy: w.actorUserId,
          updatedBy: w.actorUserId,
        })),
      )
      .onConflictDoUpdate({
        target: [modifierGroupProduct.modifierGroupId, modifierGroupProduct.productId],
        set: {
          deletedAt: null,
          sortOrder: sql`excluded.sort_order`,
          version: w.version,
          updatedAt: nowIso,
          updatedBy: w.actorUserId,
        },
      })
      .returning({
        id: modifierGroupProduct.id,
        modifierGroupId: modifierGroupProduct.modifierGroupId,
        productId: modifierGroupProduct.productId,
        sortOrder: modifierGroupProduct.sortOrder,
        version: modifierGroupProduct.version,
      })
    out.push(...rows)
  }
  return out
}

export async function upsertModifierGroupProductRow(
  tx: TenantTx,
  w: MasterWriter,
  input: { id: string; modifierGroupId: string; productId: string; sortOrder: number; nowIso: string },
): Promise<{ id: string; modifierGroupId: string; productId: string; sortOrder: number; version: number }> {
  return (await upsertModifierGroupProductRows(tx, w, [input], input.nowIso))[0]!
}

export async function tombstoneModifierGroupProductRow(
  tx: TenantTx,
  w: MasterWriter,
  modifierGroupId: string,
  productId: string,
  nowIso: string,
): Promise<void> {
  await tx
    .update(modifierGroupProduct)
    .set({
      deletedAt: nowIso,
      version: w.version,
      updatedAt: nowIso,
      updatedBy: w.actorUserId,
    })
    .where(
      and(
        eq(modifierGroupProduct.tenantId, w.tenantId),
        eq(modifierGroupProduct.modifierGroupId, modifierGroupId),
        eq(modifierGroupProduct.productId, productId),
        isNull(modifierGroupProduct.deletedAt),
      ),
    )
}

export async function tombstoneModifierGroupProductsByGroupId(
  tx: TenantTx,
  w: MasterWriter,
  groupId: string,
  nowIso: string,
): Promise<void> {
  await tx
    .update(modifierGroupProduct)
    .set({
      deletedAt: nowIso,
      version: w.version,
      updatedAt: nowIso,
      updatedBy: w.actorUserId,
    })
    .where(
      and(
        eq(modifierGroupProduct.tenantId, w.tenantId),
        eq(modifierGroupProduct.modifierGroupId, groupId),
        isNull(modifierGroupProduct.deletedAt),
      ),
    )
}

/** Product ids (among `productIds`) that already have an active link to the group. */
export async function listLinkedProductIds(
  tx: TenantTx,
  tenantId: string,
  modifierGroupId: string,
  productIds: readonly string[],
): Promise<Set<string>> {
  const linked = new Set<string>()
  for (const chunk of chunkArray(productIds)) {
    const rows = await tx
      .select({ productId: modifierGroupProduct.productId })
      .from(modifierGroupProduct)
      .where(
        and(
          eq(modifierGroupProduct.tenantId, tenantId),
          eq(modifierGroupProduct.modifierGroupId, modifierGroupId),
          inArray(modifierGroupProduct.productId, chunk),
          isNull(modifierGroupProduct.deletedAt),
        ),
      )
    for (const r of rows) linked.add(r.productId)
  }
  return linked
}

/** Number of active links per product (used as the next `sort_order`). */
export async function countActiveLinksByProduct(
  tx: TenantTx,
  tenantId: string,
  productIds: readonly string[],
): Promise<Map<string, number>> {
  const map = new Map<string, number>()
  for (const chunk of chunkArray(productIds)) {
    const rows = await tx
      .select({
        productId: modifierGroupProduct.productId,
        cnt: sql<number>`count(*)::int`,
      })
      .from(modifierGroupProduct)
      .where(
        and(
          eq(modifierGroupProduct.tenantId, tenantId),
          inArray(modifierGroupProduct.productId, chunk),
          isNull(modifierGroupProduct.deletedAt),
        ),
      )
      .groupBy(modifierGroupProduct.productId)
    for (const r of rows) map.set(r.productId, Number(r.cnt))
  }
  return map
}
