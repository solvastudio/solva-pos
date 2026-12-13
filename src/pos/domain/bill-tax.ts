import type { LineTaxCode, SaleConfigSnapshot } from '~/lib/sales-calc'
import { resolveEffectiveTax, type EffectiveTax, type TaxCategoryNode } from '~/modules/catalog/shared'

/** Effective tax of a product id, derived from the local master (BR-TAX-013). */
export type BillTaxLookup = (productId: string | null | undefined) => EffectiveTax

/**
 * Calc fields of one bill item. Single-tax profiles keep the stored `taxable` flag (BR-TAX-014).
 * Under PPN_PB1 the tax comes from the lookup; tax-free and unresolved items are both treated as not taxable
 * here, because this function only feeds display totals — payment is blocked separately for unresolved items.
 */
export function lineTaxForBillItem(
  taxProfile: SaleConfigSnapshot['taxProfile'],
  item: { readonly taxable: boolean; readonly product_id?: string | null },
  lookup: BillTaxLookup | undefined,
): { taxable: boolean; taxCode?: LineTaxCode } {
  if (taxProfile !== 'PPN_PB1') return { taxable: item.taxable }
  const effective = lookup ? lookup(item.product_id) : 'UNRESOLVED'
  if (effective === 'PPN' || effective === 'PB1') return { taxable: true, taxCode: effective }
  return { taxable: false }
}

/** Items whose tax cannot be resolved; a non-empty result blocks payment under PPN_PB1 (BR-TAX-015). */
export function findUnresolvedBillItems<T extends { readonly product_id?: string | null }>(
  taxProfile: SaleConfigSnapshot['taxProfile'],
  items: readonly T[],
  lookup: BillTaxLookup | undefined,
): T[] {
  if (taxProfile !== 'PPN_PB1') return []
  return items.filter((it) => !lookup || lookup(it.product_id) === 'UNRESOLVED')
}

/** Builds a lookup from local product rows and the category chain (`toCategoryTaxMap`). */
export function createBillTaxLookup(
  products: Iterable<{ id: string; taxable: boolean; tax_code?: 'PPN' | 'PB1' | null; category_id: string }>,
  categoryTax: ReadonlyMap<string, TaxCategoryNode>,
): BillTaxLookup {
  const byProduct = new Map<string, EffectiveTax>()
  for (const p of products) {
    byProduct.set(
      p.id,
      resolveEffectiveTax(
        { taxable: p.taxable, taxCode: p.tax_code ?? null, categoryId: p.category_id },
        categoryTax,
      ),
    )
  }
  return (productId) => (productId ? (byProduct.get(productId) ?? 'UNRESOLVED') : 'UNRESOLVED')
}
