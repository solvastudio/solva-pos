import type { PriceResolution } from '~/modules/catalog/shared'
import type { ProductRecord } from '~/pos/db/types'

/** Key of the per-(SKU, UoM) price map built from Dexie `price_entry` rows. */
export function skuUomKey(skuId: string, uomId: string): string {
  return `${skuId}::${uomId}`
}

/** Price shown for a catalog item: open-price products only carry the stored price as a suggestion. */
export function resolveCatalogPrice(
  product: Pick<ProductRecord, 'is_open_price'>,
  raw: PriceResolution | undefined,
): PriceResolution {
  if (product.is_open_price) {
    return { kind: 'OPEN_PRICE', suggested: raw?.kind === 'PRICE' ? raw.price : null }
  }
  return raw ?? { kind: 'NO_PRICE' }
}
