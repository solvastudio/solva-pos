import { useTranslation } from 'react-i18next'
import type { DataTableColumn } from '~/components/ui'
import { useKeepPreviousQuery } from '~/hooks/use-keep-previous-query'
import {
  stockDocListQueryOf,
  type StockDocListSearch,
  type StockDocSearchPatch,
} from '~/lib/filters/stock-docs'
import { grrPageQueryOptions } from '~/queries/stock.queries'
import { StockDocListView } from './StockDocListView'
import { stockDocRows, useSupplierDocPage } from './stock-doc-page'
import type { GrrListRowView } from './stock-doc-types'

export interface GrrListPageProps {
  search: StockDocListSearch
  onSearchChange: (patch: StockDocSearchPatch) => void
}

export function GrrListPage({ search, onSearchChange }: GrrListPageProps) {
  const { t } = useTranslation()
  const doc = useSupplierDocPage<GrrListRowView>('purchase-returns')
  const { query, busy } = useKeepPreviousQuery(
    grrPageQueryOptions(doc.slug, stockDocListQueryOf(search, doc.outletId)),
  )

  const columns: readonly DataTableColumn<GrrListRowView>[] = [
    doc.docNoColumn(),
    doc.dateColumn,
    doc.outletColumn,
    { id: 'grDocNo', header: t('admin.stock.gra.grRef'), cell: (r) => r.grDocNo },
    { id: 'supplier', header: t('admin.stock.gr.supplier'), cell: (r) => doc.supplierName(r.supplierId) },
    doc.statusColumn,
  ]

  return (
    <StockDocListView<GrrListRowView>
      {...doc.viewProps}
      {...stockDocRows(query, busy)}
      idPrefix="grr"
      caption={t('admin.stock.tabPurchaseReturns')}
      newLabel={t('admin.stock.grr.newAction')}
      search={search}
      onSearchChange={onSearchChange}
      columns={columns}
    />
  )
}
