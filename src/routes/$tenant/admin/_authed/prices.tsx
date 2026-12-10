import { createFileRoute, stripSearchParams } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { BusyRegion } from '~/components/admin/BusyRegion'
import { MatrixFilterBar, MatrixPager } from '~/components/admin/MatrixControls'
import { PriceMatrix } from '~/components/admin/prices/PriceMatrix'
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

  const filter = {
    search: search.q,
    categoryId: search.categoryId,
    onlyMissing: search.onlyMissing,
    page: search.page,
    pageSize: 100,
  }
  const { query, busy } = useKeepPreviousQuery(priceMatrixQueryOptions(slug, filter))
  const data = query.data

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

      <MatrixFilterBar
        tenantSlug={slug}
        q={search.q}
        categoryId={search.categoryId}
        searchLabel={t('admin.prices.searchPlaceholder')}
        toggleLabel={t('admin.prices.onlyMissingLabel')}
        toggleChecked={search.onlyMissing}
        onSearch={(q) => updateFilters({ q })}
        onCategoryChange={(categoryId) => updateFilters({ categoryId })}
        onToggle={(onlyMissing) => updateFilters({ onlyMissing })}
      />

      {data ? (
        <BusyRegion busy={busy}>
          <PriceMatrix tenantSlug={slug} data={data} />
        </BusyRegion>
      ) : null}

      {data ? (
        <MatrixPager
          page={search.page}
          pageSize={data.pageSize}
          total={data.total}
          onPageChange={(page) => updateFilters({ page })}
        />
      ) : null}
    </div>
  )
}
