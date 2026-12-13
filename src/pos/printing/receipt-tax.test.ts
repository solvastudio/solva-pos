import { describe, expect, it } from 'vitest'
import { dualTaxRows } from './receipt-tax'

describe('pos/printing/receipt-tax', () => {
  it('returns empty for non-PPN_PB1 or missing rates', () => {
    expect(
      dualTaxRows({ tax_profile: 'PPN', ppn_rate: '11.0000', pb1_rate: '10.0000' }, [
        { tax_code: 'PPN', tax_alloc: 1100 },
      ]),
    ).toEqual([])
    expect(
      dualTaxRows({ tax_profile: 'PPN_PB1', ppn_rate: null, pb1_rate: '10.0000' }, [
        { tax_code: 'PB1', tax_alloc: 2100 },
      ]),
    ).toEqual([])
  })

  it('orders PB1 first then PPN and omits zero-amount groups', () => {
    expect(
      dualTaxRows({ tax_profile: 'PPN_PB1', ppn_rate: '11.0000', pb1_rate: '10.0000' }, [
        { tax_code: 'PPN', tax_alloc: 1100 },
        { tax_code: 'PB1', tax_alloc: 2100 },
        { tax_code: null, tax_alloc: 0 },
      ]),
    ).toEqual([
      { code: 'PB1', rate: '10.0000', amount: 2100 },
      { code: 'PPN', rate: '11.0000', amount: 1100 },
    ])

    expect(
      dualTaxRows({ tax_profile: 'PPN_PB1', ppn_rate: '11.0000', pb1_rate: '10.0000' }, [
        { tax_code: 'PPN', tax_alloc: 1100 },
      ]),
    ).toEqual([{ code: 'PPN', rate: '11.0000', amount: 1100 }])
  })

  it('aggregates SHARE lines from V-83 share 1', () => {
    expect(
      dualTaxRows({ tax_profile: 'PPN_PB1', ppn_rate: '11.0000', pb1_rate: '10.0000' }, [
        { tax_code: 'PB1', tax_alloc: 700 },
        { tax_code: 'PPN', tax_alloc: 366 },
        { tax_code: null, tax_alloc: 0 },
      ]),
    ).toEqual([
      { code: 'PB1', rate: '10.0000', amount: 700 },
      { code: 'PPN', rate: '11.0000', amount: 366 },
    ])
  })
})
