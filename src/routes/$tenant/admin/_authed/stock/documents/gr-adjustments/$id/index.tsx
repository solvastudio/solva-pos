import { createFileRoute } from '@tanstack/react-router'
import { GraDetailView } from '~/components/admin/stock/GraDetailView'
import { loadStockDoc } from '~/components/admin/stock/stock-doc-route'
import { stockPermsOf } from '~/components/admin/stock/stock-perms'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { stockDocBackSearchSchema } from '~/lib/filters/stock-docs'
import { graDetailQueryOptions } from '~/queries/stock.queries'

const canonicalDetailSearch = canonicalSearchGuard(stockDocBackSearchSchema.parse({}))

export const Route = createFileRoute('/$tenant/admin/_authed/stock/documents/gr-adjustments/$id/')({
  validateSearch: stockDocBackSearchSchema,
  beforeLoad: (ctx) => {
    adminGuard('stockGrAdjustments')(ctx)
    canonicalDetailSearch(ctx)
  },
  loader: async ({ params, context }) => {
    const detail = await loadStockDoc(context.queryClient, graDetailQueryOptions(params.tenant, params.id))
    return { breadcrumbLabel: detail.docNo }
  },
  component: GraDetailPage,
})

function GraDetailPage() {
  const { id } = Route.useParams()
  const { back } = Route.useSearch()
  const perms = stockPermsOf(Route.useRouteContext().session)
  return <GraDetailView id={id} back={back} canViewCost={perms.canViewCost} />
}
