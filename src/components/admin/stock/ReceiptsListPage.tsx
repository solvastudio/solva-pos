import { useTranslation } from 'react-i18next'
import { Chip, type DataTableColumn } from '~/components/ui'
import { useKeepPreviousQuery } from '~/hooks/use-keep-previous-query'
import { useLang } from '~/hooks/use-lang'
import {
  stockDocListQueryOf,
  type StockDocListSearch,
  type StockDocSearchPatch,
} from '~/lib/filters/stock-docs'
import { formatMoney, toMoney } from '~/lib/kernel'
import { grPageQueryOptions } from '~/queries/stock.queries'
import { StockDocListView } from './StockDocListView'
import { stockDocRows, useSupplierDocPage } from './stock-doc-page'
import type { GrRow } from './stock-doc-types'

export interface ReceiptsListPageProps {
  search: StockDocListSearch
  onSearchChange: (patch: StockDocSearchPatch) => void
}

/** List of goods receipts (SCR-A06). Filters and the page live in the URL; the outlet filter is local. */
export function ReceiptsListPage({ search, onSearchChange }: ReceiptsListPageProps) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const doc = useSupplierDocPage<GrRow>('receipts')
  const { query, busy } = useKeepPreviousQuery(
    grPageQueryOptions(doc.slug, stockDocListQueryOf(search, doc.outletId)),
  )

  const columns: readonly DataTableColumn<GrRow>[] = [
    doc.docNoColumn((r) =>
      r.kind === 'OPENING' ? <Chip status="tag" label={t('admin.stock.opening.badge')} size="sm" /> : null,
    ),
    doc.dateColumn,
    doc.outletColumn,
    { id: 'supplier', header: t('admin.stock.gr.supplier'), cell: (r) => doc.supplierName(r.supplierId) },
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
    doc.statusColumn,
  ]

  return (
    <StockDocListView<GrRow>
      {...doc.viewProps}
      {...stockDocRows(query, busy)}
      idPrefix="gr"
      caption={t('admin.stock.grListCaption')}
      newLabel={t('admin.stock.gr.newAction')}
      search={search}
      onSearchChange={onSearchChange}
      columns={columns}
    />
  )
}
