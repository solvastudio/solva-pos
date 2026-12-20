import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { ProductionFormPage } from '~/components/admin/stock/ProductionFormPage'
import { fromProductionDetail } from '~/components/admin/stock/production-form-state'
import { loadStockDoc } from '~/components/admin/stock/stock-doc-route'
import { stockPermsOf } from '~/components/admin/stock/stock-perms'
import { useStockDocNavigate } from '~/components/admin/stock/use-stock-doc-navigate'
import { useToast } from '~/components/ui'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { stockDocDetailPath } from '~/lib/admin-nav/stock-docs'
import { stockDocBackSearchSchema } from '~/lib/filters/stock-docs'
import { productionDetailQueryOptions } from '~/queries/stock.queries'

const canonicalEditSearch = canonicalSearchGuard(stockDocBackSearchSchema.parse({}))

export const Route = createFileRoute('/$tenant/admin/_authed/stock/documents/production-orders/$id/edit')({
  validateSearch: stockDocBackSearchSchema,
  beforeLoad: (ctx) => {
    adminGuard('stockProductionOrders')(ctx)
    canonicalEditSearch(ctx)
  },
  loader: async ({ params, context }) => {
    const detail = await loadStockDoc(
      context.queryClient,
      productionDetailQueryOptions(params.tenant, params.id),
    )
    return { breadcrumbLabel: detail.docNo, notDraft: detail.status !== 'DRAFT' }
  },
  component: EditProductionPage,
})

function EditProductionPage() {
  const { t } = useTranslation()
  const toast = useToast()
  const goTo = useStockDocNavigate()
  const { slug } = useCurrentTenant()
  const { id } = Route.useParams()
  const { back } = Route.useSearch()
  const { notDraft } = Route.useLoaderData()
  const perms = stockPermsOf(Route.useRouteContext().session)
  const { data: detail } = useQuery(productionDetailQueryOptions(slug, id))

  const redirected = useRef(false)
  useEffect(() => {
    if (!notDraft || redirected.current) return
    redirected.current = true
    toast.show({ tone: 'info', message: t('admin.stock.err.docNotDraft') })
    void goTo(stockDocDetailPath('production-orders', id), { replace: true, search: { back } })
  }, [notDraft, toast, t, goTo, id, back])

  if (notDraft || !detail) return null
  return (
    <ProductionFormPage
      key={detail.id}
      mode="edit"
      initial={fromProductionDetail(detail)}
      draftDocNo={detail.docNo}
      canViewCost={perms.canViewCost}
      back={back}
    />
  )
}
