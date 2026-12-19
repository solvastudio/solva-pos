import '@tanstack/react-start/server-only'
import { z } from 'zod'
import {
  appendAudit,
  appendAuditBatch,
  buildEntityChangeEntry,
  type AuditEntryInput,
} from '~/modules/audit/public'
import {
  assertTenantAllowsFnb,
  assertTenantNotInOperation,
  tenantHasDualTaxOutlet,
} from '~/modules/identity/public'
import { writeMaster } from '~/modules/sync/public'
import { type TenantTx, withTenant, withTenantReadOnly } from '~/server/db'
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
import { assertSkusNotUsedAsIngredient } from './ingredient-guard'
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
  upsertAvailabilityBatch,
  type AvailabilityRow,
} from './availability.repo'
import { getSkuProductTypes } from './catalog-read.repo'
import { findCategoryById } from './category.repo'
import { getHasTransactionsPort } from './ports'
import { getProductCodeSequence, raiseProductCodeSequence } from './product-code-sequence.repo'
import { findTypeChangeBlock } from './product-type-change.service'
import {
  findProductById,
  insertProductRow,
  listProducts as listProductRows,
  updateProductRow,
  type ProductRow,
} from './product.repo'
import {
  findBarcodeHolderByKey,
  insertBarcodeRow,
  type SkuUomBarcodeRow,
} from './sku-uom-barcode.repo'
import {
  hasNonBaseActiveSkuUomForProductAndUom,
  updateBaseSkuUomForProduct,
  upsertSkuUomBatch,
} from './sku-uom.repo'
import { findUomById } from './uom.repo'
import { insertPreparedAttributes, prepareAttributes, type PreparedAttribute } from './variant-attributes'
import {
  insertSkuAttributeValueBatch,
  listAttributeValuesByAttributes,
  listProductAttributes,
  listSkusByProduct,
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

type ParsedCreateProduct = z.output<typeof createProductSchema>
type SkuItem = Parameters<typeof upsertSkuBatch>[2][number]
type SkuUomItem = Parameters<typeof upsertSkuUomBatch>[2][number]
type SkuAttributeItem = Parameters<typeof insertSkuAttributeValueBatch>[3][number]
type GeneratedSku = ReturnType<typeof generateSkus>['create'][number]

/** Rejects input that mixes the single-variant and multi-variant shapes. */
function assertCreateShape(parsed: ParsedCreateProduct, cleanBarcode: string | null): void {
  if (parsed.hasVariants) {
    if (!parsed.attributes || parsed.attributes.length === 0) {
      throw new AppError('VALIDATION_FAILED', 'Multi-variant product requires at least one attribute')
    }
    if (cleanBarcode !== null) {
      throw new AppError('VALIDATION_FAILED', 'Barcode can only be set directly on a single-variant product')
    }
  } else if (parsed.attributes && parsed.attributes.length > 0) {
    throw new AppError('VALIDATION_FAILED', 'Single-variant product cannot define variant attributes')
  }
}

/** Generates the SKU combinations of a new multi-variant product (validates max 3 attributes, max 100 SKUs). */
function generateInitialSkus(productCode: string, attributes: readonly PreparedAttribute[]): GeneratedSku[] {
  const domainAttrs: VariantAttributeInput[] = attributes.map((a) => ({
    name: a.name,
    values: a.values.map((v) => ({ id: v.id, value: v.value })),
  }))
  try {
    return generateSkus({ productCode, attributes: domainAttrs, existing: [] }).create
  } catch (err) {
    if (err instanceof VariantLimitError) {
      throw new AppError('VALIDATION_FAILED', err.message, { params: err.params })
    }
    throw err
  }
}

/** Checks that the category, base unit, barcode and excluded outlets of a new product exist and are free. */
async function assertCreateReferences(
  tx: TenantTx,
  tenantId: string,
  parsed: ParsedCreateProduct,
  cleanBarcode: string | null,
  activeOutlets: readonly string[],
  excludeOutletSet: ReadonlySet<string>,
): Promise<void> {
  if (!(await findCategoryById(tx, tenantId, parsed.categoryId))) {
    throw new AppError('VALIDATION_FAILED', 'Category not found')
  }
  if (!(await findUomById(tx, tenantId, parsed.baseUomId))) {
    throw new AppError('VALIDATION_FAILED', 'Base UOM not found')
  }
  if (!parsed.hasVariants && cleanBarcode !== null) {
    const holder = await findBarcodeHolderByKey(tx, tenantId, barcodeKey(cleanBarcode))
    if (holder) {
      const holderLabel = holder.variantLabel
        ? `${holder.productName} — ${holder.variantLabel}`
        : holder.productName
      throw new AppError('VALIDATION_FAILED', 'admin.catalog.barcodeTakenBy', {
        params: { product: holderLabel },
      })
    }
  }
  const activeOutletSet = new Set(activeOutlets)
  for (const exId of excludeOutletSet) {
    if (!activeOutletSet.has(exId)) {
      throw new AppError('VALIDATION_FAILED', `Outlet not found: ${exId}`)
    }
  }
}

/** Saving a still-generated code raises the counter in the same transaction; a rollback leaves it untouched. */
async function raiseCodeCounterIfGenerated(
  tx: TenantTx,
  tenantId: string,
  parsed: ParsedCreateProduct,
): Promise<void> {
  if (parsed.codeSource !== 'auto') return
  const auto = parseAutoProductCode(parsed.code)
  // The flag comes from the client: a number far above the counter is ignored, not trusted.
  if (
    auto &&
    auto.n <= (await getProductCodeSequence(tx, tenantId, auto.prefix)) + PRODUCT_CODE_SUGGESTION_WINDOW
  ) {
    await raiseProductCodeSequence(tx, tenantId, auto.prefix, auto.n)
  }
}

interface InitialSkuRows {
  skuItems: SkuItem[]
  skuUomItems: SkuUomItem[]
  skuAttrItems: SkuAttributeItem[]
  /** Base unit of the default SKU of a single-variant product; null for a multi-variant product. */
  defaultBaseSkuUomId: string | null
}

/** Builds the SKU, unit and SKU-attribute rows of a new product (one default SKU, or one per variant). */
function buildInitialSkuRows(params: {
  productId: string
  productCode: string
  baseUomId: string
  hasVariants: boolean
  generatedSkus: readonly GeneratedSku[]
  nowIso: string
  deps?: CatalogServiceDeps
}): InitialSkuRows {
  const { productId, productCode, baseUomId, hasVariants, generatedSkus, nowIso, deps } = params
  const rows: InitialSkuRows = { skuItems: [], skuUomItems: [], skuAttrItems: [], defaultBaseSkuUomId: null }

  if (!hasVariants) {
    const defaultSkuId = newIdFrom(deps)
    rows.defaultBaseSkuUomId = newIdFrom(deps)
    rows.skuItems.push({
      id: defaultSkuId,
      productId,
      skuCode: productCode,
      variantLabel: null,
      isDefault: true,
      isActive: true,
      sortOrder: 0,
      nowIso,
    })
    rows.skuUomItems.push({
      id: rows.defaultBaseSkuUomId,
      skuId: defaultSkuId,
      uomId: baseUomId,
      conversionFactor: '1',
      isBase: true,
      nowIso,
    })
    return rows
  }

  generatedSkus.forEach((spec, idx) => {
    const skuId = newIdFrom(deps)
    rows.skuItems.push({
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
      rows.skuAttrItems.push({ id: newIdFrom(deps), skuId, attributeValueId: valId, nowIso })
    }
    rows.skuUomItems.push({
      id: newIdFrom(deps),
      skuId,
      uomId: baseUomId,
      conversionFactor: '1',
      isBase: true,
      nowIso,
    })
  })
  return rows
}

/** Reads back the stored rows of a new product, in their canonical order. */
async function readCreatedProduct(
  tx: TenantTx,
  tenantId: string,
  productId: string,
  activeOutlets: readonly string[],
): Promise<Pick<CreateProductResult, 'skus' | 'attributes' | 'availability'>> {
  const skus: SkuRow[] = await listSkusByProduct(tx, tenantId, productId)
  const attributeRows = await listProductAttributes(tx, tenantId, productId)
  const valueRows = await listAttributeValuesByAttributes(
    tx,
    tenantId,
    attributeRows.map((a) => a.id),
  )
  const attributes = attributeRows.map((attribute) => ({
    attribute,
    values: valueRows.filter((v) => v.attributeId === attribute.id),
  }))
  const outletRank = new Map(activeOutlets.map((id, i) => [id, i] as const))
  const availability: AvailabilityRow[] = (await listAvailabilityByProductIds(tx, tenantId, [productId])).sort(
    (a, b) => (outletRank.get(a.outletId) ?? 0) - (outletRank.get(b.outletId) ?? 0),
  )
  return { skus, attributes, availability }
}

/** Audit entries of a new product: the product, its barcode, and every outlet that starts unavailable. */
async function auditProductCreated(
  tx: TenantTx,
  actor: CatalogActor,
  deps: CatalogServiceDeps | undefined,
  nowIso: string,
  created: { product: ProductRow; skuCount: number; barcode: SkuUomBarcodeRow | null; availability: readonly AvailabilityRow[] },
): Promise<void> {
  const { product, skuCount, barcode, availability } = created
  const createdEntry = buildEntityChangeEntry(PRODUCT_AUDIT_SPEC, {
    verb: 'created',
    before: null,
    after: await toProductAuditRow(tx, actor.tenantId, product, skuCount),
    actorUserId: actor.appUserId,
    occurredAt: nowIso,
  })
  if (createdEntry) {
    await appendAudit(tx, createdEntry, auditDepsFrom(deps, nowIso))
  }

  if (barcode) {
    const barcodeEntry = buildEntityChangeEntry(SKU_UOM_BARCODE_AUDIT_SPEC, {
      verb: 'created',
      before: null,
      after: await toSkuUomBarcodeAuditRow(tx, actor.tenantId, barcode),
      actorUserId: actor.appUserId,
      occurredAt: nowIso,
    })
    if (barcodeEntry) {
      await appendAudit(tx, barcodeEntry, auditDepsFrom(deps, nowIso))
    }
  }

  await appendAuditBatch(
    tx,
    availability
      .filter((availRow) => availRow.status === 'UNAVAILABLE')
      .map(
        (availRow): AuditEntryInput => ({
          action: 'availability.changed',
          entityType: 'item_outlet_availability',
          entityId: availRow.id,
          outletId: availRow.outletId,
          beforeData: null,
          afterData: { productId: product.id, skuId: null, status: 'UNAVAILABLE' },
          actorUserId: actor.appUserId,
          occurredAt: nowIso,
          entityLabel: product.name,
          rootEntityType: 'product',
          rootEntityId: product.id,
        }),
      ),
    { newId: () => newIdFrom(deps), nowIso: () => nowIso },
  )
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
  assertCreateShape(parsed, cleanBarcode)

  // Prepared outside the transaction so a bad variant set fails before any lock is taken.
  const preparedAttributes = prepareAttributes(parsed.attributes ?? [], deps)
  const generatedSkus = parsed.hasVariants ? generateInitialSkus(parsed.code, preparedAttributes) : []
  const excludeOutletSet = new Set(parsed.excludeOutletIds ?? [])

  try {
    if (parsed.productType === 'MENU_FNB' && parsed.isSellable === false) {
      throw new AppError('VALIDATION_FAILED', 'admin.catalog.sellableRetailOnly')
    }
    return await withTenant(actor.tenantId, async (tx) => {
      if (parsed.productType === 'MENU_FNB') {
        await assertTenantAllowsFnb(tx, actor.tenantId)
      }
      const activeOutlets = await listActiveOutletIds(tx, actor.tenantId)
      await assertCreateReferences(tx, actor.tenantId, parsed, cleanBarcode, activeOutlets, excludeOutletSet)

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
          taxCode: parsed.taxCode ?? null,
          isActive: parsed.isActive,
          isOpenPrice: parsed.isOpenPrice,
          isSellable: parsed.isSellable ?? true,
          sortOrder: parsed.sortOrder,
          nowIso,
        })
        await raiseCodeCounterIfGenerated(tx, actor.tenantId, parsed)

        const rows = buildInitialSkuRows({
          productId,
          productCode: parsed.code,
          baseUomId: parsed.baseUomId,
          hasVariants: parsed.hasVariants,
          generatedSkus,
          nowIso,
          deps,
        })
        await insertPreparedAttributes(tx, w, productId, preparedAttributes, nowIso)
        await upsertSkuBatch(tx, w, rows.skuItems)
        await insertSkuAttributeValueBatch(tx, w.tenantId, w.actorUserId, rows.skuAttrItems)
        await upsertSkuUomBatch(tx, w, rows.skuUomItems)
        if (rows.defaultBaseSkuUomId !== null && cleanBarcode !== null) {
          createdBarcode = await insertBarcodeRow(tx, w, {
            id: newIdFrom(deps),
            skuUomId: rows.defaultBaseSkuUomId,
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

        return { product: createdProduct, ...(await readCreatedProduct(tx, actor.tenantId, productId, activeOutlets)) }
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
      await auditProductCreated(tx, actor, deps, nowIso, {
        product: result.product,
        skuCount: result.skus.length,
        barcode: createdBarcode,
        availability: result.availability,
      })
      return { ...result, version }
    })
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new AppError('VALIDATION_FAILED', codeTakenKey(err))
    }
    throw err
  }
}

/** New SKU codes that follow from a product code change (BR-CAT-023). */
function planSkuCodeRenames(
  existing: ProductRow,
  input: { code?: string; renameSkuPrefix?: boolean },
  skus: readonly SkuRow[],
): Array<{ id: string; to: string }> {
  const code = input.code!
  if (!existing.hasVariants) {
    // Non-variant: the single "Kode" field is also the default SKU code (BR-CAT-023).
    // Inactive SKUs left by a variant -> single conversion keep their own codes.
    const def = skus.find((s) => s.isDefault) ?? skus[0]
    return def && def.skuCode !== code ? [{ id: def.id, to: code }] : []
  }
  if (input.renameSkuPrefix !== true) return []
  return planSkuPrefixRename(
    existing.code,
    code,
    skus.map((s) => ({ id: s.id, skuCode: s.skuCode })),
  ).rename.map((r) => ({ id: r.id, to: r.to }))
}

async function assertProductTypeChange(
  tx: TenantTx,
  tenantId: string,
  existing: ProductRow,
  to: ProductType,
  skus: readonly SkuRow[],
): Promise<void> {
  if (to === 'MENU_FNB') await assertTenantAllowsFnb(tx, tenantId)
  const skuIds = skus.map((s) => s.id)
  // Lock the product so a concurrent stock document cannot land between the check and the write.
  await getSkuProductTypes(tx, tenantId, skuIds, { lock: 'update' })
  const block = await findTypeChangeBlock(tx, {
    tenantId,
    skuIds,
    from: existing.productType as ProductType,
    to,
  })
  if (block) {
    throw new AppError('VALIDATION_FAILED', block.key, { params: block.params })
  }
}

async function auditProductUpdate(
  tx: TenantTx,
  actor: CatalogActor,
  deps: CatalogServiceDeps | undefined,
  nowIso: string,
  change: {
    beforeAudit: Awaited<ReturnType<typeof toProductAuditRow>>
    updated: ProductRow
    beforeSkuAudits: ReadonlyMap<string, Awaited<ReturnType<typeof toSkuAuditRows>>[number]>
    renamedSkus: Parameters<typeof toSkuAuditRows>[2]
  },
): Promise<void> {
  const updatedEntry = buildEntityChangeEntry(PRODUCT_AUDIT_SPEC, {
    verb: 'updated',
    before: change.beforeAudit,
    after: await toProductAuditRow(tx, actor.tenantId, change.updated),
    actorUserId: actor.appUserId,
    occurredAt: nowIso,
  })
  if (updatedEntry) {
    await appendAudit(tx, updatedEntry, auditDepsFrom(deps, nowIso))
  }

  if (change.renamedSkus.length === 0) return
  const batchId = newIdFrom(deps)
  const entries = (await toSkuAuditRows(tx, actor.tenantId, change.renamedSkus))
    .map((after) =>
      buildEntityChangeEntry(SKU_AUDIT_SPEC, {
        verb: 'updated',
        before: change.beforeSkuAudits.get(after.id)!,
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

export async function updateProduct(
  actor: CatalogActor,
  rawInput: UpdateProductInput,
  deps?: CatalogServiceDeps,
): Promise<ProductRow> {
  requireCatalogPermission(actor)
  const parsed = parseOrThrow(updateProductSchema, rawInput, 'Invalid product input')
  const nowIso = nowIsoFrom(deps)

  try {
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
      const typeMayChange =
        parsed.productType !== undefined && parsed.productType !== existing.productType
      const deactivates = parsed.isActive === false && existing.isActive
      const productSkus =
        codeChanged || typeMayChange || deactivates
          ? await listSkusByProduct(tx, actor.tenantId, existing.id)
          : []
      const skuRenames = codeChanged ? planSkuCodeRenames(existing, parsed, productSkus) : []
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
      if (typeChanged) {
        await assertProductTypeChange(tx, actor.tenantId, existing, finalType, productSkus)
      }
      if (deactivates) {
        await assertSkusNotUsedAsIngredient(
          tx,
          actor.tenantId,
          productSkus.map((s) => s.id),
        )
      }

      if (
        (parsed.taxable !== undefined && parsed.taxable !== existing.taxable) ||
        (parsed.taxCode !== undefined && parsed.taxCode !== existing.taxCode) ||
        (parsed.categoryId !== undefined &&
          parsed.categoryId !== existing.categoryId &&
          existing.taxCode === null &&
          existing.taxable &&
          (await tenantHasDualTaxOutlet(tx, actor.tenantId)))
      ) {
        await assertTenantNotInOperation(tx, actor.tenantId)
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
          ...(parsed.taxCode !== undefined ? { taxCode: parsed.taxCode } : {}),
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

      await auditProductUpdate(tx, actor, deps, nowIso, {
        beforeAudit,
        updated: result.updated,
        beforeSkuAudits,
        renamedSkus: result.renamedSkus,
      })

      return result.updated
    })
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new AppError('VALIDATION_FAILED', codeTakenKey(err))
    }
    throw err
  }
}
