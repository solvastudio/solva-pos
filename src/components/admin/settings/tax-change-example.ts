import { parseQty, roundCashDue, toMoney, type CashRoundingUnit } from '~/lib/kernel'
import {
  calcSale,
  selectTaxRate,
  type SaleConfigSnapshot,
  type TaxRateRow,
} from '~/lib/sales-calc'

/** Illustrative price used in the confirmation dialog (whole rupiah, one unit). */
export const TAX_CHANGE_EXAMPLE_PRICE = 10_000

export interface TaxSettingsLike {
  readonly taxProfile: 'NONE' | 'PPN' | 'PB1' | 'PPN_PB1'
  readonly priceTaxMode: 'INCLUSIVE' | 'EXCLUSIVE'
  readonly cashRoundingUnit: CashRoundingUnit
  readonly serviceChargeEnabled: boolean
  readonly serviceChargeRate: string
  readonly serviceChargeTaxable: boolean
}

/** Total the customer pays for one item of TAX_CHANGE_EXAMPLE_PRICE under `s`, or null when no tax rate exists. */
export function exampleCustomerTotal(
  s: TaxSettingsLike,
  rates: readonly TaxRateRow[],
  outletId: string,
  businessDate: string,
): number | null {
  let taxRate = '0'
  let ppnRate: string | undefined
  let pb1Rate: string | undefined
  if (s.taxProfile === 'PPN_PB1') {
    const ppn = selectTaxRate(rates, 'PPN', outletId, businessDate)
    const pb1 = selectTaxRate(rates, 'PB1', outletId, businessDate)
    if (!ppn || !pb1) return null
    ppnRate = ppn.rate
    pb1Rate = pb1.rate
  } else if (s.taxProfile !== 'NONE') {
    const picked = selectTaxRate(rates, s.taxProfile, outletId, businessDate)
    if (!picked) return null
    taxRate = picked.rate
  }
  const config: SaleConfigSnapshot = {
    priceTaxMode: s.priceTaxMode,
    taxProfile: s.taxProfile,
    taxRate,
    ...(ppnRate && pb1Rate ? { ppnRate, pb1Rate } : {}),
    serviceChargeEnabled: s.serviceChargeEnabled,
    serviceChargeRate: s.serviceChargeEnabled ? s.serviceChargeRate : '0',
    serviceChargeTaxable: s.serviceChargeTaxable,
  }
  const calc = calcSale({
    lines: [
      {
        lineNo: 1,
        skuId: 'example',
        uomId: 'example',
        qty: parseQty('1'),
        unitPrice: toMoney(TAX_CHANGE_EXAMPLE_PRICE),
        taxable: true,
        ...(s.taxProfile === 'PPN_PB1' ? { taxCode: 'PB1' as const } : {}),
      },
    ],
    config,
  })
  return roundCashDue(calc.grandTotal, s.cashRoundingUnit)
}
