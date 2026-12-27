import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '~/components/ui/Button'
import { Dialog } from '~/components/ui/Dialog'
import { Field } from '~/components/ui/Field'
import { Input } from '~/components/ui/Input'
import { CircleAlert } from '~/components/ui/icons'
import { listPosStaffWithPins, type PosStaffSummary } from '~/pos/data/pin.repo'
import type { SolvaDb } from '~/pos/db/solva-db'
import { requestSupervisorApproval, type ApprovalPermission } from '~/pos/session/approval'
import { findStaffByUsername } from '~/pos/session/login-view'
import { setSupervisorDialogOpen } from '~/pos/session/session'
import { isPermissionCode, PIN_LENGTH, type PermissionCode } from '~/modules/identity/shared'
import { reportLoadFailure } from '~/pos/state/load-failure'

export interface SupervisorPinDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  db: SolvaDb
  outletId: string
  deviceId: string
  registerId: string
  requesterId: string
  permission: ApprovalPermission
  requestedPct?: string | number
  trustedNowMs: number
  maxSeenMs: number
  title?: string
  warningNotice?: string
  confirmLabel?: string
  requireReason?: boolean
  extraFields?: ReactNode
  onApproved: (result: { approverId: string; displayName: string; reason: string }) => void | Promise<void>
}

export function SupervisorPinDialog({
  open,
  onOpenChange,
  db,
  outletId,
  deviceId,
  registerId,
  requesterId,
  permission,
  requestedPct,
  trustedNowMs,
  maxSeenMs,
  title,
  warningNotice,
  confirmLabel,
  requireReason = true,
  extraFields,
  onApproved,
}: SupervisorPinDialogProps) {
  const { t } = useTranslation()
  const formId = useId()

  const [candidates, setCandidates] = useState<PosStaffSummary[]>([])
  const [username, setUsername] = useState('')
  const [pin, setPin] = useState('')
  const [reason, setReason] = useState('')
  const [errors, setErrors] = useState<{ username?: string; reason?: string; pin?: string }>({})
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    setSupervisorDialogOpen(open)
    return () => {
      setSupervisorDialogOpen(false)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setUsername('')
    setPin('')
    setReason('')
    setErrors({})
    setErrorMsg(null)

    void listPosStaffWithPins(db, outletId)
      .then((all) => {
        if (cancelled) return
        setCandidates(all)
      })
      .catch((err: unknown) => {
        if (!cancelled) reportLoadFailure(err)
      })

    return () => {
      cancelled = true
    }
  }, [db, open, outletId])

  const eligible = candidates.filter((s) => {
    const permSet = new Set(s.permissions.filter(isPermissionCode) as PermissionCode[])
    if (!permSet.has(permission)) return false
    if (requestedPct === undefined) return true
    const pct = Number(requestedPct)
    return Number.isFinite(pct) && s.discountLimitPct >= pct
  })
  // The signed-in staff already holds the permission: confirm with a reason only, no PIN (BR-AUT-006).
  const self = eligible.find((s) => s.userId === requesterId)

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setErrorMsg(null)

    const cleanReason = reason.trim()
    const nextErrors: { username?: string; reason?: string; pin?: string } = {}
    if (requireReason && cleanReason.length === 0) {
      nextErrors.reason = t('pos.supervisor.reasonRequired')
    }
    if (!self) {
      if (!username.trim()) nextErrors.username = t('pos.login.usernameRequired')
      if (pin.length !== PIN_LENGTH) nextErrors.pin = t('pos.supervisor.pinLength')
    }
    if (nextErrors.username || nextErrors.reason || nextErrors.pin) {
      setErrors(nextErrors)
      return
    }
    setErrors({})

    if (self) {
      setSubmitting(true)
      try {
        await onApproved({ approverId: self.userId, displayName: self.displayName, reason: cleanReason })
        onOpenChange(false)
      } finally {
        setSubmitting(false)
      }
      return
    }

    const approver = findStaffByUsername(candidates, username)
    if (!approver) {
      setErrorMsg(t('pos.login.wrongCredentials'))
      setPin('')
      return
    }

    setSubmitting(true)
    try {
      const res = await requestSupervisorApproval(db, {
        outletId,
        deviceId,
        registerId,
        requesterId,
        approverId: approver.userId,
        pin,
        permission,
        requestedPct,
        trustedNowMs,
        maxSeenMs,
      })

      if (!res.approved) {
        if (res.reason === 'MISSING_PERMISSION') {
          setErrorMsg(t('pos.supervisor.missingPermission'))
        } else if (res.reason === 'DISCOUNT_LIMIT_EXCEEDED') {
          setErrorMsg(t('pos.supervisor.limitExceeded'))
        } else if (res.verifyResult?.reason === 'LOCKED' && res.verifyResult.locked) {
          setErrorMsg(
            'needsReset' in res.verifyResult.locked
              ? t('pos.login.needsReset')
              : t('pos.login.pinLocked', { menit: res.verifyResult.locked.minutes }),
          )
        } else {
          setErrorMsg(t('pos.login.wrongCredentials'))
        }
        setPin('')
        return
      }

      await onApproved({ approverId: res.approverId, displayName: res.displayName, reason: cleanReason })
      onOpenChange(false)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={title ?? (self ? t('pos.supervisor.selfTitle') : t('pos.supervisor.title'))}
      size="sm"
      overlayClassName="z-pin"
      contentClassName="z-pin"
      footer={
        <>
          <Button variant="secondary" size="md" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          {eligible.length > 0 ? (
            <Button
              type="submit"
              form={`${formId}-form`}
              variant={warningNotice ? 'danger' : 'primary'}
              size="md"
              loading={submitting}
            >
              {confirmLabel ?? t('common.confirm')}
            </Button>
          ) : null}
        </>
      }
    >
      <form id={`${formId}-form`} onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
        {warningNotice ? (
          <div className="flex items-start gap-2 rounded-control border border-warning-solid bg-warning-soft p-3 text-body-sm text-warning-ink">
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{warningNotice}</span>
          </div>
        ) : null}

        {errorMsg ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-control border border-danger-solid bg-danger-soft p-3 text-body-sm text-danger-ink"
          >
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        ) : null}

        {eligible.length === 0 ? (
          <p className="text-body-sm text-ink-soft">{t('pos.supervisor.noEligible')}</p>
        ) : (
          <>
            {!self ? (
              <Field
                label={t('pos.supervisor.approverLabel')}
                htmlFor={`${formId}-username`}
                error={errors.username}
              >
                <Input
                  id={`${formId}-username`}
                  type="text"
                  autoComplete="off"
                  autoCapitalize="none"
                  maxLength={20}
                  value={username}
                  invalid={Boolean(errors.username)}
                  onChange={(e) => {
                    setUsername(e.target.value.toLowerCase())
                    setErrors((prev) => (prev.username ? { ...prev, username: undefined } : prev))
                    setErrorMsg(null)
                  }}
                />
              </Field>
            ) : null}

            {extraFields}

            {requireReason ? (
              <Field
                label={t('pos.supervisor.reasonLabel')}
                htmlFor={`${formId}-reason`}
                error={errors.reason}
              >
                <Input
                  id={`${formId}-reason`}
                  type="text"
                  autoComplete="off"
                  value={reason}
                  invalid={Boolean(errors.reason)}
                  onChange={(e) => {
                    setReason(e.target.value)
                    setErrors((prev) => (prev.reason ? { ...prev, reason: undefined } : prev))
                  }}
                  placeholder={t('pos.supervisor.reasonPlaceholder')}
                />
              </Field>
            ) : null}

            {!self ? (
              <Field
                label={t('pos.supervisor.pinLabel')}
                htmlFor={`${formId}-pin`}
                error={errors.pin}
              >
                <Input
                  id={`${formId}-pin`}
                  kind="pin"
                  maxLength={PIN_LENGTH}
                  value={pin}
                  invalid={Boolean(errors.pin)}
                  onChange={(e) => {
                    setPin(e.target.value.replace(/\D/g, '').slice(0, PIN_LENGTH))
                    setErrors((prev) => (prev.pin ? { ...prev, pin: undefined } : prev))
                  }}
                />
              </Field>
            ) : null}
          </>
        )}
      </form>
    </Dialog>
  )
}
