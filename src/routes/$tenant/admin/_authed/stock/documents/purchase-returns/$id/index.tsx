import { createFileRoute } from '@tanstack/react-router'
import { GrrDetailView } from '~/components/admin/stock/GrrDetailView'
import { loadStockDoc } from '~/components/admin/stock/stock-doc-route'
import { stockPermsOf } from '~/components/admin/stock/stock-perms'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { stockDocBackSearchSchema } from '~/lib/filters/stock-docs'
import { grrDetailQueryOptions } from '~/queries/stock.queries'

const canonicalDetailSearch = canonicalSearchGuard(stockDocBackSearchSchema.parse({}))

export const Route = createFileRoute('/$tenant/admin/_authed/stock/documents/purchase-returns/$id/')({
  validateSearch: stockDocBackSearchSchema,
  beforeLoad: (ctx) => {
    adminGuard('stockPurchaseReturns')(ctx)
    canonicalDetailSearch(ctx)
  },
  loader: async ({ params, context }) => {
    const detail = await loadStockDoc(context.queryClient, grrDetailQueryOptions(params.tenant, params.id))
    return { breadcrumbLabel: detail.docNo }
  },
  component: GrrDetailPage,
})

function GrrDetailPage() {
  const { id } = Route.useParams()
  const { back } = Route.useSearch()
  const perms = stockPermsOf(Route.useRouteContext().session)
  return <GrrDetailView id={id} back={back} canViewCost={perms.canViewCost} />
}
