import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, stripSearchParams } from '@tanstack/react-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLang } from '~/hooks/use-lang'
import { BusyRegion } from '~/components/admin/BusyRegion'
import { DataTableCmp10 } from '~/components/admin/reports/DataTableCmp10'
import {
  Button,
  buttonVariants,
  Chip,
  Dialog,
  Field,
  Select,
  useToast,
  type DataTableColumn,
} from '~/components/ui'
import { TenantLink } from '~/components/layout/TenantLink'
import { listOutletOptionsFn } from '~/functions/identity/org.fn'
import { enableOutletTrackingFn } from '~/functions/inventory/stock-write.fn'
import { getStockReportFn } from '~/functions/inventory/stock-read.fn'
import { useCurrentBack } from '~/hooks/use-current-back'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { useKeepPreviousQuery } from '~/hooks/use-keep-previous-query'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { stockOverviewGuard } from '~/lib/admin-nav/guard'
import {
  stockOverviewSearchSchema,
  type StockAvailability,
  type StockScope,
} from '~/lib/filters/stock'
import { formatMoney, formatQtyText, toMoney } from '~/lib/kernel'
import type { R02Row } from '~/modules/inventory/public'
import { unwrapAction, useStockErrorToast } from '~/components/admin/stock/stock-shared'

const STOCK_OVERVIEW_DEFAULTS = stockOverviewSearchSchema.parse({})
const canonicalStockSearch = canonicalSearchGuard(STOCK_OVERVIEW_DEFAULTS)

export const Route = createFileRoute('/$tenant/admin/_authed/stock/')({
  validateSearch: stockOverviewSearchSchema,
  search: { middlewares: [stripSearchParams(STOCK_OVERVIEW_DEFAULTS)] },
  beforeLoad: (ctx) => {
    stockOverviewGuard(ctx)
    canonicalStockSearch(ctx)
  },
  component: AdminStockPage,
})

/** R-02 — Stock & Inventory Value (PRD §12 R-02). Figures come from the service; this page only displays them. */
function AdminStockPage() {
  const { t } = useTranslation()
  const { locale } = useLang()
  const { slug } = useCurrentTenant()
  const toast = useToast()
  const showStockError = useStockErrorToast()
  const queryClient = useQueryClient()
  const { session } = Route.useRouteContext()
  const canManageStock = session?.permissions.includes('inventory.manage') ?? false
  const canViewCost = session?.permissions.includes('inventory.view_cost') ?? false
  const canCostAdjust = session?.permissions.includes('inventory.cost_adjust') ?? false

  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const back = useCurrentBack()
  const { scope, availability } = search

  const setFilter = (patch: { scope?: StockScope; availability?: StockAvailability }) => {
    const next = { scope, availability, ...patch }
    void navigate({
      search: {
        scope: next.scope === 'ALL' ? undefined : next.scope,
        availability: next.availability === 'ALL' ? undefined : next.availability,
      },
      replace: true,
    })
  }

  const [outletId, setOutletId] = useState('')
  const [activateOpen, setActivateOpen] = useState(false)
  const [activateOutletId, setActivateOutletId] = useState('')

  const outletsQuery = useQuery({
    queryKey: ['admin', slug, 'outlet-options'],
    queryFn: () => listOutletOptionsFn(),
  })

  const { query: reportQuery, busy } = useKeepPreviousQuery({
    queryKey: ['admin', slug, 'stock', 'r02', { outletId, scope, availability }],
    queryFn: () =>
      getStockReportFn({
        data: {
          outletId: outletId || undefined,
          onlyNegative: scope === 'NEGATIVE' || undefined,
          onlyInTransit: scope === 'IN_TRANSIT' || undefined,
          availability,
        },
      }),
  })

  const activateMut = useMutation({
    mutationFn: async (id: string) => unwrapAction(await enableOutletTrackingFn({ data: { outletId: id } })),
    onSuccess: async () => {
      setActivateOpen(false)
      toast.show({ tone: 'success', message: t('admin.stock.activated') })
      await queryClient.invalidateQueries({ queryKey: ['admin', slug, 'stock'] })
    },
    onError: showStockError,
  })

  const report = reportQuery.data
  const outletOptions = [
    { value: '', label: t('admin.stock.allOutlets') },
    ...(outletsQuery.data ?? []).map((o) => ({ value: o.id, label: o.name || o.code })),
  ]

  const columns: readonly DataTableColumn<R02Row>[] = [
    { id: 'outlet', header: t('admin.stock.colOutlet'), cell: (r) => r.outletName || r.outletCode },
    {
      id: 'sku',
      header: t('admin.stock.colItem'),
      cell: (r) => (
        <TenantLink
          to="/$tenant/admin/stock/card"
          search={{ outletId: r.outletId, skuId: r.skuId, back }}
          className="text-ink-brand underline-offset-2 hover:underline"
        >
          <span className="font-mono">{r.skuCode}</span> — {r.productName}
        </TenantLink>
      ),
    },
    { id: 'qty', header: t('admin.stock.colQty'), align: 'right', numeric: true, cell: (r) => <span className="font-mono tabular-nums">{formatQtyText(r.qty, locale)}</span> },
    ...(canViewCost
      ? [
          {
            id: 'avg',
            header: t('admin.stock.colAvgCost'),
            align: 'right' as const,
            numeric: true,
            cell: (r: R02Row) =>
              r.costUnknown ? (
                <Chip status="flag_warning" label={t('admin.stock.costUnknown')} size="sm" />
              ) : (
                <span className="inline-flex flex-wrap items-center justify-end gap-1">
                  <span className="font-mono tabular-nums">
                    {r.avgCost === null ? t('common.dash') : formatQtyText(r.avgCost, locale)}
                  </span>
                  {r.costEstimated ? <Chip status="tag" label={t('admin.stock.costEstimated')} size="sm" /> : null}
                </span>
              ),
          },
          {
            id: 'value',
            header: t('admin.stock.colValue'),
            align: 'right' as const,
            numeric: true,
            cell: (r: R02Row) => (
              <span className="font-mono tabular-nums">
                {r.costUnknown || r.inventoryValue === null
                  ? t('common.dash')
                  : formatMoney(toMoney(r.inventoryValue), locale)}
              </span>
            ),
          },
        ]
      : []),
    {
      id: 'transit',
      header: t('admin.stock.colInTransit'),
      align: 'right',
      numeric: true,
      cell: (r) =>
        Number(r.qtyInTransit) > 0 ? (
          <span className="font-mono tabular-nums">
            {canViewCost && r.valueInTransit !== null
              ? `${formatQtyText(r.qtyInTransit, locale)} · ${formatMoney(toMoney(r.valueInTransit), locale)}`
              : formatQtyText(r.qtyInTransit, locale)}
          </span>
        ) : (
          t('common.dash')
        ),
    },
    {
      id: 'flags',
      header: t('admin.stock.colStatus'),
      cell: (r) => (
        <span className="flex flex-wrap gap-1">
          {r.isNegative ? <Chip status="stock_negative" label={t('admin.stock.chipNegative')} size="sm" /> : null}
          {r.availability === 'UNAVAILABLE' ? (
            <Chip status="item_unavailable" label={t('admin.stock.chipUnavailable')} size="sm" />
          ) : null}
        </span>
      ),
    },
  ]

  type R02TotalRow = NonNullable<typeof report>['totals'][number]
  const totalColumns: readonly DataTableColumn<R02TotalRow>[] = [
    { id: 'outlet', header: t('admin.stock.colOutlet'), cell: (r) => r.outletName || r.outletCode },
    ...(canViewCost
      ? [
          {
            id: 'value',
            header: t('admin.stock.colValue'),
            align: 'right' as const,
            numeric: true,
            cell: (r: R02TotalRow) => (
              <span className="font-mono tabular-nums">
                {r.inventoryValue === null ? t('common.dash') : formatMoney(toMoney(r.inventoryValue), locale)}
              </span>
            ),
          },
        ]
      : []),
    { id: 'neg', header: t('admin.stock.colNegativeCount'), align: 'right', numeric: true, cell: (r) => r.negativeCount },
    ...(canViewCost
      ? [
          {
            id: 'transit',
            header: t('admin.stock.colInTransitValue'),
            align: 'right' as const,
            numeric: true,
            cell: (r: R02TotalRow) => (
              <span className="font-mono tabular-nums">
                {r.valueInTransit === null ? t('common.dash') : formatMoney(toMoney(r.valueInTransit), locale)}
              </span>
            ),
          },
        ]
      : []),
  ]

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-h1 font-semibold text-ink">{t('admin.stock.title')}</h1>
        <div className="flex flex-wrap items-center gap-2">
          {canCostAdjust ? (
            <TenantLink to="/$tenant/admin/stock/opening" className={buttonVariants({ variant: 'secondary', size: 'md' })}>
              {t('admin.stock.opening.title')}
            </TenantLink>
          ) : null}
          {canManageStock ? (
            <>
              <Button variant="secondary" size="md" onClick={() => setActivateOpen(true)}>
                {t('admin.stock.activateAction')}
              </Button>
              <TenantLink
                to="/$tenant/admin/stock/documents"
                className={buttonVariants({ variant: 'primary', size: 'md' })}
              >
                {t('admin.stock.documentsLink')}
              </TenantLink>
            </>
          ) : null}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Field label={t('admin.stock.filterOutlet')} htmlFor="stock-outlet">
          <Select id="stock-outlet" options={outletOptions} value={outletId} onValueChange={setOutletId} />
        </Field>
        <Field label={t('admin.stock.filterScope')} htmlFor="stock-scope">
          <Select
            id="stock-scope"
            options={[
              { value: 'ALL', label: t('admin.stock.scopeAll') },
              { value: 'NEGATIVE', label: t('admin.stock.scopeNegative') },
              { value: 'IN_TRANSIT', label: t('admin.stock.scopeInTransit') },
            ]}
            value={scope}
            onValueChange={(v) => setFilter({ scope: v as StockScope })}
          />
        </Field>
        <Field label={t('admin.stock.filterAvailability')} htmlFor="stock-availability">
          <Select
            id="stock-availability"
            options={[
              { value: 'ALL', label: t('admin.stock.availAll') },
              { value: 'AVAILABLE', label: t('admin.stock.availOnly') },
              { value: 'UNAVAILABLE', label: t('admin.stock.unavailableOnly') },
            ]}
            value={availability}
            onValueChange={(v) => setFilter({ availability: v as StockAvailability })}
          />
        </Field>
      </div>

      {reportQuery.isError ? (
        <p role="alert" className="text-body text-danger-ink">{t('admin.stock.loadFailed')}</p>
      ) : null}

      {report ? (
        <BusyRegion busy={busy} className="flex flex-col gap-6">
          <DataTableCmp10
            caption={t('admin.stock.totalsCaption')}
            columns={totalColumns}
            rows={report.totals}
            getRowKey={(r) => r.outletId}
            emptyTitle={t('admin.stock.emptyTitle')}
          />
          <DataTableCmp10
            caption={t('admin.stock.balanceCaption')}
            columns={columns}
            rows={report.rows}
            getRowKey={(r) => `${r.outletId}:${r.skuId}`}
            emptyTitle={t('admin.stock.emptyTitle')}
          />
        </BusyRegion>
      ) : null}

      <Dialog
        open={activateOpen}
        onOpenChange={setActivateOpen}
        title={t('admin.stock.activateTitle')}
        description={t('admin.stock.activateDescription')}
        size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="md" onClick={() => setActivateOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              size="md"
              disabled={!activateOutletId}
              loading={activateMut.isPending}
              onClick={() => activateMut.mutate(activateOutletId)}
            >
              {t('admin.stock.activateConfirm')}
            </Button>
          </div>
        }
      >
        <Field label={t('admin.stock.filterOutlet')} htmlFor="stock-activate-outlet">
          <Select
            id="stock-activate-outlet"
            options={[{ value: '', label: t('admin.stock.chooseOutlet') }, ...(outletsQuery.data ?? []).map((o) => ({ value: o.id, label: o.name || o.code }))]}
            value={activateOutletId}
            onValueChange={setActivateOutletId}
          />
        </Field>
      </Dialog>
    </div>
  )
}
