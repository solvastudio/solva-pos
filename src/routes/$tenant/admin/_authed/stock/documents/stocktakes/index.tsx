import { createFileRoute, stripSearchParams } from '@tanstack/react-router'
import { StocktakesListPage } from '~/components/admin/stock/StocktakesListPage'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { nextListSearch, stockDocListSearchSchema } from '~/lib/filters/stock-docs'

const LIST_DEFAULTS = stockDocListSearchSchema.parse({})
const canonicalListSearch = canonicalSearchGuard(LIST_DEFAULTS)

export const Route = createFileRoute('/$tenant/admin/_authed/stock/documents/stocktakes/')({
  validateSearch: stockDocListSearchSchema,
  search: { middlewares: [stripSearchParams(LIST_DEFAULTS)] },
  beforeLoad: (ctx) => {
    adminGuard('stockStocktakes')(ctx)
    canonicalListSearch(ctx)
  },
  component: StocktakesListRoute,
})

function StocktakesListRoute() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <StocktakesListPage
      search={search}
      onSearchChange={(patch) =>
        void navigate({ search: (prev) => nextListSearch(prev, patch), replace: true })
      }
    />
  )
}
