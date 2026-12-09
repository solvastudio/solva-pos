import { useMutation, useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { formatBrowserDateTime } from '~/components/admin/audit/audit-time'
import { ExportCsvButton } from '~/components/admin/ExportCsvButton'
import { downloadReportCsvFile, getDefaultReportDateRange } from '~/components/admin/reports/report-download'
import { unwrapAction, useStockErrorToast } from '~/components/admin/stock/stock-shared'
import { SpaLink } from '~/components/layout/SpaLink'
import { Button, buttonVariants, DataTable, DateInput, Field, type DataTableColumn } from '~/components/ui'
import { exportStockCardCsvFn, getStockCardFn } from '~/functions/inventory/stock-read.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { adminGuard } from '~/lib/admin-nav/guard'
import { formatMoney, formatQtyText, toMoney, type LocaleId } from '~/lib/kernel'
import { tenantHref } from '~/lib/tenancy/tenant-href'
import type { StockCardRow } from '~/modules/inventory/public'

const stockCardSearchSchema = z.object({
  outletId: z.string().uuid(),
  skuId: z.string().uuid(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  page: z.coerce.number().int().min(0).optional(),
})

export const Route = createFileRoute('/$tenant/admin/_authed/stock/card')({
  validateSearch: (search) => stockCardSearchSchema.parse(search),
  beforeLoad: adminGuard('stockCard'),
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
  const { t, i18n } = useTranslation()
  const locale: LocaleId = i18n.language === 'en-US' ? 'en-US' : 'id-ID'
  const { slug } = useCurrentTenant()
  const { session } = Route.useRouteContext()
  const canViewCost = session?.permissions.includes('inventory.view_cost') ?? false
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const showStockError = useStockErrorToast()

  const defaults = getDefaultReportDateRange()
  const from = search.from && search.to ? search.from : defaults.from
  const to = search.from && search.to ? search.to : defaults.to
  const page = search.page ?? 0

  const [draftFrom, setDraftFrom] = useState(from)
  const [draftTo, setDraftTo] = useState(to)
  const [isClient, setIsClient] = useState(false)

  useEffect(() => {
    setDraftFrom(from)
    setDraftTo(to)
  }, [from, to])

  useEffect(() => {
    setIsClient(true)
  }, [])

  const cardQuery = useQuery({
    queryKey: ['admin', slug, 'stock', 'card', { outletId: search.outletId, skuId: search.skuId, from, to, page }],
    queryFn: () =>
      getStockCardFn({
        data: { outletId: search.outletId, skuId: search.skuId, from, to, page },
      }),
  })

  const exportMut = useMutation({
    mutationFn: async () =>
      unwrapAction(
        await exportStockCardCsvFn({
          data: { outletId: search.outletId, skuId: search.skuId, from, to },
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
          <SpaLink
            href={tenantHref(slug, '/admin/stock')}
            className={buttonVariants({ variant: 'secondary', size: 'md' })}
          >
            {t('admin.stock.card.back')}
          </SpaLink>
          <ExportCsvButton loading={exportMut.isPending} onClick={() => exportMut.mutate()} />
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <Field label={t('admin.stock.card.from')} htmlFor="card-from">
          <DateInput
            id="card-from"
            value={draftFrom}
            onChange={setDraftFrom}
          />
        </Field>
        <Field label={t('admin.stock.card.to')} htmlFor="card-to">
          <DateInput
            id="card-to"
            value={draftTo}
            onChange={setDraftTo}
          />
        </Field>
        <Button
          variant="primary"
          size="md"
          disabled={!draftFrom || !draftTo}
          onClick={() =>
            void navigate({
              search: { ...search, from: draftFrom, to: draftTo, page: 0 },
            })
          }
        >
          {t('admin.stock.card.apply')}
        </Button>
      </div>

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

      <div className="flex items-center justify-between gap-2">
        <span className="text-caption text-ink-soft">{t('admin.stock.card.page', { page: page + 1 })}</span>
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={page === 0}
            onClick={() =>
              void navigate({
                search: { ...search, from, to, page: Math.max(0, page - 1) },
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
                search: { ...search, from, to, page: page + 1 },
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
