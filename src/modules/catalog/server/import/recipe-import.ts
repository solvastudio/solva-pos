import '@tanstack/react-start/server-only'
import { z } from 'zod'
import { normalizeQty, parseQty } from '~/lib/kernel'
import { assertTenantAllowsFnb } from '~/modules/identity/public'
import { withTenant, withTenantReadOnly } from '~/server/db'
import { AppError } from '~/server/error-classify'
import { createLogger } from '~/server/log'
import { RECIPE_CSV_COLUMNS, type ImportMode, type RecipeCsvColumn } from '../../domain/csv-columns'
import {
  newIdFrom,
  nowIsoFrom,
  requireCatalogImport,
  requireCatalogPermission,
  type CatalogActor,
  type CatalogServiceDeps,
} from '../auth'
import { parseCsv } from '../csv/parse-csv'
import { listProductsByIds } from '../product.repo'
import {
  findIngredientSkusMeta,
  listRecipeRowsForMenuSkus,
  listSkuIdsUsedAsIngredient,
} from '../recipe.repo'
import { replaceRecipeInTx } from '../recipe.service'
import { listSkusByCodes } from '../variant.repo'
import { createErrorCollector } from './catalog-csv'
import { invalidImportReport, rethrowCsvImportError } from './import-report'
import { consumeImportPlan, storeImportPlan } from './plan-cache'
import {
  parseRecipeRows,
  planRecipeRows,
  type RecipeImportData,
  type RecipeImportPlan,
  type ValidatedRecipeRow,
} from './recipe-import-plan'
import { IMPORT_TX_OPTIONS } from './tx-options'
import type { CommitImportResult, ImportReport } from './types'

const log = createLogger('catalog.import')

const RECIPE_CSV_ALIASES = Object.fromEntries(
  RECIPE_CSV_COLUMNS.map((c) => [c, c]),
) as Record<string, RecipeCsvColumn>

async function loadRecipeImportData(
  tenantId: string,
  rows: readonly ValidatedRecipeRow[],
): Promise<RecipeImportData> {
  return withTenantReadOnly(
    tenantId,
    async (tx) => {
      await assertTenantAllowsFnb(tx, tenantId)
      const codes = Array.from(new Set(rows.flatMap((r) => [r.menuSkuCode, r.ingredientSkuCode])))
      const skus = await listSkusByCodes(tx, tenantId, codes)
      const byCode = new Map(skus.map((s) => [s.skuCode.toLowerCase(), s]))
      const menuIds = Array.from(
        new Set(
          rows
            .map((r) => byCode.get(r.menuSkuCode.toLowerCase())?.id)
            .filter((id): id is string => id !== undefined),
        ),
      )
      const ingredientIds = Array.from(
        new Set(
          rows
            .map((r) => byCode.get(r.ingredientSkuCode.toLowerCase())?.id)
            .filter((id): id is string => id !== undefined),
        ),
      )
      const products = await listProductsByIds(tx, tenantId, Array.from(new Set(skus.map((s) => s.productId))))
      const existing = await listRecipeRowsForMenuSkus(tx, tenantId, menuIds)
      const menuUsedAsIngredient = await listSkuIdsUsedAsIngredient(tx, tenantId, menuIds)
      const ingredientMeta = await findIngredientSkusMeta(tx, tenantId, ingredientIds)
      const ingredientHasRecipe = new Set(
        ingredientIds.filter((id) => ingredientMeta.get(id)?.hasOwnRecipe === true),
      )
      return { skus, products, existing, menuUsedAsIngredient, ingredientHasRecipe } satisfies RecipeImportData
    },
    IMPORT_TX_OPTIONS,
  )
}

export async function previewRecipeImport(
  actor: CatalogActor,
  csvText: string,
  fileName: string,
  mode: ImportMode,
  deps?: CatalogServiceDeps,
): Promise<ImportReport> {
  requireCatalogPermission(actor)
  requireCatalogImport(actor)

  let parsed: ReturnType<typeof parseCsv<RecipeCsvColumn>>
  try {
    parsed = parseCsv<RecipeCsvColumn>(csvText, {
      aliases: RECIPE_CSV_ALIASES,
      requiredColumns: ['sku_code', 'ingredient_sku_code', 'qty'],
    })
  } catch (err) {
    rethrowCsvImportError(err)
  }

  const col = createErrorCollector()
  const rows = parseRecipeRows(parsed.rows, col)
  const data = await loadRecipeImportData(actor.tenantId, rows)
  const planned = planRecipeRows(rows, data, mode, col)

  if (col.totalErrors > 0) {
    return invalidImportReport({
      warnings: parsed.warnings,
      col,
      summary: planned.summary,
      headers: parsed.headers,
      rows: parsed.rows,
      mode,
    })
  }

  const token = newIdFrom(deps)
  storeImportPlan<RecipeImportPlan>({
    token,
    tenantId: actor.tenantId,
    userId: actor.appUserId,
    kind: 'recipe',
    plan: { kind: 'recipe', fileName, changes: planned.changes, summary: planned.summary },
    nowMs: Date.parse(nowIsoFrom(deps)),
  })

  return {
    valid: true,
    token,
    warnings: parsed.warnings,
    errors: [],
    totalErrors: 0,
    summary: planned.summary,
  }
}

export async function commitRecipeImport(
  actor: CatalogActor,
  rawToken: string,
  deps?: CatalogServiceDeps,
): Promise<CommitImportResult> {
  requireCatalogPermission(actor)
  requireCatalogImport(actor)
  const tokenRes = z.string().min(1).safeParse(rawToken)
  if (!tokenRes.success) {
    throw new AppError('VALIDATION_FAILED', 'Invalid import token')
  }

  const nowIso = nowIsoFrom(deps)
  const plan = consumeImportPlan<RecipeImportPlan>({
    token: tokenRes.data,
    tenantId: actor.tenantId,
    userId: actor.appUserId,
    kind: 'recipe',
    nowMs: Date.parse(nowIso),
  })

  const created = Object.fromEntries(Object.entries(plan.summary).map(([k, v]) => [k, v.create]))
  const updated = Object.fromEntries(Object.entries(plan.summary).map(([k, v]) => [k, v.update]))
  const unchanged = Object.fromEntries(Object.entries(plan.summary).map(([k, v]) => [k, v.unchanged]))

  if (plan.changes.length === 0) {
    return { version: null, versionBumped: false, created, updated, unchanged }
  }

  await withTenant(
    actor.tenantId,
    async (tx) => {
      const menuIds = plan.changes.map((c) => c.menuSkuId)
      const current = await listRecipeRowsForMenuSkus(tx, actor.tenantId, menuIds)
      const currentByMenu = new Map<string, Map<string, string>>()
      for (const r of current) {
        let m = currentByMenu.get(r.menuSkuId)
        if (!m) {
          m = new Map()
          currentByMenu.set(r.menuSkuId, m)
        }
        m.set(r.ingredientSkuId, normalizeQty(parseQty(r.qty)))
      }
      // Another admin changed a recipe between preview and commit: roll everything back.
      for (const change of plan.changes) {
        const stored = currentByMenu.get(change.menuSkuId) ?? new Map<string, string>()
        const same =
          stored.size === change.before.length &&
          change.before.every((b) => stored.get(b.ingredientSkuId) === b.qty)
        if (!same) throw new AppError('VALIDATION_FAILED', 'admin.import.dataChanged')
      }
      for (const change of plan.changes) {
        await replaceRecipeInTx(
          tx,
          actor,
          { menuSkuId: change.menuSkuId, items: change.after },
          nowIso,
          deps,
          { channel: 'IMPORT' },
        )
      }
      log.info(
        {
          tenantId: actor.tenantId,
          userId: actor.appUserId,
          fn: 'commitRecipeImport',
          label: plan.fileName,
          rowCount: plan.changes.length,
        },
        'Committed recipe CSV import',
      )
    },
    IMPORT_TX_OPTIONS,
  )
  return { version: null, versionBumped: false, created, updated, unchanged }
}
