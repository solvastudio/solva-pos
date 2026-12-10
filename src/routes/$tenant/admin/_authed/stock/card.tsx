import { useMutation } from '@tanstack/react-query'
import { createFileRoute, stripSearchParams } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLang } from '~/hooks/use-lang'
import { BusyRegion } from '~/components/admin/BusyRegion'
import { formatBrowserDateTime } from '~/components/admin/audit/audit-time'
import { ExportCsvButton } from '~/components/admin/ExportCsvButton'
import { ReportRangeNote } from '~/components/admin/reports/ReportRangeNote'
import { downloadReportCsvFile } from '~/components/admin/reports/report-download'
import { unwrapAction, useStockErrorToast } from '~/components/admin/stock/stock-shared'
import { TenantPathLink } from '~/components/layout/TenantLink'
import { Button, buttonVariants, DataTable, DateInput, Field, type DataTableColumn } from '~/components/ui'
import { exportStockCardCsvFn, getStockCardFn } from '~/functions/inventory/stock-read.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { useKeepPreviousQuery } from '~/hooks/use-keep-previous-query'
import { useReportRangeDraft } from '~/hooks/use-report-range-draft'
import { parseBack } from '~/lib/admin-nav/back'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { stockCardSearchSchema } from '~/lib/filters/stock'
import { formatMoney, formatQtyText, toMoney, type LocaleId } from '~/lib/kernel'
import type { StockCardRow } from '~/modules/inventory/public'

const STOCK_CARD_DEFAULTS = { page: 0 }
const canonicalStockCardSearch = canonicalSearchGuard(STOCK_CARD_DEFAULTS)

export const Route = createFileRoute('/$tenant/admin/_authed/stock/card')({
  validateSearch: stockCardSearchSchema,
  search: { middlewares: [stripSearchParams(STOCK_CARD_DEFAULTS)] },
  beforeLoad: (ctx) => {
    adminGuard('stockCard')(ctx)
    canonicalStockCardSearch(ctx)
  },
  component: AdminStockCardPage,
})

export function formatSignedQty(q: string, locale: LocaleId): string {
  const f = formatQtyText(q, locale)
  return q.startsWith('-') || Number(q) === 0 ? f : `+${f}`
}

function formatSignedMoney(n: number, locale: LocaleId): string {
  const formatted = formatMoney(toMoney(n), locale)
  return n > 0 ? `+${formatted}` : formatted
}

function AdminStockCardPage() {
  const { t } = useTranslation()
  const { locale } = useLang()
  const { slug } = useCurrentTenant()
  const { session } = Route.useRouteContext()
  const canViewCost = session?.permissions.includes('inventory.view_cost') ?? false
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const showStockError = useStockErrorToast()
  const backTarget = parseBack(search.back, slug)
  const page = search.page
  const [isClient, setIsClient] = useState(false)

  const range = useReportRangeDraft({
    from: search.from,
    to: search.to,
    onApply: ({ from, to }) => {
      void navigate({
        search: (prev) => ({ outletId: prev.outletId, skuId: prev.skuId, back: prev.back, from, to }),
        replace: true,
      })
    },
  })

  useEffect(() => {
    setIsClient(true)
  }, [])

  const { query: cardQuery, busy } = useKeepPreviousQuery({
    queryKey: [
      'admin',
      slug,
      'stock',
      'card',
      { outletId: search.outletId, skuId: search.skuId, from: search.from, to: search.to, page },
    ],
    queryFn: () =>
      getStockCardFn({
        data: { outletId: search.outletId, skuId: search.skuId, from: search.from, to: search.to, page },
      }),
  })

  const exportMut = useMutation({
    mutationFn: async () =>
      unwrapAction(
        await exportStockCardCsvFn({
          data: { outletId: search.outletId, skuId: search.skuId, from: search.from, to: search.to },
        }),
      ),
    onSuccess: ({ csv, filename }) => {
      downloadReportCsvFile(csv, filename)
    },
    onError: showStockError,
  })

  const data = cardQuery.data
  const dash = t('common.dash')

  const columns: readonly DataTableColumn<StockCardRow>[] = [
    {
      id: 'time',
      header: t('admin.stock.card.colTime'),
      cell: (r) => (
        <span className={r.kind === 'COGS' ? 'rounded-sm bg-surface-sunken px-1.5 py-0.5 font-mono text-ink-soft' : 'font-mono'}>
          {isClient ? formatBrowserDateTime(r.processedAt, locale) : r.businessDate}
        </span>
      ),
    },
    {
      id: 'type',
      header: t('admin.stock.card.colType'),
      cell: (r) => (
        <span className={r.kind === 'COGS' ? 'rounded-sm bg-surface-sunken px-1.5 py-0.5 text-ink-soft' : undefined}>
          {r.kind === 'COGS'
            ? t('admin.stock.card.cogsRow')
            : r.movementType
              ? t(`admin.stock.movementType.${r.movementType}`)
              : dash}
        </span>
      ),
    },
    {
      id: 'doc',
      header: t('admin.stock.card.colDoc'),
      cell: (r) => <span className="font-mono">{r.docNo ?? dash}</span>,
    },
    {
      id: 'qty',
      header: t('admin.stock.card.colQty'),
      align: 'right',
      numeric: true,
      cell: (r) => (
        <span className="font-mono tabular-nums">
          {r.kind === 'COGS' || r.qtyDelta === null ? dash : formatSignedQty(r.qtyDelta, locale)}
        </span>
      ),
    },
    ...(canViewCost
      ? [
          {
            id: 'value',
            header: t('admin.stock.card.colValue'),
            align: 'right' as const,
            numeric: true,
            cell: (r: StockCardRow) => (
              <span className="font-mono tabular-nums">
                {r.valueDelta === null ? dash : formatSignedMoney(r.valueDelta, locale)}
              </span>
            ),
          },
        ]
      : []),
    {
      id: 'qtyAfter',
      header: t('admin.stock.card.colQtyAfter'),
      align: 'right',
      numeric: true,
      cell: (r) =>
        r.kind === 'COGS' ? (
          <span className="rounded-sm bg-surface-sunken px-1.5 py-0.5 text-caption text-ink-soft">
            {t('admin.stock.card.noBalanceChange')}
          </span>
        ) : (
          <span className="font-mono tabular-nums">{r.qtyAfter === null ? dash : formatQtyText(r.qtyAfter, locale)}</span>
        ),
    },
    ...(canViewCost
      ? [
          {
            id: 'valueAfter',
            header: t('admin.stock.card.colValueAfter'),
            align: 'right' as const,
            numeric: true,
            cell: (r: StockCardRow) =>
              r.kind === 'COGS' ? (
                <span className="text-caption text-ink-soft">{dash}</span>
              ) : (
                <span className="font-mono tabular-nums">
                  {r.valueAfter === null ? dash : formatMoney(toMoney(r.valueAfter), locale)}
                </span>
              ),
          },
        ]
      : []),
  ]

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-h1 font-semibold text-ink">
            {data
              ? t('admin.stock.card.title', {
                  item: `${data.productName} (${data.skuCode})`,
                  outlet: data.outletName || data.outletCode,
                })
              : t('common.loading')}
          </h1>
          {data ? <span className="text-caption text-ink-soft">{data.baseUomCode}</span> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <TenantPathLink
            path={backTarget?.path ?? '/admin/stock'}
            search={backTarget?.search}
            className={buttonVariants({ variant: 'secondary', size: 'md' })}
          >
            {t('admin.stock.card.back')}
          </TenantPathLink>
          <ExportCsvButton loading={exportMut.isPending} onClick={() => exportMut.mutate()} />
        </div>
      </div>

      <form
        className="flex flex-wrap items-start gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          range.submit()
        }}
      >
        <Field
          label={t('admin.stock.card.from')}
          htmlFor="card-from"
          hint={range.fromDraft === '' && range.toDraft === '' ? t('admin.report.rangeDefaultHint') : undefined}
          error={range.errors.from ? t(range.errors.from as never) : undefined}
        >
          <DateInput id="card-from" value={range.fromDraft} onChange={range.setFromDraft} />
        </Field>
        <Field
          label={t('admin.stock.card.to')}
          htmlFor="card-to"
          error={range.errors.to ? t(range.errors.to as never) : undefined}
        >
          <DateInput id="card-to" value={range.toDraft} onChange={range.setToDraft} />
        </Field>
        {/* The top margin equals the field label height, so the buttons line up with the inputs. */}
        <div className="mt-6.5 flex gap-3">
          <Button type="submit" variant="primary" size="md">
            {t('admin.stock.card.apply')}
          </Button>
          {search.from || search.to ? (
            <Button type="button" variant="ghost" size="md" onClick={range.reset}>
              {t('admin.report.rangeResetButton')}
            </Button>
          ) : null}
        </div>
      </form>

      {data ? <ReportRangeNote range={{ kind: 'single', ...data.range }} outlets={[]} /> : null}

      <BusyRegion busy={busy}>
        <DataTable
          caption={t('admin.stock.card.title', {
            item: data ? `${data.productName} (${data.skuCode})` : '',
            outlet: data ? data.outletName || data.outletCode : '',
          })}
          columns={columns}
          rows={data?.rows ?? []}
          getRowKey={(r) => r.id}
          loading={cardQuery.isLoading}
          emptyTitle={t('admin.stock.card.empty')}
          pageSize={100}
        />
      </BusyRegion>

      <div className="flex items-center justify-between gap-2">
        <span className="text-caption text-ink-soft">{t('admin.stock.card.page', { page: page + 1 })}</span>
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={page === 0}
            onClick={() =>
              void navigate({
                search: (prev) => ({ ...prev, page: Math.max(0, page - 1) || undefined }),
                replace: true,
              })
            }
          >
            {t('admin.stock.card.prev')}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={!data?.hasNext}
            onClick={() =>
              void navigate({
                search: (prev) => ({ ...prev, page: page + 1 }),
                replace: true,
              })
            }
          >
            {t('admin.stock.card.next')}
          </Button>
        </div>
      </div>
    </div>
  )
}
