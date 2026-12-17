import { addQty, cmpQty, parseQty, roundCashDue, subQty, toMoney, type CashRoundingUnit, type Money, type Qty } from '~/lib/kernel'
import {
  calcEqualSplit,
  calcGroupSplit,
  type CartLineInput,
  type DiscountInput,
  type SaleConfigSnapshot,
} from '~/lib/sales-calc'
import type { BillItemRecord, BillRecord } from '../db/types'
import { lineTaxForBillItem, type BillTaxLookup } from './bill-tax'

export function canSplitBill(
  bill: Pick<BillRecord, 'status' | 'lease_device_id' | 'handover_status' | 'split_mode'>,
  activeItems: readonly Pick<BillItemRecord, 'qty' | 'status'>[],
  deviceId: string,
): boolean {
  if (bill.status !== 'OPEN') return false
  if (bill.lease_device_id !== deviceId) return false
  if (bill.handover_status === 'PENDING') return false
  if (bill.split_mode === 'EQUAL') return false
  const active = activeItems.filter((it) => it.status === 'ACTIVE')
  return active.length > 0
}

function toCartLineInputs(
  items: readonly Pick<
    BillItemRecord,
    'id' | 'product_id' | 'sku_id' | 'uom_id' | 'qty' | 'unit_price' | 'taxable' | 'discount_type' | 'discount_pct' | 'discount_input'
  >[],
  taxProfile: SaleConfigSnapshot['taxProfile'],
  taxLookup?: BillTaxLookup,
): CartLineInput[] {
  return items.map((it, idx) => ({
    lineNo: idx + 1,
    skuId: it.sku_id,
    uomId: it.uom_id,
    qty: it.qty as CartLineInput['qty'],
    unitPrice: toMoney(it.unit_price),
    ...lineTaxForBillItem(taxProfile, it, taxLookup),
    discount:
      it.discount_type === 'PERCENT' && it.discount_pct
        ? { kind: 'PERCENT' as const, percent: it.discount_pct }
        : it.discount_type === 'NOMINAL' && it.discount_input !== null
          ? { kind: 'NOMINAL' as const, amount: toMoney(it.discount_input) }
          : undefined,
  }))
}

function mapBillDiscount(bill: Pick<BillRecord, 'bill_discount_type' | 'bill_discount_pct' | 'bill_discount_input'>): DiscountInput | undefined {
  if (bill.bill_discount_type === 'PERCENT' && bill.bill_discount_pct) {
    return { kind: 'PERCENT', percent: bill.bill_discount_pct }
  }
  if (bill.bill_discount_type === 'NOMINAL' && bill.bill_discount_input !== null) {
    return { kind: 'NOMINAL', amount: toMoney(bill.bill_discount_input) }
  }
  return undefined
}

export interface SplitChildPreview {
  readonly label: string
  readonly grandTotal: Money
  readonly cashTotal: Money
  readonly itemCount: number
}

export function previewEqualSplit(input: {
  bill: BillRecord
  activeItems: readonly BillItemRecord[]
  shareCount: number
  config: SaleConfigSnapshot
  cashRoundingUnit: CashRoundingUnit
  taxLookup?: BillTaxLookup
}): readonly SplitChildPreview[] {
  if (input.activeItems.length === 0 || input.shareCount < 2) return []
  const res = calcEqualSplit(
    {
      lines: toCartLineInputs(input.activeItems, input.config.taxProfile, input.taxLookup),
      billDiscount: mapBillDiscount(input.bill),
      config: input.config,
    },
    input.shareCount,
  )
  return res.shares.map((s) => ({
    label: `${input.bill.bill_ref}-${s.shareIndex}`,
    grandTotal: s.calc.grandTotal,
    cashTotal: roundCashDue(s.calc.grandTotal, input.cashRoundingUnit),
    itemCount: input.activeItems.length,
  }))
}

export function validateItemPartition(
  activeItems: readonly BillItemRecord[],
  groupAssignments: ReadonlyMap<string, number>,
  groupCount: number,
): boolean {
  if (groupCount < 2 || activeItems.length < 2) return false
  const nonEmptyGroups = new Set<number>()
  for (const item of activeItems) {
    const g = groupAssignments.get(item.id)
    if (g === undefined || g < 0 || g >= groupCount) return false
    nonEmptyGroups.add(g)
  }
  return nonEmptyGroups.size === groupCount
}

export function validateQtyPartition(
  activeItems: readonly BillItemRecord[],
  /** Map<itemId, string[] of length groupCount> */
  qtyMatrix: ReadonlyMap<string, readonly string[]>,
  groupCount: number,
): boolean {
  if (groupCount < 2 || activeItems.length === 0) return false
  const groupNonEmpty = new Array<boolean>(groupCount).fill(false)
  for (const item of activeItems) {
    const row = qtyMatrix.get(item.id)
    if (!row || row.length !== groupCount) return false
    let sum: ReturnType<typeof parseQty> | null = null
    for (let g = 0; g < groupCount; g += 1) {
      const raw = row[g]?.trim() ?? '0'
      if (raw === '' || raw === '0') continue
      let parsed: ReturnType<typeof parseQty>
      try {
        parsed = parseQty(raw.replace(',', '.'))
      } catch {
        return false
      }
      if (cmpQty(parsed, parseQty('0')) <= 0) continue
      groupNonEmpty[g] = true
      sum = sum !== null ? parseQty(addQty(sum, parsed)) : parsed
    }
    if (sum === null || cmpQty(sum, parseQty(item.qty)) !== 0) {
      return false
    }
  }
  return groupNonEmpty.every(Boolean)
}

export function previewGroupSplit(input: {
  bill: BillRecord
  groups: readonly (readonly BillItemRecord[])[]
  config: SaleConfigSnapshot
  cashRoundingUnit: CashRoundingUnit
  taxLookup?: BillTaxLookup
}): readonly SplitChildPreview[] {
  if (input.groups.length < 2 || input.groups.some((g) => g.length === 0)) return []
  const allItems = input.groups.flat()
  const res = calcGroupSplit(
    {
      lines: toCartLineInputs(allItems, input.config.taxProfile, input.taxLookup),
      billDiscount: mapBillDiscount(input.bill),
      config: input.config,
    },
    input.groups.map((g) => toCartLineInputs(g, input.config.taxProfile, input.taxLookup)),
  )
  return res.children.map((calc, i) => ({
    label: `${input.bill.bill_ref}-${i + 1}`,
    grandTotal: calc.grandTotal,
    cashTotal: roundCashDue(calc.grandTotal, input.cashRoundingUnit),
    itemCount: input.groups[i]!.length,
  }))
}

export type SplitModeUi = 'ITEM' | 'QTY' | 'EQUAL'

/** One `+1` / `-1` press on a quantity cell; returns null when the press is not allowed. */
export function stepQtyRow(
  row: readonly string[],
  groupIdx: number,
  delta: 1 | -1,
  maxQty: string,
): string[] | null {
  const cur = parseQty((row[groupIdx] ?? '0').trim() || '0')
  const next = [...row]
  if (delta === 1) {
    const used = row.reduce<Qty>((sum, v) => parseQty(addQty(sum, parseQty(v || '0'))), parseQty('0'))
    if (cmpQty(parseQty(addQty(used, parseQty('1'))), parseQty(maxQty)) > 0) return null
    next[groupIdx] = addQty(cur, parseQty('1'))
  } else {
    if (cmpQty(cur, parseQty('1')) < 0) return null
    next[groupIdx] = subQty(cur, parseQty('1'))
  }
  return next
}

/** Keeps assignments and quantity rows valid after the number of parts changes. */
export function resizeSplit(
  itemIds: readonly string[],
  itemAssign: ReadonlyMap<string, number>,
  qtyMatrix: ReadonlyMap<string, string[]>,
  groupCount: number,
): { groupCount: number; itemAssign: Map<string, number>; qtyMatrix: Map<string, string[]> } {
  const clamped = Math.max(2, Math.min(6, groupCount))
  return {
    groupCount: clamped,
    itemAssign: new Map([...itemAssign].map(([id, group]) => [id, Math.min(group, clamped - 1)])),
    qtyMatrix: new Map(
      itemIds.map((id) => [id, Array.from({ length: clamped }, (_, i) => qtyMatrix.get(id)?.[i] ?? '0')]),
    ),
  }
}

/** Items (with the quantity each part gets) of every part, for the ITEM and QTY modes. */
export function splitGroups<T extends Pick<BillItemRecord, 'id' | 'qty'>>(
  mode: 'ITEM' | 'QTY',
  activeItems: readonly T[],
  itemAssign: ReadonlyMap<string, number>,
  qtyMatrix: ReadonlyMap<string, string[]>,
  groupCount: number,
): T[][] {
  return Array.from({ length: groupCount }, (_, gIdx) => {
    if (mode === 'ITEM') return activeItems.filter((it) => itemAssign.get(it.id) === gIdx)
    return activeItems.flatMap((it) => {
      const raw = qtyMatrix.get(it.id)?.[gIdx] || '0'
      try {
        const qty = parseQty(raw)
        return cmpQty(qty, parseQty('0')) > 0 ? [{ ...it, qty }] : []
      } catch {
        return []
      }
    })
  })
}

/** The child bills that `splitBillLocal` is asked to create. */
export function buildSplitChildren<T extends Pick<BillItemRecord, 'id' | 'qty'>>(
  mode: SplitModeUi,
  activeItems: readonly T[],
  itemAssign: ReadonlyMap<string, number>,
  qtyMatrix: ReadonlyMap<string, string[]>,
  groupCount: number,
) {
  if (mode === 'EQUAL') {
    return Array.from({ length: groupCount }, (_, i) => ({
      shareIndex: i + 1,
      shareCount: groupCount,
      items: [],
    }))
  }
  return splitGroups(mode, activeItems, itemAssign, qtyMatrix, groupCount).map((items) => ({
    items: items.map((it, lIdx) => ({ sourceBillItemId: it.id, lineNo: lIdx + 1, qty: it.qty })),
  }))
}
