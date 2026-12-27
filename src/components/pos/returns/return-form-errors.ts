import type { TFunction } from 'i18next'
import { QTY_INPUT_INVALID } from '~/components/ui/QtyInput'
import type { LocaleId } from '~/lib/kernel'
import { cmpQty, formatQtyText, parseQty } from '~/lib/kernel'
import type { ReturnEligibilityResult } from '~/pos/domain/return-eligibility'
import type { NormalizedLine } from '~/pos/domain/return-source'

export interface ReturnFormError {
  field: string
  focusId: string
  message: string
}

/** Everything that stops a return from being submitted: per line (CMP-28) and for the whole form. */
export function returnFormErrors(
  t: TFunction,
  input: {
    locale: LocaleId
    lines: readonly NormalizedLine[]
    qtyDrafts: Readonly<Record<string, string>>
    hasOpenShift: boolean
    /** The open shift belongs to an earlier business date and must be closed first. */
    shiftStale: boolean
    eligibility: ReturnEligibilityResult | null
    hasRefundMethod: boolean
    selectedCount: number
  },
): { lineErrors: Map<string, string>; formErrors: ReturnFormError[] } {
  // Per-line problems: unparsable text, or more than what is left to return.
  const lineErrors = new Map<string, string>()
  for (const line of input.lines) {
    const raw = input.qtyDrafts[line.saleLineId] ?? ''
    if (raw === QTY_INPUT_INVALID) {
      lineErrors.set(line.saleLineId, '')
      continue
    }
    try {
      if (raw && cmpQty(parseQty(raw), parseQty(line.remainingQty)) > 0) {
        lineErrors.set(
          line.saleLineId,
          t('pos.return.qtyExceeds', { remaining: formatQtyText(line.remainingQty, input.locale) }),
        )
      }
    } catch {
      lineErrors.set(line.saleLineId, '')
    }
  }

  const { eligibility } = input
  const formErrors: ReturnFormError[] = []
  const atSubmit = (field: string, message: string) =>
    formErrors.push({ field, focusId: 'return-submit', message })

  if (!input.hasOpenShift) atSubmit('shift', t('pos.return.errorShiftRequired'))
  else if (input.shiftStale) atSubmit('shift', t('pos.shift.staleTitle'))
  if (eligibility && !eligibility.ok) {
    atSubmit(
      'eligibility',
      eligibility.reason === 'INVOICE_VOIDED'
        ? t('pos.return.voidedBanner')
        : t('pos.return.outsideWindowBanner'),
    )
  }
  if (!input.hasRefundMethod || !eligibility) atSubmit('method', t('pos.return.errorGeneric'))
  for (const [saleLineId, message] of lineErrors) {
    formErrors.push({ field: saleLineId, focusId: `return-qty-${saleLineId}`, message })
  }
  if (input.selectedCount === 0 && lineErrors.size === 0) {
    atSubmit('lines', t('pos.return.noLinesSelectedHint'))
  }
  return { lineErrors, formErrors }
}
