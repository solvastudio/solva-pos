import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { loadStockDoc } from '~/components/admin/stock/stock-doc-route'
import { TransferFormPage } from '~/components/admin/stock/TransferFormPage'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { stockDocCopySearchSchema } from '~/lib/filters/stock-docs'
import { stockSkusByIdsQueryOptions, transferDetailQueryOptions } from '~/queries/stock.queries'

const canonicalNewSearch = canonicalSearchGuard(stockDocCopySearchSchema.parse({}))

export const Route = createFileRoute('/$tenant/admin/_authed/stock/documents/transfers/new')({
  validateSearch: stockDocCopySearchSchema,
  beforeLoad: (ctx) => {
    adminGuard('stockTransfers')(ctx)
    canonicalNewSearch(ctx)
  },
  loaderDeps: ({ search }) => ({ copyFrom: search.copyFrom }),
  loader: async ({ params, context, deps }) => {
    if (!deps.copyFrom) return
    const detail = await loadStockDoc(context.queryClient, transferDetailQueryOptions(params.tenant, deps.copyFrom))
    const ids = [...new Set(detail.lines.map((l) => l.skuId))]
    if (ids.length > 0) await context.queryClient.ensureQueryData(stockSkusByIdsQueryOptions(params.tenant, ids))
  },
  component: NewTransferPage,
})

function NewTransferPage() {
  const { copyFrom, back } = Route.useSearch()
  const { slug } = useCurrentTenant()
  const copyQuery = useQuery({
    ...transferDetailQueryOptions(slug, copyFrom ?? ''),
    enabled: copyFrom !== undefined,
  })
  if (copyFrom && !copyQuery.data) return null
  return <TransferFormPage key={copyFrom ?? 'new'} copySource={copyQuery.data ?? undefined} back={back} />
}
