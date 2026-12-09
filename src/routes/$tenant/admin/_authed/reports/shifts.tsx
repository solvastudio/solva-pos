import { useMutation, useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLang } from '~/hooks/use-lang'
import { BusyRegion } from '~/components/admin/BusyRegion'
import { DataTableCmp10 } from '~/components/admin/reports/DataTableCmp10'
import { ReportBusy } from '~/components/admin/reports/ReportBusy'
import { ReportFilters } from '~/components/admin/reports/ReportFilters'
import { ReportRangeNote } from '~/components/admin/reports/ReportRangeNote'
import { downloadReportCsvFile } from '~/components/admin/reports/report-download'
import { ShiftVarianceCell } from '~/components/admin/reports/ShiftVarianceCell'
import { Chip, useToast, type DataTableColumn } from '~/components/ui'
import { listOutletOptionsFn } from '~/functions/identity/org.fn'
import { exportReportCsvFn, getShiftReportFn } from '~/functions/reporting/reports.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { useKeepPreviousQuery } from '~/hooks/use-keep-previous-query'
import { useReportRangeDraft } from '~/hooks/use-report-range-draft'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { shiftsReportSearchSchema } from '~/lib/filters/reports'
import { formatDateTime, formatMoney, toMoney } from '~/lib/kernel'
import type { ShiftReportRow } from '~/modules/reporting/shared'

const canonicalShiftsSearch = canonicalSearchGuard(shiftsReportSearchSchema.parse({}))

export const Route = createFileRoute('/$tenant/admin/_authed/reports/shifts')({
  validateSearch: shiftsReportSearchSchema,
  beforeLoad: (ctx) => {
    adminGuard('reportShifts')(ctx)
    canonicalShiftsSearch(ctx)
  },
  component: AdminShiftReportPage,
})

function AdminShiftReportPage() {
  const { t } = useTranslation()
  const { locale } = useLang()
  const { slug } = useCurrentTenant()
  const toast = useToast()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const [selectedOutletId, setSelectedOutletId] = useState('')

  const range = useReportRangeDraft({
    from: search.from,
    to: search.to,
    onApply: ({ from, to }) => {
      void navigate({ search: { from, to }, replace: true })
    },
  })

  const filter = {
    outletIds: selectedOutletId ? [selectedOutletId] : [],
    from: search.from,
    to: search.to,
    groupBy: 'DAY' as const,
  }

  const outletsQuery = useQuery({
    queryKey: ['admin', slug, 'outlet-options'],
    queryFn: () => listOutletOptionsFn(),
  })

  const { query: reportQuery, busy: refreshing } = useKeepPreviousQuery({
    queryKey: [
      'admin',
      slug,
      'report-shifts',
      { outletId: selectedOutletId, from: search.from, to: search.to },
    ],
    queryFn: () => getShiftReportFn({ data: filter }),
  })

  const exportMut = useMutation({
    mutationFn: () =>
      exportReportCsvFn({
        data: { kind: 'shifts', filter },
      }),
    onSuccess: (res) => {
      if (!res.ok) {
        toast.show({ tone: 'warning', message: t('admin.report.busy') })
        return
      }
      downloadReportCsvFile(res.data.csv, res.data.filename)
    },
  })

  const outcome = reportQuery.data
  const isBusy = Boolean(outcome && !outcome.ok && outcome.busy)
  const rpt = outcome && outcome.ok ? outcome.data : null

  const columns: readonly DataTableColumn<ShiftReportRow>[] = [
    {
      id: 'register',
      header: t('admin.report.shifts.colRegister'),
      cell: (r) => <span className="font-mono font-semibold">{r.registerLabel}</span>,
    },
    {
      id: 'cashier',
      header: t('admin.report.shifts.colCashier'),
      cell: (r) => r.cashierName,
    },
    {
      id: 'openedClosed',
      header: t('admin.report.shifts.colOpenedClosed'),
      cell: (r) => (
        <div className="flex flex-col font-mono text-caption">
          <span>{formatDateTime(r.openedAt, r.outletTimezone, locale)}</span>
          <span className="text-ink-soft">
            {r.closedAt
              ? formatDateTime(r.closedAt, r.outletTimezone, locale)
              : t('admin.report.shifts.statusOPEN')}
          </span>
        </div>
      ),
    },
    {
      id: 'openingCash',
      header: t('admin.report.shifts.colOpeningCash'),
      align: 'right',
      numeric: true,
      cell: (r) => (
        <span className="font-mono tabular-nums">
          {formatMoney(toMoney(r.openingCash), locale)}
        </span>
      ),
    },
    {
      id: 'cashSales',
      header: t('admin.report.shifts.colCashSales'),
      align: 'right',
      numeric: true,
      cell: (r) => (
        <span className="font-mono tabular-nums">
          {formatMoney(toMoney(r.cashSales), locale)}
        </span>
      ),
    },
    {
      id: 'cashIn',
      header: t('admin.report.shifts.colCashIn'),
      align: 'right',
      numeric: true,
      cell: (r) => (
        <span className="font-mono tabular-nums">{formatMoney(toMoney(r.cashIn), locale)}</span>
      ),
    },
    {
      id: 'cashOut',
      header: t('admin.report.shifts.colCashOut'),
      align: 'right',
      numeric: true,
      cell: (r) => (
        <span className="font-mono tabular-nums">{formatMoney(toMoney(r.cashOut), locale)}</span>
      ),
    },
    {
      id: 'cashRefunds',
      header: t('admin.report.shifts.colCashRefunds'),
      align: 'right',
      numeric: true,
      cell: (r) => (
        <span className="font-mono tabular-nums">
          {formatMoney(toMoney(r.cashRefunds), locale)}
        </span>
      ),
    },
    {
      id: 'expectedCash',
      header: t('admin.report.shifts.colExpectedCash'),
      align: 'right',
      numeric: true,
      cell: (r) => (
        <span className="font-mono font-medium tabular-nums">
          {formatMoney(toMoney(r.expectedCash), locale)}
        </span>
      ),
    },
    {
      id: 'countedCash',
      header: t('admin.report.shifts.colCountedCash'),
      align: 'right',
      numeric: true,
      cell: (r) => (
        <span className="font-mono tabular-nums">
          {r.countedCash !== null
            ? formatMoney(toMoney(r.countedCash), locale)
            : t('common.dash')}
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
    {
      id: 'nonCash',
      header: t('admin.report.shifts.colNonCash'),
      cell: (r) =>
        r.nonCashByMethod.length === 0 ? (
          <span className="text-caption text-ink-soft">{t('common.dash')}</span>
        ) : (
          <div className="flex flex-col text-caption">
            {r.nonCashByMethod.map((nc) => (
              <span key={nc.methodCode} className="font-mono tabular-nums">
                {`${nc.methodName}: ${formatMoney(toMoney(nc.amountApplied), locale)}`}
              </span>
            ))}
          </div>
        ),
    },
    {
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
    },
  ]

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-h1 font-semibold text-ink">{t('admin.report.shifts.title')}</h1>

      <ReportFilters
        outlets={outletsQuery.data ?? []}
        selectedOutletId={selectedOutletId}
        from={range.fromDraft}
        to={range.toDraft}
        rangeErrors={range.errors}
        loading={reportQuery.isFetching || exportMut.isPending}
        busy={isBusy}
        onOutletChange={setSelectedOutletId}
        onFromChange={range.setFromDraft}
        onToChange={range.setToDraft}
        onResetRange={range.reset}
        onSubmit={() => {
          range.submit()
        }}
        onExportCsv={() => exportMut.mutate()}
      />

      {isBusy ? (
        <ReportBusy
          loading={reportQuery.isFetching}
          onRetry={() => {
            void reportQuery.refetch()
          }}
        />
      ) : null}

      {rpt ? (
        <BusyRegion busy={refreshing} className="flex flex-col gap-6">
          <ReportRangeNote range={rpt.range} outlets={outletsQuery.data ?? []} />
          <DataTableCmp10
            caption={t('admin.report.shifts.title')}
            columns={columns}
            rows={rpt.rows}
            getRowKey={(r) => r.shiftId}
            emptyTitle={t('admin.report.shifts.emptyTitle')}
            truncated={rpt.truncated}
          />
        </BusyRegion>
      ) : null}
    </div>
  )
}
