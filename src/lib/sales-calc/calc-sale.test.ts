import { describe, expect, it } from 'vitest'
import { parseQty, toMoney } from '~/lib/kernel'
import { calcSale } from './calc-sale'
import { settlePayments } from './payment'
import { SALES_CALC_VECTORS } from './sales-calc.vectors'
import { SalesCalcError } from './types'

describe('sales-calc/calcSale (V-04..V-09, V-30 & edge cases)', () => {
  it('matches every canonical accounting test vector cleanly', () => {
    for (const v of SALES_CALC_VECTORS) {
      const res = calcSale(v.input)
      if (v.expected.grossTotal !== undefined) expect(res.grossTotal, v.id).toBe(v.expected.grossTotal)
      if (v.expected.lineDiscountTotal !== undefined)
        expect(res.lineDiscountTotal, v.id).toBe(v.expected.lineDiscountTotal)
      if (v.expected.billDiscountTotal !== undefined)
        expect(res.billDiscountTotal, v.id).toBe(v.expected.billDiscountTotal)
      if (v.expected.netSubtotal !== undefined)
        expect(res.netSubtotal, v.id).toBe(v.expected.netSubtotal)
      if (v.expected.serviceCharge !== undefined)
        expect(res.serviceCharge, v.id).toBe(v.expected.serviceCharge)
      if (v.expected.taxBase !== undefined) expect(res.taxBase, v.id).toBe(v.expected.taxBase)
      if (v.expected.taxAmount !== undefined) expect(res.taxAmount, v.id).toBe(v.expected.taxAmount)
      if (v.expected.dpp !== undefined) expect(res.dpp, v.id).toBe(v.expected.dpp)
      if (v.expected.grandTotal !== undefined)
        expect(res.grandTotal, v.id).toBe(v.expected.grandTotal)

      if (v.expected.lineGrosses) {
        expect(
          res.lines.map((l) => l.lineGross),
          v.id,
        ).toEqual(v.expected.lineGrosses)
      }
      if (v.expected.lineDiscounts) {
        expect(
          res.lines.map((l) => l.lineDiscount),
          v.id,
        ).toEqual(v.expected.lineDiscounts)
      }
      if (v.expected.taxAllocs) {
        expect(
          res.lines.map((l) => l.taxAlloc),
          v.id,
        ).toEqual(v.expected.taxAllocs)
      }
      if (v.settlement) {
        const s = settlePayments({
          grandTotal: res.grandTotal,
          cashRoundingUnit: v.settlement.cashRoundingUnit,
          payments: v.settlement.payments,
        })
        expect(s.rounding, `${v.id} rounding`).toBe(v.settlement.expected.rounding)
        expect(s.totalDue, `${v.id} totalDue`).toBe(v.settlement.expected.totalDue)
        expect(s.changeTotal, `${v.id} changeTotal`).toBe(v.settlement.expected.changeTotal)
        expect(
          s.payments.map((p) => p.applied),
          `${v.id} applied`,
        ).toEqual(v.settlement.expected.applied)
      }
    }
  })

  it('excludes non-taxable items from taxBase & taxAlloc, handles taxProfile=NONE, and clamps excess nominal discount', () => {
    // Non-taxable line keeps taxAlloc = 0 even when SC is taxable on mixed cart
    const mixedTax = calcSale({
      lines: [
        { lineNo: 1, skuId: 's1', uomId: 'u1', qty: parseQty('1'), unitPrice: toMoney(50000), taxable: true },
        { lineNo: 2, skuId: 's2', uomId: 'u1', qty: parseQty('1'), unitPrice: toMoney(50000), taxable: false },
      ],
      config: {
        priceTaxMode: 'EXCLUSIVE',
        taxProfile: 'PPN',
        taxRate: '11.0000',
        serviceChargeEnabled: false,
        serviceChargeRate: '0.0000',
        serviceChargeTaxable: false,
      },
    })
    expect(mixedTax.taxBase).toBe(50000)
    expect(mixedTax.taxAmount).toBe(5500)
    expect(mixedTax.lines.map((l) => l.taxAlloc)).toEqual([5500, 0])

    // All non-taxable items + taxable SC -> sum tax weights = 0 => taxAmount = 0, taxAlloc = 0
    const allNonTax = calcSale({
      lines: [
        { lineNo: 1, skuId: 's1', uomId: 'u1', qty: parseQty('1'), unitPrice: toMoney(40000), taxable: false },
      ],
      config: {
        priceTaxMode: 'EXCLUSIVE',
        taxProfile: 'PPN',
        taxRate: '11.0000',
        serviceChargeEnabled: true,
        serviceChargeRate: '5.0000',
        serviceChargeTaxable: true,
      },
    })
    expect(allNonTax.serviceCharge).toBe(2000)
    expect(allNonTax.taxAmount).toBe(0)
    expect(allNonTax.lines[0]?.taxAlloc).toBe(0)
    expect(allNonTax.grandTotal).toBe(42000)

    // taxProfile = 'NONE' -> tax 0, G = S2 + SC
    const noTaxProfile = calcSale({
      lines: [
        { lineNo: 1, skuId: 's1', uomId: 'u1', qty: parseQty('1'), unitPrice: toMoney(30000), taxable: true },
      ],
      config: {
        priceTaxMode: 'EXCLUSIVE',
        taxProfile: 'NONE',
        taxRate: '0.0000',
        serviceChargeEnabled: true,
        serviceChargeRate: '10.0000',
        serviceChargeTaxable: true,
      },
    })
    expect(noTaxProfile.taxAmount).toBe(0)
    expect(noTaxProfile.grandTotal).toBe(33000)

    // Excess nominal discount clamps cleanly to basis -> lineNet=0, S1>=0, S2>=0
    const clamped = calcSale({
      lines: [
        {
          lineNo: 1,
          skuId: 's1',
          uomId: 'u1',
          qty: parseQty('1'),
          unitPrice: toMoney(20000),
          taxable: true,
          discount: { kind: 'NOMINAL', amount: toMoney(99000) },
        },
        {
          lineNo: 2,
          skuId: 's2',
          uomId: 'u1',
          qty: parseQty('1'),
          unitPrice: toMoney(10000),
          taxable: true,
        },
      ],
      billDiscount: { kind: 'NOMINAL', amount: toMoney(50000) },
      config: {
        priceTaxMode: 'EXCLUSIVE',
        taxProfile: 'PPN',
        taxRate: '11.0000',
        serviceChargeEnabled: false,
        serviceChargeRate: '0.0000',
        serviceChargeTaxable: true,
      },
    })
    expect(clamped.lines[0]?.lineDiscount).toBe(20000)
    expect(clamped.lines[0]?.lineNet).toBe(0)
    expect(clamped.billDiscountTotal).toBe(10000)
    expect(clamped.netSubtotal).toBe(0)
    expect(clamped.grandTotal).toBe(0)
  })

  it('rejects empty cart and invalid/duplicate line numbers cleanly', () => {
    expect(() =>
      calcSale({
        lines: [],
        config: {
          priceTaxMode: 'EXCLUSIVE',
          taxProfile: 'NONE',
          taxRate: '0.0000',
          serviceChargeEnabled: false,
          serviceChargeRate: '0.0000',
          serviceChargeTaxable: true,
        },
      }),
    ).toThrowError(SalesCalcError)

    expect(() =>
      calcSale({
        lines: [
          { lineNo: 1, skuId: 'a', uomId: 'u', qty: parseQty('1'), unitPrice: toMoney(1000), taxable: true },
          { lineNo: 1, skuId: 'b', uomId: 'u', qty: parseQty('1'), unitPrice: toMoney(2000), taxable: true },
        ],
        config: {
          priceTaxMode: 'EXCLUSIVE',
          taxProfile: 'NONE',
          taxRate: '0.0000',
          serviceChargeEnabled: false,
          serviceChargeRate: '0.0000',
          serviceChargeTaxable: true,
        },
      }),
    ).toThrowError(SalesCalcError)
  })
})

describe('PPN_PB1 (BR-TAX-011..015)', () => {
  it('produces per-group taxGroups for V-80 (PB1, PPN, and exempt)', () => {
    const v80 = SALES_CALC_VECTORS.find((v) => v.id === 'V-80')!
    const res = calcSale(v80.input)
    expect(res.taxGroups).toEqual([
      {
        taxCode: 'PB1',
        netSubtotal: toMoney(20000),
        serviceCharge: toMoney(1000),
        taxBase: toMoney(21000),
        taxAmount: toMoney(2100),
        dpp: toMoney(21000),
      },
      {
        taxCode: 'PPN',
        netSubtotal: toMoney(10000),
        serviceCharge: toMoney(0),
        taxBase: toMoney(10000),
        taxAmount: toMoney(1100),
        dpp: toMoney(10000),
      },
      {
        taxCode: null,
        netSubtotal: toMoney(5000),
        serviceCharge: toMoney(0),
        taxBase: toMoney(0),
        taxAmount: toMoney(0),
        dpp: toMoney(0),
      },
    ])
  })

  it('rejects taxable line without taxCode (INVALID_LINE) and missing rate (INVALID_CONFIG)', () => {
    expect(() =>
      calcSale({
        lines: [{ lineNo: 1, skuId: 'a', uomId: 'u', qty: parseQty('1'), unitPrice: toMoney(10000), taxable: true }],
        config: {
          priceTaxMode: 'EXCLUSIVE',
          taxProfile: 'PPN_PB1',
          taxRate: '0',
          ppnRate: '11',
          pb1Rate: '10',
          serviceChargeEnabled: false,
          serviceChargeRate: '0',
          serviceChargeTaxable: true,
        },
      }),
    ).toThrowError(expect.objectContaining({ code: 'INVALID_LINE' }))

    expect(() =>
      calcSale({
        lines: [
          { lineNo: 1, skuId: 'a', uomId: 'u', qty: parseQty('1'), unitPrice: toMoney(10000), taxable: true, taxCode: 'PPN' },
        ],
        config: {
          priceTaxMode: 'EXCLUSIVE',
          taxProfile: 'PPN_PB1',
          taxRate: '0',
          pb1Rate: '10',
          serviceChargeEnabled: false,
          serviceChargeRate: '0',
          serviceChargeTaxable: true,
        },
      }),
    ).toThrowError(expect.objectContaining({ code: 'INVALID_CONFIG' }))
  })

  it('charges 0 service charge when PPN_PB1 has only PPN lines even if SC is enabled', () => {
    const res = calcSale({
      lines: [
        { lineNo: 1, skuId: 'a', uomId: 'u', qty: parseQty('1'), unitPrice: toMoney(10000), taxable: true, taxCode: 'PPN' },
      ],
      config: {
        priceTaxMode: 'EXCLUSIVE',
        taxProfile: 'PPN_PB1',
        taxRate: '0',
        ppnRate: '11',
        pb1Rate: '10',
        serviceChargeEnabled: true,
        serviceChargeRate: '5',
        serviceChargeTaxable: true,
      },
    })
    expect(res.serviceCharge).toBe(0)
    expect(res.taxGroups).toEqual([
      {
        taxCode: 'PPN',
        netSubtotal: toMoney(10000),
        serviceCharge: toMoney(0),
        taxBase: toMoney(10000),
        taxAmount: toMoney(1100),
        dpp: toMoney(10000),
      },
    ])
  })

  it('rounds PPN tax once per group in INCLUSIVE mode and allocates LR across lines', () => {
    const res = calcSale({
      lines: [
        { lineNo: 1, skuId: 'a', uomId: 'u', qty: parseQty('1'), unitPrice: toMoney(10000), taxable: true, taxCode: 'PPN' },
        { lineNo: 2, skuId: 'b', uomId: 'u', qty: parseQty('1'), unitPrice: toMoney(10000), taxable: true, taxCode: 'PPN' },
      ],
      config: {
        priceTaxMode: 'INCLUSIVE',
        taxProfile: 'PPN_PB1',
        taxRate: '0',
        ppnRate: '11',
        pb1Rate: '10',
        serviceChargeEnabled: false,
        serviceChargeRate: '0',
        serviceChargeTaxable: true,
      },
    })
    expect(res.taxAmount).toBe(1982)
    expect(res.lines.map((l) => l.taxAlloc)).toEqual([991, 991])
  })

  it('ignores line.taxCode on single-tax profiles (NONE, PPN, PB1)', () => {
    const baseLine = { lineNo: 1, skuId: 'a', uomId: 'u', qty: parseQty('1'), unitPrice: toMoney(10000), taxable: true }
    for (const taxProfile of ['NONE', 'PPN', 'PB1'] as const) {
      const cfg = {
        priceTaxMode: 'EXCLUSIVE' as const,
        taxProfile,
        taxRate: taxProfile === 'NONE' ? '0' : '11',
        serviceChargeEnabled: false,
        serviceChargeRate: '0',
        serviceChargeTaxable: true,
      }
      expect(calcSale({ lines: [{ ...baseLine, taxCode: 'PB1' }], config: cfg })).toEqual(
        calcSale({ lines: [baseLine], config: cfg }),
      )
    }
  })
})
