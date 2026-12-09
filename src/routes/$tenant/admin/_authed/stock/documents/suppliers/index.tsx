import { createFileRoute } from '@tanstack/react-router'
import { SuppliersListPage } from '~/components/admin/stock/SuppliersListPage'
import { stockPermsOf } from '~/components/admin/stock/stock-perms'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { stockDocBackSearchSchema } from '~/lib/filters/stock-docs'

const canonicalListSearch = canonicalSearchGuard(stockDocBackSearchSchema.parse({}))

export const Route = createFileRoute('/$tenant/admin/_authed/stock/documents/suppliers/')({
  validateSearch: stockDocBackSearchSchema,
  beforeLoad: (ctx) => {
    adminGuard('stockSuppliers')(ctx)
    canonicalListSearch(ctx)
  },
  component: SuppliersListRoute,
})

function SuppliersListRoute() {
  const perms = stockPermsOf(Route.useRouteContext().session)
  return <SuppliersListPage canManage={perms.canManageSuppliers} />
}
