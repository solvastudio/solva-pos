import type { SaleCalc, SaleConfigSnapshot } from '~/lib/sales-calc'

export interface TaxDisplayRow {
  readonly code: 'PB1' | 'PPN'
  readonly rate: string
  readonly amount: number
}

export function formatTaxRate(rate: string): string {
  return rate.includes('.') ? rate.replace(/\.?0+$/, '') : rate
}

/** On-screen tax rows of a PPN_PB1 cart/bill, PB1 first; empty for other profiles. */
export function dualTaxDisplayRows(
  config: Pick<SaleConfigSnapshot, 'taxProfile' | 'ppnRate' | 'pb1Rate'>,
  calc: Pick<SaleCalc, 'taxGroups'>,
): TaxDisplayRow[] {
  if (config.taxProfile !== 'PPN_PB1' || !config.ppnRate || !config.pb1Rate) return []
  const amountOf = (code: 'PB1' | 'PPN') => calc.taxGroups?.find((g) => g.taxCode === code)?.taxAmount ?? 0
  return [
    { code: 'PB1' as const, rate: config.pb1Rate, amount: amountOf('PB1') },
    { code: 'PPN' as const, rate: config.ppnRate, amount: amountOf('PPN') },
  ].filter((r) => r.amount > 0)
}
