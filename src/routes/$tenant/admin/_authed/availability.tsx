import { useQuery } from '@tanstack/react-query'
import { createFileRoute, stripSearchParams } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BusyRegion } from '~/components/admin/BusyRegion'
import { AvailabilityMatrix } from '~/components/admin/availability/AvailabilityMatrix'
import { Button, Input, Search, Select, Switch } from '~/components/ui'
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
  const [searchDraft, setSearchDraft] = useState(search.q ?? '')
  // Keep the box in step with the URL when `?q=` changes from outside (menu link, Back).
  useEffect(() => {
    setSearchDraft(search.q ?? '')
  }, [search.q])

  const filter = {
    search: search.q,
    categoryId: search.categoryId,
    onlyExceptions: search.onlyExceptions,
    page: search.page,
    pageSize: 50,
  }
  const { query, busy } = useKeepPreviousQuery(availabilityMatrixQueryOptions(slug, filter))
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
      to: '/$tenant/admin/availability',
      search: { ...search, ...patch, page: patch.page ?? 1 },
      replace: true,
    })
  }

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-h1 font-semibold text-ink">{t('admin.availability.title')}</h1>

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
            aria-label={t('admin.availability.searchPlaceholder')}
            placeholder={t('admin.availability.searchPlaceholder')}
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
          label={t('admin.availability.onlyExceptionsLabel')}
          checked={search.onlyExceptions}
          onCheckedChange={(checked) => updateFilters({ onlyExceptions: checked })}
        />
      </div>

      {data ? (
        <BusyRegion busy={busy}>
          <AvailabilityMatrix tenantSlug={slug} data={data} />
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
