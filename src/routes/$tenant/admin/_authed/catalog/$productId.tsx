import { useQuery } from '@tanstack/react-query'
import { createFileRoute, notFound } from '@tanstack/react-router'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { BackLink } from '~/components/admin/BackLink'
import { ProductForm } from '~/components/admin/catalog/ProductForm'
import {
  buildProductTabRules,
  PRODUCT_TAB_IDS,
  PRODUCT_TAB_TITLE_KEYS,
  type ProductTabId,
} from '~/components/admin/catalog/product-tabs'
import { useToast } from '~/components/ui'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { useUrlTab } from '~/hooks/use-url-tab'
import { backSearchShape } from '~/lib/admin-nav/back'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { tabGuard, tabSearchShape, tabSearchValue } from '~/lib/admin-nav/tabs'
import {
  categoriesQueryOptions,
  productDetailQueryOptions,
  uomsQueryOptions,
} from '~/queries/catalog.queries'

const productSearchSchema = z.object({
  ...tabSearchShape(PRODUCT_TAB_IDS),
  ...backSearchShape,
})

// `info` is the default tab for every member, so `?tab=info` is not written to the URL.
const canonicalProductSearch = canonicalSearchGuard({ ...productSearchSchema.parse({}), tab: 'info' })

export const Route = createFileRoute('/$tenant/admin/_authed/catalog/$productId')({
  validateSearch: productSearchSchema,
  staticData: { tabTitleKeys: PRODUCT_TAB_TITLE_KEYS },
  beforeLoad: (ctx) => {
    adminGuard('catalog')(ctx)
    tabGuard<ProductTabId>('catalog', (permissions) =>
      buildProductTabRules({
        canEditMaster: permissions.includes('catalog.manage'),
        historyEnabled: permissions.includes('audit.view'),
      }),
    )(ctx)
    canonicalProductSearch(ctx)
  },
  loader: async ({ params, context }) => {
    const [detail] = await Promise.all([
      context.queryClient.ensureQueryData(productDetailQueryOptions(params.tenant, params.productId)),
      context.queryClient.ensureQueryData(categoriesQueryOptions(params.tenant)),
      context.queryClient.ensureQueryData(uomsQueryOptions(params.tenant)),
    ])
    if (!detail) {
      throw notFound()
    }
    return { breadcrumbLabel: detail.product.name }
  },
  component: EditProductPage,
})

function EditProductPage() {
  const { t } = useTranslation()
  const toast = useToast()
  const { slug } = useCurrentTenant()
  const { productId } = Route.useParams()
  const { tab, back } = Route.useSearch()
  const navigate = Route.useNavigate()
  const { session } = Route.useRouteContext()

  const { data: detail } = useQuery(productDetailQueryOptions(slug, productId))
  const { data: categories = [] } = useQuery(categoriesQueryOptions(slug))
  const { data: uoms = [] } = useQuery(uomsQueryOptions(slug))

  const canEditMaster = session?.permissions.includes('catalog.manage') ?? false
  const historyEnabled = session?.permissions.includes('audit.view') ?? false
  const rules = useMemo(
    () => buildProductTabRules({ canEditMaster, historyEnabled, detail }),
    [canEditMaster, historyEnabled, detail],
  )

  const { activeTab, setActiveTab } = useUrlTab<ProductTabId>({
    rules,
    requested: tab,
    onNavigate: (next) => {
      void navigate({ search: (prev) => ({ ...prev, tab: next }) })
    },
    onFallback: (to) => {
      void navigate({
        search: (prev) => ({ ...prev, tab: tabSearchValue(rules, to) }),
        replace: true,
      })
      toast.show({ tone: 'info', message: t('admin.catalog.tabNotApplicable') })
    },
  })

  if (!detail) {
    return null
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-h1 font-semibold text-ink">
          {t('admin.catalog.editTitle', { name: detail.product.name })}
        </h1>
        <BackLink back={back} fallback="/admin/catalog" />
      </div>

      {/* Remount after single/variant or type conversion so `useProductFormFields` re-initializes from saved product data. */}
      <ProductForm
        key={`${productId}:${detail.product.hasVariants ? 'variants' : 'single'}:${detail.product.productType}`}
        tenantSlug={slug}
        back={back}
        detail={detail}
        categories={categories}
        uoms={uoms}
        businessType={session?.businessType ?? 'BOTH'}
        canEditMaster={canEditMaster}
        canManageTenantWide={session?.outletIds === null}
        scopedOutletIds={session?.outletIds ?? null}
        historyEnabled={historyEnabled}
        canViewAuditSensitive={session?.permissions.includes('audit.view_sensitive') ?? false}
        activeTab={activeTab ?? 'info'}
        onTabChange={setActiveTab}
      />
    </div>
  )
}
