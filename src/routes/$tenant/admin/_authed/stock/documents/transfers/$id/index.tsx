import { createFileRoute } from '@tanstack/react-router'
import { loadStockDoc } from '~/components/admin/stock/stock-doc-route'
import { TransferDetailView } from '~/components/admin/stock/TransferDetailView'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { stockDocBackSearchSchema } from '~/lib/filters/stock-docs'
import { transferDetailQueryOptions } from '~/queries/stock.queries'

const canonicalDetailSearch = canonicalSearchGuard(stockDocBackSearchSchema.parse({}))

export const Route = createFileRoute('/$tenant/admin/_authed/stock/documents/transfers/$id/')({
  validateSearch: stockDocBackSearchSchema,
  beforeLoad: (ctx) => {
    adminGuard('stockTransfers')(ctx)
    canonicalDetailSearch(ctx)
  },
  loader: async ({ params, context }) => {
    const detail = await loadStockDoc(context.queryClient, transferDetailQueryOptions(params.tenant, params.id))
    return { breadcrumbLabel: detail.docNo }
  },
  component: TransferDetailPage,
})

function TransferDetailPage() {
  const { id } = Route.useParams()
  const { back } = Route.useSearch()
  return <TransferDetailView id={id} back={back} />
}
