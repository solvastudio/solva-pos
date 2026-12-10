import { createFileRoute, stripSearchParams } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { BusyRegion } from '~/components/admin/BusyRegion'
import { MatrixFilterBar, MatrixPager } from '~/components/admin/MatrixControls'
import { AvailabilityMatrix } from '~/components/admin/availability/AvailabilityMatrix'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { useKeepPreviousQuery } from '~/hooks/use-keep-previous-query'
import { useTenantNavigate } from '~/hooks/use-tenant-navigate'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { loadQuery } from '~/lib/admin-nav/load-query'
import { availabilityMatrixSearchSchema } from '~/lib/filters/catalog'
import { availabilityMatrixQueryOptions, categoriesQueryOptions } from '~/queries/catalog.queries'

const AVAILABILITY_DEFAULTS = availabilityMatrixSearchSchema.parse({})
const canonicalAvailabilitySearch = canonicalSearchGuard(AVAILABILITY_DEFAULTS)

export const Route = createFileRoute('/$tenant/admin/_authed/availability')({
  validateSearch: availabilityMatrixSearchSchema,
  search: { middlewares: [stripSearchParams(AVAILABILITY_DEFAULTS)] },
  beforeLoad: (ctx) => {
    adminGuard('availability')(ctx)
    canonicalAvailabilitySearch(ctx)
  },
  loaderDeps: ({ search }) => ({
    q: search.q,
    categoryId: search.categoryId,
    onlyExceptions: search.onlyExceptions,
    page: search.page,
  }),
  loader: async ({ params, context, deps, cause }) => {
    await Promise.all([
      loadQuery(
        context.queryClient,
        availabilityMatrixQueryOptions(params.tenant, {
          search: deps.q,
          categoryId: deps.categoryId,
          onlyExceptions: deps.onlyExceptions,
          page: deps.page,
          pageSize: 50,
        }),
        cause,
      ),
      context.queryClient.ensureQueryData(categoriesQueryOptions(params.tenant)),
    ])
  },
  component: AvailabilityMatrixPage,
})

function AvailabilityMatrixPage() {
  const { t } = useTranslation()
  const { slug } = useCurrentTenant()
  const search = Route.useSearch()
  const navigate = useTenantNavigate()

  const filter = {
    search: search.q,
    categoryId: search.categoryId,
    onlyExceptions: search.onlyExceptions,
    page: search.page,
    pageSize: 50,
  }
  const { query, busy } = useKeepPreviousQuery(availabilityMatrixQueryOptions(slug, filter))
  const data = query.data

  function updateFilters(patch: Partial<typeof search>) {
    void navigate({
      to: '/$tenant/admin/availability',
      search: { ...search, ...patch, page: patch.page ?? 1 },
      replace: true,
    })
  }

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-h1 font-semibold text-ink">{t('admin.availability.title')}</h1>

      <MatrixFilterBar
        tenantSlug={slug}
        q={search.q}
        categoryId={search.categoryId}
        searchLabel={t('admin.availability.searchPlaceholder')}
        toggleLabel={t('admin.availability.onlyExceptionsLabel')}
        toggleChecked={search.onlyExceptions}
        onSearch={(q) => updateFilters({ q })}
        onCategoryChange={(categoryId) => updateFilters({ categoryId })}
        onToggle={(onlyExceptions) => updateFilters({ onlyExceptions })}
      />

      {data ? (
        <BusyRegion busy={busy}>
          <AvailabilityMatrix tenantSlug={slug} data={data} />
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
