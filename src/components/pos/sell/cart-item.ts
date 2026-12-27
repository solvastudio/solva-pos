import { resolveEffectiveTax, type PriceResolution, type TaxCategoryNode } from '~/modules/catalog/shared'
import type { ProductRecord, SkuRecord } from '~/pos/db/types'
import type { ResolvedCartItem } from '~/pos/domain/cart'
import { resolveCatalogPrice, skuUomKey } from './catalog-pricing'
import type { SellSkuUomOption } from './types'

/** Choices of the variant picker, priced the same way on the Sell and the Bill screen. */
export function variantOptions(
  product: ProductRecord,
  skus: readonly SkuRecord[],
  priceMap: ReadonlyMap<string, PriceResolution>,
): { sku: SkuRecord; price: PriceResolution }[] {
  return skus.map((sku) => ({
    sku,
    price: resolveCatalogPrice(product, priceMap.get(skuUomKey(sku.id, product.base_uom_id))),
  }))
}

/**
 * Cart item of one SKU in the product's base unit. Returns null when the base unit has not synced yet:
 * the unit code and factor are copied into the sale snapshot, so they are never invented.
 */
export function buildCartItemForSku(
  product: ProductRecord,
  sku: SkuRecord,
  price: PriceResolution,
  uomOptions: readonly SellSkuUomOption[],
  categoryTax: ReadonlyMap<string, TaxCategoryNode>,
): ResolvedCartItem | null {
  const baseOpt = uomOptions.find((o) => o.uom.id === product.base_uom_id)
  if (!baseOpt) return null
  return {
    skuId: sku.id,
    productId: product.id,
    uomId: product.base_uom_id,
    skuCode: sku.sku_code,
    itemName: product.name,
    variantLabel: sku.variant_label ?? undefined,
    uomCode: baseOpt.uom.code,
    conversionFactor: baseOpt.skuUom.conversion_factor,
    taxable: product.taxable,
    effectiveTax: resolveEffectiveTax(
      { taxable: product.taxable, taxCode: product.tax_code ?? null, categoryId: product.category_id },
      categoryTax,
    ),
    productType: product.product_type as 'RETAIL' | 'MENU_FNB',
    trackStock: product.track_stock,
    allowFraction: baseOpt.uom.allow_fraction,
    price,
  }
}
