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
import { getEstimatesBulk } from '~/pos/data/stock.repo'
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
 * Sell-screen catalog read from Dexie. It loads again after every sync pull that rebuilt the
 * catalog, so deactivated items and new prices reach the grid without leaving the screen (FR-CAT-005).
 */
export function useSellCatalog(
  db: SolvaDb | null,
  outletId: string | null,
): { catalog: SellCatalog; loadFailed: boolean } {
  const revision = useCatalogRevision(db, outletId)
  const [catalog, setCatalog] = useState<SellCatalog>(EMPTY_CATALOG)
  const [loadFailed, setLoadFailed] = useState(false)

  useEffect(() => {
    if (!db || !outletId) return
    let cancelled = false
    void loadSellCatalog(db, outletId).then(
      (next) => {
        if (cancelled) return
        setCatalog(next)
        setLoadFailed(false)
      },
      () => {
        if (!cancelled) setLoadFailed(true)
      },
    )
    return () => {
      cancelled = true
    }
  }, [db, outletId, revision])

  return { catalog, loadFailed }
}

async function loadSellCatalog(db: SolvaDb, outletId: string): Promise<SellCatalog> {
  const [cats, uoms, entries, skuUoms, prices, stocks, barcodeRows] = await Promise.all([
    listCategories(db),
    listUoms(db),
    listAllVisibleProducts(db, outletId),
    listAllSkuUoms(db),
    listOutletPricesForProducts(db, outletId),
    getStockSnapshotsMap(db),
    listAllActiveBarcodes(db),
  ])
  const estimates = await getEstimatesBulk(db, [...stocks.keys()])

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

  const skuIdBySkuUomId = new Map(skuUoms.map((su) => [su.id, su.sku_id]))
  const barcodesBySkuId = new Map<string, string[]>()
  for (const r of barcodeRows) {
    const skuId = skuIdBySkuUomId.get(r.sku_uom_id)
    if (!skuId) continue
    const list = barcodesBySkuId.get(skuId)
    if (list) list.push(r.barcode)
    else barcodesBySkuId.set(skuId, [r.barcode])
  }

  const activeCats = cats.filter((c) => !c.deleted_at)
  const categoryTax = toCategoryTaxMap(
    activeCats.map((c) => ({ id: c.id, parentId: c.parent_id, taxCode: c.tax_code ?? null })),
  )

  return { categories: cats, catalogItems, uomOptionsBySku, barcodesBySkuId, priceMap: prices, categoryTax }
}
