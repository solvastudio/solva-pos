import '@tanstack/react-start/server-only'
import { businessTypeAllowsFnb } from '~/lib/business-type'
import { findTenantBusinessType } from '~/modules/identity/public'
import { withTenantReadOnly } from '~/server/db'
import { IMPORT_TX_OPTIONS } from './tx-options'
import { barcodeKey, canAutoBarcode } from '../../domain/barcode'
import type { ProductType } from '../../shared'
import type { ImportMode } from '../../domain/csv-columns'
import { newIdFrom, type CatalogActor, type CatalogServiceDeps } from '../auth'
import { listActiveOutletIds } from '../availability.repo'
import { listCategories, type CategoryRow } from '../category.repo'
import { filterIdsWithTransactions } from '../ports'
import { listActivePriceEntriesBySkuIds } from '../price.repo'
import { listProductsByCodes } from '../product.repo'
import { listActiveBarcodesByKeys, listBarcodesBySkuUomIds } from '../sku-uom-barcode.repo'
import {
  listProductUomKeysWithNonBaseSkuUom,
  listSkuUomsBySkuIds,
} from '../sku-uom.repo'
import { listUoms } from '../uom.repo'
import {
  listAttributeValuesByAttributes,
  listProductAttributesByProductIds,
  listSkusByCodes,
  listSkusByProductIds,
} from '../variant.repo'
import {
  planBarcodeReplace,
  type ExistingBarcodeForPlan,
} from './barcode-replace-plan'
import { type EntityDiffCounts, type ImportBarcodeRemoval } from './types'
import { deriveProductCodePrefix } from '../../domain/product-code'
import { isAutoCodePlaceholder, type AutoCodePlanGroup } from './catalog-auto-code'
import { parseAndValidateCatalogCsvRows, type ErrorCollector, type ValidatedCatalogCsvRow } from './catalog-csv'
import { groupBy } from '~/lib/group-by'

export interface CatalogImportPlan {
  kind: 'catalog'
  fileName: string
  categoriesToWrite: Array<{
    id: string
    parentId: string | null
    name: string
    sortOrder: number
  }>
  productsToWrite: Array<{
    id: string
    categoryId: string
    code: string
    name: string
    productType: ProductType
    hasVariants: boolean
    baseUomId: string
    trackStock: boolean
    taxable: boolean
    taxCode: 'PPN' | 'PB1' | null
    isActive: boolean
    isOpenPrice: boolean
    isSellable: boolean
    sortOrder: number
  }>
  attributesToCreate: Array<{ id: string; productId: string; name: string; sortOrder: number }>
  attributeValuesToCreate: Array<{ id: string; attributeId: string; value: string; sortOrder: number }>
  skusToWrite: Array<{
    id: string
    productId: string
    skuCode: string
    variantLabel: string | null
    isDefault: boolean
    isActive: boolean
    sortOrder: number
  }>
  skuAttributeLinksToCreate: Array<{ id: string; skuId: string; attributeValueId: string }>
  skuUomsToWrite: Array<{
    id: string
    skuId: string
    uomId: string
    conversionFactor: string
    isBase: boolean
  }>
  barcodesToAdd: Array<{
    id: string
    skuUomId: string
    barcode: string
    barcodeKey: string
    isPrimary: boolean
    sortOrder: number
  }>
  barcodesToRemove: Array<{ id: string; skuUomId: string; barcode: string; barcodeKey: string }>
  barcodePrimaryOn: string[]
  barcodePrimaryOff: string[]
  barcodeRemovals: ImportBarcodeRemoval[]
  /** Units that get an internal barcode, numbered at commit (BR-CAT-062). */
  barcodesToGenerate: Array<{ skuUomId: string; isNewUnit: boolean }>
  pricesToWrite: Array<{
    id: string
    skuId: string
    uomId: string
    outletId: null
    price: number
    currency: 'IDR'
  }>
  newProductIds: string[]
  activeOutletIds: string[]
  expectedNewProductCodes: string[]
  expectedNewSkuCodes: string[]
  /** Products whose code is assigned at commit (BR-CAT-051). */
  autoCodeGroups: AutoCodePlanGroup[]
  /** Existing products whose type changes; re-checked at commit (BR-CAT-042, BR-CAT-048). */
  typeChanges: Array<{
    rowNumber: number
    productId: string
    from: ProductType
    to: ProductType
    skuIds: string[]
  }>
  taxChangedProductIds: string[]
  /** Existing SKUs the file turns inactive; they must not still be an ingredient (BR-CAT-059). */
  deactivatedSkus: Array<{ rowNumber: number; skuId: string }>
  summary: Record<string, EntityDiffCounts>
}

export function groupRowsByProduct(
  structural: ReturnType<typeof parseAndValidateCatalogCsvRows>,
  col: ErrorCollector,
) {
  // Group parsed valid rows + intra-file uniqueness checks
  const seenSkuCodes = new Map<string, number>()
  const flaggedFirstSkuRows = new Set<number>()
  const seenBarcodes = new Map<string, number>()
  const rowsByProduct = new Map<string, ValidatedCatalogCsvRow[]>()

  for (const row of structural.rows) {
    const skuKey = row.skuCode.toLowerCase()
    const prevSkuRow = seenSkuCodes.get(skuKey)
    if (prevSkuRow !== undefined) {
      // A repeated placeholder means two plain rows without codes share one product name (BR-CAT-051 item 4).
      const messageKey = isAutoCodePlaceholder(row.skuCode)
        ? 'import.error.duplicateAutoName'
        : 'import.error.duplicateSkuCode'
      if (!flaggedFirstSkuRows.has(prevSkuRow)) {
        flaggedFirstSkuRows.add(prevSkuRow)
        col.push(prevSkuRow, 'sku_code', 'DUPLICATE_SKU_CODE', messageKey)
      }
      col.push(row.rowNumber, 'sku_code', 'DUPLICATE_SKU_CODE', messageKey)
    } else {
      seenSkuCodes.set(skuKey, row.rowNumber)
    }

    if (row.barcodes !== null) {
      for (const b of row.barcodes) {
        const key = barcodeKey(b)
        const prevBcRow = seenBarcodes.get(key)
        if (prevBcRow !== undefined) {
          col.push(row.rowNumber, 'barcode', 'DUPLICATE_BARCODE', 'import.error.duplicateBarcode')
        } else {
          seenBarcodes.set(key, row.rowNumber)
        }
      }
    }

    const prodKey = row.productCode.toLowerCase()
    const list = rowsByProduct.get(prodKey) ?? []
    list.push(row)
    rowsByProduct.set(prodKey, list)
  }

  // Product-group consistency checks
  for (const [, pRows] of rowsByProduct) {
    const hasVar = pRows.length > 1 || pRows.some((r) => r.variantLabel !== null)
    const first = pRows[0]!
    for (const r of pRows) {
      if (hasVar && r.variantLabel === null) {
        col.push(r.rowNumber, 'variant_label', 'REQUIRED', 'import.error.variantLabelRequired')
      }
      if (
        r.productCode !== first.productCode ||
        r.productName !== first.productName ||
        r.baseUomCode !== first.baseUomCode ||
        r.productType !== first.productType ||
        r.isSellable !== first.isSellable ||
        r.categorySegments.join('>') !== first.categorySegments.join('>')
      ) {
        col.push(r.rowNumber, 'product_code', 'INVALID_FORMAT', 'import.error.inconsistentProductRow')
      }
    }
    if (pRows.length > 100) {
      col.push(pRows[100]!.rowNumber, 'sku_code', 'VARIANT_LIMIT', 'import.error.variantLimit')
    }
  }
  return { seenSkuCodes, seenBarcodes, rowsByProduct }
}

export async function loadImportSnapshot(
  actor: CatalogActor,
  col: ErrorCollector,
  rowsByProduct: Map<string, ValidatedCatalogCsvRow[]>,
  productCodes: string[],
  skuCodes: string[],
  barcodeKeys: string[],
) {
  return withTenantReadOnly(actor.tenantId, async (tx) => {
    const existingCategories = await listCategories(tx, actor.tenantId)
    const existingUoms = await listUoms(tx, actor.tenantId)
    const existingProducts = await listProductsByCodes(tx, actor.tenantId, productCodes)
    const businessType = await findTenantBusinessType(tx, actor.tenantId)
    const existingSkusByCode = await listSkusByCodes(tx, actor.tenantId, skuCodes)
    const barcodeHoldersByKey = await listActiveBarcodesByKeys(tx, actor.tenantId, barcodeKeys)
    const activeOutletIds = await listActiveOutletIds(tx, actor.tenantId)

    const prodIds = existingProducts.map((p) => p.id)
    const existingProductSkus = await listSkusByProductIds(tx, actor.tenantId, prodIds)
    const existingAttrs = await listProductAttributesByProductIds(tx, actor.tenantId, prodIds)
    const allKnownSkuIds = Array.from(
      new Set([...existingSkusByCode.map((s) => s.id), ...existingProductSkus.map((s) => s.id)]),
    )
    const existingAttrValues = await listAttributeValuesByAttributes(
      tx,
      actor.tenantId,
      existingAttrs.map((a) => a.id),
    )
    const existingSkuUoms = await listSkuUomsBySkuIds(tx, actor.tenantId, allKnownSkuIds)
    const existingBarcodes = await listBarcodesBySkuUomIds(
      tx,
      actor.tenantId,
      existingSkuUoms.map((u) => u.id),
    )
    const existingPrices = await listActivePriceEntriesBySkuIds(tx, actor.tenantId, allKnownSkuIds)

    // Validate baseUomId changes against HasTransactionsPort and non-base UOMs
    const uomByCode = new Map(existingUoms.map((u) => [u.code.toLowerCase(), u]))
    const prodByCode = new Map(existingProducts.map((p) => [p.code.toLowerCase(), p]))

    const baseUomChangeProductIds: string[] = []
    for (const [code, pRows] of rowsByProduct) {
      const existingProd = prodByCode.get(code)
      const targetUom = uomByCode.get(pRows[0]!.baseUomCode)
      if (existingProd && targetUom && existingProd.baseUomId !== targetUom.id) {
        baseUomChangeProductIds.push(existingProd.id)
      }
    }
    const productsWithTransactions = await filterIdsWithTransactions(baseUomChangeProductIds, tx)
    const productUomKeysWithNonBase = await listProductUomKeysWithNonBaseSkuUom(
      tx,
      actor.tenantId,
      baseUomChangeProductIds,
    )

    for (const [code, pRows] of rowsByProduct) {
      const existingProd = prodByCode.get(code)
      const targetUom = uomByCode.get(pRows[0]!.baseUomCode)
      if (!targetUom) {
        for (const r of pRows) {
          col.push(r.rowNumber, 'base_uom', 'UNKNOWN_UOM', 'import.error.unitMissing', {
            unit: r.baseUomCode,
          })
        }
        continue
      }
      if (existingProd && existingProd.baseUomId !== targetUom.id) {
        if (
          productsWithTransactions.has(existingProd.id) ||
          productUomKeysWithNonBase.has(`${existingProd.id}::${targetUom.id}`)
        ) {
          col.push(pRows[0]!.rowNumber, 'base_uom', 'BASE_UOM_LOCKED', 'import.error.baseUomLocked')
        }
      }
    }

    return {
      existingCategories,
      uomByCode,
      existingProducts,
      businessType,
      existingSkusByCode,
      existingProductSkus,
      existingAttrs,
      existingAttrValues,
      barcodeHoldersByKey,
      existingBarcodes,
      existingSkuUoms,
      existingPrices,
      activeOutletIds,
    }
  }, IMPORT_TX_OPTIONS)
}

export type CatalogImportSnapshot = Awaited<ReturnType<typeof loadImportSnapshot>>

export function resolveImportCategories(
  structural: ReturnType<typeof parseAndValidateCatalogCsvRows>,
  summary: Record<string, EntityDiffCounts>,
  dbSnapshot: CatalogImportSnapshot,
  deps?: CatalogServiceDeps,
) {
  // Category path resolution (root -> child, max depth 2)
  const rootCatByName = new Map<string, CategoryRow>()
  const childCatByKey = new Map<string, CategoryRow>()
  const catById = new Map<string, CategoryRow>()
  for (const cat of dbSnapshot.existingCategories) {
    catById.set(cat.id, cat)
  }
  for (const cat of dbSnapshot.existingCategories) {
    if (cat.parentId === null) {
      rootCatByName.set(cat.name.toLowerCase(), cat)
    } else {
      const parent = catById.get(cat.parentId)
      if (parent) {
        childCatByKey.set(`${parent.name.toLowerCase()}>${cat.name.toLowerCase()}`, cat)
      }
    }
  }

  let nextCatSort =
    dbSnapshot.existingCategories.reduce((m, c) => Math.max(m, c.sortOrder), -1) + 1
  const plannedNewCats = new Map<
    string,
    { id: string; parentId: string | null; name: string; sortOrder: number }
  >()
  const resolvedCatIdByRow = new Map<number, string>()

  const getOrPlanRootCat = (name: string, rowNum: number): string | null => {
    const key = name.toLowerCase()
    const existingRoot = rootCatByName.get(key)
    if (existingRoot) return existingRoot.id
    const planned = plannedNewCats.get(key)
    if (planned) return planned.id
    // Check if an active non-root category shares this name at root? Non-issue because DB uniqueness is per parent_id,
    // wait: if parent doesn't exist, we plan a root category cleanly!
    const created = { id: newIdFrom(deps), parentId: null, name, sortOrder: nextCatSort++ }
    plannedNewCats.set(key, created)
    void rowNum
    return created.id
  }

  for (const row of structural.rows) {
    const segs = row.categorySegments
    if (segs.length === 1) {
      const key = segs[0]!.toLowerCase()
      const existingRoot = rootCatByName.get(key)
      if (existingRoot) {
        resolvedCatIdByRow.set(row.rowNumber, existingRoot.id)
      } else {
        const planned = plannedNewCats.get(key)
        if (planned) {
          resolvedCatIdByRow.set(row.rowNumber, planned.id)
        } else {
          const id = getOrPlanRootCat(segs[0]!, row.rowNumber)!
          resolvedCatIdByRow.set(row.rowNumber, id)
        }
      }
    } else if (segs.length === 2) {
      const rootName = segs[0]!
      const childName = segs[1]!
      const fullKey = `${rootName.toLowerCase()}>${childName.toLowerCase()}`
      const existingChild = childCatByKey.get(fullKey)
      if (existingChild) {
        resolvedCatIdByRow.set(row.rowNumber, existingChild.id)
      } else {
        const plannedChild = plannedNewCats.get(fullKey)
        if (plannedChild) {
          resolvedCatIdByRow.set(row.rowNumber, plannedChild.id)
        } else {
          const parentId = getOrPlanRootCat(rootName, row.rowNumber)!
          const child = {
            id: newIdFrom(deps),
            parentId,
            name: childName,
            sortOrder: nextCatSort++,
          }
          plannedNewCats.set(fullKey, child)
          resolvedCatIdByRow.set(row.rowNumber, child.id)
        }
      }
    }
  }

  const touchedExistingCatIds = new Set<string>()
  for (const catId of resolvedCatIdByRow.values()) {
    if (catById.has(catId)) touchedExistingCatIds.add(catId)
  }
  summary.category = {
    create: plannedNewCats.size,
    update: 0,
    unchanged: touchedExistingCatIds.size,
  }
  return { plannedNewCats, resolvedCatIdByRow }
}

interface ImportPlanningInput {
  col: ErrorCollector
  rowsByProduct: Map<string, ValidatedCatalogCsvRow[]>
  summary: Record<string, EntityDiffCounts>
  dbSnapshot: CatalogImportSnapshot
  resolvedCatIdByRow: Map<number, string>
  deps?: CatalogServiceDeps
  mode: ImportMode
  generateBarcodes: boolean
}

type SnapshotProduct = CatalogImportSnapshot['existingProducts'][number]
type SnapshotSkuByCode = CatalogImportSnapshot['existingSkusByCode'][number]
type SnapshotSku = CatalogImportSnapshot['existingProductSkus'][number]
type SnapshotSkuUom = CatalogImportSnapshot['existingSkuUoms'][number]
type SnapshotPrice = CatalogImportSnapshot['existingPrices'][number]
type SnapshotBarcodeHolder = CatalogImportSnapshot['barcodeHoldersByKey'][number]
type SnapshotAttribute = CatalogImportSnapshot['existingAttrs'][number]

/** Read-only indexes over the existing database state, built once per import. */
interface PlanLookups {
  existingProdByCode: Map<string, SnapshotProduct>
  existingSkuByCode: Map<string, SnapshotSkuByCode>
  existingSkusByProdId: Map<string, SnapshotSku[]>
  existingBaseSkuUomBySkuId: Map<string, SnapshotSkuUom>
  existingDefaultPriceBySkuUom: Map<string, SnapshotPrice>
  barcodeHolderByKey: Map<string, SnapshotBarcodeHolder>
  existingBarcodesBySkuUomId: Map<string, ExistingBarcodeForPlan[]>
  existingSkuUomsBySkuId: Map<string, SnapshotSkuUom[]>
  existingAttrByProdId: Map<string, SnapshotAttribute>
  existingAttrValsByAttrId: Map<string, Map<string, string>>
  fnbAllowed: boolean
}

/** Everything the planner decides to write; returned to the caller as-is. */
interface PlanAccumulator {
  productsToWrite: CatalogImportPlan['productsToWrite']
  attributesToCreate: CatalogImportPlan['attributesToCreate']
  attributeValuesToCreate: CatalogImportPlan['attributeValuesToCreate']
  skusToWrite: CatalogImportPlan['skusToWrite']
  skuAttributeLinksToCreate: CatalogImportPlan['skuAttributeLinksToCreate']
  skuUomsToWrite: CatalogImportPlan['skuUomsToWrite']
  barcodesToAdd: CatalogImportPlan['barcodesToAdd']
  barcodesToRemove: CatalogImportPlan['barcodesToRemove']
  barcodePrimaryOn: string[]
  barcodePrimaryOff: string[]
  barcodeRemovals: ImportBarcodeRemoval[]
  barcodesToGenerate: CatalogImportPlan['barcodesToGenerate']
  barcodeSkippedSkuCount: number
  pricesToWrite: CatalogImportPlan['pricesToWrite']
  newProductIds: string[]
  expectedNewProductCodes: string[]
  expectedNewSkuCodes: string[]
  autoCodeGroups: AutoCodePlanGroup[]
  typeChanges: CatalogImportPlan['typeChanges']
  taxChangedProductIds: string[]
  deactivatedSkus: CatalogImportPlan['deactivatedSkus']
  /** Products whose inherited tax follows a category move; only matters when an outlet is PPN_PB1. */
  categoryTaxMoveProductIds: string[]
}

interface PlanContext {
  col: ErrorCollector
  summary: Record<string, EntityDiffCounts>
  deps?: CatalogServiceDeps
  mode: ImportMode
  generateBarcodes: boolean
  lookups: PlanLookups
  acc: PlanAccumulator
  /** Auto-coded products by product id, so SKU rows can register how their code is derived. */
  autoGroups: Map<string, AutoCodePlanGroup>
}

/** Product-level decisions shared by every SKU row of one product. */
interface ProductPlan {
  first: ValidatedCatalogCsvRow
  productId: string
  hasVariants: boolean
  prodIsActive: boolean
  existingProd: SnapshotProduct | undefined
  existingProdSkus: SnapshotSku[]
  uomId: string
}

/** The single "Varian" attribute of a variant product and its known values. */
interface VariantAttrState {
  attrId: string | null
  valMap: Map<string, string>
  nextSort: number
}

function buildPlanLookups(dbSnapshot: CatalogImportSnapshot): PlanLookups {
  const existingSkusByProdId = groupBy(dbSnapshot.existingProductSkus, (s) => s.productId)
  const existingBarcodesBySkuUomId = groupBy(dbSnapshot.existingBarcodes, (b) => b.skuUomId)
  const existingAttrValsByAttrId = new Map<string, Map<string, string>>()
  for (const av of dbSnapshot.existingAttrValues) {
    let m = existingAttrValsByAttrId.get(av.attributeId)
    if (!m) {
      m = new Map()
      existingAttrValsByAttrId.set(av.attributeId, m)
    }
    m.set(av.value.toLowerCase(), av.id)
  }
  return {
    existingProdByCode: new Map(dbSnapshot.existingProducts.map((p) => [p.code.toLowerCase(), p])),
    existingSkuByCode: new Map(dbSnapshot.existingSkusByCode.map((s) => [s.skuCode.toLowerCase(), s])),
    existingSkusByProdId,
    existingBaseSkuUomBySkuId: new Map(
      dbSnapshot.existingSkuUoms.filter((u) => u.isBase).map((u) => [u.skuId, u]),
    ),
    existingDefaultPriceBySkuUom: new Map(
      dbSnapshot.existingPrices
        .filter((p) => p.outletId === null)
        .map((p) => [`${p.skuId}:${p.uomId}`, p]),
    ),
    barcodeHolderByKey: new Map(dbSnapshot.barcodeHoldersByKey.map((b) => [b.barcodeKey, b])),
    existingBarcodesBySkuUomId,
    existingSkuUomsBySkuId: groupBy(dbSnapshot.existingSkuUoms, (u) => u.skuId),
    existingAttrByProdId: new Map(dbSnapshot.existingAttrs.map((a) => [a.productId, a])),
    existingAttrValsByAttrId,
    fnbAllowed: dbSnapshot.businessType === null || businessTypeAllowsFnb(dbSnapshot.businessType),
  }
}

function createPlanAccumulator(): PlanAccumulator {
  return {
    productsToWrite: [],
    attributesToCreate: [],
    attributeValuesToCreate: [],
    skusToWrite: [],
    skuAttributeLinksToCreate: [],
    skuUomsToWrite: [],
    barcodesToAdd: [],
    barcodesToRemove: [],
    barcodePrimaryOn: [],
    barcodePrimaryOff: [],
    barcodeRemovals: [],
    barcodesToGenerate: [],
    barcodeSkippedSkuCount: 0,
    pricesToWrite: [],
    newProductIds: [],
    expectedNewProductCodes: [],
    expectedNewSkuCodes: [],
    autoCodeGroups: [],
    typeChanges: [],
    taxChangedProductIds: [],
    deactivatedSkus: [],
    categoryTaxMoveProductIds: [],
  }
}

/**
 * Plans the product row itself (create / update / unchanged) and records type changes.
 * Returns null when the product is rejected (the error is already collected); the caller skips it.
 */
function planProductRecord(
  ctx: PlanContext,
  args: {
    productKey: string
    pRows: ValidatedCatalogCsvRow[]
    prodIdx: number
    uomByCode: CatalogImportSnapshot['uomByCode']
    resolvedCatIdByRow: Map<number, string>
  },
): ProductPlan | null {
  const { col, summary, deps, lookups, acc, mode, autoGroups } = ctx
  const { productKey, pRows, prodIdx } = args
  const first = pRows[0]!
  const productCode = first.productCode
  const uom = args.uomByCode.get(first.baseUomCode)
  const catId = args.resolvedCatIdByRow.get(first.rowNumber)
  if (!uom || !catId) return null

  const existingProd = lookups.existingProdByCode.get(productKey)
  const hasVariants = pRows.length > 1 || pRows.some((r) => r.variantLabel !== null)
  const productId = existingProd?.id ?? newIdFrom(deps)

  // "Add" mode never touches an existing product: every row of it is rejected (BR-CAT-037 item 2).
  if (existingProd && mode === 'add') {
    for (const r of pRows) {
      col.push(r.rowNumber, 'product_code', 'PRODUCT_EXISTS', 'import.error.productExists')
    }
    return null
  }

  if (existingProd && existingProd.hasVariants !== hasVariants) {
    col.push(first.rowNumber, 'variant_label', 'VARIANT_MODE_LOCKED', 'import.error.variantModeMismatch')
    return null
  }

  // `active` exports "product active AND SKU active", so all-N rows are ambiguous (BR-CAT-036).
  // Keep an active product whose SKUs are all inactive already, so an unedited export re-imports as no change.
  const existingProdSkuList = existingProd ? (lookups.existingSkusByProdId.get(existingProd.id) ?? []) : []
  const prodIsActive =
    pRows.some((r) => r.isActive) ||
    (existingProd !== undefined &&
      existingProd.isActive &&
      existingProdSkuList.every((s) => !s.isActive))

  const becomesMenu =
    first.productType === 'MENU_FNB' && (!existingProd || existingProd.productType !== 'MENU_FNB')
  if (becomesMenu && !lookups.fnbAllowed) {
    col.push(first.rowNumber, 'type', 'FNB_NOT_ALLOWED', 'import.error.fnbNotAllowed')
    return null
  }
  if (existingProd && existingProd.productType !== first.productType) {
    acc.typeChanges.push({
      rowNumber: first.rowNumber,
      productId: existingProd.id,
      from: existingProd.productType as ProductType,
      to: first.productType,
      skuIds: existingProdSkuList.map((s) => s.id),
    })
  }
  // MENU_FNB is always sold (BR-CAT-046); an empty cell keeps the stored value.
  const isSellable =
    first.productType === 'MENU_FNB'
      ? true
      : (first.isSellable ?? existingProd?.isSellable ?? true)
  // An empty cell keeps the stored override (BR-CAT-052).
  const taxCode = first.taxCode ?? existingProd?.taxCode ?? null

  // Turning the product off takes all of its active SKUs out of use, listed in the file or not.
  if (existingProd?.isActive && !prodIsActive) {
    for (const s of existingProdSkuList) {
      if (s.isActive) acc.deactivatedSkus.push({ rowNumber: first.rowNumber, skuId: s.id })
    }
  }

  if (!existingProd) {
    summary.product!.create += 1
    acc.newProductIds.push(productId)
    if (first.autoProductCode) {
      const group: AutoCodePlanGroup = {
        placeholder: productCode,
        productId,
        name: first.productName,
        prefix: deriveProductCodePrefix(first.productName),
        firstRow: first.rowNumber,
        skuRules: [],
      }
      acc.autoCodeGroups.push(group)
      autoGroups.set(productId, group)
    } else {
      acc.expectedNewProductCodes.push(productCode)
    }
    acc.productsToWrite.push({
      id: productId,
      categoryId: catId,
      code: productCode,
      name: first.productName,
      productType: first.productType,
      hasVariants,
      baseUomId: uom.id,
      trackStock: first.trackStock,
      taxable: first.taxable,
      taxCode,
      isActive: prodIsActive,
      isOpenPrice: first.isOpenPrice,
      isSellable,
      sortOrder: prodIdx,
    })
  } else {
    const sameProd =
      existingProd.categoryId === catId &&
      existingProd.name === first.productName &&
      existingProd.productType === first.productType &&
      existingProd.baseUomId === uom.id &&
      existingProd.trackStock === first.trackStock &&
      existingProd.taxable === first.taxable &&
      existingProd.taxCode === taxCode &&
      existingProd.isActive === prodIsActive &&
      existingProd.isOpenPrice === first.isOpenPrice &&
      existingProd.isSellable === isSellable
    if (sameProd) {
      summary.product!.unchanged += 1
    } else {
      summary.product!.update += 1
      if (existingProd.taxable !== first.taxable || existingProd.taxCode !== taxCode) {
        acc.taxChangedProductIds.push(productId)
      }
      if (existingProd.categoryId !== catId && existingProd.taxCode === null && existingProd.taxable) {
        acc.categoryTaxMoveProductIds.push(productId)
      }
      acc.productsToWrite.push({
        id: productId,
        categoryId: catId,
        code: existingProd.code,
        name: first.productName,
        productType: first.productType,
        hasVariants,
        baseUomId: uom.id,
        trackStock: first.trackStock,
        taxable: first.taxable,
        taxCode,
        isActive: prodIsActive,
        isOpenPrice: first.isOpenPrice,
        isSellable,
        sortOrder: existingProd.sortOrder,
      })
    }
  }

  return {
    first,
    productId,
    hasVariants,
    prodIsActive,
    existingProd,
    existingProdSkus: existingProdSkuList,
    uomId: uom.id,
  }
}

/** Variant attribute ("Varian") setup for a variant product; a plain product gets an empty state. */
function planVariantAttribute(ctx: PlanContext, plan: ProductPlan): VariantAttrState {
  const { deps, lookups, acc } = ctx
  const state: VariantAttrState = { attrId: null, valMap: new Map(), nextSort: 0 }
  if (!plan.hasVariants) return state
  const existingAttr = lookups.existingAttrByProdId.get(plan.productId)
  if (existingAttr) {
    state.attrId = existingAttr.id
    state.valMap = lookups.existingAttrValsByAttrId.get(existingAttr.id) ?? new Map()
    state.nextSort = state.valMap.size
  } else {
    state.attrId = newIdFrom(deps)
    acc.attributesToCreate.push({
      id: state.attrId,
      productId: plan.productId,
      name: 'Varian',
      sortOrder: 0,
    })
  }
  return state
}

/**
 * Plans one SKU row (create / update / unchanged). Returns null when the SKU code belongs to another
 * product (error already collected); otherwise the SKU id and whether it is new.
 */
function planSkuRow(
  ctx: PlanContext,
  plan: ProductPlan,
  variant: VariantAttrState,
  row: ValidatedCatalogCsvRow,
  sIdx: number,
): { skuId: string; isNew: boolean } | null {
  const { col, summary, deps, lookups, acc, autoGroups } = ctx
  const { productId, hasVariants, prodIsActive, existingProd, existingProdSkus } = plan

  const matchedSkuByCode = lookups.existingSkuByCode.get(row.skuCode.toLowerCase())
  if (matchedSkuByCode && matchedSkuByCode.productId !== productId) {
    col.push(row.rowNumber, 'sku_code', 'DUPLICATE_SKU_CODE', 'import.error.duplicateSkuCode')
    return null
  }

  const existingSku =
    matchedSkuByCode ??
    (!hasVariants && existingProd ? existingProdSkus.find((s) => s.isDefault) : undefined)

  const skuId = existingSku?.id ?? newIdFrom(deps)
  if (!existingSku) {
    summary.sku!.create += 1
    if (!isAutoCodePlaceholder(row.skuCode)) {
      acc.expectedNewSkuCodes.push(row.skuCode)
    }
    const autoGroup = autoGroups.get(productId)
    if (autoGroup && row.skuDerived) {
      autoGroup.skuRules.push({
        skuId,
        kind: hasVariants ? 'variant' : 'product',
        variantLabel: hasVariants ? row.variantLabel : null,
      })
    }
    acc.skusToWrite.push({
      id: skuId,
      productId,
      skuCode: row.skuCode,
      variantLabel: hasVariants ? row.variantLabel : null,
      isDefault: !hasVariants,
      isActive: row.isActive,
      sortOrder: existingProdSkus.length + sIdx,
    })
    if (hasVariants && variant.attrId && row.variantLabel !== null) {
      const valKey = row.variantLabel.toLowerCase()
      let valId = variant.valMap.get(valKey)
      if (!valId) {
        valId = newIdFrom(deps)
        variant.valMap.set(valKey, valId)
        acc.attributeValuesToCreate.push({
          id: valId,
          attributeId: variant.attrId,
          value: row.variantLabel,
          sortOrder: variant.nextSort++,
        })
      }
      acc.skuAttributeLinksToCreate.push({
        id: newIdFrom(deps),
        skuId,
        attributeValueId: valId,
      })
    }
    return { skuId, isNew: true }
  }

  // On an inactive product the N says nothing about the SKU itself, so its stored flag stays.
  const nextSkuActive = prodIsActive ? row.isActive : existingSku.isActive
  if (existingSku.isActive && !nextSkuActive) acc.deactivatedSkus.push({ rowNumber: row.rowNumber, skuId })
  const sameSku =
    existingSku.variantLabel === (hasVariants ? row.variantLabel : null) &&
    existingSku.isActive === nextSkuActive
  if (sameSku) {
    summary.sku!.unchanged += 1
  } else {
    summary.sku!.update += 1
    acc.skusToWrite.push({
      id: skuId,
      productId,
      skuCode: existingSku.skuCode,
      variantLabel: hasVariants ? row.variantLabel : null,
      isDefault: existingSku.isDefault,
      isActive: nextSkuActive,
      sortOrder: existingSku.sortOrder,
    })
  }
  return { skuId, isNew: false }
}

/** Plans the base SKU-UOM of a SKU (create / update / unchanged) and returns its id. */
function planBaseSkuUom(
  ctx: PlanContext,
  uomId: string,
  skuId: string,
): { baseSkuUomId: string; existingBaseUom: SnapshotSkuUom | undefined } {
  const { summary, deps, lookups, acc } = ctx
  const existingBaseUom = lookups.existingBaseSkuUomBySkuId.get(skuId)
  let baseSkuUomId: string
  if (!existingBaseUom) {
    baseSkuUomId = newIdFrom(deps)
    summary.sku_uom!.create += 1
    acc.skuUomsToWrite.push({
      id: baseSkuUomId,
      skuId,
      uomId,
      conversionFactor: '1',
      isBase: true,
    })
  } else {
    baseSkuUomId = existingBaseUom.id
    if (existingBaseUom.uomId !== uomId) {
      summary.sku_uom!.update += 1
      acc.skuUomsToWrite.push({
        id: existingBaseUom.id,
        skuId,
        uomId,
        conversionFactor: '1',
        isBase: true,
      })
    } else {
      summary.sku_uom!.unchanged += 1
    }
  }
  return { baseSkuUomId, existingBaseUom }
}

/** Barcode list of the base UOM (BR-CAT-035): a null list keeps the stored barcodes as they are. */
function planBaseBarcodes(
  ctx: PlanContext,
  row: ValidatedCatalogCsvRow,
  base: { baseSkuUomId: string; existingBaseUom: SnapshotSkuUom | undefined },
): void {
  if (row.barcodes === null) return
  const { col, summary, deps, lookups, acc } = ctx
  const { baseSkuUomId, existingBaseUom } = base

  let conflict = false
  for (const b of row.barcodes) {
    const holder = lookups.barcodeHolderByKey.get(barcodeKey(b))
    if (holder && holder.skuUomId !== baseSkuUomId) {
      col.push(row.rowNumber, 'barcode', 'DUPLICATE_BARCODE', 'import.error.duplicateBarcode')
      conflict = true
    }
  }
  if (conflict) return

  const existingList = existingBaseUom
    ? (lookups.existingBarcodesBySkuUomId.get(existingBaseUom.id) ?? [])
    : []
  const bp = planBarcodeReplace(existingList, row.barcodes)
  for (const add of bp.toAdd) {
    acc.barcodesToAdd.push({ id: newIdFrom(deps), skuUomId: baseSkuUomId, ...add })
  }
  for (const rem of bp.toRemove) {
    acc.barcodesToRemove.push({
      id: rem.id,
      skuUomId: baseSkuUomId,
      barcode: rem.barcode,
      barcodeKey: rem.barcodeKey,
    })
    acc.barcodeRemovals.push({ row: row.rowNumber, skuCode: row.skuCode, barcode: rem.barcode })
  }
  if (bp.primaryOn !== null) acc.barcodePrimaryOn.push(bp.primaryOn)
  acc.barcodePrimaryOff.push(...bp.primaryOff)
  const s = summary.sku_uom_barcode!
  s.create += bp.toAdd.length
  s.update += (bp.primaryOn === null ? 0 : 1) + bp.primaryOff.length
  s.unchanged += bp.unchanged
  s.deactivate = (s.deactivate ?? 0) + bp.toRemove.length
}

/** Marks every unit of the row's SKU that would stay without a barcode; numbers are assigned at commit (BR-CAT-062). */
function planGeneratedBarcodes(
  ctx: PlanContext,
  plan: ProductPlan,
  row: ValidatedCatalogCsvRow,
  skuId: string,
  base: { baseSkuUomId: string; existingBaseUom: SnapshotSkuUom | undefined },
): void {
  if (!ctx.generateBarcodes) return
  const { summary, lookups, acc } = ctx
  const derivedIds = (lookups.existingSkuUomsBySkuId.get(skuId) ?? [])
    .filter((u) => !u.isBase)
    .map((u) => u.id)
  // A filled barcode cell writes the base unit's list, so only an empty cell leaves the base unit to us.
  const baseIds = row.barcodes === null ? [base.baseSkuUomId] : []
  const targets = [...baseIds, ...derivedIds].filter((id) => !lookups.existingBarcodesBySkuUomId.has(id))
  if (targets.length === 0) return
  const product = { productType: plan.first.productType, isActive: plan.prodIsActive }
  if (!canAutoBarcode(product, row.isActive)) {
    acc.barcodeSkippedSkuCount += 1
    return
  }
  for (const skuUomId of targets) {
    const isNewUnit = skuUomId === base.baseSkuUomId && !base.existingBaseUom
    acc.barcodesToGenerate.push({ skuUomId, isNewUnit })
  }
  summary.sku_uom_barcode!.create += targets.length
}

/** Default (all-outlet) price of the base UOM; a null price keeps the stored one. */
function planDefaultPrice(
  ctx: PlanContext,
  row: ValidatedCatalogCsvRow,
  skuId: string,
  uomId: string,
): void {
  if (row.defaultPrice === null) return
  const { summary, deps, lookups, acc } = ctx
  const existingPrice = lookups.existingDefaultPriceBySkuUom.get(`${skuId}:${uomId}`)
  if (!existingPrice) {
    summary.price_entry!.create += 1
    acc.pricesToWrite.push({
      id: newIdFrom(deps),
      skuId,
      uomId,
      outletId: null,
      price: row.defaultPrice,
      currency: 'IDR',
    })
  } else if (existingPrice.price !== row.defaultPrice) {
    summary.price_entry!.update += 1
    acc.pricesToWrite.push({
      id: existingPrice.id,
      skuId,
      uomId,
      outletId: null,
      price: row.defaultPrice,
      currency: 'IDR',
    })
  } else {
    summary.price_entry!.unchanged += 1
  }
}

export function planProductWrites(input: ImportPlanningInput): PlanAccumulator {
  const { rowsByProduct, summary, dbSnapshot } = input
  const ctx: PlanContext = {
    col: input.col,
    summary,
    deps: input.deps,
    mode: input.mode,
    generateBarcodes: input.generateBarcodes,
    lookups: buildPlanLookups(dbSnapshot),
    acc: createPlanAccumulator(),
    autoGroups: new Map(),
  }

  let prodIdx = 0
  for (const [productKey, pRows] of rowsByProduct) {
    const plan = planProductRecord(ctx, {
      productKey,
      pRows,
      prodIdx,
      uomByCode: dbSnapshot.uomByCode,
      resolvedCatIdByRow: input.resolvedCatIdByRow,
    })
    if (!plan) continue
    prodIdx += 1

    const variant = planVariantAttribute(ctx, plan)
    let newSkuCountForProd = 0

    for (let sIdx = 0; sIdx < pRows.length; sIdx += 1) {
      const row = pRows[sIdx]!
      const sku = planSkuRow(ctx, plan, variant, row, sIdx)
      if (!sku) continue
      if (sku.isNew) newSkuCountForProd += 1
      const base = planBaseSkuUom(ctx, plan.uomId, sku.skuId)
      planBaseBarcodes(ctx, row, base)
      planGeneratedBarcodes(ctx, plan, row, sku.skuId, base)
      planDefaultPrice(ctx, row, sku.skuId, plan.uomId)
    }

    if (plan.hasVariants && plan.existingProdSkus.length + newSkuCountForProd > 100) {
      ctx.col.push(plan.first.rowNumber, 'sku_code', 'VARIANT_LIMIT', 'import.error.variantLimit')
    }
  }

  summary.item_outlet_availability = {
    create: ctx.acc.newProductIds.length * dbSnapshot.activeOutletIds.length,
    update: 0,
    unchanged: 0,
  }
  return ctx.acc
}
/**
 * "Update" mode (BR-CAT-037 item 2): anything the plan would create becomes a row error.
 * Reports at most one error per row, preferring the outermost missing entity.
 */
export function rejectNewEntitiesInUpdateMode(input: {
  col: ErrorCollector
  rows: readonly ValidatedCatalogCsvRow[]
  newCategoryIds: ReadonlySet<string>
  resolvedCatIdByRow: ReadonlyMap<number, string>
  newProductCodes: ReadonlySet<string>
  newSkuCodes: ReadonlySet<string>
}): void {
  for (const row of input.rows) {
    const catId = input.resolvedCatIdByRow.get(row.rowNumber)
    if (catId !== undefined && input.newCategoryIds.has(catId)) {
      input.col.push(row.rowNumber, 'category', 'UNKNOWN_CATEGORY', 'import.error.unknownCategory')
      continue
    }
    if (input.newProductCodes.has(row.productCode.toLowerCase())) {
      input.col.push(row.rowNumber, 'product_code', 'UNKNOWN_PRODUCT', 'import.error.unknownProduct')
      continue
    }
    if (input.newSkuCodes.has(row.skuCode.toLowerCase())) {
      input.col.push(row.rowNumber, 'sku_code', 'UNKNOWN_SKU', 'import.error.unknownSku')
    }
  }
}
