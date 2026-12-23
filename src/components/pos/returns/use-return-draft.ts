import { useMemo, useState } from 'react'
import type { ReturnDisposition } from '~/lib/contracts'
import { cmpQty, parseQty } from '~/lib/kernel'
import type { ReturnLineInput } from '~/lib/sales-calc'
import type { PaymentMethodRecord } from '~/pos/db/types'
import { buildReturnLineInputs } from '~/pos/domain/return-line-inputs'
import { stepReturnQty } from '~/pos/domain/return-qty-step'
import { planRefund } from '~/pos/domain/return-refund'
import type { NormalizedLine, NormalizedSource } from '~/pos/domain/return-source'

/** What the cashier has chosen so far for one invoice, and the refund it adds up to. */
export function useReturnDraft(
  source: NormalizedSource | null,
  paymentMethods: readonly PaymentMethodRecord[],
) {
  const [qtyDrafts, setQtyDrafts] = useState<Record<string, string>>({})
  const [dispositions, setDispositions] = useState<Record<string, ReturnDisposition>>({})
  const [reasonCode, setReasonCode] = useState<string>('CUSTOMER_REQUEST')
  const [note, setNote] = useState('')
  const [refundChoice, setRefundChoice] = useState<'CASH' | 'ORIGINAL'>('CASH')

  const cashMethod = useMemo(
    () => paymentMethods.find((m) => m.kind === 'CASH') ?? null,
    [paymentMethods],
  )

  // Cash is always the fallback method; "original" adds the non-cash tenders in front of it.
  const activeRefundMethod = useMemo(
    () =>
      cashMethod
        ? { id: cashMethod.id, code: cashMethod.code, name: cashMethod.name, kind: 'CASH' as const }
        : null,
    [cashMethod],
  )

  const availableTenders = useMemo(
    () => source?.nonCashTenders.filter((x) => x.available > 0) ?? [],
    [source],
  )
  const tenders = refundChoice === 'ORIGINAL' ? availableTenders : undefined

  const selectedLineInputs = useMemo(
    (): ReturnLineInput[] => (source ? buildReturnLineInputs(source.lines, qtyDrafts) : []),
    [source, qtyDrafts],
  )

  const plan = useMemo(() => {
    if (!source || !activeRefundMethod || selectedLineInputs.length === 0) return null
    return planRefund({
      lines: selectedLineInputs,
      priceTaxMode: source.priceTaxMode,
      cashRoundingUnit: source.cashRoundingUnit,
      method: activeRefundMethod,
      nonCashTenders: tenders,
    })
  }, [source, activeRefundMethod, selectedLineInputs, tenders])

  return {
    qtyDrafts,
    dispositions,
    reasonCode,
    note,
    refundChoice,
    activeRefundMethod,
    availableTenders,
    selectedLineInputs,
    plan,
    setReasonCode,
    setNote,
    setRefundChoice,
    setLineQty(saleLineId: string, value: string) {
      setQtyDrafts((prev) => ({ ...prev, [saleLineId]: value }))
    },
    setLineDisposition(saleLineId: string, value: ReturnDisposition) {
      setDispositions((prev) => ({ ...prev, [saleLineId]: value }))
    },
    stepLineQty(line: NormalizedLine, delta: number) {
      const next = stepReturnQty(
        qtyDrafts[line.saleLineId] ?? '0',
        delta,
        parseQty(line.remainingQty),
      )
      setQtyDrafts((prev) => ({ ...prev, [line.saleLineId]: next }))
    },
    /** Lines with a quantity above zero, as the credit note takes them. */
    requestLines() {
      return (source?.lines ?? [])
        .map((l) => ({
          saleLineId: l.saleLineId,
          qtyReturn: (qtyDrafts[l.saleLineId] ?? '0').trim(),
          disposition: dispositions[l.saleLineId] ?? l.defaultDisposition,
        }))
        .filter((x) => {
          try {
            return cmpQty(parseQty(x.qtyReturn), parseQty('0')) > 0
          } catch {
            return false
          }
        })
    },
    resetLines() {
      setQtyDrafts({})
      setDispositions({})
    },
  }
}

export type ReturnDraft = ReturnType<typeof useReturnDraft>
