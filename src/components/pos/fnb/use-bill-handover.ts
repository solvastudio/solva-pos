import { useTranslation } from 'react-i18next'
import type { usePosShellActions } from '~/components/pos/shell/use-pos-shell-actions'
import { useToast } from '~/components/ui/Toast'
import { cancelBillHandoverClient, handOverBillClient } from '~/pos/sync/handover-client'
import { reportActionError } from '~/components/pos/report-action-error'

type PosShell = ReturnType<typeof usePosShellActions>

export interface BillHandoverInput {
  readonly db: PosShell['db']
  readonly staffId: string | null
  readonly billId: string
  readonly lastEventSeq: number | null
  readonly isOnline: boolean
  readonly onSyncNow: () => void
  readonly setBusyAction: (busy: boolean) => void
  readonly setHandoverError: (message: string | null) => void
  readonly setHandoverOpen: (open: boolean) => void
}

/** Online bill handover commands of the bill detail screen (send to another register, cancel a pending handover). */
export function useBillHandover(input: BillHandoverInput) {
  const { t } = useTranslation()
  const { show: showToast } = useToast()
  const { db, staffId, billId, lastEventSeq, isOnline, onSyncNow, setBusyAction, setHandoverError, setHandoverOpen } = input

  async function handleConfirmHandover(targetRegisterId: string) {
    if (!db || !staffId || lastEventSeq === null) return
    setHandoverError(null)
    setBusyAction(true)
    try {
      const res = await handOverBillClient(
        db,
        { billId, targetRegisterId, clientLastEventSeq: lastEventSeq, staffId },
        { isOnline: () => isOnline },
      )
      if (!res.ok) {
        setHandoverError(
          res.code === 'EVENTS_PENDING'
            ? t('pos.handover.errorPendingEvents')
            : res.code === 'HANDOVER_NOT_PENDING'
              ? t('pos.handover.errorNotPending')
              : t('pos.handover.errorGeneric'),
        )
        return
      }
      setHandoverOpen(false)
      onSyncNow()
    } catch (err) {
      setHandoverError(t(reportActionError(err, 'pos.handover.errorGeneric')))
    } finally {
      setBusyAction(false)
    }
  }

  async function handleCancelHandover() {
    if (!db || !staffId) return
    setBusyAction(true)
    try {
      const res = await cancelBillHandoverClient(db, { billId, staffId }, { isOnline: () => isOnline })
      if (!res.ok) {
        showToast({
          tone: 'danger',
          message: res.code === 'HANDOVER_NOT_PENDING' ? t('pos.handover.errorNotPending') : t('pos.handover.errorGeneric'),
        })
        onSyncNow()
        return
      }
      showToast({ tone: 'success', message: t('pos.handover.canceledToast') })
      onSyncNow()
    } catch (err) {
      showToast({ tone: 'danger', message: t(reportActionError(err, 'pos.handover.errorGeneric')) })
    } finally {
      setBusyAction(false)
    }
  }

  return { handleConfirmHandover, handleCancelHandover }
}
