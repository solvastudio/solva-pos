import '@tanstack/react-start/server-only'
import { z } from 'zod'
import { appendAudit } from '~/modules/audit/public'
import { assertTenantNotInOperation, tenantHasDualTaxOutlet } from '~/modules/identity/public'
import { writeMaster } from '~/modules/sync/public'
import { groupBy } from '~/lib/group-by'
import { withTenant, withTenantReadOnly } from '~/server/db'
import { AppError, isPgUniqueViolation } from '~/server/error-classify'
import { createLogger } from '~/server/log'
import {
  newIdFrom,
  nowIsoFrom,
  requireCatalogImport,
  requireCatalogPermission,
  type CatalogActor,
  type CatalogServiceDeps,
} from '../auth'
import { insertDefaultAvailabilityForProductsBatch } from '../availability.repo'
import { upsertCategoryBatch } from '../category.repo'
import { upsertPriceEntryBatch } from '../price.repo'
import { listProductsByCodes, upsertProductBatch } from '../product.repo'
import { getSkuProductTypes } from '../catalog-read.repo'
import { assertSkusNotUsedAsIngredient } from '../ingredient-guard'
import { findTypeChangeBlocks } from '../product-type-change.service'
import { listActiveIngredientUsages } from '../recipe.repo'
import {
  insertBarcodeRowsBatch,
  listActiveBarcodesByKeys,
  setBarcodePrimaryFlagsByIds,
  tombstoneBarcodeRowsByIds,
} from '../sku-uom-barcode.repo'
import { upsertSkuUomBatch } from '../sku-uom.repo'
import {
  insertAttributeValueBatch,
  insertProductAttributeBatch,
  insertSkuAttributeValueBatch,
  listSkusByCodes,
  upsertSkuBatch,
} from '../variant.repo'
import type { ImportMode } from '../../domain/csv-columns'
import { consumeImportPlan, storeImportPlan } from './plan-cache'
import { invalidImportReport } from './import-report'
import { IMPORT_TX_OPTIONS } from './tx-options'
import {
  type CommitImportResult,
  type EntityDiffCounts,
  type ImportPreviewOptions,
  type ImportReport,
} from './types'
import {
  assertImportBarcodeTargets,
  generatedBarcodeRow,
  reserveImportBarcodes,
} from './generate-barcodes'
import { createErrorCollector, parseAndValidateCatalogCsvRows } from './catalog-csv'
import { assignAutoCodes, findProductNamesTaken } from './auto-code-db'
import { applyAutoCodes, resolveRowCodes } from './catalog-auto-code'
import {
  groupRowsByProduct,
  loadImportSnapshot,
  planProductWrites,
  rejectNewEntitiesInUpdateMode,
  resolveImportCategories,
  type CatalogImportPlan,
} from './catalog-import-plan'

const log = createLogger('catalog.import')

/** Maps admin.catalog.typeChange.<reason>[More] to the import row message import.error.typeChange.<reason>. */
export function importKeyForTypeChangeBlock(blockKey: string): string {
  const reason = blockKey.replace('admin.catalog.typeChange.', '').replace(/More$/, '')
  return `import.error.typeChange.${reason}`
}

export async function previewCatalogImport(
  actor: CatalogActor,
  csvText: string,
  fileName: string,
  mode: ImportMode,
  deps?: CatalogServiceDeps,
  options: ImportPreviewOptions = {},
): Promise<ImportReport> {
  requireCatalogPermission(actor)
  requireCatalogImport(actor)
  const parsed = parseAndValidateCatalogCsvRows(csvText, mode)

  const col = createErrorCollector()
  for (const e of parsed.errors) {
    col.push(e.row, e.column, e.code, e.messageKey)
  }
  // Rows without a product code join one group per product name and get placeholder codes (BR-CAT-051).
  const resolved = resolveRowCodes(parsed.rows, col)
  const structural = { ...parsed, rows: resolved.rows }
  if (mode === 'add' && resolved.groups.length > 0) {
    const takenNames = await findProductNamesTaken(
      actor,
      resolved.groups.map((g) => g.name),
    )
    for (const group of resolved.groups) {
      if (!takenNames.has(group.nameKey)) continue
      for (const rowNumber of group.rowNumbers) {
        col.push(rowNumber, 'product_name', 'PRODUCT_NAME_EXISTS', 'import.error.productNameExists')
      }
    }
  }

  const { seenSkuCodes, seenBarcodes, rowsByProduct } = groupRowsByProduct(structural, col)

  const productCodes = Array.from(rowsByProduct.keys())
  const skuCodes = Array.from(seenSkuCodes.keys())
  const barcodeKeys = Array.from(seenBarcodes.keys())

  const summary: Record<string, EntityDiffCounts> = {
    category: { create: 0, update: 0, unchanged: 0 },
    product: { create: 0, update: 0, unchanged: 0 },
    sku: { create: 0, update: 0, unchanged: 0 },
    sku_uom: { create: 0, update: 0, unchanged: 0 },
    sku_uom_barcode: { create: 0, update: 0, unchanged: 0, deactivate: 0 },
    price_entry: { create: 0, update: 0, unchanged: 0 },
    item_outlet_availability: { create: 0, update: 0, unchanged: 0 },
  }

  const dbSnapshot = await loadImportSnapshot(
    actor,
    col,
    rowsByProduct,
    productCodes,
    skuCodes,
    barcodeKeys,
  )

  const { plannedNewCats, resolvedCatIdByRow } = resolveImportCategories(
    structural,
    summary,
    dbSnapshot,
    deps,
  )

  const {
    productsToWrite,
    attributesToCreate,
    attributeValuesToCreate,
    skusToWrite,
    skuAttributeLinksToCreate,
    skuUomsToWrite,
    barcodesToAdd,
    barcodesToRemove,
    barcodePrimaryOn,
    barcodePrimaryOff,
    barcodeRemovals,
    pricesToWrite,
    newProductIds,
    expectedNewProductCodes,
    expectedNewSkuCodes,
    autoCodeGroups,
    typeChanges,
    taxChangedProductIds,
    deactivatedSkus,
    categoryTaxMoveProductIds,
    barcodesToGenerate,
    barcodeSkippedSkuCount,
  } = planProductWrites({
    col,
    rowsByProduct,
    summary,
    dbSnapshot,
    resolvedCatIdByRow,
    deps,
    mode,
    generateBarcodes: options.generateBarcodes === true,
  })

  if (typeChanges.length > 0) {
    const blocked = await withTenantReadOnly(
      actor.tenantId,
      (tx) => findTypeChangeBlocks(tx, actor.tenantId, typeChanges),
      IMPORT_TX_OPTIONS,
    )
    for (const { change, block } of blocked) {
      col.push(change.rowNumber, 'type', 'TYPE_CHANGE_BLOCKED', importKeyForTypeChangeBlock(block.key))
    }
  }

  if (deactivatedSkus.length > 0) {
    const usages = await withTenantReadOnly(
      actor.tenantId,
      (tx) => listActiveIngredientUsages(tx, actor.tenantId, deactivatedSkus.map((d) => d.skuId)),
      IMPORT_TX_OPTIONS,
    )
    const usagesBySkuId = groupBy(usages, (u) => u.ingredientSkuId)
    for (const { rowNumber, skuId } of deactivatedSkus) {
      const labels = [...new Set((usagesBySkuId.get(skuId) ?? []).map((u) => u.label))]
      if (labels.length === 0) continue
      col.push(rowNumber, 'active', 'INGREDIENT_IN_USE', 'import.error.ingredientInUse', {
        count: String(labels.length),
        names: labels.slice(0, 5).join(', '),
      })
    }
  }

  if (mode === 'update') {
    rejectNewEntitiesInUpdateMode({
      col,
      rows: structural.rows,
      newCategoryIds: new Set(Array.from(plannedNewCats.values()).map((c) => c.id)),
      resolvedCatIdByRow,
      newProductCodes: new Set(expectedNewProductCodes.map((c) => c.toLowerCase())),
      newSkuCodes: new Set(expectedNewSkuCodes.map((c) => c.toLowerCase())),
    })
  }

  const hasDualTax = await withTenantReadOnly(
    actor.tenantId,
    async (tx) => {
      const dual = await tenantHasDualTaxOutlet(tx, actor.tenantId)
      // Added before the check so the commit re-checks them too (BR-TEN-017).
      if (dual) taxChangedProductIds.push(...categoryTaxMoveProductIds)
      if (taxChangedProductIds.length > 0 && col.totalErrors === 0) {
        await assertTenantNotInOperation(tx, actor.tenantId)
      }
      return dual
    },
    IMPORT_TX_OPTIONS,
  )
  if (hasDualTax) {
    const newRootIds = new Set(
      Array.from(plannedNewCats.values()).filter((c) => c.parentId === null).map((c) => c.id),
    )
    const planned = Array.from(plannedNewCats.values())
    for (const row of structural.rows) {
      const leafId = resolvedCatIdByRow.get(row.rowNumber)
      if (!leafId) continue
      const leaf = planned.find((c) => c.id === leafId)
      const rootId = leaf && leaf.parentId !== null ? leaf.parentId : leafId
      if (newRootIds.has(rootId)) {
        col.push(row.rowNumber, 'category', 'CATEGORY_TAX_REQUIRED', 'import.error.categoryTaxRequired', {
          category: row.categorySegments[0]!,
        })
      }
    }
  }

  if (col.totalErrors > 0) {
    return invalidImportReport({
      warnings: structural.warnings,
      col,
      summary,
      headers: structural.headers,
      rows: structural.rawRows,
      mode,
    })
  }

  const token = newIdFrom(deps)
  const plan: CatalogImportPlan = {
    kind: 'catalog',
    fileName,
    categoriesToWrite: Array.from(plannedNewCats.values()),
    productsToWrite,
    attributesToCreate,
    attributeValuesToCreate,
    skusToWrite,
    skuAttributeLinksToCreate,
    skuUomsToWrite,
    barcodesToAdd,
    barcodesToRemove,
    barcodePrimaryOn,
    barcodePrimaryOff,
    barcodeRemovals,
    barcodesToGenerate,
    pricesToWrite,
    newProductIds,
    activeOutletIds: dbSnapshot.activeOutletIds,
    expectedNewProductCodes,
    expectedNewSkuCodes,
    autoCodeGroups,
    typeChanges,
    taxChangedProductIds,
    deactivatedSkus,
    summary,
  }

  storeImportPlan({
    token,
    tenantId: actor.tenantId,
    userId: actor.appUserId,
    kind: 'catalog',
    plan,
    nowMs: Date.parse(nowIsoFrom(deps)),
  })

  return {
    valid: true,
    token,
    warnings: structural.warnings,
    errors: [],
    totalErrors: 0,
    summary,
    barcodeRemovals,
    ...(autoCodeGroups.length > 0 ? { autoCodeCount: autoCodeGroups.length } : {}),
    ...(options.generateBarcodes
      ? { generatedBarcodeCount: barcodesToGenerate.length, barcodeSkippedSkuCount }
      : {}),
  }
}

export async function commitCatalogImport(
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
  const consumed = consumeImportPlan<CatalogImportPlan>({
    token: tokenRes.data,
    tenantId: actor.tenantId,
    userId: actor.appUserId,
    kind: 'catalog',
    nowMs: Date.parse(nowIso),
  })

  const created = Object.fromEntries(
    Object.entries(consumed.summary).map(([k, v]) => [k, v.create]),
  )
  const updated = Object.fromEntries(
    Object.entries(consumed.summary).map(([k, v]) => [k, v.update]),
  )
  const unchanged = Object.fromEntries(
    Object.entries(consumed.summary).map(([k, v]) => [k, v.unchanged]),
  )

  const totalMutations =
    consumed.categoriesToWrite.length +
    consumed.productsToWrite.length +
    consumed.skusToWrite.length +
    consumed.skuUomsToWrite.length +
    consumed.barcodesToGenerate.length +
    consumed.barcodesToAdd.length +
    consumed.barcodesToRemove.length +
    consumed.barcodePrimaryOn.length +
    consumed.barcodePrimaryOff.length +
    consumed.pricesToWrite.length

  if (totalMutations === 0) {
    return { version: null, versionBumped: false, created, updated, unchanged }
  }

  const { version, autoCodes } = await withTenant(actor.tenantId, async (tx) => {
    if (consumed.taxChangedProductIds.length > 0) {
      await assertTenantNotInOperation(tx, actor.tenantId)
    }
    // Auto-coded products get their numbers here, inside the commit transaction (BR-CAT-049, BR-CAT-051).
    const explicitCodes = new Set(
      [...consumed.expectedNewProductCodes, ...consumed.expectedNewSkuCodes].map((c) => c.toLowerCase()),
    )
    const assignments = await assignAutoCodes(tx, actor.tenantId, consumed.autoCodeGroups, explicitCodes)
    const plan = applyAutoCodes(consumed, new Map(assignments.map((a) => [a.placeholder, a.code])))

    // Fast re-validation against concurrent changes between preview and commit
    const concurrentProds = await listProductsByCodes(tx, actor.tenantId, plan.expectedNewProductCodes)
    const concurrentSkus = await listSkusByCodes(tx, actor.tenantId, plan.expectedNewSkuCodes)
    const concurrentBarcodes = await listActiveBarcodesByKeys(
      tx,
      actor.tenantId,
      plan.barcodesToAdd.map((b) => b.barcodeKey),
    )

    if (concurrentProds.length > 0 || concurrentSkus.length > 0) {
      throw new AppError('VALIDATION_FAILED', 'admin.import.dataChanged')
    }
    if (concurrentBarcodes.length > 0) {
      throw new AppError(
        'VALIDATION_FAILED',
        'admin.import.dataChanged',
      )
    }
    // Lock the changing products first so a concurrent stock document cannot land between check and write.
    // In product id order, because a long list is locked in batches.
    const lockOrder = [...plan.typeChanges].sort((a, b) => (a.productId < b.productId ? -1 : 1))
    await getSkuProductTypes(
      tx,
      actor.tenantId,
      lockOrder.flatMap((c) => c.skuIds),
      { lock: 'update' },
    )
    const blocked = await findTypeChangeBlocks(tx, actor.tenantId, plan.typeChanges)
    if (blocked.length > 0) {
      throw new AppError('VALIDATION_FAILED', 'admin.import.dataChanged')
    }
    // A recipe or option may have started using a SKU since the preview.
    await assertSkusNotUsedAsIngredient(tx, actor.tenantId, plan.deactivatedSkus.map((d) => d.skuId))

    // Reserved before writeMaster: same lock order as the single "generate barcode" action.
    const generatedCodes = await reserveImportBarcodes(tx, actor.tenantId, {
      count: plan.barcodesToGenerate.length,
      reservedKeys: new Set(plan.barcodesToAdd.map((b) => b.barcodeKey)),
    })

    const { version: nextVersion } = await writeMaster(
      tx,
      { actorUserId: actor.appUserId },
      async (w) => {
        await assertImportBarcodeTargets(
          tx,
          actor.tenantId,
          plan.barcodesToGenerate.filter((t) => !t.isNewUnit).map((t) => t.skuUomId),
        )

        const rootCats = plan.categoriesToWrite.filter((c) => c.parentId === null)
        const childCats = plan.categoriesToWrite.filter((c) => c.parentId !== null)
        if (rootCats.length > 0) {
          await upsertCategoryBatch(
            tx,
            w,
            rootCats.map((c) => ({ ...c, nowIso })),
          )
        }
        if (childCats.length > 0) {
          await upsertCategoryBatch(
            tx,
            w,
            childCats.map((c) => ({ ...c, nowIso })),
          )
        }

        if (plan.productsToWrite.length > 0) {
          await upsertProductBatch(
            tx,
            w,
            plan.productsToWrite.map((p) => ({ ...p, nowIso })),
          )
        }

        if (plan.attributesToCreate.length > 0) {
          await insertProductAttributeBatch(
            tx,
            w.tenantId,
            w.actorUserId,
            plan.attributesToCreate.map((a) => ({ ...a, nowIso })),
          )
        }
        if (plan.attributeValuesToCreate.length > 0) {
          await insertAttributeValueBatch(
            tx,
            w.tenantId,
            w.actorUserId,
            plan.attributeValuesToCreate.map((v) => ({ ...v, nowIso })),
          )
        }

        if (plan.skusToWrite.length > 0) {
          await upsertSkuBatch(
            tx,
            w,
            plan.skusToWrite.map((s) => ({ ...s, nowIso })),
          )
        }

        if (plan.skuAttributeLinksToCreate.length > 0) {
          await insertSkuAttributeValueBatch(
            tx,
            w.tenantId,
            w.actorUserId,
            plan.skuAttributeLinksToCreate.map((l) => ({ ...l, nowIso })),
          )
        }

        if (plan.skuUomsToWrite.length > 0) {
          await upsertSkuUomBatch(
            tx,
            w,
            plan.skuUomsToWrite.map((u) => ({ ...u, nowIso })),
          )
        }

        // Barcode list replace (BR-CAT-035): remove, unset primary, set primary, insert.
        if (plan.barcodesToRemove.length > 0) {
          const removed = await tombstoneBarcodeRowsByIds(
            tx,
            w,
            plan.barcodesToRemove.map((b) => b.id),
            nowIso,
          )
          if (removed !== plan.barcodesToRemove.length) {
            throw new AppError('VALIDATION_FAILED', 'admin.import.dataChanged')
          }
        }
        if (plan.barcodePrimaryOff.length > 0) {
          await setBarcodePrimaryFlagsByIds(tx, w, plan.barcodePrimaryOff, false, nowIso)
        }
        if (plan.barcodePrimaryOn.length > 0) {
          await setBarcodePrimaryFlagsByIds(tx, w, plan.barcodePrimaryOn, true, nowIso)
        }
        if (plan.barcodesToAdd.length > 0) {
          await insertBarcodeRowsBatch(tx, w, plan.barcodesToAdd, nowIso)
        }
        if (generatedCodes.length > 0) {
          await insertBarcodeRowsBatch(
            tx,
            w,
            plan.barcodesToGenerate.map((t, i) =>
              generatedBarcodeRow(newIdFrom(deps), t.skuUomId, generatedCodes[i]!),
            ),
            nowIso,
          )
        }

        if (plan.pricesToWrite.length > 0) {
          await upsertPriceEntryBatch(
            tx,
            w,
            plan.pricesToWrite.map((p) => ({ ...p, nowIso })),
          )
        }

        if (plan.newProductIds.length > 0 && plan.activeOutletIds.length > 0) {
          await insertDefaultAvailabilityForProductsBatch(
            tx,
            w,
            plan.newProductIds,
            plan.activeOutletIds,
            nowIso,
          )
        }
      },
    )

    await appendAudit(
      tx,
      {
        action: 'catalog.changed',
        entityType: 'catalog_import',
        entityId: null,
        entityLabel: plan.fileName,
        channel: 'IMPORT',
        beforeData: null,
        afterData: {
          source: 'csv_import',
          fileName: plan.fileName,
          counts: plan.summary,
        },
        actorUserId: actor.appUserId,
        occurredAt: nowIso,
      },
      { newId: () => newIdFrom(deps), nowIso: () => nowIso },
    )

    log.info(
      {
        tenantId: actor.tenantId,
        userId: actor.appUserId,
        fn: 'commitCatalogImport',
        label: plan.fileName,
        rowCount: plan.productsToWrite.length + plan.skusToWrite.length,
      },
      'Committed bulk catalog CSV import',
    )

    return {
      version: nextVersion,
      autoCodes: assignments.map((a) => ({ name: a.name, code: a.code })),
    }
  }, IMPORT_TX_OPTIONS).catch((err: unknown) => {
    // A concurrent writer took a code between preview and commit; the whole import is rolled back.
    if (isPgUniqueViolation(err)) {
      throw new AppError('VALIDATION_FAILED', 'admin.import.dataChanged')
    }
    throw err
  })

  return {
    version,
    versionBumped: true,
    created,
    updated,
    unchanged,
    ...(autoCodes.length > 0 ? { autoCodes } : {}),
  }
}
