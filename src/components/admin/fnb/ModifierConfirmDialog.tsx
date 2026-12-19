import { useTranslation } from 'react-i18next'
import { Button, Dialog } from '~/components/ui'

export interface ModifierConfirmDialogProps {
  open: boolean
  title: string
  description: string
  confirmLabel: string
  /** True while the confirmed action is running. */
  loading: boolean
  onConfirm: () => void
  onCancel: () => void
}

/** Destructive confirmation for modifier actions; initial focus lands on Cancel (DESIGN 5.1). */
export function ModifierConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  loading,
  onConfirm,
  onCancel,
}: ModifierConfirmDialogProps) {
  const { t } = useTranslation()
  return (
    <Dialog
      open={open}
      alert
      size="sm"
      onOpenChange={(next) => {
        if (!next) onCancel()
      }}
      onOpenAutoFocus={(e) => {
        e.preventDefault()
        document.getElementById('modifier-confirm-cancel')?.focus()
      }}
      title={title}
      description={description}
      footer={
        <>
          <Button id="modifier-confirm-cancel" size="md" variant="secondary" onClick={onCancel}>
            {t('common.cancel')}
          </Button>
          <Button size="md" variant="danger" loading={loading} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    />
  )
}
