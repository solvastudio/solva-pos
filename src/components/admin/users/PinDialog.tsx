import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, CircleAlert, Dialog, Field, Input, useToast } from '~/components/ui'
import { resetPinFn, setPinFn } from '~/functions/identity/pin.fn'
import { PIN_LENGTH, validatePin, type MemberDirectoryView } from '~/modules/identity/shared'

export interface PinDialogProps {
  tenantSlug: string
  target: MemberDirectoryView | null
  onOpenChange: (open: boolean) => void
}

function pinPolicyMessageKey(
  reason: 'LENGTH' | 'NOT_DIGITS' | 'WEAK',
): 'admin.users.pin.policyWeak' | 'admin.users.pin.policyDigits' | 'admin.users.pin.policyLength' {
  if (reason === 'WEAK') return 'admin.users.pin.policyWeak'
  if (reason === 'NOT_DIGITS') return 'admin.users.pin.policyDigits'
  return 'admin.users.pin.policyLength'
}

export function PinDialog({ tenantSlug, target, onOpenChange }: PinDialogProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const queryClient = useQueryClient()
  const inputId = useId()

  const repeatId = `${inputId}-repeat`
  const [pin, setPin] = useState('')
  const [repeat, setRepeat] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)

  useEffect(() => {
    if (target) {
      setPin('')
      setRepeat('')
      setSubmitted(false)
      setServerError(null)
    }
  }, [target])

  const isReset = target ? target.pinStatus !== 'unset' : false

  const policy = validatePin(pin)
  const policyError = submitted && !policy.ok ? t(pinPolicyMessageKey(policy.reason)) : null
  const pinError = policyError ?? serverError
  const repeatError = submitted && repeat !== pin ? t('admin.users.pin.mismatch') : null

  const mutation = useMutation({
    retry: 0,
    mutationFn: async () => {
      if (!target) throw new Error('Missing target member')
      const fn = isReset ? resetPinFn : setPinFn
      return fn({ data: { userId: target.appUserId, pin } })
    },
    onSuccess: (res) => {
      if (!res.ok) {
        setServerError(t(res.errorKey as never, { defaultValue: t('admin.users.failed') }))
        return
      }
      setPin('')
      setRepeat('')
      void queryClient.invalidateQueries({ queryKey: ['identity', tenantSlug, 'members'] })
      toast.show({ tone: 'success', message: t('admin.users.pin.saved') })
      onOpenChange(false)
    },
    onError: () => {
      setServerError(t('admin.users.failed'))
    },
  })

  function digitsOnly(raw: string): string {
    return raw.replace(/\D/g, '').slice(0, PIN_LENGTH)
  }

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setSubmitted(true)
    setServerError(null)
    if (!validatePin(pin).ok) {
      document.getElementById(inputId)?.focus()
      return
    }
    if (repeat !== pin) {
      document.getElementById(repeatId)?.focus()
      return
    }
    mutation.mutate()
  }

  return (
    <Dialog
      open={Boolean(target)}
      onOpenChange={onOpenChange}
      title={
        target
          ? t(isReset ? 'admin.users.pin.resetTitle' : 'admin.users.pin.setTitle', {
              name: target.displayName,
            })
          : ''
      }
      size="sm"
      footer={
        <>
          <Button variant="secondary" size="md" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button
            type="submit"
            form={`${inputId}-form`}
            variant="primary"
            size="md"
            loading={mutation.isPending}
          >
            {t('admin.users.pin.save')}
          </Button>
        </>
      }
    >
      <form id={`${inputId}-form`} onSubmit={handleSubmit} className="flex flex-col gap-4">
        <Field
          label={t('admin.users.pin.inputLabel')}
          htmlFor={inputId}
          hint={t('admin.users.pin.hint')}
          error={pinError ?? undefined}
        >
          <Input
            id={inputId}
            kind="pin"
            maxLength={PIN_LENGTH}
            value={pin}
            invalid={Boolean(pinError)}
            onChange={(e) => {
              setPin(digitsOnly(e.target.value))
              setServerError(null)
            }}
            autoFocus
          />
        </Field>
        <Field label={t('admin.users.pin.repeatLabel')} htmlFor={repeatId} error={repeatError ?? undefined}>
          <Input
            id={repeatId}
            kind="pin"
            maxLength={PIN_LENGTH}
            value={repeat}
            invalid={Boolean(repeatError)}
            onChange={(e) => setRepeat(digitsOnly(e.target.value))}
          />
        </Field>
        {pinError || repeatError ? (
          <div className="sr-only" role="status">
            <CircleAlert className="size-4" aria-hidden="true" />
            <span>{pinError ?? repeatError}</span>
          </div>
        ) : null}
      </form>
    </Dialog>
  )
}
