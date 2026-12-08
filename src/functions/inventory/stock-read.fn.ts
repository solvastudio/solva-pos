import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { adjListSchema, goodsReceiptIdSchema, graListSchema, grrListSchema, idSchema, outletIdSchema, r02FilterSchema, stockCardQuerySchema } from '~/lib/contracts/inventory'
import {
  exportStockCardCsv,
  getGr,
  getGrAdjustment,
  getGrOutletContext,
  getPurchaseReturn,
  getStockAdjustment,
  getStockCard,
  getStocktake,
  getTransfer,
  listGr,
  listGrAdjustments,
  listGrLineNetStates,
  listPurchaseReturns,
  listSkuOptions,
  listStockAdjustments,
  listStocktakes,
  listSuppliers,
  listTransferDestinations,
  listTransfers,
  lookupStockBarcode,
  reportR02,
} from '~/modules/inventory/public'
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

export const getGrFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => idSchema.parse(raw))
  .middleware([publicErrorMiddleware, requireAnyPermission('inventory.manage', 'inventory.cost_adjust')])
  .handler(async ({ data, context }) => getGr(context.auth, data.id))

export const getGrOutletContextFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => outletIdSchema.parse(raw))
  .middleware([publicErrorMiddleware, requireAnyPermission('inventory.manage', 'inventory.cost_adjust')])
  .handler(async ({ data, context }) => getGrOutletContext(context.auth, data.outletId))

export const listTransfersFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => optionalOutlet.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.manage')])
  .handler(async ({ data, context }) => listTransfers(context.auth, data))

export const listTransferDestinationsFn = createServerFn({ method: 'GET' })
  .middleware([publicErrorMiddleware, requirePermission('inventory.manage')])
  .handler(async ({ context }) => listTransferDestinations(context.auth))

export const listStocktakesFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => optionalOutlet.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.manage')])
  .handler(async ({ data, context }) => listStocktakes(context.auth, data))

export const getStocktakeFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => idSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.manage')])
  .handler(async ({ data, context }) => getStocktake(context.auth, data.id))

export const getTransferFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => idSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.manage')])
  .handler(async ({ data, context }) => getTransfer(context.auth, data.id))

export const listSkuOptionsFn = createServerFn({ method: 'GET' })
  .middleware([publicErrorMiddleware, requireAnyPermission('inventory.manage', 'inventory.cost_adjust', 'inventory.stock_adjust')])
  .handler(async ({ context }) => listSkuOptions(context.auth))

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

export const listGraFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => graListSchema.parse(raw ?? {}))
  .middleware([publicErrorMiddleware, requirePermission('inventory.cost_adjust')])
  .handler(async ({ data, context }) => listGrAdjustments(context.auth, data))

export const getGraFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => idSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.cost_adjust')])
  .handler(async ({ data, context }) => getGrAdjustment(context.auth, data.id))

export const listGrLineNetStatesFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => goodsReceiptIdSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.cost_adjust')])
  .handler(async ({ data, context }) => listGrLineNetStates(context.auth, data.goodsReceiptId))

export const listGrrFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => grrListSchema.parse(raw ?? {}))
  .middleware([publicErrorMiddleware, requirePermission('inventory.cost_adjust')])
  .handler(async ({ data, context }) => listPurchaseReturns(context.auth, data))

export const getGrrFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => idSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.cost_adjust')])
  .handler(async ({ data, context }) => getPurchaseReturn(context.auth, data.id))

export const listAdjFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => adjListSchema.parse(raw ?? {}))
  .middleware([publicErrorMiddleware, requirePermission('inventory.stock_adjust')])
  .handler(async ({ data, context }) => listStockAdjustments(context.auth, data))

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
