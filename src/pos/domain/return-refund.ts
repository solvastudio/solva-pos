import { toMoney, type CashRoundingUnit, type Money } from '~/lib/kernel'
import { calcCreditNote, type CreditNoteCalc, type ReturnLineInput } from '~/lib/sales-calc'

export interface RefundMethodRef {
  id: string
  code: string
  name: string
}

/** A non-cash method used on the invoice and how much of it can still be refunded. */
export interface NonCashTender extends RefundMethodRef {
  available: number
}

export interface RefundRow {
  method_id: string
  method_code: string
  method_name: string
  method_kind: 'CASH' | 'NON_CASH'
  amount_applied: Money
}

export interface RefundPlan {
  calc: CreditNoteCalc
  rows: RefundRow[]
  total: Money
}

/**
 * Splits a refund (BR-RTR-007). Without tenders, `method` receives everything. With tenders, they
 * are filled in payment order up to what each still allows and `method` (cash) takes the rest.
 */
export function planRefund(input: {
  lines: readonly ReturnLineInput[]
  priceTaxMode: 'INCLUSIVE' | 'EXCLUSIVE'
  cashRoundingUnit: CashRoundingUnit
  method: RefundMethodRef & { kind: 'CASH' | 'NON_CASH' }
  nonCashTenders?: readonly NonCashTender[]
}): RefundPlan {
  const calcWith = (method: 'CASH' | 'ORIGINAL', nonCashApplied?: Money) =>
    calcCreditNote({
      lines: input.lines,
      priceTaxMode: input.priceTaxMode,
      refund: { method, cashRoundingUnit: input.cashRoundingUnit, nonCashApplied },
    })
  const row = (
    ref: RefundMethodRef,
    kind: 'CASH' | 'NON_CASH',
    amount: number,
  ): RefundRow => ({
    method_id: ref.id,
    method_code: ref.code,
    method_name: ref.name,
    method_kind: kind,
    amount_applied: toMoney(amount),
  })

  const tenders = input.nonCashTenders ?? []
  if (tenders.length === 0) {
    const calc = calcWith(input.method.kind === 'CASH' ? 'CASH' : 'ORIGINAL')
    const total = toMoney(calc.refundGross + calc.rounding)
    return { calc, rows: [row(input.method, input.method.kind, total)], total }
  }

  const unrounded = calcWith('ORIGINAL')
  let left: number = unrounded.refundGross
  const rows: RefundRow[] = []
  for (const tender of tenders) {
    const take = Math.min(tender.available, left)
    if (take <= 0) continue
    rows.push(row(tender, 'NON_CASH', take))
    left -= take
  }
  if (left === 0) return { calc: unrounded, rows, total: unrounded.refundGross }

  const calc = calcWith('CASH', toMoney(unrounded.refundGross - left))
  rows.push(row(input.method, 'CASH', calc.refundCashApplied!))
  return { calc, rows, total: toMoney(calc.refundGross + calc.rounding) }
}
