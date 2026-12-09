import { createFileRoute } from '@tanstack/react-router'
import { loadStockDoc } from '~/components/admin/stock/stock-doc-route'
import { StocktakeDetailView } from '~/components/admin/stock/StocktakeDetailView'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { stockDocBackSearchSchema } from '~/lib/filters/stock-docs'
import { stocktakeDetailQueryOptions } from '~/queries/stock.queries'

const canonicalDetailSearch = canonicalSearchGuard(stockDocBackSearchSchema.parse({}))

export const Route = createFileRoute('/$tenant/admin/_authed/stock/documents/stocktakes/$id/')({
  validateSearch: stockDocBackSearchSchema,
  beforeLoad: (ctx) => {
    adminGuard('stockStocktakes')(ctx)
    canonicalDetailSearch(ctx)
  },
  loader: async ({ params, context }) => {
    const detail = await loadStockDoc(context.queryClient, stocktakeDetailQueryOptions(params.tenant, params.id))
    return { breadcrumbLabel: detail.docNo }
  },
  component: StocktakeDetailPage,
})

function StocktakeDetailPage() {
  const { id } = Route.useParams()
  const { back } = Route.useSearch()
  return <StocktakeDetailView id={id} back={back} />
}
