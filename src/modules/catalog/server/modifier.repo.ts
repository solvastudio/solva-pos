import '@tanstack/react-start/server-only'
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { MasterWriter } from '~/modules/sync/public'
import type { TenantTx } from '~/server/db'
import { chunkArray } from './chunk'
import { modifier } from './schema-fnb'
export {
  type ModifierGroupRow,
  findModifierGroupById,
  listModifierGroupsRows,
  insertModifierGroupRow,
  updateModifierGroupRow,
  tombstoneModifierGroupRow,
} from './modifier-group.repo'
export {
  type ModifierIngredientDetailRow,
  listModifierIngredientsByModifierIds,
  softDeleteModifierIngredients,
  softDeleteModifierIngredientsByGroupId,
  insertModifierIngredientRows,
} from './modifier-ingredient.repo'
export {
  type ProductModifierGroupLinkRow,
  countLinkedProductsByGroup,
  listProductModifierGroupLinks,
  findActiveModifierGroupProduct,
  upsertModifierGroupProductRows,
  upsertModifierGroupProductRow,
  tombstoneModifierGroupProductRow,
  tombstoneModifierGroupProductsByGroupId,
  listLinkedProductIds,
  countActiveLinksByProduct,
} from './modifier-link.repo'
export {
  findProductMetaForModifier,
  findActiveSkuIdsSet,
  getMinEffectiveBasePriceForProduct,
  countModifierGroupLinksForProduct,
  countActiveSkusWithoutRecipe,
  listActiveMenuSkusByGroup,
  listRecipesBySku,
  findPrimarySkuId,
  filterMenuProductIds,
  listMenuProductIdsInCategories,
} from './modifier-product.repo'
export {
  type ModifierOutletBlockRow,
  listActiveBlocksByModifierIds,
  upsertModifierOutletBlockRow,
  tombstoneModifierOutletBlockRows,
} from './modifier-block.repo'

export interface ModifierRow {
  id: string
  modifierGroupId: string
  name: string
  priceDelta: number
  isActive: boolean
  sortOrder: number
  isDefault: boolean
  maxQty: number
  version: number
  deletedAt: string | null
  createdAt: string
  updatedAt: string
}

const modifierSelect = {
  id: modifier.id,
  modifierGroupId: modifier.modifierGroupId,
  name: modifier.name,
  priceDelta: modifier.priceDelta,
  isActive: modifier.isActive,
  sortOrder: modifier.sortOrder,
  isDefault: modifier.isDefault,
  maxQty: modifier.maxQty,
  version: modifier.version,
  deletedAt: modifier.deletedAt,
  createdAt: modifier.createdAt,
  updatedAt: modifier.updatedAt,
}

/** The ids among `ids` whose option still exists in the master (not deleted). */
export async function listLiveModifierIds(
  tx: TenantTx,
  tenantId: string,
  ids: readonly string[],
): Promise<Set<string>> {
  const out = new Set<string>()
  for (const batch of chunkArray([...ids])) {
    const rows = await tx
      .select({ id: modifier.id })
      .from(modifier)
      .where(and(eq(modifier.tenantId, tenantId), inArray(modifier.id, batch), isNull(modifier.deletedAt)))
    for (const r of rows) out.add(r.id)
  }
  return out
}

export async function findModifierById(
  tx: TenantTx,
  tenantId: string,
  id: string,
): Promise<ModifierRow | null> {
  const rows = await tx
    .select(modifierSelect)
    .from(modifier)
    .where(and(eq(modifier.tenantId, tenantId), eq(modifier.id, id), isNull(modifier.deletedAt)))
    .limit(1)
  return rows[0] ?? null
}

export async function listModifiersByGroupIds(
  tx: TenantTx,
  tenantId: string,
  groupIds: readonly string[],
): Promise<ModifierRow[]> {
  if (groupIds.length === 0) return []
  const out: ModifierRow[] = []
  for (const chunk of chunkArray(groupIds)) {
    const rows = await tx
      .select(modifierSelect)
      .from(modifier)
      .where(
        and(
          eq(modifier.tenantId, tenantId),
          inArray(modifier.modifierGroupId, chunk),
          isNull(modifier.deletedAt),
        ),
      )
      .orderBy(asc(modifier.sortOrder), asc(modifier.name), asc(modifier.id))
    out.push(...rows)
  }
  return out
}

export async function insertModifierRow(
  tx: TenantTx,
  w: MasterWriter,
  input: {
    id: string
    modifierGroupId: string
    name: string
    priceDelta: number
    isActive: boolean
    sortOrder: number
    isDefault: boolean
    maxQty: number
    nowIso: string
  },
): Promise<ModifierRow> {
  const rows = await tx
    .insert(modifier)
    .values({
      id: input.id,
      tenantId: w.tenantId,
      modifierGroupId: input.modifierGroupId,
      name: input.name,
      priceDelta: input.priceDelta,
      isActive: input.isActive,
      sortOrder: input.sortOrder,
      isDefault: input.isDefault,
      maxQty: input.maxQty,
      version: w.version,
      createdAt: input.nowIso,
      updatedAt: input.nowIso,
      createdBy: w.actorUserId,
      updatedBy: w.actorUserId,
    })
    .returning(modifierSelect)
  return rows[0]!
}

export async function updateModifierRow(
  tx: TenantTx,
  w: MasterWriter,
  input: {
    id: string
    name: string
    priceDelta: number
    isActive: boolean
    sortOrder: number
    isDefault: boolean
    maxQty: number
    nowIso: string
  },
): Promise<ModifierRow> {
  const rows = await tx
    .update(modifier)
    .set({
      name: input.name,
      priceDelta: input.priceDelta,
      isActive: input.isActive,
      sortOrder: input.sortOrder,
      isDefault: input.isDefault,
      maxQty: input.maxQty,
      version: w.version,
      updatedAt: input.nowIso,
      updatedBy: w.actorUserId,
    })
    .where(and(eq(modifier.tenantId, w.tenantId), eq(modifier.id, input.id), isNull(modifier.deletedAt)))
    .returning(modifierSelect)
  return rows[0]!
}

export async function tombstoneModifierRow(
  tx: TenantTx,
  w: MasterWriter,
  id: string,
  nowIso: string,
): Promise<void> {
  await tx
    .update(modifier)
    .set({
      deletedAt: nowIso,
      version: w.version,
      updatedAt: nowIso,
      updatedBy: w.actorUserId,
    })
    .where(and(eq(modifier.tenantId, w.tenantId), eq(modifier.id, id), isNull(modifier.deletedAt)))
}

export async function tombstoneModifiersByGroupId(
  tx: TenantTx,
  w: MasterWriter,
  groupId: string,
  nowIso: string,
): Promise<void> {
  await tx
    .update(modifier)
    .set({
      deletedAt: nowIso,
      version: w.version,
      updatedAt: nowIso,
      updatedBy: w.actorUserId,
    })
    .where(
      and(
        eq(modifier.tenantId, w.tenantId),
        eq(modifier.modifierGroupId, groupId),
        isNull(modifier.deletedAt),
      ),
    )
}

/**
 * Clears `is_default` on every other active option of the group (BR-FNB-020).
 * Returns the ids that were cleared so the caller can audit them.
 */
export async function clearOtherDefaultModifiers(
  tx: TenantTx,
  w: MasterWriter,
  groupId: string,
  exceptModifierId: string,
  nowIso: string,
): Promise<string[]> {
  const rows = await tx
    .update(modifier)
    .set({ isDefault: false, version: w.version, updatedAt: nowIso, updatedBy: w.actorUserId })
    .where(
      and(
        eq(modifier.tenantId, w.tenantId),
        eq(modifier.modifierGroupId, groupId),
        isNull(modifier.deletedAt),
        eq(modifier.isDefault, true),
        sql`${modifier.id} <> ${exceptModifierId}`,
      ),
    )
    .returning({ id: modifier.id })
  return rows.map((r) => r.id)
}
