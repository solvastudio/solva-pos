import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { GraFormPage } from '~/components/admin/stock/GraFormPage'
import { fromGraDetail } from '~/components/admin/stock/gra-form-state'
import { loadStockDoc } from '~/components/admin/stock/stock-doc-route'
import { stockPermsOf } from '~/components/admin/stock/stock-perms'
import { useStockDocNavigate } from '~/components/admin/stock/use-stock-doc-navigate'
import { useToast } from '~/components/ui'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { stockDocDetailPath } from '~/lib/admin-nav/stock-docs'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { stockDocBackSearchSchema } from '~/lib/filters/stock-docs'
import { graDetailQueryOptions, grLineNetStatesQueryOptions } from '~/queries/stock.queries'

const canonicalEditSearch = canonicalSearchGuard(stockDocBackSearchSchema.parse({}))

export const Route = createFileRoute('/$tenant/admin/_authed/stock/documents/gr-adjustments/$id/edit')({
  validateSearch: stockDocBackSearchSchema,
  beforeLoad: (ctx) => {
    adminGuard('stockGrAdjustments')(ctx)
    canonicalEditSearch(ctx)
  },
  loader: async ({ params, context }) => {
    const detail = await loadStockDoc(context.queryClient, graDetailQueryOptions(params.tenant, params.id))
    // Only a draft opens in the form; the net states are needed to rebuild its lines.
    if (detail.status === 'DRAFT') {
      await context.queryClient.ensureQueryData(
        grLineNetStatesQueryOptions(params.tenant, detail.goodsReceiptId),
      )
    }
    return { breadcrumbLabel: detail.docNo, notDraft: detail.status !== 'DRAFT' }
  },
  component: EditGraPage,
})

function EditGraPage() {
  const { t } = useTranslation()
  const toast = useToast()
  const goTo = useStockDocNavigate()
  const { slug } = useCurrentTenant()
  const { id } = Route.useParams()
  const { back } = Route.useSearch()
  const { notDraft } = Route.useLoaderData()
  const perms = stockPermsOf(Route.useRouteContext().session)
  const { data: detail } = useQuery(graDetailQueryOptions(slug, id))
  const netStates = useQuery({
    ...grLineNetStatesQueryOptions(slug, detail?.goodsReceiptId ?? ''),
    enabled: detail !== undefined && !notDraft,
  })

  const redirected = useRef(false)
  useEffect(() => {
    if (!notDraft || redirected.current) return
    redirected.current = true
    toast.show({ tone: 'info', message: t('admin.stock.err.docNotDraft') })
    void goTo(stockDocDetailPath('gr-adjustments', id), { replace: true, search: { back } })
  }, [notDraft, toast, t, goTo, id, back])

  if (notDraft || !detail || !netStates.data) return null
  return (
    <GraFormPage
      key={detail.id}
      mode="edit"
      initial={fromGraDetail(detail, netStates.data)}
      draftDocNo={detail.docNo}
      canViewCost={perms.canViewCost}
      back={back}
    />
  )
}
