import { createContext, useContext, useState } from 'react'
import type { StockDocSectionId } from '~/lib/admin-nav/stock-docs'

/** State and helpers shared by the stock document pages (provided by `StockDocumentsLayout`). */
export interface StockDocsNav {
  /** Shows the "blocked by stocktake" banner above the page. */
  readonly showStocktakeBlock: (docNo: string) => void
  /** Outlet filter of the list pages, shared by the tabs of one menu; `''` means every outlet. */
  readonly outletId: string
  readonly setOutletId: (outletId: string) => void
}

export const StockDocsNavContext = createContext<StockDocsNav | null>(null)

export function useStockDocsNav(): StockDocsNav | null {
  return useContext(StockDocsNavContext)
}

/** Outlet filter held by the layout: kept while the menu stays the same, cleared when it changes. */
export function useSectionOutletFilter(section: StockDocSectionId | null) {
  const [state, setState] = useState({ section, outletId: '' })
  // `null` is the index URL that only redirects; it keeps the current value.
  if (section && state.section !== section) setState({ section, outletId: '' })
  const setOutletId = (outletId: string) => setState((prev) => ({ ...prev, outletId }))
  return [state.outletId, setOutletId] as const
}

/** Outlet filter of a list page: the shared one inside the layout, local state outside it. */
export function useStockOutletFilter() {
  const nav = useContext(StockDocsNavContext)
  const [localId, setLocalId] = useState('')
  return nav ? ([nav.outletId, nav.setOutletId] as const) : ([localId, setLocalId] as const)
}
