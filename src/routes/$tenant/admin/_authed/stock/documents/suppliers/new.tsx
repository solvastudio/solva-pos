import { createFileRoute } from '@tanstack/react-router'
import { SupplierFormPage } from '~/components/admin/stock/SupplierFormPage'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard, supplierManageGuard } from '~/lib/admin-nav/guard'
import { stockDocBackSearchSchema } from '~/lib/filters/stock-docs'

const canonicalNewSearch = canonicalSearchGuard(stockDocBackSearchSchema.parse({}))

export const Route = createFileRoute('/$tenant/admin/_authed/stock/documents/suppliers/new')({
  validateSearch: stockDocBackSearchSchema,
  beforeLoad: (ctx) => {
    adminGuard('stockSuppliers')(ctx)
    supplierManageGuard(ctx)
    canonicalNewSearch(ctx)
  },
  component: NewSupplierPage,
})

function NewSupplierPage() {
  const { back } = Route.useSearch()
  return <SupplierFormPage back={back} />
}
