import '@tanstack/react-start/server-only'

export { type CatalogActor, type CatalogServiceDeps } from './server/auth'
export {
  createDefaultAvailabilityForOutlet,
  type AvailabilityRow,
} from './server/availability.repo'
export {
  bulkSetAvailability,
  clearSkuOverride,
  listEffectiveVisibleSkusForOutlet,
  listOutletAvailabilityRows,
  saveAvailabilityAcrossOutlets,
  setProductAvailability,
  setSkuOverride,
  type BulkSetAvailabilityInput,
  type ClearSkuOverrideInput,
  type SaveAvailabilityAcrossOutletsInput,
  type SetProductAvailabilityInput,
  type SetSkuOverrideInput,
} from './server/availability.service'
export { type CategoryRow } from './server/category.repo'
export { catalogFeedSources } from './server/feed'
export { catalogFnbFeedSources } from './server/feed-fnb'
export {
  type ModifierGroupRow,
  type ModifierIngredientDetailRow,
  type ModifierRow,
} from './server/modifier.repo'
export {
  clearModifierSkuOverride,
  listSkuModifierOptions,
  setModifierSkuOverride,
} from './server/modifier-override.service'
export {
  bulkLinkModifierGroup,
  computeGroupNegativeDeltaWarning,
  createModifier,
  createModifierGroup,
  deleteModifier,
  deleteModifierGroup,
  linkModifierGroupProduct,
  listModifierGroups,
  listProductModifierGroups,
  setModifierOutletBlocks,
  unlinkModifierGroupProduct,
  updateModifier,
  updateModifierGroup,
} from './server/modifier.service'
export {
  getRecipeForMenuSku,
  registerRecipeCostReaderPort,
  saveRecipe,
  searchIngredientOptions,
  clearRecipes,
  type RecipeCostReaderPort,
} from './server/recipe.service'
export {
  getSkuPickerOptionsByIds,
  searchSkuPickerRows,
  type SkuPickerSearchParams,
} from './server/sku-picker.repo'
export {
  createCategory,
  deleteCategory,
  getDualTaxState,
  listCategories,
  listCategoriesWithoutTax,
  updateCategory,
} from './server/category.service'
export { listUntaxedCategoryNames } from './server/category.repo'
export {
  __clearHasTransactionsPortForTests,
  __clearOpenBillsBySkuReaderPortForTests,
  __clearPendingStockDocsReaderPortForTests,
  __clearSkuStockReaderPortForTests,
  registerHasTransactionsPort,
  registerOpenBillsBySkuReaderPort,
  registerPendingStockDocsReaderPort,
  registerSkuStockReaderPort,
  type HasTransactionsPort,
  type OpenBillWithSkuRow,
  type PendingStockDocRow,
  type SkuStockRow,
} from './server/ports'
export { openCatalogExport, type CatalogExportFilter, type CatalogExportRequest } from './server/export'
export {
  commitAvailabilityImport,
  previewAvailabilityImport,
} from './server/import/availability-import'
export {
  commitCatalogImport,
  previewCatalogImport,
} from './server/import/catalog-import'
export {
  __clearImportPlansForTests,
  getIdempotentImportResult,
  storeIdempotentImportResult,
} from './server/import/plan-cache'
export { commitPriceImport, previewPriceImport } from './server/import/price-import'
export { withImportSyncWarning } from './server/import/sync-warning'
export { commitRecipeImport, previewRecipeImport } from './server/import/recipe-import'
export { estimateOptionCostsForPairs, type OptionCostPair } from './server/option-cost-report.service'
export { commitUomImport, previewUomImport } from './server/import/uom-import'
export type {
  CommitImportResult,
  EntityDiffCounts,
  ImportBarcodeRemoval,
  ImportKind,
  ImportReport,
  ImportRowErrorCode,
  RowError,
} from './server/import/types'
export {
  getAdminProductDetail,
  getAvailabilityMatrix,
  getPriceMatrix,
  listAdminProducts,
  type AdminProductDetail,
  type AdminProductListItem,
  type AdminProductListResult,
  type AvailabilityMatrixResult,
  type AvailabilityMatrixRow,
  type PriceMatrixResult,
  type PriceMatrixRow,
} from './server/query.service'
export { type PriceEntryRow } from './server/price.repo'
export {
  clearOutletPrice,
  getEffectivePrice,
  listPricesForSku,
  setPrice,
  setPricesAcrossOutlets,
  setPricesBulk,
  type ClearOutletPriceInput,
  type GetEffectivePriceInput,
  type SetPriceInput,
  type SetPricesAcrossOutletsInput,
  type SetPricesBulkInput,
} from './server/price.service'
export { findProductsByName, suggestProductCode } from './server/product-code.service'
export { type ProductRow } from './server/product.repo'
export {
  createProduct,
  getProductById,
  listProducts,
  previewProductCodeChange,
  updateProduct,
  type CreateProductResult,
} from './server/product.service'
export {
  attributeValue,
  category,
  itemOutletAvailability,
  priceEntry,
  product,
  productAttribute,
  sku,
  skuAttributeValue,
  skuUom,
  uom,
} from './server/schema'
export {
  modifier,
  modifierGroup,
  modifierGroupProduct,
  modifierIngredient,
  modifierOutletBlock,
  recipeItem,
} from './server/schema-fnb'
export {
  addBarcode,
  checkBarcode,
  generateBarcode,
  removeBarcode,
  setPrimaryBarcode,
  type BarcodeCheckResult,
} from './server/barcode.service'
export { type SkuUomBarcodeRow } from './server/sku-uom-barcode.repo'
export { type SkuUomRow } from './server/sku-uom.repo'
export {
  addSkuUom,
  listSkuUoms,
  removeSkuUom,
  updateSkuUom,
  type AddSkuUomInput,
  type UpdateSkuUomInput,
} from './server/sku-uom.service'
export { type UomRow } from './server/uom.repo'
export {
  DEFAULT_UOMS,
  createUom,
  deleteUom,
  listUoms,
  seedDefaultUoms,
  updateUom,
} from './server/uom.service'
export {
  type AttributeValueRow,
  type ProductAttributeRow,
  type SkuAttributeValueRow,
  type SkuRow,
} from './server/variant.repo'
export {
  addAttributeValue,
  listProductVariants,
  previewAttributeValueRename,
  removeAttributeValue,
  renameAttributeValue,
  updateSku,
  type AddAttributeValueInput,
  type ProductVariantsView,
  type RemoveAttributeValueInput,
  type UpdateSkuInput,
} from './server/variant.service'
export { convertToSingle, convertToVariants, previewConvertToSingle } from './server/variant-convert.service'
export { reportUnknownBarcodesCommandHandler } from './server/report-unknown-barcodes.command'
export { listLabelRows } from './server/label.service'
export {
  applyUnknownBarcodeAction,
  listUnknownBarcodes,
  recordBackOfficeUnknownBarcode,
} from './server/unknown-barcode.service'
export {
  filterMissingCatalogRefs,
  findMissingModifierId,
  getCurrentPrice,
  getCurrentPrices,
  getEffectiveAvailabilityRow,
  getEffectiveAvailabilityRows,
  getModifierIngredients,
  getModifierSkuOverrides,
  getProductSkuState,
  type ModifierIngredientAdjustment,
  getProductSkuStates,
  getRecipeFor,
  getSkuProductTypes,
} from './server/catalog-read.repo'
export { CsvImportError, parseCsv } from './server/csv/parse-csv'
