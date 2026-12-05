import '@tanstack/react-start/server-only'
import {
  appendAuditBatch,
  buildEntityChangeEntry,
  type AuditEntryInput,
} from '~/modules/audit/public'
import { writeMaster } from '~/modules/sync/public'
import { withTenant, withTenantReadOnly, type TenantTx } from '~/server/db'
import { AppError, isPgUniqueViolation } from '~/server/error-classify'
import { parseOrThrow } from '~/server/parse-or-throw'
import {
  convertToSingleSchema,
  convertToVariantsSchema,
  generateSkus,
  VariantLimitError,
  type ConvertToSingleBlockReason,
  type ConvertToSinglePreview,
  type ConvertToSingleResult,
  type ConvertToVariantsInput,
  type ConvertToVariantsResult,
} from '../shared'
import {
  auditDepsFrom,
  toProductAuditRow,
  toSkuAuditRow,
  toSkuAuditRows,
  toSkuUomAuditRows,
} from './audit-rows'
import { PRODUCT_AUDIT_SPEC, SKU_AUDIT_SPEC, SKU_UOM_AUDIT_SPEC } from './audit-specs'
import {
  newIdFrom,
  nowIsoFrom,
  requireCatalogPermission,
  type CatalogActor,
  type CatalogServiceDeps,
} from './auth'
import {
  listActiveOutletsWithCodes,
  listAvailabilityByProductIds,
  tombstoneAvailabilityRowsByIds,
  upsertAvailabilityBatch,
} from './availability.repo'
import { getSkuStockReaderPort } from './ports'
import { listActivePriceEntriesBySku, upsertPriceEntryBatch } from './price.repo'
import { findProductById, updateProductRow } from './product.repo'
import { listSkuUomsBySkuIds, upsertSkuUomBatch, type SkuUomRow } from './sku-uom.repo'
import {
  insertAttributeValueRow,
  insertProductAttributeRow,
  insertSkuAttributeValueBatch,
  insertSkuAttributeValueRow,
  listAttributeValuesByAttributes,
  listProductAttributes,
  listSkusByIds,
  listSkusByProduct,
  tombstoneAttributeValueRows,
  tombstoneProductAttributeRows,
  tombstoneSkuAttributeValuesForSkus,
  updateSkuRow,
  upsertSkuBatch,
  type SkuRow,
} from './variant.repo'

/**
 * Converts a single-SKU product into a multi-variant product in one master transaction (BR-CAT-028).
 * Keeps the existing SKU intact (id, code, stock, cost, prices, barcodes) under its mapped value.
 */
export async function convertToVariants(
  actor: CatalogActor,
  rawInput: ConvertToVariantsInput,
  deps?: CatalogServiceDeps,
): Promise<ConvertToVariantsResult> {
  requireCatalogPermission(actor)
  const parsed = parseOrThrow(convertToVariantsSchema, rawInput, 'Invalid conversion input')
  const nowIso = nowIsoFrom(deps)

  if (parsed.existingSkuValueIndexes.length !== parsed.attributes.length) {
    throw new AppError('VALIDATION_FAILED', 'admin.catalog.convertInvalidMapping')
  }
  for (let i = 0; i < parsed.attributes.length; i += 1) {
    if (parsed.existingSkuValueIndexes[i]! >= parsed.attributes[i]!.values.length) {
      throw new AppError('VALIDATION_FAILED', 'admin.catalog.convertInvalidMapping')
    }
  }

  const preparedAttrs = parsed.attributes.map((a, attrIdx) => ({
    id: newIdFrom(deps),
    name: a.name,
    sortOrder: attrIdx,
    values: a.values.map((value, valIdx) => ({
      id: newIdFrom(deps),
      value,
      sortOrder: valIdx,
    })),
  }))
  const existingCombo = preparedAttrs.map((a, i) => a.values[parsed.existingSkuValueIndexes[i]!]!)
  const existingLabel = existingCombo.map((v) => v.value).join(' / ')

  try {
    return await withTenant(actor.tenantId, async (tx) => {
      const prod = await findProductById(tx, actor.tenantId, parsed.productId)
      if (!prod) {
        throw new AppError('VALIDATION_FAILED', 'Product not found')
      }
      if (prod.hasVariants) {
        throw new AppError('VALIDATION_FAILED', 'admin.catalog.alreadyHasVariants')
      }

      const skus = await listSkusByProduct(tx, actor.tenantId, prod.id)
      if (skus.length !== 1) {
        throw new AppError('VALIDATION_FAILED', 'admin.catalog.convertNeedsSingleSku')
      }
      const oldSku = skus[0]!

      let toCreate: ReturnType<typeof generateSkus>['create']
      try {
        toCreate = generateSkus({
          productCode: prod.code,
          attributes: preparedAttrs.map((a) => ({
            name: a.name,
            values: a.values.map((v) => ({ id: v.id, value: v.value })),
          })),
          existing: [{ combo: existingCombo.map((v) => v.id), skuCode: oldSku.skuCode }],
        }).create
      } catch (err) {
        if (err instanceof VariantLimitError) {
          throw new AppError('VALIDATION_FAILED', err.message)
        }
        throw err
      }

      const oldUoms = (await listSkuUomsBySkuIds(tx, actor.tenantId, [oldSku.id])).filter(
        (u) => !u.isBase,
      )
      const oldPrices = await listActivePriceEntriesBySku(tx, actor.tenantId, oldSku.id)

      const beforeProduct = await toProductAuditRow(tx, actor.tenantId, prod, 1)
      const beforeSku = await toSkuAuditRow(tx, actor.tenantId, oldSku)

      const { version, result } = await writeMaster(
        tx,
        { actorUserId: actor.appUserId },
        async (w) => {
          const updatedProduct = await updateProductRow(tx, w, {
            id: prod.id,
            hasVariants: true,
            nowIso,
          })
          for (const a of preparedAttrs) {
            await insertProductAttributeRow(tx, w.tenantId, w.actorUserId, {
              id: a.id,
              productId: prod.id,
              name: a.name,
              sortOrder: a.sortOrder,
              nowIso,
            })
            for (const v of a.values) {
              await insertAttributeValueRow(tx, w.tenantId, w.actorUserId, {
                id: v.id,
                attributeId: a.id,
                value: v.value,
                sortOrder: v.sortOrder,
                nowIso,
              })
            }
          }

          // The existing SKU keeps id, code, stock, cost, prices and barcodes (BR-CAT-028).
          const updatedOldSku = await updateSkuRow(tx, w, {
            id: oldSku.id,
            variantLabel: existingLabel,
            isDefault: false,
            nowIso,
          })
          for (const v of existingCombo) {
            await insertSkuAttributeValueRow(tx, w.tenantId, w.actorUserId, {
              id: newIdFrom(deps),
              skuId: oldSku.id,
              attributeValueId: v.id,
              nowIso,
            })
          }

          const skuItems = toCreate.map((spec, idx) => ({
            id: newIdFrom(deps),
            productId: prod.id,
            skuCode: spec.skuCode,
            variantLabel: spec.variantLabel,
            isDefault: false,
            isActive: true,
            sortOrder: oldSku.sortOrder + 1 + idx,
            nowIso,
          }))
          await upsertSkuBatch(tx, w, skuItems)
          await insertSkuAttributeValueBatch(
            tx,
            w.tenantId,
            w.actorUserId,
            toCreate.flatMap((spec, idx) =>
              spec.valueIds.map((valId) => ({
                id: newIdFrom(deps),
                skuId: skuItems[idx]!.id,
                attributeValueId: valId,
                nowIso,
              })),
            ),
          )
          // Derived units and prices are copied; barcodes are not (BR-CAT-028).
          await upsertSkuUomBatch(
            tx,
            w,
            skuItems.flatMap((s) => [
              {
                id: newIdFrom(deps),
                skuId: s.id,
                uomId: prod.baseUomId,
                conversionFactor: '1',
                isBase: true,
                nowIso,
              },
              ...oldUoms.map((u) => ({
                id: newIdFrom(deps),
                skuId: s.id,
                uomId: u.uomId,
                conversionFactor: u.conversionFactor,
                isBase: false,
                nowIso,
              })),
            ]),
          )
          const priceItems = skuItems.flatMap((s) =>
            oldPrices.map((p) => ({
              id: newIdFrom(deps),
              skuId: s.id,
              uomId: p.uomId,
              outletId: p.outletId,
              price: p.price,
              currency: p.currency,
              nowIso,
            })),
          )
          await upsertPriceEntryBatch(tx, w, priceItems)

          // Read the new rows back in creation order for the audit entries (base unit first per SKU).
          const newSkuIds = skuItems.map((s) => s.id)
          const newSkuById = new Map(
            (await listSkusByIds(tx, w.tenantId, newSkuIds)).map((s) => [s.id, s] as const),
          )
          const createdSkus: SkuRow[] = newSkuIds.flatMap((id) => newSkuById.get(id) ?? [])
          const newUoms = await listSkuUomsBySkuIds(tx, w.tenantId, newSkuIds)
          const createdUoms: SkuUomRow[] = newSkuIds.flatMap((skuId) => {
            const rows = newUoms.filter((u) => u.skuId === skuId)
            return [...rows.filter((u) => u.isBase), ...rows.filter((u) => !u.isBase)]
          })
          return {
            updatedProduct,
            updatedOldSku,
            createdSkus,
            createdUoms,
            copiedPrices: priceItems.length,
          }
        },
      )

      const batchId = newIdFrom(deps)
      const totalSkus = 1 + result.createdSkus.length
      const maybeEntries: Array<AuditEntryInput | null> = [
        result.updatedProduct
          ? buildEntityChangeEntry(PRODUCT_AUDIT_SPEC, {
              verb: 'updated',
              before: beforeProduct,
              after: await toProductAuditRow(tx, actor.tenantId, result.updatedProduct, totalSkus),
              actorUserId: actor.appUserId,
              occurredAt: nowIso,
              batchId,
            })
          : null,
        result.updatedOldSku
          ? buildEntityChangeEntry(SKU_AUDIT_SPEC, {
              verb: 'updated',
              before: beforeSku,
              after: await toSkuAuditRow(tx, actor.tenantId, result.updatedOldSku),
              actorUserId: actor.appUserId,
              occurredAt: nowIso,
              batchId,
            })
          : null,
        ...(await toSkuAuditRows(tx, actor.tenantId, result.createdSkus)).map((after) =>
          buildEntityChangeEntry(SKU_AUDIT_SPEC, {
            verb: 'created',
            before: null,
            after,
            actorUserId: actor.appUserId,
            occurredAt: nowIso,
            batchId,
          }),
        ),
        ...(await toSkuUomAuditRows(tx, actor.tenantId, result.createdUoms)).map((after) =>
          buildEntityChangeEntry(SKU_UOM_AUDIT_SPEC, {
            verb: 'created',
            before: null,
            after,
            actorUserId: actor.appUserId,
            occurredAt: nowIso,
            batchId,
          }),
        ),
      ]
      if (result.copiedPrices > 0) {
        maybeEntries.push({
          action: 'price.changed',
          entityType: 'price_entry',
          entityId: prod.id,
          outletId: null,
          beforeData: null,
          afterData: { batch: true, source: 'variant_conversion', totalCount: result.copiedPrices },
          actorUserId: actor.appUserId,
          occurredAt: nowIso,
          batchId,
          entityLabel: prod.code,
          rootEntityType: 'product',
          rootEntityId: prod.id,
        })
      }
      const entries = maybeEntries.filter((e): e is AuditEntryInput => e !== null)
      if (entries.length > 0) {
        await appendAuditBatch(tx, entries, auditDepsFrom(deps, nowIso))
      }

      return { createdSkuIds: result.createdSkus.map((s) => s.id), version }
    })
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new AppError('VALIDATION_FAILED', 'admin.catalog.skuCodeTaken')
    }
    throw err
  }
}

const SINGLE_BLOCK_ERROR_KEY: Record<ConvertToSingleBlockReason, string> = {
  NOT_VARIANT: 'admin.catalog.notVariantProduct',
  ACTIVE_SKU_COUNT: 'admin.catalog.convertNeedsOneActiveSkuShort',
  SKU_CODE_TOO_LONG: 'admin.catalog.convertSkuCodeTooLong',
}

async function loadConvertToSingleState(tx: TenantTx, tenantId: string, productId: string) {
  const prod = await findProductById(tx, tenantId, productId)
  if (!prod) {
    throw new AppError('VALIDATION_FAILED', 'Product not found')
  }
  const skus = await listSkusByProduct(tx, tenantId, prod.id)
  const active = skus.filter((s) => s.isActive)
  let blockReason: ConvertToSingleBlockReason | null = null
  if (!prod.hasVariants) blockReason = 'NOT_VARIANT'
  else if (active.length !== 1) blockReason = 'ACTIVE_SKU_COUNT'
  else if (active[0]!.skuCode.length > 30) blockReason = 'SKU_CODE_TOO_LONG'
  const availability = await listAvailabilityByProductIds(tx, tenantId, [prod.id])
  return { prod, skus, active, blockReason, availability }
}

/** Previews turning a variant product back into a single-SKU product (BR-CAT-029). */
export async function previewConvertToSingle(
  actor: CatalogActor,
  rawInput: { productId: string },
): Promise<ConvertToSinglePreview> {
  requireCatalogPermission(actor)
  const parsed = parseOrThrow(convertToSingleSchema, rawInput, 'Invalid conversion input')

  return withTenantReadOnly(actor.tenantId, async (tx) => {
    const state = await loadConvertToSingleState(tx, actor.tenantId, parsed.productId)
    const remaining = state.active.length === 1 ? state.active[0]! : null
    const foldedOverrideCount = remaining
      ? state.availability.filter((row) => !row.deletedAt && row.skuId === remaining.id).length
      : 0

    const inactiveSkus = state.skus.filter((s) => !s.isActive)
    let stockWarnings: ConvertToSinglePreview['stockWarnings'] = []
    if (inactiveSkus.length > 0) {
      const stockRows = await getSkuStockReaderPort().listNonZeroStock(
        tx,
        actor.tenantId,
        inactiveSkus.map((s) => s.id),
      )
      if (stockRows.length > 0) {
        const outlets = await listActiveOutletsWithCodes(tx, actor.tenantId)
        const outletCodeById = new Map(outlets.map((o) => [o.id, o.code] as const))
        const skuById = new Map(inactiveSkus.map((s) => [s.id, s] as const))
        stockWarnings = stockRows.map((row) => ({
          skuCode: skuById.get(row.skuId)?.skuCode ?? row.skuId,
          outletCode: outletCodeById.get(row.outletId) ?? row.outletId,
          qty: row.qty,
        }))
      }
    }

    const canConvert = state.blockReason === null && remaining !== null
    return {
      canConvert,
      blockReason: state.blockReason,
      activeSkuCount: state.active.length,
      remainingSku: remaining
        ? { id: remaining.id, skuCode: remaining.skuCode, variantLabel: remaining.variantLabel }
        : null,
      newProductCode: canConvert ? remaining.skuCode : null,
      foldedOverrideCount,
      stockWarnings,
    }
  })
}

/**
 * Converts a multi-variant product with exactly 1 active SKU into a single-SKU product (BR-CAT-029).
 * Folds SKU availability overrides into product-level rows and archives attributes without deleting inactive SKUs.
 */
export async function convertToSingle(
  actor: CatalogActor,
  rawInput: { productId: string },
  deps?: CatalogServiceDeps,
): Promise<ConvertToSingleResult> {
  requireCatalogPermission(actor)
  const parsed = parseOrThrow(convertToSingleSchema, rawInput, 'Invalid conversion input')
  const nowIso = nowIsoFrom(deps)

  try {
    return await withTenant(actor.tenantId, async (tx) => {
      const state = await loadConvertToSingleState(tx, actor.tenantId, parsed.productId)
      if (state.blockReason !== null) {
        throw new AppError('VALIDATION_FAILED', SINGLE_BLOCK_ERROR_KEY[state.blockReason])
      }
      const { prod } = state
      const remaining = state.active[0]!
      const attrs = await listProductAttributes(tx, actor.tenantId, prod.id)
      const values = await listAttributeValuesByAttributes(
        tx,
        actor.tenantId,
        attrs.map((a) => a.id),
      )
      const beforeProduct = await toProductAuditRow(tx, actor.tenantId, prod, state.skus.length)
      const beforeSku = await toSkuAuditRow(tx, actor.tenantId, remaining)

      const { version, result } = await writeMaster(
        tx,
        { actorUserId: actor.appUserId },
        async (w) => {
          const updatedProduct = await updateProductRow(tx, w, {
            id: prod.id,
            hasVariants: false,
            // Non-variant: product code = SKU code (BR-CAT-023).
            ...(remaining.skuCode !== prod.code ? { code: remaining.skuCode } : {}),
            nowIso,
          })
          const updatedSku = await updateSkuRow(tx, w, {
            id: remaining.id,
            variantLabel: null,
            isDefault: true,
            nowIso,
          })
          await tombstoneSkuAttributeValuesForSkus(
            tx,
            w.tenantId,
            w.actorUserId,
            state.skus.map((s) => s.id),
            nowIso,
          )
          await tombstoneAttributeValueRows(
            tx,
            w.tenantId,
            w.actorUserId,
            values.map((v) => v.id),
            nowIso,
          )
          await tombstoneProductAttributeRows(
            tx,
            w.tenantId,
            w.actorUserId,
            attrs.map((a) => a.id),
            nowIso,
          )

          // Fold the remaining SKU's overrides into product-level rows, then drop every SKU override (BR-CAT-029).
          const skuOverrides = state.availability.filter((row) => !row.deletedAt && row.skuId !== null)
          const foldItems = skuOverrides
            .filter((row) => row.skuId === remaining.id)
            .map((row) => ({
              id: newIdFrom(deps),
              outletId: row.outletId,
              productId: prod.id,
              skuId: null,
              status: row.status,
              nowIso,
            }))
          await upsertAvailabilityBatch(tx, w, foldItems)
          await tombstoneAvailabilityRowsByIds(
            tx,
            w,
            skuOverrides.map((row) => row.id),
            nowIso,
          )
          return {
            updatedProduct,
            updatedSku,
            folded: foldItems.length,
            removed: skuOverrides.length,
          }
        },
      )

      const batchId = newIdFrom(deps)
      const maybeEntries: Array<AuditEntryInput | null> = [
        result.updatedProduct
          ? buildEntityChangeEntry(PRODUCT_AUDIT_SPEC, {
              verb: 'updated',
              before: beforeProduct,
              after: await toProductAuditRow(tx, actor.tenantId, result.updatedProduct, state.skus.length),
              actorUserId: actor.appUserId,
              occurredAt: nowIso,
              batchId,
            })
          : null,
        result.updatedSku
          ? buildEntityChangeEntry(SKU_AUDIT_SPEC, {
              verb: 'updated',
              before: beforeSku,
              after: await toSkuAuditRow(tx, actor.tenantId, result.updatedSku),
              actorUserId: actor.appUserId,
              occurredAt: nowIso,
              batchId,
            })
          : null,
      ]
      if (result.removed > 0) {
        maybeEntries.push({
          action: 'availability.changed',
          entityType: 'item_outlet_availability',
          entityId: prod.id,
          outletId: null,
          beforeData: null,
          afterData: {
            batch: true,
            source: 'variant_conversion',
            folded: result.folded,
            removedOverrides: result.removed,
          },
          actorUserId: actor.appUserId,
          occurredAt: nowIso,
          batchId,
          entityLabel: prod.name,
          rootEntityType: 'product',
          rootEntityId: prod.id,
        })
      }
      const entries = maybeEntries.filter((e): e is AuditEntryInput => e !== null)
      if (entries.length > 0) {
        await appendAuditBatch(tx, entries, auditDepsFrom(deps, nowIso))
      }

      return { version }
    })
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new AppError('VALIDATION_FAILED', 'admin.catalog.productCodeTaken')
    }
    throw err
  }
}
