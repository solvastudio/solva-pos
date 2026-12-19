import { createFileRoute } from '@tanstack/react-router'
import { ProductionBomsListPage } from '~/components/admin/stock/ProductionBomsListPage'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { stockDocBackSearchSchema } from '~/lib/filters/stock-docs'

const canonicalListSearch = canonicalSearchGuard(stockDocBackSearchSchema.parse({}))

export const Route = createFileRoute('/$tenant/admin/_authed/stock/documents/production-boms/')({
  validateSearch: stockDocBackSearchSchema,
  beforeLoad: (ctx) => {
    adminGuard('stockProductionBoms')(ctx)
    canonicalListSearch(ctx)
  },
  component: ProductionBomsListRoute,
})

function ProductionBomsListRoute() {
  return <ProductionBomsListPage />
}
