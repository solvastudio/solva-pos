import { useTranslation } from 'react-i18next'
import { PosWorkspaceShell } from '~/components/pos/shell/PosWorkspaceShell'
import { usePosShellActions } from '~/components/pos/shell/use-pos-shell-actions'
import { Button } from '~/components/ui/Button'
import type { BootResult } from '~/pos/boot/boot'
import { DeviceCards } from './DeviceCards'
import { PrinterCard } from './PrinterCard'
import { ScannerTestCard } from './ScannerTestCard'
import { StorageCard } from './StorageCard'

export interface SettingsScreenProps {
  tenant: string
  bootResult: BootResult
}

export function SettingsScreen({ tenant, bootResult }: SettingsScreenProps) {
  const { t } = useTranslation()
  const shell = usePosShellActions(tenant, bootResult)

  return (
    <PosWorkspaceShell
      tenantName={shell.tenantName}
      tenantSlug={shell.cleanSlug}
      outletLabel={shell.outletLabel}
      staffName={shell.staffName}
      shiftOpen={Boolean(shell.openShift)}
      registerType={shell.device?.register_type}
      activeNav="more"
      onSyncNow={shell.handleSyncNow}
      onLocaleChange={shell.handleLocaleChange}
      onLockScreen={() => void shell.handleLockScreen()}
      onSwitchStaff={shell.handleSwitchStaff}
    >
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 p-4">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-h2 font-semibold text-ink">{t('pos.settings.title')}</h1>
          <Button
            type="button"
            variant="secondary"
            size="md"
            onClick={() => void shell.navigate({ to: '/$tenant/pos/more' })}
          >
            {t('pos.settings.backToMore')}
          </Button>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <DeviceCards shell={shell} />
          <PrinterCard shell={shell} />
          <ScannerTestCard />
          <StorageCard db={shell.db} />
        </div>
      </div>
    </PosWorkspaceShell>
  )
}
