import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useGoBack } from '~/hooks/use-return-to'
import { useLang } from '~/hooks/use-lang'
import { reportActionError } from '~/components/pos/report-action-error'
import { LeaveGuard } from '~/components/pos/LeaveGuard'
import { usePosShellActions } from '~/components/pos/shell/use-pos-shell-actions'
import { Button } from '~/components/ui/Button'
import { Card } from '~/components/ui/Card'
import { Chip } from '~/components/ui/Chip'
import { Dialog } from '~/components/ui/Dialog'
import { EmptyState } from '~/components/ui/EmptyState'
import { Field } from '~/components/ui/Field'
import { Input } from '~/components/ui/Input'
import { MoneyInput } from '~/components/ui/MoneyInput'
import { useToast } from '~/components/ui/Toast'
import { Check, CircleAlert, Clock } from '~/components/ui/icons'
import { formatMoney, toMoney } from '~/lib/kernel'
import { reportLoadFailure } from '~/pos/state/load-failure'
import type { BootResult } from '~/pos/boot/boot'
import { listLocalBills } from '~/pos/data/bill.repo'
import { getOutboxQueueSummary } from '~/pos/data/outbox.repo'
import { kickActivePrintQueue } from '~/pos/printing/runtime'
import { can } from '~/pos/session/permissions'
import { printShiftRecap } from '~/pos/usecases/print/print-shift-recap'
import { closeShift, type CloseShiftResult } from '~/pos/usecases/shift/close-shift'
import { DenominationHelper } from './DenominationHelper'

export interface CloseShiftScreenProps {
  tenant: string
  bootResult: BootResult
}

export function CloseShiftScreen({ tenant, bootResult }: CloseShiftScreenProps) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const { show: showToast } = useToast()
  const shell = usePosShellActions(tenant, bootResult)
  const goBack = useGoBack(tenant)

  const [countedCash, setCountedCash] = useState<number | null>(null)
  const [countedError, setCountedError] = useState<string | null>(null)
  const [closeNote, setCloseNote] = useState('')
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [printAskOpen, setPrintAskOpen] = useState(false)
  const [openBillsCount, setOpenBillsCount] = useState(0)
  const [unsentCount, setUnsentCount] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [closedResult, setClosedResult] = useState<CloseShiftResult | null>(null)

  useEffect(() => {
    if (!shell.db || !shell.device || !shell.openShift) return
    const db = shell.db
    const registerId = shell.device.register_id
    let cancelled = false
    void Promise.all([listLocalBills(db), getOutboxQueueSummary(db)])
      .then(([bills, summary]) => {
        if (cancelled) return
        setOpenBillsCount(bills.filter((b) => b.status === 'OPEN' && b.lease_register_id === registerId).length)
        setUnsentCount(summary.pending)
      })
      .catch((err: unknown) => {
        if (!cancelled) reportLoadFailure(err)
      })
    return () => {
      cancelled = true
    }
  }, [shell.db, shell.device, shell.openShift])

  async function handleConfirmClose() {
    if (!shell.db || !shell.sessionStaff || countedCash === null || countedCash < 0) return
    setSubmitting(true)
    setErrorMsg(null)
    try {
      const res = await closeShift(shell.db, {
        countedCash,
        staffId: shell.sessionStaff.staffId,
        closeNote: closeNote.trim() || null,
        canCloseOthers: can('unlockOverride'),
      })
      setConfirmOpen(false)
      setClosedResult(res)
      setPrintAskOpen(true)
    } catch (err) {
      setConfirmOpen(false)
      setErrorMsg(t(reportActionError(err, 'pos.closeShift.errorGeneric')))
    } finally {
      setSubmitting(false)
    }
  }

  async function handlePrintRecap(shiftId: string) {
    if (!shell.db) return
    try {
      await printShiftRecap(shell.db, shiftId)
    } catch {
      showToast({ tone: 'danger', message: t('pos.closeShift.printRecapFailed') })
      return
    }
    void kickActivePrintQueue()
    showToast({ tone: 'info', message: t('pos.closeShift.printRecapQueued') })
  }

  return (
    <>
      <div className="mx-auto flex w-full max-w-xl flex-col gap-4 p-4">
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="md"
            className="wide:hidden"
            onClick={() => goBack('/pos/shift')}
          >
            {t('common.back')}
          </Button>
          <h1 className="text-h2 font-semibold text-ink">{t('pos.closeShift.closeActionTitle')}</h1>
        </div>

        {closedResult ? (
          <Card className="flex flex-col gap-4 p-6">
            <div className="flex items-center gap-3">
              <div className="flex size-12 items-center justify-center rounded-full bg-success-soft text-success-ink">
                <Check className="size-6" />
              </div>
              <p className="text-body font-medium text-ink">{t('pos.closeShift.lockedBanner')}</p>
            </div>

            <div className="flex flex-col gap-2 rounded-card border border-line bg-surface-sunken p-4 text-body">
              <div className="flex justify-between">
                <span className="text-ink-soft">{t('pos.closeShift.expectedCashLabel')}</span>
                <span className="font-mono font-semibold text-ink">
                  {formatMoney(closedResult.expectedCash, locale)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-ink-soft">{t('pos.closeShift.countedCashLabel')}</span>
                <span className="font-mono font-semibold text-ink">
                  {formatMoney(toMoney(closedResult.shift.counted_cash ?? 0), locale)}
                </span>
              </div>
              <div className="flex items-center justify-between border-t border-line pt-2">
                <span className="font-semibold text-ink">{t('pos.closeShift.varianceLabel')}</span>
                <div className="flex items-center gap-2">
                  <Chip
                    status={closedResult.variance === 0 ? 'synced' : 'needs_attention'}
                    label={
                      closedResult.variance === 0
                        ? t('pos.closeShift.varianceMatch')
                        : closedResult.variance > 0
                          ? t('pos.closeShift.varianceOver')
                          : t('pos.closeShift.varianceShort')
                    }
                  />
                  <span className="font-mono text-h3 font-semibold text-ink">
                    {formatMoney(closedResult.variance, locale)}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-2 text-body">
              <h2 className="text-h3 font-semibold text-ink">{t('pos.closeShift.nonCashHeading')}</h2>
              {closedResult.recap.methods.filter((m) => m.kind === 'NON_CASH').length === 0 ? (
                <p className="text-ink-soft">{t('pos.closeShift.noNonCash')}</p>
              ) : (
                closedResult.recap.methods
                  .filter((m) => m.kind === 'NON_CASH')
                  .map((m) => (
                    <div key={m.methodCode} className="flex justify-between">
                      <span className="text-ink-soft">{m.methodName}</span>
                      <span className="font-mono text-ink">{formatMoney(m.totalApplied, locale)}</span>
                    </div>
                  ))
              )}
            </div>

            <div className="flex flex-wrap gap-3">
              <Button
                type="button"
                variant="secondary"
                size="lg"
                className="flex-1"
                onClick={() => void handlePrintRecap(closedResult.shift.id)}
              >
                {t('pos.closeShift.printRecapButton')}
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="lg"
                className="flex-1"
                onClick={() => void shell.navigate({ to: '/$tenant/pos/history' })}
              >
                {t('pos.closeShift.historyButton')}
              </Button>
              <Button
                type="button"
                variant="primary"
                size="lg"
                className="flex-1"
                onClick={() => void shell.navigate({ to: '/$tenant/pos/shift/open' })}
              >
                {t('pos.closeShift.openNextShiftButton')}
              </Button>
            </div>
          </Card>
        ) : shell.shiftLoading ? null : !shell.openShift ? (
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
          <Card className="flex flex-col gap-4 p-5">
            <p className="text-body text-ink-soft">{t('pos.closeShift.blindHint')}</p>

            {openBillsCount > 0 || unsentCount > 0 ? (
              <div className="flex flex-col gap-1 rounded-control border border-warning-solid bg-warning-soft p-3 text-body-sm text-warning-ink">
                {openBillsCount > 0 ? (
                  <div className="flex items-start gap-2">
                    <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    <span>{t('pos.closeShift.openBills', { count: openBillsCount })}</span>
                  </div>
                ) : null}
                {unsentCount > 0 ? (
                  <div className="flex items-start gap-2">
                    <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    <span>{t('pos.closeShift.unsent', { count: unsentCount })}</span>
                  </div>
                ) : null}
              </div>
            ) : null}

            <Field
              label={t('pos.closeShift.countedInputLabel')}
              htmlFor="counted-cash-input"
              error={countedError ?? undefined}
            >
              <MoneyInput
                id="counted-cash-input"
                value={countedCash}
                error={Boolean(countedError)}
                onChange={(val) => {
                  setCountedCash(val)
                  if (val !== null) setCountedError(null)
                }}
                disabled={submitting}
                ariaLabel={t('pos.closeShift.countedInputLabel')}
              />
            </Field>

            <DenominationHelper
              onTotal={(total) => {
                setCountedCash(total)
                setCountedError(null)
              }}
            />

            <div className="flex flex-col gap-1">
              <label className="text-label font-medium text-ink" htmlFor="close-note-input">
                {t('pos.closeShift.noteLabel')}
              </label>
              <Input
                id="close-note-input"
                value={closeNote}
                onChange={(e) => setCloseNote(e.target.value)}
                disabled={submitting}
                placeholder={t('pos.closeShift.notePlaceholder')}
              />
            </div>

            {errorMsg ? <p className="text-body text-danger-ink">{errorMsg}</p> : null}

            <Button
              type="button"
              variant="primary"
              size="xl"
              fullWidth
              disabled={submitting}
              onClick={() => {
                if (countedCash === null || countedCash < 0) {
                  setCountedError(t('pos.closeShift.countedRequired'))
                  document.getElementById('counted-cash-input')?.focus()
                  return
                }
                setConfirmOpen(true)
              }}
            >
              {t('pos.closeShift.submitButton')}
            </Button>
          </Card>
        )}
      </div>

      <Dialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t('pos.closeShift.confirmTitle', {
          amount: countedCash !== null ? formatMoney(toMoney(countedCash), locale) : '',
        })}
        description={t('pos.closeShift.confirmDesc')}
        footer={
          <div className="flex w-full justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              size="md"
              disabled={submitting}
              onClick={() => setConfirmOpen(false)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              type="button"
              variant="primary"
              size="md"
              loading={submitting}
              onClick={() => void handleConfirmClose()}
            >
              {t('pos.closeShift.confirmSubmit')}
            </Button>
          </div>
        }
      >
        {null}
      </Dialog>
      <Dialog
        open={printAskOpen && Boolean(closedResult)}
        onOpenChange={setPrintAskOpen}
        title={t('pos.shift.printRecapAsk')}
        size="sm"
        footer={
          <>
            <Button variant="secondary" size="md" onClick={() => setPrintAskOpen(false)}>
              {t('pos.shift.skipPrint')}
            </Button>
            <Button
              variant="primary"
              size="md"
              onClick={() => {
                setPrintAskOpen(false)
                if (closedResult) void handlePrintRecap(closedResult.shift.id)
              }}
            >
              {t('pos.shift.print')}
            </Button>
          </>
        }
      >
        {null}
      </Dialog>
      <LeaveGuard
        when={!closedResult && (countedCash !== null || closeNote.trim() !== '')}
        body={t('pos.leave.bodyCloseShift')}
      />
    </>
  )
}
