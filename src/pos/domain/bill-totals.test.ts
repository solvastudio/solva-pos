import { describe, expect, it } from 'vitest'
import { computeBillTotals, computeEqualShareTotals, estimateBillGross, sumActiveLineGross } from './bill-totals'

describe('pos/domain/bill-totals', () => {
  const sampleItems = [
    {
      qty: '2',
      unit_price: 35000,
      taxable: true,
      discount_type: null,
      discount_pct: null,
      discount_input: null,
      status: 'ACTIVE' as const,
    },
    {
      qty: '2',
      unit_price: 8000,
      taxable: true,
      discount_type: null,
      discount_pct: null,
      discount_input: null,
      status: 'ACTIVE' as const,
    },
    {
      qty: '1',
      unit_price: 44500, // 42500 + 2000 modifier
      taxable: true,
      discount_type: null,
      discount_pct: null,
      discount_input: null,
      status: 'ACTIVE' as const,
    },
    {
      qty: '1',
      unit_price: 99999,
      taxable: true,
      discount_type: null,
      discount_pct: null,
      discount_input: null,
      status: 'VOIDED' as const,
    },
  ]

  const sampleBill = {
    bill_discount_type: 'PERCENT' as const,
    bill_discount_pct: '10.0000',
    bill_discount_input: null,
  }

  it('reproduces PRD Contoh 3a (taxable SC = 135.655) and Contoh 3b (non-taxable SC = 135.068) while ignoring VOIDED items', () => {
    const res3a = computeBillTotals({
      bill: sampleBill,
      items: sampleItems,
      cashRoundingUnit: 100,
      config: {
        priceTaxMode: 'EXCLUSIVE',
        taxProfile: 'PB1',
        taxRate: '10',
        serviceChargeEnabled: true,
        serviceChargeRate: '5',
        serviceChargeTaxable: true,
      },
    })
    expect(res3a.activeItemCount).toBe(3)
    expect(res3a.calc.grossTotal).toBe(130500)
    expect(res3a.calc.billDiscountTotal).toBe(13050)
    expect(res3a.calc.netSubtotal).toBe(117450)
    expect(res3a.calc.serviceCharge).toBe(5873)
    expect(res3a.calc.taxAmount).toBe(12332)
    expect(res3a.calc.grandTotal).toBe(135655)

    const res3b = computeBillTotals({
      bill: sampleBill,
      items: sampleItems,
      cashRoundingUnit: 100,
      config: {
        priceTaxMode: 'EXCLUSIVE',
        taxProfile: 'PB1',
        taxRate: '10',
        serviceChargeEnabled: true,
        serviceChargeRate: '5',
        serviceChargeTaxable: false,
      },
    })
    expect(res3b.calc.taxAmount).toBe(11745)
    expect(res3b.calc.grandTotal).toBe(135068)
  })
})

describe('sumActiveLineGross', () => {
  it('rounds each active line half-up with the kernel and skips other statuses', () => {
    const total = sumActiveLineGross([
      // Float gives 0.0715 * 25000 = 1787.4999…, which Math.round turns into 1787.
      { qty: '0.0715', unit_price: 25000, status: 'ACTIVE' },
      { qty: '2', unit_price: 8000, status: 'ACTIVE' },
      { qty: '1', unit_price: 99999, status: 'VOIDED' },
      { qty: '1', unit_price: 77777, status: 'MOVED' },
    ])
    expect(total).toBe(1788 + 16000)
  })

  it('returns zero for no active items', () => {
    expect(sumActiveLineGross([])).toBe(0)
  })
})

describe('pos/domain/computeEqualShareTotals', () => {
  const parentItems = [
    {
      sku_id: 'sku-1',
      uom_id: 'uom-1',
      qty: '2',
      unit_price: 35000,
      taxable: true,
      discount_type: null,
      discount_pct: null,
      discount_input: null,
      status: 'ACTIVE' as const,
    },
    {
      sku_id: 'sku-2',
      uom_id: 'uom-1',
      qty: '2',
      unit_price: 8000,
      taxable: true,
      discount_type: null,
      discount_pct: null,
      discount_input: null,
      status: 'ACTIVE' as const,
    },
    {
      sku_id: 'sku-3',
      uom_id: 'uom-1',
      qty: '1',
      unit_price: 44500,
      taxable: true,
      discount_type: null,
      discount_pct: null,
      discount_input: null,
      status: 'ACTIVE' as const,
    },
    {
      sku_id: 'sku-4',
      uom_id: 'uom-1',
      qty: '1',
      unit_price: 99999,
      taxable: true,
      discount_type: null,
      discount_pct: null,
      discount_input: null,
      status: 'VOIDED' as const,
    },
  ]
  const parentBill = {
    bill_discount_type: 'PERCENT' as const,
    bill_discount_pct: '10.0000',
    bill_discount_input: null,
  }
  const config = {
    priceTaxMode: 'EXCLUSIVE' as const,
    taxProfile: 'PB1' as const,
    taxRate: '10',
    serviceChargeEnabled: true,
    serviceChargeRate: '5',
    serviceChargeTaxable: true,
  }

  it('splits the parent grand total across shares and ignores VOIDED items', () => {
    const shares = [1, 2].map((shareIndex) =>
      computeEqualShareTotals({
        parentBill,
        parentItems,
        shareIndex,
        shareCount: 2,
        config,
        cashRoundingUnit: 100,
      }),
    )

    expect(shares[0]).not.toBeNull()
    expect(shares[1]).not.toBeNull()
    expect(shares[0]!.activeItemCount).toBe(3)
    expect(shares[0]!.calc.lines).toEqual([])
    // The parent grand total for these items is 135,655 (PRD Contoh 3a); shares add up to it exactly.
    expect(shares[0]!.calc.grandTotal + shares[1]!.calc.grandTotal).toBe(135655)
    expect(shares[0]!.roundingDelta).toBe(shares[0]!.cashTotal - shares[0]!.calc.grandTotal)
  })

  it('returns null without ACTIVE parent items or for a share index out of range', () => {
    const base = { parentBill, shareCount: 2, config, cashRoundingUnit: 100 as const }
    expect(
      computeEqualShareTotals({ ...base, parentItems: [parentItems[3]!], shareIndex: 1 }),
    ).toBeNull()
    expect(computeEqualShareTotals({ ...base, parentItems, parentBill, shareIndex: 3 })).toBeNull()
  })

  it('computes PPN_PB1 dual-tax bill totals (V-80) using taxLookup', () => {
    const dualConfig = {
      priceTaxMode: 'EXCLUSIVE' as const,
      taxProfile: 'PPN_PB1' as const,
      taxRate: '0',
      ppnRate: '11.0000',
      pb1Rate: '10.0000',
      serviceChargeEnabled: true,
      serviceChargeRate: '5.0000',
      serviceChargeTaxable: true,
    }
    const items = [
      {
        product_id: 'p-pb1',
        qty: '1',
        unit_price: 20000,
        taxable: true,
        discount_type: null,
        discount_pct: null,
        discount_input: null,
        status: 'ACTIVE' as const,
      },
      {
        product_id: 'p-ppn',
        qty: '1',
        unit_price: 10000,
        taxable: true,
        discount_type: null,
        discount_pct: null,
        discount_input: null,
        status: 'ACTIVE' as const,
      },
      {
        product_id: 'p-ex',
        qty: '1',
        unit_price: 5000,
        taxable: false,
        discount_type: null,
        discount_pct: null,
        discount_input: null,
        status: 'ACTIVE' as const,
      },
    ]
    const lookup = (id: string | null | undefined) =>
      id === 'p-pb1' ? 'PB1' : id === 'p-ppn' ? 'PPN' : id === 'p-ex' ? 'EXEMPT' : 'UNRESOLVED'

    const view = computeBillTotals({
      bill: { bill_discount_type: null, bill_discount_pct: null, bill_discount_input: null },
      items,
      config: dualConfig,
      cashRoundingUnit: 0,
      taxLookup: lookup,
    })

    expect(view.calc.serviceCharge).toBe(1000)
    expect(view.calc.taxAmount).toBe(3200)
    expect(view.calc.grandTotal).toBe(39200)
  })
})

describe('estimateBillGross', () => {
  const items = [{ qty: '1', unit_price: 10_000, status: 'ACTIVE' as const }]
  const share = (share_index: number) => ({ split_mode: 'EQUAL' as const, share_index, share_count: 3 })

  it('splits the parent gross over equal shares without losing a rupiah', () => {
    expect([1, 2, 3].map((i) => estimateBillGross(share(i), items))).toEqual([3334, 3333, 3333])
  })

  it('is unknown when the items are not on this device', () => {
    expect(estimateBillGross(share(1), [])).toBeNull()
    expect(estimateBillGross({ split_mode: null, share_index: null, share_count: null }, undefined)).toBeNull()
  })
})
