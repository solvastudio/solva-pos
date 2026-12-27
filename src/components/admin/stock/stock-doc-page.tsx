import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { TenantPathLink } from '~/components/layout/TenantLink'
import { Chip, type DataTableColumn } from '~/components/ui'
import { useCurrentBack } from '~/hooks/use-current-back'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { useLang } from '~/hooks/use-lang'
import { useTranslate } from '~/hooks/use-translate'
import { stockDocDetailPath, stockDocEditPath, type StockDocTypeId } from '~/lib/admin-nav/stock-docs'
import type { DocDateWindow } from '~/lib/contracts/inventory'
import { formatBusinessDate } from '~/lib/kernel'
import { stockSuppliersQueryOptions } from '~/queries/stock.queries'
import { useStockOutletFilter } from './stock-docs-context'
import { formatOutletName, stockDocStatusChip, stockDocStatusLabel, useOutletOptions } from './stock-shared'

interface StockDocRow {
  readonly id: string
  readonly docNo: string
  readonly status: Parameters<typeof stockDocStatusChip>[0]
  readonly businessDate: string
  readonly outletId: string
}

/** What the supplier document lists (receipts, adjustments, returns) share. */
export function useSupplierDocPage<Row extends StockDocRow>(type: StockDocTypeId) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const translate = useTranslate()
  const { slug } = useCurrentTenant()
  const outlets = useOutletOptions()
  const back = useCurrentBack()
  const [outletId, setOutletId] = useStockOutletFilter()
  const suppliers = useQuery(stockSuppliersQueryOptions(slug, true)).data ?? []

  const docNoColumn = (badge?: (row: Row) => ReactNode): DataTableColumn<Row> => ({
    id: 'docNo',
    header: t('admin.stock.colDocNo'),
    cell: (r) => (
      <span className="inline-flex flex-wrap items-center gap-2">
        <TenantPathLink
          // A draft opens in the form; every other status opens the read-only detail.
          path={r.status === 'DRAFT' ? stockDocEditPath(type, r.id) : stockDocDetailPath(type, r.id)}
          search={{ back }}
          className="font-mono text-ink-brand hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          {r.docNo}
        </TenantPathLink>
        {badge?.(r)}
      </span>
    ),
  })
  const dateColumn: DataTableColumn<Row> = {
    id: 'date',
    header: t('admin.stock.colDate'),
    cell: (r) => formatBusinessDate(r.businessDate, locale),
  }
  const outletColumn: DataTableColumn<Row> = {
    id: 'outlet',
    header: t('admin.stock.colOutlet'),
    cell: (r) => formatOutletName(outlets, r.outletId, t('admin.stock.otherOutlet')),
  }
  const statusColumn: DataTableColumn<Row> = {
    id: 'status',
    header: t('admin.stock.colStatus'),
    cell: (r) => <Chip status={stockDocStatusChip(r.status)} label={stockDocStatusLabel(translate, r.status)} size="sm" />,
  }

  return {
    slug,
    outletId,
    docNoColumn,
    dateColumn,
    outletColumn,
    statusColumn,
    supplierName: (id: string) => suppliers.find((s) => s.id === id)?.name ?? t('common.dash'),
    viewProps: {
      type,
      statuses: ['DRAFT', 'POSTED', 'CANCELED'],
      suppliers,
      outletId,
      onOutletChange: setOutletId,
      getRowKey: (r: Row) => r.id,
      back,
    },
  }
}

/** The `StockDocListView` props that come from the page query. */
export function stockDocRows<Row>(
  query: {
    readonly data?: { rows: readonly Row[]; total: number; window?: DocDateWindow | undefined } | undefined
    readonly isLoading: boolean
  },
  busy: boolean,
) {
  return {
    rows: query.data?.rows ?? [],
    total: query.data?.total ?? 0,
    window: query.data?.window,
    loading: query.isLoading,
    busy,
  }
}
