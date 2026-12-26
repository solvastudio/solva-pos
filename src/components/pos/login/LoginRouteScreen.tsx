import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PosShell } from '~/components/layout/PosShell'
import { PinEntry } from '~/components/pos/login/PinEntry'
import { useLoginState } from '~/components/pos/login/use-login-state'
import { StaffPicker } from '~/components/pos/StaffPicker'
import { Button } from '~/components/ui/Button'
import { Card } from '~/components/ui/Card'
import { Lock, LockKeyhole } from '~/components/ui/icons'
import { useTenantNavigate } from '~/hooks/use-tenant-navigate'
import { APP_VERSION } from '~/lib/app-version'
import { PIN_LENGTH } from '~/modules/identity/shared'
import type { BootResult } from '~/pos/boot/boot'
import { getMeta, setMeta } from '~/pos/data/meta.repo'
import { computeEffectiveClock, evaluateStaffLock, pinFailureMessage } from '~/pos/session/login-view'
import { clearSession, startSession } from '~/pos/session/session'
import { logLoadFailure } from '~/pos/state/load-failure'
import { kickActiveSync } from '~/pos/sync'

const LazySupervisorPinDialog = lazy(() =>
  import('~/components/pos/SupervisorPinDialog').then((m) => ({
    default: m.SupervisorPinDialog,
  })),
)

export function LoginRouteScreen({
  tenant,
  bootResult,
}: {
  tenant: string
  bootResult: BootResult
}) {
  const { t } = useTranslation()
  const navigate = useTenantNavigate()

  const {
    staff,
    lockStates,
    epochByUser,
    clockMeta,
    registerLabel,
    idleLockStaffId,
    reload: loadLoginState,
    clearIdleLock,
  } = useLoginState(bootResult)
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null)
  const [pin, setPin] = useState('')
  // Mirrors `pin` so two quick key presses never read a stale value.
  const pinRef = useRef('')
  const updatePin = useCallback((next: string) => {
    pinRef.current = next
    setPin(next)
  }, [])
  const [statusError, setStatusError] = useState<string | null>(null)
  const [verifying, setVerifying] = useState(false)
  const [overrideOpen, setOverrideOpen] = useState(false)
  const [minuteTick, setMinuteTick] = useState(0)

  const tenantName =
    bootResult.kind === 'READY' && bootResult.tenant?.name ? bootResult.tenant.name : tenant
  const appVersion = typeof APP_VERSION === 'string' ? APP_VERSION : 'dev'

  // A screen that was locked while idle opens with that staff member selected.
  useEffect(() => {
    if (idleLockStaffId) setSelectedUserId(idleLockStaffId)
  }, [idleLockStaffId])

  useEffect(() => {
    const id = setInterval(() => {
      setMinuteTick((n) => n + 1)
    }, 60_000)
    return () => {
      clearInterval(id)
    }
  }, [])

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

  const lockedUserIds = useMemo(() => {
    const out = new Set<string>()
    if (bootResult.kind !== 'READY') return out
    for (const { userId } of staff) {
      // Only a member with a stored state can be locked.
      if (!lockStates.has(userId)) continue
      const deviceId = bootResult.device.device_id
      const lock = evaluateStaffLock({ userId, deviceId, lockStates, epochByUser, trustedNowMs, maxSeenMs })
      if (lock.locked) out.add(userId)
    }
    return out
  }, [bootResult, epochByUser, lockStates, maxSeenMs, staff, trustedNowMs])

  const selectedStaff = useMemo(
    () => staff.find((s) => s.userId === selectedUserId) ?? null,
    [selectedUserId, staff],
  )

  const lockBannerMessage = useMemo(() => {
    if (!selectedLockEval.locked) return null
    return selectedLockEval.needsReset
      ? t('pos.login.needsReset')
      : t('pos.login.pinLocked', { menit: selectedLockEval.minutesLeft })
  }, [selectedLockEval, t])

  const handleSubmitPin = useCallback(async (enteredPin: string) => {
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
          void navigate({ to: '/$tenant/pos/tables' })
          return
        }
        const { getOpenShiftForRegister } = await import('~/pos/data/shift.repo')
        const existingShift = await getOpenShiftForRegister(db, device.register_id)
        if (existingShift) {
          void navigate({ to: '/$tenant/pos/sell' })
        } else {
          void navigate({ to: '/$tenant/pos/shift/open' })
        }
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
  }, [bootResult, loadLoginState, navigate, selectedUserId, t, updatePin, verifying])

  const handleDigit = useCallback(
    (d: string) => {
      if (verifying || selectedLockEval.locked || !selectedUserId) return
      if (pinRef.current.length >= PIN_LENGTH) return
      setStatusError(null)
      const next = pinRef.current + d
      updatePin(next)
      if (next.length === PIN_LENGTH) void handleSubmitPin(next)
    },
    [handleSubmitPin, selectedLockEval.locked, selectedUserId, updatePin, verifying],
  )

  const handleBackspace = useCallback(() => {
    if (verifying || selectedLockEval.locked || !selectedUserId) return
    updatePin(pinRef.current.slice(0, -1))
  }, [selectedLockEval.locked, selectedUserId, updatePin, verifying])

  function handleLocaleChange(nextLocale: 'id-ID' | 'en-US') {
    if (bootResult.kind === 'READY') {
      void setMeta(bootResult.db, 'locale', nextLocale)
    }
  }

  async function handleUnlockOverrideConfirmed(res: { approverId: string; reason: string }) {
    if (bootResult.kind !== 'READY') return
    const { db, device } = bootResult
    const { discardOpenCartDrafts } = await import('~/pos/data/pin.repo')
    const { enqueueAudit } = await import('~/pos/usecases/audit/enqueue-audit')
    const discardedDrafts = await discardOpenCartDrafts(db)
    const clock = await getMeta(db, 'clock')
    const { trustedNowMs: nowMs } = computeEffectiveClock(clock ?? null, Date.now())
    const occurredAtIso = new Date(nowMs).toISOString()

    await enqueueAudit(db, {
      action: 'screen.unlock_override',
      entityType: 'device',
      entityId: device.device_id,
      registerId: device.register_id,
      actorUserId: idleLockStaffId ?? res.approverId,
      approverUserId: res.approverId,
      reasonText: res.reason,
      afterData: { discarded_draft_count: discardedDrafts },
      occurredAtIso,
    })

    await setMeta(db, 'idle_lock', {
      locked: false,
      locked_staff_id: null,
      locked_at: null,
    })
    clearSession()
    await startSession(db, res.approverId, device.outlet_id)
    clearIdleLock()
    void navigate({ to: '/$tenant/pos/shift/close' })
  }

  const leaseDaysLeft =
    bootResult.kind === 'READY' && bootResult.state.kind === 'LEASE_WARNING'
      ? Math.max(1, Math.ceil(bootResult.state.hoursLeft / 24))
      : null

  const activeError = lockBannerMessage ?? statusError
  const isLockedScreen = idleLockStaffId !== null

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
              </div>

              <PinEntry
                pinLength={pin.length}
                error={activeError}
                disabled={verifying || selectedLockEval.locked}
                // Digits typed on the override dialog's buttons must not reach the locked staff's PIN.
                keyboardEnabled={!overrideOpen}
                onDigit={handleDigit}
                onBackspace={handleBackspace}
              />

              {bootResult.kind === 'READY' ? (
                <Button variant="ghost" size="md" onClick={() => setOverrideOpen(true)}>
                  {t('pos.lock.overrideButton')}
                </Button>
              ) : null}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
              <div className={selectedUserId ? 'hidden md:block' : 'block'}>
                <h1 className="text-h2 font-semibold text-ink">{t('pos.login.title')}</h1>
                <p className="mt-1 mb-4 text-body-sm text-ink-soft">{t('pos.login.subtitle')}</p>
                <StaffPicker
                  staff={staff}
                  selectedUserId={selectedUserId}
                  lockedUserIds={lockedUserIds}
                  onSelect={(uid) => {
                    setSelectedUserId(uid)
                    updatePin('')
                    setStatusError(null)
                  }}
                />
              </div>

              <div className={selectedUserId ? 'flex flex-col items-center gap-5' : 'hidden md:flex md:flex-col md:items-center md:justify-center'}>
                {selectedStaff ? (
                  <>
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="text-body font-semibold text-ink">
                        {t('pos.login.selectedStaffLabel', { name: selectedStaff.displayName })}
                      </span>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="md:hidden"
                        onClick={() => {
                          setSelectedUserId(null)
                          updatePin('')
                          setStatusError(null)
                        }}
                      >
                        {t('pos.login.changeStaff')}
                      </Button>
                    </div>

                    <PinEntry
                      pinLength={pin.length}
                      error={activeError}
                      disabled={verifying || selectedLockEval.locked}
                      onDigit={handleDigit}
                      onBackspace={handleBackspace}
                    />
                  </>
                ) : (
                  <p className="text-body-sm text-ink-soft">{t('pos.login.selectStaff')}</p>
                )}
              </div>
            </div>
          )}

          <footer className="mt-6 border-t border-line pt-4 text-center text-caption text-ink-muted">
            {t('pos.login.appVersion', { version: appVersion })}
          </footer>
        </Card>
      </div>

      {bootResult.kind === 'READY' && isLockedScreen && overrideOpen ? (
        <Suspense fallback={null}>
          <LazySupervisorPinDialog
            open={overrideOpen}
            onOpenChange={setOverrideOpen}
            db={bootResult.db}
            outletId={bootResult.device.outlet_id}
            deviceId={bootResult.device.device_id}
            registerId={bootResult.device.register_id}
            requesterId={idleLockStaffId ?? ''}
            permission="screen.unlock_override"
            trustedNowMs={trustedNowMs}
            maxSeenMs={maxSeenMs}
            title={t('pos.lock.overrideTitle')}
            warningNotice={t('pos.lock.overrideWarning')}
            confirmLabel={t('pos.lock.overrideConfirmLabel')}
            onApproved={handleUnlockOverrideConfirmed}
          />
        </Suspense>
      ) : null}
    </PosShell>
  )
}
