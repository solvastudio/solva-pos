import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import {
  checkBarcode,
  findProductsByName,
  getAdminProductDetail,
  getAvailabilityMatrix,
  getDualTaxState,
  getPriceMatrix,
  listAdminProducts,
  listCategories,
  listLabelRows,
  listPrintableLabelRows,
  listUnknownBarcodes,
  listUoms,
  previewAttributeValueRename,
  previewConvertToSingle,
  previewProductCodeChange,
  suggestProductCode,
  type AdminProductDetail,
  type AdminProductListResult,
  type AvailabilityMatrixResult,
  type BarcodeCheckResult,
  type CategoryRow,
  type PriceMatrixResult,
  type UomRow,
} from '~/modules/catalog/public'
import {
  PRODUCT_TYPES,
  listLabelRowsSchema,
  listUnknownBarcodesSchema,
  previewAttributeValueRenameSchema,
  convertToSingleSchema,
  previewProductCodeChangeSchema,
  findProductsByNameSchema,
  suggestProductCodeSchema,
  type AttributeValueRenamePreview,
  type ConvertToSinglePreview,
  type FeatureFlagJson,
  type FeatureFlagView,
  type LabelRowView,
  type PrintableLabelRows,
  type ProductCodeChangePreview,
  type ProductCodeSuggestion,
  type ProductNameMatches,
  type UnknownBarcodeView,
} from '~/modules/catalog/shared'
import { listFeatureFlags } from '~/modules/identity/public'
import { requireAnyPermission, requirePermission } from '~/server/auth/auth-middleware'
import { publicErrorMiddleware } from '../middleware'

const listProductsInputSchema = z.object({
  search: z.string().max(100).optional(),
  categoryId: z.string().uuid().optional(),
  type: z.enum(PRODUCT_TYPES).optional(),
  sellable: z.enum(['YES', 'NO']).optional(),
  sort: z.enum(['name', 'category', 'skus']).optional(),
  dir: z.enum(['asc', 'desc']).optional(),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(50),
})

const getProductInputSchema = z.object({
  id: z.string().uuid(),
})

const priceMatrixInputSchema = z.object({
  search: z.string().max(100).optional(),
  categoryId: z.string().uuid().optional(),
  onlyMissing: z.boolean().default(false),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(100),
})

const availabilityMatrixInputSchema = z.object({
  search: z.string().max(100).optional(),
  categoryId: z.string().uuid().optional(),
  onlyExceptions: z.boolean().default(false),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(50),
})

const checkBarcodeInputSchema = z.object({
  barcode: z.string().trim().min(1).max(64),
  skuUomId: z.string().uuid().optional(),
})

export const listProductsFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => listProductsInputSchema.parse(raw ?? {}))
  .middleware([publicErrorMiddleware, requireAnyPermission('catalog.view', 'catalog.manage')])
  .handler(async ({ data, context }): Promise<AdminProductListResult> => {
    return listAdminProducts(context.auth, data)
  })

export const getProductFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => getProductInputSchema.parse(raw))
  .middleware([publicErrorMiddleware, requireAnyPermission('catalog.view', 'catalog.manage')])
  .handler(async ({ data, context }): Promise<AdminProductDetail | null> => {
    return getAdminProductDetail(context.auth, data.id)
  })

export const getPriceMatrixFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => priceMatrixInputSchema.parse(raw ?? {}))
  .middleware([publicErrorMiddleware, requirePermission('catalog.manage')])
  .handler(async ({ data, context }): Promise<PriceMatrixResult> => {
    return getPriceMatrix(context.auth, data)
  })

export const getAvailabilityMatrixFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => availabilityMatrixInputSchema.parse(raw ?? {}))
  .middleware([publicErrorMiddleware, requirePermission('catalog.manage')])
  .handler(async ({ data, context }): Promise<AvailabilityMatrixResult> => {
    return getAvailabilityMatrix(context.auth, data)
  })

export const listCategoriesFn = createServerFn({ method: 'GET' })
  .middleware([publicErrorMiddleware, requireAnyPermission('catalog.view', 'catalog.manage')])
  .handler(async ({ context }): Promise<CategoryRow[]> => {
    return listCategories(context.auth)
  })

export const getDualTaxStateFn = createServerFn({ method: 'GET' })
  .middleware([publicErrorMiddleware, requireAnyPermission('catalog.view', 'catalog.manage')])
  .handler(async ({ context }): Promise<{ hasDualTaxOutlet: boolean }> => {
    return getDualTaxState(context.auth)
  })

export const listUomsFn = createServerFn({ method: 'GET' })
  .middleware([publicErrorMiddleware, requireAnyPermission('catalog.view', 'catalog.manage')])
  .handler(async ({ context }): Promise<UomRow[]> => {
    return listUoms(context.auth)
  })

export const checkBarcodeFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => checkBarcodeInputSchema.parse(raw))
  .middleware([publicErrorMiddleware, requireAnyPermission('catalog.view', 'catalog.manage')])
  .handler(async ({ data, context }): Promise<BarcodeCheckResult> => {
    return checkBarcode(context.auth, data)
  })

export const previewProductCodeChangeFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => previewProductCodeChangeSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('catalog.manage')])
  .handler(async ({ data, context }): Promise<ProductCodeChangePreview> => {
    return previewProductCodeChange(context.auth, data)
  })

export const suggestProductCodeFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => suggestProductCodeSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('catalog.manage')])
  .handler(async ({ data, context }): Promise<ProductCodeSuggestion> => {
    return suggestProductCode(context.auth, data)
  })

export const findProductsByNameFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => findProductsByNameSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('catalog.manage')])
  .handler(async ({ data, context }): Promise<ProductNameMatches> => {
    return findProductsByName(context.auth, data)
  })

export const previewConvertToSingleFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => convertToSingleSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('catalog.manage')])
  .handler(async ({ data, context }): Promise<ConvertToSinglePreview> => {
    return previewConvertToSingle(context.auth, data)
  })

export const previewAttributeValueRenameFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => previewAttributeValueRenameSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('catalog.manage')])
  .handler(async ({ data, context }): Promise<AttributeValueRenamePreview> => {
    return previewAttributeValueRename(context.auth, data)
  })

export const listUnknownBarcodesFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => listUnknownBarcodesSchema.parse(raw ?? {}))
  .middleware([publicErrorMiddleware, requirePermission('catalog.manage')])
  .handler(async ({ data, context }): Promise<UnknownBarcodeView[]> => {
    return listUnknownBarcodes(context.auth, data)
  })

export const listLabelRowsFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => listLabelRowsSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('catalog.manage')])
  .handler(async ({ data, context }): Promise<LabelRowView[]> => {
    return listLabelRows(context.auth, data)
  })

export const listPrintableLabelRowsFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => listLabelRowsSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('catalog.manage')])
  .handler(async ({ data, context }): Promise<PrintableLabelRows> => {
    return listPrintableLabelRows(context.auth, data)
  })

export const listFeatureFlagsFn = createServerFn({ method: 'GET' })
  .middleware([publicErrorMiddleware, requirePermission('flag.manage')])
  .handler(async ({ context }): Promise<FeatureFlagView[]> => {
    const rows = await listFeatureFlags(context.auth)
    return rows.map((r) => ({
      id: r.id,
      flagKey: r.flagKey,
      enabled: r.enabled,
      params: r.params as Record<string, FeatureFlagJson> | null,
      note: r.note,
    }))
  })
