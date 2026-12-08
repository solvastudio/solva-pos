import { createContext, useContext } from 'react'

/** Navigation helpers shared across the stock documents tabs. */
export interface StockDocsNav {
  readonly showStocktakeBlock: (docNo: string) => void
  /** Opens the GR adjustment tab with a new draft for this posted goods receipt. */
  readonly openGrAdjustment: (goodsReceiptId: string) => void
  /** Opens the purchase return tab with a new draft for this posted goods receipt. */
  readonly openPurchaseReturn: (goodsReceiptId: string) => void
}

export const StockDocsNavContext = createContext<StockDocsNav | null>(null)

export function useStockDocsNav(): StockDocsNav | null {
  return useContext(StockDocsNavContext)
}
