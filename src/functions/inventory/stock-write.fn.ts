import { createServerFn } from '@tanstack/react-start'
import {
  cancelStockDocDraft,
  correctCostFill,
  createStocktake,
  deleteProductionBom,
  deleteSupplier,
  fillCost,
  importCostFillCsv,
  postGr,
  postGrAdjustment,
  parseOpeningCsv,
  postOpeningBalance,
  postProductionOrder,
  postPurchaseReturn,
  postStockAdjustment,
  postStocktake,
  previewGrAdjustment,
  previewMenuWaste,
  previewMenuWasteMany,
  previewOpeningBalance,
  previewProductionOrder,
  previewPurchaseReturn,
  previewStockAdjustment,
  receiveTransfer,
  saveAdjDraft,
  saveGrDraft,
  saveGraDraft,
  saveGrrDraft,
  saveProductionBom,
  saveProductionDraft,
  saveStocktakeCounts,
  saveSupplier,
  saveTransferDraft,
  sendTransfer,
  updateGrHeader,
  type AdjPostResult,
  type CostFillCsvResult,
  type GrSaveResult,
  type GraPostResult,
  type GrrPostResult,
  type GrrSaveResult,
  type MenuWasteLine,
  type OpeningPostResult,
  type OpeningPreview,
  type ParsedOpeningCsv,
  type ProductionPostResult,
} from '~/modules/inventory/public'
import {
  adjDraftSchema,
  cancelStockDocSchema,
  costFillCorrectionSchema,
  costFillSchema,
  csvTextSchema,
  grDraftSchema,
  grHeaderCorrectionSchema,
  graDraftSchema,
  grrDraftSchema,
  idSchema,
  menuWasteManySchema,
  menuWasteSchema,
  openingBalanceSchema,
  productionBomSchema,
  productionDraftSchema,
  stocktakeCountsSchema,
  stocktakeCreateSchema,
  supplierSchema,
  transferDraftSchema,
  transferReceiveSchema,
} from '~/lib/contracts/inventory'
import { requireAnyPermission, requirePermission } from '~/server/auth/auth-middleware'
import type { MutationActionResult } from '~/modules/identity/shared'
import { publicErrorMiddleware, runValidatedAction } from '../middleware'

/** Write commands for inventory documents (SCR-A06). All business validation lives in the services, not here. */

export const saveGrDraftFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => grDraftSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.manage')])
  .handler(async ({ data, context }): Promise<MutationActionResult<GrSaveResult>> =>
    runValidatedAction(() => saveGrDraft(context.auth, data)),
  )

export const updateGrHeaderFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => grHeaderCorrectionSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.cost_adjust')])
  .handler(async ({ data, context }): Promise<MutationActionResult<{ id: string }>> =>
    runValidatedAction(() => updateGrHeader(context.auth, data)),
  )

export const postGrFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => idSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.manage')])
  .handler(async ({ data, context }): Promise<MutationActionResult<Awaited<ReturnType<typeof postGr>>>> =>
    runValidatedAction(() => postGr(context.auth, data.id)),
  )

export const saveTransferDraftFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => transferDraftSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.manage')])
  .handler(async ({ data, context }): Promise<MutationActionResult<{ id: string; docNo: string }>> =>
    runValidatedAction(() => saveTransferDraft(context.auth, data)),
  )

export const cancelStockDocDraftFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => cancelStockDocSchema.parse(raw))
  .middleware([publicErrorMiddleware, requireAnyPermission('inventory.manage', 'inventory.cost_adjust', 'inventory.stock_adjust')])
  .handler(async ({ data, context }): Promise<MutationActionResult<{ docNo: string }>> =>
    runValidatedAction(() => cancelStockDocDraft(context.auth, data.kind, data.id, data.reason)),
  )

export const sendTransferFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => idSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.manage')])
  .handler(async ({ data, context }): Promise<MutationActionResult<{ docNo: string }>> =>
    runValidatedAction(() => sendTransfer(context.auth, data.id)),
  )

export const receiveTransferFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => transferReceiveSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.manage')])
  .handler(async ({ data, context }): Promise<MutationActionResult<{ docNo: string }>> =>
    runValidatedAction(() =>
      receiveTransfer(context.auth, data.id, {
        lines: data.lines,
        closeReasonCode: data.closeReasonCode ?? null,
        closeReasonText: data.closeReasonText ?? null,
      }),
    ),
  )

export const createStocktakeFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => stocktakeCreateSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.manage')])
  .handler(async ({ data, context }): Promise<MutationActionResult<{ id: string; docNo: string }>> =>
    runValidatedAction(() => createStocktake(context.auth, data)),
  )

export const saveStocktakeCountsFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => stocktakeCountsSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.manage')])
  .handler(async ({ data, context }): Promise<MutationActionResult<void>> =>
    runValidatedAction(() => saveStocktakeCounts(context.auth, data.id, data.counts)),
  )

export const postStocktakeFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => idSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.manage')])
  .handler(async ({ data, context }): Promise<MutationActionResult<{ docNo: string }>> =>
    runValidatedAction(() => postStocktake(context.auth, data.id)),
  )

export const saveSupplierFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => supplierSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('supplier.manage')])
  .handler(async ({ data, context }): Promise<MutationActionResult<{ id: string }>> =>
    runValidatedAction(() => saveSupplier(context.auth, data)),
  )

export const deleteSupplierFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => idSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('supplier.manage')])
  .handler(async ({ data, context }): Promise<MutationActionResult<void>> =>
    runValidatedAction(() => deleteSupplier(context.auth, data.id)),
  )

export const saveGraDraftFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => graDraftSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.cost_adjust')])
  .handler(async ({ data, context }): Promise<MutationActionResult<{ id: string; docNo: string }>> =>
    runValidatedAction(() => saveGraDraft(context.auth, data)),
  )

export const postGraFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => idSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.cost_adjust')])
  .handler(async ({ data, context }): Promise<MutationActionResult<GraPostResult>> =>
    runValidatedAction(() => postGrAdjustment(context.auth, data.id)),
  )

export const previewGraFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => idSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.cost_adjust')])
  .handler(async ({ data, context }): Promise<MutationActionResult<GraPostResult>> =>
    runValidatedAction(() => previewGrAdjustment(context.auth, data.id)),
  )

export const saveGrrDraftFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => grrDraftSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.cost_adjust')])
  .handler(async ({ data, context }): Promise<MutationActionResult<GrrSaveResult>> =>
    runValidatedAction(() => saveGrrDraft(context.auth, data)),
  )

export const postGrrFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => idSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.cost_adjust')])
  .handler(async ({ data, context }): Promise<MutationActionResult<GrrPostResult>> =>
    runValidatedAction(() => postPurchaseReturn(context.auth, data.id)),
  )

export const previewGrrFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => idSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.cost_adjust')])
  .handler(async ({ data, context }): Promise<MutationActionResult<GrrPostResult>> =>
    runValidatedAction(() => previewPurchaseReturn(context.auth, data.id)),
  )

export const saveAdjDraftFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => adjDraftSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.stock_adjust')])
  .handler(async ({ data, context }): Promise<MutationActionResult<{ id: string; docNo: string }>> =>
    runValidatedAction(() => saveAdjDraft(context.auth, data)),
  )

export const postAdjFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => idSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.stock_adjust')])
  .handler(async ({ data, context }): Promise<MutationActionResult<AdjPostResult>> =>
    runValidatedAction(() => postStockAdjustment(context.auth, data.id)),
  )

export const previewAdjFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => idSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.stock_adjust')])
  .handler(async ({ data, context }): Promise<MutationActionResult<AdjPostResult>> =>
    runValidatedAction(() => previewStockAdjustment(context.auth, data.id)),
  )

export const previewMenuWasteFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => menuWasteSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.stock_adjust')])
  .handler(async ({ data, context }): Promise<MutationActionResult<MenuWasteLine[]>> =>
    runValidatedAction(() => previewMenuWaste(context.auth, data)),
  )

export const previewMenuWasteManyFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => menuWasteManySchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.stock_adjust')])
  .handler(async ({ data, context }): Promise<MutationActionResult<(MenuWasteLine[] | null)[]>> =>
    runValidatedAction(() => previewMenuWasteMany(context.auth, data)),
  )

export const previewOpeningFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => openingBalanceSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.cost_adjust')])
  .handler(async ({ data, context }): Promise<MutationActionResult<OpeningPreview>> =>
    runValidatedAction(() => previewOpeningBalance(context.auth, data)),
  )

export const postOpeningFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => openingBalanceSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.cost_adjust')])
  .handler(async ({ data, context }): Promise<MutationActionResult<OpeningPostResult>> =>
    runValidatedAction(() => postOpeningBalance(context.auth, data)),
  )

export const parseOpeningCsvFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => csvTextSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.cost_adjust')])
  .handler(async ({ data, context }): Promise<MutationActionResult<ParsedOpeningCsv>> =>
    runValidatedAction(() => parseOpeningCsv(context.auth, data)),
  )

export const fillCostFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => costFillSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.cost_adjust')])
  .handler(async ({ data, context }): Promise<MutationActionResult<{ filled: number }>> =>
    runValidatedAction(() => fillCost(context.auth, data)),
  )

export const correctCostFillFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => costFillCorrectionSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.cost_adjust')])
  .handler(async ({ data, context }): Promise<MutationActionResult<{ changed: boolean }>> =>
    runValidatedAction(() => correctCostFill(context.auth, data)),
  )

export const importCostFillCsvFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => csvTextSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.cost_adjust')])
  .handler(async ({ data, context }): Promise<MutationActionResult<CostFillCsvResult>> =>
    runValidatedAction(() => importCostFillCsv(context.auth, data)),
  )

export const saveProductionBomFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => productionBomSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.manage')])
  .handler(async ({ data, context }): Promise<MutationActionResult<{ id: string }>> =>
    runValidatedAction(() => saveProductionBom(context.auth, data)),
  )

export const deleteProductionBomFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => idSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.manage')])
  .handler(async ({ data, context }): Promise<MutationActionResult<{ id: string }>> =>
    runValidatedAction(() => deleteProductionBom(context.auth, data.id)),
  )

export const saveProductionDraftFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => productionDraftSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.manage')])
  .handler(async ({ data, context }): Promise<MutationActionResult<{ id: string; docNo: string }>> =>
    runValidatedAction(() => saveProductionDraft(context.auth, data)),
  )

export const postProductionFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => idSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.manage')])
  .handler(async ({ data, context }): Promise<MutationActionResult<ProductionPostResult>> =>
    runValidatedAction(() => postProductionOrder(context.auth, data.id)),
  )

export const previewProductionFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => idSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.manage')])
  .handler(async ({ data, context }): Promise<MutationActionResult<ProductionPostResult>> =>
    runValidatedAction(() => previewProductionOrder(context.auth, data.id)),
  )
