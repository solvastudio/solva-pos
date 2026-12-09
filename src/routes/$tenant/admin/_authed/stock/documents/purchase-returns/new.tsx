import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { GrrFormPage } from '~/components/admin/stock/GrrFormPage'
import { loadStockDoc } from '~/components/admin/stock/stock-doc-route'
import { stockPermsOf } from '~/components/admin/stock/stock-perms'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { stockDocNewSearchSchema } from '~/lib/filters/stock-docs'
import { grLineNetStatesQueryOptions, grrDetailQueryOptions } from '~/queries/stock.queries'

const canonicalNewSearch = canonicalSearchGuard(stockDocNewSearchSchema.parse({}))

export const Route = createFileRoute('/$tenant/admin/_authed/stock/documents/purchase-returns/new')({
  validateSearch: stockDocNewSearchSchema,
  beforeLoad: (ctx) => {
    adminGuard('stockPurchaseReturns')(ctx)
    canonicalNewSearch(ctx)
  },
  loaderDeps: ({ search }) => ({ copyFrom: search.copyFrom }),
  loader: async ({ params, context, deps }) => {
    if (!deps.copyFrom) return
    const detail = await loadStockDoc(context.queryClient, grrDetailQueryOptions(params.tenant, deps.copyFrom))
    await context.queryClient.ensureQueryData(grLineNetStatesQueryOptions(params.tenant, detail.goodsReceiptId))
  },
  component: NewGrrPage,
})

function NewGrrPage() {
  const { copyFrom, goodsReceiptId, back } = Route.useSearch()
  const { slug } = useCurrentTenant()
  const perms = stockPermsOf(Route.useRouteContext().session)
  const copyQuery = useQuery({ ...grrDetailQueryOptions(slug, copyFrom ?? ''), enabled: copyFrom !== undefined })
  if (copyFrom && !copyQuery.data) return null
  return (
    <GrrFormPage
      key={`${copyFrom ?? ''}|${goodsReceiptId ?? ''}`}
      mode="new"
      initial={null}
      draftDocNo={null}
      copyDetail={copyFrom ? copyQuery.data : undefined}
      goodsReceiptId={copyFrom ? undefined : goodsReceiptId}
      canViewCost={perms.canViewCost}
      back={back}
    />
  )
}
