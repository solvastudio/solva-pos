import '@tanstack/react-start/server-only'
import { z } from 'zod'
import {
  clearModifierSkuOverrideSchema,
  setModifierSkuOverrideSchema,
  type ClearModifierSkuOverrideInput,
  type SetModifierSkuOverrideInput,
} from '~/lib/contracts'
import { normalizeQty, parseQty } from '~/lib/kernel'
import { appendAudit } from '~/modules/audit/public'
import { assertTenantAllowsFnb } from '~/modules/identity/public'
import { withTenant, withTenantReadOnly, type TenantTx } from '~/server/db'
import { AppError } from '~/server/error-classify'
import { parseOrThrow } from '~/server/parse-or-throw'
import type { ModifierIngredientView, SkuModifierOptionView } from '../shared'
import {
  newIdFrom,
  nowIsoFrom,
  requireCatalogPermission,
  type CatalogActor,
  type CatalogServiceDeps,
} from './auth'
import {
  findOverrideHeader,
  insertOverrideHeader,
  insertOverrideItems,
  listOverrideHeadersForSku,
  listOverrideItemDetailsForSku,
  softDeleteOverrideHeader,
  softDeleteOverrideItems,
  type OverrideItemRow,
} from './modifier-override.repo'
import {
  findModifierById,
  listModifierIngredientsByModifierIds,
  listModifiersByGroupIds,
  listProductModifierGroupLinks,
} from './modifier.repo'
import { buildModifierViews, validateIngredientsForModifier } from './modifier.service'
import { findMenuSkuMeta } from './recipe.repo'

const uuidSchema = z.string().uuid()

function toIngredientView(row: OverrideItemRow): ModifierIngredientView {
  return {
    id: row.id,
    modifierId: row.modifierId,
    ingredientSkuId: row.ingredientSkuId,
    ingredientSkuCode: row.ingredientSkuCode,
    ingredientProductName: row.ingredientProductName,
    ingredientVariantLabel: row.ingredientVariantLabel,
    uomCode: row.uomCode,
    adjustType: row.adjustType,
    qty: row.qty,
    replacementSkuId: row.replacementSkuId,
    replacementSkuCode: row.replacementSkuCode,
    replacementProductName: row.replacementProductName,
    replacementVariantLabel: row.replacementVariantLabel,
    replacementUomCode: row.replacementUomCode,
  }
}

async function listSkuModifierOptionsTx(
  tx: TenantTx,
  tenantId: string,
  menuSkuId: string,
): Promise<SkuModifierOptionView[]> {
  const menuMeta = await findMenuSkuMeta(tx, tenantId, menuSkuId)
  if (!menuMeta) throw new AppError('VALIDATION_FAILED', 'Menu SKU not found')
  const links = await listProductModifierGroupLinks(tx, tenantId, menuMeta.productId)
  if (links.length === 0) return []
  const groupIds = links.map((l) => l.modifierGroupId)
  const mods = await listModifiersByGroupIds(tx, tenantId, groupIds)
  const ings = await listModifierIngredientsByModifierIds(
    tx,
    tenantId,
    mods.map((m) => m.id),
  )
  const modViews = buildModifierViews(mods, ings)
  const modViewById = new Map(modViews.map((v) => [v.id, v]))
  const groupNameById = new Map(links.map((l) => [l.modifierGroupId, l.groupName]))
  const groupOrderById = new Map(links.map((l, i) => [l.modifierGroupId, i]))

  const ovHeaders = await listOverrideHeadersForSku(tx, tenantId, menuSkuId)
  const ovHeaderSet = new Set(ovHeaders.map((h) => h.modifierId))
  const ovItems = await listOverrideItemDetailsForSku(tx, tenantId, menuSkuId)
  const ovItemsByModifier = new Map<string, ModifierIngredientView[]>()
  for (const row of ovItems) {
    const view = toIngredientView(row)
    const list = ovItemsByModifier.get(row.modifierId)
    if (list) list.push(view)
    else ovItemsByModifier.set(row.modifierId, [view])
  }

  return mods
    .filter((m) => !m.deletedAt)
    .sort((a, b) => (groupOrderById.get(a.modifierGroupId) ?? 0) - (groupOrderById.get(b.modifierGroupId) ?? 0))
    .map((m) => ({
      modifierId: m.id,
      modifierGroupId: m.modifierGroupId,
      groupName: groupNameById.get(m.modifierGroupId) ?? '',
      modifierName: m.name,
      isActive: m.isActive,
      defaultIngredients: modViewById.get(m.id)?.ingredients ?? [],
      overrideIngredients: ovHeaderSet.has(m.id) ? (ovItemsByModifier.get(m.id) ?? []) : null,
    }))
}

export async function listSkuModifierOptions(
  actor: CatalogActor,
  menuSkuId: string,
): Promise<SkuModifierOptionView[]> {
  requireCatalogPermission(actor)
  if (!uuidSchema.safeParse(menuSkuId).success) {
    throw new AppError('VALIDATION_FAILED', 'Invalid menuSkuId')
  }
  return withTenantReadOnly(actor.tenantId, (tx) =>
    listSkuModifierOptionsTx(tx, actor.tenantId, menuSkuId),
  )
}

export async function setModifierSkuOverride(
  actor: CatalogActor,
  rawInput: SetModifierSkuOverrideInput,
  deps?: CatalogServiceDeps,
): Promise<SkuModifierOptionView[]> {
  requireCatalogPermission(actor)
  const parsed = parseOrThrow(setModifierSkuOverrideSchema, rawInput, 'Invalid override input')
  const nowIso = nowIsoFrom(deps)

  return withTenant(actor.tenantId, async (tx) => {
    await assertTenantAllowsFnb(tx, actor.tenantId)
    const menuMeta = await findMenuSkuMeta(tx, actor.tenantId, parsed.menuSkuId)
    if (!menuMeta || menuMeta.productType !== 'MENU_FNB') {
      throw new AppError('VALIDATION_FAILED', 'admin.modifier.overrideSkuInvalid')
    }
    const mod = await findModifierById(tx, actor.tenantId, parsed.modifierId)
    if (!mod) throw new AppError('VALIDATION_FAILED', 'Modifier not found')

    const links = await listProductModifierGroupLinks(tx, actor.tenantId, menuMeta.productId)
    const linkedMods =
      links.length === 0
        ? []
        : await listModifiersByGroupIds(
            tx,
            actor.tenantId,
            links.map((l) => l.modifierGroupId),
          )
    if (!linkedMods.some((m) => m.id === parsed.modifierId)) {
      throw new AppError('VALIDATION_FAILED', 'admin.modifier.overrideNotLinked')
    }

    await validateIngredientsForModifier(tx, actor.tenantId, parsed.ingredients)
    if (
      parsed.ingredients.some(
        (i) => i.ingredientSkuId === parsed.menuSkuId || i.replacementSkuId === parsed.menuSkuId,
      )
    ) {
      throw new AppError('VALIDATION_FAILED', 'admin.modifier.overrideSelfIngredient')
    }

    const existing = await findOverrideHeader(tx, actor.tenantId, parsed.menuSkuId, parsed.modifierId)
    const before = existing
      ? (await listOverrideItemDetailsForSku(tx, actor.tenantId, parsed.menuSkuId))
          .filter((i) => i.modifierId === parsed.modifierId)
          .map((i) => ({
            ingredientSkuId: i.ingredientSkuId,
            adjustType: i.adjustType,
            qty: i.qty,
            replacementSkuId: i.replacementSkuId,
          }))
      : null

    let overrideId: string
    if (existing) {
      await softDeleteOverrideItems(tx, actor.tenantId, existing.id, actor.appUserId, nowIso)
      overrideId = existing.id
    } else {
      overrideId = newIdFrom(deps)
      await insertOverrideHeader(
        tx,
        actor.tenantId,
        { id: overrideId, menuSkuId: parsed.menuSkuId, modifierId: parsed.modifierId },
        actor.appUserId,
        nowIso,
      )
    }

    const itemsToInsert = parsed.ingredients.map((ing) => ({
      id: newIdFrom(deps),
      ingredientSkuId: ing.ingredientSkuId,
      replacementSkuId: ing.adjustType === 'REPLACE' ? (ing.replacementSkuId ?? null) : null,
      adjustType: ing.adjustType,
      qty: ing.adjustType === 'REMOVE' ? null : normalizeQty(parseQty(ing.qty!)),
    }))
    await insertOverrideItems(tx, actor.tenantId, overrideId, itemsToInsert, actor.appUserId, nowIso)

    await appendAudit(
      tx,
      {
        actorUserId: actor.appUserId,
        action: 'modifier.changed',
        entityType: 'modifier_sku_override',
        entityId: overrideId,
        beforeData:
          before === null
            ? undefined
            : { menuSkuId: parsed.menuSkuId, modifierId: parsed.modifierId, items: before },
        afterData: {
          menuSkuId: parsed.menuSkuId,
          modifierId: parsed.modifierId,
          items: itemsToInsert.map((i) => ({
            ingredientSkuId: i.ingredientSkuId,
            adjustType: i.adjustType,
            qty: i.qty,
            replacementSkuId: i.replacementSkuId,
          })),
        },
        occurredAt: nowIso,
      },
      { newId: () => newIdFrom(deps), nowIso: () => nowIso },
    )

    return listSkuModifierOptionsTx(tx, actor.tenantId, parsed.menuSkuId)
  })
}

export async function clearModifierSkuOverride(
  actor: CatalogActor,
  rawInput: ClearModifierSkuOverrideInput,
  deps?: CatalogServiceDeps,
): Promise<SkuModifierOptionView[]> {
  requireCatalogPermission(actor)
  const parsed = parseOrThrow(clearModifierSkuOverrideSchema, rawInput, 'Invalid override input')
  const nowIso = nowIsoFrom(deps)

  return withTenant(actor.tenantId, async (tx) => {
    await assertTenantAllowsFnb(tx, actor.tenantId)
    const existing = await findOverrideHeader(tx, actor.tenantId, parsed.menuSkuId, parsed.modifierId)
    if (!existing) {
      return listSkuModifierOptionsTx(tx, actor.tenantId, parsed.menuSkuId)
    }
    const before = (await listOverrideItemDetailsForSku(tx, actor.tenantId, parsed.menuSkuId))
      .filter((i) => i.modifierId === parsed.modifierId)
      .map((i) => ({
        ingredientSkuId: i.ingredientSkuId,
        adjustType: i.adjustType,
        qty: i.qty,
        replacementSkuId: i.replacementSkuId,
      }))

    await softDeleteOverrideItems(tx, actor.tenantId, existing.id, actor.appUserId, nowIso)
    await softDeleteOverrideHeader(tx, actor.tenantId, existing.id, actor.appUserId, nowIso)

    await appendAudit(
      tx,
      {
        actorUserId: actor.appUserId,
        action: 'modifier.changed',
        entityType: 'modifier_sku_override',
        entityId: existing.id,
        beforeData: { menuSkuId: parsed.menuSkuId, modifierId: parsed.modifierId, items: before },
        afterData: { menuSkuId: parsed.menuSkuId, modifierId: parsed.modifierId, items: null },
        occurredAt: nowIso,
      },
      { newId: () => newIdFrom(deps), nowIso: () => nowIso },
    )

    return listSkuModifierOptionsTx(tx, actor.tenantId, parsed.menuSkuId)
  })
}
