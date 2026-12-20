import '@tanstack/react-start/server-only'
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { TenantTx } from '~/server/db'
import type { ProductType } from '../shared'
import type { RecipeSkuMeta } from '../domain/recipe'
import { chunkArray } from './chunk'
import { product, sku, uom } from './schema'
import {
  modifier,
  modifierGroup,
  modifierGroupProduct,
  modifierIngredient,
  modifierSkuOverride,
  modifierSkuOverrideItem,
  recipeItem,
} from './schema-fnb'

export interface MenuSkuMetaRow {
  skuId: string
  productId: string
  productType: ProductType
  trackStock: boolean
  usedAsIngredient: boolean
}

export interface RecipeItemDetailRow {
  id: string
  menuSkuId: string
  ingredientSkuId: string
  ingredientSkuCode: string
  ingredientProductName: string
  ingredientVariantLabel: string | null
  ingredientTrackStock: boolean
  uomCode: string
  qty: string
}

/** Meta of each menu SKU that exists; missing and deleted SKUs are absent from the map. */
export async function findMenuSkuMetas(
  tx: TenantTx,
  tenantId: string,
  menuSkuIds: readonly string[],
): Promise<Map<string, MenuSkuMetaRow>> {
  const map = new Map<string, MenuSkuMetaRow>()
  for (const chunk of chunkArray([...new Set(menuSkuIds)])) {
    const rows = await tx
      .select({
        skuId: sku.id,
        productId: product.id,
        productType: product.productType,
        trackStock: product.trackStock,
      })
      .from(sku)
      .innerJoin(
        product,
        and(eq(product.tenantId, sku.tenantId), eq(product.id, sku.productId), isNull(product.deletedAt)),
      )
      .where(and(eq(sku.tenantId, tenantId), inArray(sku.id, chunk), isNull(sku.deletedAt)))

    const used = await listSkuIdsUsedAsIngredient(tx, tenantId, chunk)
    for (const row of rows) {
      map.set(row.skuId, {
        skuId: row.skuId,
        productId: row.productId,
        productType: row.productType as ProductType,
        trackStock: row.trackStock,
        usedAsIngredient: used.has(row.skuId),
      })
    }
  }
  return map
}

export async function findMenuSkuMeta(
  tx: TenantTx,
  tenantId: string,
  menuSkuId: string,
): Promise<MenuSkuMetaRow | null> {
  return (await findMenuSkuMetas(tx, tenantId, [menuSkuId])).get(menuSkuId) ?? null
}

export async function findIngredientSkusMeta(
  tx: TenantTx,
  tenantId: string,
  skuIds: readonly string[],
): Promise<Map<string, RecipeSkuMeta>> {
  const map = new Map<string, RecipeSkuMeta>()
  if (skuIds.length === 0) return map

  const uniqueIds = [...new Set(skuIds)]
  const hasOwnRecipeSet = new Set<string>()
  for (const chunk of chunkArray(uniqueIds)) {
    const recipeRows = await tx
      .select({ menuSkuId: recipeItem.menuSkuId })
      .from(recipeItem)
      .where(
        and(
          eq(recipeItem.tenantId, tenantId),
          inArray(recipeItem.menuSkuId, chunk),
          isNull(recipeItem.deletedAt),
        ),
      )
    for (const r of recipeRows) hasOwnRecipeSet.add(r.menuSkuId)

    const skuRows = await tx
      .select({
        skuId: sku.id,
        productType: product.productType,
        trackStock: product.trackStock,
      })
      .from(sku)
      .innerJoin(
        product,
        and(eq(product.tenantId, sku.tenantId), eq(product.id, sku.productId), isNull(product.deletedAt)),
      )
      .where(and(eq(sku.tenantId, tenantId), inArray(sku.id, chunk), isNull(sku.deletedAt)))

    for (const s of skuRows) {
      map.set(s.skuId, {
        productType: s.productType as ProductType,
        trackStock: s.trackStock,
        hasOwnRecipe: hasOwnRecipeSet.has(s.skuId),
      })
    }
  }
  return map
}

/** SKU ids (from the given list) that are an ingredient of at least one active recipe row. */
export async function listSkuIdsUsedAsIngredient(
  tx: TenantTx,
  tenantId: string,
  skuIds: readonly string[],
): Promise<Set<string>> {
  const used = new Set<string>()
  for (const chunk of chunkArray([...new Set(skuIds)])) {
    const rows = await tx
      .select({ id: recipeItem.ingredientSkuId })
      .from(recipeItem)
      .where(
        and(
          eq(recipeItem.tenantId, tenantId),
          inArray(recipeItem.ingredientSkuId, chunk),
          isNull(recipeItem.deletedAt),
        ),
      )
    for (const r of rows) used.add(r.id)
  }
  return used
}

export async function listRecipeRowsForMenuSkus(
  tx: TenantTx,
  tenantId: string,
  menuSkuIds: readonly string[],
): Promise<RecipeItemDetailRow[]> {
  if (menuSkuIds.length === 0) return []
  const out: RecipeItemDetailRow[] = []
  for (const chunk of chunkArray([...new Set(menuSkuIds)])) {
    const rows = await tx
      .select({
        id: recipeItem.id,
        menuSkuId: recipeItem.menuSkuId,
        ingredientSkuId: recipeItem.ingredientSkuId,
        ingredientSkuCode: sku.skuCode,
        ingredientProductName: product.name,
        ingredientVariantLabel: sku.variantLabel,
        ingredientTrackStock: product.trackStock,
        uomCode: uom.code,
        qty: recipeItem.qty,
      })
      .from(recipeItem)
      .innerJoin(
        sku,
        and(eq(sku.tenantId, recipeItem.tenantId), eq(sku.id, recipeItem.ingredientSkuId)),
      )
      .innerJoin(
        product,
        and(eq(product.tenantId, sku.tenantId), eq(product.id, sku.productId)),
      )
      .innerJoin(
        uom,
        and(eq(uom.tenantId, product.tenantId), eq(uom.id, product.baseUomId)),
      )
      .where(
        and(
          eq(recipeItem.tenantId, tenantId),
          inArray(recipeItem.menuSkuId, chunk),
          isNull(recipeItem.deletedAt),
        ),
      )
      .orderBy(asc(product.name), asc(sku.skuCode), asc(recipeItem.id))
    out.push(...rows)
  }
  return out
}

export async function softDeleteRecipeRowsForMenuSkus(
  tx: TenantTx,
  tenantId: string,
  menuSkuIds: readonly string[],
  actorUserId: string,
  nowIso: string,
): Promise<void> {
  await tx
    .update(recipeItem)
    .set({
      deletedAt: nowIso,
      updatedAt: nowIso,
      updatedBy: actorUserId,
    })
    .where(
      and(
        eq(recipeItem.tenantId, tenantId),
        inArray(recipeItem.menuSkuId, [...menuSkuIds]),
        isNull(recipeItem.deletedAt),
      ),
    )
}

export async function insertRecipeRows(
  tx: TenantTx,
  tenantId: string,
  rows: readonly { id: string; menuSkuId: string; ingredientSkuId: string; qty: string }[],
  actorUserId: string,
  nowIso: string,
): Promise<void> {
  for (const chunk of chunkArray(rows)) {
    await tx.insert(recipeItem).values(
      chunk.map((row) => ({
        id: row.id,
        tenantId,
        menuSkuId: row.menuSkuId,
        ingredientSkuId: row.ingredientSkuId,
        qty: row.qty,
        createdAt: nowIso,
        updatedAt: nowIso,
        createdBy: actorUserId,
        updatedBy: actorUserId,
      })),
    )
  }
}

/** Names of non-deleted menu products whose recipe uses one of the SKUs as an ingredient, sorted. */
export async function listMenuNamesUsingIngredients(
  tx: TenantTx,
  tenantId: string,
  skuIds: readonly string[],
): Promise<string[]> {
  if (skuIds.length === 0) return []
  const rows = await tx
    .selectDistinct({ name: product.name })
    .from(recipeItem)
    .innerJoin(sku, and(eq(sku.tenantId, recipeItem.tenantId), eq(sku.id, recipeItem.menuSkuId)))
    .innerJoin(product, and(eq(product.tenantId, sku.tenantId), eq(product.id, sku.productId), isNull(product.deletedAt)))
    .where(and(eq(recipeItem.tenantId, tenantId), inArray(recipeItem.ingredientSkuId, [...skuIds]), isNull(recipeItem.deletedAt)))
    .orderBy(asc(product.name))
  return rows.map((r) => r.name)
}

/** Number of non-deleted recipe rows whose menu SKU belongs to the product. */
export async function countRecipeItemsForSkus(
  tx: TenantTx,
  tenantId: string,
  skuIds: readonly string[],
): Promise<number> {
  if (skuIds.length === 0) return 0
  const rows = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(recipeItem)
    .where(
      and(
        eq(recipeItem.tenantId, tenantId),
        inArray(recipeItem.menuSkuId, [...skuIds]),
        isNull(recipeItem.deletedAt),
      ),
    )
  return rows[0]?.n ?? 0
}

export interface IngredientUsage {
  ingredientSkuId: string
  kind: 'RECIPE' | 'OPTION'
  /** Menu name (with variant label) for a recipe, "Group: Option" for a modifier option. */
  label: string
}

/**
 * Active consumers of the given SKUs as an ingredient: recipes of active menu SKUs and active modifier
 * options of active groups (BR-CAT-059). Deleted or inactive consumers are ignored.
 */
export async function listActiveIngredientUsages(
  tx: TenantTx,
  tenantId: string,
  ingredientSkuIds: readonly string[],
): Promise<IngredientUsage[]> {
  const usages: IngredientUsage[] = []
  for (const chunk of chunkArray([...new Set(ingredientSkuIds)])) {
    const recipeRows = await tx
      .select({
        ingredientSkuId: recipeItem.ingredientSkuId,
        productName: product.name,
        variantLabel: sku.variantLabel,
      })
      .from(recipeItem)
      .innerJoin(sku, and(eq(sku.tenantId, recipeItem.tenantId), eq(sku.id, recipeItem.menuSkuId)))
      .innerJoin(product, and(eq(product.tenantId, sku.tenantId), eq(product.id, sku.productId)))
      .where(
        and(
          eq(recipeItem.tenantId, tenantId),
          inArray(recipeItem.ingredientSkuId, chunk),
          isNull(recipeItem.deletedAt),
          isNull(sku.deletedAt),
          eq(sku.isActive, true),
          isNull(product.deletedAt),
          eq(product.isActive, true),
        ),
      )
    for (const r of recipeRows) {
      usages.push({
        ingredientSkuId: r.ingredientSkuId,
        kind: 'RECIPE',
        label: r.variantLabel ? `${r.productName} (${r.variantLabel})` : r.productName,
      })
    }

    const optionRows = await tx
      .select({
        ingredientSkuId: modifierIngredient.ingredientSkuId,
        groupName: modifierGroup.name,
        optionName: modifier.name,
      })
      .from(modifierIngredient)
      .innerJoin(
        modifier,
        and(eq(modifier.tenantId, modifierIngredient.tenantId), eq(modifier.id, modifierIngredient.modifierId)),
      )
      .innerJoin(
        modifierGroup,
        and(eq(modifierGroup.tenantId, modifier.tenantId), eq(modifierGroup.id, modifier.modifierGroupId)),
      )
      .where(
        and(
          eq(modifierIngredient.tenantId, tenantId),
          inArray(modifierIngredient.ingredientSkuId, chunk),
          isNull(modifierIngredient.deletedAt),
          isNull(modifier.deletedAt),
          eq(modifier.isActive, true),
          isNull(modifierGroup.deletedAt),
          eq(modifierGroup.isActive, true),
        ),
      )
    for (const r of optionRows) {
      usages.push({
        ingredientSkuId: r.ingredientSkuId,
        kind: 'OPTION',
        label: `${r.groupName}: ${r.optionName}`,
      })
    }

    const replacementRows = await tx
      .select({
        ingredientSkuId: modifierIngredient.replacementSkuId,
        groupName: modifierGroup.name,
        optionName: modifier.name,
      })
      .from(modifierIngredient)
      .innerJoin(
        modifier,
        and(eq(modifier.tenantId, modifierIngredient.tenantId), eq(modifier.id, modifierIngredient.modifierId)),
      )
      .innerJoin(
        modifierGroup,
        and(eq(modifierGroup.tenantId, modifier.tenantId), eq(modifierGroup.id, modifier.modifierGroupId)),
      )
      .where(
        and(
          eq(modifierIngredient.tenantId, tenantId),
          inArray(modifierIngredient.replacementSkuId, chunk),
          isNull(modifierIngredient.deletedAt),
          isNull(modifier.deletedAt),
          eq(modifier.isActive, true),
          isNull(modifierGroup.deletedAt),
          eq(modifierGroup.isActive, true),
        ),
      )
    for (const r of replacementRows) {
      if (!r.ingredientSkuId) continue
      usages.push({
        ingredientSkuId: r.ingredientSkuId,
        kind: 'OPTION',
        label: `${r.groupName}: ${r.optionName}`,
      })
    }

    const menuSku = alias(sku, 'override_menu_sku')
    const menuProduct = alias(product, 'override_menu_product')
    for (const column of ['ingredient', 'replacement'] as const) {
      const skuColumn =
        column === 'ingredient'
          ? modifierSkuOverrideItem.ingredientSkuId
          : modifierSkuOverrideItem.replacementSkuId
      const overrideRows = await tx
        .select({
          ingredientSkuId: skuColumn,
          groupName: modifierGroup.name,
          optionName: modifier.name,
          menuName: menuProduct.name,
          variantLabel: menuSku.variantLabel,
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
          modifier,
          and(eq(modifier.tenantId, modifierSkuOverride.tenantId), eq(modifier.id, modifierSkuOverride.modifierId)),
        )
        .innerJoin(
          modifierGroup,
          and(eq(modifierGroup.tenantId, modifier.tenantId), eq(modifierGroup.id, modifier.modifierGroupId)),
        )
        .innerJoin(
          menuSku,
          and(eq(menuSku.tenantId, modifierSkuOverride.tenantId), eq(menuSku.id, modifierSkuOverride.menuSkuId)),
        )
        .innerJoin(
          menuProduct,
          and(eq(menuProduct.tenantId, menuSku.tenantId), eq(menuProduct.id, menuSku.productId)),
        )
        // An override of a group no longer linked to the product is dormant: it is hidden and never consumed.
        .innerJoin(
          modifierGroupProduct,
          and(
            eq(modifierGroupProduct.tenantId, modifierGroup.tenantId),
            eq(modifierGroupProduct.modifierGroupId, modifierGroup.id),
            eq(modifierGroupProduct.productId, menuProduct.id),
            isNull(modifierGroupProduct.deletedAt),
          ),
        )
        .where(
          and(
            eq(modifierSkuOverrideItem.tenantId, tenantId),
            inArray(skuColumn, chunk),
            isNull(modifierSkuOverrideItem.deletedAt),
            isNull(modifierSkuOverride.deletedAt),
            isNull(modifier.deletedAt),
            eq(modifier.isActive, true),
            isNull(modifierGroup.deletedAt),
            eq(modifierGroup.isActive, true),
            isNull(menuSku.deletedAt),
            eq(menuSku.isActive, true),
            isNull(menuProduct.deletedAt),
            eq(menuProduct.isActive, true),
          ),
        )
      for (const r of overrideRows) {
        if (!r.ingredientSkuId) continue
        const menu = r.variantLabel ? `${r.menuName} (${r.variantLabel})` : r.menuName
        usages.push({
          ingredientSkuId: r.ingredientSkuId,
          kind: 'OPTION',
          label: `${menu}: ${r.groupName} / ${r.optionName}`,
        })
      }
    }
  }
  return usages
}
