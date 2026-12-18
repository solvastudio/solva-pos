import { useTranslation } from 'react-i18next'
import { TenantLink } from '~/components/layout/TenantLink'
import {
  Chip,
  DataTable,
  Package,
  PencilLine,
  Plus,
  type DataTableColumn,
  type DataTableSort,
} from '~/components/ui'
import { buttonVariants } from '~/components/ui/Button'
import { formatMoney, toMoney, type LocaleId } from '~/lib/kernel'
import type { AdminProductListItem } from '~/modules/catalog/shared'
import { SearchMatchHint } from './SearchMatchHint'

export interface ProductTableProps {
  rows: readonly AdminProductListItem[]
  loading?: boolean
  /** A search or filter is active, so an empty list means "no match" rather than "no products yet". */
  filtered?: boolean
  canCreate?: boolean
  /** Value for the detail page's ?back param (the current list URL). */
  back?: string
  /** Server-side ordering: the active sort column and its change handler. */
  sort: DataTableSort | null
  onSortChange: (next: DataTableSort | null) => void
}

function formatPriceRange(
  range: AdminProductListItem['priceRange'],
  locale: LocaleId,
): string | null {
  if (!range) return null
  if (range.min === range.max) return formatMoney(toMoney(range.min), locale)
  return `${formatMoney(toMoney(range.min), locale)} – ${formatMoney(toMoney(range.max), locale)}`
}

export function ProductTable({
  rows,
  loading = false,
  filtered = false,
  canCreate = false,
  back,
  sort,
  onSortChange,
}: ProductTableProps) {
  const { t, i18n } = useTranslation()
  const locale: LocaleId = i18n.language === 'en' ? 'en-US' : 'id-ID'

  const columns: DataTableColumn<AdminProductListItem>[] = [
    {
      id: 'name',
      header: t('admin.catalog.colName'),
      stickyFirst: true,
      sortable: true,
      cell: (r) => (
        <div className="flex flex-col">
          <TenantLink
            to="/$tenant/admin/catalog/$productId"
            params={{ productId: r.id }}
            search={{ back }}
            className="font-medium text-ink hover:text-action hover:underline"
          >
            {r.name}
          </TenantLink>
          <span className="font-mono text-caption text-ink-soft">{r.code}</span>
          <SearchMatchHint match={r.matched} productCode={r.code} />
        </div>
      ),
    },
    {
      id: 'category',
      header: t('admin.catalog.colCategory'),
      sortable: true,
      cell: (r) => <span className="text-body text-ink-soft">{r.categoryPath}</span>,
    },
    {
      id: 'type',
      header: t('admin.catalog.colType'),
      cell: (r) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <Chip
            status={r.productType === 'MENU_FNB' ? 'type_fnb' : 'type_retail'}
            label={t(`admin.catalog.type${r.productType}`)}
          />
          {r.productType === 'RETAIL' && !r.isSellable ? (
            <Chip status="tag" label={t('admin.catalog.notSellableChip')} />
          ) : null}
        </div>
      ),
    },
    {
      id: 'skus',
      header: t('admin.catalog.colSkus'),
      align: 'right',
      numeric: true,
      sortable: true,
      cell: (r) => <span className="font-mono tabular-nums">{r.skuCount}</span>,
    },
    {
      id: 'price',
      header: t('admin.catalog.colPrice'),
      align: 'right',
      numeric: true,
      cell: (r) => {
        const text = formatPriceRange(r.priceRange, locale)
        return text ? (
          <span className="font-mono tabular-nums">{text}</span>
        ) : (
          <Chip status="stock_estimate_low" label={t('admin.catalog.priceNotSet')} />
        )
      },
    },
    {
      id: 'availability',
      header: t('admin.catalog.colAvailability'),
      cell: (r) => (
        <span className="text-body text-ink">
          {t('admin.catalog.availabilitySummary', {
            available: r.availability.available,
            total: r.availability.total,
          })}
        </span>
      ),
    },
    {
      id: 'status',
      header: t('admin.catalog.colStatus'),
      cell: (r) => (
        <Chip
          status={r.isActive ? 'active' : 'inactive'}
          label={r.isActive ? t('common.active') : t('common.inactive')}
        />
      ),
    },
    {
      id: 'actions',
      header: t('admin.catalog.colActions'),
      align: 'right',
      hideOnMobileCard: true,
      cell: (r) => (
        <TenantLink
          to="/$tenant/admin/catalog/$productId"
          params={{ productId: r.id }}
          search={{ back }}
          aria-label={`${t('common.edit')} ${r.name}`}
          className="inline-flex size-control-md pointer-fine:size-control-sm items-center justify-center rounded-control text-ink-soft transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <PencilLine className="size-5" aria-hidden="true" />
        </TenantLink>
      ),
    },
  ]

  return (
    <DataTable
      caption={t('admin.catalog.title')}
      columns={columns}
      rows={rows}
      getRowKey={(r) => r.id}
      loading={loading}
      pageSize={50}
      sort={sort}
      onSortChange={onSortChange}
      emptyIcon={<Package className="size-10" />}
      emptyTitle={t(filtered ? 'admin.catalog.emptyFilteredTitle' : 'admin.catalog.emptyTitle')}
      emptyDescription={t(
        filtered
          ? 'admin.catalog.emptyFilteredDesc'
          : canCreate
            ? 'admin.catalog.emptyDesc'
            : 'admin.catalog.emptyDescReadOnly',
      )}
      emptyAction={
        canCreate && !filtered ? (
          <TenantLink
            to="/$tenant/admin/catalog/new"
            className={buttonVariants({ variant: 'primary', size: 'lg' })}
          >
            <Plus className="size-4" aria-hidden="true" />
            {t('admin.catalog.addButton')}
          </TenantLink>
        ) : undefined
      }
      mobileTitle={(r) => r.name}
      mobileActions={(r) => (
        <TenantLink
          to="/$tenant/admin/catalog/$productId"
          params={{ productId: r.id }}
          search={{ back }}
          className="inline-flex min-h-control-md items-center gap-1 rounded-sm border border-line px-3 text-body font-medium text-ink"
        >
          <PencilLine className="size-4" />
          {t('common.edit')}
        </TenantLink>
      )}
    />
  )
}
