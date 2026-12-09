import { useMutation, useQuery } from '@tanstack/react-query'
import { createFileRoute, stripSearchParams } from '@tanstack/react-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLang } from '~/hooks/use-lang'
import { BusyRegion } from '~/components/admin/BusyRegion'
import { DataTableCmp10 } from '~/components/admin/reports/DataTableCmp10'
import { ReportBusy } from '~/components/admin/reports/ReportBusy'
import { ReportFilters } from '~/components/admin/reports/ReportFilters'
import { ReportRangeNote } from '~/components/admin/reports/ReportRangeNote'
import { downloadReportCsvFile } from '~/components/admin/reports/report-download'
import { Card, Segmented, useToast, type DataTableColumn } from '~/components/ui'
import { listOutletOptionsFn } from '~/functions/identity/org.fn'
import { exportPurchaseSummaryCsvFn, getPurchaseSummaryFn } from '~/functions/reporting/reports.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { useKeepPreviousQuery } from '~/hooks/use-keep-previous-query'
import { useReportRangeDraft } from '~/hooks/use-report-range-draft'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { purchasesReportSearchSchema } from '~/lib/filters/reports'
import { formatMoney, toMoney } from '~/lib/kernel'
import {
  PURCHASE_SUMMARY_GROUP_BY,
  type PurchaseSummaryGroupBy,
  type PurchaseSummaryRow,
} from '~/modules/reporting/shared'

const PURCHASES_REPORT_DEFAULTS = purchasesReportSearchSchema.parse({})
const canonicalPurchasesSearch = canonicalSearchGuard(PURCHASES_REPORT_DEFAULTS)

export const Route = createFileRoute('/$tenant/admin/_authed/reports/purchases')({
  validateSearch: purchasesReportSearchSchema,
  search: { middlewares: [stripSearchParams(PURCHASES_REPORT_DEFAULTS)] },
  beforeLoad: (ctx) => {
    adminGuard('reportPurchases')(ctx)
    canonicalPurchasesSearch(ctx)
  },
  component: AdminPurchaseSummaryPage,
})

function AdminPurchaseSummaryPage() {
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
      void navigate({
        search: (prev) => ({ from, to, by: prev.by === 'SUPPLIER' ? undefined : prev.by }),
        replace: true,
      })
    },
  })

  const changeBy = (by: PurchaseSummaryGroupBy) => {
    void navigate({
      search: (prev) => ({ from: prev.from, to: prev.to, by: by === 'SUPPLIER' ? undefined : by }),
      replace: true,
    })
  }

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
      'report-purchases',
      { outletId: selectedOutletId, from: search.from, to: search.to, by: search.by },
    ],
    queryFn: () => getPurchaseSummaryFn({ data: { filter, by: search.by } }),
  })

  const exportMut = useMutation({
    mutationFn: () =>
      exportPurchaseSummaryCsvFn({
        data: { filter, by: search.by },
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
  const fmt = (n: number) => formatMoney(toMoney(n), locale)

  const columns: readonly DataTableColumn<PurchaseSummaryRow>[] = [
    {
      id: 'name',
      header: t('admin.report.purchases.colName'),
      cell: (r) => (
        <div className="flex flex-col">
          <span>{r.name}</span>
          {r.code ? <span className="font-mono text-caption text-ink-soft">{r.code}</span> : null}
        </div>
      ),
    },
    {
      id: 'gross',
      header: t('admin.report.purchases.colGross'),
      align: 'right',
      numeric: true,
      cell: (r) => <span className="font-mono tabular-nums">{fmt(r.gross)}</span>,
    },
    {
      id: 'discount',
      header: t('admin.report.purchases.colDiscount'),
      align: 'right',
      numeric: true,
      cell: (r) => <span className="font-mono tabular-nums">{fmt(r.discount)}</span>,
    },
    {
      id: 'charges',
      header: t('admin.report.purchases.colCharges'),
      align: 'right',
      numeric: true,
      cell: (r) => <span className="font-mono tabular-nums">{fmt(r.charges)}</span>,
    },
    {
      id: 'adjustments',
      header: t('admin.report.purchases.colAdjustments'),
      align: 'right',
      numeric: true,
      cell: (r) => <span className="font-mono tabular-nums">{fmt(r.adjustments)}</span>,
    },
    {
      id: 'ppn',
      header: t('admin.report.purchases.colPpn'),
      align: 'right',
      numeric: true,
      cell: (r) => <span className="font-mono tabular-nums">{fmt(r.ppn)}</span>,
    },
    {
      id: 'returns',
      header: t('admin.report.purchases.colReturns'),
      align: 'right',
      numeric: true,
      cell: (r) => <span className="font-mono tabular-nums">{fmt(r.returns)}</span>,
    },
    {
      id: 'net',
      header: t('admin.report.purchases.colNet'),
      align: 'right',
      numeric: true,
      cell: (r) => <span className="font-mono font-semibold tabular-nums">{fmt(r.net)}</span>,
    },
  ]

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-h1 font-semibold text-ink">{t('admin.report.purchases.title')}</h1>
        <p className="text-caption text-ink-soft">{t('admin.report.purchases.help')}</p>
      </div>

      <ReportFilters
        outlets={outletsQuery.data ?? []}
        selectedOutletId={selectedOutletId}
        from={range.fromDraft}
        to={range.toDraft}
        rangeErrors={range.errors}
        groupBy="DAY"
        showGroupBy={false}
        loading={reportQuery.isFetching || exportMut.isPending}
        busy={isBusy}
        onOutletChange={setSelectedOutletId}
        onFromChange={range.setFromDraft}
        onToChange={range.setToDraft}
        onGroupByChange={() => {}}
        onResetRange={range.reset}
        onSubmit={() => {
          range.submit()
        }}
        onExportCsv={() => exportMut.mutate()}
      />

      <div>
        <Segmented
          size="md"
          ariaLabel={t('admin.report.purchases.groupLabel')}
          options={PURCHASE_SUMMARY_GROUP_BY.map((v) => ({
            value: v,
            label:
              v === 'SUPPLIER'
                ? t('admin.report.purchases.bySupplier')
                : t('admin.report.purchases.bySku'),
          }))}
          value={search.by}
          onChange={(v) => changeBy(v as PurchaseSummaryGroupBy)}
        />
      </div>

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
            caption={t('admin.report.purchases.title')}
            columns={columns}
            rows={rpt.rows}
            getRowKey={(r) => r.key}
            emptyTitle={t('admin.report.purchases.emptyTitle')}
            truncated={rpt.truncated}
            footer={
              <Card className="flex flex-wrap items-center justify-between gap-4 bg-surface-subtle p-4 text-body-sm">
                <span className="font-semibold text-ink">{t('admin.report.purchases.totalsLabel')}</span>
                <div className="flex flex-wrap gap-6 font-mono tabular-nums text-ink">
                  <span>{`${t('admin.report.purchases.colGross')}: ${fmt(rpt.totals.gross)}`}</span>
                  <span>{`${t('admin.report.purchases.colDiscount')}: ${fmt(rpt.totals.discount)}`}</span>
                  <span>{`${t('admin.report.purchases.colCharges')}: ${fmt(rpt.totals.charges)}`}</span>
                  <span>{`${t('admin.report.purchases.colAdjustments')}: ${fmt(rpt.totals.adjustments)}`}</span>
                  <span>{`${t('admin.report.purchases.colPpn')}: ${fmt(rpt.totals.ppn)}`}</span>
                  <span>{`${t('admin.report.purchases.colReturns')}: ${fmt(rpt.totals.returns)}`}</span>
                  <span className="font-bold">{`${t('admin.report.purchases.colNet')}: ${fmt(rpt.totals.net)}`}</span>
                </div>
              </Card>
            }
          />
        </BusyRegion>
      ) : null}
    </div>
  )
}
