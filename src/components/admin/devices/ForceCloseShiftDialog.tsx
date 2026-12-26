import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Dialog, Field, Input, useToast } from '~/components/ui'
import { forceCloseShiftFn } from '~/functions/shift/force-close.fn'

export interface ForceCloseShiftDialogProps {
  readonly tenantSlug: string
  /** The shift to close; `null` keeps the dialog shut. */
  readonly shiftId: string | null
  readonly onClose: () => void
}

export function ForceCloseShiftDialog({ tenantSlug, shiftId, onClose }: ForceCloseShiftDialogProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const queryClient = useQueryClient()
  const idPrefix = useId()
  const [countedCash, setCountedCash] = useState('0')
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (shiftId) {
      setCountedCash('0')
      setReason('')
      setError(null)
    }
  }, [shiftId])

  const mutation = useMutation({
    retry: 0,
    mutationFn: () =>
      forceCloseShiftFn({
        data: {
          shiftId: shiftId ?? '',
          countedCash: Math.max(0, Number.parseInt(countedCash, 10) || 0),
          reasonText: reason,
        },
      }),
    onSuccess: (res) => {
      if (!res.ok) {
        setError(t(res.errorKey, { defaultValue: t('admin.settings.failed') }))
        return
      }
      onClose()
      toast.show({ tone: 'success', message: t('admin.attention.forceClose.successToast') })
      void queryClient.invalidateQueries({ queryKey: ['admin', tenantSlug, 'open-shifts'] })
    },
  })

  return (
    <Dialog
      open={Boolean(shiftId)}
      onOpenChange={(open) => !open && onClose()}
      title={t('admin.attention.forceClose.dialogTitle')}
      size="sm"
      footer={
        <>
          <Button variant="secondary" size="md" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="danger"
            size="md"
            loading={mutation.isPending}
            disabled={reason.trim().length === 0}
            onClick={() => mutation.mutate()}
          >
            {t('admin.attention.forceClose.confirmButton')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {error ? (
          <div
            role="alert"
            className="rounded-control border border-danger-solid bg-danger-soft p-3 text-body-sm text-danger-ink"
          >
            <span>{error}</span>
          </div>
        ) : null}
        <Field label={t('admin.attention.forceClose.countedCashLabel')} htmlFor={`${idPrefix}-fc-cash`}>
          <Input
            id={`${idPrefix}-fc-cash`}
            type="number"
            min={0}
            value={countedCash}
            onChange={(e) => setCountedCash(e.target.value)}
          />
        </Field>
        <Field label={t('admin.attention.forceClose.reasonLabel')} htmlFor={`${idPrefix}-fc-reason`}>
          <Input id={`${idPrefix}-fc-reason`} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  )
}
