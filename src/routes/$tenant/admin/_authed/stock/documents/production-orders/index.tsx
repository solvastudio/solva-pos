import { createFileRoute, stripSearchParams } from '@tanstack/react-router'
import { ProductionListPage } from '~/components/admin/stock/ProductionListPage'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { nextListSearch, stockDocListSearchSchema } from '~/lib/filters/stock-docs'

const LIST_DEFAULTS = stockDocListSearchSchema.parse({})
const canonicalListSearch = canonicalSearchGuard(LIST_DEFAULTS)

export const Route = createFileRoute('/$tenant/admin/_authed/stock/documents/production-orders/')({
  validateSearch: stockDocListSearchSchema,
  search: { middlewares: [stripSearchParams(LIST_DEFAULTS)] },
  beforeLoad: (ctx) => {
    adminGuard('stockProductionOrders')(ctx)
    canonicalListSearch(ctx)
  },
  component: ProductionListRoute,
})

function ProductionListRoute() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <ProductionListPage
      search={search}
      onSearchChange={(patch) =>
        void navigate({ search: (prev) => nextListSearch(prev, patch), replace: true })
      }
    />
  )
}
