import { createServerFn } from '@tanstack/react-start'
import {
  cancelStocktake,
  cancelTransferDraft,
  createStocktake,
  deleteSupplier,
  enableOutletTracking,
  postGr,
  postGrAdjustment,
  postPurchaseReturn,
  postStockAdjustment,
  postStocktake,
  previewGrAdjustment,
  previewMenuWaste,
  previewPurchaseReturn,
  previewStockAdjustment,
  receiveTransfer,
  saveAdjDraft,
  saveGrDraft,
  saveGraDraft,
  saveGrrDraft,
  saveStocktakeCounts,
  saveSupplier,
  saveTransferDraft,
  sendTransfer,
  updateGrHeader,
  type AdjPostResult,
  type GrSaveResult,
  type GraPostResult,
  type GrrPostResult,
  type GrrSaveResult,
  type MenuWasteLine,
} from '~/modules/inventory/public'
import {
  adjDraftSchema,
  grDraftSchema,
  grHeaderCorrectionSchema,
  graDraftSchema,
  grrDraftSchema,
  idSchema,
  menuWasteSchema,
  outletIdSchema,
  stocktakeCountsSchema,
  stocktakeCreateSchema,
  supplierSchema,
  transferDraftSchema,
  transferReceiveSchema,
} from '~/lib/contracts/inventory'
import { requirePermission } from '~/server/auth/auth-middleware'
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

export const cancelTransferDraftFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => idSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.manage')])
  .handler(async ({ data, context }): Promise<MutationActionResult<void>> =>
    runValidatedAction(() => cancelTransferDraft(context.auth, data.id)),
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

export const cancelStocktakeFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => idSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.manage')])
  .handler(async ({ data, context }): Promise<MutationActionResult<void>> =>
    runValidatedAction(() => cancelStocktake(context.auth, data.id)),
  )

export const enableOutletTrackingFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => outletIdSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.manage')])
  .handler(async ({ data, context }): Promise<MutationActionResult<{ enabledAt: string }>> =>
    runValidatedAction(() => enableOutletTracking(context.auth, data.outletId)),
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
