import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PosWorkspaceShell } from '~/components/pos/shell/PosWorkspaceShell'
import { usePosShellActions } from '~/components/pos/shell/use-pos-shell-actions'
import { OpenShiftForm } from '~/components/pos/shift/OpenShiftForm'
import { PreviousShifts } from '~/components/pos/shift/PreviousShifts'
import { Button } from '~/components/ui/Button'
import { Dialog } from '~/components/ui/Dialog'
import { useToast } from '~/components/ui/Toast'
import type { BootResult } from '~/pos/boot/boot'
import { getOutlet, listRegisters } from '~/pos/data/master.repo'
import { kickActivePrintQueue } from '~/pos/printing/runtime'
import { printShiftOpening } from '~/pos/usecases/print/print-shift-recap'
import { openShift } from '~/pos/usecases/shift/open-shift'
import { reportLoadFailure } from '~/pos/state/load-failure'

export interface OpenShiftScreenProps {
  tenant: string
  bootResult: BootResult
}

export function OpenShiftScreen({ tenant, bootResult }: OpenShiftScreenProps) {
  const { t } = useTranslation()
  const { show: showToast } = useToast()
  const shell = usePosShellActions(tenant, bootResult)

  const [outletName, setOutletName] = useState('')
  const [registerName, setRegisterName] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [openedShiftId, setOpenedShiftId] = useState<string | null>(null)

  const mandatoryUpdateBlocked =
    bootResult.kind === 'READY' && bootResult.state.kind === 'UPDATE_REQUIRED'

  useEffect(() => {
    if (bootResult.kind !== 'READY') return
    const { db, device } = bootResult
    let cancelled = false
    void Promise.all([
      getOutlet(db, device.outlet_id),
      listRegisters(db, device.outlet_id),
    ]).then(([outlet, regs]) => {
      if (cancelled) return
      if (outlet) setOutletName(outlet.name)
      const reg = regs.find((r) => r.id === device.register_id)
      if (reg) setRegisterName(reg.name || reg.code)
    })
      .catch((err: unknown) => {
        if (!cancelled) reportLoadFailure(err)
      })
    return () => {
      cancelled = true
    }
  }, [bootResult])

  async function handleOpenShift(openingCash: number) {
    if (!shell.db || !shell.sessionStaff) return
    setSubmitting(true)
    setErrorMessage(null)
    try {
      const res = await openShift(shell.db, {
        openingCash,
        staffId: shell.sessionStaff.staffId,
      })
      if (res.ok) {
        setOpenedShiftId(res.shift.id)
        return
      }
      if (res.reason === 'SHIFT_ALREADY_OPEN') {
        void shell.navigate({ to: '/$tenant/pos/sell' })
        return
      }
      if (res.reason === 'UPDATE_REQUIRED') {
        setErrorMessage(t('banner.updateRequired'))
      } else if (res.reason === 'INVALID_AMOUNT') {
        setErrorMessage(t('pos.shift.invalidAmount'))
      } else {
        setErrorMessage(t('pos.shift.genericError'))
      }
    } finally {
      setSubmitting(false)
    }
  }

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
      <OpenShiftForm
        staffName={shell.staffName}
        outletName={outletName || shell.tenantName}
        registerName={registerName || t('pos.shell.registerFallback')}
        mandatoryUpdateBlocked={mandatoryUpdateBlocked}
        submitting={submitting}
        errorMessage={errorMessage}
        onSubmit={handleOpenShift}
      />

      {/* The Shift menu leads here while no shift is open, so past recaps are reprinted from here too. */}
      <div className="mx-auto w-full max-w-md px-4 pb-4 empty:hidden">
        <PreviousShifts shell={shell} />
      </div>

      <Dialog
        open={Boolean(openedShiftId)}
        onOpenChange={(open) => {
          if (!open) {
            setOpenedShiftId(null)
            void shell.navigate({ to: '/$tenant/pos/sell' })
          }
        }}
        title={t('pos.shift.printOpeningAsk')}
        size="sm"
        footer={
          <>
            <Button
              variant="secondary"
              size="md"
              onClick={() => {
                setOpenedShiftId(null)
                void shell.navigate({ to: '/$tenant/pos/sell' })
              }}
            >
              {t('pos.shift.skipPrint')}
            </Button>
            <Button
              variant="primary"
              size="md"
              onClick={() => {
                const shiftId = openedShiftId
                setOpenedShiftId(null)
                if (shell.db && shiftId) {
                  void printShiftOpening(shell.db, shiftId)
                    .then(() => {
                      void kickActivePrintQueue()
                    })
                    .catch(() => {
                      showToast({ tone: 'danger', message: t('pos.closeShift.printRecapFailed') })
                    })
                    .finally(() => {
                      void shell.navigate({ to: '/$tenant/pos/sell' })
                    })
                } else {
                  void shell.navigate({ to: '/$tenant/pos/sell' })
                }
              }}
            >
              {t('pos.shift.print')}
            </Button>
          </>
        }
      >
        {null}
      </Dialog>
    </PosWorkspaceShell>
  )
}
