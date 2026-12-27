import type { TFunction } from 'i18next'
import { Chip, type DataTableColumn } from '~/components/ui'
import { formatMoney, toMoney, type LocaleId } from '~/lib/kernel'
import type { ShiftReportRow } from '~/modules/reporting/shared'
import { ShiftVarianceCell } from './ShiftVarianceCell'

/** Columns shared by the dashboard shift table and the shift report. */
export function shiftCashResultColumns(t: TFunction, locale: LocaleId): DataTableColumn<ShiftReportRow>[] {
  return [
    {
      id: 'closedBy',
      header: t('admin.report.shifts.colClosedBy'),
      cell: (r) => r.closedByName ?? t('common.dash'),
    },
    {
      id: 'countedCash',
      header: t('admin.report.shifts.colCountedCash'),
      align: 'right',
      numeric: true,
      cell: (r) => (
        <span className="font-mono tabular-nums">
          {r.countedCash !== null ? formatMoney(toMoney(r.countedCash), locale) : t('common.dash')}
        </span>
      ),
    },
    {
      id: 'variance',
      header: t('admin.report.shifts.colVariance'),
      align: 'right',
      numeric: true,
      cell: (r) => <ShiftVarianceCell variance={r.variance} />,
    },
  ]
}

export function shiftStatusColumn(t: TFunction): DataTableColumn<ShiftReportRow> {
  return {
    id: 'status',
    header: t('admin.report.shifts.colStatus'),
    cell: (r) => (
      <Chip
        status={
          r.status === 'COMPLETE'
            ? 'synced'
            : r.status === 'OPEN'
              ? 'shift_open'
              : r.status === 'FORCE_CLOSED'
                ? 'force_closed'
                : 'flag_warning'
        }
        label={t(`admin.report.shifts.status${r.status}`)}
        size="sm"
      />
    ),
  }
}
