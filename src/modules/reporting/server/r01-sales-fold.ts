import { addMoney, D, roundHalfUp, subMoney, toMoney, ZERO, type Money } from '~/lib/kernel'
import { AppError } from '~/server/error-classify'
import type {
  PaymentMethodBreakdownItem,
  SalesReportGroupRow,
  SalesReportTotals,
} from '../shared'

/** Pure steps that turn the raw rows of the sales report queries into the report result. */

type SqlNumber = string | number
type Mutable<T> = { -readonly [K in keyof T]: T[K] }

export interface TaxRow {
  period_key: string
  outlet_id: string
  tax_code: string | null
  tax: SqlNumber
}

export interface PaymentRow {
  period_key: string
  outlet_id: string
  method_code: string
  method_name: string
  method_kind: string
  amount_applied: SqlNumber
  tx_count: SqlNumber
}

export interface GroupRow {
  period_key: string
  outlet_id: string
  outlet_code: string
  outlet_name: string
  tx_count: SqlNumber
  void_count: SqlNumber
  gross: SqlNumber
  discount: SqlNumber
  net_subtotal: SqlNumber
  service_charge: SqlNumber
  tax: SqlNumber
  rounding: SqlNumber
  total_received: SqlNumber
  cn_net: SqlNumber
  cn_service: SqlNumber
  cn_tax: SqlNumber
  cn_rounding: SqlNumber
  cn_refund: SqlNumber
}

export interface CashierRow {
  cashier_id: string
  cashier_name: string
  tx_count: SqlNumber
  total_received: SqlNumber
}

export function toSafeReportMoney(val: string | number | bigint | null | undefined): number {
  if (val === null || val === undefined || val === '') return 0
  let big: bigint
  try {
    big = typeof val === 'bigint' ? val : BigInt(String(val))
  } catch {
    throw new AppError('INTERNAL_ERROR', `Invalid integer money aggregate: ${String(val)}`)
  }
  const maxSafe = BigInt(Number.MAX_SAFE_INTEGER)
  if (big > maxSafe || big < -maxSafe) {
    throw new AppError('INTERNAL_ERROR', 'Report total exceeds Number.MAX_SAFE_INTEGER')
  }
  const num = Number(big)
  return num === 0 ? 0 : num
}

function groupKeyOf(periodKey: string, outletId: string): string {
  return `${periodKey}::${outletId.toLowerCase()}`
}

/** Net PB1 and PPN per (period, outlet): sales add, credit notes subtract. */
export function foldTaxByGroup(
  saleRows: readonly TaxRow[],
  creditNoteRows: readonly TaxRow[],
): Map<string, { pb1: number; ppn: number }> {
  const taxByGroup = new Map<string, { pb1: number; ppn: number }>()
  const add = (rows: readonly TaxRow[], sign: 1 | -1) => {
    for (const raw of rows) {
      if (raw.tax_code !== 'PB1' && raw.tax_code !== 'PPN') continue
      const key = groupKeyOf(raw.period_key, raw.outlet_id)
      const cur = taxByGroup.get(key) ?? { pb1: 0, ppn: 0 }
      const val = sign * toSafeReportMoney(raw.tax)
      if (raw.tax_code === 'PB1') cur.pb1 += val
      else cur.ppn += val
      taxByGroup.set(key, cur)
    }
  }
  add(saleRows, 1)
  add(creditNoteRows, -1)
  return taxByGroup
}

/** Payment methods per (period, outlet), plus the same methods summed over the whole report. */
export function foldPayments(rows: readonly PaymentRow[]): {
  paymentsByGroupKey: Map<string, PaymentMethodBreakdownItem[]>
  overall: PaymentMethodBreakdownItem[]
} {
  const paymentsByGroupKey = new Map<string, PaymentMethodBreakdownItem[]>()
  const overallByMethod = new Map<string, Mutable<PaymentMethodBreakdownItem>>()

  for (const raw of rows) {
    const amountApplied = toSafeReportMoney(raw.amount_applied)
    const transactionCount = toSafeReportMoney(raw.tx_count)
    const item: PaymentMethodBreakdownItem = {
      methodCode: raw.method_code,
      methodName: raw.method_name,
      methodKind: raw.method_kind === 'CASH' ? 'CASH' : 'NON_CASH',
      amountApplied,
      transactionCount,
    }
    const key = groupKeyOf(raw.period_key, raw.outlet_id)
    const list = paymentsByGroupKey.get(key) ?? []
    list.push(item)
    paymentsByGroupKey.set(key, list)

    const existing = overallByMethod.get(raw.method_code)
    if (existing) {
      existing.amountApplied = addMoney(toMoney(existing.amountApplied), toMoney(amountApplied))
      existing.transactionCount += transactionCount
    } else {
      overallByMethod.set(raw.method_code, { ...item })
    }
  }
  return { paymentsByGroupKey, overall: [...overallByMethod.values()] }
}

/** One report row: sales minus credit notes for a (period, outlet) group. */
export function buildGroupRow(
  r: GroupRow,
  taxByGroup: ReadonlyMap<string, { pb1: number; ppn: number }>,
  paymentsByGroupKey: ReadonlyMap<string, PaymentMethodBreakdownItem[]>,
): SalesReportGroupRow {
  const gross = toMoney(toSafeReportMoney(r.gross))
  const discount = toMoney(toSafeReportMoney(r.discount))
  const netSubtotal = toMoney(toSafeReportMoney(r.net_subtotal))
  const serviceCharge = toMoney(toSafeReportMoney(r.service_charge))
  const tax = toMoney(toSafeReportMoney(r.tax))
  const rounding = toMoney(toSafeReportMoney(r.rounding))
  const totalReceived = toMoney(toSafeReportMoney(r.total_received))

  const cnNet = toMoney(toSafeReportMoney(r.cn_net))
  const cnService = toMoney(toSafeReportMoney(r.cn_service))
  const cnTax = toMoney(toSafeReportMoney(r.cn_tax))
  const cnRounding = toMoney(toSafeReportMoney(r.cn_rounding))
  const returns = toMoney(toSafeReportMoney(r.cn_refund))

  const groupKey = groupKeyOf(r.period_key, r.outlet_id)
  const taxes = taxByGroup.get(groupKey) ?? { pb1: 0, ppn: 0 }

  return {
    periodKey: r.period_key,
    outletId: r.outlet_id,
    outletCode: r.outlet_code,
    outletName: r.outlet_name,
    transactionCount: toSafeReportMoney(r.tx_count),
    voidCount: toSafeReportMoney(r.void_count),
    gross,
    discount,
    netSubtotal,
    serviceCharge,
    tax,
    rounding,
    totalReceived,
    returns,
    netSales: subMoney(totalReceived, returns),
    netBeforeTax: subMoney(addMoney(netSubtotal, serviceCharge), addMoney(cnNet, cnService)),
    netTax: subMoney(tax, cnTax),
    netTaxPb1: toMoney(taxes.pb1),
    netTaxPpn: toMoney(taxes.ppn),
    netRounding: subMoney(rounding, cnRounding),
    byPaymentMethod: paymentsByGroupKey.get(groupKey) ?? [],
  }
}

const SUMMED_MONEY_FIELDS = [
  'gross',
  'discount',
  'netSubtotal',
  'serviceCharge',
  'tax',
  'rounding',
  'totalReceived',
  'returns',
  'netSales',
  'netBeforeTax',
  'netTax',
  'netTaxPb1',
  'netTaxPpn',
  'netRounding',
] as const satisfies readonly (keyof SalesReportGroupRow & keyof SalesReportTotals)[]

/** Report totals: every money column summed over the rows, and the average receipt. */
export function sumGroupRows(rows: readonly SalesReportGroupRow[]): SalesReportTotals {
  const money = Object.fromEntries(SUMMED_MONEY_FIELDS.map((f) => [f, ZERO])) as Record<
    (typeof SUMMED_MONEY_FIELDS)[number],
    Money
  >
  let transactionCount = 0
  let voidCount = 0
  for (const row of rows) {
    transactionCount += row.transactionCount
    voidCount += row.voidCount
    for (const f of SUMMED_MONEY_FIELDS) money[f] = addMoney(money[f], toMoney(row[f]))
  }
  const averageTransaction =
    transactionCount > 0 ? roundHalfUp(new D(money.totalReceived).div(transactionCount)) : 0
  return { transactionCount, voidCount, ...money, averageTransaction }
}
