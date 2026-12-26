import type { GrWarning as StockFormWarning } from '~/modules/inventory/public'

/** Non-blocking finding returned by a draft save (i18n key plus params). */
export type { StockFormWarning }

/** Stock document shapes on the client are the inventory service output itself, under the names the screens use. */
export type {
  GrListRow as GrRow,
  TransferListRow as TransferRow,
  StocktakeListRow as StocktakeRow,
  SupplierRow as SupplierView,
  GraListRow as GraListRowView,
  GraDetail as GraDetailView,
  GraPostLineResult as GraPostLineResultView,
  GraPostResult as GraPostResultView,
  GrrSaveResult as GrrSaveResultView,
  GrrPostLineResult as GrrPostLineResultView,
  GrrPostResult as GrrPostResultView,
  GrrListRow as GrrListRowView,
  GrrDetail as GrrDetailView,
  MenuWasteLine as MenuWasteLineView,
  AdjPostLineResult as AdjPostLineResultView,
  AdjPostResult as AdjPostResultView,
  AdjListRow as AdjListRowView,
  AdjDetailLine as AdjDetailLineView,
  AdjDetail as AdjDetailView,
  ProductionBomListRow as ProductionBomListView,
  ProductionBomDetail as ProductionBomDetailView,
  ProductionListRow as ProductionListRowView,
  ProductionDetailLine as ProductionDetailLineView,
  ProductionDetail as ProductionDetailView,
} from '~/modules/inventory/public'

/** Catalog label of the SKU stored on a draft line, kept so the line still shows its item after the SKU is deactivated. */
export interface SavedSku {
  readonly skuId: string
  readonly skuCode: string
  readonly productName: string
  readonly uomCode: string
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

export interface ProductionPostResultView {
  readonly id: string
  readonly docNo: string
  readonly totalInputValue: number | null
  readonly unitCost: number | null
  readonly applied: boolean
}
