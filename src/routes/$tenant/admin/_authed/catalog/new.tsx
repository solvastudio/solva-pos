import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { ProductForm } from '~/components/admin/catalog/ProductForm'
import { TenantLink } from '~/components/layout/TenantLink'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { adminGuard } from '~/lib/admin-nav/guard'
import { categoriesQueryOptions, uomsQueryOptions } from '~/queries/catalog.queries'

export const Route = createFileRoute('/$tenant/admin/_authed/catalog/new')({
  beforeLoad: adminGuard('catalogNew'),
  loader: async ({ params, context }) => {
    await Promise.all([
      context.queryClient.ensureQueryData(categoriesQueryOptions(params.tenant)),
      context.queryClient.ensureQueryData(uomsQueryOptions(params.tenant)),
    ])
  },
  component: NewProductPage,
})

function NewProductPage() {
  const { t } = useTranslation()
  const { slug } = useCurrentTenant()
  const { session } = Route.useRouteContext()
  const { data: categories = [] } = useQuery(categoriesQueryOptions(slug))
  const { data: uoms = [] } = useQuery(uomsQueryOptions(slug))

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-h1 font-semibold text-ink">{t('admin.catalog.newTitle')}</h1>
        <TenantLink
          to="/$tenant/admin/catalog"
          className="text-body font-medium text-action hover:underline"
        >
          {t('common.back')}
        </TenantLink>
      </div>

      <ProductForm
        tenantSlug={slug}
        categories={categories}
        uoms={uoms}
        businessType={session?.businessType ?? 'BOTH'}
        canEditMaster
        canManageTenantWide={session?.outletIds === null}
        scopedOutletIds={session?.outletIds ?? null}
      />
    </div>
  )
}
