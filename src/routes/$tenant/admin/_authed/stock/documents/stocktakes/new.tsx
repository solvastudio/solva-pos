import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { loadStockDoc } from '~/components/admin/stock/stock-doc-route'
import { StocktakeFormPage } from '~/components/admin/stock/StocktakeFormPage'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { stockDocCopySearchSchema } from '~/lib/filters/stock-docs'
import { stocktakeDetailQueryOptions } from '~/queries/stock.queries'

const canonicalNewSearch = canonicalSearchGuard(stockDocCopySearchSchema.parse({}))

export const Route = createFileRoute('/$tenant/admin/_authed/stock/documents/stocktakes/new')({
  validateSearch: stockDocCopySearchSchema,
  beforeLoad: (ctx) => {
    adminGuard('stockStocktakes')(ctx)
    canonicalNewSearch(ctx)
  },
  loaderDeps: ({ search }) => ({ copyFrom: search.copyFrom }),
  loader: async ({ params, context, deps }) => {
    if (!deps.copyFrom) return
    await loadStockDoc(context.queryClient, stocktakeDetailQueryOptions(params.tenant, deps.copyFrom))
  },
  component: NewStocktakePage,
})

function NewStocktakePage() {
  const { copyFrom, back } = Route.useSearch()
  const { slug } = useCurrentTenant()
  const copyQuery = useQuery({
    ...stocktakeDetailQueryOptions(slug, copyFrom ?? ''),
    enabled: copyFrom !== undefined,
  })
  if (copyFrom && !copyQuery.data) return null
  return <StocktakeFormPage key={copyFrom ?? 'new'} initialOutletId={copyQuery.data?.outletId ?? ''} back={back} />
}
