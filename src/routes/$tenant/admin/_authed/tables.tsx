import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { BillReportTable } from '~/components/admin/fnb/BillReportTable'
import { TablesTable } from '~/components/admin/fnb/TablesTable'
import {
  buildTablesTabRules,
  TABLES_TAB_IDS,
  TABLES_TAB_TITLE_KEYS,
  type TablesTabId,
} from '~/components/admin/fnb/tables-tabs'
import { ReportRangeNote } from '~/components/admin/reports/ReportRangeNote'
import { Tabs, type TabItem } from '~/components/ui'
import { getOpsReportFn } from '~/functions/reporting/reports.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { useUrlTab } from '~/hooks/use-url-tab'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { tabGuard, tabSearchShape } from '~/lib/admin-nav/tabs'
import { fnbTablesQueryOptions } from '~/queries/fnb.queries'
import { outletOptionsQueryOptions } from '~/queries/identity.queries'

const tablesSearchSchema = z.object(tabSearchShape(TABLES_TAB_IDS))

// `master` is the default tab, so `?tab=master` is not written to the URL.
const canonicalTablesSearch = canonicalSearchGuard({ tab: 'master' })

export const Route = createFileRoute('/$tenant/admin/_authed/tables')({
  validateSearch: tablesSearchSchema,
  staticData: { tabTitleKeys: TABLES_TAB_TITLE_KEYS },
  beforeLoad: (ctx) => {
    adminGuard('tables')(ctx)
    tabGuard<TablesTabId>('tables', buildTablesTabRules)(ctx)
    canonicalTablesSearch(ctx)
  },
  loader: async ({ params, context }) => {
    await Promise.all([
      context.queryClient.ensureQueryData(fnbTablesQueryOptions(params.tenant)),
      context.queryClient.ensureQueryData(outletOptionsQueryOptions(params.tenant)),
    ])
  },
  component: TablesAdminPage,
})

function TablesAdminPage() {
  const { t } = useTranslation()
  const { slug } = useCurrentTenant()
  const { session } = Route.useRouteContext()
  const { data: tables = [], isLoading } = useQuery(fnbTablesQueryOptions(slug))
  const { data: outlets = [] } = useQuery(outletOptionsQueryOptions(slug))
  const canViewReports = Boolean(session?.permissions.includes('report.view'))
  const { tab: requestedTab } = Route.useSearch()
  const navigate = Route.useNavigate()
  const { activeTab: tab, setActiveTab } = useUrlTab<TablesTabId>({
    rules: buildTablesTabRules(session?.permissions ?? []),
    requested: requestedTab,
    onNavigate: (next) => {
      void navigate({ search: (prev) => ({ ...prev, tab: next }) })
    },
  })
  const opsQuery = useQuery({
    queryKey: ['admin', slug, 'tables-bill-report'],
    enabled: canViewReports && tab === 'bills',
    queryFn: () => getOpsReportFn({ data: { outletIds: [], groupBy: 'DAY' } }),
  })
  const sec = opsQuery.data && opsQuery.data.ok ? opsQuery.data.data.sections : null

  const tabItems: TabItem[] = [
    {
      value: 'master',
      label: t('admin.tables.masterTab'),
      content: (
        <div className="mt-4">
          <TablesTable tenantSlug={slug} outlets={outlets} tables={tables} loading={isLoading} />
        </div>
      ),
    },
    ...(canViewReports
      ? [
          {
            value: 'bills',
            label: t('admin.tables.anomalyTab'),
            content: (
              <div className="mt-4 flex flex-col gap-6">
                {opsQuery.data && opsQuery.data.ok ? (
                  <ReportRangeNote range={opsQuery.data.data.range} outlets={outlets} />
                ) : null}
                <BillReportTable
                  mode="ORPHAN"
                  orphanRows={sec?.orphanBills ?? []}
                  loading={opsQuery.isLoading}
                />
                <BillReportTable
                  mode="DUPLICATE"
                  duplicateRows={sec?.duplicateBills ?? []}
                  loading={opsQuery.isLoading}
                />
              </div>
            ),
          },
        ]
      : []),
  ]

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-h1 font-semibold text-ink">{t('admin.tables.title')}</h1>
        <p className="mt-1 text-body text-ink-soft">{t('admin.tables.subtitle')}</p>
      </div>

      <Tabs
        items={tabItems}
        value={tab ?? 'master'}
        onValueChange={setActiveTab}
        size="md"
        ariaLabel={t('admin.tables.tabsLabel')}
      />
    </div>
  )
}
