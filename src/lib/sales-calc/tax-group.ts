import { parsePercentScaled4 } from './line'
import { SalesCalcError, type CartLineInput, type LineTaxCode, type SaleConfigSnapshot } from './types'

/**
 * Tax a line is charged with under `config` (BR-TAX-012): `null` for tax free lines.
 * Single-tax profiles charge every taxable line with the profile's tax; `PPN_PB1` reads `line.taxCode`.
 */
export function lineTaxCode(
  config: Pick<SaleConfigSnapshot, 'taxProfile'>,
  line: Pick<CartLineInput, 'taxable' | 'taxCode'>,
): LineTaxCode | null {
  if (!line.taxable) return null
  if (config.taxProfile === 'PPN_PB1') {
    if (line.taxCode !== 'PPN' && line.taxCode !== 'PB1') {
      throw new SalesCalcError('INVALID_LINE', 'taxCode is required for taxable lines when taxProfile is PPN_PB1')
    }
    return line.taxCode
  }
  if (config.taxProfile === 'PPN' || config.taxProfile === 'PB1') return config.taxProfile
  return null
}

/** Percent string of `code` under `config`; validates it (`INVALID_CONFIG`). */
export function taxRateFor(config: SaleConfigSnapshot, code: LineTaxCode): string {
  const rate =
    config.taxProfile === 'PPN_PB1' ? (code === 'PPN' ? config.ppnRate : config.pb1Rate) : config.taxRate
  if (rate === undefined || parsePercentScaled4(rate) === null) {
    throw new SalesCalcError('INVALID_CONFIG', `Invalid or missing ${code} rate: "${String(rate)}"`)
  }
  return rate
}
