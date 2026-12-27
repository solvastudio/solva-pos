import {
  addMoney,
  allocateEqual,
  parseQty,
  roundCashDue,
  toMoney,
  ZERO,
  type CashRoundingUnit,
  type Money,
} from '~/lib/kernel'
import {
  calcEqualSplit,
  calcLineGross,
  calcSale,
  type DiscountInput,
  type SaleCalc,
  type SaleCalcInput,
  type SaleConfigSnapshot,
  type CartLineInput,
} from '~/lib/sales-calc'
import type { BillItemRecord, BillRecord, BillSnapshotItemRecord, BillSnapshotRecord } from '../db/types'
import { lineTaxForBillItem, type BillTaxLookup } from './bill-tax'

export type BillDiscountFields = Pick<
  BillRecord | BillSnapshotRecord,
  'bill_discount_type' | 'bill_discount_pct' | 'bill_discount_input'
>

export type BillItemTotalFields = Pick<
  BillItemRecord | BillSnapshotItemRecord,
  'product_id' | 'qty' | 'unit_price' | 'taxable' | 'discount_type' | 'discount_pct' | 'discount_input' | 'status'
>

export interface BillTotalsView {
  readonly calc: SaleCalc
  readonly cashTotal: Money
  readonly roundingDelta: Money
  readonly activeItemCount: number
}

const EMPTY_CALC: SaleCalc = {
  lines: [],
  grossTotal: ZERO,
  lineDiscountTotal: ZERO,
  billDiscountTotal: ZERO,
  netSubtotal: ZERO,
  serviceCharge: ZERO,
  taxBase: ZERO,
  taxAmount: ZERO,
  dpp: ZERO,
  grandTotal: ZERO,
}

function toDiscountInput(
  type: 'PERCENT' | 'NOMINAL' | null,
  pct: string | null,
  input: number | null,
): DiscountInput | undefined {
  if (type === 'PERCENT' && pct) {
    return { kind: 'PERCENT', percent: pct }
  }
  if (type === 'NOMINAL' && input !== null && input >= 0) {
    return { kind: 'NOMINAL', amount: toMoney(input) }
  }
  return undefined
}

/**
 * Computes live bill subtotal, discounts, service charge, tax, grand total, and cash rounding
 * exclusively by delegating to shared `@pos/sales-calc` (`calcSale`) and kernel `roundCashDue`.
 */
export function computeBillTotals(input: {
  bill: BillDiscountFields
  items: readonly BillItemTotalFields[]
  config: SaleConfigSnapshot
  cashRoundingUnit: CashRoundingUnit
  taxLookup?: BillTaxLookup
}): BillTotalsView {
  const activeItems = input.items.filter((it) => it.status === 'ACTIVE')
  if (activeItems.length === 0) {
    return {
      calc: EMPTY_CALC,
      cashTotal: ZERO,
      roundingDelta: ZERO,
      activeItemCount: 0,
    }
  }

  const lineInputs: CartLineInput[] = activeItems.map((it, idx) => ({
    lineNo: idx + 1,
    skuId: '00000000-0000-0000-0000-000000000001',
    uomId: '00000000-0000-0000-0000-000000000001',
    qty: it.qty as CartLineInput['qty'],
    unitPrice: toMoney(it.unit_price),
    ...lineTaxForBillItem(input.config.taxProfile, it, input.taxLookup),
    discount: toDiscountInput(it.discount_type, it.discount_pct, it.discount_input),
  }))

  const saleInput: SaleCalcInput = {
    lines: lineInputs,
    billDiscount: toDiscountInput(
      input.bill.bill_discount_type,
      input.bill.bill_discount_pct,
      input.bill.bill_discount_input,
    ),
    config: input.config,
  }

  const calc = calcSale(saleInput)
  const cashTotal = toMoney(roundCashDue(calc.grandTotal, input.cashRoundingUnit))
  const roundingDelta = toMoney(cashTotal - calc.grandTotal)

  return {
    calc,
    cashTotal,
    roundingDelta,
    activeItemCount: activeItems.length,
  }
}

export type EqualShareItemFields = Pick<
  BillItemRecord,
  | 'product_id'
  | 'sku_id'
  | 'uom_id'
  | 'qty'
  | 'unit_price'
  | 'taxable'
  | 'discount_type'
  | 'discount_pct'
  | 'discount_input'
  | 'status'
>

/**
 * Totals of one share of an equal split: runs `calcEqualSplit` over the parent's ACTIVE items and
 * returns share `shareIndex` (1-based), or `null` when the parent has no ACTIVE item or the share
 * does not exist.
 */
export function computeEqualShareTotals(input: {
  parentBill: BillDiscountFields
  parentItems: readonly EqualShareItemFields[]
  shareIndex: number
  shareCount: number
  config: SaleConfigSnapshot
  cashRoundingUnit: CashRoundingUnit
  taxLookup?: BillTaxLookup
}): BillTotalsView | null {
  const activeParent = input.parentItems.filter((i) => i.status === 'ACTIVE')
  if (activeParent.length === 0) return null
  const lines: CartLineInput[] = activeParent.map((it, idx) => ({
    lineNo: idx + 1,
    skuId: it.sku_id,
    uomId: it.uom_id,
    qty: it.qty as CartLineInput['qty'],
    unitPrice: it.unit_price as CartLineInput['unitPrice'],
    ...lineTaxForBillItem(input.config.taxProfile, it, input.taxLookup),
    discount:
      it.discount_type === 'PERCENT' && it.discount_pct
        ? { kind: 'PERCENT', percent: it.discount_pct }
        : it.discount_type === 'NOMINAL' && it.discount_input !== null
          ? { kind: 'NOMINAL', amount: it.discount_input as CartLineInput['unitPrice'] }
          : undefined,
  }))
  const pBill = input.parentBill
  const eq = calcEqualSplit(
    {
      lines,
      billDiscount:
        pBill.bill_discount_type === 'PERCENT' && pBill.bill_discount_pct
          ? { kind: 'PERCENT', percent: pBill.bill_discount_pct }
          : pBill.bill_discount_type === 'NOMINAL' && pBill.bill_discount_input !== null
            ? { kind: 'NOMINAL', amount: pBill.bill_discount_input as CartLineInput['unitPrice'] }
            : undefined,
      config: input.config,
    },
    input.shareCount,
  )
  const share = eq.shares[input.shareIndex - 1]
  if (!share) return null
  const cashTotal = roundCashDue(share.calc.grandTotal, input.cashRoundingUnit)
  return {
    calc: { ...share.calc, lines: [] },
    cashTotal,
    roundingDelta: (cashTotal - share.calc.grandTotal) as Money,
    activeItemCount: activeParent.length,
  }
}

/**
 * Sum of `R(unitPrice * qty)` over ACTIVE items, rounded per line by the kernel (BR-MNY-005).
 * Used for bill estimates on table cards and lists, where discounts and tax are not shown.
 */
export function sumActiveLineGross(
  items: ReadonlyArray<Pick<BillItemTotalFields, 'qty' | 'unit_price' | 'status'>>,
): Money {
  let total = ZERO
  for (const it of items) {
    if (it.status !== 'ACTIVE') continue
    total = addMoney(total, calcLineGross(toMoney(it.unit_price), parseQty(it.qty)))
  }
  return total
}

/**
 * Gross estimate for a bill list row. An equal-split share has no items of its own, so pass the
 * parent's items; `null` when the items are not on this device.
 */
export function estimateBillGross(
  bill: Pick<BillSnapshotRecord, 'split_mode' | 'share_index' | 'share_count'>,
  items: Parameters<typeof sumActiveLineGross>[0] | undefined,
): Money | null {
  if (!items) return null
  if (bill.split_mode !== 'EQUAL') return sumActiveLineGross(items)
  if (items.length === 0 || !bill.share_index || !bill.share_count) return null
  return allocateEqual(sumActiveLineGross(items), bill.share_count)[bill.share_index - 1] ?? null
}
