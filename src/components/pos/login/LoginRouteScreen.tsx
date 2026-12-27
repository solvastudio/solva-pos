import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PosShell } from '~/components/layout/PosShell'
import { PinEntry } from '~/components/pos/login/PinEntry'
import { useLoginState } from '~/components/pos/login/use-login-state'
import { Button } from '~/components/ui/Button'
import { Card } from '~/components/ui/Card'
import { Field } from '~/components/ui/Field'
import { Lock, LockKeyhole } from '~/components/ui/icons'
import { Input } from '~/components/ui/Input'
import { usePhoneLayout } from '~/hooks/use-layout'
import { getTenantStorage } from '~/pos/locks/tenant-storage'
import { useInstallPrompt } from '~/pwa/install-prompt'
import { useTenantNavigate } from '~/hooks/use-tenant-navigate'
import { APP_VERSION } from '~/lib/app-version'
import { PIN_LENGTH } from '~/modules/identity/shared'
import type { BootResult } from '~/pos/boot/boot'
import { getMeta, setMeta } from '~/pos/data/meta.repo'
import {
  computeEffectiveClock,
  evaluateStaffLock,
  findStaffByUsername,
  pinFailureMessage,
} from '~/pos/session/login-view'
import { startSession } from '~/pos/session/session'
import { logLoadFailure } from '~/pos/state/load-failure'
import { kickActiveSync } from '~/pos/sync'

export function LoginRouteScreen({
  tenant,
  bootResult,
}: {
  tenant: string
  bootResult: BootResult
}) {
  const { t } = useTranslation()
  const navigate = useTenantNavigate()
  const usernameFieldId = useId()
  const phone = usePhoneLayout()
  const { canInstall, install } = useInstallPrompt()
  const installStorage =
    bootResult.kind === 'READY' ? getTenantStorage(bootResult.tenantId, 'local') : null
  const [installDismissed, setInstallDismissed] = useState(
    () => installStorage?.get('install_dismissed') === '1',
  )

  const {
    staff,
    lockStates,
    epochByUser,
    clockMeta,
    registerLabel,
    idleLockStaffId,
    openShiftOwner,
    loaded,
    reload: loadLoginState,
    clearIdleLock,
  } = useLoginState(bootResult)

  const [usernameInput, setUsernameInput] = useState('')
  const [usernameError, setUsernameError] = useState<string | null>(null)
  const [pin, setPin] = useState('')
  // Mirrors `pin` so two quick key presses never read a stale value.
  const pinRef = useRef('')
  const updatePin = useCallback((next: string) => {
    pinRef.current = next
    setPin(next)
  }, [])
  const [statusError, setStatusError] = useState<string | null>(null)
  const [verifying, setVerifying] = useState(false)
  const [minuteTick, setMinuteTick] = useState(0)

  const tenantName =
    bootResult.kind === 'READY' && bootResult.tenant?.name ? bootResult.tenant.name : tenant
  const appVersion = typeof APP_VERSION === 'string' ? APP_VERSION : 'dev'

  useEffect(() => {
    const id = setInterval(() => {
      setMinuteTick((n) => n + 1)
    }, 60_000)
    return () => {
      clearInterval(id)
    }
  }, [])

  const isLockedScreen = idleLockStaffId !== null
  const selectedStaff = useMemo(
    () =>
      idleLockStaffId
        ? (staff.find((s) => s.userId === idleLockStaffId) ?? null)
        : findStaffByUsername(staff, usernameInput),
    [idleLockStaffId, staff, usernameInput],
  )
  const selectedUserId = selectedStaff?.userId ?? null

  const { trustedNowMs, maxSeenMs } = useMemo(
    () => computeEffectiveClock(clockMeta, Date.now()),
    // `minuteTick` and `statusError` are not read inside: they only force a fresh `Date.now()` reading.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [clockMeta, minuteTick, statusError],
  )

  const selectedLockEval = useMemo(() => {
    if (bootResult.kind !== 'READY' || !selectedUserId) {
      return { locked: false, minutesLeft: 0, needsReset: false }
    }
    return evaluateStaffLock({
      userId: selectedUserId,
      deviceId: bootResult.device.device_id,
      lockStates,
      epochByUser,
      trustedNowMs,
      maxSeenMs,
    })
  }, [bootResult, epochByUser, lockStates, maxSeenMs, selectedUserId, trustedNowMs])

  const lockBannerMessage = useMemo(() => {
    if (!selectedLockEval.locked) return null
    return selectedLockEval.needsReset
      ? t('pos.login.needsReset')
      : t('pos.login.pinLocked', { menit: selectedLockEval.minutesLeft })
  }, [selectedLockEval, t])

  const handleSubmitPin = useCallback(
    async (enteredPin: string) => {
      if (bootResult.kind !== 'READY' || !selectedUserId || enteredPin.length !== PIN_LENGTH || verifying) return
      setVerifying(true)
      setStatusError(null)

      try {
        const { db, device } = bootResult
        const clock = await getMeta(db, 'clock')
        const { trustedNowMs: nowMs, maxSeenMs: maxMs } = computeEffectiveClock(clock ?? null, Date.now())

        const { verifyStaffPin } = await import('~/pos/session/pin-verify')
        const res = await verifyStaffPin(db, {
          userId: selectedUserId,
          pin: enteredPin,
          deviceId: device.device_id,
          registerId: device.register_id,
          trustedNowMs: nowMs,
          maxSeenMs: maxMs,
        })

        await loadLoginState()

        if (res.ok) {
          await startSession(db, res.staffId, device.outlet_id)
          await setMeta(db, 'idle_lock', {
            locked: false,
            locked_staff_id: null,
            locked_at: null,
          })
          if (device.register_type === 'WAITER') {
            void navigate({ to: '/$tenant/pos/tables', replace: true })
            return
          }
          const { getOpenShiftForRegister } = await import('~/pos/data/shift.repo')
          const existingShift = await getOpenShiftForRegister(db, device.register_id)
          if (!existingShift) {
            void navigate({ to: '/$tenant/pos/shift/open', replace: true, state: { freshSession: true } })
          } else if (existingShift.opened_by === res.staffId) {
            void navigate({ to: '/$tenant/pos/sell', replace: true })
          } else {
            void navigate({ to: '/$tenant/pos/shift', replace: true })
          }
          return
        }

        // The sign-in form never says which half was wrong, nor how many tries are left (BR-AUT-003).
        if (!isLockedScreen && (res.reason === 'WRONG_PIN' || res.reason === 'NO_CREDENTIAL')) {
          setStatusError(t('pos.login.wrongCredentials'))
          return
        }

        const failure = pinFailureMessage(res)
        setStatusError(String(t(failure.key as never, (failure.params ?? {}) as never)))
      } catch (error) {
        setStatusError(t('pos.login.cryptoFailed', { ref: logLoadFailure(error) }))
      } finally {
        updatePin('')
        setVerifying(false)
      }
    },
    [bootResult, isLockedScreen, loadLoginState, navigate, selectedUserId, t, updatePin, verifying],
  )

  const handleDigit = useCallback(
    (d: string) => {
      if (verifying || selectedLockEval.locked) return
      if (pinRef.current.length >= PIN_LENGTH) return
      setStatusError(null)
      const next = pinRef.current + d
      updatePin(next)
      if (next.length === PIN_LENGTH) {
        if (!isLockedScreen && !usernameInput.trim()) {
          setUsernameError(t('pos.login.usernameRequired'))
          updatePin('')
          return
        }
        if (!selectedStaff) {
          setStatusError(t('pos.login.wrongCredentials'))
          updatePin('')
          return
        }
        void handleSubmitPin(next)
      }
    },
    [handleSubmitPin, isLockedScreen, selectedLockEval.locked, selectedStaff, t, updatePin, usernameInput, verifying],
  )

  const handleBackspace = useCallback(() => {
    if (verifying || selectedLockEval.locked) return
    updatePin(pinRef.current.slice(0, -1))
  }, [selectedLockEval.locked, updatePin, verifying])

  function handleLocaleChange(nextLocale: 'id-ID' | 'en-US') {
    if (bootResult.kind === 'READY') {
      void setMeta(bootResult.db, 'locale', nextLocale)
    }
  }

  /** Leaves the locked staff's drafts alone and shows the sign-in form for someone else (BR-AUT-015). */
  async function handleOtherUser() {
    if (bootResult.kind !== 'READY') return
    await setMeta(bootResult.db, 'idle_lock', { locked: false, locked_staff_id: null, locked_at: null })
    updatePin('')
    setStatusError(null)
    setUsernameInput('')
    setUsernameError(null)
    clearIdleLock()
  }

  const leaseDaysLeft =
    bootResult.kind === 'READY' && bootResult.state.kind === 'LEASE_WARNING'
      ? Math.max(1, Math.ceil(bootResult.state.hoursLeft / 24))
      : null

  const activeError = lockBannerMessage ?? statusError

  return (
    <PosShell
      tenantName={tenantName}
      tenantSlug={tenant}
      registerName={registerLabel}
      onSyncNow={() => kickActiveSync('manual')}
      onLocaleChange={handleLocaleChange}
    >
      {leaseDaysLeft !== null ? (
        <div
          role="status"
          className="flex items-center gap-2 border-b border-line bg-warning-soft px-4 py-2 text-caption font-medium text-warning-ink"
        >
          <LockKeyhole className="size-4 shrink-0" aria-hidden="true" />
          <span>{t('pos.login.leaseWarning', { days: leaseDaysLeft })}</span>
        </div>
      ) : null}

      <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col justify-center px-4 py-6">
        {canInstall && installStorage && !installDismissed ? (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-surface px-4 py-3">
            <p className="min-w-0 flex-1 text-body text-ink">{t('pos.install.body')}</p>
            <Button type="button" variant="primary" size="md" onClick={() => void install()}>
              {t('pos.install.action')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="md"
              onClick={() => {
                installStorage.set('install_dismissed', '1')
                setInstallDismissed(true)
              }}
            >
              {t('pos.install.dismiss')}
            </Button>
          </div>
        ) : null}
        <Card className="p-5 md:p-7">
          {isLockedScreen ? (
            <div className="mx-auto flex max-w-md flex-col items-center gap-5 text-center">
              <div className="flex size-12 items-center justify-center rounded-full bg-surface-subtle text-ink">
                <Lock className="size-6" aria-hidden="true" />
              </div>
              <div>
                <h1 className="text-h2 font-semibold text-ink">{t('pos.lock.title')}</h1>
                <p className="mt-1 text-body-sm text-ink-soft">
                  {t('pos.lock.subtitle', {
                    name: selectedStaff?.displayName ?? '',
                    tenant: tenantName,
                  })}
                </p>
                {openShiftOwner && openShiftOwner.userId !== idleLockStaffId ? (
                  <p className="mt-1 text-body-sm text-ink-soft">
                    {t('pos.lock.shiftOwner', { name: openShiftOwner.name })}
                  </p>
                ) : null}
              </div>

              <PinEntry
                pinLength={pin.length}
                error={activeError}
                disabled={verifying || selectedLockEval.locked}
                onDigit={handleDigit}
                onBackspace={handleBackspace}
              />

              {bootResult.kind === 'READY' ? (
                <Button variant="ghost" size="md" onClick={() => void handleOtherUser()}>
                  {t('pos.lock.otherUser')}
                </Button>
              ) : null}
            </div>
          ) : (
            <div className="mx-auto flex max-w-md flex-col items-center gap-5">
              <div className="text-center">
                <h1 className="text-h2 font-semibold text-ink">{t('pos.login.title')}</h1>
                <p className="mt-1 text-body-sm text-ink-soft">{t('pos.login.subtitle')}</p>
              </div>

              {loaded && staff.length === 0 ? (
                <p role="status" className="text-center text-body-sm font-medium text-warning-ink">
                  {t('pos.login.noStaff')}
                </p>
              ) : null}

              <div className="w-full">
                <Field
                  label={t('pos.login.usernameLabel')}
                  htmlFor={usernameFieldId}
                  error={usernameError ?? undefined}
                >
                  <Input
                    id={usernameFieldId}
                    autoFocus={!phone}
                    autoComplete="off"
                    autoCapitalize="none"
                    maxLength={20}
                    value={usernameInput}
                    invalid={Boolean(usernameError)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        e.currentTarget.blur()
                      }
                    }}
                    onChange={(e) => {
                      setUsernameInput(e.target.value.toLowerCase())
                      updatePin('')
                      setUsernameError(null)
                      setStatusError(null)
                    }}
                  />
                </Field>
              </div>

              <PinEntry
                pinLength={pin.length}
                error={activeError}
                disabled={verifying || selectedLockEval.locked}
                onDigit={handleDigit}
                onBackspace={handleBackspace}
              />
            </div>
          )}

          <footer className="mt-6 border-t border-line pt-4 text-center text-caption text-ink-muted">
            {t('pos.login.appVersion', { version: appVersion })}
          </footer>
        </Card>
      </div>
    </PosShell>
  )
}
