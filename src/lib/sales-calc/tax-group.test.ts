import { describe, expect, it } from 'vitest'
import { lineTaxCode, taxRateFor } from './tax-group'
import { SalesCalcError, type SaleConfigSnapshot } from './types'

const baseConfig: SaleConfigSnapshot = {
  priceTaxMode: 'EXCLUSIVE',
  taxProfile: 'PPN_PB1',
  taxRate: '0',
  ppnRate: '11',
  pb1Rate: '10',
  serviceChargeEnabled: false,
  serviceChargeRate: '0',
  serviceChargeTaxable: true,
}

describe('lib/sales-calc/tax-group', () => {
  it('resolves lineTaxCode across NONE, PPN, PB1, and PPN_PB1', () => {
    expect(lineTaxCode({ taxProfile: 'NONE' }, { taxable: true })).toBeNull()
    expect(lineTaxCode({ taxProfile: 'PPN' }, { taxable: true })).toBe('PPN')
    expect(lineTaxCode({ taxProfile: 'PB1' }, { taxable: true })).toBe('PB1')

    for (const taxProfile of ['NONE', 'PPN', 'PB1', 'PPN_PB1'] as const) {
      expect(lineTaxCode({ taxProfile }, { taxable: false, taxCode: 'PB1' })).toBeNull()
    }

    expect(lineTaxCode({ taxProfile: 'PPN_PB1' }, { taxable: true, taxCode: 'PB1' })).toBe('PB1')
    expect(() => lineTaxCode({ taxProfile: 'PPN_PB1' }, { taxable: true })).toThrow(SalesCalcError)
    try {
      lineTaxCode({ taxProfile: 'PPN_PB1' }, { taxable: true })
    } catch (err) {
      expect((err as SalesCalcError).code).toBe('INVALID_LINE')
    }
  })

  it('resolves taxRateFor and throws INVALID_CONFIG when missing or invalid', () => {
    expect(taxRateFor(baseConfig, 'PPN')).toBe('11')
    expect(taxRateFor(baseConfig, 'PB1')).toBe('10')

    const missingPb1: SaleConfigSnapshot = { ...baseConfig, pb1Rate: undefined }
    expect(() => taxRateFor(missingPb1, 'PB1')).toThrow(SalesCalcError)
    try {
      taxRateFor(missingPb1, 'PB1')
    } catch (err) {
      expect((err as SalesCalcError).code).toBe('INVALID_CONFIG')
    }

    const singlePpn: SaleConfigSnapshot = { ...baseConfig, taxProfile: 'PPN', taxRate: '11' }
    expect(taxRateFor(singlePpn, 'PPN')).toBe('11')
  })
})
