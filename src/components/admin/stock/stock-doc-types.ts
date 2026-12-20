import type {
  GrAdjustmentQtyMode,
  GrAdjustmentReason,
  StockAdjustmentDirection,
  StockAdjustmentReason,
} from '~/modules/inventory/shared'

/** Row shapes for stock document lists (match the inventory service output, used on the client). */

/** Catalog label of the SKU stored on a draft line, kept so the line still shows its item after the SKU is deactivated. */
export interface SavedSku {
  readonly skuId: string
  readonly skuCode: string
  readonly productName: string
  readonly uomCode: string
}

export interface GrRow {
  readonly id: string
  readonly docNo: string
  readonly kind: string
  readonly status: string
  readonly outletId: string
  readonly businessDate: string
  readonly supplierId: string
  readonly supplierRef: string | null
  readonly noInvoiceReason: string | null
  readonly invoiceTotal: number
  readonly totalValue: number | null
}

export interface TransferRow {
  readonly id: string
  readonly docNo: string
  readonly status: string
  readonly fromOutletId: string
  readonly toOutletId: string
  readonly businessDate: string
  readonly cancelReason?: string | null
}

export interface StocktakeRow {
  readonly id: string
  readonly docNo: string
  readonly status: string
  readonly outletId: string
  readonly scope: string
  readonly businessDate: string
  readonly postedAt: string | null
  readonly cancelReason?: string | null
}

export interface SupplierView {
  readonly id: string
  readonly name: string
  readonly contact: string | null
  readonly active: boolean
  readonly isSystem: boolean
  readonly isPkp: boolean
}

export interface GraListRowView {
  readonly id: string
  readonly docNo: string
  readonly status: 'DRAFT' | 'POSTED' | 'CANCELED'
  readonly outletId: string
  readonly businessDate: string
  readonly goodsReceiptId: string
  readonly grDocNo: string
  readonly reason: GrAdjustmentReason
  readonly totalCostDelta: number | null
}

export interface GraDetailLineView {
  readonly id: string
  readonly lineNo: number
  readonly grLineId: string
  readonly skuId: string
  readonly uomId: string
  readonly qtyDelta: string
  readonly qtyBonusDelta: string
  readonly qtyMode: GrAdjustmentQtyMode | null
  readonly valueDelta: number
  readonly ppnDelta: number
  readonly costDelta: number | null
  readonly stockValueDelta: number | null
  readonly cogsDelta: number | null
}

export interface GraDetailView {
  readonly id: string
  readonly docNo: string
  readonly status: 'DRAFT' | 'POSTED' | 'CANCELED'
  readonly cancelReason?: string | null
  readonly outletId: string
  readonly businessDate: string
  readonly goodsReceiptId: string
  readonly grDocNo: string
  readonly reason: GrAdjustmentReason
  readonly isPkp: boolean
  readonly note: string | null
  readonly totalCostDelta: number | null
  readonly totalPpnDelta: number
  readonly lines: readonly GraDetailLineView[]
}

export interface GrLineNetViewRow {
  readonly grLineId: string
  readonly lineNo: number
  readonly skuId: string
  readonly uomId: string
  readonly uomCode?: string
  readonly baseUomCode?: string
  readonly conversionFactor: string
  readonly taxable: boolean
  readonly qty: string
  readonly qtyBonus: string
  readonly qtyBase: string
  readonly netQtyBase: string
  readonly netCostValue: number | null
  readonly netPpn: number | null
}

export interface GraPostLineResultView {
  readonly lineId: string
  readonly lineNo: number
  readonly costDelta: number | null
  readonly stockValueDelta: number | null
  readonly cogsDelta: number | null
}

export interface GraPostResultView {
  readonly id: string
  readonly docNo: string
  readonly totalCostDelta: number | null
  readonly totalPpnDelta: number
  readonly lines: readonly GraPostLineResultView[]
  readonly applied: boolean
}

export interface GrrSaveResultView {
  readonly id: string
  readonly docNo: string
  readonly ppnAmount: number
}

export interface GrrPostLineResultView {
  readonly lineId: string
  readonly lineNo: number
  readonly costValue: number | null
  readonly stockValueDelta: number | null
  readonly cogsDelta: number | null
}

export interface GrrPostResultView {
  readonly id: string
  readonly docNo: string
  readonly totalValue: number | null
  readonly ppnAmount: number
  readonly lines: readonly GrrPostLineResultView[]
  readonly applied: boolean
}

export interface GrrListRowView {
  readonly id: string
  readonly docNo: string
  readonly status: 'DRAFT' | 'POSTED' | 'CANCELED'
  readonly outletId: string
  readonly businessDate: string
  readonly goodsReceiptId: string
  readonly grDocNo: string
  readonly supplierId: string
  readonly totalValue: number | null
}

export interface GrrDetailLineView {
  readonly id: string
  readonly lineNo: number
  readonly grLineId: string
  readonly skuId: string
  readonly uomId: string
  readonly qty: string
  readonly qtyBase: string
  readonly ppnAlloc: number
  readonly costValue: number | null
  readonly stockValueDelta: number | null
  readonly cogsDelta: number | null
}

export interface GrrDetailView {
  readonly id: string
  readonly docNo: string
  readonly status: 'DRAFT' | 'POSTED' | 'CANCELED'
  readonly cancelReason?: string | null
  readonly outletId: string
  readonly businessDate: string
  readonly goodsReceiptId: string
  readonly grDocNo: string
  readonly supplierId: string
  readonly isPkp: boolean
  readonly ppnAmount: number
  readonly note: string | null
  readonly totalValue: number | null
  readonly lines: readonly GrrDetailLineView[]
}

export interface MenuWasteLineView {
  readonly skuId: string
  readonly uomId: string
  readonly uomCode: string
  readonly qty: string
}

export interface AdjPostLineResultView {
  readonly lineId: string
  readonly lineNo: number
  readonly valueDelta: number | null
}

export interface AdjPostResultView {
  readonly id: string
  readonly docNo: string
  readonly totalValueDelta: number | null
  readonly lines: readonly AdjPostLineResultView[]
  readonly applied: boolean
}

export interface AdjListRowView {
  readonly id: string
  readonly docNo: string
  readonly status: 'DRAFT' | 'POSTED' | 'CANCELED'
  readonly outletId: string
  readonly businessDate: string
  readonly reason: StockAdjustmentReason
  readonly lineCount: number
}

export interface AdjDetailLineView {
  readonly id: string
  readonly lineNo: number
  readonly skuId: string
  readonly skuCode: string
  readonly productName: string
  readonly uomId: string
  readonly uomCode: string
  readonly direction: StockAdjustmentDirection
  readonly qty: string
  readonly qtyBase: string
  readonly fromMenuSkuId: string | null
  readonly fromMenuPortions: string | null
  readonly valueDelta: number | null
}

export interface AdjDetailView {
  readonly id: string
  readonly docNo: string
  readonly status: 'DRAFT' | 'POSTED' | 'CANCELED'
  readonly cancelReason?: string | null
  readonly outletId: string
  readonly businessDate: string
  readonly reason: StockAdjustmentReason
  readonly productionOrderId: string | null
  readonly productionDocNo: string | null
  readonly note: string | null
  readonly totalValueDelta: number | null
  readonly lines: readonly AdjDetailLineView[]
}

/** Non-blocking finding returned by a draft save (i18n key plus params). */
export interface StockFormWarning {
  readonly key: string
  readonly params: Readonly<Record<string, string>>
}

/** What a stock document form reports to its page; the page decides where to navigate. */
export interface StockFormCallbacks {
  /** "Save draft" succeeded. */
  readonly onSaved: (saved: {
    id: string
    docNo: string
    /** Only forms whose save can warn (goods receipt) fill this. */
    warnings?: readonly StockFormWarning[]
  }) => void
  /** The document was posted. */
  readonly onPosted: (posted: { id: string; docNo: string }) => void
  /** The member left the form without saving (Cancel button). */
  readonly onClose: () => void
  /** The saved draft was canceled with a reason. */
  readonly onCanceled: () => void
}

export interface ProductionBomListView {
  readonly id: string
  readonly outputSkuId: string
  readonly outputSkuCode: string
  readonly outputName: string
  readonly baseUomCode: string
  readonly stdYieldQty: string
  readonly itemCount: number
}

export interface ProductionBomDetailView {
  readonly id: string
  readonly outputSkuId: string
  readonly outputSkuCode: string
  readonly outputName: string
  readonly baseUomCode: string
  readonly stdYieldQty: string
  readonly note: string | null
  readonly items: readonly {
    readonly ingredientSkuId: string
    readonly skuCode: string
    readonly productName: string
    readonly baseUomCode: string
    readonly qty: string
  }[]
}

export interface ProductionListRowView {
  readonly id: string
  readonly docNo: string
  readonly status: 'DRAFT' | 'POSTED' | 'CANCELED'
  readonly outletId: string
  readonly businessDate: string
  readonly outputSkuCode: string
  readonly outputName: string
  readonly baseUomCode: string
  readonly outputQty: string
  readonly lineCount: number
}

export interface ProductionDetailLineView {
  readonly id: string
  readonly lineNo: number
  readonly skuId: string
  readonly skuCode: string
  readonly productName: string
  readonly baseUomCode: string
  readonly qty: string
  readonly stdQty: string | null
  /** Current recipe quantity of this ingredient per standard yield; null when the recipe no longer has it. */
  readonly recipeQty: string | null
  readonly valueDelta: number | null
}

export interface ProductionDetailView {
  readonly id: string
  readonly docNo: string
  readonly status: 'DRAFT' | 'POSTED' | 'CANCELED'
  readonly cancelReason: string | null
  readonly outletId: string
  readonly businessDate: string
  readonly bomId: string | null
  readonly outputSkuId: string
  readonly outputSkuCode: string
  readonly outputName: string
  readonly baseUomCode: string
  readonly outputQty: string
  readonly stdYieldQty: string | null
  readonly note: string | null
  readonly totalInputValue: number | null
  readonly unitCost: number | null
  readonly lines: readonly ProductionDetailLineView[]
}

export interface ProductionPostResultView {
  readonly id: string
  readonly docNo: string
  readonly totalInputValue: number | null
  readonly unitCost: number | null
  readonly applied: boolean
}
