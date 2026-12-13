import { describe, expect, it } from 'vitest'
import { toMoney } from '~/lib/kernel'
import { dualTaxDisplayRows, formatTaxRate } from './tax-rows'

describe('pos/domain/tax-rows', () => {
  it('formats tax rates without trailing zeros', () => {
    expect(formatTaxRate('11.0000')).toBe('11')
    expect(formatTaxRate('2.5000')).toBe('2.5')
    expect(formatTaxRate('10')).toBe('10')
  })

  it('returns PB1 then PPN rows for PPN_PB1 and empty for single-tax profiles', () => {
    const calc = {
      taxGroups: [
        { taxCode: 'PB1' as const, netSubtotal: toMoney(20000), serviceCharge: toMoney(1000), taxBase: toMoney(21000), dpp: toMoney(21000), taxAmount: toMoney(2100) },
        { taxCode: 'PPN' as const, netSubtotal: toMoney(10000), serviceCharge: toMoney(0), taxBase: toMoney(10000), dpp: toMoney(10000), taxAmount: toMoney(1100) },
      ],
    }

    expect(dualTaxDisplayRows({ taxProfile: 'PPN' }, calc)).toEqual([])
    expect(dualTaxDisplayRows({ taxProfile: 'PPN_PB1', ppnRate: '11.0000', pb1Rate: '10.0000' }, calc)).toEqual([
      { code: 'PB1', rate: '10.0000', amount: 2100 },
      { code: 'PPN', rate: '11.0000', amount: 1100 },
    ])
    expect(
      dualTaxDisplayRows(
        { taxProfile: 'PPN_PB1', ppnRate: '11.0000', pb1Rate: '10.0000' },
        { taxGroups: [calc.taxGroups[1]!] },
      ),
    ).toEqual([{ code: 'PPN', rate: '11.0000', amount: 1100 }])
  })
})
