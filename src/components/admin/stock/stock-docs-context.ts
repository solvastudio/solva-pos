import { createContext, useContext } from 'react'

/** Navigation helpers shared by the stock document pages (provided by `StockDocumentsLayout`). */
export interface StockDocsNav {
  /** Shows the "blocked by stocktake" banner above the page. */
  readonly showStocktakeBlock: (docNo: string) => void
}

export const StockDocsNavContext = createContext<StockDocsNav | null>(null)

export function useStockDocsNav(): StockDocsNav | null {
  return useContext(StockDocsNavContext)
}
