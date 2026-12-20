import { createFileRoute } from '@tanstack/react-router'
import { ProductionBomFormPage } from '~/components/admin/stock/ProductionBomFormPage'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { stockDocBackSearchSchema } from '~/lib/filters/stock-docs'

const canonicalNewSearch = canonicalSearchGuard(stockDocBackSearchSchema.parse({}))

export const Route = createFileRoute('/$tenant/admin/_authed/stock/documents/production-boms/new')({
  validateSearch: stockDocBackSearchSchema,
  beforeLoad: (ctx) => {
    adminGuard('stockProductionBoms')(ctx)
    canonicalNewSearch(ctx)
  },
  component: NewProductionBomPage,
})

function NewProductionBomPage() {
  const { back } = Route.useSearch()
  return <ProductionBomFormPage back={back} />
}
