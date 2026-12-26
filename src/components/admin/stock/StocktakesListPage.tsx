import { useTranslation } from 'react-i18next'
import { TenantPathLink } from '~/components/layout/TenantLink'
import { Chip, type DataTableColumn } from '~/components/ui'
import { useCurrentBack } from '~/hooks/use-current-back'
import { useTranslate } from '~/hooks/use-translate'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { useKeepPreviousQuery } from '~/hooks/use-keep-previous-query'
import { useLang } from '~/hooks/use-lang'
import { stockDocDetailPath } from '~/lib/admin-nav/stock-docs'
import {
  stockDocListQueryOf,
  type StockDocListSearch,
  type StockDocSearchPatch,
} from '~/lib/filters/stock-docs'
import { formatBusinessDate } from '~/lib/kernel'
import { stocktakesPageQueryOptions } from '~/queries/stock.queries'
import { StockDocListView } from './StockDocListView'
import { useStockOutletFilter } from './stock-docs-context'
import type { StocktakeRow } from './stock-doc-types'
import {
  formatOutletName,
  stockDocStatusChip,
  stockDocStatusLabel,
  useOutletOptions,
} from './stock-shared'

export interface StocktakesListPageProps {
  search: StockDocListSearch
  onSearchChange: (patch: StockDocSearchPatch) => void
}

export function StocktakesListPage({ search, onSearchChange }: StocktakesListPageProps) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const translate = useTranslate()
  const { slug } = useCurrentTenant()
  const outlets = useOutletOptions()
  const back = useCurrentBack()
  const [outletId, setOutletId] = useStockOutletFilter()

  const { query: listQuery, busy } = useKeepPreviousQuery(
    stocktakesPageQueryOptions(slug, stockDocListQueryOf(search, outletId)),
  )
  const rows = listQuery.data?.rows ?? []

  const columns: readonly DataTableColumn<StocktakeRow>[] = [
    {
      id: 'docNo',
      header: t('admin.stock.colDocNo'),
      cell: (r) => (
        <TenantPathLink
          // All statuses open the detail page (Counting and Posting are reached from there).
          path={stockDocDetailPath('stocktakes', r.id)}
          search={{ back }}
          className="font-mono text-ink-brand hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          {r.docNo}
        </TenantPathLink>
      ),
    },
    {
      id: 'outlet',
      header: t('admin.stock.colOutlet'),
      cell: (r) => formatOutletName(outlets, r.outletId, t('admin.stock.otherOutlet')),
    },
    { id: 'date', header: t('admin.stock.colDate'), cell: (r) => formatBusinessDate(r.businessDate, locale) },
    {
      id: 'status',
      header: t('admin.stock.colStatus'),
      cell: (r) => (
        <div className="flex flex-col items-start gap-1">
          <Chip status={stockDocStatusChip(r.status)} label={stockDocStatusLabel(translate, r.status)} size="sm" />
          {r.status === 'CANCELED' && r.cancelReason ? (
            <span className="text-caption text-ink-soft">
              {t('admin.stock.cancel.reasonShown', { reason: r.cancelReason })}
            </span>
          ) : null}
        </div>
      ),
    },
  ]

  return (
    <StockDocListView<StocktakeRow>
      type="stocktakes"
      idPrefix="sto"
      caption={t('admin.stock.stocktakeListCaption')}
      newLabel={t('admin.stock.stocktakeFormTitle')}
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
