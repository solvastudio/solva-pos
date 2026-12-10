import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { DataTableCmp10 } from '~/components/admin/reports/DataTableCmp10'
import type { DataTableColumn } from '~/components/ui'
import { listBelowCostFn } from '~/functions/inventory/stock-read.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { useLang } from '~/hooks/use-lang'
import { formatMoney, toMoney } from '~/lib/kernel'
import type { BelowCostRow } from '~/modules/inventory/public'

/** Items sold below their cost price (BR-HPP-021). */
export function BelowCostSection() {
  const { t } = useTranslation()
  const { locale } = useLang()
  const { slug } = useCurrentTenant()
  const query = useQuery({
    queryKey: ['admin', slug, 'stock', 'below-cost'],
    queryFn: () => listBelowCostFn(),
  })
  const money = (n: number) => <span className="font-mono tabular-nums">{formatMoney(toMoney(n), locale)}</span>

  const columns: readonly DataTableColumn<BelowCostRow>[] = [
    {
      id: 'item',
      header: t('admin.stock.colItem'),
      cell: (r) => (
        <span>
          <span className="font-mono">{r.skuCode}</span> — {r.productName}
        </span>
      ),
    },
    { id: 'outlet', header: t('admin.stock.colOutlet'), cell: (r) => r.outletName },
    { id: 'uom', header: t('admin.stock.opening.unit'), cell: (r) => r.uomCode },
    { id: 'price', header: t('admin.attention.losses.colPrice'), align: 'right', numeric: true, cell: (r) => money(r.netPrice) },
    { id: 'cost', header: t('admin.attention.losses.colCost'), align: 'right', numeric: true, cell: (r) => money(r.cost) },
    {
      id: 'diff',
      header: t('admin.attention.losses.colDiff'),
      align: 'right',
      numeric: true,
      cell: (r) => money(r.netPrice - r.cost),
    },
  ]

  return (
    <div className="flex flex-col gap-4">
      <p className="text-body-sm text-ink-soft">{t('admin.attention.losses.intro')}</p>
      {query.isError ? (
        <p role="alert" className="text-body text-danger-ink">
          {t('admin.stock.loadFailed')}
        </p>
      ) : null}
      <DataTableCmp10
        caption={t('admin.attention.tabLosses')}
        columns={columns}
        rows={query.data ?? []}
        loading={query.isPending}
        getRowKey={(r) => `${r.outletId}:${r.skuId}:${r.uomId}`}
        emptyTitle={t('admin.attention.losses.empty')}
      />
    </div>
  )
}
