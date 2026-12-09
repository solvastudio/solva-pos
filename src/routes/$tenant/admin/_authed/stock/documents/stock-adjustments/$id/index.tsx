import { createFileRoute } from '@tanstack/react-router'
import { AdjDetailView } from '~/components/admin/stock/AdjDetailView'
import { loadStockDoc } from '~/components/admin/stock/stock-doc-route'
import { stockPermsOf } from '~/components/admin/stock/stock-perms'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { stockDocBackSearchSchema } from '~/lib/filters/stock-docs'
import { adjDetailQueryOptions } from '~/queries/stock.queries'

const canonicalDetailSearch = canonicalSearchGuard(stockDocBackSearchSchema.parse({}))

export const Route = createFileRoute('/$tenant/admin/_authed/stock/documents/stock-adjustments/$id/')({
  validateSearch: stockDocBackSearchSchema,
  beforeLoad: (ctx) => {
    adminGuard('stockAdjustments')(ctx)
    canonicalDetailSearch(ctx)
  },
  loader: async ({ params, context }) => {
    const detail = await loadStockDoc(context.queryClient, adjDetailQueryOptions(params.tenant, params.id))
    return { breadcrumbLabel: detail.docNo }
  },
  component: AdjDetailPage,
})

function AdjDetailPage() {
  const { id } = Route.useParams()
  const { back } = Route.useSearch()
  const perms = stockPermsOf(Route.useRouteContext().session)
  return <AdjDetailView id={id} back={back} canViewCost={perms.canViewCost} />
}
