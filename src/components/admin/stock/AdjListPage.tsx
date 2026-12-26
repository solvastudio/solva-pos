import { useTranslation } from 'react-i18next'
import { TenantPathLink } from '~/components/layout/TenantLink'
import { Chip, type DataTableColumn } from '~/components/ui'
import { useCurrentBack } from '~/hooks/use-current-back'
import { useTranslate } from '~/hooks/use-translate'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { useKeepPreviousQuery } from '~/hooks/use-keep-previous-query'
import { useLang } from '~/hooks/use-lang'
import { stockDocDetailPath, stockDocEditPath } from '~/lib/admin-nav/stock-docs'
import {
  stockDocListQueryOf,
  type StockDocListSearch,
  type StockDocSearchPatch,
} from '~/lib/filters/stock-docs'
import { formatBusinessDate } from '~/lib/kernel'
import { adjPageQueryOptions } from '~/queries/stock.queries'
import { StockDocListView } from './StockDocListView'
import { useStockOutletFilter } from './stock-docs-context'
import type { AdjListRowView } from './stock-doc-types'
import {
  formatOutletName,
  stockDocStatusChip,
  stockDocStatusLabel,
  useOutletOptions,
} from './stock-shared'

export interface AdjListPageProps {
  search: StockDocListSearch
  onSearchChange: (patch: StockDocSearchPatch) => void
}

export function AdjListPage({ search, onSearchChange }: AdjListPageProps) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const translate = useTranslate()
  const { slug } = useCurrentTenant()
  const outlets = useOutletOptions()
  const back = useCurrentBack()
  const [outletId, setOutletId] = useStockOutletFilter()

  const { query: listQuery, busy } = useKeepPreviousQuery(
    adjPageQueryOptions(slug, stockDocListQueryOf(search, outletId)),
  )
  const rows = listQuery.data?.rows ?? []

  const columns: readonly DataTableColumn<AdjListRowView>[] = [
    {
      id: 'docNo',
      header: t('admin.stock.colDocNo'),
      cell: (r) => (
        <TenantPathLink
          path={r.status === 'DRAFT' ? stockDocEditPath('stock-adjustments', r.id) : stockDocDetailPath('stock-adjustments', r.id)}
          search={{ back }}
          className="font-mono text-ink-brand hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          {r.docNo}
        </TenantPathLink>
      ),
    },
    { id: 'date', header: t('admin.stock.colDate'), cell: (r) => formatBusinessDate(r.businessDate, locale) },
    {
      id: 'outlet',
      header: t('admin.stock.colOutlet'),
      cell: (r) => formatOutletName(outlets, r.outletId, t('admin.stock.otherOutlet')),
    },
    {
      id: 'reason',
      header: t('admin.stock.adj.reasonLabel'),
      cell: (r) => t(`admin.stock.adj.reason.${r.reason}`),
    },
    {
      id: 'lineCount',
      header: t('admin.stock.adj.colLines'),
      align: 'right',
      numeric: true,
      cell: (r) => <span className="font-mono tabular-nums">{r.lineCount}</span>,
    },
    {
      id: 'status',
      header: t('admin.stock.colStatus'),
      cell: (r) => <Chip status={stockDocStatusChip(r.status)} label={stockDocStatusLabel(translate, r.status)} size="sm" />,
    },
  ]

  return (
    <StockDocListView<AdjListRowView>
      type="stock-adjustments"
      idPrefix="adj"
      caption={t('admin.stock.tabStockAdjustments')}
      newLabel={t('admin.stock.adj.newAction')}
      statuses={['DRAFT', 'POSTED', 'CANCELED']}
      search={search}
      outletId={outletId}
      onOutletChange={setOutletId}
      onSearchChange={onSearchChange}
      rows={rows}
      total={listQuery.data?.total ?? 0}
      window={listQuery.data?.window}
      loading={listQuery.isLoading}
      busy={busy}
      columns={columns}
      getRowKey={(r) => r.id}
      back={back}
    />
  )
}
