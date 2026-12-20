import { useQuery } from '@tanstack/react-query'
import { createFileRoute, stripSearchParams } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BusyRegion } from '~/components/admin/BusyRegion'
import { ExportCsvButton } from '~/components/admin/ExportCsvButton'
import { keepSearchSelected } from '~/components/admin/MatrixControls'
import { CatalogExportDialog } from '~/components/admin/catalog/CatalogExportDialog'
import { CategoryManager } from '~/components/admin/catalog/CategoryManager'
import { ProductTable } from '~/components/admin/catalog/ProductTable'
import { UomManager } from '~/components/admin/catalog/UomManager'
import { TenantLink } from '~/components/layout/TenantLink'
import { businessTypeAllowsFnb } from '~/modules/identity/shared'
import {
  Button,
  Dialog,
  Input,
  Plus,
  Search,
  Select,
  Upload,
} from '~/components/ui'
import { buttonVariants } from '~/components/ui/Button'
import { useCurrentBack } from '~/hooks/use-current-back'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { useKeepPreviousQuery } from '~/hooks/use-keep-previous-query'
import { useTenantNavigate } from '~/hooks/use-tenant-navigate'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { loadQuery } from '~/lib/admin-nav/load-query'
import { productListSearchSchema } from '~/lib/filters/catalog'
import {
  categoriesQueryOptions,
  productsListQueryOptions,
  uomsQueryOptions,
} from '~/queries/catalog.queries'

const PRODUCT_LIST_DEFAULTS = productListSearchSchema.parse({})
const canonicalProductSearch = canonicalSearchGuard(PRODUCT_LIST_DEFAULTS)

export const Route = createFileRoute('/$tenant/admin/_authed/catalog/')({
  validateSearch: productListSearchSchema,
  search: { middlewares: [stripSearchParams(PRODUCT_LIST_DEFAULTS)] },
  beforeLoad: (ctx) => {
    adminGuard('catalog')(ctx)
    canonicalProductSearch(ctx)
  },
  loaderDeps: ({ search }) => ({
    q: search.q,
    categoryId: search.categoryId,
    type: search.type,
    sellable: search.sellable,
    sort: search.sort,
    dir: search.dir,
    page: search.page,
  }),
  loader: async ({ params, context, deps, cause }) => {
    await Promise.all([
      loadQuery(
        context.queryClient,
        productsListQueryOptions(params.tenant, {
          search: deps.q,
          categoryId: deps.categoryId,
          type: deps.type === 'ALL' ? undefined : deps.type,
          sellable: deps.sellable === 'ALL' ? undefined : deps.sellable,
          sort: deps.sort === 'NONE' ? undefined : deps.sort,
          dir: deps.sort === 'NONE' ? undefined : deps.dir,
          page: deps.page,
          pageSize: 50,
        }),
        cause,
      ),
      context.queryClient.ensureQueryData(categoriesQueryOptions(params.tenant)),
      context.queryClient.ensureQueryData(uomsQueryOptions(params.tenant)),
    ])
  },
  component: CatalogListPage,
})

function CatalogListPage() {
  const { t } = useTranslation()
  const { slug } = useCurrentTenant()
  const { session } = Route.useRouteContext()
  const search = Route.useSearch()
  const navigate = useTenantNavigate()

  const canEditMaster = session?.permissions.includes('catalog.manage') ?? false
  const canExport = session?.permissions.includes('catalog.export') ?? false
  const [searchDraft, setSearchDraft] = useState(search.q ?? '')
  // Keep the box in step with the URL when `?q=` changes from outside (menu link, Back).
  useEffect(() => {
    setSearchDraft(search.q ?? '')
  }, [search.q])
  const [catUomOpen, setCatUomOpen] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)

  const filter = {
    search: search.q,
    categoryId: search.categoryId,
    type: search.type === 'ALL' ? undefined : search.type,
    sellable: search.sellable === 'ALL' ? undefined : search.sellable,
    sort: search.sort === 'NONE' ? undefined : search.sort,
    dir: search.sort === 'NONE' ? undefined : search.dir,
    page: search.page,
    pageSize: 50,
  }
  const { query: listQuery, busy } = useKeepPreviousQuery(productsListQueryOptions(slug, filter))
  const listData = listQuery.data
  const isLoading = listQuery.isLoading
  const back = useCurrentBack()
  const { data: categories = [] } = useQuery(categoriesQueryOptions(slug))
  const { data: uoms = [] } = useQuery(uomsQueryOptions(slug))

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
      to: '/$tenant/admin/catalog',
      search: { ...search, ...patch, page: patch.page ?? 1 },
      replace: true,
    })
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-h1 font-semibold text-ink">{t('admin.catalog.title')}</h1>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="secondary" onClick={() => setCatUomOpen(true)}>
            {t('admin.catalog.categoriesUomsButton')}
          </Button>
          {canExport ? (
            <ExportCsvButton size="lg" loading={false} onClick={() => setExportOpen(true)} />
          ) : null}
          {canEditMaster ? (
            <>
              <TenantLink
                to="/$tenant/admin/catalog/unknown-barcodes"
                className={buttonVariants({ variant: 'secondary', size: 'lg' })}
              >
                {t('admin.catalog.unknownBarcodesButton')}
              </TenantLink>
              <TenantLink
                to="/$tenant/admin/catalog/labels"
                className={buttonVariants({ variant: 'secondary', size: 'lg' })}
              >
                {t('admin.catalog.labelsButton')}
              </TenantLink>
              <TenantLink
                to="/$tenant/admin/catalog/import"
                className={buttonVariants({ variant: 'secondary', size: 'lg' })}
              >
                <Upload className="size-4" />
                {t('admin.catalog.importButton')}
              </TenantLink>
              <TenantLink
                to="/$tenant/admin/catalog/new"
                className={buttonVariants({ variant: 'primary', size: 'lg' })}
              >
                <Plus className="size-4" />
                {t('admin.catalog.addButton')}
              </TenantLink>
            </>
          ) : null}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-5">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            updateFilters({ q: searchDraft.trim() || undefined })
            keepSearchSelected(e.currentTarget)
          }}
          className="flex items-center gap-2 md:col-span-2"
        >
          <Input
            value={searchDraft}
            aria-label={t('admin.catalog.searchPlaceholder')}
            placeholder={t('admin.catalog.searchPlaceholder')}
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
          ariaLabel={t('admin.catalog.categoryFilterLabel')}
          options={categoryOptions}
        />
        <Select
          value={search.type}
          onValueChange={(v) => updateFilters({ type: v as 'ALL' | 'RETAIL' | 'MENU_FNB' })}
          ariaLabel={t('admin.catalog.typeFilterLabel')}
          options={[
            { value: 'ALL', label: t('admin.catalog.typeAll') },
            { value: 'RETAIL', label: t('admin.catalog.typeRETAIL') },
            { value: 'MENU_FNB', label: t('admin.catalog.typeMENU_FNB') },
          ]}
        />
        <Select
          value={search.sellable}
          onValueChange={(v) => updateFilters({ sellable: v as 'ALL' | 'YES' | 'NO' })}
          ariaLabel={t('admin.catalog.sellableFilterLabel')}
          options={[
            { value: 'ALL', label: t('admin.catalog.sellableALL') },
            { value: 'YES', label: t('admin.catalog.sellableYES') },
            { value: 'NO', label: t('admin.catalog.sellableNO') },
          ]}
        />
      </div>

      <BusyRegion busy={busy}>
        <ProductTable
          rows={listData?.items ?? []}
          loading={isLoading}
          filtered={
            Boolean(search.q || search.categoryId) ||
            search.type !== 'ALL' ||
            search.sellable !== 'ALL'
          }
          canCreate={canEditMaster}
          back={back}
          sort={search.sort === 'NONE' ? null : { columnId: search.sort, dir: search.dir }}
          onSortChange={(next) =>
            updateFilters({
              sort: (next?.columnId ?? 'NONE') as typeof search.sort,
              dir: next?.dir ?? 'asc',
            })
          }
        />
      </BusyRegion>

      {listData && listData.total > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 text-body-sm text-ink-soft">
          <span className="tabular-nums">
            {t('common.showingRows', {
              from: (listData.page - 1) * listData.pageSize + 1,
              to: Math.min(listData.page * listData.pageSize, listData.total),
              total: listData.total,
            })}
          </span>
          {listData.total > listData.pageSize ? (
            <div className="flex items-center gap-3">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={search.page <= 1}
                onClick={() => updateFilters({ page: search.page - 1 })}
              >
                {t('common.previous')}
              </Button>
              <span className="tabular-nums">
                {t('common.pageOf', {
                  page: search.page,
                  totalPages: Math.max(1, Math.ceil(listData.total / listData.pageSize)),
                })}
              </span>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={search.page * listData.pageSize >= listData.total}
                onClick={() => updateFilters({ page: search.page + 1 })}
              >
                {t('common.next')}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      <Dialog
        open={catUomOpen}
        onOpenChange={setCatUomOpen}
        title={t('admin.catalog.categoriesUomsTitle')}
        size="lg"
      >
        <div className="flex flex-col gap-8">
          <CategoryManager
            tenantSlug={slug}
            categories={categories}
            canManage={canEditMaster}
          />
          <UomManager tenantSlug={slug} uoms={uoms} canManage={canEditMaster} />
        </div>
      </Dialog>

      <CatalogExportDialog
        open={exportOpen}
        onOpenChange={setExportOpen}
        tenantSlug={slug}
        allowFnb={businessTypeAllowsFnb(session?.businessType ?? 'BOTH')}
        filter={{
          q: search.q,
          categoryId: search.categoryId,
          type: search.type === 'ALL' ? undefined : search.type,
          sellable: search.sellable === 'ALL' ? undefined : search.sellable,
        }}
      />
    </div>
  )
}
