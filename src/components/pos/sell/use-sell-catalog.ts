import { useEffect, useState } from 'react'
import { toCategoryTaxMap, type PriceResolution, type TaxCategoryNode } from '~/modules/catalog/shared'
import {
  getStockSnapshotsMap,
  listAllActiveBarcodes,
  listAllSkuUoms,
  listAllVisibleProducts,
  listOutletPricesForProducts,
} from '~/pos/data/catalog.repo'
import { listCategories, listUoms } from '~/pos/data/master.repo'
import { getMeta } from '~/pos/data/meta.repo'
import { getEstimatesBulk } from '~/pos/data/stock.repo'
import { catalogIndexGeneration } from '~/pos/db/catalog-index'
import { groupBarcodesBySku } from '~/pos/domain/catalog-search'
import type { SolvaDb } from '~/pos/db/solva-db'
import type { CategoryRecord } from '~/pos/db/types'
import { useCatalogRevision } from '~/pos/hooks/use-catalog-revision'
import { resolveCatalogPrice, skuUomKey } from './catalog-pricing'
import type { SellCatalogItem, SellSkuUomOption } from './types'

export interface SellCatalog {
  readonly categories: CategoryRecord[]
  readonly catalogItems: SellCatalogItem[]
  readonly uomOptionsBySku: Map<string, SellSkuUomOption[]>
  readonly barcodesBySkuId: ReadonlyMap<string, readonly string[]>
  readonly priceMap: Map<string, PriceResolution>
  readonly categoryTax: ReadonlyMap<string, TaxCategoryNode>
}

const EMPTY_CATALOG: SellCatalog = {
  categories: [],
  catalogItems: [],
  uomOptionsBySku: new Map(),
  barcodesBySkuId: new Map(),
  priceMap: new Map(),
  categoryTax: new Map(),
}

/**
 * Last catalog read, kept while the till runs: going back to the sell screen must not read every
 * product again. The sync cursor covers changes applied while the screen was closed.
 */
let cache: { db: SolvaDb; outletId: string; key: string; catalog: SellCatalog } | null = null

/**
 * Sell-screen catalog read from Dexie. It loads again after every sync pull that rebuilt the
 * catalog, so deactivated items and new prices reach the grid without leaving the screen (FR-CAT-005).
 */
export function useSellCatalog(
  db: SolvaDb | null,
  outletId: string | null,
): { catalog: SellCatalog; loadFailed: boolean; loading: boolean } {
  const revision = useCatalogRevision(db, outletId)
  const remembered = cache && cache.db === db && cache.outletId === outletId ? cache.catalog : null
  const [catalog, setCatalog] = useState<SellCatalog>(remembered ?? EMPTY_CATALOG)
  const [loaded, setLoaded] = useState(remembered !== null)
  const [loadFailed, setLoadFailed] = useState(false)

  useEffect(() => {
    if (!db || !outletId) return
    let cancelled = false
    const show = (next: SellCatalog) => {
      if (cancelled) return
      setCatalog(next)
      setLoaded(true)
      setLoadFailed(false)
    }
    void readThroughCache(db, outletId, show).catch(() => {
      if (!cancelled) setLoadFailed(true)
    })
    return () => {
      cancelled = true
    }
  }, [db, outletId, revision])

  return { catalog, loadFailed, loading: !loaded && !loadFailed }
}

async function readThroughCache(db: SolvaDb, outletId: string, show: (catalog: SellCatalog) => void): Promise<void> {
  const cursor = (await getMeta(db, 'catalog_cursor')) ?? 0
  const key = `${cursor}:${catalogIndexGeneration()}`
  const hit = cache && cache.db === db && cache.outletId === outletId && cache.key === key ? cache.catalog : null
  if (hit) show(hit)
  // Stock moves with every local sale, so only the master part of a cached catalog is reused as is.
  const catalog = hit ? await withCurrentStock(db, hit) : await loadSellCatalog(db, outletId)
  if (cursor > 0) cache = { db, outletId, key, catalog }
  if (catalog !== hit) show(catalog)
}

async function loadStockEstimates(db: SolvaDb) {
  const stocks = await getStockSnapshotsMap(db)
  return getEstimatesBulk(db, [...stocks.keys()])
}

/** Same object when no estimate changed, so the grid and the search index are not rebuilt. */
async function withCurrentStock(db: SolvaDb, catalog: SellCatalog): Promise<SellCatalog> {
  const estimates = await loadStockEstimates(db)
  let changed = false
  const catalogItems = catalog.catalogItems.map((item) => {
    const stockQty = estimates.get(item.defaultSku.id) ?? null
    if (stockQty === item.stockQty) return item
    changed = true
    return { ...item, stockQty }
  })
  return changed ? { ...catalog, catalogItems } : catalog
}

async function loadSellCatalog(db: SolvaDb, outletId: string): Promise<SellCatalog> {
  const [cats, uoms, entries, skuUoms, prices, estimates, barcodeRows] = await Promise.all([
    listCategories(db),
    listUoms(db),
    listAllVisibleProducts(db, outletId),
    listAllSkuUoms(db),
    listOutletPricesForProducts(db, outletId),
    loadStockEstimates(db),
    listAllActiveBarcodes(db),
  ])

  const uomById = new Map(uoms.map((u) => [u.id, u]))
  const uomOptionsBySku = new Map<string, SellSkuUomOption[]>()
  for (const su of skuUoms) {
    const uom = uomById.get(su.uom_id)
    if (!uom) continue
    const price = prices.get(skuUomKey(su.sku_id, su.uom_id)) ?? { kind: 'NO_PRICE' as const }
    const opt: SellSkuUomOption = { skuUom: su, uom, price }
    const list = uomOptionsBySku.get(su.sku_id)
    if (list) list.push(opt)
    else uomOptionsBySku.set(su.sku_id, [opt])
  }

  const catalogItems: SellCatalogItem[] = entries
    .map((entry): SellCatalogItem | null => {
      const defaultSku = entry.skus.find((s) => s.is_default) ?? entry.skus[0]
      if (!defaultSku) return null
      const baseUom = uomById.get(entry.product.base_uom_id) ?? null
      const price: PriceResolution = resolveCatalogPrice(
        entry.product,
        prices.get(skuUomKey(defaultSku.id, entry.product.base_uom_id)),
      )
      return {
        product: entry.product,
        defaultSku,
        skus: entry.skus,
        baseUom,
        price,
        // Estimate = server snapshot − local sales not yet ACKed (BR-STK-005).
        stockQty: estimates.get(defaultSku.id) ?? null,
      }
    })
    .filter((x): x is SellCatalogItem => x !== null)

  const barcodesBySkuId = groupBarcodesBySku(skuUoms, barcodeRows)

  const activeCats = cats.filter((c) => !c.deleted_at)
  const categoryTax = toCategoryTaxMap(
    activeCats.map((c) => ({ id: c.id, parentId: c.parent_id, taxCode: c.tax_code ?? null })),
  )

  return { categories: cats, catalogItems, uomOptionsBySku, barcodesBySkuId, priceMap: prices, categoryTax }
}
