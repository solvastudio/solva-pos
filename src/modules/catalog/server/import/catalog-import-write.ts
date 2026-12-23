import '@tanstack/react-start/server-only'
import type { MasterWriter } from '~/modules/sync/public'
import type { TenantTx } from '~/server/db'
import { AppError } from '~/server/error-classify'
import { newIdFrom, type CatalogActor, type CatalogServiceDeps } from '../auth'
import { insertDefaultAvailabilityForProductsBatch } from '../availability.repo'
import { getSkuProductTypes } from '../catalog-read.repo'
import { upsertCategoryBatch } from '../category.repo'
import { assertSkusNotUsedAsIngredient } from '../ingredient-guard'
import { upsertPriceEntryBatch } from '../price.repo'
import { findTypeChangeBlocks } from '../product-type-change.service'
import { listProductsByCodes, upsertProductBatch } from '../product.repo'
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
import type { CatalogImportPlan } from './catalog-import-plan'
import { generatedBarcodeRow } from './generate-barcodes'

/** Fails the commit when something the preview relied on has changed since. Takes row locks. */
export async function assertImportPlanStillValid(
  tx: TenantTx,
  actor: CatalogActor,
  plan: CatalogImportPlan,
): Promise<void> {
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
}

/** Writes every row of the plan, parents before children. */
export async function writeCatalogImportPlan(
  tx: TenantTx,
  w: MasterWriter,
  plan: CatalogImportPlan,
  generatedCodes: readonly string[],
  nowIso: string,
  deps: CatalogServiceDeps | undefined,
): Promise<void> {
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
}
