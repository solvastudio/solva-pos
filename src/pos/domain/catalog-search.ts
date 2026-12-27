import type { ProductRecord, SkuRecord, SkuUomBarcodeRecord, SkuUomRecord } from '~/pos/db/types'

type Searchable = { product: ProductRecord; skus: readonly SkuRecord[] }

export interface CatalogSearchEntry<T extends Searchable> {
  readonly item: T
  /** Name, code, search tokens and SKU codes, lower-cased, one per line. */
  readonly text: string
  readonly barcodes: readonly string[]
}

const DIGITS_MIN_4 = /^\d{4,}$/

/** Every active barcode of a SKU, over all its units. */
export function groupBarcodesBySku(
  skuUoms: readonly SkuUomRecord[],
  barcodeRows: readonly SkuUomBarcodeRecord[],
): Map<string, string[]> {
  const skuIdBySkuUomId = new Map(skuUoms.map((su) => [su.id, su.sku_id]))
  const bySku = new Map<string, string[]>()
  for (const r of barcodeRows) {
    const skuId = skuIdBySkuUomId.get(r.sku_uom_id)
    if (!skuId) continue
    const list = bySku.get(skuId)
    if (list) list.push(r.barcode)
    else bySku.set(skuId, [r.barcode])
  }
  return bySku
}

/** Lower-cases the searchable fields once per catalog load instead of once per keystroke. */
export function buildCatalogSearchIndex<T extends Searchable>(
  items: readonly T[],
  barcodesBySkuId: ReadonlyMap<string, readonly string[]> = new Map(),
): CatalogSearchEntry<T>[] {
  return items.map((item) => ({
    item,
    text: [item.product.name, item.product.code, ...item.product.search_tokens, ...item.skus.map((s) => s.sku_code)]
      .join('\n')
      .toLowerCase(),
    barcodes: item.skus.flatMap((s) => barcodesBySkuId.get(s.id) ?? []),
  }))
}

/** A parent category tab also shows its sub-categories (BR-CAT-001). Null = no category filter. */
export function categoryScope(
  categories: readonly { id: string; parent_id: string | null }[],
  selectedId: string | null,
): ReadonlySet<string> | null {
  if (!selectedId) return null
  return new Set([selectedId, ...categories.filter((c) => c.parent_id === selectedId).map((c) => c.id)])
}

/** Tabs worth showing: categories with something to sell, plus their parents. */
export function categoriesWithItems<C extends { id: string; parent_id: string | null }>(
  categories: readonly C[],
  items: readonly { product: { category_id: string | null } }[],
): C[] {
  const used = new Set(items.map((i) => i.product.category_id))
  const parents = new Set(categories.filter((c) => used.has(c.id)).map((c) => c.parent_id))
  return categories.filter((c) => used.has(c.id) || parents.has(c.id))
}

/** `query` must already be trimmed and lower-cased; an empty query matches everything. */
export function matchesCatalogQuery(entry: CatalogSearchEntry<Searchable>, query: string): boolean {
  // Every word has to appear, in any order: "kopi gula" finds "Kopi Susu Gula Aren".
  if (query.split(/\s+/).every((word) => entry.text.includes(word))) return true
  // Barcode prefix only for digit queries of 4+ characters (FR-POS-017).
  return DIGITS_MIN_4.test(query) && entry.barcodes.some((b) => b.startsWith(query))
}
