import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { GraFormPage } from '~/components/admin/stock/GraFormPage'
import { loadStockDoc } from '~/components/admin/stock/stock-doc-route'
import { stockPermsOf } from '~/components/admin/stock/stock-perms'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { stockDocNewSearchSchema } from '~/lib/filters/stock-docs'
import { graDetailQueryOptions, grLineNetStatesQueryOptions } from '~/queries/stock.queries'

const canonicalNewSearch = canonicalSearchGuard(stockDocNewSearchSchema.parse({}))

export const Route = createFileRoute('/$tenant/admin/_authed/stock/documents/gr-adjustments/new')({
  validateSearch: stockDocNewSearchSchema,
  beforeLoad: (ctx) => {
    adminGuard('stockGrAdjustments')(ctx)
    canonicalNewSearch(ctx)
  },
  loaderDeps: ({ search }) => ({ copyFrom: search.copyFrom }),
  loader: async ({ params, context, deps }) => {
    if (!deps.copyFrom) return
    const detail = await loadStockDoc(context.queryClient, graDetailQueryOptions(params.tenant, deps.copyFrom))
    await context.queryClient.ensureQueryData(grLineNetStatesQueryOptions(params.tenant, detail.goodsReceiptId))
  },
  component: NewGraPage,
})

function NewGraPage() {
  const { copyFrom, goodsReceiptId, back } = Route.useSearch()
  const { slug } = useCurrentTenant()
  const perms = stockPermsOf(Route.useRouteContext().session)
  const copyQuery = useQuery({ ...graDetailQueryOptions(slug, copyFrom ?? ''), enabled: copyFrom !== undefined })
  if (copyFrom && !copyQuery.data) return null
  return (
    <GraFormPage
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
