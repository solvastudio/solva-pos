import '@tanstack/react-start/server-only'
import type { FinalizeCreditNotePayloadV1 } from '~/lib/contracts'
import { addQty, parseQty, toMoney, type CashRoundingUnit } from '~/lib/kernel'
import { verifyCreditNote, type ReturnLineInput } from '~/lib/sales-calc'
import type { LockedReturnLines } from './credit-note.checks'

/** Recomputes the credit note and reports where the client's figures differ. Changes nothing. */
export function verifyCreditNoteFigures(
  payload: FinalizeCreditNotePayloadV1,
  { saleLineIds, lockedLines, priorReturns }: LockedReturnLines,
): { ok: boolean; paths: string[]; diffAmount: number } {
  const cn = payload.credit_note

  const hasCashRefund = payload.refunds.some((r) => r.method_kind === 'CASH')
  const runningPriorByLine = new Map<
    string,
    { qty: string; net: number; sc: number; tax: number }
  >()
  for (const slId of saleLineIds) {
    const pr = priorReturns.get(slId)
    runningPriorByLine.set(slId, {
      qty: pr?.qtyReturnedSum ?? '0',
      net: pr?.netSum ?? 0,
      sc: pr?.scSum ?? 0,
      tax: pr?.taxSum ?? 0,
    })
  }

  let verifyOk: boolean
  let verifyPaths: string[] = []
  let verifyDiffAmount = 0
  try {
    const sortedLines = [...payload.lines].sort((a, b) => a.line_no - b.line_no)
    const calcInputs: ReturnLineInput[] = sortedLines.map((l) => {
      const orig = lockedLines.get(l.sale_line_id)!
      const acc = runningPriorByLine.get(l.sale_line_id)!
      const entry: ReturnLineInput = {
        qtySold: parseQty(orig.qty),
        qtyAlreadyReturned: parseQty(acc.qty),
        qtyReturn: parseQty(l.qty_returned),
        originalNet: toMoney(orig.lineNet - orig.billDiscountAlloc),
        originalScAlloc: toMoney(orig.serviceAlloc),
        originalTaxAlloc: toMoney(orig.taxAlloc),
        returnedSoFar: {
          net: toMoney(acc.net),
          sc: toMoney(acc.sc),
          tax: toMoney(acc.tax),
        },
      }
      acc.qty = addQty(parseQty(acc.qty), parseQty(l.qty_returned))
      acc.net += l.refund_net
      acc.sc += l.refund_service
      acc.tax += l.refund_tax
      return entry
    })

    const cashRefundSum = payload.refunds
      .filter((r) => r.method_kind === 'CASH')
      .reduce((acc, r) => acc + r.amount_applied, 0)

    const vr = verifyCreditNote({
      lines: calcInputs,
      priceTaxMode: cn.price_tax_mode,
      refund: {
        method: hasCashRefund ? 'CASH' : 'ORIGINAL',
        cashRoundingUnit: cn.cash_rounding_unit as CashRoundingUnit,
        nonCashApplied: toMoney(
          payload.refunds
            .filter((r) => r.method_kind !== 'CASH')
            .reduce((acc, r) => acc + r.amount_applied, 0),
        ),
      },
      stored: {
        lines: sortedLines.map((l) => ({
          net: toMoney(l.refund_net),
          sc: toMoney(l.refund_service),
          tax: toMoney(l.refund_tax),
          isLast: l.is_final_return,
        })),
        netTotal: toMoney(cn.net_total),
        scTotal: toMoney(cn.service_total),
        taxTotal: toMoney(cn.tax_total),
        refundGross: toMoney(cn.refund_gross),
        refundCashApplied: hasCashRefund ? toMoney(cashRefundSum) : null,
        rounding: toMoney(cn.rounding),
      },
    })

    verifyOk = vr.ok
    if (!vr.ok) {
      verifyPaths = vr.diffs.map((d) => d.path)
      const grossDiff = vr.diffs.find((d) => d.path === 'refundGross')
      verifyDiffAmount = grossDiff
        ? Math.abs(grossDiff.actual - grossDiff.expected)
        : vr.diffs.reduce((s, d) => s + Math.abs(d.actual - d.expected), 0)
    }
  } catch (err) {
    verifyOk = false
    verifyDiffAmount = 1
    verifyPaths = [err instanceof Error ? err.message.slice(0, 120) : 'verify_error']
  }

  return { ok: verifyOk, paths: verifyPaths, diffAmount: verifyDiffAmount }
}
