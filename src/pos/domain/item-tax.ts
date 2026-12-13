import type { LineTaxCode, SaleConfigSnapshot } from '~/lib/sales-calc'
import type { EffectiveTax } from '~/modules/catalog/shared'

export type ItemTaxResolution =
  | { readonly ok: true; readonly taxable: boolean; readonly taxCode: LineTaxCode | null }
  | { readonly ok: false; readonly error: 'TAX_UNRESOLVED' }

/**
 * Tax of one item under the outlet profile (BR-TAX-013). Single-tax profiles keep the product flag and
 * ignore category taxes (BR-TAX-014); PPN_PB1 requires a resolved tax and refuses the rest.
 */
export function resolveItemTax(
  taxProfile: SaleConfigSnapshot['taxProfile'],
  item: { readonly taxable: boolean; readonly effectiveTax?: EffectiveTax },
): ItemTaxResolution {
  if (taxProfile !== 'PPN_PB1') return { ok: true, taxable: item.taxable, taxCode: null }
  const effective = item.effectiveTax ?? (item.taxable ? 'UNRESOLVED' : 'EXEMPT')
  if (effective === 'PPN' || effective === 'PB1') return { ok: true, taxable: true, taxCode: effective }
  if (effective === 'EXEMPT') return { ok: true, taxable: false, taxCode: null }
  return { ok: false, error: 'TAX_UNRESOLVED' }
}
