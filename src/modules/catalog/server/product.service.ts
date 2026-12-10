import '@tanstack/react-start/server-only'
import { z } from 'zod'
import {
  appendAudit,
  appendAuditBatch,
  buildEntityChangeEntry,
  type AuditEntryInput,
} from '~/modules/audit/public'
import { assertTenantAllowsFnb } from '~/modules/identity/public'
import { writeMaster } from '~/modules/sync/public'
import { withTenant, withTenantReadOnly } from '~/server/db'
import { AppError, isPgUniqueViolation, uniqueViolationConstraint } from '~/server/error-classify'
import { parseOrThrow } from '~/server/parse-or-throw'
import { createLogger } from '~/server/log'
import { auditDepsFrom, toProductAuditRow, toSkuAuditRows, toSkuUomBarcodeAuditRow } from './audit-rows'
import { PRODUCT_AUDIT_SPEC, SKU_AUDIT_SPEC, SKU_UOM_BARCODE_AUDIT_SPEC } from './audit-specs'
import { barcodeKey } from '../domain/barcode'
import {
  createProductSchema,
  generateSkus,
  PRODUCT_CODE_SUGGESTION_WINDOW,
  parseAutoProductCode,
  planSkuPrefixRename,
  previewProductCodeChangeSchema,
  updateProductSchema,
  VariantLimitError,
  type CreateProductInput,
  type ProductCodeChangePreview,
  type ProductType,
  type UpdateProductInput,
  type VariantAttributeInput,
} from '../shared'
import {
  newIdFrom,
  nowIsoFrom,
  requireCatalogPermission,
  requireCatalogView,
  type CatalogActor,
  type CatalogServiceDeps,
} from './auth'
import {
  listActiveOutletIds,
  listAvailabilityByProductIds,
  tombstoneAvailabilityForProduct,
  upsertAvailabilityBatch,
  type AvailabilityRow,
} from './availability.repo'
import { getSkuProductTypes } from './catalog-read.repo'
import { findCategoryById } from './category.repo'
import { getHasTransactionsPort } from './ports'
import { getProductCodeSequence, raiseProductCodeSequence } from './product-code-sequence.repo'
import { findTypeChangeBlock } from './product-type-change.service'
import { tombstonePriceEntriesForSkus } from './price.repo'
import {
  findProductById,
  insertProductRow,
  listProducts as listProductRows,
  tombstoneProductRow,
  updateProductRow,
  type ProductRow,
} from './product.repo'
import {
  findBarcodeHolderByKey,
  insertBarcodeRow,
  tombstoneBarcodesBySkuUomIds,
  type SkuUomBarcodeRow,
} from './sku-uom-barcode.repo'
import {
  hasNonBaseActiveSkuUomForProductAndUom,
  listSkuUomsBySkuIds,
  tombstoneSkuUomsBySkus,
  updateBaseSkuUomForProduct,
  upsertSkuUomBatch,
} from './sku-uom.repo'
import { findUomById } from './uom.repo'
import {
  insertAttributeValueBatch,
  insertProductAttributeBatch,
  insertSkuAttributeValueBatch,
  listAttributeValuesByAttributes,
  listProductAttributes,
  listSkusByProduct,
  tombstoneAttributeValueRows,
  tombstoneProductAttributeRows,
  tombstoneSkuAttributeValuesForSkus,
  tombstoneSkuRows,
  updateSkuCodesAndLabels,
  upsertSkuBatch,
  type AttributeValueRow,
  type ProductAttributeRow,
  type SkuRow,
} from './variant.repo'

const log = createLogger('catalog.product')
const uuidSchema = z.string().uuid()

export interface CreateProductResult {
  product: ProductRow
  skus: SkuRow[]
  attributes: Array<{ attribute: ProductAttributeRow; values: AttributeValueRow[] }>
  availability: AvailabilityRow[]
  version: number
}

/** Maps a code collision to the right message (BR-CAT-024). */
function codeTakenKey(err: unknown): string {
  return uniqueViolationConstraint(err) === 'uq_sku__tenant_code'
    ? 'admin.catalog.skuCodeTaken'
    : 'admin.catalog.productCodeTaken'
}

export async function previewProductCodeChange(
  actor: CatalogActor,
  rawInput: unknown,
): Promise<ProductCodeChangePreview> {
  requireCatalogPermission(actor)
  const parsed = parseOrThrow(previewProductCodeChangeSchema, rawInput, 'Invalid code change input')
  return withTenantReadOnly(actor.tenantId, async (tx) => {
    const existing = await findProductById(tx, actor.tenantId, parsed.productId)
    if (!existing) {
      throw new AppError('VALIDATION_FAILED', 'Product not found')
    }
    const skus = await listSkusByProduct(tx, actor.tenantId, existing.id)
    if (!existing.hasVariants) {
      const def = skus.find((s) => s.isDefault) ?? skus[0]
      const rename =
        def && def.skuCode !== parsed.newCode
          ? [{ id: def.id, from: def.skuCode, to: parsed.newCode }]
          : []
      return { hasVariants: false, plan: { rename, skipped: [] } }
    }
    return {
      hasVariants: true,
      plan: planSkuPrefixRename(
        existing.code,
        parsed.newCode,
        skus.map((s) => ({ id: s.id, skuCode: s.skuCode })),
      ),
    }
  })
}

export async function listProducts(actor: CatalogActor): Promise<ProductRow[]> {
  requireCatalogView(actor)
  return withTenantReadOnly(actor.tenantId, (tx) => listProductRows(tx, actor.tenantId))
}

export async function getProductById(actor: CatalogActor, rawId: string): Promise<ProductRow | null> {
  requireCatalogView(actor)
  const idRes = uuidSchema.safeParse(rawId)
  if (!idRes.success) {
    throw new AppError('VALIDATION_FAILED', 'Invalid product id')
  }
  return withTenantReadOnly(actor.tenantId, (tx) => findProductById(tx, actor.tenantId, idRes.data))
}

export async function createProduct(
  actor: CatalogActor,
  rawInput: CreateProductInput,
  deps?: CatalogServiceDeps,
): Promise<CreateProductResult> {
  requireCatalogPermission(actor)
  const parsed = parseOrThrow(createProductSchema, rawInput, 'Invalid product input')
  const nowIso = nowIsoFrom(deps)
  const productId = newIdFrom(deps)
  const cleanBarcode = parsed.barcode?.trim() || null

  if (parsed.hasVariants) {
    if (!parsed.attributes || parsed.attributes.length === 0) {
      throw new AppError(
        'VALIDATION_FAILED',
        'Multi-variant product requires at least one attribute',
      )
    }
    if (cleanBarcode !== null) {
      throw new AppError(
        'VALIDATION_FAILED',
        'Barcode can only be set directly on a single-variant product',
      )
    }
  } else if (parsed.attributes && parsed.attributes.length > 0) {
    throw new AppError(
      'VALIDATION_FAILED',
      'Single-variant product cannot define variant attributes',
    )
  }

  // Pre-build attributes and SKUs outside tx (validates max 3 attributes, max 100 SKUs, no duplicates).
  const preparedAttributes = (parsed.attributes ?? []).map((attr, attrIdx) => ({
    id: newIdFrom(deps),
    name: attr.name,
    sortOrder: attrIdx,
    values: attr.values.map((val, valIdx) => ({
      id: newIdFrom(deps),
      value: val,
      sortOrder: valIdx,
    })),
  }))

  let generatedSkus: ReturnType<typeof generateSkus>['create'] = []
  if (parsed.hasVariants) {
    const domainAttrs: VariantAttributeInput[] = preparedAttributes.map((a) => ({
      name: a.name,
      values: a.values.map((v) => ({ id: v.id, value: v.value })),
    }))
    try {
      generatedSkus = generateSkus({
        productCode: parsed.code,
        attributes: domainAttrs,
        existing: [],
      }).create
    } catch (err) {
      if (err instanceof VariantLimitError) {
        throw new AppError('VALIDATION_FAILED', err.message)
      }
      throw err
    }
  }

  const excludeOutletSet = new Set(parsed.excludeOutletIds ?? [])

  try {
    if (parsed.productType === 'MENU_FNB' && parsed.isSellable === false) {
      throw new AppError('VALIDATION_FAILED', 'admin.catalog.sellableRetailOnly')
    }
    return await withTenant(actor.tenantId, async (tx) => {
      if (parsed.productType === 'MENU_FNB') {
        await assertTenantAllowsFnb(tx, actor.tenantId)
      }
      const cat = await findCategoryById(tx, actor.tenantId, parsed.categoryId)
      if (!cat) {
        throw new AppError('VALIDATION_FAILED', 'Category not found')
      }
      const baseUom = await findUomById(tx, actor.tenantId, parsed.baseUomId)
      if (!baseUom) {
        throw new AppError('VALIDATION_FAILED', 'Base UOM not found')
      }
      if (!parsed.hasVariants && cleanBarcode !== null) {
        const holder = await findBarcodeHolderByKey(tx, actor.tenantId, barcodeKey(cleanBarcode))
        if (holder) {
          const holderLabel = holder.variantLabel
            ? `${holder.productName} — ${holder.variantLabel}`
            : holder.productName
          throw new AppError('VALIDATION_FAILED', 'admin.catalog.barcodeTakenBy', {
            params: { product: holderLabel },
          })
        }
      }

      const activeOutlets = await listActiveOutletIds(tx, actor.tenantId)
      const activeOutletSet = new Set(activeOutlets)
      for (const exId of excludeOutletSet) {
        if (!activeOutletSet.has(exId)) {
          throw new AppError('VALIDATION_FAILED', `Outlet not found: ${exId}`)
        }
      }

      let createdBarcode: SkuUomBarcodeRow | null = null
      const { version, result } = await writeMaster(tx, { actorUserId: actor.appUserId }, async (w) => {
        const createdProduct = await insertProductRow(tx, w, {
          id: productId,
          categoryId: parsed.categoryId,
          code: parsed.code,
          name: parsed.name,
          productType: parsed.productType,
          hasVariants: parsed.hasVariants,
          baseUomId: parsed.baseUomId,
          trackStock: parsed.trackStock,
          taxable: parsed.taxable,
          isActive: parsed.isActive,
          isOpenPrice: parsed.isOpenPrice,
          isSellable: parsed.isSellable ?? true,
          sortOrder: parsed.sortOrder,
          nowIso,
        })
        // Saving a still-generated code raises the counter in the same transaction; a rollback leaves it untouched.
        if (parsed.codeSource === 'auto') {
          const auto = parseAutoProductCode(parsed.code)
          // The flag comes from the client: a number far above the counter is ignored, not trusted.
          if (
            auto &&
            auto.n <=
              (await getProductCodeSequence(tx, actor.tenantId, auto.prefix)) +
                PRODUCT_CODE_SUGGESTION_WINDOW
          ) {
            await raiseProductCodeSequence(tx, actor.tenantId, auto.prefix, auto.n)
          }
        }

        let defaultBaseSkuUomId: string | null = null
        const skuItems: Parameters<typeof upsertSkuBatch>[2][number][] = []
        const skuUomItems: Parameters<typeof upsertSkuUomBatch>[2][number][] = []
        const attrItems: Parameters<typeof insertProductAttributeBatch>[3][number][] = []
        const attrValueItems: Parameters<typeof insertAttributeValueBatch>[3][number][] = []
        const skuAttrItems: Parameters<typeof insertSkuAttributeValueBatch>[3][number][] = []

        if (!parsed.hasVariants) {
          const defaultSkuId = newIdFrom(deps)
          defaultBaseSkuUomId = newIdFrom(deps)
          skuItems.push({
            id: defaultSkuId,
            productId,
            skuCode: parsed.code,
            variantLabel: null,
            isDefault: true,
            isActive: true,
            sortOrder: 0,
            nowIso,
          })
          skuUomItems.push({
            id: defaultBaseSkuUomId,
            skuId: defaultSkuId,
            uomId: parsed.baseUomId,
            conversionFactor: '1',
            isBase: true,
            nowIso,
          })
        } else {
          for (const attr of preparedAttributes) {
            attrItems.push({
              id: attr.id,
              productId,
              name: attr.name,
              sortOrder: attr.sortOrder,
              nowIso,
            })
            for (const val of attr.values) {
              attrValueItems.push({
                id: val.id,
                attributeId: attr.id,
                value: val.value,
                sortOrder: val.sortOrder,
                nowIso,
              })
            }
          }
          generatedSkus.forEach((spec, idx) => {
            const skuId = newIdFrom(deps)
            skuItems.push({
              id: skuId,
              productId,
              skuCode: spec.skuCode,
              variantLabel: spec.variantLabel,
              isDefault: false,
              isActive: true,
              sortOrder: idx,
              nowIso,
            })
            for (const valId of spec.valueIds) {
              skuAttrItems.push({ id: newIdFrom(deps), skuId, attributeValueId: valId, nowIso })
            }
            skuUomItems.push({
              id: newIdFrom(deps),
              skuId,
              uomId: parsed.baseUomId,
              conversionFactor: '1',
              isBase: true,
              nowIso,
            })
          })
        }

        await insertProductAttributeBatch(tx, w.tenantId, w.actorUserId, attrItems)
        await insertAttributeValueBatch(tx, w.tenantId, w.actorUserId, attrValueItems)
        await upsertSkuBatch(tx, w, skuItems)
        await insertSkuAttributeValueBatch(tx, w.tenantId, w.actorUserId, skuAttrItems)
        await upsertSkuUomBatch(tx, w, skuUomItems)
        if (!parsed.hasVariants && cleanBarcode !== null && defaultBaseSkuUomId !== null) {
          createdBarcode = await insertBarcodeRow(tx, w, {
            id: newIdFrom(deps),
            skuUomId: defaultBaseSkuUomId,
            barcode: cleanBarcode,
            barcodeKey: barcodeKey(cleanBarcode),
            isPrimary: true,
            sortOrder: 0,
            nowIso,
          })
        }
        await upsertAvailabilityBatch(
          tx,
          w,
          activeOutlets.map((outletId) => ({
            id: newIdFrom(deps),
            outletId,
            productId,
            skuId: null,
            status: excludeOutletSet.has(outletId) ? ('UNAVAILABLE' as const) : ('AVAILABLE' as const),
            nowIso,
          })),
        )

        // Read back so the result carries the stored rows, in their canonical order.
        const createdSkus: SkuRow[] = await listSkusByProduct(tx, actor.tenantId, productId)
        const attributeRows = await listProductAttributes(tx, actor.tenantId, productId)
        const valueRows = await listAttributeValuesByAttributes(
          tx,
          actor.tenantId,
          attributeRows.map((a) => a.id),
        )
        const createdAttrs: Array<{ attribute: ProductAttributeRow; values: AttributeValueRow[] }> =
          attributeRows.map((attribute) => ({
            attribute,
            values: valueRows.filter((v) => v.attributeId === attribute.id),
          }))
        const outletRank = new Map(activeOutlets.map((id, i) => [id, i] as const))
        const availability: AvailabilityRow[] = (
          await listAvailabilityByProductIds(tx, actor.tenantId, [productId])
        ).sort((a, b) => (outletRank.get(a.outletId) ?? 0) - (outletRank.get(b.outletId) ?? 0))

        return {
          product: createdProduct,
          skus: createdSkus,
          attributes: createdAttrs,
          availability,
        }
      })

      log.info(
        {
          tenantId: actor.tenantId,
          userId: actor.appUserId,
          fn: 'createProduct',
          label: `${productId}:${parsed.code}`,
          rowCount: result.skus.length,
        },
        'Created product',
      )

      const createdEntry = buildEntityChangeEntry(PRODUCT_AUDIT_SPEC, {
        verb: 'created',
        before: null,
        after: await toProductAuditRow(tx, actor.tenantId, result.product, result.skus.length),
        actorUserId: actor.appUserId,
        occurredAt: nowIso,
      })
      if (createdEntry) {
        await appendAudit(tx, createdEntry, auditDepsFrom(deps, nowIso))
      }

      if (createdBarcode) {
        const barcodeEntry = buildEntityChangeEntry(SKU_UOM_BARCODE_AUDIT_SPEC, {
          verb: 'created',
          before: null,
          after: await toSkuUomBarcodeAuditRow(tx, actor.tenantId, createdBarcode),
          actorUserId: actor.appUserId,
          occurredAt: nowIso,
        })
        if (barcodeEntry) {
          await appendAudit(tx, barcodeEntry, auditDepsFrom(deps, nowIso))
        }
      }

      await appendAuditBatch(
        tx,
        result.availability
          .filter((availRow) => availRow.status === 'UNAVAILABLE')
          .map(
            (availRow): AuditEntryInput => ({
              action: 'availability.changed',
              entityType: 'item_outlet_availability',
              entityId: availRow.id,
              outletId: availRow.outletId,
              beforeData: null,
              afterData: {
                productId,
                skuId: null,
                status: 'UNAVAILABLE',
              },
              actorUserId: actor.appUserId,
              occurredAt: nowIso,
              entityLabel: result.product.name,
              rootEntityType: 'product',
              rootEntityId: productId,
            }),
          ),
        { newId: () => newIdFrom(deps), nowIso: () => nowIso },
      )

      return { ...result, version }
    })
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new AppError('VALIDATION_FAILED', codeTakenKey(err))
    }
    throw err
  }
}

export async function updateProduct(
  actor: CatalogActor,
  rawInput: UpdateProductInput,
  deps?: CatalogServiceDeps,
): Promise<ProductRow> {
  requireCatalogPermission(actor)
  const parsed = parseOrThrow(updateProductSchema, rawInput, 'Invalid product input')
  const nowIso = nowIsoFrom(deps)

  try {
    if (parsed.productType === 'MENU_FNB' && parsed.isSellable === false) {
      throw new AppError('VALIDATION_FAILED', 'admin.catalog.sellableRetailOnly')
    }
    return await withTenant(actor.tenantId, async (tx) => {
      const existing = await findProductById(tx, actor.tenantId, parsed.id)
      if (!existing) {
        throw new AppError('VALIDATION_FAILED', 'Product not found')
      }

      if (parsed.categoryId !== undefined) {
        const cat = await findCategoryById(tx, actor.tenantId, parsed.categoryId)
        if (!cat) {
          throw new AppError('VALIDATION_FAILED', 'Category not found')
        }
      }

      const baseUomChanged =
        parsed.baseUomId !== undefined && parsed.baseUomId !== existing.baseUomId
      if (baseUomChanged && parsed.baseUomId !== undefined) {
        const hasTx = await getHasTransactionsPort().hasTransactions(existing.id, tx)
        if (hasTx) {
          throw new AppError('VALIDATION_FAILED', 'admin.catalog.baseUomImmutableWithTransactions')
        }
        const uom = await findUomById(tx, actor.tenantId, parsed.baseUomId)
        if (!uom) {
          throw new AppError('VALIDATION_FAILED', 'Base UOM not found')
        }
        const hasNonBase = await hasNonBaseActiveSkuUomForProductAndUom(
          tx,
          actor.tenantId,
          existing.id,
          parsed.baseUomId,
        )
        if (hasNonBase) {
          throw new AppError('VALIDATION_FAILED', 'admin.catalog.uomAlreadyAttached')
        }
      }

      const codeChanged = parsed.code !== undefined && parsed.code !== existing.code
      const productSkus = codeChanged ? await listSkusByProduct(tx, actor.tenantId, existing.id) : []
      let skuRenames: Array<{ id: string; to: string }> = []
      if (codeChanged && parsed.code !== undefined) {
        if (!existing.hasVariants) {
          // Non-variant: the single "Kode" field is also the default SKU code (BR-CAT-023).
          // Inactive SKUs left by a variant -> single conversion keep their own codes.
          const def = productSkus.find((s) => s.isDefault) ?? productSkus[0]
          skuRenames = def && def.skuCode !== parsed.code ? [{ id: def.id, to: parsed.code }] : []
        } else if (parsed.renameSkuPrefix === true) {
          skuRenames = planSkuPrefixRename(
            existing.code,
            parsed.code,
            productSkus.map((s) => ({ id: s.id, skuCode: s.skuCode })),
          ).rename.map((r) => ({ id: r.id, to: r.to }))
        }
      }
      const skuById = new Map(productSkus.map((s) => [s.id, s]))
      const beforeSkuAudits = new Map(
        (await toSkuAuditRows(tx, actor.tenantId, skuRenames.map((r) => skuById.get(r.id)!))).map(
          (a) => [a.id, a] as const,
        ),
      )

      // Product type change (BR-CAT-042, BR-CAT-047).
      const finalType = parsed.productType ?? (existing.productType as ProductType)
      if (finalType === 'MENU_FNB' && parsed.isSellable === false) {
        throw new AppError('VALIDATION_FAILED', 'admin.catalog.sellableRetailOnly')
      }
      const typeChanged =
        parsed.productType !== undefined && parsed.productType !== existing.productType
      if (typeChanged && parsed.productType === 'MENU_FNB') {
        await assertTenantAllowsFnb(tx, actor.tenantId)
      }
      if (typeChanged && parsed.productType !== undefined) {
        const typeCheckSkuIds = (await listSkusByProduct(tx, actor.tenantId, existing.id)).map((s) => s.id)
        // Lock the product so a concurrent stock document cannot land between the check and the write.
        await getSkuProductTypes(tx, actor.tenantId, typeCheckSkuIds, { lock: 'update' })
        const block = await findTypeChangeBlock(tx, {
          tenantId: actor.tenantId,
          skuIds: typeCheckSkuIds,
          from: existing.productType as ProductType,
          to: parsed.productType,
        })
        if (block) {
          throw new AppError('VALIDATION_FAILED', block.key, { params: block.params })
        }
      }

      const beforeAudit = await toProductAuditRow(tx, actor.tenantId, existing)

      const { result } = await writeMaster(tx, { actorUserId: actor.appUserId }, async (w) => {
        const updated = await updateProductRow(tx, w, {
          id: parsed.id,
          ...(parsed.categoryId !== undefined ? { categoryId: parsed.categoryId } : {}),
          ...(parsed.code !== undefined ? { code: parsed.code } : {}),
          ...(parsed.name !== undefined ? { name: parsed.name } : {}),
          ...(typeChanged && parsed.productType !== undefined ? { productType: parsed.productType } : {}),
          ...(parsed.baseUomId !== undefined ? { baseUomId: parsed.baseUomId } : {}),
          ...(parsed.trackStock !== undefined ? { trackStock: parsed.trackStock } : {}),
          ...(parsed.taxable !== undefined ? { taxable: parsed.taxable } : {}),
          ...(parsed.isActive !== undefined ? { isActive: parsed.isActive } : {}),
          ...(parsed.isOpenPrice !== undefined ? { isOpenPrice: parsed.isOpenPrice } : {}),
          ...(parsed.isSellable !== undefined && finalType === 'RETAIL'
            ? { isSellable: parsed.isSellable }
            : {}),
          // A menu is always sold at the register (BR-CAT-046).
          ...(typeChanged && parsed.productType === 'MENU_FNB' ? { isSellable: true } : {}),
          ...(parsed.sortOrder !== undefined ? { sortOrder: parsed.sortOrder } : {}),
          nowIso,
        })
        if (!updated) {
          throw new AppError('VALIDATION_FAILED', 'Product not found')
        }
        if (baseUomChanged && parsed.baseUomId !== undefined) {
          await updateBaseSkuUomForProduct(tx, w, existing.id, parsed.baseUomId, nowIso)
        }
        const renamedSkus = await updateSkuCodesAndLabels(
          tx,
          w,
          skuRenames.map((r) => ({ id: r.id, skuCode: r.to })),
          nowIso,
        )
        return { updated, renamedSkus }
      })

      const updatedEntry = buildEntityChangeEntry(PRODUCT_AUDIT_SPEC, {
        verb: 'updated',
        before: beforeAudit,
        after: await toProductAuditRow(tx, actor.tenantId, result.updated),
        actorUserId: actor.appUserId,
        occurredAt: nowIso,
      })
      if (updatedEntry) {
        await appendAudit(tx, updatedEntry, auditDepsFrom(deps, nowIso))
      }

      if (result.renamedSkus.length > 0) {
        const batchId = newIdFrom(deps)
        const afterSkuAudits = await toSkuAuditRows(tx, actor.tenantId, result.renamedSkus)
        const entries = afterSkuAudits
          .map((after) =>
            buildEntityChangeEntry(SKU_AUDIT_SPEC, {
              verb: 'updated',
              before: beforeSkuAudits.get(after.id)!,
              after,
              actorUserId: actor.appUserId,
              occurredAt: nowIso,
              batchId,
            }),
          )
          .filter((e): e is AuditEntryInput => e !== null)
        if (entries.length > 0) {
          await appendAuditBatch(tx, entries, auditDepsFrom(deps, nowIso))
        }
      }

      return result.updated
    })
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new AppError('VALIDATION_FAILED', codeTakenKey(err))
    }
    throw err
  }
}

export async function deleteProduct(
  actor: CatalogActor,
  rawId: string,
  deps?: CatalogServiceDeps,
): Promise<{ id: string }> {
  requireCatalogPermission(actor)
  const idRes = uuidSchema.safeParse(rawId)
  if (!idRes.success) {
    throw new AppError('VALIDATION_FAILED', 'Invalid product id')
  }
  const productId = idRes.data
  const nowIso = nowIsoFrom(deps)

  return withTenant(actor.tenantId, async (tx) => {
    const existing = await findProductById(tx, actor.tenantId, productId)
    if (!existing) {
      throw new AppError('VALIDATION_FAILED', 'Product not found')
    }
    if (await getHasTransactionsPort().hasTransactions(productId, tx)) {
      throw new AppError('VALIDATION_FAILED', 'admin.catalog.productInUse')
    }

    const skus = await listSkusByProduct(tx, actor.tenantId, productId)
    const attrs = await listProductAttributes(tx, actor.tenantId, productId)
    const attrValues = await listAttributeValuesByAttributes(
      tx,
      actor.tenantId,
      attrs.map((a) => a.id),
    )

    const skuIds = skus.map((s) => s.id)
    const skuUoms = await listSkuUomsBySkuIds(tx, actor.tenantId, skuIds)
    const beforeAudit = await toProductAuditRow(tx, actor.tenantId, existing, skus.length)

    await writeMaster(tx, { actorUserId: actor.appUserId }, async (w) => {
      await tombstonePriceEntriesForSkus(tx, w, skuIds, nowIso)
      await tombstoneBarcodesBySkuUomIds(
        tx,
        w,
        skuUoms.map((u) => u.id),
        nowIso,
      )
      await tombstoneSkuUomsBySkus(tx, w, skuIds, nowIso)
      await tombstoneSkuAttributeValuesForSkus(tx, w.tenantId, w.actorUserId, skuIds, nowIso)
      await tombstoneSkuRows(tx, w, skuIds, nowIso)
      await tombstoneAttributeValueRows(
        tx,
        w.tenantId,
        w.actorUserId,
        attrValues.map((av) => av.id),
        nowIso,
      )
      await tombstoneProductAttributeRows(
        tx,
        w.tenantId,
        w.actorUserId,
        attrs.map((a) => a.id),
        nowIso,
      )
      await tombstoneAvailabilityForProduct(tx, w, productId, nowIso)
      await tombstoneProductRow(tx, w, productId, nowIso)
    })

    const deletedEntry = buildEntityChangeEntry(PRODUCT_AUDIT_SPEC, {
      verb: 'deleted',
      before: beforeAudit,
      after: null,
      actorUserId: actor.appUserId,
      occurredAt: nowIso,
    })
    if (deletedEntry) {
      await appendAudit(tx, deletedEntry, auditDepsFrom(deps, nowIso))
    }

    return { id: productId }
  })
}
