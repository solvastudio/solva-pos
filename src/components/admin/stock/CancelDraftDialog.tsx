import { useMutation } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '~/lib/cn'
import { Button, Dialog, Field, useToast } from '~/components/ui'
import { cancelStockDocDraftFn } from '~/functions/inventory/stock-write.fn'
import type { StockDocKind } from '~/lib/contracts/inventory'
import { unwrapAction, useFormIssues, useStockErrorToast, useStockInvalidate } from './stock-shared'

export interface CancelDraftDialogProps {
  open: boolean
  kind: StockDocKind
  id: string
  docNo: string
  onClose: () => void
  onCanceled: () => void
}

const MAX_REASON = 200

/** Shared confirm dialog that cancels a stock document draft with a required reason (BR-STK-045, DESIGN CMP-40). */
export function CancelDraftDialog({ open, kind, id, docNo, onClose, onCanceled }: CancelDraftDialogProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const showStockError = useStockErrorToast()
  const invalidate = useStockInvalidate()
  const reasonId = useId()
  const [reason, setReason] = useState('')
  const trimmed = reason.trim()
  const reasonForm = useFormIssues<'reason'>(trimmed === '' ? [{ field: 'reason', focusId: reasonId }] : [])

  const close = () => {
    reasonForm.reset()
    onClose()
  }

  const mut = useMutation({
    mutationFn: async () => unwrapAction(await cancelStockDocDraftFn({ data: { kind, id, reason: trimmed } })),
    onSuccess: async (res) => {
      toast.show({ tone: 'success', message: t('admin.stock.cancel.done', { docNo: res.docNo }) })
      setReason('')
      reasonForm.reset()
      await invalidate()
      onCanceled()
    },
    onError: showStockError,
  })

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => (o ? undefined : close())}
      title={t('admin.stock.cancel.title', { docNo })}
      description={t('admin.stock.cancel.body')}
      size="sm"
      footer={
        <>
          <Button variant="secondary" size="md" onClick={close}>
            {t('admin.stock.cancel.keep')}
          </Button>
          <Button
            variant="danger"
            size="md"
            loading={mut.isPending}
            onClick={() => reasonForm.guard() && mut.mutate()}
          >
            {t('admin.stock.cancel.confirm')}
          </Button>
        </>
      }
    >
      <Field
        label={t('admin.stock.cancel.reasonLabel')}
        htmlFor={reasonId}
        error={reasonForm.has('reason') ? t('admin.stock.err.cancelReasonRequired') : undefined}
      >
        <textarea
          id={reasonId}
          rows={3}
          maxLength={MAX_REASON}
          required
          aria-required="true"
          aria-invalid={reasonForm.has('reason') || undefined}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className={cn(
            'w-full rounded-control border bg-surface px-3 py-2 text-body-sm text-ink focus:border-accent-solid focus:outline-none',
            reasonForm.has('reason') ? 'border-2 border-danger-solid' : 'border-line',
          )}
        />
      </Field>
      <p className="text-caption text-ink-muted tabular-nums">{`${reason.length}/${MAX_REASON}`}</p>
    </Dialog>
  )
}
