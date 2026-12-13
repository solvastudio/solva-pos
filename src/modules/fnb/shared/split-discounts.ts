import { allocateLR, parseQty, toMoney, ZERO } from '~/lib/kernel'
import { calcLineDiscount, calcLineGross } from '~/lib/sales-calc'

export interface SplitSourceLine {
  readonly unitPrice: number
  readonly discountType: 'PERCENT' | 'NOMINAL' | null
  readonly discountPct: string | null
  readonly discountInput: number | null
}

export interface SplitChildPieces {
  readonly items: readonly { readonly source_bill_item_id: string; readonly item_id: string; readonly qty: string }[]
}

export interface SplitDiscounts {
  /** Share per new item id; null = the source item has no nominal discount. */
  readonly lineDiscounts: ReadonlyMap<string, number | null>
  /** Share per child bill; null = the parent has no nominal bill discount. */
  readonly billDiscounts: readonly number[] | null
}

/**
 * Shares the nominal discounts of an item or quantity split between the child bills (BR-SPL-004).
 * Device and server both call this, so a child bill has the same numbers on both sides.
 */
export function allocateSplitDiscounts(
  sources: ReadonlyMap<string, SplitSourceLine>,
  children: readonly SplitChildPieces[],
  nominalBillDiscount: number | null,
): SplitDiscounts {
  const lineDiscounts = allocateLineDiscounts(sources, children)
  if (nominalBillDiscount === null) return { lineDiscounts, billDiscounts: null }

  // The bill discount is weighted by what each child is worth after its line discounts.
  const nets = children.map((child) => {
    let sum = 0
    for (const piece of child.items) {
      const source = sources.get(piece.source_bill_item_id)!
      const gross = calcLineGross(toMoney(source.unitPrice), parseQty(piece.qty))
      const discount =
        source.discountType === 'PERCENT' && source.discountPct
          ? calcLineDiscount(gross, { kind: 'PERCENT', percent: source.discountPct })
          : source.discountType === 'NOMINAL'
            ? calcLineDiscount(gross, { kind: 'NOMINAL', amount: toMoney(lineDiscounts.get(piece.item_id) ?? 0) })
            : ZERO
      sum += gross - discount
    }
    return sum
  })
  const totalNet = nets.reduce((a, b) => a + b, 0)
  const capped = toMoney(Math.min(nominalBillDiscount, totalNet))
  return {
    lineDiscounts,
    billDiscounts: totalNet > 0 && capped > 0 ? allocateLR(capped, nets) : children.map(() => 0),
  }
}

/** A nominal line discount is shared among the pieces of its item, weighted by gross amount. */
function allocateLineDiscounts(
  sources: ReadonlyMap<string, SplitSourceLine>,
  children: readonly SplitChildPieces[],
): Map<string, number | null> {
  const pieces = children.flatMap((child) => child.items)
  const result = new Map<string, number | null>()
  for (const [sourceId, source] of sources) {
    const own = pieces.filter((p) => p.source_bill_item_id === sourceId)
    if (source.discountType !== 'NOMINAL' || source.discountInput === null) {
      own.forEach((p) => result.set(p.item_id, null))
    } else if (own.length === 1) {
      result.set(own[0]!.item_id, source.discountInput)
    } else {
      const weights = own.map((p) => Math.max(1, calcLineGross(toMoney(source.unitPrice), parseQty(p.qty))))
      const shares = allocateLR(toMoney(source.discountInput), weights)
      own.forEach((p, i) => result.set(p.item_id, shares[i]!))
    }
  }
  return result
}
