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
import { formatBusinessDate, formatQtyText } from '~/lib/kernel'
import { productionPageQueryOptions } from '~/queries/stock.queries'
import { StockDocListView } from './StockDocListView'
import { useStockOutletFilter } from './stock-docs-context'
import type { ProductionListRowView } from './stock-doc-types'
import {
  formatOutletName,
  stockDocStatusChip,
  stockDocStatusLabel,
  useOutletOptions,
} from './stock-shared'

export interface ProductionListPageProps {
  search: StockDocListSearch
  onSearchChange: (patch: StockDocSearchPatch) => void
}

export function ProductionListPage({ search, onSearchChange }: ProductionListPageProps) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const translate = useTranslate()
  const { slug } = useCurrentTenant()
  const outlets = useOutletOptions()
  const back = useCurrentBack()
  const [outletId, setOutletId] = useStockOutletFilter()

  const { query: listQuery, busy } = useKeepPreviousQuery(
    productionPageQueryOptions(slug, stockDocListQueryOf(search, outletId)),
  )
  const rows = listQuery.data?.rows ?? []

  const columns: readonly DataTableColumn<ProductionListRowView>[] = [
    {
      id: 'docNo',
      header: t('admin.stock.colDocNo'),
      cell: (r) => (
        <TenantPathLink
          path={
            r.status === 'DRAFT'
              ? stockDocEditPath('production-orders', r.id)
              : stockDocDetailPath('production-orders', r.id)
          }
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
      id: 'output',
      header: t('admin.stock.production.colOutput'),
      cell: (r) => r.outputName,
    },
    {
      id: 'outputQty',
      header: t('admin.stock.production.colOutputQty'),
      align: 'right',
      numeric: true,
      cell: (r) => (
        <span className="font-mono tabular-nums">{`${formatQtyText(r.outputQty, locale)} ${r.baseUomCode}`}</span>
      ),
    },
    {
      id: 'status',
      header: t('admin.stock.colStatus'),
      cell: (r) => (
        <Chip
          status={stockDocStatusChip(r.status)}
          label={stockDocStatusLabel(translate, r.status)}
          size="sm"
        />
      ),
    },
  ]

  return (
    <StockDocListView<ProductionListRowView>
      type="production-orders"
      idPrefix="prod"
      caption={t('admin.stock.production.listCaption')}
      newLabel={t('admin.stock.production.newAction')}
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
