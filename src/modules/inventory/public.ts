/**
 * Public interface of the inventory module (ARCHITECTURE §8.4). Other modules import only from here.
 * Ledger applier and costing engine. Admin documents and sales integration are exported here too.
 */
export {
  applyMovements,
  applyPriceFills,
  balanceKeyOf,
  lockStockBalances,
  type AppliedMovement,
  type ApplyContext,
  type ApplyResult,
  type MovementIntent,
  type PriceFill,
} from './server/ledger.service'
export {
  applyReturnStock,
  applySaleStock,
  applyVoidStock,
  readOutletStockForSnapshot,
  type ReturnStockInput,
  type ReturnStockLine,
  type SaleStockInput,
  type SaleStockLine,
  type SaleStockResult,
  type VoidStockInput,
  type VoidStockLine,
} from './server/sale-stock.service'
export { countIncomingTransfers, countStockedSkus } from './server/deactivation-impact.repo'
export {
  applyAdjustment,
  applyIn,
  applyInAtReference,
  applyOut,
  applyOutAtValue,
  applyRevaluation,
  averageCostForDisplay,
  emptyBalance,
  type CostResult,
  type StockBalance,
  type ValueCostResult,
} from './domain/costing'
export {
  COGS_ADJUSTMENT_SOURCE_TYPES,
  MOVEMENT_TYPES,
  COST_BASIS,
  STOCK_SOURCE_TYPES,
  type CogsAdjustmentSourceType,
  type MovementType,
  type StockSourceType,
  type CostBasisCode,
} from './domain/movement-types'

export {
  saveGrDraft,
  postGr,
  getGr,
  getGrOutletContext,
  listGr,
  listGrPage,
  updateGrHeader,
  type GrDraftInput,
  type GrLineInput,
  type GrChargeInput,
  type GrPostResult,
  type GrSaveResult,
  type GrWarning,
  type GrDetail,
  type GrDetailLine,
  type GrListRow,
  type GrHeaderCorrectionInput,
} from './server/gr.service'
export {
  saveGraDraft,
  postGrAdjustment,
  previewGrAdjustment,
  listGraPage,
  getGrAdjustment,
  listGrLineNetStates,
  type GraDraftInput,
  type GraLineInput,
  type GraPostResult,
  type GraPostLineResult,
  type GraListRow,
  type GraDetail,
  type GraDetailLine,
  type GrLineNetView,
} from './server/gra.service'
export {
  saveGrrDraft,
  postPurchaseReturn,
  previewPurchaseReturn,
  listGrrPage,
  getPurchaseReturn,
  type GrrDraftInput,
  type GrrLineInput,
  type GrrSaveResult,
  type GrrPostResult,
  type GrrPostLineResult,
  type GrrListRow,
  type GrrDetail,
  type GrrDetailLine,
} from './server/grr.service'
export {
  saveAdjDraft,
  postStockAdjustment,
  previewStockAdjustment,
  listAdjPage,
  getStockAdjustment,
  previewMenuWaste,
  previewMenuWasteMany,
  type AdjDraftInput,
  type AdjLineInput,
  type AdjPostResult,
  type AdjPostLineResult,
  type AdjListRow,
  type AdjDetail,
  type AdjDetailLine,
  type MenuWasteLine,
} from './server/adj.service'
export {
  saveTransferDraft,
  cancelTransferDraft,
  sendTransfer,
  receiveTransfer,
  type TransferDraftInput,
  type TransferLineInput,
  type ReceiveLineInput,
} from './server/transfer.service'
export {
  createStocktake,
  saveStocktakeCounts,
  previewStocktake,
  postStocktake,
  cancelStocktake,
  type StocktakeCreateInput,
} from './server/stocktake.service'
export { cancelStockDocDraft } from './server/doc-cancel.service'
export { nextDocNo, type DocKind } from './server/doc-no'
export { reportR02, type R02Filter, type R02Result, type R02Row, type R02OutletTotal, type AvailabilityFilter } from './server/report-r02.service'
export {
  getStockCard,
  exportStockCardCsv,
  type StockCardRow,
  type StockCardResult,
  type StockCardQuery,
} from './server/stock-card.service'
export { listSuppliers, saveSupplier, deleteSupplier, type SupplierRow, type SupplierInput } from './server/supplier.service'
export {
  getSkuOptionsByIds,
  lookupStockBarcode,
  readTenantSkuAverageCosts,
  searchStockSkus,
  type StockBarcodeMatch,
} from './server/sku-options.service'
export { listNonZeroStockBySkus, listPendingStockDocsWithSkus } from './server/sku-stock.repo'
export {
  listTransferDestinations,
  listTransfersPage,
  getTransfer,
  listStocktakesPage,
  getStocktake,
  type TransferDestinationView,
  type TransferListRow,
  type TransferDetail,
  type TransferLineView,
  type StocktakeListRow,
  type StocktakeDetail,
  type StocktakeLineView,
} from './server/stock-lists.service'
export type { PagedRows } from './server/stock-doc-list'
export {
  postOpeningBalance,
  previewOpeningBalance,
  type OpeningBasis,
  type OpeningDevice,
  type OpeningInput,
  type OpeningLineInput,
  type OpeningPostResult,
  type OpeningPreview,
  type OpeningPreviewLine,
} from './server/opening.service'
export { parseOpeningCsv, type CsvRowError, type ParsedOpeningCsv } from './server/opening-csv.service'
export {
  correctCostFill,
  fillCost,
  importCostFillCsv,
  listCostFills,
  listUnknownCosts,
  type CostFillCorrectionInput,
  type CostFillCsvResult,
  type CostFillInput,
  type CostFillRow,
  type UnknownCostRow,
} from './server/cost-fill.service'
export { listBelowCost, type BelowCostRow } from './server/below-cost.service'
export {
  deleteProductionBom,
  getProductionBom,
  listProductionBoms,
  saveProductionBom,
  type ProductionBomDetail,
  type ProductionBomInput,
  type ProductionBomItemView,
  type ProductionBomListRow,
} from './server/production-bom.service'
export {
  getProductionOrder,
  listAdjustableProductionOrders,
  listProductionOrderPage,
  postProductionOrder,
  previewProductionOrder,
  saveProductionDraft,
  type AdjustableProductionOrder,
  type ProductionDetail,
  type ProductionDetailLine,
  type ProductionDraftInput,
  type ProductionLineInput,
  type ProductionListRow,
  type ProductionPostLineResult,
  type ProductionPostResult,
} from './server/production.service'
