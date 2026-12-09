import { useMutation, useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLang } from '~/hooks/use-lang'
import { BillReportTable } from '~/components/admin/fnb/BillReportTable'
import { DataTableCmp10 } from '~/components/admin/reports/DataTableCmp10'
import { ReportBusy } from '~/components/admin/reports/ReportBusy'
import { useOpsReportColumns } from '~/components/admin/reports/ops-report-columns'
import { ReportFilters } from '~/components/admin/reports/ReportFilters'
import {
  downloadReportCsvFile,
  getDefaultReportDateRange,
} from '~/components/admin/reports/report-download'
import { Tabs, useToast, type TabItem } from '~/components/ui'
import { listOutletOptionsFn } from '~/functions/identity/org.fn'
import { exportReportCsvFn, getOpsReportFn } from '~/functions/reporting/reports.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { adminGuard } from '~/lib/admin-nav/guard'
import { businessTypeAllowsFnb } from '~/modules/identity/shared'

export const Route = createFileRoute('/$tenant/admin/_authed/reports/operations')({
  beforeLoad: adminGuard('reportOperations'),
  component: AdminOperationsReportPage,
})

function AdminOperationsReportPage() {
  const { t } = useTranslation()
  const { locale } = useLang()
  const { slug } = useCurrentTenant()
  const toast = useToast()
  const { session } = Route.useRouteContext()
  // RETAIL tenants do not use F&B bills; the two bill tabs are hidden for them.
  const fnbEnabled = businessTypeAllowsFnb(session?.businessType ?? 'BOTH')

  const defaults = getDefaultReportDateRange()
  const [selectedOutletId, setSelectedOutletId] = useState('')
  const [from, setFrom] = useState(defaults.from)
  const [to, setTo] = useState(defaults.to)
  const [activeTab, setActiveTab] = useState('staleHarga')
  const [appliedFilter, setAppliedFilter] = useState({
    outletId: '',
    from: defaults.from,
    to: defaults.to,
  })

  const outletsQuery = useQuery({
    queryKey: ['admin', slug, 'outlet-options'],
    queryFn: () => listOutletOptionsFn(),
  })

  const reportQuery = useQuery({
    queryKey: ['admin', slug, 'report-ops', appliedFilter],
    queryFn: () =>
      getOpsReportFn({
        data: {
          outletIds: appliedFilter.outletId ? [appliedFilter.outletId] : [],
          from: appliedFilter.from,
          to: appliedFilter.to,
          groupBy: 'DAY',
        },
      }),
  })

  const exportMut = useMutation({
    mutationFn: () =>
      exportReportCsvFn({
        data: {
          kind: 'operations',
          filter: {
            outletIds: appliedFilter.outletId ? [appliedFilter.outletId] : [],
            from: appliedFilter.from,
            to: appliedFilter.to,
            groupBy: 'DAY',
          },
        },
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

  const {
    staleColumns,
    flagLineColumns,
    selisihColumns,
    konflikColumns,
    gapColumns,
    attentionColumns,
    unavailableColumns,
    noRecipeColumns,
    fnbOnRetailColumns,
    openPriceColumns,
  } = useOpsReportColumns(locale, slug)

  const sec = rpt?.sections

  const tabItems: readonly TabItem[] = sec
    ? [
        {
          value: 'staleHarga',
          label: t('admin.report.ops.tabStaleHarga', { count: sec.staleHarga.length }),
          content: (
            <div className="mt-4">
              <DataTableCmp10
                caption={t('admin.report.ops.tabStaleHarga', { count: sec.staleHarga.length })}
                columns={staleColumns}
                rows={sec.staleHarga}
                getRowKey={(r) => r.flagId}
                emptyTitle={t('admin.report.ops.emptyTitle')}
              />
            </div>
          ),
        },
        {
          value: 'itemNonaktifTarifBeda',
          label: t('admin.report.ops.tabNonaktifTarif', {
            count: sec.itemNonaktifTarifBeda.length,
          }),
          content: (
            <div className="mt-4">
              <DataTableCmp10
                caption={t('admin.report.ops.tabNonaktifTarif', {
                  count: sec.itemNonaktifTarifBeda.length,
                })}
                columns={flagLineColumns}
                rows={sec.itemNonaktifTarifBeda}
                getRowKey={(r) => r.flagId}
                emptyTitle={t('admin.report.ops.emptyTitle')}
              />
            </div>
          ),
        },
        {
          value: 'selisihHitung',
          label: t('admin.report.ops.tabSelisihHitung', { count: sec.selisihHitung.length }),
          content: (
            <div className="mt-4">
              <DataTableCmp10
                caption={t('admin.report.ops.tabSelisihHitung', {
                  count: sec.selisihHitung.length,
                })}
                columns={selisihColumns}
                rows={sec.selisihHitung}
                getRowKey={(r) => r.flagId}
                emptyTitle={t('admin.report.ops.emptyTitle')}
              />
            </div>
          ),
        },
        {
          value: 'nomorKonflik',
          label: t('admin.report.ops.tabNomorKonflik', { count: sec.nomorKonflik.length }),
          content: (
            <div className="mt-4">
              <DataTableCmp10
                caption={t('admin.report.ops.tabNomorKonflik', {
                  count: sec.nomorKonflik.length,
                })}
                columns={konflikColumns}
                rows={sec.nomorKonflik}
                getRowKey={(r) => r.flagId}
                emptyTitle={t('admin.report.ops.emptyTitle')}
              />
            </div>
          ),
        },
        {
          value: 'gapInvoice',
          label: t('admin.report.ops.tabGapInvoice', { count: sec.gapInvoice.length }),
          content: (
            <div className="mt-4">
              <DataTableCmp10
                caption={t('admin.report.ops.tabGapInvoice', { count: sec.gapInvoice.length })}
                columns={gapColumns}
                rows={sec.gapInvoice}
                getRowKey={(r) => r.gapId}
                emptyTitle={t('admin.report.ops.emptyTitle')}
              />
            </div>
          ),
        },
        {
          value: 'attention',
          label: t('admin.report.ops.tabAttention', { count: sec.attention.length }),
          content: (
            <div className="mt-4">
              <DataTableCmp10
                caption={t('admin.report.ops.tabAttention', { count: sec.attention.length })}
                columns={attentionColumns}
                rows={sec.attention}
                getRowKey={(r) => r.attentionId}
                emptyTitle={t('admin.report.ops.emptyTitle')}
              />
            </div>
          ),
        },
        {
          value: 'itemTidakTersedia',
          label: t('admin.report.ops.tabItemUnavailable', {
            count: sec.itemTidakTersedia.length,
          }),
          content: (
            <div className="mt-4">
              <DataTableCmp10
                caption={t('admin.report.ops.tabItemUnavailable', {
                  count: sec.itemTidakTersedia.length,
                })}
                columns={unavailableColumns}
                rows={sec.itemTidakTersedia}
                getRowKey={(r) => r.flagId}
                emptyTitle={t('admin.report.ops.emptyTitle')}
              />
            </div>
          ),
        },
        {
          value: 'tanpaResep',
          label: t('admin.report.ops.tabNoRecipe', { count: sec.tanpaResep.length }),
          content: (
            <div className="mt-4">
              <DataTableCmp10
                caption={t('admin.report.ops.tabNoRecipe', { count: sec.tanpaResep.length })}
                columns={noRecipeColumns}
                rows={sec.tanpaResep}
                getRowKey={(r) => r.flagId}
                emptyTitle={t('admin.report.ops.noRecipeEmpty')}
              />
            </div>
          ),
        },
        {
          value: 'openPrice',
          label: t('admin.report.ops.tabOpenPrice', { count: sec.openPrice.length }),
          content: (
            <div className="mt-4">
              <DataTableCmp10
                caption={t('admin.report.ops.tabOpenPrice', { count: sec.openPrice.length })}
                columns={openPriceColumns}
                rows={sec.openPrice}
                getRowKey={(r) => r.saleLineId}
                emptyTitle={t('admin.report.ops.emptyTitle')}
              />
            </div>
          ),
        },
        ...(fnbEnabled
          ? [
              {
                value: 'orphanBills',
                label: t('admin.report.ops.tabOrphanBills', { count: sec.orphanBills.length }),
                content: (
                  <div className="mt-4">
                    <BillReportTable mode="ORPHAN" orphanRows={sec.orphanBills} />
                  </div>
                ),
              },
              {
                value: 'duplicateBills',
                label: t('admin.report.ops.tabDuplicateBills', {
                  count: sec.duplicateBills.length,
                }),
                content: (
                  <div className="mt-4">
                    <BillReportTable mode="DUPLICATE" duplicateRows={sec.duplicateBills} />
                  </div>
                ),
              },
            ]
          : []),
        ...(sec.fnbOnRetail.length > 0
          ? [
              {
                value: 'fnbOnRetail',
                label: t('admin.report.ops.tabFnbOnRetail', { count: sec.fnbOnRetail.length }),
                content: (
                  <div className="mt-4 flex flex-col gap-3">
                    <p className="text-body-sm text-ink-soft">
                      {t('admin.report.ops.fnbOnRetailHint')}
                    </p>
                    <DataTableCmp10
                      caption={t('admin.report.ops.tabFnbOnRetail', {
                        count: sec.fnbOnRetail.length,
                      })}
                      columns={fnbOnRetailColumns}
                      rows={sec.fnbOnRetail}
                      getRowKey={(r) => r.flagId}
                      emptyTitle={t('admin.report.ops.emptyTitle')}
                    />
                  </div>
                ),
              },
            ]
          : []),
      ]
    : []

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-h1 font-semibold text-ink">{t('admin.report.ops.title')}</h1>

      <ReportFilters
        outlets={outletsQuery.data ?? []}
        selectedOutletId={selectedOutletId}
        from={from}
        to={to}
        loading={reportQuery.isFetching || exportMut.isPending}
        busy={isBusy}
        onOutletChange={setSelectedOutletId}
        onFromChange={setFrom}
        onToChange={setTo}
        onSubmit={() => {
          setAppliedFilter({ outletId: selectedOutletId, from, to })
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

      {sec ? (
        <Tabs
          items={tabItems}
          value={activeTab}
          onValueChange={setActiveTab}
          size="md"
          ariaLabel={t('admin.report.ops.tabsLabel')}
        />
      ) : null}
    </div>
  )
}
