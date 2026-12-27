import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, DataTable, Plus, TabletSmartphone, useToast } from '~/components/ui'
import { listOpenShiftsForAdminFn } from '~/functions/shift/force-close.fn'
import type { CreatePairingCodeResult, DeviceView } from '~/modules/identity/shared'
import { devicesQueryOptions, registersQueryOptions } from '~/queries/identity.queries'
import { useDeviceColumns } from './device-columns'
import { ForceCloseShiftDialog } from './ForceCloseShiftDialog'
import { PairDeviceDialog } from './PairDeviceDialog'
import { PairingDialog } from './PairingDialog'
import { RecoverRegisterWizard } from './RecoverRegisterWizard'
import { RevokeDeviceDialog } from './RevokeDeviceDialog'

export interface DevicesTabProps {
  tenantSlug: string
}

export function DevicesTab({ tenantSlug }: DevicesTabProps) {
  const { t } = useTranslation()
  const { data: devices = [], isLoading } = useQuery(devicesQueryOptions(tenantSlug))
  const { data: registers = [] } = useQuery(registersQueryOptions(tenantSlug))
  const { data: openShifts = [] } = useQuery({
    queryKey: ['admin', tenantSlug, 'open-shifts'],
    queryFn: () => listOpenShiftsForAdminFn(),
  })

  const [selectRegOpen, setSelectRegOpen] = useState(false)
  const [pairingResult, setPairingResult] = useState<CreatePairingCodeResult | null>(null)
  const [revokeTarget, setRevokeTarget] = useState<DeviceView | null>(null)
  const [recoverTarget, setRecoverTarget] = useState<DeviceView | null>(null)
  const [forceCloseShiftId, setForceCloseShiftId] = useState<string | null>(null)

  const toast = useToast()
  const forceCloseShift = openShifts.find((s) => s.id === forceCloseShiftId) ?? null
  // The terminal (or another admin) closed it while the dialog was open.
  const closedElsewhere = forceCloseShiftId !== null && forceCloseShift === null
  useEffect(() => {
    if (!closedElsewhere) return
    setForceCloseShiftId(null)
    toast.show({ tone: 'warning', message: t('admin.attention.forceClose.closedElsewhere') })
  }, [closedElsewhere, t, toast])

  const openShiftByRegister = useMemo(() => {
    const map = new Map<string, string>()
    for (const s of openShifts) {
      map.set(s.registerId, s.id)
    }
    return map
  }, [openShifts])

  const activeDeviceRegisters = useMemo(() => {
    const busy = new Set<string>()
    for (const d of devices) {
      if (d.revokedAt === null) busy.add(d.registerId)
    }
    return busy
  }, [devices])

  const pairableRegisters = useMemo(
    () => registers.filter((r) => r.status === 'ACTIVE' && !activeDeviceRegisters.has(r.id)),
    [activeDeviceRegisters, registers],
  )

  const columns = useDeviceColumns({
    openShiftByRegister,
    onForceClose: setForceCloseShiftId,
    onRecover: setRecoverTarget,
    onRevoke: setRevokeTarget,
  })

  return (
    <section className="flex flex-col gap-4">
      <div className="flex justify-end">
        <Button
          variant="primary"
          size="md"
          leadingIcon={<Plus className="size-4" aria-hidden="true" />}
          onClick={() => setSelectRegOpen(true)}
        >
          {t('admin.devices.pairButton')}
        </Button>
      </div>

      <DataTable
        caption={t('admin.users.tabDevices')}
        columns={columns}
        rows={devices}
        loading={isLoading}
        getRowKey={(r) => r.id}
        emptyIcon={<TabletSmartphone className="size-8" aria-hidden="true" />}
        emptyTitle={t('admin.devices.emptyTitle')}
        emptyDescription={t('admin.devices.emptyDesc')}
        mobileActions={(r) =>
          r.revokedAt === null ? (
            <div className="flex gap-2">
              <Button variant="secondary" size="md" onClick={() => setRecoverTarget(r)}>
                {t('admin.devices.actionRecover')}
              </Button>
              <Button
                variant="danger-outline"
                size="md"
                onClick={() => setRevokeTarget(r)}
              >
                {t('admin.devices.actionRevoke')}
              </Button>
            </div>
          ) : null
        }
      />

      <PairDeviceDialog
        open={selectRegOpen}
        registers={pairableRegisters}
        onClose={() => setSelectRegOpen(false)}
        onPaired={setPairingResult}
      />

      <PairingDialog
        open={Boolean(pairingResult)}
        onOpenChange={(open) => !open && setPairingResult(null)}
        pairing={pairingResult}
      />

      <RevokeDeviceDialog tenantSlug={tenantSlug} target={revokeTarget} onClose={() => setRevokeTarget(null)} />

      <RecoverRegisterWizard
        tenantSlug={tenantSlug}
        target={recoverTarget}
        onOpenChange={(open) => !open && setRecoverTarget(null)}
      />
      <ForceCloseShiftDialog
        tenantSlug={tenantSlug}
        shift={forceCloseShift}
        onClose={() => setForceCloseShiftId(null)}
      />
    </section>
  )
}
