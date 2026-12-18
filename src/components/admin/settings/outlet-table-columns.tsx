import type { TFunction } from 'i18next'
import { Button, Chip, PencilLine, type DataTableColumn } from '~/components/ui'
import type { OutletView } from '~/modules/identity/shared'
import { AuditHistoryButton } from '../audit/AuditHistoryButton'

/** Columns of the outlet table; `onEdit` opens the edit dialog for a row. */
export function buildOutletColumns(
  t: TFunction,
  opts: { canViewAudit: boolean; canViewAuditSensitive: boolean; onEdit: (row: OutletView) => void },
): readonly DataTableColumn<OutletView>[] {
  const { canViewAudit, canViewAuditSensitive, onEdit } = opts
  return [
    {
      id: 'code',
      header: t('admin.settings.outlet.colCode'),
      stickyFirst: true,
      sortValue: (row) => row.code,
      cell: (row) => <span className="font-mono font-semibold">{row.code}</span>,
    },
    {
      id: 'name',
      header: t('admin.settings.outlet.colName'),
      sortValue: (row) => row.name,
      cell: (row) => row.name,
    },
    {
      id: 'entity',
      header: t('admin.settings.outlet.colEntity'),
      cell: (row) => row.legalEntityName,
    },
    {
      id: 'timezone',
      header: t('admin.settings.outlet.colTimezone'),
      cell: (row) => row.timezone,
    },
    {
      id: 'cutoff',
      header: t('admin.settings.outlet.colCutoff'),
      numeric: true,
      cell: (row) => row.dayCutoffTime,
    },
    {
      id: 'tax',
      header: t('admin.settings.outlet.colTax'),
      cell: (row) => (
        <span className="inline-flex items-center rounded-md border border-line bg-surface-subtle px-2 py-0.5 text-label-sm font-medium text-ink">
          {t(`admin.settings.tax.profile${row.taxProfile}`)}
        </span>
      ),
    },
    {
      id: 'priceMode',
      header: t('admin.settings.outlet.colPriceMode'),
      cell: (row) => (
        <span
          className={
            row.priceTaxMode === 'INCLUSIVE'
              ? 'inline-flex items-center rounded-md border border-info-line bg-info-soft px-2 py-0.5 text-label-sm font-medium whitespace-nowrap text-info-ink'
              : 'inline-flex items-center rounded-md border border-line bg-surface-subtle px-2 py-0.5 text-label-sm font-medium whitespace-nowrap text-ink'
          }
        >
          {t(`admin.settings.outlet.priceMode${row.priceTaxMode}`)}
        </span>
      ),
    },
    {
      id: 'status',
      header: t('admin.settings.outlet.colStatus'),
      cell: (row) => (
        <Chip
          status={row.isActive ? 'active' : 'inactive'}
          label={row.isActive ? t('common.active') : t('common.inactive')}
          size="sm"
        />
      ),
    },
    {
      id: 'action',
      header: t('admin.settings.outlet.colAction'),
      align: 'right',
      hideOnMobileCard: true,
      cell: (row) => (
        <div className="inline-flex items-center gap-1">
          <Button
            variant="ghost"
            size="md"
            leadingIcon={<PencilLine className="size-4" aria-hidden="true" />}
            onClick={() => onEdit(row)}
          >
            {t('common.edit')}
          </Button>
          {canViewAudit ? (
            <AuditHistoryButton
              entityType="outlet"
              entityId={row.id}
              canViewSensitive={canViewAuditSensitive}
            />
          ) : null}
        </div>
      ),
    },
  ]
}
