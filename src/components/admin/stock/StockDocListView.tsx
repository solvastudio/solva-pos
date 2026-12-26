import { useTranslation } from 'react-i18next'
import { BusyRegion } from '~/components/admin/BusyRegion'
import { AuditPager } from '~/components/admin/audit/AuditPager'
import { DataTableCmp10 } from '~/components/admin/reports/DataTableCmp10'
import { TenantPathLink } from '~/components/layout/TenantLink'
import { Plus, type DataTableColumn } from '~/components/ui'
import { buttonVariants } from '~/components/ui/Button'
import { useLang } from '~/hooks/use-lang'
import { useTranslate } from '~/hooks/use-translate'
import { STOCK_DOC_TYPES, stockDocNewPath, type StockDocTypeId } from '~/lib/admin-nav/stock-docs'
import { STOCK_DOC_PAGE_SIZE, type DocDateWindow } from '~/lib/contracts/inventory'
import {
  hasActiveStockDocFilters,
  type StockDocListSearch,
  type StockDocSearchPatch,
} from '~/lib/filters/stock-docs'
import { formatBusinessDate } from '~/lib/kernel'
import { StockDocListFilters } from './StockDocListFilters'

export interface StockDocListViewProps<Row> {
  type: StockDocTypeId
  /** Prefix of the filter control ids, for example `gr`. */
  idPrefix: string
  caption: string
  /** Text of the "new document" link; `null` hides the link. */
  newLabel: string | null
  statuses: readonly string[]
  /** Omit to hide the supplier filter. */
  suppliers?: ReadonlyArray<{ id: string; name: string }>
  search: StockDocListSearch
  outletId: string
  onOutletChange: (outletId: string) => void
  onSearchChange: (patch: StockDocSearchPatch) => void
  rows: readonly Row[]
  total: number
  /** Window the server used; shown when it was the default one. */
  window: DocDateWindow | undefined
  loading: boolean
  /** True while the previous result is on screen and the new one is loading. */
  busy: boolean
  columns: readonly DataTableColumn<Row>[]
  getRowKey: (row: Row) => string
  /** The `back` value that points to this page (for the "new document" link). */
  back: string | undefined
}

/** Shared body of every stock document list page: header link, filters, range note, table, pager. */
export function StockDocListView<Row>({
  type,
  idPrefix,
  caption,
  newLabel,
  statuses,
  suppliers,
  search,
  outletId,
  onOutletChange,
  onSearchChange,
  rows,
  total,
  window: usedWindow,
  loading,
  busy,
  columns,
  getRowKey,
  back,
}: StockDocListViewProps<Row>) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const translate = useTranslate()
  const titleKey = STOCK_DOC_TYPES.find((d) => d.id === type)!.labelKey
  const page = search.page
  const first = (page - 1) * STOCK_DOC_PAGE_SIZE

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-h1 font-semibold text-ink">{translate(titleKey)}</h1>
        {newLabel ? (
          <TenantPathLink
            path={stockDocNewPath(type)}
            search={{ back }}
            className={buttonVariants({ variant: 'primary', size: 'md' })}
          >
            <Plus className="size-4" aria-hidden="true" />
            {newLabel}
          </TenantPathLink>
        ) : null}
      </div>

      <StockDocListFilters
        idPrefix={idPrefix}
        search={search}
        outletId={outletId}
        onOutletChange={onOutletChange}
        onSearchChange={onSearchChange}
        statuses={statuses}
        suppliers={suppliers}
      />

      {usedWindow?.defaulted ? (
        <p className="text-body-sm text-ink-soft">
          {t('admin.stock.filter.rangeUsed', {
            from: formatBusinessDate(usedWindow.dateFrom, locale),
            to: formatBusinessDate(usedWindow.dateTo, locale),
          })}
        </p>
      ) : null}

      <BusyRegion busy={busy}>
        <DataTableCmp10<Row>
          caption={caption}
          columns={columns}
          rows={rows}
          getRowKey={getRowKey}
          loading={loading}
          emptyTitle={
            hasActiveStockDocFilters(search, outletId)
              ? t('admin.stock.filter.empty')
              : t('admin.stock.emptyTitle')
          }
          footer={
            <AuditPager
              from={total === 0 ? 0 : first + 1}
              to={first + rows.length}
              total={total}
              page={page}
              totalPages={Math.max(1, Math.ceil(total / STOCK_DOC_PAGE_SIZE))}
              canPrev={page > 1}
              canNext={page * STOCK_DOC_PAGE_SIZE < total}
              onPrev={() => onSearchChange({ page: page - 1 })}
              onNext={() => onSearchChange({ page: page + 1 })}
            />
          }
        />
      </BusyRegion>
    </div>
  )
}
