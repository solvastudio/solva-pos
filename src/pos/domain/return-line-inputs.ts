import { cmpQty, parseQty, toMoney } from '~/lib/kernel'
import type { ReturnLineInput } from '~/lib/sales-calc'
import type { NormalizedLine } from './return-source'

/**
 * Turns per-line return quantity drafts into credit-note inputs. Lines whose draft is empty, zero,
 * not a valid quantity yet, or above the remaining quantity are skipped.
 */
export function buildReturnLineInputs(
  lines: readonly NormalizedLine[],
  qtyDrafts: Readonly<Record<string, string>>,
): ReturnLineInput[] {
  const out: ReturnLineInput[] = []
  for (const line of lines) {
    const raw = (qtyDrafts[line.saleLineId] ?? '0').trim()
    if (!raw || raw === '0') continue
    try {
      const parsed = parseQty(raw)
      if (cmpQty(parsed, parseQty('0')) <= 0) continue
      if (cmpQty(parsed, parseQty(line.remainingQty)) > 0) continue
      out.push({
        qtySold: parseQty(line.soldQty),
        qtyAlreadyReturned: parseQty(line.returnedQty),
        qtyReturn: parsed,
        originalNet: toMoney(line.originalNet),
        originalScAlloc: toMoney(line.serviceAlloc),
        originalTaxAlloc: toMoney(line.taxAlloc),
        returnedSoFar: {
          net: toMoney(line.returnedNet),
          sc: toMoney(line.returnedSc),
          tax: toMoney(line.returnedTax),
        },
      })
    } catch {
      // Ignore partial decimal drafts until valid.
    }
  }
  return out
}
