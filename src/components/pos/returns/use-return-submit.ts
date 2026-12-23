import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { usePosShellActions } from '~/components/pos/shell/use-pos-shell-actions'
import type { NormalizedSource } from '~/pos/domain/return-source'
import {
  createCreditNote,
  CreateCreditNoteError,
  type CreateCreditNoteResult,
} from '~/pos/usecases/sales/create-credit-note'
import type { ReturnDraft } from './use-return-draft'
import type { useReturnSource } from './use-return-source'

/** Saves the return once a supervisor approved it, and keeps the outcome. */
export function useReturnSubmit(input: {
  shell: ReturnType<typeof usePosShellActions>
  source: NormalizedSource | null
  serverCheck: ReturnType<typeof useReturnSource>['serverCheck']
  draft: ReturnDraft
  reloadInvoice: (invoiceNo: string) => Promise<unknown>
}) {
  const { t } = useTranslation()
  const [approvalOpen, setApprovalOpen] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [doneResult, setDoneResult] = useState<CreateCreditNoteResult | null>(null)

  async function handleApproved(res: { approverId: string; reason: string }) {
    const { shell, source, serverCheck, draft } = input
    if (!shell.db || !shell.sessionStaff || !source || !draft.activeRefundMethod) return
    setErrorMsg(null)
    const linesReq = draft.requestLines()

    try {
      const result = await createCreditNote(shell.db, {
        source:
          source.sourceKind === 'LOCAL'
            ? { kind: 'LOCAL', saleId: source.localSaleId! }
            : { kind: 'REMOTE', invoice: source.remoteInvoice! },
        lines: linesReq,
        reasonCode: draft.reasonCode,
        reasonText: draft.note.trim() || res.reason || null,
        staffId: shell.sessionStaff.staffId,
        approverId: res.approverId,
        refundMethod: draft.activeRefundMethod,
        toOriginalMethod: draft.refundChoice === 'ORIGINAL',
        serverCheck,
      })
      setApprovalOpen(false)
      setDoneResult(result)
    } catch (err) {
      setApprovalOpen(false)
      if (err instanceof CreateCreditNoteError && err.code === 'SHIFT_REQUIRED') {
        setErrorMsg(t('pos.return.errorShiftRequired'))
      } else {
        // Another return or a void was saved meanwhile: reload so the invoice shows its real state.
        if (
          err instanceof CreateCreditNoteError &&
          (err.code === 'EXCEEDS_REMAINING_QTY' || err.code === 'INVOICE_VOIDED')
        ) {
          void input.reloadInvoice(source.invoiceNo)
        }
        setErrorMsg(t('pos.return.errorGeneric'))
      }
    }
  }

  return {
    approvalOpen,
    setApprovalOpen,
    errorMsg,
    clearError: () => setErrorMsg(null),
    doneResult,
    clearDone: () => setDoneResult(null),
    handleApproved,
  }
}
