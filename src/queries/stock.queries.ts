import { queryOptions } from '@tanstack/react-query'
import {
  getAdjFn,
  getGrFn,
  getGraFn,
  getGrrFn,
  getProductionBomFn,
  getProductionOrderFn,
  getSkuOptionsByIdsFn,
  getStocktakeFn,
  getTransferFn,
  listAdjPageFn,
  listAdjustableProductionOrdersFn,
  listGrFn,
  listGrLineNetStatesFn,
  listGrPageFn,
  listGraPageFn,
  listGrrPageFn,
  listProductionBomsFn,
  listProductionOrdersPageFn,
  listStocktakesPageFn,
  listSuppliersFn,
  listTransfersPageFn,
} from '~/functions/inventory/stock-read.fn'
import type { StockDocListQuery } from '~/lib/contracts/inventory'

// Keys start with ['admin', slug, 'stock'] so `useStockInvalidate` refreshes all of them.

/** Suppliers; `includeInactive` is true for names on old documents, false for pickers. */
export function stockSuppliersQueryOptions(slug: string, includeInactive: boolean) {
  return queryOptions({
    queryKey: ['admin', slug, 'stock', 'suppliers', includeInactive],
    queryFn: () => listSuppliersFn({ data: includeInactive ? { includeInactive: true } : {} }),
  })
}

/** Prefix of the pages the stock SKU picker caches; the picker appends the search text. */
export function stockSkuSearchKey(slug: string, kind: 'STOCK' | 'MENU') {
  return ['admin', slug, 'stock', 'sku-search', kind] as const
}

/** Picker rows (with units) of known SKU ids, e.g. the lines of a saved document. Order-insensitive. */
export function stockSkusByIdsQueryOptions(slug: string, skuIds: readonly string[]) {
  const ids = [...new Set(skuIds)].sort()
  return queryOptions({
    queryKey: ['admin', slug, 'stock', 'skus-by-ids', ids],
    queryFn: () => getSkuOptionsByIdsFn({ data: { skuIds: ids } }),
  })
}

export function grPageQueryOptions(slug: string, query: StockDocListQuery) {
  return queryOptions({
    queryKey: ['admin', slug, 'stock', 'gr', 'page', query],
    queryFn: () => listGrPageFn({ data: query }),
  })
}

export function grDetailQueryOptions(slug: string, id: string) {
  return queryOptions({
    queryKey: ['admin', slug, 'stock', 'gr', id],
    queryFn: () => getGrFn({ data: { id } }),
  })
}

export function graPageQueryOptions(slug: string, query: StockDocListQuery) {
  return queryOptions({
    queryKey: ['admin', slug, 'stock', 'gra', 'page', query],
    queryFn: () => listGraPageFn({ data: query }),
  })
}

export function graDetailQueryOptions(slug: string, id: string) {
  return queryOptions({
    queryKey: ['admin', slug, 'stock', 'gra', id],
    queryFn: () => getGraFn({ data: { id } }),
  })
}

/** Net state of every line of a goods receipt; same key as the one `GraForm` and `GrrForm` use. */
export function grLineNetStatesQueryOptions(slug: string, goodsReceiptId: string) {
  return queryOptions({
    queryKey: ['admin', slug, 'stock', 'gr-line-states', goodsReceiptId],
    queryFn: () => listGrLineNetStatesFn({ data: { goodsReceiptId } }),
  })
}

export function stockGrPostedOptionsQueryOptions(slug: string) {
  return queryOptions({
    queryKey: ['admin', slug, 'stock', 'gr'],
    queryFn: () => listGrFn({ data: {} }),
  })
}

export function grrPageQueryOptions(slug: string, query: StockDocListQuery) {
  return queryOptions({
    queryKey: ['admin', slug, 'stock', 'grr', 'page', query],
    queryFn: () => listGrrPageFn({ data: query }),
  })
}

export function grrDetailQueryOptions(slug: string, id: string) {
  return queryOptions({
    queryKey: ['admin', slug, 'stock', 'grr', id],
    queryFn: () => getGrrFn({ data: { id } }),
  })
}

export function adjPageQueryOptions(slug: string, query: StockDocListQuery) {
  return queryOptions({
    queryKey: ['admin', slug, 'stock', 'adj', 'page', query],
    queryFn: () => listAdjPageFn({ data: query }),
  })
}

export function adjDetailQueryOptions(slug: string, id: string) {
  return queryOptions({
    queryKey: ['admin', slug, 'stock', 'adj', id],
    queryFn: () => getAdjFn({ data: { id } }),
  })
}

export function transfersPageQueryOptions(slug: string, query: StockDocListQuery) {
  return queryOptions({
    queryKey: ['admin', slug, 'stock', 'transfers', 'page', query],
    queryFn: () => listTransfersPageFn({ data: query }),
  })
}

export function transferDetailQueryOptions(slug: string, id: string) {
  return queryOptions({
    queryKey: ['admin', slug, 'stock', 'transfer', id],
    queryFn: () => getTransferFn({ data: { id } }),
  })
}

export function stocktakesPageQueryOptions(slug: string, query: StockDocListQuery) {
  return queryOptions({
    queryKey: ['admin', slug, 'stock', 'stocktakes', 'page', query],
    queryFn: () => listStocktakesPageFn({ data: query }),
  })
}

export function stocktakeDetailQueryOptions(slug: string, id: string) {
  return queryOptions({
    queryKey: ['admin', slug, 'stock', 'stocktake', id],
    queryFn: () => getStocktakeFn({ data: { id } }),
  })
}

export function productionBomsQueryOptions(slug: string) {
  return queryOptions({
    queryKey: ['admin', slug, 'stock', 'production-boms'],
    queryFn: () => listProductionBomsFn(),
  })
}

export function productionBomQueryOptions(slug: string, id: string) {
  return queryOptions({
    queryKey: ['admin', slug, 'stock', 'production-boms', id],
    queryFn: () => getProductionBomFn({ data: { id } }),
  })
}

export function productionPageQueryOptions(slug: string, query: StockDocListQuery) {
  return queryOptions({
    queryKey: ['admin', slug, 'stock', 'production', 'page', query],
    queryFn: () => listProductionOrdersPageFn({ data: query }),
  })
}

export function productionDetailQueryOptions(slug: string, id: string) {
  return queryOptions({
    queryKey: ['admin', slug, 'stock', 'production', id],
    queryFn: () => getProductionOrderFn({ data: { id } }),
  })
}

export function adjustableProductionOrdersQueryOptions(slug: string, outletId: string) {
  return queryOptions({
    queryKey: ['admin', slug, 'stock', 'adjustable-production-orders', outletId],
    queryFn: () => listAdjustableProductionOrdersFn({ data: { outletId } }),
    enabled: outletId !== '',
  })
}
