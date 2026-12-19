import { createFileRoute } from '@tanstack/react-router'
import { AdjFormPage } from '~/components/admin/stock/AdjFormPage'
import { buildAdjCopy } from '~/components/admin/stock/adj-copy'
import { loadStockDoc } from '~/components/admin/stock/stock-doc-route'
import { stockPermsOf } from '~/components/admin/stock/stock-perms'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { stockDocCopySearchSchema } from '~/lib/filters/stock-docs'
import { adjDetailQueryOptions, stockSkusByIdsQueryOptions } from '~/queries/stock.queries'

const canonicalNewSearch = canonicalSearchGuard(stockDocCopySearchSchema.parse({}))

export const Route = createFileRoute('/$tenant/admin/_authed/stock/documents/stock-adjustments/new')({
  validateSearch: stockDocCopySearchSchema,
  beforeLoad: (ctx) => {
    adminGuard('stockAdjustments')(ctx)
    canonicalNewSearch(ctx)
  },
  loaderDeps: ({ search }) => ({ copyFrom: search.copyFrom }),
  loader: async ({ params, context, deps }) => {
    // The copy is built once here (it needs the server to expand menu waste) so the form opens ready.
    if (!deps.copyFrom) return { copy: null }
    const detail = await loadStockDoc(context.queryClient, adjDetailQueryOptions(params.tenant, deps.copyFrom))
    // Only the SKUs of the source lines (and their menu SKUs) are needed to tell which are still active.
    const ids = [...new Set(detail.lines.flatMap((l) => [l.skuId, l.fromMenuSkuId ?? '']).filter((id) => id !== ''))]
    const active = ids.length > 0 ? await context.queryClient.ensureQueryData(stockSkusByIdsQueryOptions(params.tenant, ids)) : []
    return { copy: await buildAdjCopy(detail, new Set(active.map((s) => s.skuId))) }
  },
  component: NewAdjPage,
})

function NewAdjPage() {
  const { back, copyFrom } = Route.useSearch()
  const { copy } = Route.useLoaderData()
  const perms = stockPermsOf(Route.useRouteContext().session)
  return (
    <AdjFormPage
      key={copyFrom ?? 'new'}
      mode="new"
      initial={copy?.state ?? null}
      draftDocNo={null}
      skippedLines={copy?.skipped ?? 0}
      canViewCost={perms.canViewCost}
      businessType={perms.businessType}
      back={back}
    />
  )
}
