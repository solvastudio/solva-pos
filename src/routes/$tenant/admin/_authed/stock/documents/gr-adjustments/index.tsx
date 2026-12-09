import { createFileRoute, stripSearchParams } from '@tanstack/react-router'
import { GraListPage } from '~/components/admin/stock/GraListPage'
import { stockPermsOf } from '~/components/admin/stock/stock-perms'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { nextListSearch, stockDocListSearchSchema } from '~/lib/filters/stock-docs'

const LIST_DEFAULTS = stockDocListSearchSchema.parse({})
const canonicalListSearch = canonicalSearchGuard(LIST_DEFAULTS)

export const Route = createFileRoute('/$tenant/admin/_authed/stock/documents/gr-adjustments/')({
  validateSearch: stockDocListSearchSchema,
  search: { middlewares: [stripSearchParams(LIST_DEFAULTS)] },
  beforeLoad: (ctx) => {
    adminGuard('stockGrAdjustments')(ctx)
    canonicalListSearch(ctx)
  },
  component: GraListRoute,
})

function GraListRoute() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const perms = stockPermsOf(Route.useRouteContext().session)
  return (
    <GraListPage
      search={search}
      canViewCost={perms.canViewCost}
      onSearchChange={(patch) =>
        void navigate({ search: (prev) => nextListSearch(prev, patch), replace: true })
      }
    />
  )
}
