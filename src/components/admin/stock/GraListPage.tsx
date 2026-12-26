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
import { formatBusinessDate, formatMoney, toMoney, type LocaleId } from '~/lib/kernel'
import { graPageQueryOptions, stockSuppliersQueryOptions } from '~/queries/stock.queries'
import { StockDocListView } from './StockDocListView'
import { useStockOutletFilter } from './stock-docs-context'
import type { GraListRowView } from './stock-doc-types'
import {
  formatOutletName,
  stockDocStatusChip,
  stockDocStatusLabel,
  useOutletOptions,
} from './stock-shared'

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
  const translate = useTranslate()
  const { slug } = useCurrentTenant()
  const outlets = useOutletOptions()
  const back = useCurrentBack()
  const [outletId, setOutletId] = useStockOutletFilter()

  const suppliersQuery = useQuery(stockSuppliersQueryOptions(slug, true))
  const suppliers = suppliersQuery.data ?? []
  const { query: listQuery, busy } = useKeepPreviousQuery(
    graPageQueryOptions(slug, stockDocListQueryOf(search, outletId)),
  )
  const rows = listQuery.data?.rows ?? []

  const dash = t('common.dash')
  const columns: readonly DataTableColumn<GraListRowView>[] = [
    {
      id: 'docNo',
      header: t('admin.stock.colDocNo'),
      cell: (r) => (
        <TenantPathLink
          path={r.status === 'DRAFT' ? stockDocEditPath('gr-adjustments', r.id) : stockDocDetailPath('gr-adjustments', r.id)}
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
    {
      id: 'status',
      header: t('admin.stock.colStatus'),
      cell: (r) => <Chip status={stockDocStatusChip(r.status)} label={stockDocStatusLabel(translate, r.status)} size="sm" />,
    },
  ]

  return (
    <StockDocListView<GraListRowView>
      type="gr-adjustments"
      idPrefix="gra"
      caption={t('admin.stock.tabGrAdjustments')}
      newLabel={t('admin.stock.gra.newAction')}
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
