import { describe, expect, it } from 'vitest'
import { foldPayments, foldTaxByGroup, sumGroupRows, toSafeReportMoney } from './r01-sales-fold'

describe('toSafeReportMoney', () => {
  it('reads SQL aggregates and rejects values beyond the safe integer range', () => {
    expect(toSafeReportMoney('1500')).toBe(1500)
    expect(toSafeReportMoney(null)).toBe(0)
    expect(() => toSafeReportMoney('9007199254740993')).toThrow()
  })
})

describe('foldTaxByGroup', () => {
  it('adds sale tax and subtracts credit-note tax per period and outlet, ignoring other tax codes', () => {
    const sale = [
      { period_key: '2026-12-01', outlet_id: 'AA', tax_code: 'PB1', tax: '100' },
      { period_key: '2026-12-01', outlet_id: 'aa', tax_code: 'PPN', tax: 50 },
      { period_key: '2026-12-01', outlet_id: 'aa', tax_code: 'OTHER', tax: 999 },
    ]
    const cn = [{ period_key: '2026-12-01', outlet_id: 'aa', tax_code: 'PB1', tax: '30' }]
    expect(foldTaxByGroup(sale, cn).get('2026-12-01::aa')).toEqual({ pb1: 70, ppn: 50 })
  })
})

describe('foldPayments', () => {
  it('groups methods per group and sums the same method over the whole report', () => {
    const row = (period: string, amount: number, count: number) => ({
      period_key: period,
      outlet_id: 'o1',
      method_code: 'CASH',
      method_name: 'Cash',
      method_kind: 'CASH',
      amount_applied: amount,
      tx_count: count,
    })
    const { paymentsByGroupKey, overall } = foldPayments([row('d1', 100, 1), row('d2', 250, 2)])
    expect(paymentsByGroupKey.get('d1::o1')).toHaveLength(1)
    expect(overall).toEqual([
      { methodCode: 'CASH', methodName: 'Cash', methodKind: 'CASH', amountApplied: 350, transactionCount: 3 },
    ])
  })
})

describe('sumGroupRows', () => {
  it('sums every money column and rounds the average receipt half-up', () => {
    const base = {
      periodKey: 'p',
      outletId: 'o',
      outletCode: 'O',
      outletName: 'Outlet',
      gross: 0,
      discount: 0,
      netSubtotal: 0,
      serviceCharge: 0,
      tax: 0,
      rounding: 0,
      returns: 0,
      netSales: 0,
      netBeforeTax: 0,
      netTax: 0,
      netTaxPb1: 0,
      netTaxPpn: 0,
      netRounding: 0,
      byPaymentMethod: [],
    }
    const totals = sumGroupRows([
      { ...base, transactionCount: 1, voidCount: 0, gross: 100, totalReceived: 100 },
      { ...base, transactionCount: 2, voidCount: 1, gross: 50, totalReceived: 51 },
    ] as never)
    expect(totals.transactionCount).toBe(3)
    expect(totals.voidCount).toBe(1)
    expect(totals.gross).toBe(150)
    expect(totals.totalReceived).toBe(151)
    expect(totals.averageTransaction).toBe(50)
  })
})
