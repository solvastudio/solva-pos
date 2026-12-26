import { useTranslation } from 'react-i18next'
import { Button, Chip, type DataTableColumn } from '~/components/ui'
import { useLang } from '~/hooks/use-lang'
import { formatDateTime } from '~/lib/kernel'
import type { DeviceView } from '~/modules/identity/shared'

const TEN_MINUTES_MS = 10 * 60 * 1000

function formatOffsetLabel(offsetMs: number | null): string {
  if (offsetMs === null) return '-'
  const sign = offsetMs >= 0 ? '+' : '-'
  const absSec = Math.round(Math.abs(offsetMs) / 1000)
  if (absSec < 60) {
    return `${sign}${absSec}s`
  }
  const mins = Math.round(absSec / 60)
  return `${sign}${mins}m`
}

export interface DeviceColumnActions {
  readonly openShiftByRegister: ReadonlyMap<string, string>
  readonly onForceClose: (shiftId: string) => void
  readonly onRecover: (device: DeviceView) => void
  readonly onRevoke: (device: DeviceView) => void
}

export function useDeviceColumns({
  openShiftByRegister,
  onForceClose,
  onRecover,
  onRevoke,
}: DeviceColumnActions): readonly DataTableColumn<DeviceView>[] {
  const { t } = useTranslation()
  const { locale: localeForDate } = useLang()

  return [
    {
      id: 'name',
      header: t('admin.devices.colName'),
      stickyFirst: true,
      sortValue: (r) => r.name,
      cell: (r) => (
        <div className="flex flex-col">
          <span>{r.name}</span>
          {r.neverSynced ? (
            <span className="text-caption text-ink-soft">{t('admin.devices.neverSynced')}</span>
          ) : null}
        </div>
      ),
    },
    {
      id: 'register',
      header: t('admin.devices.colRegister'),
      cell: (r) => <span className="font-mono text-body-sm">{`${r.outletCode}-${r.registerCode}`}</span>,
    },
    {
      id: 'status',
      header: t('admin.devices.colStatus'),
      cell: (r) =>
        r.revokedAt ? (
          <Chip status="void" label={t('admin.devices.statusRevoked')} size="sm" />
        ) : (
          <Chip status="active" label={t('admin.devices.statusActive')} size="sm" />
        ),
    },
    {
      id: 'lastSync',
      header: t('admin.devices.colLastSync'),
      cell: (r) =>
        r.lastSuccessSyncAt
          ? formatDateTime(r.lastSuccessSyncAt, 'Asia/Jakarta', localeForDate)
          : t('admin.devices.neverSynced'),
    },
    {
      id: 'pending',
      header: t('admin.devices.colPending'),
      numeric: true,
      cell: (r) =>
        r.pendingCount > 0 ? (
          <Chip status="pending" label={String(r.pendingCount)} size="sm" />
        ) : (
          <span className="tabular-nums text-ink-soft">{r.pendingCount}</span>
        ),
    },
    {
      id: 'clock',
      header: t('admin.devices.colClockOffset'),
      cell: (r) => {
        const label = formatOffsetLabel(r.clockOffsetMs)
        if (r.clockOffsetMs !== null && Math.abs(r.clockOffsetMs) > TEN_MINUTES_MS) {
          return <Chip status="lease_warning" label={label} size="sm" />
        }
        return <span className="tabular-nums text-ink-soft">{label}</span>
      },
    },
    {
      id: 'persist',
      header: t('admin.devices.colPersist'),
      cell: (r) => t(`admin.devices.persist${r.storagePersist}`),
    },
    {
      id: 'version',
      header: t('admin.devices.colVersion'),
      cell: (r) =>
        r.appVersion
          ? r.appVersion
          : r.schemaVersion !== null
            ? `v${r.schemaVersion}`
            : t('common.dash'),
    },
    {
      id: 'action',
      header: t('admin.devices.colAction'),
      align: 'right',
      hideOnMobileCard: true,
      cell: (r) => {
        const openShiftId = openShiftByRegister.get(r.registerId) ?? null
        return r.revokedAt === null ? (
          <div className="flex justify-end gap-2">
            {openShiftId ? (
              <Button
                variant="secondary"
                size="md"
                onClick={() => onForceClose(openShiftId)}
              >
                {t('admin.attention.forceClose.button')}
              </Button>
            ) : null}
            <Button
              variant="secondary"
              size="md"
              onClick={() => onRecover(r)}
            >
              {t('admin.devices.actionRecover')}
            </Button>
            <Button
              variant="danger-outline"
              size="md"
              onClick={() => onRevoke(r)}
            >
              {t('admin.devices.actionRevoke')}
            </Button>
          </div>
        ) : null
      },
    },
  ]
}
