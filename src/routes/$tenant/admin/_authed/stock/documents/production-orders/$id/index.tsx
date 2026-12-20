import { createFileRoute } from '@tanstack/react-router'
import { ProductionDetailView } from '~/components/admin/stock/ProductionDetailView'
import { loadStockDoc } from '~/components/admin/stock/stock-doc-route'
import { stockPermsOf } from '~/components/admin/stock/stock-perms'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { stockDocBackSearchSchema } from '~/lib/filters/stock-docs'
import { productionDetailQueryOptions } from '~/queries/stock.queries'

const canonicalDetailSearch = canonicalSearchGuard(stockDocBackSearchSchema.parse({}))

export const Route = createFileRoute('/$tenant/admin/_authed/stock/documents/production-orders/$id/')({
  validateSearch: stockDocBackSearchSchema,
  beforeLoad: (ctx) => {
    adminGuard('stockProductionOrders')(ctx)
    canonicalDetailSearch(ctx)
  },
  loader: async ({ params, context }) => {
    const detail = await loadStockDoc(
      context.queryClient,
      productionDetailQueryOptions(params.tenant, params.id),
    )
    return { breadcrumbLabel: detail.docNo }
  },
  component: ProductionDetailPage,
})

function ProductionDetailPage() {
  const { id } = Route.useParams()
  const { back } = Route.useSearch()
  const perms = stockPermsOf(Route.useRouteContext().session)
  return <ProductionDetailView id={id} back={back} canViewCost={perms.canViewCost} />
}
