import { createFileRoute, stripSearchParams } from '@tanstack/react-router'
import { GrrListPage } from '~/components/admin/stock/GrrListPage'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { nextListSearch, stockDocListSearchSchema } from '~/lib/filters/stock-docs'

const LIST_DEFAULTS = stockDocListSearchSchema.parse({})
const canonicalListSearch = canonicalSearchGuard(LIST_DEFAULTS)

export const Route = createFileRoute('/$tenant/admin/_authed/stock/documents/purchase-returns/')({
  validateSearch: stockDocListSearchSchema,
  search: { middlewares: [stripSearchParams(LIST_DEFAULTS)] },
  beforeLoad: (ctx) => {
    adminGuard('stockPurchaseReturns')(ctx)
    canonicalListSearch(ctx)
  },
  component: GrrListRoute,
})

function GrrListRoute() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <GrrListPage
      search={search}
      onSearchChange={(patch) =>
        void navigate({ search: (prev) => nextListSearch(prev, patch), replace: true })
      }
    />
  )
}
