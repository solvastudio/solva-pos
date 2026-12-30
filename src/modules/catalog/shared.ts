import { z } from 'zod'
import {
  CATEGORY_TAX_CODE,
  UNKNOWN_BARCODE_STATUS,
  type CategoryTaxCode,
  type UnknownBarcodeStatus,
} from '~/lib/contracts'

export const PRODUCT_TYPES = ['RETAIL', 'MENU_FNB'] as const
export type ProductType = (typeof PRODUCT_TYPES)[number]

export const AVAILABILITY_STATUSES = ['AVAILABLE', 'UNAVAILABLE'] as const
export type AvailabilityStatus = (typeof AVAILABILITY_STATUSES)[number]

export * from './domain/availability'
export * from './domain/barcode'
export * from './domain/csv-columns'
export * from './domain/ean-encode'
export * from './domain/effective-tax'
export * from './domain/price'
export * from './domain/price-adjust'
export * from './domain/product-code'
export * from './domain/recipe'
export * from './domain/search-tokens'
export * from './domain/sku-code'
export * from './domain/sku-picker-search'
export * from './domain/uom-factor'
export * from './domain/variants'
import type { CsvKind, ImportMode } from './domain/csv-columns'
import type { AttributeValueRenamePlan, SkuCodeRenamePlan } from './domain/sku-code'
import { BARCODE_MAX_LENGTH } from './domain/barcode'
import { SKU_PICKER_BY_IDS_MAX, SKU_PICKER_MAX_OFFSET } from './domain/sku-picker-search'

export const createCategorySchema = z.object({
  parentId: z.string().uuid().nullable().optional(),
  name: z.string().trim().min(1).max(80),
  sortOrder: z.number().int().default(0),
  taxCode: z.enum(CATEGORY_TAX_CODE).nullable().optional(),
})

export const updateCategorySchema = z.object({
  id: z.string().uuid(),
  parentId: z.string().uuid().nullable().optional(),
  name: z.string().trim().min(1).max(80).optional(),
  sortOrder: z.number().int().optional(),
  taxCode: z.enum(CATEGORY_TAX_CODE).nullable().optional(),
})

export const createUomSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[a-z0-9]{1,12}$/),
  /** Optional; empty or missing falls back to the code (`pcs` needs no separate name). */
  name: z.string().trim().max(80).optional(),
  allowFraction: z.boolean().default(false),
})

export const updateUomSchema = z.object({
  id: z.string().uuid(),
  code: z
    .string()
    .trim()
    .regex(/^[a-z0-9]{1,12}$/)
    .optional(),
  /** Empty string resets the name to the code. */
  name: z.string().trim().max(80).optional(),
  allowFraction: z.boolean().optional(),
})

export const attributeInputSchema = z.object({
  name: z.string().trim().min(1).max(40),
  values: z.array(z.string().trim().min(1).max(40)).min(1),
})

export const convertToVariantsSchema = z.object({
  productId: z.string().uuid(),
  attributes: z.array(attributeInputSchema).min(1).max(3),
  /** For each attribute, the index of the value the existing SKU becomes (BR-CAT-028). */
  existingSkuValueIndexes: z.array(z.number().int().min(0)).min(1).max(3),
})

export type ConvertToVariantsInput = z.input<typeof convertToVariantsSchema>

export interface ConvertToVariantsResult {
  createdSkuIds: string[]
  version: number
}

export const convertToSingleSchema = z.object({
  productId: z.string().uuid(),
})

export type ConvertToSingleBlockReason = 'NOT_VARIANT' | 'ACTIVE_SKU_COUNT' | 'SKU_CODE_TOO_LONG'

export interface ConvertToSinglePreview {
  canConvert: boolean
  blockReason: ConvertToSingleBlockReason | null
  activeSkuCount: number
  remainingSku: { id: string; skuCode: string; variantLabel: string | null } | null
  /** Product code after conversion (= remaining SKU code), or null when blocked. */
  newProductCode: string | null
  /** SKU overrides of the remaining SKU folded into product-level rows. */
  foldedOverrideCount: number
  stockWarnings: Array<{ skuCode: string; outletCode: string; qty: string }>
}

export interface ConvertToSingleResult {
  version: number
}

/** Barcode text; '|' separates barcodes in the CSV column (BR-CAT-035), so it cannot be part of one. */
export const barcodeTextSchema = z
  .string()
  .trim()
  .min(1)
  .max(BARCODE_MAX_LENGTH)
  .regex(/^[^|]*$/, 'admin.catalog.barcodeSeparatorNotAllowed')

export const createProductSchema = z.object({
  categoryId: z.string().uuid(),
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9\-_.]{1,30}$/),
  /** `auto` = the code is still the generated suggestion (BR-CAT-049); only then does saving raise the counter. */
  codeSource: z.enum(['auto', 'manual']).default('manual'),
  name: z.string().trim().min(1).max(160),
  productType: z.enum(PRODUCT_TYPES).default('RETAIL'),
  hasVariants: z.boolean().default(false),
  baseUomId: z.string().uuid(),
  trackStock: z.boolean().default(true),
  taxable: z.boolean().default(true),
  taxCode: z.enum(['PPN', 'PB1']).nullable().optional(),
  isActive: z.boolean().default(true),
  isOpenPrice: z.boolean().default(false),
  isSellable: z.boolean().optional(),
  sortOrder: z.number().int().default(0),
  barcode: barcodeTextSchema.nullable().optional(),
  attributes: z.array(attributeInputSchema).max(3).optional(),
  excludeOutletIds: z.array(z.string().uuid()).optional(),
})

export const previewProductCodeChangeSchema = z.object({
  productId: z.string().uuid(),
  newCode: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9\-_.]{1,30}$/),
})

export interface ProductCodeChangePreview {
  hasVariants: boolean
  plan: SkuCodeRenamePlan
}

export const suggestProductCodeSchema = z.object({
  name: z.string().trim().min(1).max(160),
})

export interface ProductCodeSuggestion {
  code: string
}

export const findProductsByNameSchema = z.object({
  name: z.string().trim().min(1).max(160),
  /** The product being edited; it never counts as its own duplicate. */
  excludeProductId: z.string().uuid().optional(),
})

/** Products (not deleted, active or not) sharing a name; `firstCode` is the smallest matching code (BR-CAT-050). */
export interface ProductNameMatches {
  total: number
  firstCode: string | null
}

export const previewAttributeValueRenameSchema = z.object({
  productId: z.string().uuid(),
  attributeValueId: z.string().uuid(),
  value: z.string().trim().min(1).max(40),
})

export const renameAttributeValueSchema = previewAttributeValueRenameSchema.extend({
  /** Also rename SKU codes that still equal their generated code (BR-CAT-030). */
  renameSkuCodes: z.boolean(),
})

export type RenameAttributeValueInput = z.input<typeof renameAttributeValueSchema>

export interface AttributeValueRenamePreview {
  oldValue: string
  plan: AttributeValueRenamePlan
}

export const updateProductSchema = z.object({
  id: z.string().uuid(),
  categoryId: z.string().uuid().optional(),
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9\-_.]{1,30}$/)
    .optional(),
  name: z.string().trim().min(1).max(160).optional(),
  productType: z.enum(PRODUCT_TYPES).optional(),
  baseUomId: z.string().uuid().optional(),
  trackStock: z.boolean().optional(),
  taxable: z.boolean().optional(),
  taxCode: z.enum(['PPN', 'PB1']).nullable().optional(),
  isActive: z.boolean().optional(),
  isOpenPrice: z.boolean().optional(),
  isSellable: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
  /** Variant products only: also rename SKU codes that carry the old prefix (BR-CAT-024). */
  renameSkuPrefix: z.boolean().optional(),
})

export type CreateCategoryInput = z.input<typeof createCategorySchema>
export type UpdateCategoryInput = z.input<typeof updateCategorySchema>
export type CreateUomInput = z.input<typeof createUomSchema>
export type UpdateUomInput = z.input<typeof updateUomSchema>
export type CreateProductInput = z.input<typeof createProductSchema>
export type UpdateProductInput = z.input<typeof updateProductSchema>

export interface CategoryView {
  id: string
  parentId: string | null
  name: string
  sortOrder: number
  taxCode: CategoryTaxCode | null
}

export interface UomView {
  id: string
  code: string
  name: string
  allowFraction: boolean
}

export interface ProductView {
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
}

export interface SkuView {
  id: string
  productId: string
  skuCode: string
  variantLabel: string | null
  isDefault: boolean
  isActive: boolean
  sortOrder: number
}

export interface SkuUomView {
  id: string
  skuId: string
  uomId: string
  conversionFactor: string
  isBase: boolean
}

export interface SkuUomBarcodeView {
  id: string
  skuUomId: string
  barcode: string
  isPrimary: boolean
  sortOrder: number
}

export interface PriceEntryView {
  id: string
  skuId: string
  uomId: string
  outletId: string | null
  price: number
  currency: string
}

export interface AvailabilityEntryView {
  id: string
  outletId: string
  productId: string
  skuId: string | null
  status: AvailabilityStatus
  changedAt: string
}

export interface OutletSummaryView {
  id: string
  code: string
  name: string
  isActive: boolean
}

/** Why a result row matched the search text, shown as "Cocok: …" (BR-CAT-057). */
export interface ProductSearchMatch {
  skuId: string
  skuCode: string
  variantLabel: string | null
  skuIsActive: boolean
  /** Original spelling of the matched barcode; null when the match came from the SKU code. */
  barcode: string | null
  /** Code of the unit that owns the matched barcode; null when the match came from the SKU code. */
  uomCode: string | null
}

export interface AdminProductListItem {
  id: string
  code: string
  name: string
  categoryId: string
  categoryPath: string
  productType: ProductType
  skuCount: number
  priceRange: { min: number; max: number } | null
  availability: { available: number; total: number }
  isActive: boolean
  isSellable: boolean
  /** Set only while a search text matches one specific SKU of this product. */
  matched: ProductSearchMatch | null
}

export interface AdminProductListResult {
  items: AdminProductListItem[]
  total: number
  page: number
  pageSize: number
}

export interface AdminProductDetail {
  product: ProductView
  attributes: Array<{
    attribute: { id: string; productId: string; name: string; sortOrder: number }
    values: Array<{ id: string; attributeId: string; value: string; sortOrder: number }>
  }>
  skus: SkuView[]
  skuAttributeLinks: Array<{ skuId: string; attributeValueId: string }>
  skuUoms: SkuUomView[]
  barcodes: SkuUomBarcodeView[]
  prices: PriceEntryView[]
  availability: AvailabilityEntryView[]
  outlets: OutletSummaryView[]
  recipeItemCount: number
  modifierGroupLinkCount: number
}

export interface PriceMatrixRow {
  productId: string
  productCode: string
  productName: string
  categoryPath: string
  isOpenPrice: boolean
  skuId: string
  skuCode: string
  variantLabel: string | null
  uomId: string
  uomCode: string
  uomName: string
  isBase: boolean
  defaultPrice: number | null
  outletPrices: Record<string, number | null>
}

export interface PriceMatrixResult {
  rows: PriceMatrixRow[]
  outlets: OutletSummaryView[]
  canEditDefault: boolean
  total: number
  page: number
  pageSize: number
}

export interface AvailabilityMatrixRow {
  productId: string
  productCode: string
  productName: string
  categoryPath: string
  isActive: boolean
  skus: Array<{
    id: string
    skuCode: string
    variantLabel: string | null
    isActive: boolean
  }>
  productStatuses: Record<string, AvailabilityStatus>
  skuOverrides: Record<string, AvailabilityStatus>
  effectiveCounts: Record<string, { available: number; total: number }>
  /** Set only while a search text matches one specific SKU of this product. */
  matched: ProductSearchMatch | null
}

export interface AvailabilityMatrixResult {
  rows: AvailabilityMatrixRow[]
  outlets: OutletSummaryView[]
  scopedOutletIds: string[] | null
  total: number
  page: number
  pageSize: number
}

/** Import kinds wired to the import server functions. */
export type ImportKind = CsvKind

export type ImportRowErrorCode =
  | 'REQUIRED'
  | 'INVALID_FORMAT'
  | 'UNKNOWN_UOM'
  | 'UNKNOWN_OUTLET'
  | 'UNKNOWN_SKU'
  | 'UNKNOWN_PRODUCT'
  | 'UNKNOWN_CATEGORY'
  | 'DUPLICATE_BARCODE'
  | 'DUPLICATE_SKU_CODE'
  | 'DUPLICATE_ROW'
  | 'CATEGORY_DEPTH'
  | 'VARIANT_LIMIT'
  | 'BASE_UOM_LOCKED'
  | 'PRICE_RANGE'
  | 'OUTLET_OUT_OF_SCOPE'
  | 'SKU_CODE_MISMATCH'
  | 'VARIANT_MODE_LOCKED'
  | 'BARCODE_LIMIT'
  | 'SKU_OVERRIDE_NEEDS_VARIANTS'
  | 'FACTOR_CHANGE_NOT_ALLOWED'
  | 'ITEM_INACTIVE'
  | 'TYPE_CHANGE_BLOCKED'
  | 'INGREDIENT_IN_USE'
  | 'FNB_NOT_ALLOWED'
  | 'SELLABLE_RETAIL_ONLY'
  | 'CATEGORY_TAX_REQUIRED'
  | 'PRODUCT_EXISTS'
  | 'SKU_UOM_EXISTS'
  | 'PRODUCT_NAME_EXISTS'
  | 'RECIPE_ITEM_EXISTS'
  | 'RECIPE_ITEM_MISSING'
  | 'MENU_NOT_FNB'
  | 'MULTI_LEVEL_RECIPE'
  | 'SELF_INGREDIENT'

/** Values for the placeholders of a row error message, e.g. the unit or category name. */
export type ImportErrorParams = Record<string, string>

/** One problem of one CSV row. */
export interface ImportRowProblem {
  column: string
  messageKey: string
  params?: ImportErrorParams
}

export interface RowError {
  /** 1-based CSV line; 1 = header row (file-level problems such as an unknown outlet column). */
  row: number
  column: string
  code: ImportRowErrorCode
  messageKey: string
  params?: ImportErrorParams
}

export interface EntityDiffCounts {
  create: number
  update: number
  unchanged: number
  deactivate?: number
}

export interface ImportBarcodeRemoval {
  row: number
  skuCode: string
  barcode: string
}

/** One data row with its original cells, for the downloadable error file; `errors` is empty when the row is fine. */
export interface ImportErrorFileRow {
  row: number
  cells: string[]
  errors: ImportRowProblem[]
}

/** Every data row of a rejected file (not capped), so the user can fix it and re-import it whole (BR-CAT-037 item 9). */
export interface ImportErrorFile {
  headers: string[]
  rows: ImportErrorFileRow[]
}

/** Shown when an import changes more rows than `LARGE_IMPORT_WARNING_THRESHOLD`. */
export interface ImportSyncWarning {
  changeCount: number
  activeDeviceCount: number
}

/** Rows rejected only because they do not fit the chosen import mode (BR-CAT-037 item 2). */
export interface ImportModeMismatch {
  mode: ImportMode
  rowCount: number
}

/** One cause of rejected rows, counted over every error and not only the listed ones (BR-CAT-055). */
export interface ImportErrorGroup extends ImportRowProblem {
  rowCount: number
  /** The first CSV lines with this problem, lowest first. */
  exampleRows: number[]
}

export interface ImportReport {
  valid: boolean
  token?: string
  warnings: string[]
  errors: RowError[]
  totalErrors: number
  summary: Record<string, EntityDiffCounts>
  barcodeRemovals?: ImportBarcodeRemoval[]
  errorFile?: ImportErrorFile
  errorGroups?: ImportErrorGroup[]
  syncWarning?: ImportSyncWarning
  modeMismatch?: ImportModeMismatch
  /** Number of products that will get an automatic code at commit (BR-CAT-051); absent when none. */
  autoCodeCount?: number
  /** Internal barcodes that commit will create (BR-CAT-062); present only when the option was ticked. */
  generatedBarcodeCount?: number
  /** SKUs that needed a barcode but were skipped (F&B menu or inactive); present only when ticked. */
  barcodeSkippedSkuCount?: number
}

export interface CommitImportResult {
  version: number | null
  versionBumped: boolean
  created: Record<string, number>
  updated: Record<string, number>
  unchanged: Record<string, number>
  /** Final codes of the products that were auto-coded by this import (BR-CAT-051); absent when none. */
  autoCodes?: Array<{ name: string; code: string }>
}

export type FeatureFlagJson =
  | string
  | number
  | boolean
  | null
  | FeatureFlagJson[]
  | { [key: string]: FeatureFlagJson }

export interface FeatureFlagView {
  id: string
  flagKey: string
  enabled: boolean
  params: Record<string, FeatureFlagJson> | null
  note: string | null
}

export interface ModifierIngredientView {
  id: string
  modifierId: string
  ingredientSkuId: string
  ingredientSkuCode: string
  ingredientProductName: string
  ingredientVariantLabel: string | null
  uomCode: string
  adjustType: 'ADD' | 'REDUCE' | 'REMOVE' | 'REPLACE'
  qty: string | null
  replacementSkuId: string | null
  replacementSkuCode: string | null
  replacementProductName: string | null
  replacementVariantLabel: string | null
  replacementUomCode: string | null
}

export interface ModifierView {
  id: string
  modifierGroupId: string
  name: string
  priceDelta: number
  isActive: boolean
  sortOrder: number
  version: number
  deletedAt: string | null
  ingredients: ModifierIngredientView[]
  /** Number of menu SKUs whose recipe cannot absorb this option's REDUCE rows (BR-RCP-008); set on product views only. */
  reduceExceedsRecipeSkuCount?: number
  /** Extra ingredient cost per portion; null when unknown or hidden. Set on product views only (BR-HPP-023). */
  costDelta?: number | null
  /** `priceDelta - costDelta`; null when unknown or hidden. */
  margin?: number | null
  /** Outlets where this option is not offered (BR-FNB-019); empty = available everywhere. */
  unavailableOutletIds: string[]
  /** Pre-selected option of a SINGLE group (BR-FNB-020). */
  isDefault: boolean
  /** Highest quantity a cashier may pick (BR-FNB-021); 1 for SINGLE groups. */
  maxQty: number
  /** Active SKUs that override this option's ingredients (BR-RCP-010). */
  overrideSkuCount: number
}

/** One option of a menu product with its default and per-SKU override ingredients (BR-RCP-010). */
export interface SkuModifierOptionView {
  modifierId: string
  modifierGroupId: string
  groupName: string
  modifierName: string
  isActive: boolean
  /** Ingredients defined on the option itself. */
  defaultIngredients: ModifierIngredientView[]
  /** `null` = the SKU follows the default list; an array (possibly empty) = the SKU has an override. */
  overrideIngredients: ModifierIngredientView[] | null
}

export interface ModifierGroupView {
  id: string
  name: string
  selectionType: 'SINGLE' | 'MULTI'
  minSelect: number
  maxSelect: number | null
  isActive: boolean
  version: number
  deletedAt: string | null
  modifiers: ModifierView[]
  linkedProductCount: number
}

export interface ModifierGroupProductView {
  id: string
  modifierGroupId: string
  productId: string
  sortOrder: number
  version: number
  deletedAt: string | null
}

export interface ProductModifierGroupView {
  linkId: string
  modifierGroupId: string
  name: string
  selectionType: 'SINGLE' | 'MULTI'
  minSelect: number
  maxSelect: number | null
  isActive: boolean
  sortOrder: number
  modifiers: ModifierView[]
  negativeDeltaWarning: boolean
  /** Active, non-deleted products that link this group (includes the product being viewed). */
  linkedProductCount: number
  /** Active SKUs of the viewed product that have no recipe; same value on every group of the product. */
  productSkusWithoutRecipe: number
  /** False when the actor lacks `inventory.view_cost`: option cost and margin fields are hidden (BR-HPP-022). */
  costVisible: boolean
}

export interface RecipeItemView {
  id: string
  menuSkuId: string
  ingredientSkuId: string
  ingredientSkuCode: string
  ingredientProductName: string
  ingredientVariantLabel: string | null
  ingredientTrackStock: boolean
  uomCode: string
  qty: string
  estimatedUnitCost: number | null
  estimatedLineCost: number | null
}

/** One unit of a SKU in a picker row; `factor` is the canonical decimal string of the conversion factor. */
export interface SkuPickerUom {
  uomId: string
  uomCode: string
  factor: string
  isBase: boolean
}

/** One row of the SKU picker dialog (BR-CAT-058). */
export interface SkuPickerOption {
  skuId: string
  skuCode: string
  /** Variant text such as "L / Abu"; null for a product without variants. */
  variantLabel: string | null
  productId: string
  productName: string
  productType: ProductType
  trackStock: boolean
  taxable: boolean
  baseUomId: string
  baseUomCode: string
  /** Active units of the SKU, base unit first. */
  uoms: SkuPickerUom[]
  hasDormantRecipe: boolean
}

/** One page of picker results. */
export interface SkuPickerPage {
  items: SkuPickerOption[]
  /** True when at least one more row exists after this page. */
  hasMore: boolean
  /** SKU that owns the barcode equal to the search text, only when that SKU is in `items`; else null. */
  exactSkuId: string | null
}

/** Input shared by every picker search server function. */
export const skuPickerSearchInputSchema = z.object({
  search: z.string().max(200).optional(),
  offset: z.number().int().min(0).max(SKU_PICKER_MAX_OFFSET).optional(),
})

/** Ingredient search (recipe and modifier pickers); `excludeMenuSkuId` hides the menu SKU being edited. */
export const ingredientPickerSearchInputSchema = skuPickerSearchInputSchema.extend({
  excludeMenuSkuId: z.string().uuid().optional(),
})

/** Stock document search: `STOCK` = SKUs that may hold stock, `MENU` = F&B menu SKUs (waste-from-menu). */
export const stockPickerSearchInputSchema = skuPickerSearchInputSchema.extend({
  kind: z.enum(['STOCK', 'MENU']),
})

/** Fetch picker rows for known SKU ids (lines already on a form). */
export const skuOptionsByIdsInputSchema = z.object({
  skuIds: z.array(z.string().uuid()).max(SKU_PICKER_BY_IDS_MAX),
})

export interface MenuRecipeResult {
  menuSkuId: string
  items: RecipeItemView[]
  estimatedTotalCost: number | null
  /** False when the actor lacks `inventory.view_cost`: every cost field is then null (BR-HPP-022). */
  costVisible: boolean
  warnings: { code: 'INGREDIENT_NOT_TRACKED'; ingredientSkuId: string; message: string }[]
}

export interface UnknownBarcodeView {
  id: string
  outletId: string
  barcode: string
  scanCount: number
  firstSeenAt: string
  lastSeenAt: string
  status: UnknownBarcodeStatus
}

export const listUnknownBarcodesSchema = z.object({
  status: z.enum(UNKNOWN_BARCODE_STATUS).default('OPEN'),
  outletId: z.string().uuid().optional(),
})

export const unknownBarcodeActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('ignore'), id: z.string().uuid() }),
  z.object({ action: z.literal('register'), id: z.string().uuid(), skuId: z.string().uuid() }),
])

export type ListUnknownBarcodesInput = z.input<typeof listUnknownBarcodesSchema>
export type UnknownBarcodeActionInput = z.input<typeof unknownBarcodeActionSchema>

export const listLabelRowsSchema = z.object({
  outletId: z.string().uuid(),
  search: z.string().trim().max(100).optional(),
  categoryId: z.string().uuid().optional(),
  type: z.enum(PRODUCT_TYPES).optional(),
  sellable: z.enum(['YES', 'NO']).optional(),
})

export type ListLabelRowsInput = z.input<typeof listLabelRowsSchema>

export interface LabelRowView {
  skuUomId: string
  productName: string
  variantLabel: string | null
  skuCode: string
  uomCode: string
  /** Primary barcode of the (SKU, unit); null = cannot be printed. */
  barcode: string | null
  /** Effective outlet price; null when no price is set or the product uses open price. */
  price: number | null
}

export interface PrintableLabelRows {
  /** Matching rows that have a barcode. */
  total: number
  /** Empty when `total` exceeds LABEL_MAX_TOTAL: that many can never be printed at once. */
  rows: LabelRowView[]
}

/** Max rows returned for one search; owners narrow the search to find more. */
export const LABEL_ROWS_LIMIT = 200
/** Max labels per row and per print run (keeps the print preview responsive). */
export const LABEL_MAX_PER_ROW = 999
export const LABEL_MAX_TOTAL = 2400
export const LABELS_PER_PAGE = 24
