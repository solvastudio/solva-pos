import { createFileRoute } from '@tanstack/react-router'
import { StockDocumentsLayout } from '~/components/admin/stock/StockDocumentsLayout'
import { adminGuard } from '~/lib/admin-nav/guard'

export const Route = createFileRoute('/$tenant/admin/_authed/stock/documents')({
  beforeLoad: adminGuard('stockDocuments'),
  component: AdminStockDocumentsLayout,
})

/** SCR-A06 shell: switcher between stock document types and the page of the current type. */
function AdminStockDocumentsLayout() {
  const { session } = Route.useRouteContext()
  return <StockDocumentsLayout permissions={session?.permissions ?? []} />
}
