import { useQuery } from '@tanstack/react-query'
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
import { formatBusinessDate, formatMoney, toMoney } from '~/lib/kernel'
import { grPageQueryOptions, stockSuppliersQueryOptions } from '~/queries/stock.queries'
import { StockDocListView } from './StockDocListView'
import { useStockOutletFilter } from './stock-docs-context'
import type { GrRow } from './stock-doc-types'
import {
  formatOutletName,
  stockDocStatusChip,
  stockDocStatusLabel,
  useOutletOptions,
} from './stock-shared'

export interface ReceiptsListPageProps {
  search: StockDocListSearch
  onSearchChange: (patch: StockDocSearchPatch) => void
}

/** List of goods receipts (SCR-A06). Filters and the page live in the URL; the outlet filter is local. */
export function ReceiptsListPage({ search, onSearchChange }: ReceiptsListPageProps) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const translate = useTranslate()
  const { slug } = useCurrentTenant()
  const outlets = useOutletOptions()
  const back = useCurrentBack()
  const [outletId, setOutletId] = useStockOutletFilter()

  const suppliersQuery = useQuery(stockSuppliersQueryOptions(slug, true))
  const suppliers = suppliersQuery.data ?? []
  const { query: listQuery, busy } = useKeepPreviousQuery(
    grPageQueryOptions(slug, stockDocListQueryOf(search, outletId)),
  )
  const rows = listQuery.data?.rows ?? []

  const outletLabel = (id: string) => formatOutletName(outlets, id, t('admin.stock.otherOutlet'))
  const supplierLabel = (id: string) => suppliers.find((s) => s.id === id)?.name ?? t('common.dash')

  const columns: readonly DataTableColumn<GrRow>[] = [
    {
      id: 'docNo',
      header: t('admin.stock.colDocNo'),
      cell: (r) => (
        <span className="inline-flex flex-wrap items-center gap-2">
          <TenantPathLink
            // A draft opens in the form; every other status opens the read-only detail.
            path={r.status === 'DRAFT' ? stockDocEditPath('receipts', r.id) : stockDocDetailPath('receipts', r.id)}
            search={{ back }}
            className="font-mono text-ink-brand hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            {r.docNo}
          </TenantPathLink>
          {r.kind === 'OPENING' ? <Chip status="tag" label={t('admin.stock.opening.badge')} size="sm" /> : null}
        </span>
      ),
    },
    { id: 'date', header: t('admin.stock.colDate'), cell: (r) => formatBusinessDate(r.businessDate, locale) },
    { id: 'outlet', header: t('admin.stock.colOutlet'), cell: (r) => outletLabel(r.outletId) },
    { id: 'supplier', header: t('admin.stock.gr.supplier'), cell: (r) => supplierLabel(r.supplierId) },
    {
      id: 'invoice',
      header: t('admin.stock.gr.invoiceNo'),
      cell: (r) => r.supplierRef ?? t('admin.stock.gr.noInvoiceShort'),
    },
    {
      id: 'total',
      header: t('admin.stock.gr.colInvoiceTotal'),
      align: 'right',
      numeric: true,
      cell: (r) => <span className="font-mono tabular-nums">{formatMoney(toMoney(r.invoiceTotal), locale)}</span>,
    },
    {
      id: 'status',
      header: t('admin.stock.colStatus'),
      cell: (r) => <Chip status={stockDocStatusChip(r.status)} label={stockDocStatusLabel(translate, r.status)} size="sm" />,
    },
  ]

  return (
    <StockDocListView<GrRow>
      type="receipts"
      idPrefix="gr"
      caption={t('admin.stock.grListCaption')}
      newLabel={t('admin.stock.gr.newAction')}
      statuses={['DRAFT', 'POSTED', 'CANCELED']}
      suppliers={suppliers}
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
