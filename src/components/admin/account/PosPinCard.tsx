import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Card, Check, CircleAlert, Field, Input } from '~/components/ui'
import { getOwnPinStatusFn, setOwnPinFn } from '~/functions/identity/pin.fn'
import { parsePublicCode } from '~/lib/contracts/error-codes'
import { PIN_LENGTH, validatePin } from '~/modules/identity/shared'

export function PosPinCard({ tenantSlug }: { tenantSlug: string }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()

  const { data } = useQuery({
    queryKey: ['admin', tenantSlug, 'own-pin'],
    queryFn: () => getOwnPinStatusFn(),
  })

  const [password, setPassword] = useState('')
  const [pin, setPin] = useState('')
  const [pinRepeat, setPinRepeat] = useState('')
  const [fieldErrors, setFieldErrors] = useState<{ password?: string; pin?: string; repeat?: string }>({})
  const [bannerError, setBannerError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  const mutation = useMutation({
    retry: 0,
    mutationFn: () => setOwnPinFn({ data: { password, pin } }),
    onSuccess: (res) => {
      if (!res.ok) {
        if (res.errorKey === 'account.pin.wrongPassword') {
          setFieldErrors({ password: t('account.pin.wrongPassword') })
        } else {
          setBannerError(t(res.errorKey as never, { defaultValue: t('error.INTERNAL_ERROR.action') }))
        }
        return
      }
      setPassword('')
      setPin('')
      setPinRepeat('')
      setFieldErrors({})
      setBannerError(null)
      setSaved(true)
      void queryClient.invalidateQueries({ queryKey: ['admin', tenantSlug, 'own-pin'] })
    },
    onError: (err) => {
      const rateLimited = parsePublicCode(err.message)?.code === 'RATE_LIMITED'
      setBannerError(t(rateLimited ? 'error.RATE_LIMITED.action' : 'error.INTERNAL_ERROR.action'))
    },
  })

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBannerError(null)
    setSaved(false)

    const next: { password?: string; pin?: string; repeat?: string } = {}
    if (!password) {
      next.password = t('validation.fieldRequired', { field: t('account.pin.password') })
    }
    const policy = validatePin(pin)
    if (!policy.ok) {
      next.pin = t(policy.reason === 'WEAK' ? 'account.pin.weak' : 'account.pin.length')
    } else if (pin !== pinRepeat) {
      next.repeat = t('account.pin.mismatch')
    }
    if (next.password || next.pin || next.repeat) {
      setFieldErrors(next)
      return
    }
    setFieldErrors({})
    mutation.mutate()
  }

  return (
    <Card className="p-6">
      <h2 className="text-title font-semibold text-ink">{t('account.pin.title')}</h2>
      <p className="mt-1 text-body-sm text-ink-soft">{t('account.pin.hint')}</p>

      <dl className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <dt className="text-caption text-ink-muted">{t('account.pin.username')}</dt>
          <dd className="mt-0.5 text-body font-medium text-ink">
            {data?.username ?? t('common.dash')}
          </dd>
        </div>
        <div>
          <dt className="text-caption text-ink-muted">{t('account.pin.title')}</dt>
          <dd className="mt-0.5 text-body font-medium text-ink">
            {data?.hasPin ? t('account.pin.set') : t('account.pin.unset')}
          </dd>
        </div>
      </dl>

      <form
        onSubmit={handleSubmit}
        className="mt-4 flex max-w-dialog-md flex-col gap-4"
        noValidate
      >
        {bannerError ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-control border border-danger-line bg-danger-soft px-3.5 py-2.5 text-body-sm text-danger-ink"
          >
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{bannerError}</span>
          </div>
        ) : null}

        {saved ? (
          <div
            role="status"
            className="flex items-start gap-2 rounded-control border border-success-line bg-success-soft px-3.5 py-2.5 text-body-sm text-success-ink"
          >
            <Check className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{t('account.pin.saved')}</span>
          </div>
        ) : null}

        <Field
          label={t('account.pin.password')}
          htmlFor="account-pin-password"
          error={fieldErrors.password}
        >
          <Input
            id="account-pin-password"
            type="password"
            autoComplete="current-password"
            value={password}
            invalid={Boolean(fieldErrors.password)}
            onChange={(e) => {
              setPassword(e.target.value)
              setFieldErrors((prev) => (prev.password ? { ...prev, password: undefined } : prev))
            }}
            disabled={mutation.isPending}
          />
        </Field>

        <Field
          label={t('account.pin.pin')}
          htmlFor="account-pin-value"
          error={fieldErrors.pin}
        >
          <Input
            id="account-pin-value"
            type="password"
            inputMode="numeric"
            autoComplete="off"
            maxLength={PIN_LENGTH}
            value={pin}
            invalid={Boolean(fieldErrors.pin)}
            onChange={(e) => {
              setPin(e.target.value.replace(/\D/g, '').slice(0, PIN_LENGTH))
              setFieldErrors((prev) => (prev.pin ? { ...prev, pin: undefined } : prev))
            }}
            disabled={mutation.isPending}
          />
        </Field>

        <Field
          label={t('account.pin.repeat')}
          htmlFor="account-pin-repeat"
          error={fieldErrors.repeat}
        >
          <Input
            id="account-pin-repeat"
            type="password"
            inputMode="numeric"
            autoComplete="off"
            maxLength={PIN_LENGTH}
            value={pinRepeat}
            invalid={Boolean(fieldErrors.repeat)}
            onChange={(e) => {
              setPinRepeat(e.target.value.replace(/\D/g, '').slice(0, PIN_LENGTH))
              setFieldErrors((prev) => (prev.repeat ? { ...prev, repeat: undefined } : prev))
            }}
            disabled={mutation.isPending}
          />
        </Field>

        <div className="pt-1">
          <Button type="submit" loading={mutation.isPending}>
            {t('account.pin.save')}
          </Button>
        </div>
      </form>
    </Card>
  )
}
