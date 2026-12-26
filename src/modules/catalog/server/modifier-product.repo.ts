import '@tanstack/react-start/server-only'
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { TenantTx } from '~/server/db'
import { chunkArray } from './chunk'
import { priceEntry, product, sku } from './schema'
import { modifierGroupProduct, recipeItem } from './schema-fnb'

/** Product and SKU lookups needed to validate and describe modifier links. */

export async function findProductMetaForModifier(
  tx: TenantTx,
  tenantId: string,
  productId: string,
): Promise<{ id: string; productType: string } | null> {
  const rows = await tx
    .select({ id: product.id, productType: product.productType })
    .from(product)
    .where(and(eq(product.tenantId, tenantId), eq(product.id, productId), isNull(product.deletedAt)))
    .limit(1)
  return rows[0] ?? null
}

export async function findActiveSkuIdsSet(
  tx: TenantTx,
  tenantId: string,
  skuIds: readonly string[],
): Promise<Set<string>> {
  const found = new Set<string>()
  if (skuIds.length === 0) return found
  for (const chunk of chunkArray(skuIds)) {
    const rows = await tx
      .select({ id: sku.id })
      .from(sku)
      .innerJoin(
        product,
        and(eq(product.tenantId, sku.tenantId), eq(product.id, sku.productId), isNull(product.deletedAt)),
      )
      .where(and(eq(sku.tenantId, tenantId), inArray(sku.id, chunk), isNull(sku.deletedAt)))
    for (const r of rows) found.add(r.id)
  }
  return found
}

export async function getMinEffectiveBasePriceForProduct(
  tx: TenantTx,
  tenantId: string,
  productId: string,
): Promise<number | null> {
  const skuRows = await tx
    .select({ id: sku.id })
    .from(sku)
    .where(and(eq(sku.tenantId, tenantId), eq(sku.productId, productId), isNull(sku.deletedAt)))
  if (skuRows.length === 0) return null

  const skuIds = skuRows.map((s) => s.id)
  const priceRows = await tx
    .select({
      skuId: priceEntry.skuId,
      outletId: priceEntry.outletId,
      price: priceEntry.price,
    })
    .from(priceEntry)
    .where(
      and(
        eq(priceEntry.tenantId, tenantId),
        inArray(priceEntry.skuId, skuIds),
        isNull(priceEntry.deletedAt),
      ),
    )
    .orderBy(desc(priceEntry.version))

  if (priceRows.length === 0) return null

  const latestByScope = new Map<string, number>()
  for (const row of priceRows) {
    const key = `${row.skuId}:${row.outletId ?? 'DEFAULT'}`
    if (!latestByScope.has(key)) {
      latestByScope.set(key, row.price)
    }
  }

  let minPrice: number | null = null
  for (const price of latestByScope.values()) {
    if (minPrice === null || price < minPrice) minPrice = price
  }
  return minPrice
}

/** Number of non-deleted modifier group links attached to the product. */
export async function countModifierGroupLinksForProduct(
  tx: TenantTx,
  tenantId: string,
  productId: string,
): Promise<number> {
  const rows = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(modifierGroupProduct)
    .where(
      and(
        eq(modifierGroupProduct.tenantId, tenantId),
        eq(modifierGroupProduct.productId, productId),
        isNull(modifierGroupProduct.deletedAt),
      ),
    )
  return rows[0]?.n ?? 0
}

/** Number of active, non-deleted SKUs of the product that have no active recipe item (BR-RCP-007). */
export async function countActiveSkusWithoutRecipe(
  tx: TenantTx,
  tenantId: string,
  productId: string,
): Promise<number> {
  const skuRows = await tx
    .select({ id: sku.id })
    .from(sku)
    .where(
      and(
        eq(sku.tenantId, tenantId),
        eq(sku.productId, productId),
        eq(sku.isActive, true),
        isNull(sku.deletedAt),
      ),
    )
  if (skuRows.length === 0) return 0
  const withRecipe = new Set<string>()
  for (const chunk of chunkArray(skuRows.map((s) => s.id))) {
    const rows = await tx
      .select({ menuSkuId: recipeItem.menuSkuId })
      .from(recipeItem)
      .where(
        and(
          eq(recipeItem.tenantId, tenantId),
          inArray(recipeItem.menuSkuId, chunk),
          isNull(recipeItem.deletedAt),
        ),
      )
    for (const r of rows) withRecipe.add(r.menuSkuId)
  }
  return skuRows.filter((s) => !withRecipe.has(s.id)).length
}

/** Active SKUs of non-deleted MENU_FNB products that link each given group (one entry per group). */
export async function listActiveMenuSkusByGroup(
  tx: TenantTx,
  tenantId: string,
  groupIds: readonly string[],
): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>()
  for (const chunk of chunkArray(groupIds)) {
    const rows = await tx
      .select({ groupId: modifierGroupProduct.modifierGroupId, skuId: sku.id })
      .from(modifierGroupProduct)
      .innerJoin(
        product,
        and(
          eq(product.tenantId, modifierGroupProduct.tenantId),
          eq(product.id, modifierGroupProduct.productId),
          eq(product.productType, 'MENU_FNB'),
          isNull(product.deletedAt),
        ),
      )
      .innerJoin(
        sku,
        and(
          eq(sku.tenantId, product.tenantId),
          eq(sku.productId, product.id),
          eq(sku.isActive, true),
          isNull(sku.deletedAt),
        ),
      )
      .where(
        and(
          eq(modifierGroupProduct.tenantId, tenantId),
          inArray(modifierGroupProduct.modifierGroupId, chunk),
          isNull(modifierGroupProduct.deletedAt),
        ),
      )
    for (const r of rows) {
      const list = map.get(r.groupId)
      if (list) list.push(r.skuId)
      else map.set(r.groupId, [r.skuId])
    }
  }
  return map
}

/** Active recipes of the given menu SKUs: menu SKU -> (ingredient SKU -> canonical qty string). */
export async function listRecipesBySku(
  tx: TenantTx,
  tenantId: string,
  menuSkuIds: readonly string[],
): Promise<Map<string, Map<string, string>>> {
  const map = new Map<string, Map<string, string>>()
  for (const chunk of chunkArray([...new Set(menuSkuIds)])) {
    const rows = await tx
      .select({
        menuSkuId: recipeItem.menuSkuId,
        ingredientSkuId: recipeItem.ingredientSkuId,
        qty: recipeItem.qty,
      })
      .from(recipeItem)
      .where(
        and(
          eq(recipeItem.tenantId, tenantId),
          inArray(recipeItem.menuSkuId, chunk),
          isNull(recipeItem.deletedAt),
        ),
      )
    for (const r of rows) {
      const recipe = map.get(r.menuSkuId)
      if (recipe) recipe.set(r.ingredientSkuId, r.qty)
      else map.set(r.menuSkuId, new Map([[r.ingredientSkuId, r.qty]]))
    }
  }
  return map
}

/** Default active SKU of the product, or the first active SKU by sort order (BR-HPP-023 base recipe). */
export async function findPrimarySkuId(
  tx: TenantTx,
  tenantId: string,
  productId: string,
): Promise<string | null> {
  const rows = await tx
    .select({ id: sku.id })
    .from(sku)
    .where(
      and(
        eq(sku.tenantId, tenantId),
        eq(sku.productId, productId),
        eq(sku.isActive, true),
        isNull(sku.deletedAt),
      ),
    )
    .orderBy(desc(sku.isDefault), asc(sku.sortOrder), asc(sku.id))
    .limit(1)
  return rows[0]?.id ?? null
}

/** Non-deleted MENU_FNB product ids among `productIds`. */
export async function filterMenuProductIds(
  tx: TenantTx,
  tenantId: string,
  productIds: readonly string[],
): Promise<Set<string>> {
  const found = new Set<string>()
  for (const chunk of chunkArray(productIds)) {
    const rows = await tx
      .select({ id: product.id })
      .from(product)
      .where(
        and(
          eq(product.tenantId, tenantId),
          inArray(product.id, chunk),
          eq(product.productType, 'MENU_FNB'),
          isNull(product.deletedAt),
        ),
      )
    for (const r of rows) found.add(r.id)
  }
  return found
}

/** Non-deleted MENU_FNB product ids whose category is one of `categoryIds`. */
export async function listMenuProductIdsInCategories(
  tx: TenantTx,
  tenantId: string,
  categoryIds: readonly string[],
): Promise<string[]> {
  const rows = await tx
    .select({ id: product.id })
    .from(product)
    .where(
      and(
        eq(product.tenantId, tenantId),
        inArray(product.categoryId, [...categoryIds]),
        eq(product.productType, 'MENU_FNB'),
        isNull(product.deletedAt),
      ),
    )
  return rows.map((r) => r.id)
}
