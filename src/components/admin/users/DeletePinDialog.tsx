import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, CircleAlert, Dialog } from '~/components/ui'
import { deletePinFn } from '~/functions/identity/pin.fn'
import type { MemberDirectoryView } from '~/modules/identity/shared'

export interface DeletePinDialogProps {
  target: MemberDirectoryView
  onClose: () => void
  onDeleted: () => void
}

/** Confirms and removes a member's POS PIN so they must set a new one on their Account page. */
export function DeletePinDialog({ target, onClose, onDeleted }: DeletePinDialogProps) {
  const { t } = useTranslation()
  const [error, setError] = useState<string | null>(null)

  const mutation = useMutation({
    retry: 0,
    mutationFn: () => deletePinFn({ data: { userId: target.appUserId } }),
    onSuccess: (res) => {
      if (!res.ok) {
        setError(t('admin.users.failed'))
        return
      }
      onDeleted()
    },
    onError: () => {
      setError(t('admin.users.failed'))
    },
  })

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('admin.users.deletePin.title', { name: target.displayName })}
      description={t('admin.users.deletePin.desc')}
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
            onClick={() => mutation.mutate()}
          >
            {t('admin.users.actionDeletePin')}
          </Button>
        </>
      }
    >
      {error ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-control border border-danger-solid bg-danger-soft p-3 text-body-sm text-danger-ink"
        >
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : (
        <div />
      )}
    </Dialog>
  )
}
