import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import {
  adjustableProductionOrdersSchema,
  goodsReceiptIdSchema,
  idSchema,
  outletIdSchema,
  r02FilterSchema,
  stockCardQuerySchema,
  stockDocListQuerySchema,
} from '~/lib/contracts/inventory'
import {
  exportStockCardCsv,
  getGr,
  getGrAdjustment,
  getGrOutletContext,
  getPurchaseReturn,
  getProductionBom,
  getProductionOrder,
  getSkuOptionsByIds,
  getStockAdjustment,
  getStockCard,
  getStocktake,
  getTransfer,
  listAdjPage,
  listAdjustableProductionOrders,
  listBelowCost,
  listCostFills,
  listGr,
  listGrLineNetStates,
  listGrPage,
  listProductionBoms,
  listProductionOrderPage,
  listGraPage,
  listGrrPage,
  listStocktakesPage,
  listSuppliers,
  listTransferDestinations,
  listTransfersPage,
  listUnknownCosts,
  lookupStockBarcode,
  reportR02,
  searchStockSkus,
} from '~/modules/inventory/public'
import { skuOptionsByIdsInputSchema, stockPickerSearchInputSchema } from '~/modules/catalog/shared'
import type { MutationActionResult } from '~/modules/identity/shared'
import { requireAnyPermission, requirePermission } from '~/server/auth/auth-middleware'
import { publicErrorMiddleware, runValidatedAction } from '../middleware'

/** Read inventory documents and the R-02 report (SCR-A06). */

const optionalOutlet = z.object({ outletId: z.string().uuid().optional() })

export const getStockReportFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => r02FilterSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('report.view')])
  .handler(async ({ data, context }) => reportR02(context.auth, data))

export const listGrFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => optionalOutlet.parse(raw))
  .middleware([publicErrorMiddleware, requireAnyPermission('inventory.manage', 'inventory.cost_adjust')])
  .handler(async ({ data, context }) => listGr(context.auth, data))

export const listGrPageFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => stockDocListQuerySchema.parse(raw ?? {}))
  .middleware([publicErrorMiddleware, requireAnyPermission('inventory.manage', 'inventory.cost_adjust')])
  .handler(async ({ data, context }) => listGrPage(context.auth, data))

export const getGrFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => idSchema.parse(raw))
  .middleware([publicErrorMiddleware, requireAnyPermission('inventory.manage', 'inventory.cost_adjust')])
  .handler(async ({ data, context }) => getGr(context.auth, data.id))

export const getGrOutletContextFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => outletIdSchema.parse(raw))
  .middleware([publicErrorMiddleware, requireAnyPermission('inventory.manage', 'inventory.cost_adjust')])
  .handler(async ({ data, context }) => getGrOutletContext(context.auth, data.outletId))

export const listTransfersPageFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => stockDocListQuerySchema.parse(raw ?? {}))
  .middleware([publicErrorMiddleware, requirePermission('inventory.manage')])
  .handler(async ({ data, context }) => listTransfersPage(context.auth, data))

export const listTransferDestinationsFn = createServerFn({ method: 'GET' })
  .middleware([publicErrorMiddleware, requirePermission('inventory.manage')])
  .handler(async ({ context }) => listTransferDestinations(context.auth))

export const listStocktakesPageFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => stockDocListQuerySchema.parse(raw ?? {}))
  .middleware([publicErrorMiddleware, requirePermission('inventory.manage')])
  .handler(async ({ data, context }) => listStocktakesPage(context.auth, data))

export const getStocktakeFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => idSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.manage')])
  .handler(async ({ data, context }) => getStocktake(context.auth, data.id))

export const getTransferFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => idSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.manage')])
  .handler(async ({ data, context }) => getTransfer(context.auth, data.id))

export const searchStockSkusFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => stockPickerSearchInputSchema.parse(raw))
  .middleware([
    publicErrorMiddleware,
    requireAnyPermission('inventory.manage', 'inventory.cost_adjust', 'inventory.stock_adjust'),
  ])
  .handler(async ({ data, context }) => searchStockSkus(context.auth, data))

export const getSkuOptionsByIdsFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => skuOptionsByIdsInputSchema.parse(raw))
  .middleware([
    publicErrorMiddleware,
    requireAnyPermission('inventory.manage', 'inventory.cost_adjust', 'inventory.stock_adjust'),
  ])
  .handler(async ({ data, context }) => getSkuOptionsByIds(context.auth, data))

export const lookupStockBarcodeFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) =>
    z.object({ barcode: z.string().min(1).max(64), outletId: z.string().uuid().optional() }).parse(raw),
  )
  .middleware([publicErrorMiddleware, requireAnyPermission('inventory.manage', 'inventory.cost_adjust', 'inventory.stock_adjust')])
  .handler(async ({ data, context }) => lookupStockBarcode(context.auth, data))

export const listSuppliersFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => z.object({ includeInactive: z.boolean().optional() }).parse(raw ?? {}))
  .middleware([publicErrorMiddleware, requireAnyPermission('inventory.manage', 'supplier.manage', 'inventory.cost_adjust')])
  .handler(async ({ data, context }) => listSuppliers(context.auth, data))

export const listGraPageFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => stockDocListQuerySchema.parse(raw ?? {}))
  .middleware([publicErrorMiddleware, requirePermission('inventory.cost_adjust')])
  .handler(async ({ data, context }) => listGraPage(context.auth, data))

export const getGraFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => idSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.cost_adjust')])
  .handler(async ({ data, context }) => getGrAdjustment(context.auth, data.id))

export const listGrLineNetStatesFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => goodsReceiptIdSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.cost_adjust')])
  .handler(async ({ data, context }) => listGrLineNetStates(context.auth, data.goodsReceiptId))

export const listGrrPageFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => stockDocListQuerySchema.parse(raw ?? {}))
  .middleware([publicErrorMiddleware, requirePermission('inventory.cost_adjust')])
  .handler(async ({ data, context }) => listGrrPage(context.auth, data))

export const getGrrFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => idSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.cost_adjust')])
  .handler(async ({ data, context }) => getPurchaseReturn(context.auth, data.id))

export const listAdjPageFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => stockDocListQuerySchema.parse(raw ?? {}))
  .middleware([publicErrorMiddleware, requirePermission('inventory.stock_adjust')])
  .handler(async ({ data, context }) => listAdjPage(context.auth, data))

export const getAdjFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => idSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.stock_adjust')])
  .handler(async ({ data, context }) => getStockAdjustment(context.auth, data.id))

export const getStockCardFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => stockCardQuerySchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('report.view')])
  .handler(async ({ data, context }) => getStockCard(context.auth, data))

export const exportStockCardCsvFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => stockCardQuerySchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('report.view')])
  .handler(async ({ data, context }): Promise<MutationActionResult<{ csv: string; filename: string }>> =>
    runValidatedAction(() => exportStockCardCsv(context.auth, data)),
  )

export const listUnknownCostsFn = createServerFn({ method: 'GET' })
  .middleware([publicErrorMiddleware, requirePermission('inventory.cost_adjust')])
  .handler(async ({ context }) => listUnknownCosts(context.auth))

export const listCostFillsFn = createServerFn({ method: 'GET' })
  .middleware([publicErrorMiddleware, requirePermission('inventory.cost_adjust')])
  .handler(async ({ context }) => listCostFills(context.auth))

export const listBelowCostFn = createServerFn({ method: 'GET' })
  .middleware([publicErrorMiddleware, requirePermission('inventory.view_cost')])
  .handler(async ({ context }) => listBelowCost(context.auth))

export const listProductionBomsFn = createServerFn({ method: 'GET' })
  .middleware([publicErrorMiddleware, requirePermission('inventory.manage')])
  .handler(async ({ context }) => listProductionBoms(context.auth))

export const getProductionBomFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => idSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.manage')])
  .handler(async ({ data, context }) => getProductionBom(context.auth, data.id))

export const listProductionOrdersPageFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => stockDocListQuerySchema.parse(raw ?? {}))
  .middleware([publicErrorMiddleware, requirePermission('inventory.manage')])
  .handler(async ({ data, context }) => listProductionOrderPage(context.auth, data))

export const getProductionOrderFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => idSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.manage')])
  .handler(async ({ data, context }) => getProductionOrder(context.auth, data.id))

export const listAdjustableProductionOrdersFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => adjustableProductionOrdersSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.stock_adjust')])
  .handler(async ({ data, context }) => listAdjustableProductionOrders(context.auth, data.outletId))
