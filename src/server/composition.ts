import '@tanstack/react-start/server-only'
import { appendAudit, appendAuditCommandHandler } from '~/modules/audit/public'
import {
  __clearHasTransactionsPortForTests,
  __clearOpenBillsBySkuReaderPortForTests,
  __clearPendingStockDocsReaderPortForTests,
  __clearSkuStockReaderPortForTests,
  catalogFeedSources,
  catalogFnbFeedSources,
  createDefaultAvailabilityForOutlet,
  listUntaxedCategoryNames,
  registerHasTransactionsPort,
  registerOpenBillsBySkuReaderPort,
  registerPendingStockDocsReaderPort,
  registerRecipeCostReaderPort,
  registerSkuStockReaderPort,
  reportUnknownBarcodesCommandHandler,
} from '~/modules/catalog/public'
import {
  appendBillEventsCommandHandler,
  countOpenBills,
  countOpenBillsInOutlet,
  countOpenBillsOnRegister,
  fnbFeedSources,
  getBillForPayment,
  getBillsSnapshot,
  listOpenBillsWithSkus,
  markBillPaid,
} from '~/modules/fnb/public'
import {
  __clearCategoryTaxPortForTests,
  __clearEnrollmentCounterProviderForTests,
  __clearOperationActivityPortForTests,
  __clearOutletCreatedHooksForTests,
  extendCredentialIfNeeded,
  getAppUserDisplayName,
  identityFeedSources,
  registerCategoryTaxPort,
  registerEnrollmentCounterProvider,
  registerOperationActivityPort,
  registerOutletCreatedHook,
  reportPinStateCommandHandler,
  touchDeviceStatus,
} from '~/modules/identity/public'
import {
  __clearBillPortForTests,
  __clearSaleStockPortForTests,
  finalizeCreditNoteCommandHandler,
  finalizeSaleCommandHandler,
  getRecoveryCountersAndBindDevice,
  getShiftCashSalesAndRefundTotals,
  findIdsWithSales,
  hasSalesForProductOrSku,
  registerBillPort,
  registerSaleStockPort,
  voidSaleCommandHandler,
} from '~/modules/sales/public'
import {
  applyReturnStock,
  applySaleStock,
  applyVoidStock,
  countIncomingTransfers,
  countStockedSkus,
  readOutletStockForSnapshot,
  readTenantSkuAverageCosts,
  listNonZeroStockBySkus,
  listPendingStockDocsWithSkus,
} from '~/modules/inventory/public'
import {
  __clearShiftRecapSalesPortForTests,
  closeShiftCommandHandler,
  correctOpeningCashCommandHandler,
  countOpenShiftsInOutlet,
  countOpenShiftsInTenant,
  countOpenShiftsOnRegister,
  findForceClosedShift,
  openShiftCommandHandler,
  recordCashMovementCommandHandler,
  registerShiftRecapSalesPort,
} from '~/modules/shift/public'
import {
  __clearClosedShiftReaderForTests,
  __clearOutletBillsReaderForTests,
  __clearOutletStockReaderForTests,
  registerClosedShiftReader,
  registerOutletBillsReader,
  registerOutletStockReader,
  __clearCommandHandlersForTests,
  __clearDeviceStatusPortForTests,
  __resetForTests,
  registerCommandHandler,
  registerDeviceStatusPort,
  registerFeedSource,
  registerSyncAuditWriter,
} from '~/modules/sync/public'

let composed = false

/**
 * Server composition root registering cross-module adapters (FeedSource, CommandHandler,
 * DeviceStatusPort, Catalog ports & hooks) without direct module-to-module imports (BR-ARC-004).
 */
export function composeServer(): void {
  if (composed) return
  // Dev HMR can re-evaluate this module (composed=false) while the registries it fills stay cached,
  // so start from empty registries instead of registering on top of stale entries.
  clearRegistries()
  for (const source of identityFeedSources()) {
    registerFeedSource(source)
  }
  for (const source of catalogFeedSources()) {
    registerFeedSource(source)
  }
  for (const source of catalogFnbFeedSources()) {
    registerFeedSource(source)
  }
  for (const source of fnbFeedSources()) {
    registerFeedSource(source)
  }
  registerCommandHandler(appendAuditCommandHandler)
  registerCommandHandler(reportPinStateCommandHandler)
  registerCommandHandler(reportUnknownBarcodesCommandHandler)
  registerCommandHandler(finalizeSaleCommandHandler)
  registerCommandHandler(voidSaleCommandHandler)
  registerCommandHandler(finalizeCreditNoteCommandHandler)
  registerCommandHandler(openShiftCommandHandler)
  registerCommandHandler(correctOpeningCashCommandHandler)
  registerCommandHandler(recordCashMovementCommandHandler)
  registerCommandHandler(closeShiftCommandHandler)
  registerCommandHandler(appendBillEventsCommandHandler)
  registerBillPort({
    lockBillForPayment: (tx, tenantId, billId) => getBillForPayment(tx, tenantId, billId),
    markBillPaid: (tx, tenantId, billId, nowIso) => markBillPaid(tx, tenantId, billId, nowIso),
  })
  registerDeviceStatusPort({
    touchDeviceStatus,
    extendCredentialIfNeeded,
  })
  registerSyncAuditWriter((tx, input, deps) => appendAudit(tx, input, deps))
  registerHasTransactionsPort({
    hasTransactions: hasSalesForProductOrSku,
    hasTransactionsMany: findIdsWithSales,
  })
  registerSkuStockReaderPort({
    listNonZeroStock: (tx, tenantId, skuIds) => listNonZeroStockBySkus(tx, tenantId, skuIds),
  })
  registerOpenBillsBySkuReaderPort({
    listOpenBillsWithSkus: (tx, tenantId, skuIds) => listOpenBillsWithSkus(tx, tenantId, skuIds),
  })
  registerPendingStockDocsReaderPort({
    listPendingDocsWithSkus: (tx, tenantId, skuIds) => listPendingStockDocsWithSkus(tx, tenantId, skuIds),
  })
  registerShiftRecapSalesPort({
    getShiftCashTotals: getShiftCashSalesAndRefundTotals,
  })
  registerEnrollmentCounterProvider({
    getCountersAndBindDevice: getRecoveryCountersAndBindDevice,
  })
  registerOperationActivityPort({
    countOpenShiftsInOutlet,
    countOpenBillsInOutlet,
    countOpenShiftsInTenant,
    countOpenBillsInTenant: countOpenBills,
    countOpenShiftsOnRegister,
    countOpenBillsOnRegister,
    countIncomingTransfers,
    countStockedSkus,
  })
  registerCategoryTaxPort({ listUntaxedCategoryNames })
  registerOutletCreatedHook((tx, w, outlet) =>
    createDefaultAvailabilityForOutlet(tx, w, outlet.id),
  )
  // Stock adapter: sales only knows the port; the implementation comes from inventory.
  registerSaleStockPort({
    applySale: (tx, input) => applySaleStock(tx, input),
    applyVoid: async (tx, input) => {
      await applyVoidStock(tx, input)
    },
    applyReturn: (tx, input) => applyReturnStock(tx, input),
  })
  // Stock snapshot reader for pull.
  registerOutletStockReader({
    read: (tx, tenantId, outletId) => readOutletStockForSnapshot(tx, tenantId, outletId),
  })
  // Open-bills snapshot reader for pull.
  registerOutletBillsReader({
    read: (tx, input) => getBillsSnapshot(tx, input),
  })
  // Back-office forced-close reader for pull (BR-SHF-012).
  registerClosedShiftReader({
    read: async (tx, input) => {
      const closed = await findForceClosedShift(tx, input)
      if (!closed) return null
      const closedByName = closed.forceClosedBy
        ? await getAppUserDisplayName(tx, input.tenantId, closed.forceClosedBy)
        : null
      return {
        shift_id: input.shiftId,
        closed_at: new Date(closed.closedAt).toISOString(),
        counted_cash: closed.countedCash,
        expected_cash: closed.expectedCash,
        variance: closed.variance,
        closed_by_name: closedByName,
      }
    },
  })
  registerRecipeCostReaderPort((tx, tenantId, skuIds) =>
    readTenantSkuAverageCosts(tx, tenantId, skuIds),
  )
  composed = true
}

function clearRegistries(): void {
  __resetForTests()
  __clearCommandHandlersForTests()
  __clearDeviceStatusPortForTests()
  __clearHasTransactionsPortForTests()
  __clearOpenBillsBySkuReaderPortForTests()
  __clearPendingStockDocsReaderPortForTests()
  __clearSkuStockReaderPortForTests()
  __clearOutletCreatedHooksForTests()
  __clearShiftRecapSalesPortForTests()
  __clearEnrollmentCounterProviderForTests()
  __clearOperationActivityPortForTests()
  __clearCategoryTaxPortForTests()
  __clearSaleStockPortForTests()
  __clearBillPortForTests()
  __clearOutletStockReaderForTests()
  __clearOutletBillsReaderForTests()
  __clearClosedShiftReaderForTests()
  registerRecipeCostReaderPort(null)
}

export function resetCompositionForTests(): void {
  clearRegistries()
  composed = false
}
