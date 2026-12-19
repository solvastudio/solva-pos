import { createFileRoute } from '@tanstack/react-router'
import { ProductionFormPage } from '~/components/admin/stock/ProductionFormPage'
import { copyFromProductionDetail } from '~/components/admin/stock/production-form-state'
import { loadStockDoc } from '~/components/admin/stock/stock-doc-route'
import { stockPermsOf } from '~/components/admin/stock/stock-perms'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { stockDocCopySearchSchema } from '~/lib/filters/stock-docs'
import { productionDetailQueryOptions } from '~/queries/stock.queries'

const canonicalNewSearch = canonicalSearchGuard(stockDocCopySearchSchema.parse({}))

export const Route = createFileRoute('/$tenant/admin/_authed/stock/documents/production-orders/new')({
  validateSearch: stockDocCopySearchSchema,
  beforeLoad: (ctx) => {
    adminGuard('stockProductionOrders')(ctx)
    canonicalNewSearch(ctx)
  },
  loaderDeps: ({ search }) => ({ copyFrom: search.copyFrom }),
  loader: async ({ params, context, deps }) => {
    if (!deps.copyFrom) return { copy: null }
    const detail = await loadStockDoc(
      context.queryClient,
      productionDetailQueryOptions(params.tenant, deps.copyFrom),
    )
    return { copy: copyFromProductionDetail(detail) }
  },
  component: NewProductionPage,
})

function NewProductionPage() {
  const { back, copyFrom } = Route.useSearch()
  const { copy } = Route.useLoaderData()
  const perms = stockPermsOf(Route.useRouteContext().session)
  return (
    <ProductionFormPage
      key={copyFrom ?? 'new'}
      mode="new"
      initial={copy}
      draftDocNo={null}
      copied={copy !== null}
      canViewCost={perms.canViewCost}
      back={back}
    />
  )
}
