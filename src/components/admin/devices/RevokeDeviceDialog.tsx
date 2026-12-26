import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, CircleAlert, Dialog, Radio, useToast } from '~/components/ui'
import { revokeDeviceFn } from '~/functions/identity/device.fn'
import { DEVICE_REVOKE_REASONS, type DeviceRevokeReason, type DeviceView } from '~/modules/identity/shared'
import { qk } from '~/queries/keys'

export interface RevokeDeviceDialogProps {
  readonly tenantSlug: string
  /** The device to revoke; `null` keeps the dialog shut. */
  readonly target: DeviceView | null
  readonly onClose: () => void
}

export function RevokeDeviceDialog({ tenantSlug, target, onClose }: RevokeDeviceDialogProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const queryClient = useQueryClient()
  const [reason, setReason] = useState<DeviceRevokeReason>('REPLACED')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (target) {
      setReason('REPLACED')
      setError(null)
    }
  }, [target])

  const mutation = useMutation({
    retry: 0,
    mutationFn: () => revokeDeviceFn({ data: { deviceId: target!.id, reasonCode: reason } }),
    onSuccess: (res) => {
      if (!res.ok) {
        setError(t(res.errorKey, { defaultValue: t('admin.devices.revoke.failed') }))
        return
      }
      void queryClient.invalidateQueries({ queryKey: qk.devices(tenantSlug) })
      toast.show({ tone: 'success', message: t('admin.devices.revoke.succeeded') })
      onClose()
    },
    onError: () => {
      setError(t('admin.devices.revoke.failed'))
    },
  })

  return (
    <Dialog
      open={Boolean(target)}
      onOpenChange={(open) => !open && onClose()}
      title={t('admin.devices.revoke.confirmTitle', { name: target?.name ?? '' })}
      description={t('admin.devices.revoke.confirmDesc')}
      size="sm"
      footer={
        <>
          <Button variant="secondary" size="md" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="danger" size="md" loading={mutation.isPending} onClick={() => mutation.mutate()}>
            {t('admin.devices.revoke.confirmAction')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {error ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-control border border-danger-solid bg-danger-soft p-3 text-body-sm text-danger-ink"
          >
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        ) : null}

        <div className="flex flex-col gap-1.5">
          <p className="text-label font-medium text-ink">
            {t('admin.devices.revoke.reasonLabel')}
          </p>
          <Radio
            ariaLabel={t('admin.devices.revoke.reasonLabel')}
            value={reason}
            onValueChange={(v) => setReason(v as DeviceRevokeReason)}
            options={DEVICE_REVOKE_REASONS.map((code) => ({
              value: code,
              label: t(`admin.devices.revoke.reason${code}`),
            }))}
          />
        </div>
      </div>
    </Dialog>
  )
}
