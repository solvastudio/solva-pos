import { useQuery } from '@tanstack/react-query'
import { createFileRoute, stripSearchParams } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BusyRegion } from '~/components/admin/BusyRegion'
import { PriceMatrix } from '~/components/admin/prices/PriceMatrix'
import { Button, Input, Search, Select, Switch } from '~/components/ui'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { useKeepPreviousQuery } from '~/hooks/use-keep-previous-query'
import { useTenantNavigate } from '~/hooks/use-tenant-navigate'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { loadQuery } from '~/lib/admin-nav/load-query'
import { priceMatrixSearchSchema } from '~/lib/filters/catalog'
import { categoriesQueryOptions, priceMatrixQueryOptions } from '~/queries/catalog.queries'

const PRICE_MATRIX_DEFAULTS = priceMatrixSearchSchema.parse({})
const canonicalPriceSearch = canonicalSearchGuard(PRICE_MATRIX_DEFAULTS)

export const Route = createFileRoute('/$tenant/admin/_authed/prices')({
  validateSearch: priceMatrixSearchSchema,
  search: { middlewares: [stripSearchParams(PRICE_MATRIX_DEFAULTS)] },
  beforeLoad: (ctx) => {
    adminGuard('prices')(ctx)
    canonicalPriceSearch(ctx)
  },
  loaderDeps: ({ search }) => ({
    q: search.q,
    categoryId: search.categoryId,
    onlyMissing: search.onlyMissing,
    page: search.page,
  }),
  loader: async ({ params, context, deps, cause }) => {
    await Promise.all([
      loadQuery(
        context.queryClient,
        priceMatrixQueryOptions(params.tenant, {
          search: deps.q,
          categoryId: deps.categoryId,
          onlyMissing: deps.onlyMissing,
          page: deps.page,
          pageSize: 100,
        }),
        cause,
      ),
      context.queryClient.ensureQueryData(categoriesQueryOptions(params.tenant)),
    ])
  },
  component: PriceMatrixPage,
})

function PriceMatrixPage() {
  const { t } = useTranslation()
  const { slug } = useCurrentTenant()
  const search = Route.useSearch()
  const navigate = useTenantNavigate()
  const [searchDraft, setSearchDraft] = useState(search.q ?? '')
  // Keep the box in step with the URL when `?q=` changes from outside (menu link, Back).
  useEffect(() => {
    setSearchDraft(search.q ?? '')
  }, [search.q])

  const filter = {
    search: search.q,
    categoryId: search.categoryId,
    onlyMissing: search.onlyMissing,
    page: search.page,
    pageSize: 100,
  }
  const { query, busy } = useKeepPreviousQuery(priceMatrixQueryOptions(slug, filter))
  const data = query.data
  const { data: categories = [] } = useQuery(categoriesQueryOptions(slug))

  const catMap = new Map(categories.map((c) => [c.id, c]))
  const categoryOptions = [
    { value: '', label: t('admin.catalog.allCategories') },
    ...categories.map((c) => {
      const parent = c.parentId ? catMap.get(c.parentId) : null
      return { value: c.id, label: parent ? `${parent.name} > ${c.name}` : c.name }
    }),
  ]

  function updateFilters(patch: Partial<typeof search>) {
    void navigate({
      to: '/$tenant/admin/prices',
      search: { ...search, ...patch, page: patch.page ?? 1 },
      replace: true,
    })
  }

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-h1 font-semibold text-ink">{t('admin.prices.title')}</h1>

      <div className="grid grid-cols-1 items-center gap-3 md:grid-cols-4">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            updateFilters({ q: searchDraft.trim() || undefined })
          }}
          className="flex items-center gap-2 md:col-span-2"
        >
          <Input
            value={searchDraft}
            aria-label={t('admin.prices.searchPlaceholder')}
            placeholder={t('admin.prices.searchPlaceholder')}
            onChange={(e) => setSearchDraft(e.target.value)}
            className="min-w-0 flex-1"
          />
          <Button type="submit" variant="secondary" aria-label={t('common.search')}>
            <Search className="size-4" />
          </Button>
        </form>
        <Select
          value={search.categoryId ?? ''}
          onValueChange={(v) => updateFilters({ categoryId: v || undefined })}
          aria-label={t('admin.catalog.categoryFilterLabel')}
          options={categoryOptions}
        />
        <Switch
          label={t('admin.prices.onlyMissingLabel')}
          checked={search.onlyMissing}
          onCheckedChange={(checked) => updateFilters({ onlyMissing: checked })}
        />
      </div>

      {data ? (
        <BusyRegion busy={busy}>
          <PriceMatrix tenantSlug={slug} data={data} />
        </BusyRegion>
      ) : null}

      {data && data.total > data.pageSize ? (
        <div className="flex items-center justify-end gap-3">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={search.page <= 1}
            onClick={() => updateFilters({ page: search.page - 1 })}
          >
            {t('common.previous')}
          </Button>
          <span className="text-caption text-ink-soft">
            {t('common.pageOf', {
              page: search.page,
              totalPages: Math.max(1, Math.ceil(data.total / data.pageSize)),
            })}
          </span>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={search.page * data.pageSize >= data.total}
            onClick={() => updateFilters({ page: search.page + 1 })}
          >
            {t('common.next')}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
