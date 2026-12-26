import { useMutation } from '@tanstack/react-query'
import { useEffect, useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Dialog, Field, Select } from '~/components/ui'
import { createPairingCodeFn } from '~/functions/identity/device.fn'
import type { CreatePairingCodeResult, RegisterView } from '~/modules/identity/shared'

export interface PairDeviceDialogProps {
  readonly open: boolean
  readonly registers: readonly RegisterView[]
  readonly onClose: () => void
  readonly onPaired: (result: CreatePairingCodeResult) => void
}

/** Picks a free register and creates its pairing code. */
export function PairDeviceDialog({ open, registers, onClose, onPaired }: PairDeviceDialogProps) {
  const { t } = useTranslation()
  const selectId = `${useId()}-pair-reg`
  const [picked, setPicked] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const selected = picked ?? registers[0]?.id ?? ''

  useEffect(() => {
    if (open) {
      setPicked(null)
      setError(null)
    }
  }, [open])

  const mutation = useMutation({
    retry: 0,
    mutationFn: () => createPairingCodeFn({ data: { registerId: selected } }),
    onSuccess: (res) => {
      if (!res.ok) {
        setError(t(res.errorKey, { defaultValue: t('admin.devices.pairFailed') }))
        return
      }
      onClose()
      onPaired(res.data)
    },
    onError: () => {
      setError(t('admin.devices.pairFailed'))
    },
  })

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!selected) {
      setError(t('validation.selectRequired', { field: t('admin.devices.selectRegisterLabel') }))
      return
    }
    setError(null)
    mutation.mutate()
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()} title={t('admin.devices.pairDialogTitle')} size="sm">
      <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
        {registers.length === 0 ? (
          <p className="text-body text-ink-soft">{t('admin.devices.noAvailableRegisters')}</p>
        ) : (
          <Field label={t('admin.devices.selectRegisterLabel')} htmlFor={selectId} error={error ?? undefined}>
            <Select
              id={selectId}
              value={selected}
              onValueChange={(v) => {
                setPicked(v)
                setError(null)
              }}
              invalid={Boolean(error)}
              options={registers.map((r) => ({ value: r.id, label: `${r.outletCode}-${r.code} · ${r.name}` }))}
              placeholder={t('admin.devices.selectRegisterPlaceholder')}
              size="md"
            />
          </Field>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" size="md" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          {registers.length > 0 ? (
            <Button type="submit" variant="primary" size="md" loading={mutation.isPending}>
              {t('admin.devices.pairing.submitGenerate')}
            </Button>
          ) : null}
        </div>
      </form>
    </Dialog>
  )
}
