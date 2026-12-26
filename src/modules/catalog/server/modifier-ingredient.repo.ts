import '@tanstack/react-start/server-only'
import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { ModifierAdjustType } from '~/lib/contracts'
import type { TenantTx } from '~/server/db'
import { chunkArray } from './chunk'
import { product, sku, uom } from './schema'
import { modifier, modifierIngredient } from './schema-fnb'

export interface ModifierIngredientDetailRow {
  id: string
  modifierId: string
  ingredientSkuId: string
  ingredientSkuCode: string
  ingredientProductName: string
  ingredientVariantLabel: string | null
  uomCode: string
  adjustType: ModifierAdjustType
  qty: string | null
  replacementSkuId: string | null
  replacementSkuCode: string | null
  replacementProductName: string | null
  replacementVariantLabel: string | null
  replacementUomCode: string | null
}

const replacementSku = alias(sku, 'replacement_sku')

const replacementProduct = alias(product, 'replacement_product')

const replacementUom = alias(uom, 'replacement_uom')

export async function listModifierIngredientsByModifierIds(
  tx: TenantTx,
  tenantId: string,
  modifierIds: readonly string[],
): Promise<ModifierIngredientDetailRow[]> {
  if (modifierIds.length === 0) return []
  const out: ModifierIngredientDetailRow[] = []
  for (const chunk of chunkArray(modifierIds)) {
    const rows = await tx
      .select({
        id: modifierIngredient.id,
        modifierId: modifierIngredient.modifierId,
        ingredientSkuId: modifierIngredient.ingredientSkuId,
        ingredientSkuCode: sku.skuCode,
        ingredientProductName: product.name,
        ingredientVariantLabel: sku.variantLabel,
        uomCode: uom.code,
        adjustType: modifierIngredient.adjustType,
        qty: modifierIngredient.qty,
        replacementSkuId: modifierIngredient.replacementSkuId,
        replacementSkuCode: replacementSku.skuCode,
        replacementProductName: replacementProduct.name,
        replacementVariantLabel: replacementSku.variantLabel,
        replacementUomCode: replacementUom.code,
      })
      .from(modifierIngredient)
      .innerJoin(
        sku,
        and(eq(sku.tenantId, modifierIngredient.tenantId), eq(sku.id, modifierIngredient.ingredientSkuId)),
      )
      .innerJoin(
        product,
        and(eq(product.tenantId, sku.tenantId), eq(product.id, sku.productId)),
      )
      .innerJoin(
        uom,
        and(eq(uom.tenantId, product.tenantId), eq(uom.id, product.baseUomId)),
      )
      .leftJoin(
        replacementSku,
        and(
          eq(replacementSku.tenantId, modifierIngredient.tenantId),
          eq(replacementSku.id, modifierIngredient.replacementSkuId),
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
          eq(modifierIngredient.tenantId, tenantId),
          inArray(modifierIngredient.modifierId, chunk),
          isNull(modifierIngredient.deletedAt),
        ),
      )
      .orderBy(asc(product.name), asc(sku.skuCode), asc(modifierIngredient.id))
    for (const r of rows) {
      out.push({
        ...r,
        adjustType: r.adjustType as ModifierAdjustType,
      })
    }
  }
  return out
}

export async function softDeleteModifierIngredients(
  tx: TenantTx,
  tenantId: string,
  modifierId: string,
  actorUserId: string,
  nowIso: string,
): Promise<void> {
  await tx
    .update(modifierIngredient)
    .set({
      deletedAt: nowIso,
      updatedAt: nowIso,
      updatedBy: actorUserId,
    })
    .where(
      and(
        eq(modifierIngredient.tenantId, tenantId),
        eq(modifierIngredient.modifierId, modifierId),
        isNull(modifierIngredient.deletedAt),
      ),
    )
}

export async function softDeleteModifierIngredientsByGroupId(
  tx: TenantTx,
  tenantId: string,
  groupId: string,
  actorUserId: string,
  nowIso: string,
): Promise<void> {
  const modRows = await tx
    .select({ id: modifier.id })
    .from(modifier)
    .where(
      and(
        eq(modifier.tenantId, tenantId),
        eq(modifier.modifierGroupId, groupId),
        isNull(modifier.deletedAt),
      ),
    )
  const modIds = modRows.map((m) => m.id)
  if (modIds.length === 0) return
  for (const chunk of chunkArray(modIds)) {
    await tx
      .update(modifierIngredient)
      .set({
        deletedAt: nowIso,
        updatedAt: nowIso,
        updatedBy: actorUserId,
      })
      .where(
        and(
          eq(modifierIngredient.tenantId, tenantId),
          inArray(modifierIngredient.modifierId, chunk),
          isNull(modifierIngredient.deletedAt),
        ),
      )
  }
}

export async function insertModifierIngredientRows(
  tx: TenantTx,
  tenantId: string,
  modifierId: string,
  rows: readonly {
    id: string
    ingredientSkuId: string
    adjustType: ModifierAdjustType
    qty: string | null
    replacementSkuId: string | null
  }[],
  actorUserId: string,
  nowIso: string,
): Promise<void> {
  if (rows.length === 0) return
  await tx.insert(modifierIngredient).values(
    rows.map((r) => ({
      id: r.id,
      tenantId,
      modifierId,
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
