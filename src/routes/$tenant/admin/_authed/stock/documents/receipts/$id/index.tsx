import { createFileRoute } from '@tanstack/react-router'
import { GrDetailView } from '~/components/admin/stock/GrDetailView'
import { loadStockDoc } from '~/components/admin/stock/stock-doc-route'
import { stockPermsOf } from '~/components/admin/stock/stock-perms'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { stockDocBackSearchSchema } from '~/lib/filters/stock-docs'
import { grDetailQueryOptions } from '~/queries/stock.queries'

const canonicalDetailSearch = canonicalSearchGuard(stockDocBackSearchSchema.parse({}))

export const Route = createFileRoute('/$tenant/admin/_authed/stock/documents/receipts/$id/')({
  validateSearch: stockDocBackSearchSchema,
  beforeLoad: (ctx) => {
    adminGuard('stockReceipts')(ctx)
    canonicalDetailSearch(ctx)
  },
  loader: async ({ params, context }) => {
    const detail = await loadStockDoc(context.queryClient, grDetailQueryOptions(params.tenant, params.id))
    return { breadcrumbLabel: detail.docNo }
  },
  component: ReceiptDetailPage,
})

function ReceiptDetailPage() {
  const { id } = Route.useParams()
  const { back } = Route.useSearch()
  const perms = stockPermsOf(Route.useRouteContext().session)
  return <GrDetailView id={id} back={back} canViewCost={perms.canViewCost} canCostAdjust={perms.canCostAdjust} />
}
