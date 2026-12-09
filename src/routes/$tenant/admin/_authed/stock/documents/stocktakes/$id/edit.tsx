import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { loadStockDoc } from '~/components/admin/stock/stock-doc-route'
import { StocktakeCountPage } from '~/components/admin/stock/StocktakeCountPage'
import { useStockDocNavigate } from '~/components/admin/stock/use-stock-doc-navigate'
import { useToast } from '~/components/ui'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { stockDocDetailPath } from '~/lib/admin-nav/stock-docs'
import { stockDocBackSearchSchema } from '~/lib/filters/stock-docs'
import { stocktakeDetailQueryOptions } from '~/queries/stock.queries'

const canonicalEditSearch = canonicalSearchGuard(stockDocBackSearchSchema.parse({}))

export const Route = createFileRoute('/$tenant/admin/_authed/stock/documents/stocktakes/$id/edit')({
  validateSearch: stockDocBackSearchSchema,
  beforeLoad: (ctx) => {
    adminGuard('stockStocktakes')(ctx)
    canonicalEditSearch(ctx)
  },
  loader: async ({ params, context }) => {
    const detail = await loadStockDoc(context.queryClient, stocktakeDetailQueryOptions(params.tenant, params.id))
    return { breadcrumbLabel: detail.docNo, notDraft: detail.status !== 'DRAFT' }
  },
  component: EditStocktakePage,
})

function EditStocktakePage() {
  const { t } = useTranslation()
  const toast = useToast()
  const goTo = useStockDocNavigate()
  const { id } = Route.useParams()
  const { back } = Route.useSearch()
  const { notDraft } = Route.useLoaderData()

  const redirected = useRef(false)
  useEffect(() => {
    if (!notDraft || redirected.current) return
    redirected.current = true
    toast.show({ tone: 'info', message: t('admin.stock.err.docNotDraft') })
    void goTo(stockDocDetailPath('stocktakes', id), { replace: true, search: { back } })
  }, [notDraft, toast, t, goTo, id, back])

  if (notDraft) return null
  return <StocktakeCountPage key={id} id={id} back={back} />
}
