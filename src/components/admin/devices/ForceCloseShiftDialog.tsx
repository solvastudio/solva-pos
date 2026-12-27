import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, CircleAlert, Dialog, Field, Input, useToast } from '~/components/ui'
import { forceCloseShiftFn } from '~/functions/shift/force-close.fn'
import type { OpenShiftAdminRow } from '~/modules/shift/public'
import { useLang } from '~/hooks/use-lang'

export interface ForceCloseShiftDialogProps {
  readonly tenantSlug: string
  /** The shift to close; `null` keeps the dialog shut. */
  readonly shift: OpenShiftAdminRow | null
  readonly onClose: () => void
}

export function ForceCloseShiftDialog({ tenantSlug, shift, onClose }: ForceCloseShiftDialogProps) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const toast = useToast()
  const queryClient = useQueryClient()
  const idPrefix = useId()
  const [countedCash, setCountedCash] = useState('')
  const [reason, setReason] = useState('')
  const [fieldErrors, setFieldErrors] = useState<{ countedCash?: string; reason?: string }>({})
  const [error, setError] = useState<string | null>(null)

  // Keyed by id: a background refetch of the same shift must not wipe what the admin typed.
  const shiftId = shift?.id
  useEffect(() => {
    if (shiftId) {
      setCountedCash('')
      setReason('')
      setFieldErrors({})
      setError(null)
    }
  }, [shiftId])

  const mutation = useMutation({
    retry: 0,
    mutationFn: () =>
      forceCloseShiftFn({
        data: {
          shiftId: shift?.id ?? '',
          countedCash: Number(countedCash),
          reasonText: reason.trim(),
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

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError(null)
    const nextErrors: { countedCash?: string; reason?: string } = {}
    const parsed = Number(countedCash)
    if (countedCash.trim() === '' || !Number.isSafeInteger(parsed) || parsed < 0) {
      nextErrors.countedCash = t('admin.attention.forceClose.countedRequired')
    }
    if (reason.trim().length === 0) {
      nextErrors.reason = t('admin.attention.forceClose.reasonRequired')
    }
    if (nextErrors.countedCash || nextErrors.reason) {
      setFieldErrors(nextErrors)
      return
    }
    setFieldErrors({})
    mutation.mutate()
  }

  return (
    <Dialog
      open={Boolean(shift)}
      onOpenChange={(open) => !open && onClose()}
      title={t('admin.attention.forceClose.dialogTitle')}
      size="sm"
      footer={
        <>
          <Button variant="secondary" size="md" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            type="submit"
            form={`${idPrefix}-fc-form`}
            variant="danger"
            size="md"
            loading={mutation.isPending}
          >
            {t('admin.attention.forceClose.confirmButton')}
          </Button>
        </>
      }
    >
      <form id={`${idPrefix}-fc-form`} onSubmit={handleSubmit} className="flex flex-col gap-3" noValidate>
        {shift ? (
          <div className="flex items-start gap-2 rounded-control border border-warning-solid bg-warning-soft p-3 text-body-sm text-warning-ink">
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>
              {shift.lastSyncAt
                ? t('admin.attention.forceClose.lastSync', {
                    time: new Date(shift.lastSyncAt).toLocaleString(locale),
                    count: shift.pendingCount,
                  })
                : t('admin.attention.forceClose.neverSynced')}
            </span>
          </div>
        ) : null}
        {error ? (
          <div
            role="alert"
            className="rounded-control border border-danger-solid bg-danger-soft p-3 text-body-sm text-danger-ink"
          >
            <span>{error}</span>
          </div>
        ) : null}
        <Field
          label={t('admin.attention.forceClose.countedCashLabel')}
          htmlFor={`${idPrefix}-fc-cash`}
          error={fieldErrors.countedCash}
        >
          <Input
            id={`${idPrefix}-fc-cash`}
            type="number"
            min={0}
            value={countedCash}
            invalid={Boolean(fieldErrors.countedCash)}
            onChange={(e) => {
              setCountedCash(e.target.value)
              setFieldErrors((prev) => (prev.countedCash ? { ...prev, countedCash: undefined } : prev))
            }}
          />
        </Field>
        <Field
          label={t('admin.attention.forceClose.reasonLabel')}
          htmlFor={`${idPrefix}-fc-reason`}
          error={fieldErrors.reason}
        >
          <Input
            id={`${idPrefix}-fc-reason`}
            value={reason}
            invalid={Boolean(fieldErrors.reason)}
            onChange={(e) => {
              setReason(e.target.value)
              setFieldErrors((prev) => (prev.reason ? { ...prev, reason: undefined } : prev))
            }}
          />
        </Field>
      </form>
    </Dialog>
  )
}
