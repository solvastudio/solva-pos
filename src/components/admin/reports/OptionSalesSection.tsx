import { useMutation } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Button, Card, useToast, type DataTableColumn } from '~/components/ui'
import { DataTableCmp10 } from '~/components/admin/reports/DataTableCmp10'
import { ReportBusy } from '~/components/admin/reports/ReportBusy'
import { downloadReportCsvFile } from '~/components/admin/reports/report-download'
import { exportReportCsvFn, getOptionSalesReportFn } from '~/functions/reporting/reports.fn'
import { useKeepPreviousQuery } from '~/hooks/use-keep-previous-query'
import { useLang } from '~/hooks/use-lang'
import { formatMoney, formatQtyText, toMoney } from '~/lib/kernel'
import type { OptionSalesRow, ReportGroupBy } from '~/modules/reporting/shared'

export interface OptionSalesSectionProps {
  readonly tenantSlug: string
  /** Same filter object the sales report above uses (outlets and date range). */
  readonly filter: {
    readonly outletIds: string[]
    readonly from?: string
    readonly to?: string
    readonly groupBy: ReportGroupBy
  }
}

export function OptionSalesSection({ tenantSlug, filter }: OptionSalesSectionProps) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const toast = useToast()

  const { query } = useKeepPreviousQuery({
    queryKey: ['admin', tenantSlug, 'report-sales-options', filter],
    queryFn: () => getOptionSalesReportFn({ data: filter }),
  })

  const exportMut = useMutation({
    mutationFn: () => exportReportCsvFn({ data: { kind: 'sales-options', filter } }),
    onSuccess: (res) => {
      if (!res.ok) {
        toast.show({ tone: 'warning', message: t('admin.report.busy') })
        return
      }
      downloadReportCsvFile(res.data.csv, res.data.filename)
    },
  })

  const outcome = query.data
  const isBusy = Boolean(outcome && !outcome.ok && outcome.busy)
  const rpt = outcome && outcome.ok ? outcome.data : null

  const money = (n: number) => (
    <span className="font-mono tabular-nums">{formatMoney(toMoney(n), locale)}</span>
  )
  const unknown = <span className="text-ink-soft">{t('admin.report.options.costUnknown')}</span>

  const columns: DataTableColumn<OptionSalesRow>[] = [
    { id: 'option', header: t('admin.report.options.colOption'), cell: (r) => r.optionName },
    {
      id: 'qty',
      header: t('admin.report.options.colQty'),
      align: 'right',
      numeric: true,
      cell: (r) => <span className="font-mono tabular-nums">{formatQtyText(r.optionQty, locale)}</span>,
    },
    {
      id: 'lines',
      header: t('admin.report.options.colLines'),
      align: 'right',
      numeric: true,
      cell: (r) => <span className="font-mono tabular-nums">{r.lineCount}</span>,
    },
    {
      id: 'revenue',
      header: t('admin.report.options.colRevenue'),
      align: 'right',
      numeric: true,
      cell: (r) => money(r.priceDeltaTotal),
    },
    ...(rpt?.costVisible
      ? ([
          {
            id: 'cost',
            header: t('admin.report.options.colCost'),
            align: 'right',
            numeric: true,
            cell: (r: OptionSalesRow) => (r.costTotal === null ? unknown : money(r.costTotal)),
          },
          {
            id: 'margin',
            header: t('admin.report.options.colMargin'),
            align: 'right',
            numeric: true,
            cell: (r: OptionSalesRow) =>
              r.marginTotal === null ? (
                unknown
              ) : (
                <span className={r.marginTotal < 0 ? 'text-danger-ink' : undefined}>
                  {money(r.marginTotal)}
                </span>
              ),
          },
        ] satisfies DataTableColumn<OptionSalesRow>[])
      : []),
  ]

  return (
    <section className="flex flex-col gap-3" aria-labelledby="option-sales-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="option-sales-title" className="text-h3 font-semibold text-ink">
          {t('admin.report.options.title')}
        </h2>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          loading={exportMut.isPending}
          disabled={rpt?.tooBroad === true}
          onClick={() => exportMut.mutate()}
        >
          {t('admin.report.options.exportButton')}
        </Button>
      </div>
      <p className="text-caption text-ink-soft">{t('admin.report.options.hint')}</p>

      {isBusy ? (
        <ReportBusy
          loading={query.isFetching}
          onRetry={() => {
            void query.refetch()
          }}
        />
      ) : null}

      {rpt?.tooBroad ? (
        <div role="status" className="rounded-control border border-warning-line bg-warning-soft p-3 text-body-sm text-warning-ink">
          {t('admin.report.options.tooBroad')}
        </div>
      ) : null}

      {rpt && !rpt.tooBroad ? (
        <DataTableCmp10
          caption={t('admin.report.options.title')}
          columns={columns}
          rows={rpt.rows}
          getRowKey={(r) => r.optionKey}
          emptyTitle={t('admin.report.options.emptyTitle')}
          truncated={rpt.truncated}
          footer={
            <Card className="flex flex-wrap items-center justify-between gap-4 bg-surface-subtle p-4 text-body-sm">
              <span className="font-semibold text-ink">{t('admin.report.options.totalsLabel')}</span>
              <div className="flex flex-wrap gap-6 font-mono tabular-nums text-ink">
                <span>{`${t('admin.report.options.colRevenue')}: ${formatMoney(toMoney(rpt.totals.priceDeltaTotal), locale)}`}</span>
                {rpt.costVisible && rpt.totals.costTotal !== null ? (
                  <span>{`${t('admin.report.options.colCost')}: ${formatMoney(toMoney(rpt.totals.costTotal), locale)}`}</span>
                ) : null}
                {rpt.costVisible && rpt.totals.marginTotal !== null ? (
                  <span>{`${t('admin.report.options.colMargin')}: ${formatMoney(toMoney(rpt.totals.marginTotal), locale)}`}</span>
                ) : null}
              </div>
            </Card>
          }
        />
      ) : null}

      {rpt?.costVisible && rpt.rows.some((r) => r.costTotal === null) ? (
        <p className="text-caption text-ink-soft">{t('admin.report.options.costUnknownHint')}</p>
      ) : null}
    </section>
  )
}
