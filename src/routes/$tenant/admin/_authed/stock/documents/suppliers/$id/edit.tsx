import { useQuery } from '@tanstack/react-query'
import { createFileRoute, notFound } from '@tanstack/react-router'
import { SupplierFormPage } from '~/components/admin/stock/SupplierFormPage'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard, supplierManageGuard } from '~/lib/admin-nav/guard'
import { stockDocBackSearchSchema } from '~/lib/filters/stock-docs'
import { stockSuppliersQueryOptions } from '~/queries/stock.queries'

const canonicalEditSearch = canonicalSearchGuard(stockDocBackSearchSchema.parse({}))

export const Route = createFileRoute('/$tenant/admin/_authed/stock/documents/suppliers/$id/edit')({
  validateSearch: stockDocBackSearchSchema,
  beforeLoad: (ctx) => {
    adminGuard('stockSuppliers')(ctx)
    supplierManageGuard(ctx)
    canonicalEditSearch(ctx)
  },
  loader: async ({ params, context }) => {
    // There is no single-supplier read; the fresh list is the source of truth for "does it exist".
    const list = await context.queryClient.fetchQuery({
      ...stockSuppliersQueryOptions(params.tenant, false),
      staleTime: 0,
    })
    const supplier = list.find((s) => s.id === params.id)
    if (!supplier) throw notFound()
    return { breadcrumbLabel: supplier.name }
  },
  component: EditSupplierPage,
})

function EditSupplierPage() {
  const { id } = Route.useParams()
  const { back } = Route.useSearch()
  const { slug } = useCurrentTenant()
  const supplier = useQuery(stockSuppliersQueryOptions(slug, false)).data?.find((s) => s.id === id)
  if (!supplier) return null
  return <SupplierFormPage key={supplier.id} supplier={supplier} back={back} />
}
