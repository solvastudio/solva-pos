import '@tanstack/react-start/server-only'
import { z } from 'zod'
import { clearRecipesSchema, saveRecipeSchema, type SaveRecipeInput } from '~/lib/contracts'
import { D, normalizeQty } from '~/lib/kernel'
import { appendAudit, appendAuditBatch } from '~/modules/audit/public'
import { assertTenantAllowsFnb } from '~/modules/identity/public'
import { withTenant, withTenantReadOnly, type TenantTx } from '~/server/db'
import { AppError } from '~/server/error-classify'
import { parseOrThrow } from '~/server/parse-or-throw'
import { validateRecipe } from '../domain/recipe'
import {
  ingredientPickerSearchInputSchema,
  type MenuRecipeResult,
  type RecipeItemView,
  type SkuPickerPage,
} from '../shared'
import {
  newIdFrom,
  nowIsoFrom,
  requireCatalogPermission,
  type CatalogActor,
  type CatalogServiceDeps,
} from './auth'
import {
  findIngredientSkusMeta,
  findMenuSkuMeta,
  insertRecipeRows,
  listRecipeRowsForMenuSkus,
  softDeleteRecipeRowsForMenuSkus,
  type RecipeItemDetailRow,
} from './recipe.repo'
import { searchSkuPickerRows } from './sku-picker.repo'

const uuidSchema = z.string().uuid()

/**
 * Optional read-only port returning estimated average unit cost (IDR bigint number) per ingredient SKU.
 * Registered by `composeServer()` so `catalog` stays independent of `inventory`.
 */
export type RecipeCostReaderPort = (
  tx: TenantTx,
  tenantId: string,
  skuIds: readonly string[],
) => Promise<ReadonlyMap<string, number>>

let costReaderPort: RecipeCostReaderPort | null = null

export function registerRecipeCostReaderPort(port: RecipeCostReaderPort | null): void {
  costReaderPort = port
}

/** Average unit cost per ingredient SKU; empty when no cost reader is registered (BR-HPP-022 gating is the caller's job). */
export async function readIngredientUnitCosts(
  tx: TenantTx,
  tenantId: string,
  skuIds: readonly string[],
): Promise<ReadonlyMap<string, number>> {
  if (!costReaderPort || skuIds.length === 0) return new Map()
  return costReaderPort(tx, tenantId, [...new Set(skuIds)])
}

async function buildMenuRecipeResult(
  tx: TenantTx,
  tenantId: string,
  menuSkuId: string,
  rows: readonly RecipeItemDetailRow[],
  canViewCost: boolean,
): Promise<MenuRecipeResult> {
  const unitCosts =
    canViewCost && costReaderPort && rows.length > 0
      ? await costReaderPort(
          tx,
          tenantId,
          rows.map((r) => r.ingredientSkuId),
        )
      : new Map<string, number>()

  let totalCost: number | null = canViewCost && rows.length > 0 ? 0 : null
  const warnings: MenuRecipeResult['warnings'] = []
  const items: RecipeItemView[] = rows.map((r) => {
    const unitCost = unitCosts.get(r.ingredientSkuId) ?? null
    const lineCost =
      unitCost !== null ? D(unitCost).mul(D(r.qty)).round().toNumber() : null
    if (lineCost === null) {
      totalCost = null
    } else if (totalCost !== null) {
      totalCost += lineCost
    }
    if (!r.ingredientTrackStock) {
      warnings.push({
        code: 'INGREDIENT_NOT_TRACKED',
        ingredientSkuId: r.ingredientSkuId,
        message: 'Ingredient does not track stock; consumption will have no balance effect',
      })
    }
    return {
      id: r.id,
      menuSkuId: r.menuSkuId,
      ingredientSkuId: r.ingredientSkuId,
      ingredientSkuCode: r.ingredientSkuCode,
      ingredientProductName: r.ingredientProductName,
      ingredientVariantLabel: r.ingredientVariantLabel,
      ingredientTrackStock: r.ingredientTrackStock,
      uomCode: r.uomCode,
      qty: r.qty,
      estimatedUnitCost: unitCost,
      estimatedLineCost: lineCost,
    }
  })

  return {
    menuSkuId,
    items,
    estimatedTotalCost: totalCost,
    costVisible: canViewCost,
    warnings,
  }
}

export async function getRecipeForMenuSku(
  actor: CatalogActor,
  menuSkuId: string,
): Promise<MenuRecipeResult> {
  requireCatalogPermission(actor)
  if (!uuidSchema.safeParse(menuSkuId).success) {
    throw new AppError('VALIDATION_FAILED', 'Invalid menuSkuId')
  }

  return withTenantReadOnly(actor.tenantId, async (tx) => {
    const meta = await findMenuSkuMeta(tx, actor.tenantId, menuSkuId)
    if (!meta) {
      throw new AppError('VALIDATION_FAILED', 'Menu SKU not found')
    }
    const rows = await listRecipeRowsForMenuSkus(tx, actor.tenantId, [menuSkuId])
    return buildMenuRecipeResult(tx, actor.tenantId, menuSkuId, rows, actor.permissions.has('inventory.view_cost'))
  })
}

/** Replaces the recipe of one menu SKU and audits it, inside the caller's transaction. */
export async function replaceRecipeInTx(
  tx: TenantTx,
  actor: CatalogActor,
  parsed: SaveRecipeInput,
  nowIso: string,
  deps?: CatalogServiceDeps,
  audit?: { channel?: 'IMPORT' },
): Promise<void> {
  const menuMeta = await findMenuSkuMeta(tx, actor.tenantId, parsed.menuSkuId)
  if (!menuMeta) {
    throw new AppError('VALIDATION_FAILED', 'Menu SKU not found')
  }
  if (parsed.items.length > 0) {
    await assertTenantAllowsFnb(tx, actor.tenantId)
  }

  const ingredientsMeta = await findIngredientSkusMeta(
    tx,
    actor.tenantId,
    parsed.items.map((i) => i.ingredientSkuId),
  )

  const validation = validateRecipe(parsed.menuSkuId, parsed.items, {
    menuProductType: menuMeta.productType,
    menuUsedAsIngredient: menuMeta.usedAsIngredient,
    ingredientsBySkuId: ingredientsMeta,
  })

  if (!validation.ok) {
    const firstErr = validation.errors[0]
    const ingredientMeta = firstErr?.ingredientSkuId
      ? ingredientsMeta.get(firstErr.ingredientSkuId)
      : undefined
    // A RETAIL ingredient that still stores a recipe from its F&B days (BR-RCP-001, BR-CAT-043).
    if (firstErr?.code === 'MULTI_LEVEL_RECIPE' && ingredientMeta?.productType === 'RETAIL') {
      throw new AppError('VALIDATION_FAILED', 'admin.recipe.ingredientHasDormantRecipe')
    }
    if (firstErr?.code === 'MULTI_LEVEL_RECIPE') {
      throw new AppError('VALIDATION_FAILED', 'admin.recipe.multiLevel')
    }
    throw new AppError('VALIDATION_FAILED', firstErr?.message ?? 'Invalid recipe')
  }

  const beforeRows = await listRecipeRowsForMenuSkus(tx, actor.tenantId, [parsed.menuSkuId])
  const normalizedToInsert = validation.normalizedItems.map((item) => ({
    id: newIdFrom(deps),
    ingredientSkuId: item.ingredientSkuId,
    qty: normalizeQty(item.qty),
  }))

  await softDeleteRecipeRowsForMenuSkus(
    tx,
    actor.tenantId,
    [parsed.menuSkuId],
    actor.appUserId,
    nowIso,
  )
  await insertRecipeRows(
    tx,
    actor.tenantId,
    parsed.menuSkuId,
    normalizedToInsert,
    actor.appUserId,
    nowIso,
  )

  await appendAudit(
    tx,
    recipeAuditEntry(actor, parsed.menuSkuId, beforeRows, normalizedToInsert, nowIso, audit?.channel),
    { newId: () => newIdFrom(deps), nowIso: () => nowIso },
  )
}

function recipeAuditEntry(
  actor: CatalogActor,
  menuSkuId: string,
  before: readonly { ingredientSkuId: string; qty: string }[],
  after: readonly { ingredientSkuId: string; qty: string }[],
  nowIso: string,
  channel?: 'IMPORT',
) {
  const snapshot = (rows: typeof before) => ({
    items: rows.map((r) => ({ ingredientSkuId: r.ingredientSkuId, qty: r.qty })),
  })
  return {
    actorUserId: actor.appUserId,
    action: 'recipe.changed',
    entityType: 'recipe',
    entityId: menuSkuId,
    beforeData: snapshot(before),
    afterData: snapshot(after),
    occurredAt: nowIso,
    ...(channel ? { channel } : {}),
  }
}

export async function saveRecipe(
  actor: CatalogActor,
  rawInput: SaveRecipeInput,
  deps?: CatalogServiceDeps,
): Promise<MenuRecipeResult> {
  requireCatalogPermission(actor)
  const parsed = parseOrThrow(saveRecipeSchema, rawInput, 'Invalid recipe input')
  const nowIso = nowIsoFrom(deps)

  return withTenant(actor.tenantId, async (tx) => {
    await replaceRecipeInTx(tx, actor, parsed, nowIso, deps)
    const afterRows = await listRecipeRowsForMenuSkus(tx, actor.tenantId, [parsed.menuSkuId])
    return buildMenuRecipeResult(tx, actor.tenantId, parsed.menuSkuId, afterRows, actor.permissions.has('inventory.view_cost'))
  })
}

/** Empties several recipes in one transaction, so a failure leaves all of them as they were. */
export async function clearRecipes(
  actor: CatalogActor,
  rawInput: { menuSkuIds: string[] },
  deps?: CatalogServiceDeps,
): Promise<void> {
  requireCatalogPermission(actor)
  const { menuSkuIds } = parseOrThrow(clearRecipesSchema, rawInput, 'Invalid recipe input')
  const nowIso = nowIsoFrom(deps)

  const ids = [...new Set(menuSkuIds)]

  await withTenant(actor.tenantId, async (tx) => {
    const existing = await findIngredientSkusMeta(tx, actor.tenantId, ids)
    if (ids.some((id) => !existing.has(id))) {
      throw new AppError('VALIDATION_FAILED', 'Menu SKU not found')
    }
    const rows = await listRecipeRowsForMenuSkus(tx, actor.tenantId, ids)
    await softDeleteRecipeRowsForMenuSkus(tx, actor.tenantId, ids, actor.appUserId, nowIso)
    await appendAuditBatch(
      tx,
      ids.map((id) =>
        recipeAuditEntry(actor, id, rows.filter((r) => r.menuSkuId === id), [], nowIso),
      ),
      { newId: () => newIdFrom(deps), nowIso: () => nowIso },
    )
  })
}

/**
 * One page of ingredient candidates for the recipe/modifier pickers (BR-CAT-058).
 * `excludeMenuSkuId` hides the menu SKU being edited.
 */
export async function searchIngredientOptions(
  actor: CatalogActor,
  rawInput: unknown,
): Promise<SkuPickerPage> {
  requireCatalogPermission(actor)
  const input = parseOrThrow(ingredientPickerSearchInputSchema, rawInput ?? {}, 'Invalid ingredient search')
  return withTenantReadOnly(actor.tenantId, (tx) =>
    searchSkuPickerRows(tx, actor.tenantId, {
      kind: 'INGREDIENT',
      search: input.search,
      offset: input.offset,
      excludeMenuSkuId: input.excludeMenuSkuId,
    }),
  )
}
