import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { ProductionBomFormPage } from '~/components/admin/stock/ProductionBomFormPage'
import { loadStockDoc } from '~/components/admin/stock/stock-doc-route'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { stockDocBackSearchSchema } from '~/lib/filters/stock-docs'
import { productionBomQueryOptions } from '~/queries/stock.queries'

const canonicalEditSearch = canonicalSearchGuard(stockDocBackSearchSchema.parse({}))

export const Route = createFileRoute('/$tenant/admin/_authed/stock/documents/production-boms/$id/edit')({
  validateSearch: stockDocBackSearchSchema,
  beforeLoad: (ctx) => {
    adminGuard('stockProductionBoms')(ctx)
    canonicalEditSearch(ctx)
  },
  loader: async ({ params, context }) => {
    const bom = await loadStockDoc(context.queryClient, productionBomQueryOptions(params.tenant, params.id))
    return { breadcrumbLabel: bom.outputName }
  },
  component: EditProductionBomPage,
})

function EditProductionBomPage() {
  const { id } = Route.useParams()
  const { back } = Route.useSearch()
  const { slug } = useCurrentTenant()
  const bom = useQuery(productionBomQueryOptions(slug, id)).data
  if (!bom) return null
  return <ProductionBomFormPage key={bom.id} bom={bom} back={back} />
}
