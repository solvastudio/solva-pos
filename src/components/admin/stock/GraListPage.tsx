import { useTranslation } from 'react-i18next'
import type { DataTableColumn } from '~/components/ui'
import { useKeepPreviousQuery } from '~/hooks/use-keep-previous-query'
import { useLang } from '~/hooks/use-lang'
import {
  stockDocListQueryOf,
  type StockDocListSearch,
  type StockDocSearchPatch,
} from '~/lib/filters/stock-docs'
import { formatMoney, toMoney, type LocaleId } from '~/lib/kernel'
import { graPageQueryOptions } from '~/queries/stock.queries'
import { StockDocListView } from './StockDocListView'
import { stockDocRows, useSupplierDocPage } from './stock-doc-page'
import type { GraListRowView } from './stock-doc-types'

export interface GraListPageProps {
  search: StockDocListSearch
  canViewCost: boolean
  onSearchChange: (patch: StockDocSearchPatch) => void
}

function formatSigned(n: number, locale: LocaleId): string {
  const formatted = formatMoney(toMoney(n), locale)
  return n > 0 ? `+${formatted}` : formatted
}

export function GraListPage({ search, canViewCost, onSearchChange }: GraListPageProps) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const doc = useSupplierDocPage<GraListRowView>('gr-adjustments')
  const { query, busy } = useKeepPreviousQuery(
    graPageQueryOptions(doc.slug, stockDocListQueryOf(search, doc.outletId)),
  )

  const dash = t('common.dash')
  const columns: readonly DataTableColumn<GraListRowView>[] = [
    doc.docNoColumn(),
    doc.dateColumn,
    doc.outletColumn,
    { id: 'grDocNo', header: t('admin.stock.gra.grRef'), cell: (r) => r.grDocNo },
    {
      id: 'reason',
      header: t('admin.stock.gra.reasonLabel'),
      cell: (r) => t(`admin.stock.gra.reason.${r.reason}`),
    },
    ...(canViewCost
      ? [
          {
            id: 'costDelta',
            header: t('admin.stock.gra.colTotalCostDelta'),
            align: 'right' as const,
            numeric: true,
            cell: (r: GraListRowView) => (
              <span className="font-mono tabular-nums">
                {r.totalCostDelta !== null ? formatSigned(r.totalCostDelta, locale) : dash}
              </span>
            ),
          },
        ]
      : []),
    doc.statusColumn,
  ]

  return (
    <StockDocListView<GraListRowView>
      {...doc.viewProps}
      {...stockDocRows(query, busy)}
      idPrefix="gra"
      caption={t('admin.stock.tabGrAdjustments')}
      newLabel={t('admin.stock.gra.newAction')}
      search={search}
      onSearchChange={onSearchChange}
      columns={columns}
    />
  )
}
