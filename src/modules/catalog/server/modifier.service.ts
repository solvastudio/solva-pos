import '@tanstack/react-start/server-only'
import { z } from 'zod'
import {
  bulkLinkModifierGroupSchema,
  createModifierGroupSchema,
  createModifierSchema,
  linkModifierGroupProductSchema,
  setModifierOutletBlocksSchema,
  unlinkModifierGroupProductSchema,
  updateModifierGroupSchema,
  updateModifierSchema,
  type BulkLinkModifierGroupInput,
  type CreateModifierGroupInput,
  type CreateModifierInput,
  type LinkModifierGroupProductInput,
  type ModifierIngredientInput,
  type SetModifierOutletBlocksInput,
  type UpdateModifierGroupInput,
  type UpdateModifierInput,
} from '~/lib/contracts'
import { appendAudit, appendAuditBatch } from '~/modules/audit/public'
import { assertTenantAllowsFnb } from '~/modules/identity/public'
import { writeMaster } from '~/modules/sync/public'
import { withTenant, withTenantReadOnly, type TenantTx } from '~/server/db'
import { AppError, isPgUniqueViolation } from '~/server/error-classify'
import { parseOrThrow } from '~/server/parse-or-throw'
import type {
  ModifierGroupView,
  ModifierIngredientView,
  ModifierView,
  ProductModifierGroupView,
} from '../shared'
import {
  newIdFrom,
  nowIsoFrom,
  requireCatalogPermission,
  type CatalogActor,
  type CatalogServiceDeps,
} from './auth'
import { countOverrideSkusByModifierIds } from './modifier-override.repo'
import { listActiveOutletIds } from './availability.repo'
import { listCategories as listCategoryRows } from './category.repo'
import { readIngredientUnitCosts } from './recipe.service'
import { estimateOptionCost } from '../domain/option-cost'
import { countReduceExceedingSkus } from '../domain/modifier-warnings'
import {
  clearOtherDefaultModifiers,
  countActiveLinksByProduct,
  countActiveSkusWithoutRecipe,
  countLinkedProductsByGroup,
  filterMenuProductIds,
  findPrimarySkuId,
  listActiveBlocksByModifierIds,
  listActiveMenuSkusByGroup,
  listLinkedProductIds,
  listMenuProductIdsInCategories,
  listRecipesBySku,
  tombstoneModifierOutletBlockRows,
  upsertModifierOutletBlockRow,
  findActiveModifierGroupProduct,
  findActiveSkuIdsSet,
  findModifierById,
  findModifierGroupById,
  findProductMetaForModifier,
  getMinEffectiveBasePriceForProduct,
  insertModifierGroupRow,
  insertModifierIngredientRows,
  insertModifierRow,
  listModifierGroupsRows,
  listModifierIngredientsByModifierIds,
  listModifiersByGroupIds,
  listProductModifierGroupLinks,
  softDeleteModifierIngredients,
  softDeleteModifierIngredientsByGroupId,
  tombstoneModifierGroupProductRow,
  tombstoneModifierGroupProductsByGroupId,
  tombstoneModifierGroupRow,
  tombstoneModifierRow,
  tombstoneModifiersByGroupId,
  updateModifierGroupRow,
  updateModifierRow,
  upsertModifierGroupProductRow,
  upsertModifierGroupProductRows,
  type ModifierGroupRow,
  type ModifierRow,
} from './modifier.repo'

const uuidSchema = z.string().uuid()

function auditDeps(deps: CatalogServiceDeps | undefined, nowIso: string) {
  return { newId: () => newIdFrom(deps), nowIso: () => nowIso }
}

async function loadBlocksByModifier(
  tx: TenantTx,
  tenantId: string,
  modifierIds: readonly string[],
): Promise<Map<string, string[]>> {
  const rows = await listActiveBlocksByModifierIds(tx, tenantId, modifierIds)
  const map = new Map<string, string[]>()
  for (const r of rows) {
    const list = map.get(r.modifierId)
    if (list) list.push(r.outletId)
    else map.set(r.modifierId, [r.outletId])
  }
  return map
}

export function buildModifierViews(
  mods: readonly ModifierRow[],
  ingredients: readonly ModifierIngredientView[],
  blocksByModifier: ReadonlyMap<string, readonly string[]> = new Map(),
): ModifierView[] {
  const ingByMod = new Map<string, ModifierIngredientView[]>()
  for (const ing of ingredients) {
    const list = ingByMod.get(ing.modifierId)
    if (list) list.push(ing)
    else ingByMod.set(ing.modifierId, [ing])
  }
  return mods.map((m) => ({
    id: m.id,
    modifierGroupId: m.modifierGroupId,
    name: m.name,
    priceDelta: m.priceDelta,
    isActive: m.isActive,
    sortOrder: m.sortOrder,
    version: m.version,
    deletedAt: m.deletedAt,
    ingredients: ingByMod.get(m.id) ?? [],
    unavailableOutletIds: [...(blocksByModifier.get(m.id) ?? [])].sort(),
    isDefault: m.isDefault,
    maxQty: m.maxQty,
    overrideSkuCount: 0,
  }))
}

/** Fills `overrideSkuCount` on modifier views (BR-RCP-010). */
export async function applyOverrideCounts(
  tx: TenantTx,
  tenantId: string,
  views: ModifierView[],
): Promise<void> {
  if (views.length === 0) return
  const counts = await countOverrideSkusByModifierIds(
    tx,
    tenantId,
    views.map((v) => v.id),
  )
  for (const v of views) v.overrideSkuCount = counts.get(v.id) ?? 0
}

export async function validateIngredientsForModifier(
  tx: TenantTx,
  tenantId: string,
  ingredients: readonly ModifierIngredientInput[],
): Promise<void> {
  if (ingredients.length === 0) return
  const seen = new Set<string>()
  const needed = new Set<string>()
  for (const ing of ingredients) {
    if (seen.has(ing.ingredientSkuId)) {
      throw new AppError('VALIDATION_FAILED', 'admin.modifier.duplicateIngredient')
    }
    seen.add(ing.ingredientSkuId)
    needed.add(ing.ingredientSkuId)
    if (ing.replacementSkuId) needed.add(ing.replacementSkuId)
  }
  const existingSkus = await findActiveSkuIdsSet(tx, tenantId, [...needed])
  for (const skuId of needed) {
    if (!existingSkus.has(skuId)) {
      throw new AppError('VALIDATION_FAILED', 'Ingredient SKU not found')
    }
  }
}

export function computeGroupNegativeDeltaWarning(
  minBasePrice: number | null,
  selectionType: 'SINGLE' | 'MULTI',
  modifiers: readonly Pick<ModifierView, 'priceDelta' | 'isActive'>[],
): boolean {
  if (minBasePrice === null) return false
  const activeNegatives = modifiers.filter((m) => m.isActive && m.priceDelta < 0)
  if (activeNegatives.length === 0) return false
  if (selectionType === 'SINGLE') {
    const lowest = Math.min(...activeNegatives.map((m) => m.priceDelta))
    return minBasePrice + lowest < 0
  }
  const sumNegative = activeNegatives.reduce((acc, m) => acc + m.priceDelta, 0)
  return minBasePrice + sumNegative < 0
}

export async function listModifierGroups(actor: CatalogActor): Promise<ModifierGroupView[]> {
  requireCatalogPermission(actor)
  return withTenantReadOnly(actor.tenantId, async (tx) => {
    const groups = await listModifierGroupsRows(tx, actor.tenantId)
    if (groups.length === 0) return []
    const groupIds = groups.map((g) => g.id)
    const mods = await listModifiersByGroupIds(tx, actor.tenantId, groupIds)
    const counts = await countLinkedProductsByGroup(tx, actor.tenantId)
    const ings = await listModifierIngredientsByModifierIds(
      tx,
      actor.tenantId,
      mods.map((m) => m.id),
    )
    const blocks = await loadBlocksByModifier(
      tx,
      actor.tenantId,
      mods.map((m) => m.id),
    )
    const modViews = buildModifierViews(mods, ings, blocks)
    await applyOverrideCounts(tx, actor.tenantId, modViews)
    const modsByGroup = new Map<string, ModifierView[]>()
    for (const mv of modViews) {
      const list = modsByGroup.get(mv.modifierGroupId)
      if (list) list.push(mv)
      else modsByGroup.set(mv.modifierGroupId, [mv])
    }
    return groups.map((g) => ({
      id: g.id,
      name: g.name,
      selectionType: g.selectionType,
      minSelect: g.minSelect,
      maxSelect: g.maxSelect,
      isActive: g.isActive,
      version: g.version,
      deletedAt: g.deletedAt,
      modifiers: modsByGroup.get(g.id) ?? [],
      linkedProductCount: counts.get(g.id) ?? 0,
    }))
  })
}

export async function createModifierGroup(
  actor: CatalogActor,
  rawInput: CreateModifierGroupInput,
  deps?: CatalogServiceDeps,
): Promise<ModifierGroupRow> {
  requireCatalogPermission(actor)
  const parsed = parseOrThrow(createModifierGroupSchema, rawInput, 'Invalid modifier group input')
  const id = newIdFrom(deps)
  const nowIso = nowIsoFrom(deps)

  return withTenant(actor.tenantId, async (tx) => {
    const { result } = await writeMaster(tx, { actorUserId: actor.appUserId }, async (w) => {
      const created = await insertModifierGroupRow(tx, w, {
        id,
        name: parsed.name,
        selectionType: parsed.selectionType,
        minSelect: parsed.minSelect,
        maxSelect: parsed.maxSelect ?? null,
        isActive: parsed.isActive,
        nowIso,
      })
      await appendAudit(
        tx,
        {
          actorUserId: actor.appUserId,
          action: 'modifier.changed',
          entityType: 'modifier_group',
          entityId: created.id,
          afterData: {
            name: created.name,
            selectionType: created.selectionType,
            minSelect: created.minSelect,
            maxSelect: created.maxSelect,
            isActive: created.isActive,
          },
          occurredAt: nowIso,
        },
        auditDeps(deps, nowIso),
      )
      return created
    })
    return result
  })
}

export async function updateModifierGroup(
  actor: CatalogActor,
  rawInput: UpdateModifierGroupInput,
  deps?: CatalogServiceDeps,
): Promise<ModifierGroupRow> {
  requireCatalogPermission(actor)
  const parsed = parseOrThrow(updateModifierGroupSchema, rawInput, 'Invalid modifier group update input')
  const nowIso = nowIsoFrom(deps)

  return withTenant(actor.tenantId, async (tx) => {
    const existing = await findModifierGroupById(tx, actor.tenantId, parsed.id)
    if (!existing) {
      throw new AppError('VALIDATION_FAILED', 'Modifier group not found')
    }
    const selectionType = parsed.selectionType ?? existing.selectionType
    const minSelect = parsed.minSelect ?? existing.minSelect
    const maxSelect = parsed.maxSelect === undefined ? existing.maxSelect : parsed.maxSelect

    if (maxSelect !== null && maxSelect < minSelect) {
      throw new AppError('VALIDATION_FAILED', 'admin.modifier.maxBelowMin')
    }
    if (selectionType === 'SINGLE' && minSelect > 1) {
      throw new AppError('VALIDATION_FAILED', 'admin.modifier.singleMinTooHigh')
    }

    const { result } = await writeMaster(tx, { actorUserId: actor.appUserId }, async (w) => {
      const updated = await updateModifierGroupRow(tx, w, {
        id: existing.id,
        name: parsed.name ?? existing.name,
        selectionType,
        minSelect,
        maxSelect,
        isActive: parsed.isActive ?? existing.isActive,
        nowIso,
      })
      await appendAudit(
        tx,
        {
          actorUserId: actor.appUserId,
          action: 'modifier.changed',
          entityType: 'modifier_group',
          entityId: updated.id,
          beforeData: {
            name: existing.name,
            selectionType: existing.selectionType,
            minSelect: existing.minSelect,
            maxSelect: existing.maxSelect,
            isActive: existing.isActive,
          },
          afterData: {
            name: updated.name,
            selectionType: updated.selectionType,
            minSelect: updated.minSelect,
            maxSelect: updated.maxSelect,
            isActive: updated.isActive,
          },
          occurredAt: nowIso,
        },
        auditDeps(deps, nowIso),
      )
      return updated
    })
    return result
  })
}

export async function deleteModifierGroup(
  actor: CatalogActor,
  id: string,
  deps?: CatalogServiceDeps,
): Promise<void> {
  requireCatalogPermission(actor)
  if (!uuidSchema.safeParse(id).success) {
    throw new AppError('VALIDATION_FAILED', 'Invalid modifier group ID')
  }
  const nowIso = nowIsoFrom(deps)

  await withTenant(actor.tenantId, async (tx) => {
    const existing = await findModifierGroupById(tx, actor.tenantId, id)
    if (!existing) {
      throw new AppError('VALIDATION_FAILED', 'Modifier group not found')
    }
    await writeMaster(tx, { actorUserId: actor.appUserId }, async (w) => {
      await softDeleteModifierIngredientsByGroupId(tx, w.tenantId, id, actor.appUserId, nowIso)
      await tombstoneModifiersByGroupId(tx, w, id, nowIso)
      await tombstoneModifierGroupProductsByGroupId(tx, w, id, nowIso)
      await tombstoneModifierGroupRow(tx, w, id, nowIso)
      await appendAudit(
        tx,
        {
          actorUserId: actor.appUserId,
          action: 'modifier.changed',
          entityType: 'modifier_group',
          entityId: existing.id,
          beforeData: { name: existing.name, deletedAt: null },
          afterData: { deletedAt: nowIso },
          occurredAt: nowIso,
        },
        auditDeps(deps, nowIso),
      )
    })
  })
}

/** Cross-field rules for default option and max quantity (BR-FNB-020, BR-FNB-021). */
function assertDefaultAndMaxQty(input: {
  selectionType: 'SINGLE' | 'MULTI'
  isActive: boolean
  isDefault: boolean
  maxQty: number
}): void {
  if (input.isDefault && input.selectionType !== 'SINGLE') {
    throw new AppError('VALIDATION_FAILED', 'admin.modifier.defaultSingleOnly')
  }
  if (input.isDefault && !input.isActive) {
    throw new AppError('VALIDATION_FAILED', 'admin.modifier.defaultNeedsActive')
  }
  if (input.selectionType === 'SINGLE' && input.maxQty > 1) {
    throw new AppError('VALIDATION_FAILED', 'admin.modifier.maxQtySingleOnly')
  }
}

export async function createModifier(
  actor: CatalogActor,
  rawInput: CreateModifierInput,
  deps?: CatalogServiceDeps,
): Promise<ModifierView> {
  requireCatalogPermission(actor)
  const parsed = parseOrThrow(createModifierSchema, rawInput, 'Invalid modifier input')
  const id = newIdFrom(deps)
  const nowIso = nowIsoFrom(deps)
  const ingredients = parsed.ingredients ?? []

  try {
    return await withTenant(actor.tenantId, async (tx) => {
      const group = await findModifierGroupById(tx, actor.tenantId, parsed.modifierGroupId)
      if (!group) {
        throw new AppError('VALIDATION_FAILED', 'Modifier group not found')
      }
      assertDefaultAndMaxQty({
        selectionType: group.selectionType,
        isActive: parsed.isActive,
        isDefault: parsed.isDefault,
        maxQty: parsed.maxQty,
      })
      await validateIngredientsForModifier(tx, actor.tenantId, ingredients)

      const { result } = await writeMaster(tx, { actorUserId: actor.appUserId }, async (w) => {
        const created = await insertModifierRow(tx, w, {
          id,
          modifierGroupId: parsed.modifierGroupId,
          name: parsed.name,
          priceDelta: parsed.priceDelta,
          isActive: parsed.isActive,
          sortOrder: parsed.sortOrder,
          isDefault: parsed.isDefault,
          maxQty: parsed.maxQty,
          nowIso,
        })
        if (created.isDefault) {
          const cleared = await clearOtherDefaultModifiers(
            tx,
            w,
            parsed.modifierGroupId,
            created.id,
            nowIso,
          )
          for (const clearedId of cleared) {
            await appendAudit(
              tx,
              {
                actorUserId: actor.appUserId,
                action: 'modifier.changed',
                entityType: 'modifier',
                entityId: clearedId,
                beforeData: { isDefault: true },
                afterData: { isDefault: false },
                occurredAt: nowIso,
              },
              auditDeps(deps, nowIso),
            )
          }
        }
        await insertModifierIngredientRows(
          tx,
          w.tenantId,
          created.id,
          ingredients.map((ing) => ({
            id: newIdFrom(deps),
            ingredientSkuId: ing.ingredientSkuId,
            adjustType: ing.adjustType,
            qty: ing.qty,
            replacementSkuId: ing.adjustType === 'REPLACE' ? (ing.replacementSkuId ?? null) : null,
          })),
          actor.appUserId,
          nowIso,
        )
        await appendAudit(
          tx,
          {
            actorUserId: actor.appUserId,
            action: 'modifier.changed',
            entityType: 'modifier',
            entityId: created.id,
            afterData: {
              modifierGroupId: created.modifierGroupId,
              name: created.name,
              priceDelta: created.priceDelta,
              isActive: created.isActive,
              ingredientCount: ingredients.length,
            },
            occurredAt: nowIso,
          },
          auditDeps(deps, nowIso),
        )
        return created
      })

      const ingViews = await listModifierIngredientsByModifierIds(tx, actor.tenantId, [result.id])
      const blocks = await loadBlocksByModifier(tx, actor.tenantId, [result.id])
      return buildModifierViews([result], ingViews, blocks)[0]!
    })
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new AppError('VALIDATION_FAILED', 'admin.modifier.nameTaken')
    }
    throw err
  }
}

export async function updateModifier(
  actor: CatalogActor,
  rawInput: UpdateModifierInput,
  deps?: CatalogServiceDeps,
): Promise<ModifierView> {
  requireCatalogPermission(actor)
  const parsed = parseOrThrow(updateModifierSchema, rawInput, 'Invalid modifier update input')
  const nowIso = nowIsoFrom(deps)

  try {
    return await withTenant(actor.tenantId, async (tx) => {
      const existing = await findModifierById(tx, actor.tenantId, parsed.id)
      if (!existing) {
        throw new AppError('VALIDATION_FAILED', 'Modifier not found')
      }
      const group = await findModifierGroupById(tx, actor.tenantId, existing.modifierGroupId)
      if (!group) {
        throw new AppError('VALIDATION_FAILED', 'Modifier group not found')
      }
      if (parsed.isDefault === true && parsed.isActive === false) {
        throw new AppError('VALIDATION_FAILED', 'admin.modifier.defaultNeedsActive')
      }
      const nextActive = parsed.isActive ?? existing.isActive
      // Deactivating the default option silently revokes the flag (BR-FNB-020).
      const nextDefault = nextActive ? (parsed.isDefault ?? existing.isDefault) : false
      const nextMaxQty = parsed.maxQty ?? existing.maxQty
      // Validate only what the caller sets: a dormant flag or max quantity left over from a previous
      // group type must not block an unrelated edit such as a rename (EC-245, EC-246).
      assertDefaultAndMaxQty({
        selectionType: group.selectionType,
        isActive: nextActive,
        isDefault: parsed.isDefault === true,
        maxQty: parsed.maxQty ?? 1,
      })
      if (parsed.ingredients !== undefined) {
        await validateIngredientsForModifier(tx, actor.tenantId, parsed.ingredients)
      }

      const { result } = await writeMaster(tx, { actorUserId: actor.appUserId }, async (w) => {
        const updated = await updateModifierRow(tx, w, {
          id: existing.id,
          name: parsed.name ?? existing.name,
          priceDelta: parsed.priceDelta ?? existing.priceDelta,
          isActive: nextActive,
          sortOrder: parsed.sortOrder ?? existing.sortOrder,
          isDefault: nextDefault,
          maxQty: nextMaxQty,
          nowIso,
        })
        if (updated.isDefault && parsed.isDefault === true) {
          const cleared = await clearOtherDefaultModifiers(
            tx,
            w,
            existing.modifierGroupId,
            updated.id,
            nowIso,
          )
          for (const clearedId of cleared) {
            await appendAudit(
              tx,
              {
                actorUserId: actor.appUserId,
                action: 'modifier.changed',
                entityType: 'modifier',
                entityId: clearedId,
                beforeData: { isDefault: true },
                afterData: { isDefault: false },
                occurredAt: nowIso,
              },
              auditDeps(deps, nowIso),
            )
          }
        }
        if (parsed.ingredients !== undefined) {
          await softDeleteModifierIngredients(tx, w.tenantId, updated.id, actor.appUserId, nowIso)
          await insertModifierIngredientRows(
            tx,
            w.tenantId,
            updated.id,
            parsed.ingredients.map((ing) => ({
              id: newIdFrom(deps),
              ingredientSkuId: ing.ingredientSkuId,
              adjustType: ing.adjustType,
              qty: ing.qty,
              replacementSkuId: ing.adjustType === 'REPLACE' ? (ing.replacementSkuId ?? null) : null,
            })),
            actor.appUserId,
            nowIso,
          )
        }
        await appendAudit(
          tx,
          {
            actorUserId: actor.appUserId,
            action: 'modifier.changed',
            entityType: 'modifier',
            entityId: updated.id,
            beforeData: {
              name: existing.name,
              priceDelta: existing.priceDelta,
              isActive: existing.isActive,
            },
            afterData: {
              name: updated.name,
              priceDelta: updated.priceDelta,
              isActive: updated.isActive,
            },
            occurredAt: nowIso,
          },
          auditDeps(deps, nowIso),
        )
        return updated
      })

      const ingViews = await listModifierIngredientsByModifierIds(tx, actor.tenantId, [result.id])
      const blocks = await loadBlocksByModifier(tx, actor.tenantId, [result.id])
      return buildModifierViews([result], ingViews, blocks)[0]!
    })
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new AppError('VALIDATION_FAILED', 'admin.modifier.nameTaken')
    }
    throw err
  }
}

export async function deleteModifier(
  actor: CatalogActor,
  id: string,
  deps?: CatalogServiceDeps,
): Promise<void> {
  requireCatalogPermission(actor)
  if (!uuidSchema.safeParse(id).success) {
    throw new AppError('VALIDATION_FAILED', 'Invalid modifier ID')
  }
  const nowIso = nowIsoFrom(deps)

  await withTenant(actor.tenantId, async (tx) => {
    const existing = await findModifierById(tx, actor.tenantId, id)
    if (!existing) {
      throw new AppError('VALIDATION_FAILED', 'Modifier not found')
    }
    await writeMaster(tx, { actorUserId: actor.appUserId }, async (w) => {
      await softDeleteModifierIngredients(tx, w.tenantId, existing.id, actor.appUserId, nowIso)
      await tombstoneModifierRow(tx, w, existing.id, nowIso)
      await appendAudit(
        tx,
        {
          actorUserId: actor.appUserId,
          action: 'modifier.changed',
          entityType: 'modifier',
          entityId: existing.id,
          beforeData: { name: existing.name, deletedAt: null },
          afterData: { deletedAt: nowIso },
          occurredAt: nowIso,
        },
        auditDeps(deps, nowIso),
      )
    })
  })
}

export async function listProductModifierGroups(
  actor: CatalogActor,
  productId: string,
): Promise<ProductModifierGroupView[]> {
  requireCatalogPermission(actor)
  if (!uuidSchema.safeParse(productId).success) {
    throw new AppError('VALIDATION_FAILED', 'Invalid productId')
  }

  return withTenantReadOnly(actor.tenantId, async (tx) => {
    const prod = await findProductMetaForModifier(tx, actor.tenantId, productId)
    if (!prod) {
      throw new AppError('VALIDATION_FAILED', 'Product not found')
    }
    const links = await listProductModifierGroupLinks(tx, actor.tenantId, productId)
    if (links.length === 0) return []

    const groupIds = links.map((l) => l.modifierGroupId)
    const mods = await listModifiersByGroupIds(tx, actor.tenantId, groupIds)
    const minBasePrice = await getMinEffectiveBasePriceForProduct(tx, actor.tenantId, productId)
    const counts = await countLinkedProductsByGroup(tx, actor.tenantId)
    const noRecipeSkuCount = await countActiveSkusWithoutRecipe(tx, actor.tenantId, productId)
    const ings = await listModifierIngredientsByModifierIds(
      tx,
      actor.tenantId,
      mods.map((m) => m.id),
    )
    const blocks = await loadBlocksByModifier(
      tx,
      actor.tenantId,
      mods.map((m) => m.id),
    )
    const modViews = buildModifierViews(mods, ings, blocks)
    await applyOverrideCounts(tx, actor.tenantId, modViews)
    const hasReduce = modViews.some((m) => m.ingredients.some((i) => i.adjustType === 'REDUCE'))
    if (hasReduce) {
      const skusByGroup = await listActiveMenuSkusByGroup(tx, actor.tenantId, groupIds)
      const allSkuIds = [...new Set([...skusByGroup.values()].flat())]
      const recipeBySku = await listRecipesBySku(tx, actor.tenantId, allSkuIds)
      for (const mv of modViews) {
        const rows = mv.ingredients
          .filter((i) => i.adjustType === 'REDUCE' && i.qty !== null)
          .map((i) => ({ ingredientSkuId: i.ingredientSkuId, qty: i.qty as string }))
        mv.reduceExceedsRecipeSkuCount = countReduceExceedingSkus(
          rows,
          skusByGroup.get(mv.modifierGroupId) ?? [],
          recipeBySku,
        )
      }
    }
    const canViewCost = actor.permissions.has('inventory.view_cost')
    if (canViewCost) {
      const primarySkuId = await findPrimarySkuId(tx, actor.tenantId, productId)
      const primaryRecipe = primarySkuId
        ? (await listRecipesBySku(tx, actor.tenantId, [primarySkuId])).get(primarySkuId)
        : undefined
      const baseRecipe = [...(primaryRecipe?.entries() ?? [])].map(([ingredientSkuId, qty]) => ({
        ingredientSkuId,
        qty,
      }))
      const costSkuIds = [
        ...new Set([
          ...baseRecipe.map((r) => r.ingredientSkuId),
          ...modViews.flatMap((m) => m.ingredients.map((i) => i.ingredientSkuId)),
          ...modViews.flatMap((m) =>
            m.ingredients.flatMap((i) => (i.replacementSkuId ? [i.replacementSkuId] : [])),
          ),
        ]),
      ]
      const unitCosts = await readIngredientUnitCosts(tx, actor.tenantId, costSkuIds)
      for (const mv of modViews) {
        // Cost and margin use the option's default ingredients; per-SKU overrides (BR-RCP-010) are not reflected here.
        const est = estimateOptionCost({
          priceDelta: mv.priceDelta,
          ingredients: mv.ingredients.map((i) => ({
            ingredientSkuId: i.ingredientSkuId,
            adjustType: i.adjustType,
            qty: i.qty,
            replacementSkuId: i.replacementSkuId,
          })),
          baseRecipe,
          unitCosts,
        })
        mv.costDelta = est.costDelta
        mv.margin = est.margin
      }
    }
    const modsByGroup = new Map<string, ModifierView[]>()
    for (const mv of modViews) {
      const list = modsByGroup.get(mv.modifierGroupId)
      if (list) list.push(mv)
      else modsByGroup.set(mv.modifierGroupId, [mv])
    }

    return links.map((l) => {
      const groupMods = modsByGroup.get(l.modifierGroupId) ?? []
      return {
        linkId: l.linkId,
        modifierGroupId: l.modifierGroupId,
        name: l.groupName,
        selectionType: l.selectionType,
        minSelect: l.minSelect,
        maxSelect: l.maxSelect,
        isActive: l.isActive,
        sortOrder: l.sortOrder,
        modifiers: groupMods,
        negativeDeltaWarning: computeGroupNegativeDeltaWarning(
          minBasePrice,
          l.selectionType,
          groupMods,
        ),
        linkedProductCount: counts.get(l.modifierGroupId) ?? 0,
        productSkusWithoutRecipe: noRecipeSkuCount,
        costVisible: canViewCost,
      }
    })
  })
}

/**
 * Marks an option available or unavailable at specific outlets (BR-FNB-019).
 * Only the listed outlets change; each must be inside the actor's outlet scope (BR-CAT-021).
 * Idempotent: nothing is written when the requested state already holds.
 * Returns every outlet where the option is unavailable after the change.
 */
export async function setModifierOutletBlocks(
  actor: CatalogActor,
  rawInput: SetModifierOutletBlocksInput,
  deps?: CatalogServiceDeps,
): Promise<{ unavailableOutletIds: string[] }> {
  requireCatalogPermission(actor)
  const parsed = parseOrThrow(setModifierOutletBlocksSchema, rawInput, 'Invalid availability input')
  // Last entry wins when an outlet is listed twice.
  const wantedAvailable = new Map<string, boolean>()
  for (const c of parsed.changes) wantedAvailable.set(c.outletId, c.available)
  for (const outletId of wantedAvailable.keys()) {
    requireCatalogPermission(actor, { outletId })
  }
  const nowIso = nowIsoFrom(deps)

  return withTenant(actor.tenantId, async (tx) => {
    const mod = await findModifierById(tx, actor.tenantId, parsed.modifierId)
    if (!mod) {
      throw new AppError('VALIDATION_FAILED', 'Modifier not found')
    }
    await assertTenantAllowsFnb(tx, actor.tenantId)

    const current = await listActiveBlocksByModifierIds(tx, actor.tenantId, [parsed.modifierId])
    const blockedNow = new Map(current.map((c) => [c.outletId, c.id]))
    const toAdd = [...wantedAvailable]
      .filter(([outletId, available]) => !available && !blockedNow.has(outletId))
      .map(([outletId]) => outletId)
    const toRemove = [...wantedAvailable]
      .filter(([outletId, available]) => available && blockedNow.has(outletId))
      .map(([outletId]) => ({ id: blockedNow.get(outletId)!, outletId }))

    if (toAdd.length === 0 && toRemove.length === 0) {
      return { unavailableOutletIds: [...blockedNow.keys()].sort() }
    }

    // Added outlets must exist for this tenant (the FK also guards, but give a clear error).
    const knownOutlets = new Set(await listActiveOutletIds(tx, actor.tenantId))
    for (const outletId of toAdd) {
      if (!knownOutlets.has(outletId)) {
        throw new AppError('VALIDATION_FAILED', 'Outlet not found')
      }
    }

    await writeMaster(tx, { actorUserId: actor.appUserId }, async (w) => {
      for (const outletId of toAdd) {
        const row = await upsertModifierOutletBlockRow(tx, w, {
          id: newIdFrom(deps),
          outletId,
          modifierId: parsed.modifierId,
          nowIso,
        })
        blockedNow.set(outletId, row.id)
        await appendAudit(
          tx,
          {
            actorUserId: actor.appUserId,
            action: 'modifier.changed',
            entityType: 'modifier_outlet_block',
            entityId: row.id,
            outletId,
            afterData: { modifierId: parsed.modifierId, outletId, available: false },
            occurredAt: nowIso,
          },
          auditDeps(deps, nowIso),
        )
      }
      await tombstoneModifierOutletBlockRows(tx, w, toRemove.map((r) => r.id), nowIso)
      for (const row of toRemove) {
        blockedNow.delete(row.outletId)
        await appendAudit(
          tx,
          {
            actorUserId: actor.appUserId,
            action: 'modifier.changed',
            entityType: 'modifier_outlet_block',
            entityId: row.id,
            outletId: row.outletId,
            beforeData: { modifierId: parsed.modifierId, outletId: row.outletId, available: false },
            afterData: { modifierId: parsed.modifierId, outletId: row.outletId, available: true },
            occurredAt: nowIso,
          },
          auditDeps(deps, nowIso),
        )
      }
    })
    return { unavailableOutletIds: [...blockedNow.keys()].sort() }
  })
}

export async function linkModifierGroupProduct(
  actor: CatalogActor,
  rawInput: LinkModifierGroupProductInput,
  deps?: CatalogServiceDeps,
): Promise<{ id: string; modifierGroupId: string; productId: string; sortOrder: number; version: number }> {
  requireCatalogPermission(actor)
  const parsed = parseOrThrow(linkModifierGroupProductSchema, rawInput, 'Invalid link input')
  const id = newIdFrom(deps)
  const nowIso = nowIsoFrom(deps)

  return withTenant(actor.tenantId, async (tx) => {
    const group = await findModifierGroupById(tx, actor.tenantId, parsed.modifierGroupId)
    const prod = await findProductMetaForModifier(tx, actor.tenantId, parsed.productId)
    if (!group) {
      throw new AppError('VALIDATION_FAILED', 'Modifier group not found')
    }
    if (!prod) {
      throw new AppError('VALIDATION_FAILED', 'Product not found')
    }
    if (prod.productType !== 'MENU_FNB') {
      throw new AppError('VALIDATION_FAILED', 'admin.modifier.menuOnly')
    }
    await assertTenantAllowsFnb(tx, actor.tenantId)

    const { result } = await writeMaster(tx, { actorUserId: actor.appUserId }, async (w) => {
      const linked = await upsertModifierGroupProductRow(tx, w, {
        id,
        modifierGroupId: parsed.modifierGroupId,
        productId: parsed.productId,
        sortOrder: parsed.sortOrder,
        nowIso,
      })
      await appendAudit(
        tx,
        {
          actorUserId: actor.appUserId,
          action: 'modifier.changed',
          entityType: 'modifier_group_product',
          entityId: linked.id,
          afterData: {
            modifierGroupId: linked.modifierGroupId,
            productId: linked.productId,
            sortOrder: linked.sortOrder,
          },
          occurredAt: nowIso,
        },
        auditDeps(deps, nowIso),
      )
      return linked
    })
    return result
  })
}

const BULK_LINK_CATEGORY_LIMIT = 500

export interface BulkLinkResult {
  linked: number
  skipped: number
}

export async function bulkLinkModifierGroup(
  actor: CatalogActor,
  rawInput: BulkLinkModifierGroupInput,
  deps?: CatalogServiceDeps,
): Promise<BulkLinkResult> {
  requireCatalogPermission(actor)
  const parsed = parseOrThrow(bulkLinkModifierGroupSchema, rawInput, 'Invalid bulk link input')
  const nowIso = nowIsoFrom(deps)

  return withTenant(actor.tenantId, async (tx) => {
    const group = await findModifierGroupById(tx, actor.tenantId, parsed.modifierGroupId)
    if (!group) throw new AppError('VALIDATION_FAILED', 'Modifier group not found')
    await assertTenantAllowsFnb(tx, actor.tenantId)

    let candidateIds: string[]
    if (parsed.categoryId !== undefined) {
      const categories = await listCategoryRows(tx, actor.tenantId)
      if (!categories.some((c) => c.id === parsed.categoryId)) {
        throw new AppError('VALIDATION_FAILED', 'Category not found')
      }
      const subtree = [
        parsed.categoryId,
        ...categories.filter((c) => c.parentId === parsed.categoryId).map((c) => c.id),
      ]
      candidateIds = await listMenuProductIdsInCategories(tx, actor.tenantId, subtree)
      if (candidateIds.length > BULK_LINK_CATEGORY_LIMIT) {
        throw new AppError('VALIDATION_FAILED', 'admin.modifier.bulkTooMany', {
          params: { max: String(BULK_LINK_CATEGORY_LIMIT) },
        })
      }
    } else {
      const requested = [...new Set(parsed.productIds ?? [])]
      const menuIds = await filterMenuProductIds(tx, actor.tenantId, requested)
      candidateIds = requested.filter((id) => menuIds.has(id))
    }

    const alreadyLinked = await listLinkedProductIds(tx, actor.tenantId, group.id, candidateIds)
    const toLink = candidateIds.filter((id) => !alreadyLinked.has(id))
    const requestedCount =
      parsed.categoryId !== undefined ? candidateIds.length : (parsed.productIds ?? []).length
    if (toLink.length === 0) return { linked: 0, skipped: requestedCount }

    const sortBase = await countActiveLinksByProduct(tx, actor.tenantId, toLink)
    await writeMaster(tx, { actorUserId: actor.appUserId }, async (w) => {
      const linkedRows = await upsertModifierGroupProductRows(
        tx,
        w,
        toLink.map((productId) => ({
          id: newIdFrom(deps),
          modifierGroupId: group.id,
          productId,
          sortOrder: sortBase.get(productId) ?? 0,
        })),
        nowIso,
      )
      await appendAuditBatch(
        tx,
        linkedRows.map((row) => ({
          actorUserId: actor.appUserId,
          action: 'modifier.changed',
          entityType: 'modifier_group_product',
          entityId: row.id,
          afterData: {
            modifierGroupId: row.modifierGroupId,
            productId: row.productId,
            sortOrder: row.sortOrder,
          },
          occurredAt: nowIso,
        })),
        auditDeps(deps, nowIso),
      )
    })
    return { linked: toLink.length, skipped: requestedCount - toLink.length }
  })
}

export async function unlinkModifierGroupProduct(
  actor: CatalogActor,
  rawInput: { modifierGroupId: string; productId: string },
  deps?: CatalogServiceDeps,
): Promise<void> {
  requireCatalogPermission(actor)
  const parsed = parseOrThrow(unlinkModifierGroupProductSchema, rawInput, 'Invalid unlink input')
  const nowIso = nowIsoFrom(deps)

  await withTenant(actor.tenantId, async (tx) => {
    const existing = await findActiveModifierGroupProduct(
      tx,
      actor.tenantId,
      parsed.modifierGroupId,
      parsed.productId,
    )
    if (!existing) {
      throw new AppError('VALIDATION_FAILED', 'Modifier group link not found')
    }
    await writeMaster(tx, { actorUserId: actor.appUserId }, async (w) => {
      await tombstoneModifierGroupProductRow(
        tx,
        w,
        parsed.modifierGroupId,
        parsed.productId,
        nowIso,
      )
      await appendAudit(
        tx,
        {
          actorUserId: actor.appUserId,
          action: 'modifier.changed',
          entityType: 'modifier_group_product',
          entityId: existing.id,
          beforeData: {
            modifierGroupId: parsed.modifierGroupId,
            productId: parsed.productId,
            deletedAt: null,
          },
          afterData: { deletedAt: nowIso },
          occurredAt: nowIso,
        },
        auditDeps(deps, nowIso),
      )
    })
  })
}
