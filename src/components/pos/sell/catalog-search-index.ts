import type { SellCatalogItem } from './types'

export interface CatalogSearchEntry {
  readonly item: SellCatalogItem
  readonly name: string
  readonly code: string
  readonly skuCodes: readonly string[]
}

/** Lower-cases the searchable fields once per catalog load instead of once per keystroke. */
export function buildCatalogSearchIndex(items: readonly SellCatalogItem[]): CatalogSearchEntry[] {
  return items.map((item) => ({
    item,
    name: item.product.name.toLowerCase(),
    code: item.product.code.toLowerCase(),
    skuCodes: item.skus.map((s) => s.sku_code.toLowerCase()),
  }))
}

/** `query` must already be trimmed and lower-cased; an empty query matches everything. */
export function matchesCatalogQuery(entry: CatalogSearchEntry, query: string): boolean {
  if (!query) return true
  if (entry.name.includes(query) || entry.code.includes(query)) return true
  if (entry.item.product.search_tokens.some((token) => token.includes(query))) return true
  return entry.skuCodes.some((code) => code.includes(query))
}
