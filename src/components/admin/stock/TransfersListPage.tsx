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
import { transfersPageQueryOptions } from '~/queries/stock.queries'
import { StockDocListView } from './StockDocListView'
import { useStockOutletFilter } from './stock-docs-context'
import type { TransferRow } from './stock-doc-types'
import {
  formatOutletName,
  stockDocStatusChip,
  stockDocStatusLabel,
  useOutletOptions,
  useTransferDestinations,
} from './stock-shared'

export interface TransfersListPageProps {
  search: StockDocListSearch
  onSearchChange: (patch: StockDocSearchPatch) => void
}

export function TransfersListPage({ search, onSearchChange }: TransfersListPageProps) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const translate = useTranslate()
  const { slug } = useCurrentTenant()
  const outlets = useOutletOptions()
  const destinations = useTransferDestinations()
  const back = useCurrentBack()
  const [outletId, setOutletId] = useStockOutletFilter()

  const { query: listQuery, busy } = useKeepPreviousQuery(
    transfersPageQueryOptions(slug, stockDocListQueryOf(search, outletId)),
  )
  const rows = listQuery.data?.rows ?? []

  const outletLabel = (id: string) =>
    formatOutletName([...destinations, ...outlets], id, t('admin.stock.otherOutlet'))

  const columns: readonly DataTableColumn<TransferRow>[] = [
    {
      id: 'docNo',
      header: t('admin.stock.colDocNo'),
      cell: (r) => (
        <TenantPathLink
          path={stockDocDetailPath('transfers', r.id)}
          search={{ back }}
          className="font-mono text-ink-brand hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          {r.docNo}
        </TenantPathLink>
      ),
    },
    {
      id: 'route',
      header: t('admin.stock.colRoute'),
      cell: (r) => `${outletLabel(r.fromOutletId)} → ${outletLabel(r.toOutletId)}`,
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
    <StockDocListView<TransferRow>
      type="transfers"
      idPrefix="trf"
      caption={t('admin.stock.transferListCaption')}
      newLabel={t('admin.stock.transferFormTitle')}
      statuses={['DRAFT', 'SENT', 'RECEIVED', 'CANCELED']}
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
