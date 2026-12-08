import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { toMoney } from '~/lib/kernel'
import { computeGrCosts, GrCostError, type GrCostInput } from './gr-costs'

const V55_INPUT: GrCostInput = {
  isPkp: false,
  allocMode: 'AUTO',
  docDiscountType: 'PERCENT',
  docDiscountPct: '5.0000',
  docDiscountInput: null,
  chargeAmounts: [toMoney(20000)],
  ppnAmount: toMoney(45144),
  lines: [
    {
      lineNo: 1,
      lineValue: toMoney(480000),
      discountType: 'PERCENT',
      discountPct: '10.0000',
      discountInput: null,
      taxable: true,
      manualDocDiscountAlloc: null,
      manualChargeAlloc: null,
    },
    {
      lineNo: 2,
      lineValue: toMoney(150000),
      discountType: null,
      discountPct: null,
      discountInput: null,
      taxable: false,
      manualDocDiscountAlloc: null,
      manualChargeAlloc: null,
    },
  ],
}

describe('inventory/domain/gr-costs (V-55, V-56, properties)', () => {
  it('V-55 (non-PKP): propagates line discount, doc discount, charges, and VAT into costValue', () => {
    const res = computeGrCosts(V55_INPUT)
    expect(res.lines[0]).toEqual({
      lineNo: 1,
      lineDiscount: 48000,
      lineNet: 432000,
      docDiscountAlloc: 21600,
      chargeAlloc: 14845,
      ppnAlloc: 45144,
      costValue: 470389,
    })
    expect(res.lines[1]).toEqual({
      lineNo: 2,
      lineDiscount: 0,
      lineNet: 150000,
      docDiscountAlloc: 7500,
      chargeAlloc: 5155,
      ppnAlloc: 0,
      costValue: 147655,
    })
    expect({
      grossTotal: res.grossTotal,
      lineDiscountTotal: res.lineDiscountTotal,
      subtotal: res.subtotal,
      docDiscountAmount: res.docDiscountAmount,
      chargesTotal: res.chargesTotal,
      ppnAmount: res.ppnAmount,
      invoiceTotal: res.invoiceTotal,
      totalValue: res.totalValue,
    }).toEqual({
      grossTotal: 630000,
      lineDiscountTotal: 48000,
      subtotal: 582000,
      docDiscountAmount: 29100,
      chargesTotal: 20000,
      ppnAmount: 45144,
      invoiceTotal: 618044,
      totalValue: 618044,
    })
  })

  it('V-56 (PKP): keeps VAT in invoiceTotal and ppnAlloc, excludes VAT from costValue and totalValue', () => {
    const res = computeGrCosts({ ...V55_INPUT, isPkp: true })
    expect(res.lines[0]!.ppnAlloc).toBe(45144)
    expect(res.lines[0]!.costValue).toBe(425245)
    expect(res.lines[1]!.costValue).toBe(147655)
    expect(res.totalValue).toBe(572900)
    expect(res.invoiceTotal).toBe(618044)
  })

  it('requires MANUAL mode when all lines are zero with positive charges, and applies manual splits cleanly', () => {
    const zeroLines: GrCostInput = {
      isPkp: false,
      allocMode: 'AUTO',
      docDiscountType: null,
      docDiscountPct: null,
      docDiscountInput: null,
      chargeAmounts: [toMoney(1000)],
      ppnAmount: toMoney(0),
      lines: [
        {
          lineNo: 1,
          lineValue: toMoney(0),
          discountType: null,
          discountPct: null,
          discountInput: null,
          taxable: false,
          manualDocDiscountAlloc: null,
          manualChargeAlloc: toMoney(600),
        },
        {
          lineNo: 2,
          lineValue: toMoney(0),
          discountType: null,
          discountPct: null,
          discountInput: null,
          taxable: false,
          manualDocDiscountAlloc: null,
          manualChargeAlloc: toMoney(400),
        },
      ],
    }
    expect(() => computeGrCosts(zeroLines)).toThrowError(
      expect.objectContaining({ key: 'admin.stock.err.manualAllocRequired' }),
    )
    const manual = computeGrCosts({ ...zeroLines, allocMode: 'MANUAL' })
    expect(manual.lines.map((l) => l.chargeAlloc)).toEqual([600, 400])
    expect(manual.lines.map((l) => l.costValue)).toEqual([600, 400])
  })

  it('rejects positive PPN when no line is taxable', () => {
    const input: GrCostInput = {
      isPkp: false,
      allocMode: 'AUTO',
      docDiscountType: null,
      docDiscountPct: null,
      docDiscountInput: null,
      chargeAmounts: [],
      ppnAmount: toMoney(1000),
      lines: [
        {
          lineNo: 1,
          lineValue: toMoney(10000),
          discountType: null,
          discountPct: null,
          discountInput: null,
          taxable: false,
          manualDocDiscountAlloc: null,
          manualChargeAlloc: null,
        },
      ],
    }
    expect(() => computeGrCosts(input)).toThrowError(
      expect.objectContaining({ key: 'admin.stock.err.ppnNeedsTaxableLine' }),
    )
  })

  it('reports lineNo when nominal line discount exceeds lineValue', () => {
    const input: GrCostInput = {
      isPkp: false,
      allocMode: 'AUTO',
      docDiscountType: null,
      docDiscountPct: null,
      docDiscountInput: null,
      chargeAmounts: [],
      ppnAmount: toMoney(0),
      lines: [
        {
          lineNo: 2,
          lineValue: toMoney(5000),
          discountType: 'NOMINAL',
          discountPct: null,
          discountInput: toMoney(6000),
          taxable: true,
          manualDocDiscountAlloc: null,
          manualChargeAlloc: null,
        },
      ],
    }
    let caught: unknown
    try {
      computeGrCosts(input)
    } catch (e) {
      caught = e
    }
    expect(caught).toBeInstanceOf(GrCostError)
    expect((caught as GrCostError).key).toBe('admin.stock.err.discountExceedsValue')
    expect((caught as GrCostError).lineNo).toBe(2)
  })

  it('rejects MANUAL doc discount allocation mismatch or exceeding lineNet', () => {
    const base: GrCostInput = {
      isPkp: false,
      allocMode: 'MANUAL',
      docDiscountType: 'NOMINAL',
      docDiscountPct: null,
      docDiscountInput: toMoney(500),
      chargeAmounts: [],
      ppnAmount: toMoney(0),
      lines: [
        {
          lineNo: 1,
          lineValue: toMoney(1000),
          discountType: null,
          discountPct: null,
          discountInput: null,
          taxable: true,
          manualDocDiscountAlloc: toMoney(200),
          manualChargeAlloc: toMoney(0),
        },
        {
          lineNo: 2,
          lineValue: toMoney(1000),
          discountType: null,
          discountPct: null,
          discountInput: null,
          taxable: true,
          manualDocDiscountAlloc: toMoney(200),
          manualChargeAlloc: toMoney(0),
        },
      ],
    }
    expect(() => computeGrCosts(base)).toThrowError(
      expect.objectContaining({ key: 'admin.stock.err.allocMismatch' }),
    )

    const exceeding: GrCostInput = {
      ...base,
      docDiscountInput: toMoney(1200),
      lines: [
        { ...base.lines[0]!, manualDocDiscountAlloc: toMoney(1100) },
        { ...base.lines[1]!, manualDocDiscountAlloc: toMoney(100) },
      ],
    }
    expect(() => computeGrCosts(exceeding)).toThrowError(
      expect.objectContaining({ key: 'admin.stock.err.allocExceedsLine', lineNo: 1 }),
    )
  })

  it('produces identical lineNo-ordered output when input lines are reversed', () => {
    const forward = computeGrCosts(V55_INPUT)
    const reversed = computeGrCosts({ ...V55_INPUT, lines: [...V55_INPUT.lines].reverse() })
    expect(reversed).toEqual(forward)
  })

  it('property: AUTO mode conserves doc discount, charges, VAT, and non-negative costValue', () => {
    fc.assert(
      fc.property(
        fc.boolean(),
        fc.array(
          fc.record({
            lineValue: fc.integer({ min: 0, max: 1_000_000 }),
            discBps: fc.integer({ min: 0, max: 50 }),
            taxable: fc.boolean(),
          }),
          { minLength: 1, maxLength: 6 },
        ),
        fc.integer({ min: 0, max: 50 }),
        fc.array(fc.integer({ min: 0, max: 100_000 }), { maxLength: 3 }),
        fc.integer({ min: 0, max: 200_000 }),
        (isPkp, rawLines, docDiscPctInt, charges, ppn) => {
          // Ensure at least one positive net taxable line so AUTO VAT allocation is always well-defined.
          const ensured = rawLines.map((r, i) => (i === 0 ? { ...r, lineValue: Math.max(r.lineValue, 100), taxable: true } : r))
          const res = computeGrCosts({
            isPkp,
            allocMode: 'AUTO',
            docDiscountType: docDiscPctInt > 0 ? 'PERCENT' : null,
            docDiscountPct: docDiscPctInt > 0 ? `${docDiscPctInt}.0000` : null,
            docDiscountInput: null,
            chargeAmounts: charges.map((c) => toMoney(c)),
            ppnAmount: toMoney(ppn),
            lines: ensured.map((l, idx) => ({
              lineNo: idx + 1,
              lineValue: toMoney(l.lineValue),
              discountType: l.discBps > 0 ? 'PERCENT' : null,
              discountPct: l.discBps > 0 ? `${l.discBps}.0000` : null,
              discountInput: null,
              taxable: l.taxable,
              manualDocDiscountAlloc: null,
              manualChargeAlloc: null,
            })),
          })

          const sumDoc = res.lines.reduce((a, l) => a + l.docDiscountAlloc, 0)
          const sumCharge = res.lines.reduce((a, l) => a + l.chargeAlloc, 0)
          const sumPpn = res.lines.reduce((a, l) => a + l.ppnAlloc, 0)
          expect(sumDoc).toBe(res.docDiscountAmount)
          expect(sumCharge).toBe(res.chargesTotal)
          expect(sumPpn).toBe(res.ppnAmount)
          expect(res.totalValue).toBe(
            res.subtotal - res.docDiscountAmount + res.chargesTotal + (isPkp ? 0 : res.ppnAmount),
          )
          for (const l of res.lines) {
            expect(l.costValue).toBeGreaterThanOrEqual(0)
          }
        },
      ),
    )
  })
})
