import { describe, expect, it } from 'vitest'
import type { TaxRateRow } from '~/lib/sales-calc'
import { exampleCustomerTotal } from './tax-change-example'

const RATES: readonly TaxRateRow[] = [
  { id: 'r-ppn', taxCode: 'PPN', outletId: null, rate: '11', effectiveFrom: '2020-01-01' },
  { id: 'r-pb1', taxCode: 'PB1', outletId: null, rate: '10', effectiveFrom: '2020-01-01' },
]

describe('admin/settings/tax-change-example', () => {
  it('computes customer total across tax profiles, modes, service charge, and rounding', () => {
    expect(
      exampleCustomerTotal(
        {
          taxProfile: 'NONE',
          priceTaxMode: 'EXCLUSIVE',
          cashRoundingUnit: 0,
          serviceChargeEnabled: false,
          serviceChargeRate: '0',
          serviceChargeTaxable: false,
        },
        RATES,
        'o1',
        '2026-12-12',
      ),
    ).toBe(10_000)

    expect(
      exampleCustomerTotal(
        {
          taxProfile: 'PPN',
          priceTaxMode: 'EXCLUSIVE',
          cashRoundingUnit: 0,
          serviceChargeEnabled: false,
          serviceChargeRate: '0',
          serviceChargeTaxable: false,
        },
        RATES,
        'o1',
        '2026-12-12',
      ),
    ).toBe(11_100)

    expect(
      exampleCustomerTotal(
        {
          taxProfile: 'PPN',
          priceTaxMode: 'INCLUSIVE',
          cashRoundingUnit: 0,
          serviceChargeEnabled: false,
          serviceChargeRate: '0',
          serviceChargeTaxable: false,
        },
        RATES,
        'o1',
        '2026-12-12',
      ),
    ).toBe(10_000)

    expect(
      exampleCustomerTotal(
        {
          taxProfile: 'PPN',
          priceTaxMode: 'EXCLUSIVE',
          cashRoundingUnit: 500,
          serviceChargeEnabled: false,
          serviceChargeRate: '0',
          serviceChargeTaxable: false,
        },
        RATES,
        'o1',
        '2026-12-12',
      ),
    ).toBe(11_000)

    expect(
      exampleCustomerTotal(
        {
          taxProfile: 'PB1',
          priceTaxMode: 'EXCLUSIVE',
          cashRoundingUnit: 0,
          serviceChargeEnabled: true,
          serviceChargeRate: '5',
          serviceChargeTaxable: false,
        },
        RATES,
        'o1',
        '2026-12-12',
      ),
    ).toBe(11_500)

    expect(
      exampleCustomerTotal(
        {
          taxProfile: 'PPN',
          priceTaxMode: 'EXCLUSIVE',
          cashRoundingUnit: 0,
          serviceChargeEnabled: false,
          serviceChargeRate: '0',
          serviceChargeTaxable: false,
        },
        [],
        'o1',
        '2026-12-12',
      ),
    ).toBeNull()

    expect(
      exampleCustomerTotal(
        {
          taxProfile: 'PPN_PB1',
          priceTaxMode: 'EXCLUSIVE',
          cashRoundingUnit: 0,
          serviceChargeEnabled: false,
          serviceChargeRate: '0',
          serviceChargeTaxable: false,
        },
        RATES,
        'o1',
        '2026-12-12',
      ),
    ).toBe(11_000)

    expect(
      exampleCustomerTotal(
        {
          taxProfile: 'PPN_PB1',
          priceTaxMode: 'EXCLUSIVE',
          cashRoundingUnit: 0,
          serviceChargeEnabled: false,
          serviceChargeRate: '0',
          serviceChargeTaxable: false,
        },
        RATES.filter((r) => r.taxCode !== 'PPN'),
        'o1',
        '2026-12-12',
      ),
    ).toBeNull()
  })
})
