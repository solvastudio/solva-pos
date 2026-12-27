import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLang } from '~/hooks/use-lang'
import { PosWorkspaceShell } from '~/components/pos/shell/PosWorkspaceShell'
import { usePosShellActions } from '~/components/pos/shell/use-pos-shell-actions'
import { Button } from '~/components/ui/Button'
import { Card } from '~/components/ui/Card'
import { EmptyState } from '~/components/ui/EmptyState'
import { Clock } from '~/components/ui/icons'
import { formatMoney, toMoney } from '~/lib/kernel'
import type { BootResult } from '~/pos/boot/boot'
import { listCashMovementsForShift } from '~/pos/data/cash-movement.repo'
import { listCreditNoteRefundsForShift } from '~/pos/data/credit-note.repo'
import { listSalePaymentsForShift, listSalesForShift } from '~/pos/data/sale.repo'
import { computeLocalShiftRecap, type LocalShiftRecap } from '~/pos/domain/local-shift-recap'
import { isOthersShift } from '~/pos/domain/shift-access'
import { getMeta } from '~/pos/data/meta.repo'
import { useToast } from '~/components/ui/Toast'
import { computeEffectiveClock } from '~/pos/session/login-view'
import { can } from '~/pos/session/permissions'
import { reportLoadFailure } from '~/pos/state/load-failure'
import { correctOpeningCash, CorrectOpeningCashError } from '~/pos/usecases/shift/correct-opening-cash'
import { SupervisorPinDialog } from '~/components/pos/SupervisorPinDialog'
import { CorrectOpeningDialog } from './CorrectOpeningDialog'
import { PreviousShifts } from './PreviousShifts'

export interface ShiftOverviewScreenProps {
  tenant: string
  bootResult: BootResult
}

export function ShiftOverviewScreen({ tenant, bootResult }: ShiftOverviewScreenProps) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const { show: showToast } = useToast()
  const shell = usePosShellActions(tenant, bootResult)
  const [recap, setRecap] = useState<LocalShiftRecap | null>(null)
  const [correctOpen, setCorrectOpen] = useState(false)
  const [pendingOpeningAmount, setPendingOpeningAmount] = useState<number | null>(null)
  const [clockVals, setClockVals] = useState<{ trustedNowMs: number; maxSeenMs: number }>({
    trustedNowMs: Date.now(),
    maxSeenMs: Date.now(),
  })
  const staffId = shell.sessionStaff?.staffId
  const isOwner = !isOthersShift(shell.openShift, staffId)
  const seesTotals = can('viewShiftVariance')
  const ownerName = shell.openShift ? (shell.staffMap.get(shell.openShift.opened_by) ?? '') : ''
  const canCorrectOpening =
    isOwner &&
    recap !== null &&
    recap.paidSaleCount + recap.voidSaleCount === 0 &&
    recap.cashInTotal === 0 &&
    recap.cashOutTotal === 0 &&
    recap.cashRefundsTotal === 0

  useEffect(() => {
    if (!shell.db || !shell.openShift) {
      setRecap(null)
      return
    }
    const shift = shell.openShift
    const db = shell.db
    let cancelled = false
    void Promise.all([
      listSalesForShift(db, shift.id),
      listSalePaymentsForShift(db, shift.id),
      listCashMovementsForShift(db, shift.id),
      listCreditNoteRefundsForShift(db, shift.id),
    ]).then(([sales, salePayments, cashMovements, creditNoteRefunds]) => {
      if (cancelled) return
      setRecap(computeLocalShiftRecap({ shift, sales, salePayments, cashMovements, creditNoteRefunds }))
    })
      .catch((err: unknown) => {
        if (!cancelled) reportLoadFailure(err)
      })
    return () => {
      cancelled = true
    }
  }, [shell.db, shell.openShift])

  return (
    <PosWorkspaceShell
      tenantName={shell.tenantName}
      tenantSlug={shell.cleanSlug}
      outletLabel={shell.outletLabel}
      staffName={shell.staffName}
      shiftOpen={Boolean(shell.openShift)}
      activeNav="shift"
      onSyncNow={shell.handleSyncNow}
      onLocaleChange={shell.handleLocaleChange}
      onLockScreen={() => void shell.handleLockScreen()}
      onSwitchStaff={shell.handleSwitchStaff}
    >
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 p-4">
        <h1 className="text-h2 font-semibold text-ink">{t('pos.closeShift.title')}</h1>

        {!shell.openShift ? (
          <EmptyState
            icon={<Clock className="size-12" />}
            title={t('pos.closeShift.noOpenShiftTitle')}
            description={t('pos.closeShift.noOpenShiftDesc')}
            action={
              <Button
                type="button"
                variant="primary"
                size="lg"
                onClick={() => void shell.navigate({ to: '/$tenant/pos/shift/open' })}
              >
                {t('pos.closeShift.openShiftButton')}
              </Button>
            }
          />
        ) : (
          <>
            <Card className="flex flex-col gap-2 p-4 text-body">
              <div className="flex justify-between">
                <span className="text-ink-soft">{t('pos.closeShift.ownerLabel')}</span>
                <span className="text-ink">{ownerName}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-ink-soft">{t('pos.closeShift.openedAtLabel')}</span>
                <span className="text-ink">
                  {new Date(shell.openShift.occurred_at).toLocaleString(locale, {
                    timeZone: shell.openShift.outlet_timezone || shell.outlet?.timezone,
                  })}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-ink-soft">{t('pos.closeShift.openingCashLabel')}</span>
                <span className="font-mono text-ink">
                  {formatMoney(toMoney(shell.openShift.opening_cash), locale)}
                </span>
              </div>
              {seesTotals && recap ? (
                <>
                  <div className="flex justify-between">
                    <span className="text-ink-soft">{t('pos.closeShift.cashSalesLabel')}</span>
                    <span className="font-mono text-ink">{formatMoney(recap.cashSalesTotal, locale)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-ink-soft">{t('pos.closeShift.cashInLabel')}</span>
                    <span className="font-mono text-ink">{formatMoney(recap.cashInTotal, locale)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-ink-soft">{t('pos.closeShift.cashOutLabel')}</span>
                    <span className="font-mono text-ink">{formatMoney(recap.cashOutTotal, locale)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-ink-soft">{t('pos.closeShift.cashRefundsLabel')}</span>
                    <span className="font-mono text-ink">{formatMoney(recap.cashRefundsTotal, locale)}</span>
                  </div>
                </>
              ) : null}
            </Card>

            {!isOwner ? (
              <p className="text-body-sm text-warning-ink">
                {t('pos.closeShift.othersShift', { name: ownerName })}
              </p>
            ) : null}

            {seesTotals && recap ? (
              <Card className="flex flex-col gap-2 p-4 text-body">
                <h2 className="text-h3 font-semibold text-ink">{t('pos.closeShift.nonCashHeading')}</h2>
                {recap.methods.filter((m) => m.kind === 'NON_CASH').length === 0 ? (
                  <p className="text-ink-soft">{t('pos.closeShift.noNonCash')}</p>
                ) : (
                  recap.methods
                    .filter((m) => m.kind === 'NON_CASH')
                    .map((m) => (
                      <div key={m.methodCode} className="flex justify-between">
                        <span className="text-ink-soft">{m.methodName}</span>
                        <span className="font-mono text-ink">{formatMoney(m.totalApplied, locale)}</span>
                      </div>
                    ))
                )}
              </Card>
            ) : null}

            <div className="flex flex-wrap gap-3">
              {canCorrectOpening ? (
                <Button type="button" variant="ghost" size="xl" onClick={() => setCorrectOpen(true)}>
                  {t('pos.shift.correctOpening')}
                </Button>
              ) : null}
              {isOwner ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="xl"
                  className="flex-1"
                  onClick={() => void shell.navigate({ to: '/$tenant/pos/cash' })}
                >
                  {t('pos.cash.title')}
                </Button>
              ) : null}
              {isOwner || can('unlockOverride') ? (
                <Button
                  type="button"
                  variant="primary"
                  size="xl"
                  className="flex-1"
                  onClick={() => void shell.navigate({ to: '/$tenant/pos/shift/close' })}
                >
                  {t('pos.closeShift.closeActionTitle')}
                </Button>
              ) : null}
            </div>
          </>
        )}

        <PreviousShifts shell={shell} />
      </div>

      {shell.openShift ? (
        <CorrectOpeningDialog
          open={correctOpen}
          onOpenChange={setCorrectOpen}
          currentAmount={shell.openShift.opening_cash}
          onNext={(amount) => {
            setCorrectOpen(false)
            setPendingOpeningAmount(amount)
            if (shell.db) {
              void getMeta(shell.db, 'clock').then((clock) => {
                setClockVals(computeEffectiveClock(clock ?? null, Date.now()))
              })
            }
          }}
        />
      ) : null}

      {shell.db && shell.device && shell.sessionStaff && pendingOpeningAmount !== null ? (
        <SupervisorPinDialog
          open
          onOpenChange={(open) => {
            if (!open) setPendingOpeningAmount(null)
          }}
          db={shell.db}
          outletId={shell.device.outlet_id}
          deviceId={shell.device.device_id}
          registerId={shell.device.register_id}
          requesterId={shell.sessionStaff.staffId}
          permission="shift.correct_opening"
          trustedNowMs={clockVals.trustedNowMs}
          maxSeenMs={clockVals.maxSeenMs}
          title={t('pos.shift.correctOpening')}
          onApproved={async ({ approverId, reason }) => {
            if (!shell.db || !shell.sessionStaff || pendingOpeningAmount === null) return
            try {
              await correctOpeningCash(shell.db, {
                openingCash: pendingOpeningAmount,
                staffId: shell.sessionStaff.staffId,
                approverId,
                reason,
              })
              showToast({ tone: 'success', message: t('pos.shift.correctSaved') })
            } catch (err) {
              if (err instanceof CorrectOpeningCashError && err.code === 'HAS_ACTIVITY') {
                showToast({ tone: 'danger', message: t('pos.shift.correctHasActivity') })
              } else {
                showToast({ tone: 'danger', message: t('pos.shift.correctFailed') })
              }
            } finally {
              setPendingOpeningAmount(null)
            }
          }}
        />
      ) : null}
    </PosWorkspaceShell>
  )
}
