import '@tanstack/react-start/server-only'
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { ModifierAdjustType } from '~/lib/contracts'
import type { TenantTx } from '~/server/db'
import { chunkArray } from './chunk'
import { modifierSkuOverride, modifierSkuOverrideItem } from './schema-fnb'
import { product, sku, uom } from './schema'
import type { ModifierIngredientDetailRow } from './modifier.repo'

const replacementSku = alias(sku, 'replacement_sku')
const replacementProduct = alias(product, 'replacement_product')
const replacementUom = alias(uom, 'replacement_uom')

export interface OverrideHeaderRow {
  id: string
  menuSkuId: string
  modifierId: string
}

export interface OverrideItemRow extends ModifierIngredientDetailRow {
  overrideId: string
  menuSkuId: string
}

/** Active override headers of one menu SKU. */
export async function listOverrideHeadersForSku(
  tx: TenantTx,
  tenantId: string,
  menuSkuId: string,
): Promise<OverrideHeaderRow[]> {
  return tx
    .select({
      id: modifierSkuOverride.id,
      menuSkuId: modifierSkuOverride.menuSkuId,
      modifierId: modifierSkuOverride.modifierId,
    })
    .from(modifierSkuOverride)
    .where(
      and(
        eq(modifierSkuOverride.tenantId, tenantId),
        eq(modifierSkuOverride.menuSkuId, menuSkuId),
        isNull(modifierSkuOverride.deletedAt),
      ),
    )
}

export async function findOverrideHeader(
  tx: TenantTx,
  tenantId: string,
  menuSkuId: string,
  modifierId: string,
): Promise<OverrideHeaderRow | null> {
  const rows = await tx
    .select({
      id: modifierSkuOverride.id,
      menuSkuId: modifierSkuOverride.menuSkuId,
      modifierId: modifierSkuOverride.modifierId,
    })
    .from(modifierSkuOverride)
    .where(
      and(
        eq(modifierSkuOverride.tenantId, tenantId),
        eq(modifierSkuOverride.menuSkuId, menuSkuId),
        eq(modifierSkuOverride.modifierId, modifierId),
        isNull(modifierSkuOverride.deletedAt),
      ),
    )
    .limit(1)
  return rows[0] ?? null
}

export async function insertOverrideHeader(
  tx: TenantTx,
  tenantId: string,
  row: { id: string; menuSkuId: string; modifierId: string },
  actorUserId: string,
  nowIso: string,
): Promise<void> {
  await tx.insert(modifierSkuOverride).values({
    id: row.id,
    tenantId,
    menuSkuId: row.menuSkuId,
    modifierId: row.modifierId,
    createdAt: nowIso,
    updatedAt: nowIso,
    createdBy: actorUserId,
    updatedBy: actorUserId,
  })
}

export async function softDeleteOverrideHeader(
  tx: TenantTx,
  tenantId: string,
  overrideId: string,
  actorUserId: string,
  nowIso: string,
): Promise<void> {
  await tx
    .update(modifierSkuOverride)
    .set({ deletedAt: nowIso, updatedAt: nowIso, updatedBy: actorUserId })
    .where(and(eq(modifierSkuOverride.tenantId, tenantId), eq(modifierSkuOverride.id, overrideId)))
}

export async function softDeleteOverrideItems(
  tx: TenantTx,
  tenantId: string,
  overrideId: string,
  actorUserId: string,
  nowIso: string,
): Promise<void> {
  await tx
    .update(modifierSkuOverrideItem)
    .set({ deletedAt: nowIso, updatedAt: nowIso, updatedBy: actorUserId })
    .where(
      and(
        eq(modifierSkuOverrideItem.tenantId, tenantId),
        eq(modifierSkuOverrideItem.overrideId, overrideId),
        isNull(modifierSkuOverrideItem.deletedAt),
      ),
    )
}

export async function insertOverrideItems(
  tx: TenantTx,
  tenantId: string,
  overrideId: string,
  rows: readonly {
    id: string
    ingredientSkuId: string
    replacementSkuId: string | null
    adjustType: ModifierAdjustType
    qty: string | null
  }[],
  actorUserId: string,
  nowIso: string,
): Promise<void> {
  if (rows.length === 0) return
  await tx.insert(modifierSkuOverrideItem).values(
    rows.map((r) => ({
      id: r.id,
      tenantId,
      overrideId,
      ingredientSkuId: r.ingredientSkuId,
      replacementSkuId: r.replacementSkuId,
      adjustType: r.adjustType,
      qty: r.qty,
      createdAt: nowIso,
      updatedAt: nowIso,
      createdBy: actorUserId,
      updatedBy: actorUserId,
    })),
  )
}

/** Active override items (with ingredient display data) of the given menu SKU, for the admin view. */
export async function listOverrideItemDetailsForSku(
  tx: TenantTx,
  tenantId: string,
  menuSkuId: string,
): Promise<OverrideItemRow[]> {
  const rows = await tx
    .select({
      id: modifierSkuOverrideItem.id,
      overrideId: modifierSkuOverrideItem.overrideId,
      menuSkuId: modifierSkuOverride.menuSkuId,
      modifierId: modifierSkuOverride.modifierId,
      ingredientSkuId: modifierSkuOverrideItem.ingredientSkuId,
      ingredientSkuCode: sku.skuCode,
      ingredientProductName: product.name,
      ingredientVariantLabel: sku.variantLabel,
      uomCode: uom.code,
      adjustType: modifierSkuOverrideItem.adjustType,
      qty: modifierSkuOverrideItem.qty,
      replacementSkuId: modifierSkuOverrideItem.replacementSkuId,
      replacementSkuCode: replacementSku.skuCode,
      replacementProductName: replacementProduct.name,
      replacementVariantLabel: replacementSku.variantLabel,
      replacementUomCode: replacementUom.code,
    })
    .from(modifierSkuOverrideItem)
    .innerJoin(
      modifierSkuOverride,
      and(
        eq(modifierSkuOverride.tenantId, modifierSkuOverrideItem.tenantId),
        eq(modifierSkuOverride.id, modifierSkuOverrideItem.overrideId),
      ),
    )
    .innerJoin(
      sku,
      and(eq(sku.tenantId, modifierSkuOverrideItem.tenantId), eq(sku.id, modifierSkuOverrideItem.ingredientSkuId)),
    )
    .innerJoin(product, and(eq(product.tenantId, sku.tenantId), eq(product.id, sku.productId)))
    .innerJoin(uom, and(eq(uom.tenantId, product.tenantId), eq(uom.id, product.baseUomId)))
    .leftJoin(
      replacementSku,
      and(
        eq(replacementSku.tenantId, modifierSkuOverrideItem.tenantId),
        eq(replacementSku.id, modifierSkuOverrideItem.replacementSkuId),
      ),
    )
    .leftJoin(
      replacementProduct,
      and(
        eq(replacementProduct.tenantId, replacementSku.tenantId),
        eq(replacementProduct.id, replacementSku.productId),
      ),
    )
    .leftJoin(
      replacementUom,
      and(
        eq(replacementUom.tenantId, replacementProduct.tenantId),
        eq(replacementUom.id, replacementProduct.baseUomId),
      ),
    )
    .where(
      and(
        eq(modifierSkuOverrideItem.tenantId, tenantId),
        eq(modifierSkuOverride.menuSkuId, menuSkuId),
        isNull(modifierSkuOverrideItem.deletedAt),
        isNull(modifierSkuOverride.deletedAt),
      ),
    )
    .orderBy(asc(product.name), asc(sku.skuCode), asc(modifierSkuOverrideItem.id))
  return rows.map((r) => ({ ...r, adjustType: r.adjustType as ModifierAdjustType }))
}

/** Number of active SKUs that override each given option. */
export async function countOverrideSkusByModifierIds(
  tx: TenantTx,
  tenantId: string,
  modifierIds: readonly string[],
): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  for (const chunk of chunkArray([...new Set(modifierIds)])) {
    const rows = await tx
      .select({
        modifierId: modifierSkuOverride.modifierId,
        cnt: sql<number>`count(*)::int`,
      })
      .from(modifierSkuOverride)
      .innerJoin(
        sku,
        and(eq(sku.tenantId, modifierSkuOverride.tenantId), eq(sku.id, modifierSkuOverride.menuSkuId), isNull(sku.deletedAt)),
      )
      .where(
        and(
          eq(modifierSkuOverride.tenantId, tenantId),
          inArray(modifierSkuOverride.modifierId, chunk),
          isNull(modifierSkuOverride.deletedAt),
        ),
      )
      .groupBy(modifierSkuOverride.modifierId)
    for (const r of rows) out.set(r.modifierId, r.cnt)
  }
  return out
}
