import { createFileRoute, stripSearchParams } from '@tanstack/react-router'
import { TransfersListPage } from '~/components/admin/stock/TransfersListPage'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { nextListSearch, stockDocListSearchSchema } from '~/lib/filters/stock-docs'

const LIST_DEFAULTS = stockDocListSearchSchema.parse({})
const canonicalListSearch = canonicalSearchGuard(LIST_DEFAULTS)

export const Route = createFileRoute('/$tenant/admin/_authed/stock/documents/transfers/')({
  validateSearch: stockDocListSearchSchema,
  search: { middlewares: [stripSearchParams(LIST_DEFAULTS)] },
  beforeLoad: (ctx) => {
    adminGuard('stockTransfers')(ctx)
    canonicalListSearch(ctx)
  },
  component: TransfersListRoute,
})

function TransfersListRoute() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <TransfersListPage
      search={search}
      onSearchChange={(patch) =>
        void navigate({ search: (prev) => nextListSearch(prev, patch), replace: true })
      }
    />
  )
}
