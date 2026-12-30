import { useMutation, useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { useLang } from '~/hooks/use-lang'
import { BusyRegion } from '~/components/admin/BusyRegion'
import { BillReportTable } from '~/components/admin/fnb/BillReportTable'
import { DataTableCmp10 } from '~/components/admin/reports/DataTableCmp10'
import { ReportRangeNote } from '~/components/admin/reports/ReportRangeNote'
import {
  buildOperationsTabRules,
  OPERATIONS_TAB_IDS,
  type OperationsTabId,
} from '~/components/admin/reports/operations-tabs'
import { useOpsReportColumns } from '~/components/admin/reports/ops-report-columns'
import { ReportToolbar } from '~/components/admin/reports/ReportToolbar'
import { downloadReportCsvFile } from '~/components/admin/reports/report-download'
import { Tabs, useToast, type TabItem } from '~/components/ui'
import { listOutletOptionsFn } from '~/functions/identity/org.fn'
import { exportReportCsvFn, getOpsReportFn } from '~/functions/reporting/reports.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { useKeepPreviousQuery } from '~/hooks/use-keep-previous-query'
import { useReportRangeDraft } from '~/hooks/use-report-range-draft'
import { useUrlTab } from '~/hooks/use-url-tab'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { tabSearchShape, tabSearchValue } from '~/lib/admin-nav/tabs'
import { dropUnusableRange, reportRangeShape } from '~/lib/filters/reports'
import { businessTypeAllowsFnb } from '~/modules/identity/shared'
import type { OpsReportSections } from '~/modules/reporting/shared'

const operationsSearchSchema = z
  .object({ ...tabSearchShape(OPERATIONS_TAB_IDS), ...reportRangeShape })
  .transform(dropUnusableRange)

// `staleHarga` is the first and default tab, so `?tab=staleHarga` is not written to the URL.
const canonicalOperationsSearch = canonicalSearchGuard({ tab: 'staleHarga' })

export const Route = createFileRoute('/$tenant/admin/_authed/reports/operations')({
  validateSearch: operationsSearchSchema,
  beforeLoad: (ctx) => {
    adminGuard('reportOperations')(ctx)
    canonicalOperationsSearch(ctx)
  },
  component: AdminOperationsReportPage,
})

function AdminOperationsReportPage() {
  const { t } = useTranslation()
  const { locale } = useLang()
  const { slug } = useCurrentTenant()
  const toast = useToast()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const { session } = Route.useRouteContext()
  // RETAIL tenants do not use F&B bills; the two bill tabs are hidden for them.
  const fnbEnabled = businessTypeAllowsFnb(session?.businessType ?? 'BOTH')

  const [selectedOutletId, setSelectedOutletId] = useState('')

  const range = useReportRangeDraft({
    from: search.from,
    to: search.to,
    onApply: ({ from, to }) => {
      void navigate({ search: (prev) => ({ tab: prev.tab, from, to }), replace: true })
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
    queryKey: ['admin', slug, 'report-ops', { outletId: selectedOutletId, from: search.from, to: search.to }],
    queryFn: () => getOpsReportFn({ data: filter }),
  })

  const exportMut = useMutation({
    mutationFn: () =>
      exportReportCsvFn({
        data: { kind: 'operations', filter },
      }),
    onSuccess: (res) => {
      if (!res.ok) {
        toast.show({ tone: 'warning', message: t(res.errorKey) })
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
    voidReturColumns,
    gapColumns,
    attentionColumns,
    unavailableColumns,
    noRecipeColumns,
    fnbOnRetailColumns,
    inactiveShiftColumns,
    openPriceColumns,
  } = useOpsReportColumns(locale)

  const sec = rpt?.sections
  const isCut = (name: keyof OpsReportSections) => rpt?.truncatedSections.includes(name) ?? false

  const tabRules = buildOperationsTabRules({
    fnbEnabled,
    fnbOnRetailCount: sec?.fnbOnRetail.length,
    inactiveShiftCount: sec?.inactiveShifts.length,
  })
  const { activeTab, setActiveTab } = useUrlTab<OperationsTabId>({
    rules: tabRules,
    requested: search.tab,
    onNavigate: (next) => {
      void navigate({ search: (prev) => ({ ...prev, tab: next }) })
    },
    onFallback: (to) => {
      void navigate({
        search: (prev) => ({ ...prev, tab: tabSearchValue(tabRules, to) }),
        replace: true,
      })
      toast.show({ tone: 'info', message: t('admin.report.ops.tabNotApplicable') })
    },
  })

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
                truncated={isCut('staleHarga')}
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
                truncated={isCut('itemNonaktifTarifBeda')}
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
                truncated={isCut('selisihHitung')}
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
                truncated={isCut('nomorKonflik')}
                getRowKey={(r) => r.flagId}
                emptyTitle={t('admin.report.ops.emptyTitle')}
              />
            </div>
          ),
        },
        {
          value: 'voidDenganRetur',
          label: t('admin.report.ops.tabVoidDenganRetur', { count: sec.voidDenganRetur.length }),
          content: (
            <div className="mt-4">
              <DataTableCmp10
                caption={t('admin.report.ops.tabVoidDenganRetur', {
                  count: sec.voidDenganRetur.length,
                })}
                columns={voidReturColumns}
                rows={sec.voidDenganRetur}
                truncated={isCut('voidDenganRetur')}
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
                truncated={isCut('gapInvoice')}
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
                truncated={isCut('attention')}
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
                truncated={isCut('itemTidakTersedia')}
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
                truncated={isCut('tanpaResep')}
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
                truncated={isCut('openPrice')}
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
                    <BillReportTable
                      mode="ORPHAN"
                      orphanRows={sec.orphanBills}
                      truncated={isCut('orphanBills')}
                    />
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
                    <BillReportTable
                      mode="DUPLICATE"
                      duplicateRows={sec.duplicateBills}
                      truncated={isCut('duplicateBills')}
                    />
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
                      truncated={isCut('fnbOnRetail')}
                      getRowKey={(r) => r.flagId}
                      emptyTitle={t('admin.report.ops.emptyTitle')}
                    />
                  </div>
                ),
              },
            ]
          : []),
        ...(sec.inactiveShifts.length > 0
          ? [
              {
                value: 'inactiveShifts',
                label: t('admin.report.ops.tabInactiveShifts', {
                  count: sec.inactiveShifts.length,
                }),
                content: (
                  <div className="mt-4 flex flex-col gap-3">
                    <p className="text-body-sm text-ink-soft">
                      {t('admin.report.ops.inactiveShiftsHint')}
                    </p>
                    <DataTableCmp10
                      caption={t('admin.report.ops.tabInactiveShifts', {
                        count: sec.inactiveShifts.length,
                      })}
                      columns={inactiveShiftColumns}
                      rows={sec.inactiveShifts}
                      truncated={isCut('inactiveShifts')}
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

      <ReportToolbar
        outlets={outletsQuery.data ?? []}
        selectedOutletId={selectedOutletId}
        onOutletChange={setSelectedOutletId}
        range={range}
        query={reportQuery}
        exporting={exportMut.isPending}
        busy={isBusy}
        onExportCsv={() => exportMut.mutate()}
      />

      {sec && rpt ? (
        <BusyRegion busy={refreshing} className="flex flex-col gap-4">
          <ReportRangeNote range={rpt.range} outlets={outletsQuery.data ?? []} />
          <Tabs
            items={tabItems}
            value={activeTab ?? 'staleHarga'}
            onValueChange={setActiveTab}
            size="md"
            ariaLabel={t('admin.report.ops.tabsLabel')}
          />
        </BusyRegion>
      ) : null}
    </div>
  )
}
