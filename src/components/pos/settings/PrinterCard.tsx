import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLang } from '~/hooks/use-lang'
import type { usePosShellActions } from '~/components/pos/shell/use-pos-shell-actions'
import { Button } from '~/components/ui/Button'
import { Card } from '~/components/ui/Card'
import { Chip, type ChipStatus } from '~/components/ui/Chip'
import { Input } from '~/components/ui/Input'
import { Segmented } from '~/components/ui/Segmented'
import { Select } from '~/components/ui/Select'
import { useToast } from '~/components/ui/Toast'
import { Archive, Printer } from '~/components/ui/icons'
import { usePrinter, type PrinterConfig } from '~/pos/hooks/use-printer'
import { canOpenDrawer as canOpenDrawerForShift } from '~/pos/domain/shift-access'
import { useShift } from '~/pos/hooks/use-shift'
import type { AdapterKind, PrinterState } from '~/pos/printing/adapters/types'
import {
  columnsForPaperWidth,
  findPrinterProfile,
  PRINTER_PROFILES,
} from '~/pos/printing/printer-profiles'
import { detectCapabilities } from '~/pos/session/capabilities'
import { FailedPrintJobs } from './FailedPrintJobs'

function mapPrinterStateChip(state: PrinterState): ChipStatus {
  if (state === 'READY') return 'synced'
  if (state === 'BUSY') return 'syncing'
  if (state === 'ERROR') return 'needs_attention'
  if (state === 'DISCONNECTED') return 'offline'
  return 'pending'
}

export function PrinterCard({ shell }: { shell: ReturnType<typeof usePosShellActions> }) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const { show: showToast } = useToast()

  const caps = detectCapabilities()
  const printer = usePrinter(
    shell.db,
    shell.device?.outlet_id ?? null,
    shell.device?.register_id ?? null,
  )

  const [adapter, setAdapter] = useState<AdapterKind>('browser-print')
  const [profileId, setProfileId] = useState<string>('escpos-80')
  const [paperWidthMm, setPaperWidthMm] = useState<58 | 80>(80)
  const [bleServiceUuid, setBleServiceUuid] = useState('')
  const [bleCharUuid, setBleCharUuid] = useState('')

  useEffect(() => {
    if (!printer.config) {
      setPaperWidthMm(printer.defaultPaperWidthMm)
      return
    }
    const kind = (printer.config.adapter ?? 'browser-print') as AdapterKind
    setAdapter(kind)
    setProfileId(printer.config.profileId ?? (printer.defaultPaperWidthMm === 58 ? 'escpos-58' : 'escpos-80'))
    setPaperWidthMm(printer.config.paperWidthMm ?? printer.config.width_mm ?? printer.defaultPaperWidthMm)
    setBleServiceUuid(printer.config.serviceUuid ?? '')
    setBleCharUuid(printer.config.characteristicUuid ?? '')
  }, [printer.config, printer.defaultPaperWidthMm])

  async function applyPrinterChange(next: Partial<PrinterConfig>) {
    const chosenAdapter = (next.adapter ?? adapter) as AdapterKind
    const chosenProfile = findPrinterProfile(next.profileId ?? profileId)
    const width = next.paperWidthMm ?? paperWidthMm
    const cols = columnsForPaperWidth(width)
    const cfg: PrinterConfig = {
      adapter: chosenAdapter,
      mode: chosenAdapter === 'browser-print' ? 'browser' : 'escpos',
      profileId: chosenProfile.id,
      paperWidthMm: width,
      width_mm: width,
      columns: cols,
      codePage: chosenProfile.capabilities.codePage,
      canCut: chosenAdapter === 'browser-print' ? false : chosenProfile.capabilities.canCut,
      canOpenDrawer:
        chosenAdapter === 'browser-print' ? false : chosenProfile.capabilities.canOpenDrawer,
      drawerPulse: [...chosenProfile.drawerPulse] as [number, number, number],
      serviceUuid: next.serviceUuid ?? (bleServiceUuid || chosenProfile.bleServiceUuid),
      characteristicUuid:
        next.characteristicUuid ?? (bleCharUuid || chosenProfile.bleCharacteristicUuid),
    }
    await printer.saveConfig(cfg)
  }

  async function handleTestPrint() {
    try {
      await printer.printTestPage(locale)
      showToast({ tone: 'success', message: t('pos.print.testSuccess') })
    } catch {
      showToast({ tone: 'danger', message: t('pos.print.testFailed') })
    }
  }

  async function handleOpenDrawer() {
    if (!shell.sessionStaff) return
    try {
      await printer.openDrawer(shell.sessionStaff.staffId)
      showToast({ tone: 'success', message: t('pos.print.drawerOpened') })
    } catch {
      showToast({ tone: 'danger', message: t('pos.print.drawerFailed') })
    }
  }

  const { openShift } = useShift(shell.db, shell.device?.register_id ?? null)
  const canManualDrawer =
    Boolean(
      shell.sessionStaff &&
        canOpenDrawerForShift({
          permissions: shell.sessionStaff.permissions,
          shift: openShift,
          staffId: shell.sessionStaff.staffId,
        }),
    ) &&
    adapter !== 'browser-print'

  return (
    <Card className="flex flex-col gap-3 p-4 lg:col-span-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-h3 font-semibold text-ink">{t('pos.settings.printerHeading')}</h2>
        <Chip
          status={mapPrinterStateChip(printer.printerState)}
          label={t(`pos.settings.printerState${printer.printerState}`)}
        />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <label className="text-label font-medium text-ink" htmlFor="printer-adapter-select">
            {t('pos.settings.adapterLabel')}
          </label>
          <Select
            id="printer-adapter-select"
            value={adapter}
            onValueChange={(v) => {
              const next = v as AdapterKind
              setAdapter(next)
              void applyPrinterChange({ adapter: next })
            }}
            options={[
              { value: 'browser-print', label: t('pos.settings.adapterBrowser') },
              ...(caps.webUsb ? [{ value: 'webusb', label: t('pos.settings.adapterUsb') }] : []),
              ...(caps.webBluetooth
                ? [{ value: 'webbluetooth', label: t('pos.settings.adapterBle') }]
                : []),
              { value: 'virtual', label: t('pos.settings.adapterVirtual') },
            ]}
          />
        </div>

        <div className="flex flex-col gap-1">
          <span className="text-label font-medium text-ink">{t('pos.settings.paperWidthLabel')}</span>
          <Segmented
            ariaLabel={t('pos.settings.paperWidthLabel')}
            value={String(paperWidthMm)}
            onChange={(v) => {
              const w: 58 | 80 = v === '58' ? 58 : 80
              setPaperWidthMm(w)
              void applyPrinterChange({ paperWidthMm: w })
            }}
            options={[
              { value: '58', label: '58 mm' },
              { value: '80', label: '80 mm' },
            ]}
          />
        </div>
      </div>

      {adapter !== 'browser-print' ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <label className="text-label font-medium text-ink" htmlFor="printer-profile-select">
              {t('pos.settings.profileLabel')}
            </label>
            <Select
              id="printer-profile-select"
              value={profileId}
              onValueChange={(v) => {
                setProfileId(v)
                const p = findPrinterProfile(v)
                setBleServiceUuid(p.bleServiceUuid ?? '')
                setBleCharUuid(p.bleCharacteristicUuid ?? '')
                void applyPrinterChange({ profileId: v })
              }}
              options={PRINTER_PROFILES.map((p) => ({ value: p.id, label: p.name }))}
            />
          </div>
        </div>
      ) : null}

      {adapter === 'webbluetooth' ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <label className="text-label font-medium text-ink" htmlFor="ble-svc-uuid">
              {t('pos.settings.bleServiceUuidLabel')}
            </label>
            <Input
              id="ble-svc-uuid"
              value={bleServiceUuid}
              onChange={(e) => {
                setBleServiceUuid(e.target.value)
                void applyPrinterChange({ serviceUuid: e.target.value })
              }}
            />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-label font-medium text-ink" htmlFor="ble-char-uuid">
              {t('pos.settings.bleCharUuidLabel')}
            </label>
            <Input
              id="ble-char-uuid"
              value={bleCharUuid}
              onChange={(e) => {
                setBleCharUuid(e.target.value)
                void applyPrinterChange({ characteristicUuid: e.target.value })
              }}
            />
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2">
        {adapter !== 'browser-print' ? (
          <Button
            type="button"
            variant="secondary"
            size="md"
            loading={printer.connecting}
            onClick={() => void printer.connect().catch(() => {})}
          >
            {t('pos.settings.connectButton')}
          </Button>
        ) : null}
        <Button
          type="button"
          variant="tonal"
          size="md"
          leadingIcon={<Printer className="size-4" />}
          onClick={() => void handleTestPrint()}
        >
          {t('pos.settings.testPrintButton')}
        </Button>
        {canManualDrawer ? (
          <Button
            type="button"
            variant="secondary"
            size="md"
            leadingIcon={<Archive className="size-4" />}
            onClick={() => void handleOpenDrawer()}
          >
            {t('pos.settings.openDrawerButton')}
          </Button>
        ) : null}
      </div>

      <FailedPrintJobs db={shell.db} />
    </Card>
  )
}
