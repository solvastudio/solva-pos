import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { GrFormPage } from '~/components/admin/stock/GrFormPage'
import { loadStockDoc } from '~/components/admin/stock/stock-doc-route'
import { stockPermsOf } from '~/components/admin/stock/stock-perms'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { stockDocCopySearchSchema } from '~/lib/filters/stock-docs'
import {
  grDetailQueryOptions,
  stockSkusByIdsQueryOptions,
  stockSuppliersQueryOptions,
} from '~/queries/stock.queries'

const canonicalNewSearch = canonicalSearchGuard(stockDocCopySearchSchema.parse({}))

export const Route = createFileRoute('/$tenant/admin/_authed/stock/documents/receipts/new')({
  validateSearch: stockDocCopySearchSchema,
  beforeLoad: (ctx) => {
    adminGuard('stockReceipts')(ctx)
    canonicalNewSearch(ctx)
  },
  loaderDeps: ({ search }) => ({ copyFrom: search.copyFrom }),
  loader: async ({ params, context, deps }) => {
    // A copy needs the source document, the suppliers, and the SKUs of its lines before the form opens.
    if (!deps.copyFrom) return
    const [detail] = await Promise.all([
      loadStockDoc(context.queryClient, grDetailQueryOptions(params.tenant, deps.copyFrom)),
      context.queryClient.ensureQueryData(stockSuppliersQueryOptions(params.tenant, true)),
    ])
    const ids = [...new Set(detail.lines.map((l) => l.skuId))]
    if (ids.length > 0) await context.queryClient.ensureQueryData(stockSkusByIdsQueryOptions(params.tenant, ids))
  },
  component: NewReceiptPage,
})

function NewReceiptPage() {
  const { copyFrom, back } = Route.useSearch()
  const { slug } = useCurrentTenant()
  const perms = stockPermsOf(Route.useRouteContext().session)
  const copyQuery = useQuery({
    ...grDetailQueryOptions(slug, copyFrom ?? ''),
    enabled: copyFrom !== undefined,
  })
  // The loader already cached the source; wait for it so the copy is computed from real data.
  if (copyFrom && !copyQuery.data) return null
  return (
    <GrFormPage
      key={copyFrom ?? 'new'}
      mode="new"
      initial={null}
      draftDocNo={null}
      copyDetail={copyQuery.data ?? undefined}
      canViewCost={perms.canViewCost}
      back={back}
    />
  )
}
